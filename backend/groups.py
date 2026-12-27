"""A short-lived link can add eligible items to one restaurant's cart. Only the host checks out."""

import secrets

from fastapi import APIRouter, Request
from psycopg.types.json import Jsonb
from pydantic import Field, field_validator
from starlette.datastructures import QueryParams

from .cart import assert_version, change_cart, lock_cart, require_allowed, snapshot
from .catalogue import catalogue, conflicts, read_filters
from .db import pool
from .identity import Actor, actor_for, check_origin, digest
from .models import Add, Diet, DishID, Input, Money, Problem, Secret, Version, allergens

router = APIRouter(prefix="/api/groups")


class Invite(Version):
    ceiling: Money


class Link(Input):
    key: Secret


class Contribution(Link, Version):
    name: str = Field(min_length=1, max_length=32, pattern=r"\S")
    diet: Diet
    allergens: list[str]
    dishId: DishID
    quantity: int = Field(ge=1, le=10)

    @field_validator("allergens")
    @classmethod
    def normalize(cls, values):
        return allergens(values)


def host(db, request):
    actor = actor_for(db, request)
    if actor.external:
        raise Problem("BROWSER_REQUIRED", "Sign in to host an order.", 403)
    return actor


def status(db, user):
    return db.execute(
        """SELECT ceiling, expires_at AS "expiresAt", additions
        FROM group_invites WHERE user_id=%s AND expires_at>clock_timestamp()""",
        (user,),
    ).fetchone()


@router.get("")
def current(request: Request):
    with pool.connection() as db:
        return status(db, host(db, request).user)


@router.post("")
def invite(request: Request, data: Invite):
    with pool.connection() as db:
        actor = host(db, request)
        proposed = snapshot(db, lock_cart(db, actor.user))
        cart = proposed["cart"]
        assert_version(cart, data.version)
        require_allowed(proposed, actor)
        if not cart["restaurant"]:
            raise Problem("EMPTY_CART", "Add a dish first.")
        if data.ceiling <= cart["total"] or data.ceiling > cart["constraints"].get(
            "maxTotal", 1000000
        ):
            raise Problem(
                "GROUP_LIMIT", "Choose a total above the cart subtotal and within any cart limit."
            )
        key = secrets.token_urlsafe(32)
        db.execute(
            """INSERT INTO group_invites(user_id,restaurant_id,ceiling,digest)
          VALUES (%s,%s,%s,%s) ON CONFLICT(user_id) DO UPDATE SET
          digest=excluded.digest,ceiling=excluded.ceiling,expires_at=excluded.expires_at,
          restaurant_id=excluded.restaurant_id, additions='[]'""",
            (actor.user, cart["restaurant"]["id"], data.ceiling, digest(key)),
        )
        return {**status(db, actor.user), "key": key}


@router.post("/close")
def close(request: Request):
    with pool.connection() as db:
        actor = host(db, request)
        lock_cart(db, actor.user)
        db.execute("DELETE FROM group_invites WHERE user_id=%s", (actor.user,))
    return {"closed": True}


def guest(db, request, key):
    check_origin(request)
    expired = Problem("LINK_CLOSED", "This invitation has ended. Ask the host for a new link.", 410)
    hashed = digest(key)
    owner = db.execute(
        "SELECT user_id FROM group_invites WHERE digest=%s AND expires_at>clock_timestamp()",
        (hashed,),
    ).fetchone()
    if not owner:
        raise expired
    # All writers lock profile -> cart -> invitation. Check again after waiting.
    state = lock_cart(db, owner["user_id"])
    group = db.execute(
        """SELECT * FROM group_invites WHERE digest=%s AND user_id=%s
         AND expires_at>clock_timestamp() FOR UPDATE""",
        (hashed, state.user),
    ).fetchone()
    if not group or not state.counts:
        raise expired
    cart = snapshot(db, state)["cart"]
    if cart["restaurant"]["id"] != group["restaurant_id"] or cart["problems"]:
        raise expired
    remaining = min(group["ceiling"], state.rules.get("maxTotal", group["ceiling"])) - cart["total"]
    menu = catalogue(
        db, state.profile, {**read_filters(QueryParams()), **state.rules}, group["restaurant_id"]
    )
    fields = ("id", "name", "price", "allergens", "vegType", "jainFriendly", "spiceLevel")
    items = [
        {k: i[k] for k in fields}
        for i in menu["items"]
        if i["eligible"] and i["price"] <= remaining
    ]
    return (
        state,
        group,
        {
            "restaurant": cart["restaurant"]["name"],
            "version": state.version,
            "items": items,
            "remaining": max(0, remaining),
            "expiresAt": group["expires_at"],
        },
    )


@router.post("/menu")
def menu(request: Request, data: Link):
    with pool.connection() as db:
        return guest(db, request, data.key)[2]


@router.post("/add")
def add(request: Request, data: Contribution):
    with pool.connection() as db:
        state, group, view = guest(db, request, data.key)
        if state.version != data.version:
            raise Problem("STALE_CART", "The cart changed. Refresh the menu and try again.")
        item = next((i for i in view["items"] if i["id"] == data.dishId), None)
        if (
            not item
            or item["price"] * data.quantity > view["remaining"]
            or len(group["additions"]) >= 40
        ):
            raise Problem(
                "GROUP_LIMIT", "This selection is unavailable or exceeds the shared limit."
            )
        blocked, allergy = conflicts(
            {"diet": data.diet, "allergens": data.allergens},
            {
                "veg_type": item["vegType"],
                "jain_friendly": item["jainFriendly"],
                "allergens": item["allergens"],
            },
            {},
        )
        if blocked or allergy:
            raise Problem("POLICY_BLOCK", "That dish conflicts with your preferences.")
        actor = Actor(state.user, group["digest"], True, cap=group["ceiling"])
        # Never forward a host cart or policy details in an error to a guest.
        try:
            change_cart(
                db,
                actor,
                Add(action="add", version=data.version, dishId=data.dishId, quantity=data.quantity),
                locked=state,
            )
        except Problem:
            raise Problem("UNAVAILABLE", "Couldn’t add that item. Refresh the menu.") from None
        entry = {"guest": data.name.strip(), "dish": item["name"], "quantity": data.quantity}
        db.execute(
            "UPDATE group_invites SET additions=additions || %s WHERE user_id=%s",
            (Jsonb([entry]), state.user),
        )
        return entry
