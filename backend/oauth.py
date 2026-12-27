"""Account linking for the MCP endpoint. The SDK validates clients, redirects and PKCE."""

import os
import re
import secrets
from functools import wraps
from typing import Literal
from urllib.parse import urlencode
from uuid import UUID, uuid4

from anyio import to_thread
from cryptography.fernet import InvalidToken
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from mcp.server.auth.provider import (
    AccessToken,
    AuthorizationCode,
    AuthorizeError,
    RefreshToken,
    RegistrationError,
    TokenError,
)
from mcp.server.auth.routes import create_auth_routes
from mcp.server.auth.settings import ClientRegistrationOptions, RevocationOptions
from mcp.shared.auth import OAuthClientInformationFull, OAuthToken
from psycopg.types.json import Jsonb
from pydantic import AnyHttpUrl, Field

from .db import ORIGIN, pool
from .genie.client import box
from .identity import (
    Actor,
    actor_for,
    digest,
    profile_for,
    rate_limit,
    unauthorized,
    verify,
)
from .models import Input, Problem

ENABLED = os.getenv("TWIGGY_OAUTH") == "on"
RESOURCE = ORIGIN + "/mcp"
DISCOVERY = "/.well-known/oauth-protected-resource"
SCOPE = "mcp"
router = APIRouter()
vault = box(b"oauth-registration-v1")
METHODS = ["none", "client_secret_post", "client_secret_basic"]


def provider_name(uri):
    if uri == "https://claude.ai/api/mcp/auth_callback":
        return "Claude"
    if uri == "https://chatgpt.com/connector_platform_oauth_redirect" or re.fullmatch(
        r"https://chatgpt\.com/connector/oauth/[A-Za-z0-9_-]{1,180}", uri
    ):
        return "ChatGPT"
    raise RegistrationError("invalid_redirect_uri", "Register an exact ChatGPT or Claude callback.")


def worker(fn):
    # SDK provider hooks are async. Keep synchronous Psycopg transactions off the event loop.
    @wraps(fn)
    async def run(*args, **kwargs):
        return await to_thread.run_sync(lambda: fn(*args, **kwargs))

    return run


def fetch(sql, *args):
    with pool.connection() as db:
        return db.execute(sql, args).fetchone()


def rotate(client, value, *, refresh):
    access = "tg_app_" + secrets.token_urlsafe(32)
    renewal = "tg_refresh_" + secrets.token_urlsafe(40)
    # Exactly one exchange can consume a given code or refresh token.
    match = "refresh_digest" if refresh else "code_digest"
    row = fetch(
        f"""UPDATE assistant_grants SET
        params=NULL, code_digest=NULL, access_digest=%s, refresh_digest=%s,
        access_until=now()+interval '1 hour', expires_at=now()+interval '14 days'
        WHERE {match}=%s AND client_id=%s AND resource=%s AND expires_at>clock_timestamp()
        RETURNING id""",
        digest(access),
        digest(renewal),
        digest(value),
        client.client_id,
        RESOURCE,
    )
    if not row:
        raise TokenError("invalid_grant", "Grant expired or already exchanged.")
    return OAuthToken(access_token=access, refresh_token=renewal, expires_in=3600, scope=SCOPE)


