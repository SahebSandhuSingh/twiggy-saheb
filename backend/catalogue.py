import math
import os
import re
from collections import Counter, defaultdict
from datetime import datetime
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Request

from .db import pool
from .identity import actor_for, profile_for
from .models import DIETS, Problem, allergens

router = APIRouter(prefix="/api/restaurants")
ALIASES = {
    "biriyani": "biryani",
    "briyani": "biryani",
    "biryanis": "biryani",
    "panir": "paneer",
    "dosas": "dosa",
    "dosai": "dosa",
    "idly": "idli",
    "pulav": "pulao",
    "kadhai": "kadai",
    "poori": "puri",
    "chili": "chilli",
    "szechuan": "schezwan",
    "sichuan": "schezwan",
    "dessert": "desserts",
    "vegetarian": "veg",
    "chhole": "chole",
    "daal": "dal",
    "sambhar": "sambar",
}
RANGES = {
    "minSpice": (0, 5),
    "maxSpice": (0, 5),
    "minRating": (0, 5),
    "minDishRating": (0, 5),
    "minPrice": (0, 10**6),
    "maxPrice": (0, 10**6),
    "maxTotal": (0, 10**6),
    "quantity": (1, 100),
    "maxEta": (0, 1440),
    "offset": (0, 2**53 - 1),
    "limit": (1, 25),
}


def read_filters(params):
    f = {
        "minSpice": 0,
        "maxSpice": 5,
        "minPrice": 0,
        "maxPrice": 10**6,
        "minRating": 0,
        "minDishRating": 0,
        "quantity": 1,
        "offset": 0,
        "limit": 20,
        "sort": "recommended",
        "openOnly": True,
        "exclude": [],
    }
    invalid = Problem("INVALID_FILTERS", "Invalid filters. Check names, values and ranges.", 400)
    for key, value in params.items():
        if key == "exclude":
            try:
                f[key] = allergens([a for v in params.getlist(key) for a in v.split(",")])
            except ValueError:
                raise invalid from None
            continue
        if len(params.getlist(key)) != 1:
            raise invalid
        if key in ("dish", "restaurant", "q", "cuisine"):
            value = value.strip()
            if len(value) > 96 or not re.search("[a-z0-9]", value.lower()):
                raise invalid
        elif key in RANGES:
            low, high = RANGES[key]
            if not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", value):
                raise invalid
            value = float(value)
            if not low <= value <= high:
                raise invalid
            if key not in ("minRating", "minDishRating"):
                if not value.is_integer():
                    raise invalid
                value = int(value)
        elif key in ("veg", "openOnly") and value in ("true", "false"):
            value = value == "true"
        elif (
            key == "diet"
            and value in DIETS
            or key == "sort"
            and value in ("fastest", "recommended", "rating", "price")
        ):
            pass
        else:
            raise invalid
        f[key] = value
    if f["minPrice"] > f["maxPrice"] or f["minSpice"] > f["maxSpice"]:
        raise invalid
    return f


def normalize(text):
    return [ALIASES.get(w, w) for w in re.findall("[a-z0-9]+", text.lower())]


def matches(text, *fields):
    if not text:
        return True
    words = normalize(text)
    for field in fields:
        tokens = normalize(field)
        if all(
            any(t == w or (not re.search("[0-9]", w) and t.startswith(w)) for t in tokens)
            for w in words
        ):
            return True
    return False


def permits(diet, dish):
    veg = dish["veg_type"] == "veg"
    return (
        diet == "nonveg"
        or (diet == "eggetarian" and dish["veg_type"] in ("veg", "egg"))
        or (diet == "veg" and veg)
        or (diet == "jain" and veg and dish["jain_friendly"])
    )


def conflicts(customer, dish, constraints):
    denied = not permits(customer["diet"], dish) or not permits(
        constraints.get("diet", "nonveg"), dish
    )
    denied |= constraints.get("veg", False) and dish["veg_type"] != "veg"
    blocked = set(customer["allergens"]).union(constraints.get("exclude", []))
    return denied, [a for a in dish["allergens"] if a in blocked]


def delivery(venue, profile):
    lat, lon = map(math.radians, (profile["latitude"], profile["longitude"]))
    x, y = map(math.radians, (venue["latitude"], venue["longitude"]))
    h = math.sin((x - lat) / 2) ** 2 + math.cos(lat) * math.cos(x) * math.sin((y - lon) / 2) ** 2
    km = 2 * 6371 * math.asin(min(1, math.sqrt(h)))
    return round(km, 2), math.ceil(km * 3)


def simulation_time():
    if os.getenv("TWIGGY_AVAILABILITY") == "clock":
        return datetime.now(ZoneInfo("Asia/Kolkata")).strftime("%H:%M")
    return None


def is_open(venue, at):
    if not venue["is_open"] or at is None:
        return venue["is_open"]
    start, end = venue["open_hours"].split("-")
    return start <= at < end if start <= end else at >= start or at < end


# Shared query for discovery and checkout. Never load restaurant_copy.
DISH_SQL = """SELECT d.*, ARRAY(SELECT a.allergen::text FROM dish_allergens a
            WHERE a.dish_id=d.id ORDER BY a.allergen) allergens FROM dishes d """


def describe(venue, customer, at):
    distance, travel = delivery(venue, customer)
    return {
        "id": venue["id"],
        "name": venue["name"],
        "city": venue["city"],
        "cuisine": venue["cuisine"],
        "rating": venue["rating"],
        "priceBand": venue["price_band"],
        "openHours": venue["open_hours"],
        "isOpen": is_open(venue, at),
        "distanceKm": distance,
        "travelMinutes": travel,
    }


