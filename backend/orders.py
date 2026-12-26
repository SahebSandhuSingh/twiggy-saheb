from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Request

from .db import pool
from .identity import actor_for
from .models import Problem

router = APIRouter(prefix="/api/orders")
SCHEDULE = {"PLACED": 0, "ACCEPTED": 10, "PREPARING": 35, "OUT_FOR_DELIVERY": 65, "DELIVERED": 95}
CANCELLABLE = {"PLACED", "ACCEPTED"}


def reconcile(db, order, cancel=False):
    """Caller holds the order lock. Catch up with the original schedule after sleep/restart."""
    now = datetime.now(UTC)
    status = order["status"]
    if status in ("CANCELLED", "DELIVERED"):
        return
    events = [
        (stage, order["created_at"] + timedelta(seconds=delay))
        for stage, delay in SCHEDULE.items()
        if delay > SCHEDULE[status] and order["created_at"] + timedelta(seconds=delay) <= now
    ]
    if cancel and (events[-1][0] if events else status) in CANCELLABLE:
        events.append(("CANCELLED", now))
    if events:
        for stage, at in events:
            db.execute(
                "INSERT INTO order_events(order_id,status,occurred_at) VALUES(%s,%s,%s)",
                (order["id"], stage, at),
            )
        order["status"] = events[-1][0]
        db.execute("UPDATE orders SET status=%s WHERE id=%s", (order["status"], order["id"]))


def receipt(db, order):
    events = db.execute(
        """SELECT status, occurred_at AS at FROM order_events
        WHERE order_id=%s ORDER BY occurred_at,status""",
        (order["id"],),
    ).fetchall()
    return {
        "id": order["id"],
        "cart": order["cart"],
        "status": order["status"],
        "createdAt": order["created_at"],
        "events": events,
        "canCancel": order["status"] in CANCELLABLE,
    }


def track_order(db, actor, order_id, cancel=False):
    order = db.execute(
        "SELECT * FROM orders WHERE id=%s AND user_id=%s FOR UPDATE", (order_id, actor.user)
    ).fetchone()
    if not order:
        raise Problem("ORDER_NOT_FOUND", "Order not found.", 404)
    reconcile(db, order, cancel)
    return receipt(db, order)


@router.get("")
def history(request: Request):
    with pool.connection() as db:
        actor = actor_for(db, request)
        rows = db.execute(
            """SELECT * FROM orders WHERE user_id=%s
                             ORDER BY created_at DESC LIMIT 20 FOR UPDATE""",
            (actor.user,),
        ).fetchall()
        results = []
        for row in rows:
            reconcile(db, row)
            results.append(
                {
                    "id": row["id"],
                    "createdAt": row["created_at"],
                    "status": row["status"],
                    "restaurant": row["cart"]["restaurant"],
                    "total": row["cart"]["total"],
                }
            )
        return results


@router.get("/{order_id}")
def track(request: Request, order_id: UUID):
    with pool.connection() as db:
        return track_order(db, actor_for(db, request), order_id)


@router.post("/{order_id}/cancel")
def cancel(request: Request, order_id: UUID):
    with pool.connection() as db:
        result = track_order(db, actor_for(db, request), order_id, True)
    # Commit any overdue transitions even when cancellation is too late.
    if result["status"] != "CANCELLED":
        raise Problem("TOO_LATE", "This order can no longer be cancelled.")
    return result
