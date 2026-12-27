import hashlib
import json
import os
from pathlib import Path

from dotenv import load_dotenv
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")
ORIGIN = os.environ["BETTER_AUTH_URL"].rstrip("/")
pool = ConnectionPool(
    os.environ["DATABASE_URL"],
    min_size=1,
    max_size=10,
    kwargs={"row_factory": dict_row, "prepare_threshold": None},
    check=ConnectionPool.check_connection,
    open=False,
)


def migrate(db):
    """Continue the existing SQL journal without rewriting any user tables."""
    db.execute("SELECT pg_advisory_xact_lock(865431218)")
    db.execute("CREATE SCHEMA IF NOT EXISTS drizzle")
    db.execute("""CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations
                  (id serial primary key, hash text NOT NULL, created_at bigint)""")
    applied = {
        r["created_at"]: r["hash"]
        for r in db.execute("SELECT hash, created_at FROM drizzle.__drizzle_migrations")
    }
    base = ROOT / "drizzle"
    for entry in json.loads((base / "meta/_journal.json").read_text())["entries"]:
        sql = (base / (entry["tag"] + ".sql")).read_bytes()
        digest = hashlib.sha256(sql).hexdigest()
        stamp = entry["when"]
        if stamp in applied:
            if applied[stamp] != digest:
                raise RuntimeError(f"Changed migration: {entry['tag']}")
            continue
        for statement in sql.decode().split("--> statement-breakpoint"):
            if statement.strip():
                db.execute(statement)
        db.execute(
            "INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES (%s,%s)",
            (digest, stamp),
        )


def cleanup(db):
    count = db.execute("""DELETE FROM users u USING eval_credentials c
        WHERE u.evaluation AND u.id=c.user_id AND
        (c.revoked_at IS NOT NULL OR c.expires_at <= now())""").rowcount
    db.execute("DELETE FROM eval_issue_windows WHERE minute < now()-interval '1 hour'")
    db.execute("DELETE FROM sessions WHERE expires_at <= now()")
    db.execute("DELETE FROM order_previews WHERE expires_at <= now()")
    db.execute("DELETE FROM group_invites WHERE expires_at <= now()")
    db.execute("DELETE FROM agent_events WHERE created_at<=now()-interval '30 days'")
    db.execute("DELETE FROM agent_windows WHERE started<=now()-interval '10 seconds'")
    db.execute("DELETE FROM assistant_grants WHERE expires_at <= now()")
    db.execute("""DELETE FROM assistant_clients c WHERE created_at < now()-interval '30 days'
        AND NOT EXISTS (SELECT 1 FROM assistant_grants g WHERE g.client_id=c.id)""")
    return count
