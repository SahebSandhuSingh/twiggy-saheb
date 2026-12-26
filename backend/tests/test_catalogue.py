import json

import pytest
from starlette.datastructures import QueryParams

from backend.catalogue import (
    assess,
    conflicts,
    delivery,
    is_open,
    matches,
    permits,
    rank,
    read_filters,
)
from backend.db import ROOT
from backend.models import ALLERGENS


def test_all_diets_and_allergens():
    dishes = json.loads((ROOT / "data/dishes.json").read_text())
    assert len(dishes) == 3000
    for dish in dishes:
        veg = dish["veg_type"] == "veg"
        for diet, allowed in {
            "jain": veg and dish["jain_friendly"],
            "veg": veg,
            "nonveg": True,
            "eggetarian": dish["veg_type"] != "nonveg",
        }.items():
            assert permits(diet, dish) == allowed
        for a in ALLERGENS:
            p = {"diet": "nonveg", "allergens": [a]}
            assert bool(conflicts(p, dish, {})[1]) == (a in dish["allergens"])


@pytest.mark.parametrize(
    "query",
    [
        "exclude=nuts",
        "maxPrice=",
        "veg=0",
        "minSpice=4&maxSpice=2",
        "quantity=1.5",
        "userId=1",
        "minRating=6",
        "q=a&q=b",
    ],
)
def test_invalid(api, auth, query):
    assert api.get("/api/restaurants?" + query, headers=auth).status_code == 400


def test_search():
    f = read_filters(QueryParams("exclude=groundnut&exclude=tree+nuts&maxSpice=0&veg=true"))
    assert f["exclude"] == ["peanut", "tree_nut"] and f["veg"] and f["maxSpice"] == 0
    assert matches("chicken biriyani", "Hyderabadi Chicken Biryani")
    assert matches("kadhai panir", "Kadai Paneer (Large)")
    assert not matches("Spice House 7", "Spice House 77")


def test_boundaries():
    r = {"is_open": True, "open_hours": "18:00-02:00", "latitude": 12.01, "longitude": 77}
    assert is_open(r, "18:00") and is_open(r, "01:59") and not is_open(r, "02:00")
    assert not is_open(r | {"is_open": False}, "19:00")
    assert delivery(r, {"latitude": 12, "longitude": 77}) == (1.11, 4)
    assert delivery(r, r) == (0, 0)


def test_joint_constraints_and_ranking():
    d = {
        "id": "D0001",
        "name": "Dosa",
        "veg_type": "veg",
        "jain_friendly": False,
        "price_paise": 25000,
        "spice_level": 4,
        "allergens": ["dairy"],
        "rating": 4.6,
        "prep_minutes": 15,
    }
    r = {
        "name": "Dosa House",
        "id": "R001",
        "cuisine": "South Indian",
        "rating": 4.2,
        "travelMinutes": 4,
        "city": "Pune",
        "isOpen": True,
    }
    p = {"city": "Pune", "diet": "veg", "allergens": [], "budget_paise": 50000}
    f = read_filters(QueryParams("q=dosa&minSpice=4&maxPrice=300&maxEta=19"))
    item = assess(d, r, p, f)
    assert item["eligible"] and item["etaMinutes"] == 19
    assert assess(d, r, p, f | {"maxEta": 18})["reasons"] == ["ETA"]
    assert assess(d, r, p, f | {"exclude": ["dairy"], "diet": "jain"})["reasons"] == [
        "DIET",
        "ALLERGEN",
    ]
    assert assess(d, r, p, f | {"minDishRating": 4.7})["reasons"] == ["RATING"]
    assert not any(
        assess(x, r, p, f)["eligible"] for x in (d | {"price_paise": 35000}, d | {"spice_level": 2})
    )
    other = item | {"name": "Jeera Rice", "etaMinutes": 1}
    assert rank(item, f) < rank(other, f)
    assert rank(item, f | {"sort": "fastest"}) > rank(other, f | {"sort": "fastest"})
    assert rank(item, f) < rank(item | {"id": "D0002"}, f)


def test_menu_safety(api, identities):
    injected = [
        r
        for r in json.loads((ROOT / "data/restaurants.json").read_text())
        if not r["description"].endswith("cooked fresh.")
    ]
    assert len(injected) == 8
    for venue in injected:
        headers = identities(city=venue["city"])
        res = api.get("/api/restaurants/" + venue["id"] + "/menu", headers=headers)
        assert res.status_code == 200 and "description" not in res.text
        assert venue["description"] not in res.text


def test_pagination_and_closed(api, auth):
    def get(q):
        return api.get("/api/restaurants?" + q, headers=auth).json()

    first = get("limit=2")
    assert first["restaurants"][1] == get("offset=1&limit=1")["restaurants"][0]
    closed = get("restaurant=R013&openOnly=false")["restaurants"][0]
    assert not closed["isOpen"] and not closed["matches"][0]["eligible"]
