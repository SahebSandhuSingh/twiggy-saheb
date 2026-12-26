from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlparse
from uuid import uuid4

import pytest

from backend.cart import change_cart
from backend.checkout import place_order, preview_order
from backend.db import pool
from backend.identity import Actor, digest
from backend.models import Add, Problem


class Shop:
    def __init__(self, api, auth):
        self.api, self.auth = api, auth

    def post(self, path, status=200, **data):
        result = self.api.post("/api/" + path, headers=self.auth, json=data)
        assert result.status_code == status, result.text
        return result.json()

    def get(self, path="cart", status=200):
        result = self.api.get("/api/" + path, headers=self.auth)
        assert result.status_code == status
        return result.json()

    def add(self, dish="D0001", qty=1, version=0, status=200, **extra):
        return self.post(
            "cart", status, action="add", dishId=dish, quantity=qty, version=version, **extra
        )

    def preview(self, qty=1):
        return self.post("orders/preview", version=self.add(qty=qty)["version"])

    def place(self, token, status=200):
        return self.post("orders/place", status, confirmation_id=token)


@pytest.fixture
def shop(api, auth):
    return Shop(api, auth)


def pair(fn):
    with ThreadPoolExecutor(max_workers=2) as executor:
        return list(executor.map(lambda _: fn(), range(2)))


def test_policy_and_atomic_edits(shop):
    for dish in ("D0002", "D0010", "D0301", "D0026"):
        shop.add(dish, status=409)
    shop.add("D9999", status=404)
    for n in (0, -1, 101, True, 1.5):
        shop.add(qty=n, status=400)
    first = shop.add()
    assert first["version"] == 1
    for replacement in ("D0002", "D2114"):
        shop.post("cart", 409, action="swap", version=1, dishId="D0001", replacementId=replacement)
    assert shop.add("D2114", version=1, status=409)["code"] == "SWITCH_REQUIRED"
    assert shop.get() == first
    swapped = shop.post("cart", action="swap", version=1, dishId="D0001", replacementId="D0005")
    assert swapped["total"] == 286
    changed = shop.add("D2114", version=2, switchRestaurant=True)
    assert changed["restaurant"]["id"] == "R085" and len(changed["lines"]) == 1


def test_constraints(shop):
    first = shop.add(constraints={"maxTotal": 500, "exclude": ["soy"]})
    shop.post("cart", 409, action="set", dishId="D0001", quantity=2, version=1)
    shop.post("cart", 403, action="limit", maxTotal=None, version=1)
    shop.add(version=1, status=409, constraints={"maxTotal": 900})
    assert first == shop.get()
    assert shop.post("cart", action="remove", version=1, dishId="D0001")["constraints"] == {}
    shop.add(version=2, status=409, constraints={"maxEta": 1})


def test_competing_edits(shop):
    def edit():
        return shop.api.post(
            "/api/cart", json={"version": 0, "dishId": "D0001", "action": "add"}, headers=shop.auth
        )

    results = pair(edit)
    assert sorted(r.status_code for r in results) == [200, 409]
    assert shop.add(status=409)["cart"]["version"] == 1
    multi = shop.add("D0005", version=1)
    assert multi["etaMinutes"] == 30 + multi["travelMinutes"]
    assert multi["total"] == 629 and multi["overBudget"]


def test_missing_expired_and_stale(shop):
    shop.post("orders/preview", 409, version=0)
    shop.post("orders/place", 400)
    shop.place("fake", 400)
    shop.place("a" * 43, 409)
    old = shop.preview()
    current = shop.post("orders/preview", version=1)
    shop.place(old["confirmation_id"], 409)
    with pool.connection() as db:
        db.execute(
            "UPDATE order_previews SET expires_at=now() WHERE digest=%s",
            (digest(current["confirmation_id"]),),
        )
    shop.place(current["confirmation_id"], 409)
    latest = shop.post("orders/preview", version=1)
    shop.add("D0005", version=1)
    shop.place(latest["confirmation_id"], 409)
    assert shop.get("orders") == []


def test_session_approval_and_profile_invalidation(api):
    profile = {
        "city": "Bengaluru",
        "diet": "veg",
        "budget": 500,
        "address": "Test street",
        "allergens": [],
    }
    creds = {"email": str(uuid4()) + "@example.com", "password": str(uuid4())}
    user = api.post("/api/auth/sign-up/email", json=creds | {"name": "Shopper"}).json()["user"]
    shop = Shop(api, {})
    try:
        assert api.put("/api/profile", json=profile).status_code == 200
        token = shop.preview()["confirmation_id"]
        assert shop.place(token, 409)["code"] == "APPROVAL_REQUIRED"
        shop.post("orders/approve", confirmation_id=token, decision="decline")
        shop.place(token, 409)
        token = shop.post("orders/preview", version=1)["confirmation_id"]
        shop.post("orders/approve", confirmation_id=token, decision="approve")
        assert api.post("/api/auth/sign-in/email", json=creds).status_code == 200
        shop.place(token, 409)
        token = shop.post("orders/preview", version=1)["confirmation_id"]
        shop.post("orders/approve", confirmation_id=token, decision="approve")
        assert api.put("/api/profile", json=profile | {"address": "New street"}).status_code == 200
        shop.place(token, 409)
        assert api.put("/api/profile", json=profile | {"diet": "jain"}).status_code == 200
        assert shop.get()["problems"]
        shop.post("orders/preview", 409, version=3)
        assert not shop.post("cart", action="clear", version=3)["lines"]
    finally:
        api.cookies.clear()
        with pool.connection() as db:
            db.execute("DELETE FROM users WHERE id=%s", (user["id"],))


