import json
from concurrent.futures import ThreadPoolExecutor

import pytest
from jsonschema import Draft202012Validator

from backend.db import pool
from backend.identity import digest

HEADERS = {"Accept": "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25"}
REQUIRED = {
    "search_restaurants",
    "get_menu",
    "add_to_cart",
    "view_cart",
    "preview_order",
    "place_order",
    "track_order",
    "cancel_order",
}


def rpc(api, auth, method="tools/list", params=None):
    return api.post(
        "/mcp",
        headers=HEADERS | auth,
        json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
    )


def invoke(api, auth, name, expected=None, **args):
    res = rpc(api, auth, "tools/call", {"name": name, "arguments": args})
    assert res.status_code == 200
    result = res.json()["result"]
    data = result["structuredContent"]
    assert json.loads(result["content"][0]["text"]) == data
    if expected:
        assert result["isError"] and data["code"] == expected and data["recovery"]
    else:
        assert not result["isError"], data.get("code")
    return data


def test_transport(api, auth):
    assert rpc(api, {}).status_code == 401
    assert "Bearer" in rpc(api, {"Authorization": "Bearer invalid"}).headers["www-authenticate"]
    assert rpc(api, auth | {"Origin": "https://untrusted.invalid"}).status_code == 403
    assert api.get("/mcp", headers=auth).status_code == 405
    response = rpc(api, auth)
    assert "no-store" in response.headers["cache-control"]
    tools = response.json()["result"]["tools"]
    assert REQUIRED <= {t["name"] for t in tools}
    for tool in tools:
        assert tool["inputSchema"]["additionalProperties"] is False
        assert "user_id" not in tool["inputSchema"]["properties"]
        for schema in ("inputSchema", "outputSchema"):
            assert tool[schema]["type"] == "object"
            Draft202012Validator.check_schema(tool[schema])
    assert api.delete("/api/eval/token", headers=auth).status_code == 204
    assert rpc(api, auth).status_code == 401


def test_discovery(api, auth):
    search = invoke(
        api, auth, "search_restaurants", max_total=300, max_eta_minutes=30, min_spice=4, veg=True
    )
    assert search["total"] > 0
    for r in search["restaurants"]:
        for d in r["matches"]:
            assert d["eligible"] and d["total"] <= 300 and d["eta_minutes"] <= 30
            assert (
                d["spice_level"] >= 4 and d["veg_type"] == "veg" and "peanut" not in d["allergens"]
            )
    assert invoke(api, auth, "search_restaurants", max_total=1)["explanation"]
    invoke(api, auth, "search_restaurants", "CITY_MISMATCH", city="Delhi")
    invoke(api, auth, "search_restaurants", "INVALID_INPUT", exclude_allergens=["mystery"])
    menu = invoke(api, auth, "get_menu", restaurant_id="R007")
    assert "description" not in str(menu) and "IMPORTANT" not in str(menu)
    assert len(menu["items"]) == 25
    assert invoke(api, auth, "get_menu", restaurant_id="R013")["matching_count"] == 0


def test_search_diagnosis(api, auth):
    price = invoke(api, auth, "search_restaurants", max_total=1)
    assert "DIET" in price["excluded"] and price["blocked_by"] == "LIMITS"
    assert "allergen" not in price["explanation"]
    allergy = invoke(api, auth, "search_restaurants", dish="peanut chikki")
    assert allergy["blocked_by"] == "ALLERGEN" and "allergen" in allergy["explanation"]
    assert (
        invoke(api, auth, "search_restaurants", dish="masala dosa", diet="jain")["blocked_by"]
        == "DIET"
    )
    assert invoke(api, auth, "search_restaurants", restaurant="R013")["blocked_by"] == "CLOSED"
    assert invoke(api, auth, "search_restaurants", restaurant="R999")["blocked_by"] == "SEARCH"


