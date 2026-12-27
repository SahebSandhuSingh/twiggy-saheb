import base64
import json
from contextlib import asynccontextmanager
from time import perf_counter
from urllib.parse import parse_qs, unquote, urlencode

from anyio import to_thread
from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.datastructures import Headers, MutableHeaders

from . import audit, cart, catalogue, checkout, groups, identity, oauth, orders
from .db import pool
from .genie import chat, safety
from .genie.model import runtime
from .mcp_service.server import endpoint
from .models import Problem


@asynccontextmanager
async def lifespan(app):
    with pool, runtime() as path:
        app.state.model_path = path
        pool.wait()
        async with endpoint.manager.run():
            yield


app = FastAPI(title="Twiggy", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
for module in (audit, identity, catalogue, cart, checkout, orders, groups, chat, safety):
    app.include_router(module.router)


app.router.add_route("/mcp", endpoint)
oauth.install(app)


@app.get("/api/health")
def readiness():
    with pool.connection(timeout=3) as db:
        ready = db.execute("""SELECT EXISTS (SELECT 1 FROM restaurants)
            AND EXISTS (SELECT 1 FROM dishes) AS ready""").fetchone()["ready"]
    return JSONResponse({"ready": ready, "oauth": oauth.ENABLED}, status_code=200 if ready else 503)


@app.exception_handler(Problem)
async def conflict(request, error):
    actor = getattr(request.state, "audit_actor", None)
    action = audit.WRITES.get(request.url.path)
    if actor and action and request.method == "POST" and error.status != 429:
        await to_thread.run_sync(
            audit.record, actor, "web", action, "blocked", error.audit_code, request.state.started
        )
    return JSONResponse(
        error.body,
        status_code=error.status,
        headers={"Retry-After": "10"} if error.status == 429 else None,
    )


@app.exception_handler(RequestValidationError)
async def invalid(request, error):
    return JSONResponse(
        {
            "error": "Invalid request",
            "fields": [".".join(map(str, e["loc"])) for e in error.errors()],
        },
        status_code=400,
    )


class RequestGuard:
    """Enforce the body cap before JSON parsing, including chunked uploads."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def private(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["Cache-Control"] = "private, no-store"
                # The SDK redirects protocol errors directly to a validated callback.
                if oauth.ENABLED and scope["path"] == "/authorize" and message["status"] == 302:
                    location = headers.get("location", "")
                    if "?error=" in location:
                        headers["location"] = location + "&" + urlencode({"iss": oauth.ORIGIN})
            await send(message)

        if scope["method"] not in ("POST", "PUT"):
            return await self.app(scope, receive, private)
        scope.setdefault("state", {})["started"] = perf_counter()
        body = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            chunk = message.get("body", b"")
            if len(body) + len(chunk) > 8192:
                return await JSONResponse({"error": "Request too large"}, 413)(
                    scope, receive, private
                )
            body.extend(chunk)
            if not message.get("more_body"):
                break
        content = Headers(scope=scope).get("content-type", "").partition(";")[0].strip().lower()
        path = scope["path"]
        if oauth.ENABLED and path in {"/authorize", "/token", "/revoke"}:
            if content != "application/x-www-form-urlencoded":
                return await JSONResponse({"error": "invalid_request"}, 415)(
                    scope, receive, private
                )
            params = parse_qs(body.decode("utf-8", "replace"), keep_blank_values=True)
            if any(len(vals) != 1 for vals in params.values()) or params.get(
                "resource", [oauth.RESOURCE]
            ) != [oauth.RESOURCE]:
                return await JSONResponse({"error": "invalid_target"}, 400)(scope, receive, private)
            # The SDK looks up client_id in the form before validating Basic credentials.
            # A confidential client may supply the ID in the Basic header alone.
            authorization = Headers(scope=scope).get("authorization", "")
            if path in {"/token", "/revoke"} and authorization.startswith("Basic "):
                try:
                    decoded = base64.b64decode(authorization[6:], validate=True).decode()
                    client, _ = decoded.split(":", 1)
                    if not client or "client_secret" in params:
                        raise ValueError
                    if "client_id" not in params:
                        body.extend(b"&" + urlencode({"client_id": unquote(client)}).encode())
                except ValueError:
                    return await JSONResponse({"error": "invalid_client"}, 401)(
                        scope, receive, private
                    )
        elif oauth.ENABLED and path == "/register":
            try:
                if content != "application/json" or not isinstance(json.loads(body), dict):
                    raise ValueError
            except (ValueError, UnicodeError):
                return await JSONResponse({"error": "invalid_client_metadata"}, 400)(
                    scope, receive, private
                )
        elif body and content != "application/json":
            return await JSONResponse({"error": "Expected application/json"}, 415)(
                scope, receive, private
            )

        sent = False

        async def replay():
            nonlocal sent
            if sent:
                return await receive()
            sent = True
            return {"type": "http.request", "body": bytes(body), "more_body": False}

        return await self.app(scope, replay, private)


app.add_middleware(RequestGuard)
