import base64
import hashlib
import secrets
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import pytest
from fastapi import Response

from backend.db import ORIGIN, pool
from backend.identity import COOKIE, open_session, save_profile
from backend.models import Profile
from backend.serve import configure

CALLBACK = "https://claude.ai/api/mcp/auth_callback"
RESOURCE = ORIGIN + "/mcp"


def test_render_port_and_origin(monkeypatch):
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.setenv("PORT", "10000")
    monkeypatch.setenv("TWIGGY_API_PORT", "8000")
    for url in ["http://localhost:3000", "http://example.org", "https://example.org/path"]:
        monkeypatch.setenv("BETTER_AUTH_URL", url)
        with pytest.raises(ValueError):
            configure()
    monkeypatch.setenv("BETTER_AUTH_URL", "https://example.org")
    assert configure() == 10000


def test_metadata_and_callback_validation(api):
    assert api.get("/api/health").json() == {"ready": True, "oauth": True}
    challenge = api.post("/mcp", json={}).headers["www-authenticate"]
    assert "oauth-protected-resource/mcp" in challenge
    assert api.get("/.well-known/oauth-protected-resource/mcp").json()["resource"] == RESOURCE
    assert api.get("/.well-known/oauth-authorization-server").json()["issuer"] == ORIGIN
    reg = api.post("/register", json={"redirect_uris": ["https://example.org/callback"]})
    assert reg.status_code == 400
    assert api.post("/token", data={"resource": "https://other.invalid/mcp"}).status_code == 400


def test_client_secret_basic_without_form_id(api):
    reg = (
        api.post(
            "/register",
            json={"redirect_uris": [CALLBACK], "token_endpoint_auth_method": "client_secret_basic"},
        )
        .raise_for_status()
        .json()
    )
    client_id = reg["client_id"]
    try:
        request = {"grant_type": "refresh_token", "refresh_token": "invalid"}
        # An authenticated client reaches grant validation even with no ID in the form.
        response = api.post("/token", auth=(client_id, reg["client_secret"]), data=request)
        assert response.json()["error"] == "invalid_grant"
        assert api.post("/token", auth=(client_id, "wrong"), data=request).status_code == 401
    finally:
        with pool.connection() as db:
            db.execute("DELETE FROM assistant_clients WHERE id=%s", (client_id,))


def test_linked_order_and_revocation(api):
    api.cookies.clear()
    resp = Response()
    uid = str(uuid4())
    with pool.connection() as db:
        user = db.execute(
            "INSERT INTO users(id,name,email) VALUES(%s,'Test',%s) RETURNING *",
            (uid, uid + "@example.com"),
        ).fetchone()
        save_profile(
            db,
            uid,
            Profile(
                city="Bengaluru",
                address="Test address 5",
                diet="veg",
                allergens=["peanut"],
                budget=500,
            ),
        )
        open_session(db, resp, user)
    cookie = resp.headers["set-cookie"].split(";", 1)[0].split("=", 1)[1]
    client = None
    try:
        reg = api.post(
            "/register", json={"redirect_uris": [CALLBACK], "token_endpoint_auth_method": "none"}
        )
        assert reg.is_success, reg.text
        client = reg.json()["client_id"]
        verifier = secrets.token_urlsafe(48)
        challenge = (
            base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
            .decode()
            .rstrip("=")
        )
        args = {"client_id": client, "redirect_uri": CALLBACK, "resource": RESOURCE}

        bad_request = api.get(
            "/authorize",
            params=dict(args, response_type="code", state="test"),
            follow_redirects=False,
        )
        error = parse_qs(urlsplit(bad_request.headers["location"]).query)
        assert "error" in error and error["iss"] == [ORIGIN]

        def start():
            res = api.get(
                "/authorize",
                params=dict(
                    args,
                    response_type="code",
                    state="test",
                    code_challenge_method="S256",
                    code_challenge=challenge,
                ),
                follow_redirects=False,
            )
            assert res.headers["location"].startswith(ORIGIN + "/connect#")
            return urlsplit(res.headers["location"]).fragment

        def decide(key, decision):
            return api.post("/api/connections/consent", json={"key": key, "decision": decision})

        key = start()
        assert decide(key, "view").status_code == 401
        api.cookies.set(COOKIE, cookie)
        assert decide(key, "allow").status_code == 403
        assert decide(key, "view").json()["provider"] == "Claude"
        assert "access_denied" in decide(key, "deny").json()["redirect"]
        assert not decide(key, "allow").is_success
        key = start()
        assert decide(key, "view").is_success
        link = decide(key, "allow").json()["redirect"]
        assert link.startswith(CALLBACK + "?")
        query = parse_qs(urlsplit(link).query)
        assert query["state"] == ["test"] and query["iss"] == [ORIGIN]
        token = dict(
            args, grant_type="authorization_code", code=query["code"][0], code_verifier=verifier
        )
        assert api.post("/token", data=token | {"code_verifier": "x" * 64}).status_code == 400
        grant = api.post("/token", data=token).raise_for_status().json()
        assert api.post("/token", data=token).status_code == 400

        def tool(name, **values):
            result = api.post(
                "/mcp",
                headers={
                    "Authorization": "Bearer " + grant["access_token"],
                    "Accept": "application/json, text/event-stream",
                },
                json={
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": {"name": name, "arguments": values},
                },
            )
            if result.status_code == 401:
                return {"code": "UNAUTHORIZED"}
            return result.json()["result"]["structuredContent"]

        assert (
            api.get(
                "/api/profile", headers={"Authorization": "Bearer " + grant["access_token"]}
            ).status_code
            == 401
        )
        assert tool("add_to_cart", dish_id="D0001")["total"] == 343
        p = tool("preview_order")
        assert p["approval_required"]
        assert (
            tool("place_order", confirmation_id=p["confirmation_id"])["code"] == "APPROVAL_REQUIRED"
        )
        approval = {"key": urlsplit(p["approval_url"]).fragment, "decision": "approve"}
        api.cookies.clear()
        assert api.post("/api/orders/handoff", json=approval).status_code == 401
        api.cookies.set(COOKIE, cookie)
        assert api.post("/api/orders/handoff", json=approval).json()["stage"] == "approved"
        assert tool("place_order", confirmation_id=p["confirmation_id"])["order_id"]
        refresh = {
            "client_id": client,
            "grant_type": "refresh_token",
            "refresh_token": grant["refresh_token"],
            "resource": RESOURCE,
        }
        new = api.post("/token", data=refresh).raise_for_status().json()
        assert api.post("/token", data=refresh).status_code == 400
        assert tool("view_cart")["code"] == "UNAUTHORIZED"
        grant = new
        assert tool("view_cart")["total"] == 0
        connection = api.get("/api/connections").json()[0]
        assert api.post("/api/connections/" + connection["id"] + "/disconnect", json={}).is_success
        assert tool("view_cart")["code"] == "UNAUTHORIZED"
    finally:
        api.cookies.clear()
        with pool.connection() as db:
            db.execute("DELETE FROM users WHERE id=%s", (uid,))
            db.execute("DELETE FROM assistant_clients WHERE id=%s", (client,))