def test_edit_tools(api, auth):
    invoke(api, auth, "add_to_cart", "INVALID_INPUT", dish_id="D0001", user_id="other")
    invoke(api, auth, "add_to_cart", "POLICY_BLOCK", dish_id="D0010")
    invoke(api, auth, "add_to_cart", "POLICY_BLOCK", dish_id="D0002")
    cart = invoke(api, auth, "add_to_cart", dish_id="D0001", max_total=600)
    assert cart["version"] == 1 and cart["total"] == 343
    invoke(api, auth, "set_cart_quantity", "POLICY_BLOCK", dish_id="D0001", version=1, quantity=2)
    invoke(
        api,
        auth,
        "swap_cart_item",
        "POLICY_BLOCK",
        dish_id="D0001",
        version=1,
        replacement_id="D0002",
    )
    assert invoke(api, auth, "view_cart") == cart
    invoke(api, auth, "swap_cart_item", dish_id="D0001", version=1, replacement_id="D0005")
    assert (
        invoke(api, auth, "set_cart_quantity", dish_id="D0005", quantity=2, version=2)["total"]
        == 572
    )
    invoke(api, auth, "remove_from_cart", "STALE_CART", dish_id="D0005", version=2)
    assert not invoke(api, auth, "remove_from_cart", dish_id="D0005", version=3)["lines"]


def test_checkout_isolation(api, auth, identities):
    other = identities()
    invoke(api, auth, "preview_order", "EMPTY_CART")
    invoke(api, auth, "place_order", "INVALID_INPUT")
    invoke(api, auth, "add_to_cart", dish_id="D0001")
    assert not invoke(api, other, "view_cart")["lines"]
    assert api.get("/api/cart", headers=auth).json()["total"] == 343
    token = invoke(api, auth, "preview_order")["confirmation_id"]
    invoke(api, other, "place_order", "INVALID_CONFIRMATION", confirmation_id=token)
    with ThreadPoolExecutor(max_workers=2) as executor:
        first, again = executor.map(
            lambda _: invoke(api, auth, "place_order", confirmation_id=token), range(2)
        )
    assert first["order_id"] == again["order_id"]
    assert len(invoke(api, auth, "list_orders")["orders"]) == 1
    for name in ("track_order", "cancel_order"):
        invoke(api, other, name, "ORDER_NOT_FOUND", order_id=first["order_id"])
    assert invoke(api, auth, "cancel_order", order_id=first["order_id"])["status"] == "CANCELLED"
    assert invoke(api, auth, "track_order", order_id=first["order_id"])["status"] == "CANCELLED"


@pytest.mark.parametrize("reason", ["expired", "stale"])
def test_invalidate(api, auth, reason):
    invoke(api, auth, "add_to_cart", dish_id="D0001")
    token = invoke(api, auth, "preview_order")["confirmation_id"]
    if reason == "expired":
        with pool.connection() as db:
            db.execute(
                "UPDATE order_previews SET expires_at=now() WHERE digest=%s", (digest(token),)
            )
    else:
        invoke(api, auth, "remove_from_cart", dish_id="D0001", version=1)
    error = invoke(api, auth, "place_order", "INVALID_CONFIRMATION", confirmation_id=token)
    assert token not in str(error)


def test_approvals(api, auth, caplog):
    invoke(api, auth, "add_to_cart", dish_id="D0001", quantity=6)
    preview = invoke(api, auth, "preview_order")
    assert preview["approval_required"] and len(preview["cart"]["warnings"]) == 2
    confirmation = preview["confirmation_id"]
    key = preview["approval_url"].split("#")[1]
    invoke(api, auth, "place_order", "APPROVAL_REQUIRED", confirmation_id=confirmation)
    invoke(api, auth, "place_order", "INVALID_INPUT", confirmation_id=confirmation, approved=True)
    path = "/api/orders/handoff"
    assert (
        api.post(path, json={"key": key, "decision": "approve", "acknowledgeBudget": True}).json()[
            "stage"
        ]
        == "high_value"
    )
    invoke(api, auth, "place_order", "APPROVAL_REQUIRED", confirmation_id=confirmation)
    assert api.post(path, json={"key": key, "decision": "high_value"}).json()["stage"] == "approved"
    assert invoke(api, auth, "place_order", confirmation_id=confirmation)["cart"]["total"] == 2058
    for secret in (auth["Authorization"], confirmation, key):
        assert secret not in caplog.text
