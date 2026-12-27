import hashlib
import hmac
import os
import re
import secrets
import unicodedata
from dataclasses import dataclass
from uuid import uuid4

from fastapi import APIRouter, Request, Response

from .db import ORIGIN, pool
from .models import CENTERS, Evaluation, Login, Problem, Profile, Register

router = APIRouter(prefix="/api")
SECURE = ORIGIN.startswith("https://")
COOKIE = "__Host-twiggy_session" if SECURE else "twiggy_session"
KEY = os.environ["BETTER_AUTH_SECRET"].encode()
if len(KEY) < 32:
    raise RuntimeError("Configure a session secret of at least 32 bytes")


@dataclass(frozen=True)
class Actor:
    user: str
    credential: str
    external: bool
    cap: int | None = None

    @property
    def linked(self):
        return self.external and self.credential.startswith("oauth:")


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def password_hash(password, salt=None):
    # Preserve the existing Better Auth credential format, including Unicode normalization.
    salt = salt or secrets.token_hex(16)
    value = unicodedata.normalize("NFKC", password).encode()
    key = hashlib.scrypt(
        value, salt=salt.encode(), n=16384, r=16, p=1, maxmem=64 * 1024**2, dklen=64
    )
    return f"{salt}:{key.hex()}"


def check_origin(request):
    if request.headers.get("origin") != ORIGIN:
        raise Problem("ORIGIN", "Use the Twiggy website for this action.", 403)


def unauthorized():
    return Problem("UNAUTHORIZED", "Authentication required", 401)


def cookie_digest(token):
    return "py:" + hmac.digest(KEY, token.encode(), "sha256").hex()


def session(db, request):
    token = request.cookies.get(COOKIE)
    if not token:
        return None
    return db.execute(
        """SELECT s.id AS credential, s.user_id, s.expires_at, u.name, u.email
        FROM sessions s JOIN users u ON u.id=s.user_id
        WHERE s.token=%s AND s.expires_at>clock_timestamp() AND NOT u.evaluation""",
        (cookie_digest(token),),
    ).fetchone()


def actor_for(db, request):
    actor = authenticate(db, request)
    request.state.audit_actor = actor
    return actor


def authenticate(db, request):
    header = request.headers.get("authorization")
    if header is not None:
        match = re.fullmatch(r"Bearer (tg_eval_[a-zA-Z0-9_-]{43})", header, re.IGNORECASE)
        if not match:
            raise unauthorized()
        key = digest(match[1])
        row = db.execute(
            """SELECT user_id FROM eval_credentials
            WHERE digest=%s AND revoked_at IS NULL AND expires_at>clock_timestamp()""",
            (key,),
        ).fetchone()
        if row:
            return Actor(row["user_id"], key, True)
    else:
        if request.method != "GET":
            check_origin(request)
        row = session(db, request)
        if row:
            return Actor(row["user_id"], row["credential"], False)
    raise unauthorized()


def verify(db, actor):
    if actor.linked:
        if not db.execute(
            """SELECT 1 FROM assistant_grants WHERE access_digest=%s AND user_id=%s
            AND resource=%s AND access_until>clock_timestamp() FOR SHARE""",
            (actor.credential[6:], actor.user, ORIGIN + "/mcp"),
        ).fetchone():
            raise unauthorized()
        return
    query = (
        """SELECT 1 FROM eval_credentials WHERE digest=%s AND user_id=%s
                AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE"""
        if actor.external
        else """SELECT 1 FROM sessions WHERE id=%s AND user_id=%s
                AND expires_at>clock_timestamp() FOR SHARE"""
    )
    if not db.execute(query, (actor.credential, actor.user)).fetchone():
        raise unauthorized()


def save_profile(db, user, profile):
    lat, lon = CENTERS[profile.city]
    if profile.point:
        lat, lon = profile.point.latitude, profile.point.longitude
    db.execute(
        """INSERT INTO profiles
        (user_id,city,address,latitude,longitude,diet,allergens,budget_paise)
        VALUES (%s,%s,%s,%s,%s,%s,%s::allergen[],%s)
        ON CONFLICT (user_id) DO UPDATE SET city=excluded.city,address=excluded.address,
        latitude=excluded.latitude,longitude=excluded.longitude,diet=excluded.diet,
        allergens=excluded.allergens,budget_paise=excluded.budget_paise,updated_at=clock_timestamp()""",
        (
            user,
            profile.city,
            profile.address,
            lat,
            lon,
            profile.diet,
            profile.allergens,
            profile.budget * 100,
        ),
    )
    db.execute("UPDATE carts SET version=version+1 WHERE user_id=%s", (user,))
    db.execute("DELETE FROM order_previews WHERE user_id=%s", (user,))
    db.execute("DELETE FROM group_invites WHERE user_id=%s", (user,))


def profile_for(db, user, *, lock=False, required=True):
    row = db.execute(
        """SELECT city,address,latitude,longitude,diet,allergens::text[] AS allergens,
        budget_paise,updated_at FROM profiles WHERE user_id=%s"""
        + (" FOR UPDATE" if lock else ""),
        (user,),
    ).fetchone()
    if required and not row:
        raise Problem("PROFILE_REQUIRED", "Complete your food profile first.")
    return row


def public_profile(db, user):
    row = profile_for(db, user, required=False)
    if not row:
        return None
    data = {k: row[k] for k in ("city", "address", "diet", "allergens")}
    data["budget"] = row["budget_paise"] // 100
    if (row["latitude"], row["longitude"]) != CENTERS[row["city"]]:
        data["point"] = {"latitude": row["latitude"], "longitude": row["longitude"]}
    return data


