from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.datastructures import Headers, MutableHeaders

from . import cart, catalogue, checkout, groups, identity, orders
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
for module in (identity, catalogue, cart, checkout, orders, groups, chat, safety):
    app.include_router(module.router)


app.router.add_route("/mcp", endpoint)


@app.exception_handler(Problem)
async def conflict(request, error):
    return JSONResponse(error.body, status_code=error.status)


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
                MutableHeaders(scope=message)["Cache-Control"] = "private, no-store"
            await send(message)

        if scope["method"] not in ("POST", "PUT"):
            return await self.app(scope, receive, private)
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
        if body and content != "application/json":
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
