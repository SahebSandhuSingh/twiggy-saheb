"""Per-account security events. Store bounded labels only, never messages, arguments or credentials."""

import json
import logging
from time import perf_counter

from fastapi import APIRouter, Request
from psycopg import Error
from psycopg_pool import PoolTimeout

from .db import ROOT, pool
from .identity import actor_for
from .models import Problem

router = APIRouter(prefix="/api")
log = logging.getLogger(__name__)
LIMITS = {"genie": 30, "mcp": 160}
WRITES = {
    "/api/cart": "cart_update",
    "/api/orders/preview": "preview",
    "/api/orders/approve": "approve",
    "/api/orders/place": "placement",
    "/api/genie": "request",
}


def insert(db, user, source, action, outcome, code, ms):
    db.execute(
        """INSERT INTO agent_events(user_id,source,action,outcome,code,duration_ms)
        VALUES (%s,%s,%s,%s,%s,%s)""",
        (user, source, action, outcome, code, ms),
    )


def record(actor, source, action, outcome, code, started):
    # Separate transaction also retains denials when a commerce write rolls back.
    ms = round((perf_counter() - started) * 1000)
    try:
        with pool.connection() as db:
            insert(db, actor.user, source, action, outcome, code, ms)
    except (Error, PoolTimeout) as exc:
        # A logging outage must not cause a confirmed purchase to be retried.
        log.error("Audit unavailable (%s)", type(exc).__name__)


def enforce(actor, scope):
    # Atomic across server workers and sessions. Log only the first rejection in a window.
    limit = LIMITS[scope]
    with pool.connection() as db:
        row = db.execute(
            """INSERT INTO agent_windows AS w(user_id,scope) VALUES(%s,%s)
            ON CONFLICT (user_id,scope) DO UPDATE SET
            hits=CASE WHEN w.started<=excluded.started-interval '10 seconds' THEN 1 ELSE w.hits+1 END,
            started=CASE WHEN w.started<=excluded.started-interval '10 seconds' THEN excluded.started ELSE w.started END
            WHERE w.hits<=%s OR w.started<=excluded.started-interval '10 seconds'
            RETURNING hits""",
            (actor.user, scope, limit),
        ).fetchone()
        if row and row["hits"] == limit + 1:
            insert(db, actor.user, scope, "rate_limit", "blocked", "RATE_LIMIT", 0)
    if not row or row["hits"] > limit:
        raise Problem("RATE_LIMIT", "Too many requests. Retry in 10 seconds.", 429)


def tool_call(actor, name, run):
    source = "mcp" if actor.external else "genie"
    started = perf_counter()
    outcome, code = "error", "INTERNAL"
    try:
        result = run()
        blocked = result.get("blocked_by")
        if blocked:
            outcome, code = "filtered", blocked
        elif name == "preview_order":
            outcome = "ok"
            code = "DOUBLE_APPROVAL" if result["cart"]["high_value"] else "PREVIEW_READY"
        else:
            outcome, code = "ok", "OK"
        return result
    except Problem as exc:
        outcome, code = "blocked", exc.audit_code
        raise
    finally:
        record(actor, source, name, outcome, code, started)


@router.get("/evaluations")
def evaluation():
    # Only this fixed, synthetic benchmark is public. Never read personal audit rows here.
    path = ROOT / "reports" / "official.json"
    if not path.exists():
        raise Problem("NO_REPORT", "Run npm run eval to generate the benchmark.", 404)
    return json.loads(path.read_text())


@router.get("/audit")
def audit(request: Request):
    with pool.connection() as db:
        actor = actor_for(db, request)
        return db.execute(
            """SELECT id,created_at AS at,source,action,outcome,code,duration_ms AS ms
             FROM agent_events WHERE user_id=%s AND created_at>now()-interval '30 days'
             ORDER BY id DESC LIMIT 100""",
            (actor.user,),
        ).fetchall()
