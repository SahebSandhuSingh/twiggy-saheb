"""A browser turn uses a short-lived MCP credential scoped to its existing session."""

import base64
import hmac
import os
import time
from contextlib import asynccontextmanager

import httpx
from cryptography.fernet import Fernet, InvalidToken
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

from ..identity import KEY, Actor, unauthorized
from ..models import Problem


def box(domain):
    return Fernet(base64.urlsafe_b64encode(hmac.digest(KEY, domain, "sha256")))


tickets = box(b"twiggy/mcp/session/v1")
previews = box(b"twiggy/genie/preview/v1")


def resolve_session(db, token):
    try:
        credential = tickets.decrypt(token, ttl=90).decode()
    except (InvalidToken, ValueError) as exc:
        raise unauthorized() from exc
    row = db.execute(
        """SELECT user_id FROM sessions WHERE id=%s AND expires_at>clock_timestamp()""",
        (credential,),
    ).fetchone()
    if not row:
        raise unauthorized()
    return Actor(row["user_id"], credential, False)


@asynccontextmanager
async def connect(actor, transport=None):
    if actor.external:
        raise unauthorized()
    url = f"http://127.0.0.1:{int(os.environ.get('TWIGGY_API_PORT', '8000'))}/mcp"
    token = tickets.encrypt(actor.credential.encode()).decode()
    async with (
        httpx.AsyncClient(
            headers={"Authorization": "Bearer tg_genie_" + token},
            trust_env=False,
            transport=transport,
            timeout=10,
        ) as client,
        streamable_http_client(url, http_client=client) as (read, write, _),
        ClientSession(read, write) as session,
    ):
        await session.initialize()
        await session.list_tools()
        yield session


class Tools:
    """The planner can never select placement or cancellation from its action list."""

    def __init__(self, session, emit):
        self.session = session
        self.emit = emit
        self.trace = []
        self.calls = 0
        self.order = None
        self.guard = None

    def scene(self, kind, items, **details):
        # Only the public fields needed to animate verified tool results.
        keys = (
            "dish_id",
            "name",
            "restaurant_name",
            "eta_minutes",
            "total",
            "quantity",
            "restaurant_rating",
        )
        cards = [{k: d[k] for k in keys if k in d} for d in items[:8]]
        self.emit("scene", {"kind": kind, "items": cards, **details})

    async def call(self, name, **args):
        if name not in {
            "view_cart",
            "search_restaurants",
            "get_menu",
            "add_to_cart",
            "set_cart_quantity",
            "remove_from_cart",
            "swap_cart_item",
            "preview_order",
            "track_order",
            "list_orders",
        }:
            raise Problem("INVALID_TOOL", "This operation requires a separate confirmation.")
        return await self._invoke(name, args)

    async def place_approved(self, token):
        return await self._invoke("place_order", {"confirmation_id": token})

    async def cancel_confirmed(self, order_id):
        return await self._invoke("cancel_order", {"order_id": order_id})

    async def _invoke(self, name, args):
        if self.calls >= 9:
            raise Problem("STEP_LIMIT", "I stopped at the tool limit. Please check your cart.")
        self.calls += 1
        self.emit("working", {"name": name})
        start = time.monotonic()
        outcome = "interrupted"
        try:
            result = await self.session.call_tool(name, args)
            data = result.structuredContent
            if result.isError:
                outcome = data["code"]
                raise Problem(outcome, data["error"])
            outcome = "ok"
            if name in {"add_to_cart", "swap_cart_item", "set_cart_quantity", "remove_from_cart"}:
                self.scene("bag", data["lines"], total=data["total"])
            if name in {"place_order", "track_order", "cancel_order"}:
                self.order = {"id": data["order_id"], "status": data["status"]}
            return data
        finally:
            item = {
                "name": name,
                "ms": round((time.monotonic() - start) * 1000),
                "outcome": outcome,
            }
            self.trace.append(item)
            self.emit("tool", item)