def assess(d, r, profile, f):
    diet, excluded = conflicts(profile, d, f)
    price = d["price_paise"]
    total = price * f["quantity"]
    eta = d["prep_minutes"] + r["travelMinutes"]
    search = (
        matches(f.get("q"), r["name"], r["cuisine"], r["id"], d["name"], d["id"])
        and matches(f.get("restaurant"), r["name"], r["id"])
        and matches(f.get("dish"), d["name"], d["id"])
        and ("cuisine" not in f or normalize(f["cuisine"]) == normalize(r["cuisine"]))
    )
    checks = {
        "CITY": r["city"] != profile["city"],
        "CLOSED": not r["isOpen"],
        "DIET": diet,
        "ALLERGEN": bool(excluded),
        "BUDGET": total > min(profile["budget_paise"], f.get("maxTotal", math.inf) * 100),
        "PRICE": not f["minPrice"] * 100 <= price <= f["maxPrice"] * 100,
        "ETA": eta > f.get("maxEta", math.inf),
        "SPICE": not f["minSpice"] <= d["spice_level"] <= f["maxSpice"],
        "RATING": r["rating"] < f["minRating"] or d["rating"] < f["minDishRating"],
        "SEARCH": not search,
    }
    reasons = [k for k, blocked in checks.items() if blocked]
    return {
        "id": d["id"],
        "name": d["name"],
        "vegType": d["veg_type"],
        "jainFriendly": d["jain_friendly"],
        "allergens": d["allergens"],
        "spiceLevel": d["spice_level"],
        "price": price / 100,
        "quantity": f["quantity"],
        "total": total / 100,
        "rating": d["rating"],
        "prepMinutes": d["prep_minutes"],
        "etaMinutes": eta,
        "eligible": not reasons,
        "reasons": reasons,
        "conflictingAllergens": excluded,
    }


def rank(item, f):
    text = f.get("dish") or f.get("q")
    score = 0
    if text:
        exact = normalize(item["name"]) == normalize(text) or matches(text, item["id"])
        score = 2 if exact else int(matches(text, item["name"]))
    eta, rating, price = item["etaMinutes"], -item["rating"], item["total"]
    primary = {
        "recommended": (-score, math.ceil(eta / 5), rating),
        "fastest": (eta,),
        "rating": (rating,),
        "price": (price,),
    }[f["sort"]]
    return primary + (eta, rating, price, item["id"])


def search_blocker(failures):
    """Identify the first filter that leaves no candidates, ignoring unrelated dishes."""
    if not failures:
        return "SEARCH"
    remaining = failures
    for key in ("CLOSED", "DIET", "ALLERGEN", "SPICE"):
        remaining = {reasons for reasons in remaining if key not in reasons}
        if not remaining:
            return key
    return "LIMITS"


def catalogue(db, profile, f, restaurant_id=None):
    sql, args = "SELECT * FROM restaurants WHERE city=%s", [profile["city"]]
    if restaurant_id is not None:
        sql += " AND id=%s"
        args.append(restaurant_id)
    venues = db.execute(sql, args).fetchall()
    if restaurant_id is not None and not venues:
        raise Problem("NOT_FOUND", "Restaurant unavailable in your city.", 404)
    dishes = defaultdict(list)
    for d in db.execute(DISH_SQL + "WHERE d.restaurant_id=ANY(%s)", ([r["id"] for r in venues],)):
        dishes[d["restaurant_id"]].append(d)
    at = simulation_time()
    results, excluded = [], Counter()
    failures = set()
    for venue in venues:
        r = describe(venue, profile, at)
        items = [assess(d, r, profile, f) for d in dishes[r["id"]]]
        items.sort(key=lambda i: (not i["eligible"], rank(i, f)))
        if restaurant_id is not None:
            return {
                "restaurant": r,
                "items": items,
                "matchingCount": sum(i["eligible"] for i in items),
            }
        candidates = []
        for item in items:
            reasons = item["reasons"]
            if not reasons or (not f["openOnly"] and reasons == ["CLOSED"]):
                candidates.append(item)
            else:
                if "SEARCH" in reasons:
                    excluded["SEARCH"] += 1
                else:
                    excluded.update(reasons)
                    failures.add(tuple(reasons))
        if candidates:
            results.append(dict(**r, matchingCount=len(candidates), matches=candidates[:3]))
    results.sort(
        key=lambda r: (
            not r["isOpen"],
            -r["rating"] if f["sort"] == "rating" else 0,
            rank(r["matches"][0], f),
            r["id"],
        )
    )
    offset = f["offset"]
    return {
        "city": profile["city"],
        "budget": min(profile["budget_paise"] / 100, f.get("maxTotal", math.inf)),
        "quantity": f["quantity"],
        "total": len(results),
        "offset": offset,
        "restaurants": results[offset : offset + f["limit"]],
        "excluded": dict(excluded),
        "blockedBy": None if results else search_blocker(failures),
    }


def load(request, restaurant_id=None):
    with pool.connection() as db:
        actor = actor_for(db, request)
        filters = read_filters(request.query_params)
        return catalogue(db, profile_for(db, actor.user), filters, restaurant_id)


@router.get("")
def search(request: Request):
    return load(request)


@router.get("/{restaurant_id}/menu")
def menu(request: Request, restaurant_id: str):
    return load(request, restaurant_id)
