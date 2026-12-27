"""Exercise the running app over HTTP without importing server code or using an LLM."""

import argparse
import asyncio
import json
from contextlib import asynccontextmanager
from importlib.metadata import version

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

PROFILE = {"city": "Bengaluru", "diet": "veg", "allergens": ["peanut"], "budget": 500}


@asynccontextmanager
async def account(base):
    async with httpx.AsyncClient(base_url=base, trust_env=False, timeout=100) as client:
        res = await client.post("/api/eval/token", json=PROFILE)
        res.raise_for_status()
        client.headers["Authorization"] = "Bearer " + res.json()["token"]
        try:
            yield client
        finally:
            (await client.delete("/api/eval/token")).raise_for_status()


@asynccontextmanager
async def connect(base, client):
    async with (
        streamable_http_client(base + "/mcp", http_client=client) as (read, write, _),
        ClientSession(read, write) as session,
    ):
        info = await session.initialize()
        tools = await session.list_tools()
        print(
            f"Connected to {info.serverInfo.name} with MCP {info.protocolVersion}, {len(tools.tools)} tools"
        )
        yield session


async def call(session, name, expected=None, **args):
    result = await session.call_tool(name, args)
    data = result.structuredContent
    if not data or json.loads(result.content[0].text) != data:
        raise RuntimeError(f"{name} returned inconsistent content")
    code = data.get("code") if result.isError else None
    if code != expected or result.isError != bool(expected):
        raise RuntimeError(f"{name} unexpected result ({code or 'success'})")
    # Report only stable names and codes, never arguments, IDs, tokens or approval URLs.
    print(f"{name} {code or 'ok'}")
    return data


async def journey(base, idle):
    print(f"Official Python MCP SDK {version('mcp')}")
    async with account(base) as a, account(base) as b:
        async with connect(base, a) as first, connect(base, b) as other:
            rules = {"max_total": 300, "max_eta_minutes": 30}
            found = await call(first, "search_restaurants", min_spice=4, **rules)
            venue = found["restaurants"][0]
            menu = await call(
                first, "get_menu", restaurant_id=venue["restaurant_id"], min_spice=4, **rules
            )
            dish = next(d for d in menu["items"] if d["eligible"])
            assert dish["veg_type"] == "veg" and "peanut" not in dish["allergens"]
            await call(first, "add_to_cart", dish_id=dish["dish_id"], **rules)
            assert not (await call(other, "view_cart"))["lines"]
            await call(other, "add_to_cart", "POLICY_BLOCK", dish_id="D0010")
        await asyncio.sleep(idle)
        async with connect(base, a) as first, connect(base, b) as other:
            cart = await call(first, "view_cart")
            assert cart["lines"][0]["dish_id"] == dish["dish_id"]
            preview = await call(first, "preview_order", version=cart["version"])
            assert preview["cart"] == cart and cart["total"] <= 300 and cart["eta_minutes"] <= 30
            key = preview["confirmation_id"]
            await call(other, "place_order", "INVALID_CONFIRMATION", confirmation_id=key)
            order = await call(first, "place_order", confirmation_id=key)
            oid = order["order_id"]
            assert (await call(first, "place_order", confirmation_id=key))["order_id"] == oid
            await call(other, "track_order", "ORDER_NOT_FOUND", order_id=oid)
            await call(first, "track_order", order_id=oid)
            await call(other, "add_to_cart", dish_id="D0001")
            review = await call(other, "preview_order")
            assert review["cart"]["total"] == 343
            second = await call(other, "place_order", confirmation_id=review["confirmation_id"])
            cancelled = await call(other, "cancel_order", order_id=second["order_id"])
            assert cancelled["status"] == "CANCELLED"
            assert len((await call(first, "list_orders"))["orders"]) == 1
    print("MCP journey passed. Both temporary credentials revoked.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="http://localhost:3000")
    parser.add_argument("--idle", type=float, default=2)
    options = parser.parse_args()
    asyncio.run(journey(options.base.rstrip("/"), options.idle))
