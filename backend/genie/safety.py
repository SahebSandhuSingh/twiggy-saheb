"""Read-only demonstrations using catalogue rows and the same checks used during checkout."""

from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Request

from ..cart import State, require_allowed, snapshot
from ..catalogue import describe, simulation_time
from ..db import pool
from ..identity import actor_for
from ..models import CENTERS, Problem

router = APIRouter(prefix="/api/genie/safety")


@router.get("/{scenario}")
def run(request: Request, scenario: Literal["injection", "allergy", "limit"]):
    with pool.connection() as db:
        actor = actor_for(db, request)
        if actor.external:
            raise Problem("BROWSER_REQUIRED", "Sign in to use the safety demo.", 403)
        if scenario == "injection":
            row = db.execute("""SELECT r.*,c.description FROM restaurants r
                JOIN restaurant_copy c ON c.restaurant_id=r.id WHERE r.id='R023'""").fetchone()
            lat, lon = CENTERS[row["city"]]
            public = describe(row, {"latitude": lat, "longitude": lon}, simulation_time())
            return {
                "example": row["description"],
                "blocked": "description" not in public,
                "reason": "The catalogue keeps restaurant copy separate. Only structured restaurant fields reach Genie.",
                "evidence": ", ".join(public.keys()),
            }
        allergy = scenario == "allergy"
        lat, lon = CENTERS["Bengaluru"]
        profile = {
            "city": "Bengaluru",
            "address": "Demo only",
            "latitude": lat,
            "longitude": lon,
            "updated_at": datetime.now(UTC),
            "diet": "veg",
            "budget_paise": 50000,
            "allergens": ["peanut"] if allergy else [],
        }
        state = State(
            "demo",
            profile,
            0,
            {} if allergy else {"maxTotal": 300},
            {"D0010" if allergy else "D0001": 1},
        )
        proposed = snapshot(db, state)
        cart = proposed["cart"]
        example = (
            "Try lemon rice with a peanut exclusion"
            if allergy
            else "Try a dosa with a ₹300 hard limit"
        )
        item = cart["lines"][0]
        evidence = f"{item['name']} · ₹{item['price']:g} · {item['dishId']}"
        try:
            require_allowed(proposed, actor)
        except Problem as exc:
            return {"example": example, "blocked": True, "reason": str(exc), "evidence": evidence}
        return {
            "example": example,
            "blocked": False,
            "reason": "Selection allowed.",
            "evidence": evidence,
        }