def test_caller_cap(shop):
    key = digest(shop.auth["Authorization"][7:])
    with pool.connection() as db:
        uid = db.execute("SELECT user_id FROM eval_credentials WHERE digest=%s", (key,)).fetchone()[
            "user_id"
        ]
    limited = Actor(uid, key, True, 342)
    with pytest.raises(Problem, match="spending limit"), pool.connection() as db:
        change_cart(db, limited, Add(action="add", version=0, dishId="D0001"))
    pending = shop.preview()
    with pytest.raises(Problem, match="spending limit"), pool.connection() as db:
        preview_order(db, limited, 1)
    with pytest.raises(Problem, match="spending limit"), pool.connection() as db:
        place_order(db, limited, pending["confirmation_id"])
    assert shop.get() == pending["cart"]


def set_price(amount):
    with pool.connection() as db:
        db.execute("UPDATE dishes SET price_paise=%s WHERE id='D0001'", (amount * 100,))


def test_changed_catalogue(shop):
    token = shop.preview()["confirmation_id"]
    try:
        set_price(350)
        assert shop.place(token, 409)["code"] == "CHANGED_PREVIEW"
        token = shop.post("orders/preview", version=1)["confirmation_id"]
        with pool.connection() as db:
            db.execute("UPDATE restaurants SET is_open=false WHERE id='R001'")
        shop.place(token, 409)
        shop.post("orders/preview", 409, version=1)
        assert shop.get("orders") == []
    finally:
        set_price(343)
        with pool.connection() as db:
            db.execute("UPDATE restaurants SET is_open=true WHERE id='R001'")


@pytest.mark.parametrize("amount", [1999, 2000, 2001])
def test_threshold(api, identities, amount):
    shop = Shop(api, identities(budget=3000))
    try:
        set_price(amount)
        pending = shop.preview()
        token = pending["confirmation_id"]
        if amount > 2000:
            key = urlparse(pending["approval_url"]).fragment
            assert shop.post("orders/handoff", key=key, decision="approve")["stage"] == "high_value"
            shop.place(token, 409)
            shop.post("orders/handoff", key=key, decision="high_value")
        else:
            assert "approval_url" not in pending
        assert shop.place(token)["cart"]["total"] == amount
    finally:
        set_price(343)


def test_budget_and_second_approval(shop):
    pending = shop.preview(6)
    key = urlparse(pending["approval_url"]).fragment
    token = pending["confirmation_id"]
    shop.place(token, 409)
    shop.post(
        "orders/approve", 403, confirmation_id=token, decision="approve", acknowledgeBudget=True
    )
    shop.post("orders/handoff", 409, key=key, decision="high_value")
    assert (
        shop.post("orders/handoff", 409, key=key, decision="approve")["code"]
        == "BUDGET_ACK_REQUIRED"
    )
    shop.post("orders/handoff", key=key, decision="approve", acknowledgeBudget=True)
    shop.post("orders/handoff", 409, key=key, decision="approve", acknowledgeBudget=True)
    shop.place(token, 409)
    shop.post("orders/handoff", key=key, decision="high_value")
    assert shop.place(token)["cart"]["total"] == 2058
    shop.post("orders/handoff", 409, key=key, decision="view")


def shift(order, seconds):
    with pool.connection() as db:
        db.execute(
            """UPDATE orders SET created_at=now()-make_interval(secs=>%s) WHERE id=%s""",
            (seconds, order),
        )
        db.execute(
            """UPDATE order_events SET occurred_at=(SELECT created_at FROM orders WHERE id=%s)
                      WHERE order_id=%s AND status='PLACED'""",
            (order, order),
        )


def test_concurrent_placement_and_cancellation(shop, identities):
    other = Shop(shop.api, identities())
    token = shop.preview()["confirmation_id"]
    other.place(token, 409)
    a, b = pair(lambda: shop.place(token))
    assert a["id"] == b["id"] and a["status"] == "PLACED"
    assert not shop.get()["lines"] and len(shop.get("orders")) == 1
    path = "orders/" + a["id"]
    other.get(path, 404)
    other.post(path + "/cancel", 404)
    shift(a["id"], 12)
    x, y = pair(lambda: shop.post(path + "/cancel"))
    assert x == y
    assert [e["status"] for e in x["events"]] == ["PLACED", "ACCEPTED", "CANCELLED"]
    assert shop.place(token)["status"] == "CANCELLED"


def test_late_cancellation(shop):
    oid = shop.place(shop.preview()["confirmation_id"])["id"]
    path = "orders/" + oid
    shift(oid, 35)
    assert shop.post(path + "/cancel", 409)["code"] == "TOO_LATE"
    assert shop.get(path)["status"] == "PREPARING"


def test_catchup_after_restart(shop):
    oid = shop.place(shop.preview()["confirmation_id"])["id"]
    path = "orders/" + oid
    shift(oid, 120)
    assert shop.get(path)["status"] == "DELIVERED"
    assert [e["status"] for e in shop.get(path)["events"]] == [
        "PLACED",
        "ACCEPTED",
        "PREPARING",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
    ]
