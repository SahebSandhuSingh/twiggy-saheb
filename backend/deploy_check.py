"""Verify a user-specified Twiggy deployment without reading its server secrets."""

import argparse
import asyncio
from urllib.parse import urlsplit

import httpx

from .mcp_service.smoke import journey


def origin(value):
    url = urlsplit(value)
    if (
        not url.hostname
        or url.username is not None
        or url.password is not None
        or url.path not in ("", "/")
        or url.query
        or url.fragment
        or not (
            url.scheme == "https"
            or (url.scheme == "http" and url.hostname in ("localhost", "127.0.0.1"))
        )
    ):
        raise argparse.ArgumentTypeError("Supply a bare HTTPS origin or local test URL")
    return value.rstrip("/")


async def verify(base, idle):
    async with httpx.AsyncClient(base_url=base, timeout=100, trust_env=False) as api:
        # The first request can encounter a sleeping backend and a shorter proxy timeout.
        for attempt in range(2):
            health = await api.get("/api/health")
            if attempt == 0 and health.status_code in (502, 503, 504):
                await asyncio.sleep(3)
                continue
            health.raise_for_status()
            if health.json() != {"ready": True, "oauth": True}:
                raise RuntimeError("Check the catalogue and TWIGGY_OAUTH on Render")
            break
        for path in ("/", "/connect", "/approve"):
            page = (await api.get(path)).raise_for_status()
            if "text/html" not in page.headers.get("content-type", ""):
                raise RuntimeError(f"Expected HTML for {path}")
        print("Frontend and catalogue ready")
        discovery = "/.well-known/oauth-protected-resource/mcp"
        anon = await api.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        if anon.status_code != 401 or base + discovery not in anon.headers.get(
            "www-authenticate", ""
        ):
            raise RuntimeError("Check MCP authentication, forwarding and BETTER_AUTH_URL")
        expected = {
            discovery: {"resource": base + "/mcp", "authorization_servers": [base]},
            "/.well-known/oauth-authorization-server": {
                "issuer": base,
                "registration_endpoint": base + "/register",
                "authorization_endpoint": base + "/authorize",
                "token_endpoint": base + "/token",
                "revocation_endpoint": base + "/revoke",
                "code_challenge_methods_supported": ["S256"],
            },
        }
        for path, fields in expected.items():
            doc = (await api.get(path)).raise_for_status().json()
            for field, value in fields.items():
                if doc.get(field) != value:
                    raise RuntimeError(f"Unexpected {field} on {path}. Check BETTER_AUTH_URL")
        print("MCP authentication and OAuth discovery passed")
    await journey(base, idle)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True, type=origin)
    parser.add_argument("--idle", type=float, default=1)
    args = parser.parse_args()
    asyncio.run(verify(args.base, args.idle))
