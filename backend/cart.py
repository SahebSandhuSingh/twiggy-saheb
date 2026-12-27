from dataclasses import dataclass
from typing import Annotated

from fastapi import APIRouter, Body, Request
from psycopg.types.json import Jsonb

from .catalogue import DISH_SQL, conflicts, delivery, is_open, simulation_time
from .db import pool
from .identity import actor_for, profile_for
from .models import DIETS, Add, Clear, Limit, Problem, Remove, SetQuantity, Swap

router = APIRouter(prefix="/api/cart")
Mutation = Annotated[
    Add | SetQuantity | Remove | Swap | Clear | Limit, Body(discriminator="action")
]


@dataclass
class State:
    user: str
    profile: dict
    version: int
    rules: dict
    counts: dict[str, int]


def lock_cart(db, user):
    # Every mutation, approval and placement locks profile -> cart -> preview.
    profile = profile_for(db, user, lock=True)
    db.execute("INSERT INTO carts(user_id) VALUES(%s) ON CONFLICT DO NOTHING", (user,))
    cart = db.execute("SELECT * FROM carts WHERE user_id=%s FOR UPDATE", (user,)).fetchone()
    lines = db.execute("SELECT dish_id,quantity FROM cart_lines WHERE user_id=%s", (user,))
    return State(
        user,
        profile,
        cart["version"],
        cart["constraints"],
        {r["dish_id"]: r["quantity"] for r in lines},
    )


def snapshot(db, state):
    p, rules = state.profile, state.rules
    lines, problems = [], []
    restaurant, travel, total = None, 0, 0
    if state.counts:
        items = db.execute(
            DISH_SQL + "WHERE d.id=ANY(%s) ORDER BY d.id FOR SHARE", (list(state.counts),)
        ).fetchall()
        if len(items) != len(state.counts):
            raise Problem("UNKNOWN_DISH", "Dish unavailable.", 404)
        if len({i["restaurant_id"] for i in items}) != 1:
            raise Problem("MIXED_CART", "Choose items from one restaurant.")
        venue = db.execute(
            "SELECT * FROM restaurants WHERE id=%s FOR SHARE", (items[0]["restaurant_id"],)
        ).fetchone()
        restaurant = {"id": venue["id"], "name": venue["name"]}
        travel = delivery(venue, p)[1]
        if p["city"] != venue["city"]:
            problems.append(("CITY_MISMATCH", "The restaurant is outside your delivery city."))
        if not is_open(venue, simulation_time()):
            problems.append(("CLOSED", "This restaurant is closed."))
        for d in items:
            diet, blocked = conflicts(p, d, rules)
            if diet:
                problems.append(("DIET", f"{d['name']} conflicts with your diet."))
            if blocked:
                problems.append(
                    ("ALLERGEN", f"{d['name']} lists {', '.join(blocked).replace('_', ' ')}.")
                )
            qty = state.counts[d["id"]]
            cost = d["price_paise"] * qty
            total += cost
            lines.append(
                {
                    "dishId": d["id"],
                    "name": d["name"],
                    "quantity": qty,
                    "price": d["price_paise"] / 100,
                    "total": cost / 100,
                    "prepMinutes": d["prep_minutes"],
                    "vegType": d["veg_type"],
                    "allergens": d["allergens"],
                    "spiceLevel": d["spice_level"],
                    "jainFriendly": d["jain_friendly"],
                }
            )
    eta = max((line["prepMinutes"] for line in lines), default=0) + travel
    if "maxTotal" in rules and total > rules["maxTotal"] * 100:
        problems.append(
            ("BUDGET", f"The cart total exceeds your ₹{rules['maxTotal']} order limit.")
        )
    if "maxEta" in rules and eta > rules["maxEta"]:
        problems.append(("ETA", f"Delivery exceeds your {rules['maxEta']} minute limit."))
    cart = {
        "version": state.version,
        "lines": lines,
        "constraints": rules.copy(),
        "total": total / 100,
        "travelMinutes": travel,
        "etaMinutes": eta,
        "restaurant": restaurant,
        "city": p["city"],
        "address": p["address"],
        "budget": p["budget_paise"] / 100,
        "overBudget": total > p["budget_paise"],
        "highValue": total > 200000,
        "problems": list(dict.fromkeys(message for _, message in problems)),
    }
    return {
        "cart": cart,
        **({"blockedBy": problems[0][0]} if problems else {}),
        "policy": "checkout-v1",
        "profileRevision": p["updated_at"].isoformat(),
        "point": [p["latitude"], p["longitude"]],
        "diet": p["diet"],
        "allergens": p["allergens"],
    }


def assert_version(cart, version):
    if cart["version"] != version:
        raise Problem("STALE_CART", "Your cart changed. Review the latest items.", 409, cart)