class Provider:
    @worker
    def register_client(self, client_info):
        rate_limit("oauth-register")
        uris = client_info.redirect_uris or []
        if len(uris) != 1:
            raise RegistrationError("invalid_redirect_uri", "One callback is required.")
        provider_name(str(uris[0]))
        if client_info.token_endpoint_auth_method not in METHODS or client_info.scope != SCOPE:
            raise RegistrationError(
                "invalid_client_metadata", "Unsupported client authentication or scope."
            )
        data = vault.encrypt(client_info.model_dump_json().encode()).decode()
        with pool.connection() as db:
            db.execute(
                "INSERT INTO assistant_clients(id,encrypted_metadata) VALUES (%s,%s)",
                (client_info.client_id, data),
            )

    @worker
    def get_client(self, client_id):
        row = fetch("SELECT encrypted_metadata FROM assistant_clients WHERE id=%s", client_id)
        if row:
            try:
                return OAuthClientInformationFull.model_validate_json(
                    vault.decrypt(row["encrypted_metadata"].encode())
                )
            except InvalidToken:
                return None

    @worker
    def authorize(self, client, params):
        if params.resource not in (None, RESOURCE):
            raise AuthorizeError("invalid_request", "Incorrect resource.")
        if (
            not re.fullmatch(r"[A-Za-z0-9_-]{43}", params.code_challenge)
            or not params.state
            or len(params.state) > 1024
        ):
            raise AuthorizeError("invalid_request", "State and an S256 challenge are required.")
        rate_limit("oauth-authorize")
        key = secrets.token_urlsafe(32)
        with pool.connection() as db:
            db.execute(
                """INSERT INTO assistant_grants(id,client_id,provider,resource,params,request_digest,expires_at)
            VALUES (%s,%s,%s,%s,%s,%s,now()+interval '10 minutes')""",
                (
                    uuid4(),
                    client.client_id,
                    provider_name(str(params.redirect_uri)),
                    RESOURCE,
                    Jsonb(params.model_dump(mode="json")),
                    digest(key),
                ),
            )
        return f"{ORIGIN}/connect#{key}"

    @worker
    def load_authorization_code(self, client, authorization_code):
        row = fetch(
            """SELECT params,expires_at,user_id FROM assistant_grants
            WHERE code_digest=%s AND client_id=%s AND resource=%s AND expires_at>now()""",
            digest(authorization_code),
            client.client_id,
            RESOURCE,
        )
        if row:
            p = row["params"]
            return AuthorizationCode(
                code=authorization_code,
                client_id=client.client_id,
                subject=row["user_id"],
                code_challenge=p["code_challenge"],
                redirect_uri=p["redirect_uri"],
                redirect_uri_provided_explicitly=p["redirect_uri_provided_explicitly"],
                scopes=[SCOPE],
                expires_at=row["expires_at"].timestamp(),
                resource=RESOURCE,
            )

    @worker
    def exchange_authorization_code(self, client, authorization_code):
        return rotate(client, authorization_code.code, refresh=False)

    @worker
    def load_refresh_token(self, client, refresh_token):
        row = fetch(
            """SELECT user_id,expires_at FROM assistant_grants
            WHERE refresh_digest=%s AND client_id=%s AND resource=%s AND expires_at>now()""",
            digest(refresh_token),
            client.client_id,
            RESOURCE,
        )
        if row:
            return RefreshToken(
                token=refresh_token,
                client_id=client.client_id,
                subject=row["user_id"],
                scopes=[SCOPE],
                resource=RESOURCE,
                expires_at=int(row["expires_at"].timestamp()),
            )

    @worker
    def exchange_refresh_token(self, client, refresh_token, scopes):
        if scopes != [SCOPE]:
            raise TokenError("invalid_scope")
        return rotate(client, refresh_token.token, refresh=True)

    @worker
    def load_access_token(self, token):
        row = fetch(
            """SELECT client_id,user_id,access_until FROM assistant_grants
            WHERE access_digest=%s AND resource=%s AND access_until>now()""",
            digest(token),
            RESOURCE,
        )
        if row:
            return AccessToken(
                token=token,
                client_id=row["client_id"],
                subject=row["user_id"],
                scopes=[SCOPE],
                resource=RESOURCE,
                expires_at=int(row["access_until"].timestamp()),
            )

    @worker
    def revoke_token(self, token):
        hashed = digest(token.token)
        with pool.connection() as db:
            db.execute(
                "DELETE FROM assistant_grants WHERE client_id=%s AND (access_digest=%s OR refresh_digest=%s)",
                (token.client_id, hashed, hashed),
            )


def authenticate_mcp(db, token):
    hashed = digest(token)
    row = db.execute(
        """SELECT user_id FROM assistant_grants WHERE resource=%s
        AND access_digest=%s AND access_until>clock_timestamp()""",
        (RESOURCE, hashed),
    ).fetchone()
    if not row:
        raise unauthorized()
    return Actor(row["user_id"], "oauth:" + hashed, True)


def browser(db, request):
    if "authorization" in request.headers:
        raise unauthorized()
    actor = actor_for(db, request)
    verify(db, actor)
    return actor


class Consent(Input):
    key: str = Field(pattern=r"^[A-Za-z0-9_-]{43}$")
    decision: Literal["view", "allow", "deny"]


