import os
from pathlib import Path
from urllib.parse import urlparse

import pytest
from dotenv import load_dotenv
from fastapi.testclient import TestClient

load_dotenv(Path(__file__).resolve().parents[2] / ".env")
url = os.environ["TEST_DATABASE_URL"]
if (
    not urlparse(url).path.endswith("_test")
    or urlparse(url).path == urlparse(os.environ["DATABASE_URL"]).path
):
    raise RuntimeError("Set TEST_DATABASE_URL to a separate database ending in _test")
os.environ["DATABASE_URL"] = url
os.environ["TWIGGY_AVAILABILITY"] = "snapshot"
os.environ["TWIGGY_OAUTH"] = "on"


@pytest.fixture(scope="session")
def api():
    from backend.app import app
    from backend.db import ORIGIN, migrate, pool
    from backend.manage import seed

    with TestClient(app, base_url=ORIGIN, headers={"origin": ORIGIN}) as client:
        with pool.connection() as db:
            assert db.info.dbname.endswith("_test")
            migrate(db)
            migrate(db)
            assert seed(db) == {"restaurants": 120, "dishes": 3000, "links": 3133}
            db.execute("DELETE FROM auth_limits WHERE key LIKE 'python:%%'")
        yield client
        with pool.connection() as db:
            db.execute("DELETE FROM auth_limits WHERE key LIKE 'python:%%'")


@pytest.fixture
def identities(api):
    from backend.db import pool
    from backend.identity import digest

    ids = []

    def create(**overrides):
        profile = {"diet": "veg", "allergens": ["peanut"], "budget": 500, "city": "Bengaluru"}
        result = api.post("/api/eval/token", json=profile | overrides)
        assert result.status_code == 200 and list(result.json()) == ["token"]
        assert "no-store" in result.headers["cache-control"]
        token = result.json()["token"]
        with pool.connection() as db:
            row = db.execute(
                "SELECT * FROM eval_credentials WHERE digest=%s", (digest(token),)
            ).fetchone()
            assert token not in str(row)
            ids.append(row["user_id"])
        return {"Authorization": "Bearer " + token}

    yield create
    with pool.connection() as db:
        db.execute("DELETE FROM users WHERE id=ANY(%s)", (ids,))
    api.cookies.clear()


@pytest.fixture
def auth(identities):
    return identities()