def require_allowed(data, actor):
    cart = data["cart"]
    if cart["problems"]:
        raise Problem("POLICY_BLOCK", " ".join(cart["problems"]), audit_code=data["blockedBy"])
    if actor.cap is not None and cart["total"] > actor.cap:
        raise Problem("CAP_EXCEEDED", "This exceeds the assistant spending limit.", 403)


def persist(db, state):
    if not state.counts:
        db.execute("DELETE FROM group_invites WHERE user_id=%s", (state.user,))
    db.execute("DELETE FROM order_previews WHERE user_id=%s", (state.user,))
    db.execute("DELETE FROM cart_lines WHERE user_id=%s", (state.user,))
    if state.counts:
        with db.cursor() as cur:
            cur.executemany(
                "INSERT INTO cart_lines(user_id,dish_id,quantity) VALUES (%s,%s,%s)",
                [(state.user, k, v) for k, v in state.counts.items()],
            )
    db.execute(
        "UPDATE carts SET version=version+1,constraints=%s WHERE user_id=%s",
        (Jsonb(state.rules if state.counts else {}), state.user),
    )


def tighten(rules, extra):
    if extra.diet and DIETS.index(extra.diet) <= DIETS.index(rules.get("diet", "nonveg")):
        rules["diet"] = extra.diet
    if extra.exclude:
        rules["exclude"] = sorted(set(rules.get("exclude", [])).union(extra.exclude))
    for key in ("maxEta", "maxTotal"):
        value = getattr(extra, key)
        if value is not None:
            rules[key] = min(value, rules.get(key, value))


def change_cart(db, actor, cmd, *, locked=None, extra=None):
    state = locked or lock_cart(db, actor.user)
    if state.user != actor.user:
        raise Problem("FORBIDDEN", "Cart unavailable.", 403)
    current = snapshot(db, state)["cart"]
    assert_version(current, cmd.version)
    if extra:
        tighten(state.rules, extra)
    counts = state.counts
    switch = Problem(
        "SWITCH_REQUIRED", "Confirm switching restaurants before replacing the cart.", 409, current
    )
    if isinstance(cmd, (SetQuantity, Swap, Remove)) and cmd.dishId not in counts:
        raise Problem("MISSING_LINE", "Item is no longer in your cart.", 404)
    if isinstance(cmd, Clear):
        counts.clear()
    elif isinstance(cmd, Remove):
        counts.pop(cmd.dishId)
    elif isinstance(cmd, Limit):
        if actor.external:
            raise Problem("FORBIDDEN", "Only the account owner can revise the limit.", 403)
        if cmd.maxTotal is None:
            state.rules.pop("maxTotal", None)
        else:
            state.rules["maxTotal"] = cmd.maxTotal
    elif isinstance(cmd, SetQuantity):
        counts[cmd.dishId] = cmd.quantity
    elif isinstance(cmd, Swap):
        qty = counts.pop(cmd.dishId)
        counts[cmd.replacementId] = counts.get(cmd.replacementId, 0) + qty
    elif isinstance(cmd, Add):
        item = db.execute(
            "SELECT restaurant_id FROM dishes WHERE id=%s FOR SHARE", (cmd.dishId,)
        ).fetchone()
        if not item:
            raise Problem("UNKNOWN_DISH", "Dish unavailable.", 404)
        if current["restaurant"] and current["restaurant"]["id"] != item["restaurant_id"]:
            if not cmd.switchRestaurant:
                raise switch
            counts.clear()
        tighten(state.rules, cmd.constraints)
        counts[cmd.dishId] = counts.get(cmd.dishId, 0) + cmd.quantity
    if any(qty > 100 for qty in counts.values()):
        raise Problem("QUANTITY", "Choose at most 100 portions per dish.", 400)
    if not counts:
        state.rules.clear()
    state.version += 1
    proposed = snapshot(db, state)
    updated = proposed["cart"]
    if isinstance(cmd, Swap) and updated["restaurant"] != current["restaurant"]:
        raise switch
    # A profile change can invalidate several lines. Allow removal to recover the cart.
    if not isinstance(cmd, (Remove, Clear)):
        require_allowed(proposed, actor)
    if (
        current["restaurant"]
        and updated["restaurant"]
        and current["restaurant"] != updated["restaurant"]
    ):
        db.execute("DELETE FROM group_invites WHERE user_id=%s", (state.user,))
    persist(db, state)
    return updated


@router.get("")
def read(request: Request):
    with pool.connection() as db:
        return snapshot(db, lock_cart(db, actor_for(db, request).user))["cart"]


@router.post("")
def edit(request: Request, command: Mutation):
    with pool.connection() as db:
        return change_cart(db, actor_for(db, request), command)