def rate_limit(path):
    # Separate transaction so failed passwords still count. Never trust forwarded IP headers.
    with pool.connection() as db:
        row = db.execute(
            """INSERT INTO auth_limits (id,key,count,last_request)
            VALUES (%s,%s,1,extract(epoch FROM clock_timestamp())::bigint)
            ON CONFLICT (key) DO UPDATE SET
            count=CASE WHEN excluded.last_request-auth_limits.last_request>=10
                       THEN 1 ELSE auth_limits.count+1 END,
            last_request=CASE WHEN excluded.last_request-auth_limits.last_request>=10
                              THEN excluded.last_request ELSE auth_limits.last_request END
            RETURNING count""",
            (str(uuid4()), "python:" + path),
        ).fetchone()
    if row["count"] > 3:
        raise Problem("RATE_LIMIT", "Too many attempts. Please try again.", 429)


def open_session(db, response, user):
    token = secrets.token_urlsafe(32)
    db.execute(
        """INSERT INTO sessions(id,user_id,token,expires_at)
                  VALUES (%s,%s,%s,now()+interval '7 days')""",
        (str(uuid4()), user["id"], cookie_digest(token)),
    )
    response.set_cookie(COOKIE, token, max_age=604800, secure=SECURE, httponly=True, samesite="lax")
    return {"user": {k: user[k] for k in ("id", "name", "email")}}


@router.post("/auth/sign-up/email")
def signup(request: Request, response: Response, data: Register):
    check_origin(request)
    rate_limit(request.url.path)
    key = password_hash(data.password)
    with pool.connection() as db:
        user = db.execute(
            """INSERT INTO users(id,name,email) VALUES (%s,%s,%s)
            ON CONFLICT(email) DO NOTHING RETURNING id,name,email""",
            (str(uuid4()), data.name, data.email.lower()),
        ).fetchone()
        if not user:
            raise Problem("REGISTRATION", "Unable to create account.", 422)
        db.execute(
            """INSERT INTO accounts(id,user_id,account_id,provider_id,password)
                      VALUES (%s,%s,%s,'credential',%s)""",
            (str(uuid4()), user["id"], user["id"], key),
        )
        return open_session(db, response, user)


@router.post("/auth/sign-in/email")
def login(request: Request, response: Response, data: Login):
    check_origin(request)
    rate_limit(request.url.path)
    with pool.connection() as db:
        user = db.execute(
            """SELECT u.id,u.name,u.email,a.password FROM users u JOIN accounts a
            ON a.user_id=u.id WHERE u.email=%s AND NOT u.evaluation AND a.provider_id='credential'""",
            (data.email.lower(),),
        ).fetchone()
        stored = user["password"] if user else ""
        candidate = password_hash(data.password, stored.partition(":")[0])
        if not user or not hmac.compare_digest(stored, candidate):
            raise unauthorized()
        return open_session(db, response, user)


@router.post("/auth/sign-out")
def logout(request: Request, response: Response):
    check_origin(request)
    with pool.connection() as db:
        db.execute(
            "DELETE FROM sessions WHERE token=%s", (cookie_digest(request.cookies.get(COOKIE, "")),)
        )
    response.delete_cookie(COOKIE, secure=SECURE, httponly=True, samesite="lax")
    return {"success": True}


@router.get("/auth/get-session")
def get_session(request: Request):
    with pool.connection() as db:
        row = session(db, request)
        if not row:
            return None
        return {
            "user": {"id": row["user_id"], "name": row["name"], "email": row["email"]},
            "session": {"expiresAt": row["expires_at"]},
            "connectionsEnabled": os.getenv("TWIGGY_OAUTH") == "on",
            "profile": public_profile(db, row["user_id"]),
        }


@router.get("/profile")
def get_profile(request: Request):
    with pool.connection() as db:
        return {"profile": public_profile(db, actor_for(db, request).user)}


@router.put("/profile")
def update_profile(request: Request, data: Profile):
    if "authorization" in request.headers:
        raise Problem("FORBIDDEN", "Only the account owner can edit preferences.", 403)
    with pool.connection() as db:
        actor = actor_for(db, request)
        save_profile(db, actor.user, data)
        return {"profile": public_profile(db, actor.user)}


@router.post("/eval/token")
def issue_token(data: Evaluation):
    with pool.connection() as db:
        slot = db.execute("""INSERT INTO eval_issue_windows VALUES(date_trunc('minute', now()),1)
            ON CONFLICT(minute) DO UPDATE SET count=eval_issue_windows.count+1
            WHERE eval_issue_windows.count<180 RETURNING count""").fetchone()
        if not slot:
            raise Problem("RATE_LIMIT", "Token limit reached. Try again in a minute.", 429)
        user = str(uuid4())
        token = "tg_eval_" + secrets.token_urlsafe(32)
        db.execute(
            "INSERT INTO users(id,name,email,evaluation) VALUES(%s,'Evaluation user',%s,true)",
            (user, user + "@eval.invalid"),
        )
        save_profile(db, user, Profile(**data.model_dump(), address=data.city + " city centre"))
        db.execute(
            """INSERT INTO eval_credentials(user_id,digest,expires_at)
                      VALUES(%s,%s,now()+interval '24 hours')""",
            (user, digest(token)),
        )
        return {"token": token}


@router.delete("/eval/token")
def revoke(request: Request):
    with pool.connection() as db:
        actor = actor_for(db, request)
        if not actor.external:
            raise unauthorized()
        db.execute(
            "UPDATE eval_credentials SET revoked_at=now() WHERE digest=%s", (actor.credential,)
        )
    return Response(status_code=204)