@router.post("/api/connections/consent")
def consent(request: Request, data: Consent):
    with pool.connection() as db:
        actor = browser(db, request)
        profile_for(db, actor.user)
        row = db.execute(
            """SELECT * FROM assistant_grants WHERE request_digest=%s
            AND resource=%s AND expires_at>now() FOR UPDATE""",
            (digest(data.key), RESOURCE),
        ).fetchone()
        if not row or row["user_id"] not in (None, actor.user):
            raise Problem(
                "INVALID_REQUEST",
                "This connection link has expired. Start again in your assistant.",
                400,
            )
        p = row["params"]
        if data.decision == "view":
            db.execute(
                "UPDATE assistant_grants SET user_id=%s WHERE id=%s", (actor.user, row["id"])
            )
            return {
                "provider": row["provider"],
                "callback": p["redirect_uri"],
                "email": db.execute(
                    "SELECT email FROM users WHERE id=%s", (actor.user,)
                ).fetchone()["email"],
            }
        if actor.user != row["user_id"]:
            raise Problem("REVIEW_REQUIRED", "Review the connection first.", 403)
        result = {"state": p["state"], "iss": ORIGIN}
        if data.decision == "deny":
            db.execute("DELETE FROM assistant_grants WHERE id=%s", (row["id"],))
            result["error"] = "access_denied"
        else:
            result["code"] = secrets.token_urlsafe(32)
            db.execute(
                """UPDATE assistant_grants SET request_digest=NULL,code_digest=%s,
                expires_at=now()+interval '90 seconds' WHERE id=%s""",
                (digest(result["code"]), row["id"]),
            )
        return {"redirect": p["redirect_uri"] + "?" + urlencode(result)}


@router.get("/api/connections")
def connections(request: Request):
    with pool.connection() as db:
        actor = browser(db, request)
        return db.execute(
            """SELECT id,provider,created_at FROM assistant_grants WHERE
            user_id=%s AND refresh_digest IS NOT NULL AND expires_at>now() ORDER BY created_at DESC""",
            (actor.user,),
        ).fetchall()


@router.post("/api/connections/{grant}/disconnect")
def disconnect(request: Request, grant: UUID):
    with pool.connection() as db:
        actor = browser(db, request)
        db.execute("DELETE FROM assistant_grants WHERE user_id=%s AND id=%s", (actor.user, grant))
        return {"disconnected": True}


@router.get(DISCOVERY)
@router.get(DISCOVERY + "/mcp")
def protected_resource():
    return JSONResponse(
        {
            "resource": RESOURCE,
            "authorization_servers": [ORIGIN],
            "scopes_supported": [SCOPE],
            "bearer_methods_supported": ["header"],
            "resource_name": "Twiggy simulated delivery",
        },
        headers={"Access-Control-Allow-Origin": "*"},
    )


@router.get("/.well-known/oauth-authorization-server")
def metadata():
    # Keep the exact issuer string, including its lack of a trailing slash, across metadata and callbacks.
    return JSONResponse(
        {
            "issuer": ORIGIN,
            "authorization_endpoint": ORIGIN + "/authorize",
            "registration_endpoint": ORIGIN + "/register",
            "token_endpoint": ORIGIN + "/token",
            "revocation_endpoint": ORIGIN + "/revoke",
            "scopes_supported": [SCOPE],
            "response_types_supported": ["code"],
            "grant_types_supported": ["authorization_code", "refresh_token"],
            "token_endpoint_auth_methods_supported": METHODS,
            "code_challenge_methods_supported": ["S256"],
            "authorization_response_iss_parameter_supported": True,
        },
        headers={"Access-Control-Allow-Origin": "*"},
    )


def install(app):
    if ENABLED:
        app.include_router(router)
        for route in create_auth_routes(
            Provider(),
            AnyHttpUrl(ORIGIN),
            client_registration_options=ClientRegistrationOptions(
                enabled=True, valid_scopes=[SCOPE], default_scopes=[SCOPE]
            ),
            revocation_options=RevocationOptions(enabled=True),
        ):
            if route.path in ("/authorize", "/register", "/token", "/revoke"):
                app.router.routes.append(route)
