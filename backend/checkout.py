import secrets
from datetime import UTC, datetime

from fastapi import APIRouter, Request
from psycopg.types.json import Jsonb

from . import audit
from .cart import assert_version, lock_cart, persist, require_allowed, snapshot
from .db import ORIGIN, pool
from .identity import Actor, actor_for, check_origin, digest, verify
from .models import Approval, Confirmation, Handoff, Problem, Version
from .orders import receipt, reconcile

router = APIRouter(prefix="/api/orders")


def invalid():
    return Problem(
        "INVALID_CONFIRMATION", "This preview is invalid or expired. Review the cart again."
    )


def preview_order(db, actor, version):
    state = lock_cart(db, actor.user)
    verify(db, actor)
    data = snapshot(db, state)
    cart = data["cart"]
    if version is not None:
        assert_version(cart, version)
    if not cart["lines"]:
        raise Problem("EMPTY_CART", "Add a dish before checking out.")
    require_allowed(data, actor)
    token = secrets.token_urlsafe(32)
    audit.insert(
        db,
        actor.user,
        "checkout",
        "preview",
        "ok",
        "DOUBLE_APPROVAL" if cart["highValue"] else "PREVIEW_READY",
        0,
    )
    key = (
        secrets.token_urlsafe(32)
        if actor.external and (actor.linked or cart["highValue"] or cart["overBudget"])
        else None
    )
    db.execute("DELETE FROM order_previews WHERE user_id=%s", (actor.user,))
    row = db.execute(
        """INSERT INTO order_previews
        (digest,user_id,credential,snapshot,expires_at,handoff_digest)
        VALUES(%s,%s,%s,%s,clock_timestamp()+interval '5 minutes',%s) RETURNING expires_at""",
        (digest(token), actor.user, actor.credential, Jsonb(data), digest(key) if key else None),
    ).fetchone()
    result = {"cart": cart, "confirmation_id": token, "expiresAt": row["expires_at"]}
    if key:
        result["approval_url"] = f"{ORIGIN}/approve#{key}"
    return result


def check(db, actor, state, hashed):
    pending = db.execute(
        """SELECT * FROM order_previews
        WHERE user_id=%s AND digest=%s AND credential=%s FOR UPDATE""",
        (actor.user, hashed, actor.credential),
    ).fetchone()
    if not pending:
        raise invalid()
    verify(db, actor)
    current = snapshot(db, state)
    if pending["expires_at"] <= datetime.now(UTC):
        raise invalid()
    if current != pending["snapshot"]:
        raise Problem(
            "CHANGED_PREVIEW",
            "Your order details changed. Review your cart again.",
            409,
            current["cart"],
        )
    require_allowed(current, actor)
    return pending


def stage(row):
    if not row["approved_at"]:
        return "approve"
    if row["snapshot"]["cart"]["highValue"] and not row["high_value_at"]:
        return "high_value"
    return "approved"


def decide(db, pending, decision, acknowledged):
    if decision == "decline":
        audit.insert(db, pending["user_id"], "checkout", "decline", "ok", "PREVIEW_CLOSED", 0)
        db.execute("DELETE FROM order_previews WHERE digest=%s", (pending["digest"],))
        return {"stage": "declined"}
    cart = pending["snapshot"]["cart"]
    if decision != "view":
        if decision != stage(pending) or decision not in ("approve", "high_value"):
            raise Problem("APPROVAL_SEQUENCE", "Review the current approval step.")
        if decision == "approve" and cart["overBudget"] and not acknowledged:
            raise Problem("BUDGET_ACK_REQUIRED", "Acknowledge the total above your saved budget.")
        query = (
            "UPDATE order_previews SET approved_at=clock_timestamp()"
            if decision == "approve"
            else "UPDATE order_previews SET high_value_at=clock_timestamp()"
        )
        pending = db.execute(
            query + " WHERE digest=%s RETURNING *", (pending["digest"],)
        ).fetchone()
        audit.insert(db, pending["user_id"], "checkout", decision, "ok", stage(pending).upper(), 0)
    return {"cart": cart, "expiresAt": pending["expires_at"], "stage": stage(pending)}


def place_order(db, actor, confirmation_id):
    state = lock_cart(db, actor.user)
    hashed = digest(confirmation_id)
    existing = db.execute(
        """SELECT * FROM orders WHERE confirmation_digest=%s
        AND user_id=%s AND credential=%s FOR UPDATE""",
        (hashed, actor.user, actor.credential),
    ).fetchone()
    if existing:
        verify(db, actor)
        audit.insert(db, actor.user, "checkout", "retry", "ok", "EXISTING_RECEIPT", 0)
        reconcile(db, existing)
        return receipt(db, existing)
    pending = check(db, actor, state, hashed)
    cart = pending["snapshot"]["cart"]
    if (not actor.external or actor.linked or cart["highValue"] or cart["overBudget"]) and stage(
        pending
    ) != "approved":
        raise Problem(
            "APPROVAL_REQUIRED", "Complete the required approval steps before placing this order."
        )
    order = db.execute(
        """INSERT INTO orders(user_id,credential,confirmation_digest,cart,created_at)
        VALUES (%s,%s,%s,%s,clock_timestamp()) RETURNING *""",
        (actor.user, actor.credential, hashed, Jsonb(cart)),
    ).fetchone()
    db.execute(
        "INSERT INTO order_events(order_id,status,occurred_at) VALUES (%s,'PLACED',%s)",
        (order["id"], order["created_at"]),
    )
    audit.insert(db, actor.user, "checkout", "placement", "ok", "ORDER_PLACED", 0)
    state.counts.clear()
    persist(db, state)
    return receipt(db, order)


@router.post("/preview")
def preview(request: Request, data: Version):
    with pool.connection() as db:
        return preview_order(db, actor_for(db, request), data.version)


@router.post("/approve")
def approve(request: Request, data: Approval):
    with pool.connection() as db:
        actor = actor_for(db, request)
        return approve_preview(db, actor, data)


def approve_preview(db, actor, data):
    if actor.external and data.decision != "decline":
        raise Problem("BROWSER_REQUIRED", "Open the approval link to confirm this order.", 403)
    state = lock_cart(db, actor.user)
    pending = check(db, actor, state, digest(data.confirmation_id))
    return decide(db, pending, data.decision, data.acknowledgeBudget)


@router.post("/handoff")
def handoff(request: Request, data: Handoff):
    # For account-linked assistants, the handoff alone cannot authorize a purchase.
    check_origin(request)
    with pool.connection() as db:
        row = db.execute(
            "SELECT * FROM order_previews WHERE handoff_digest=%s", (digest(data.key),)
        ).fetchone()
        if not row:
            raise invalid()
        actor = Actor(row["user_id"], row["credential"], True)
        if actor.linked and (
            "authorization" in request.headers or actor_for(db, request).user != actor.user
        ):
            raise invalid()
        pending = check(db, actor, lock_cart(db, actor.user), row["digest"])
        return decide(db, pending, data.decision, data.acknowledgeBudget)


@router.post("/place")
def place(request: Request, data: Confirmation):
    with pool.connection() as db:
        return place_order(db, actor_for(db, request), data.confirmation_id)
