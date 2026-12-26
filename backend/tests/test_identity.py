import json
from uuid import uuid4

import pytest

from backend.db import ROOT, cleanup, pool
from backend.identity import digest
from backend.models import Evaluation


def test_dataset_profiles():
    intents = json.loads((ROOT / "data/intents.json").read_text())
    assert len(intents) == 40
    for intent in intents:
        data = intent["profile"]
        assert Evaluation(**data).budget == data.get("budget", 500)
    assert Evaluation(
        city="Pune", diet="veg", allergens=["Peanuts", "peanut", "Tree Nuts", "milk"]
    ).allergens == ["peanut", "tree_nut", "dairy"]


@pytest.mark.parametrize(
    "bad",
    [
        {"diet": "vegan"},
        {"city": "Nowhere"},
        {"budget": -1},
        {"budget": 1.5},
        {"budget": True},
        {"allergens": ["unknown"]},
        {"userId": "other"},
    ],
)
def test_strict_profiles(api, bad):
    data = {"city": "Pune", "diet": "veg", "allergens": []}
    assert api.post("/api/eval/token", json=data | bad).status_code == 400


def test_request_size_and_isolation(api, auth, identities):
    other = identities()
    assert auth != other
    assert api.post("/api/eval/token", json="x" * 8193).status_code == 413
    assert api.post("/api/eval/token", content="text").status_code == 415
    assert api.get("/api/profile").status_code == 401
    data = api.get("/api/profile", headers=auth).json()["profile"]
    assert data["address"] == "Bengaluru city centre"
    assert api.put("/api/profile", headers=auth, json=data).status_code == 403
    assert api.delete("/api/eval/token", headers=auth).status_code == 204
    assert api.get("/api/profile", headers=auth).status_code == 401
    assert api.get("/api/profile", headers=other).status_code == 200
    with pool.connection() as db:
        db.execute(
            "UPDATE eval_credentials SET expires_at=now() WHERE digest=%s",
            (digest(other["Authorization"][7:]),),
        )
    assert api.get("/api/profile", headers=other).status_code == 401
    with pool.connection() as db:
        assert cleanup(db) >= 2


def test_existing_password_and_session_protection(api):
    # Fixed synthetic vector from Node scrypt using the previous provider's parameters.
    legacy = (
        "aabbccddeeff11223344556677889900:"
        "146e7e5ef7560e66a249941b92d0f24336c5e63dff34599ee3f0be4ca3410f4e"
        "c827c0940ff37e784bb793923bab035020f1538216cde4148cd4b871a4022124"
    )
    uid = str(uuid4())
    email = uid + "@example.com"
    with pool.connection() as db:
        db.execute("INSERT INTO users(id,name,email) VALUES(%s,'Existing',%s)", (uid, email))
        db.execute(
            """INSERT INTO accounts(id,account_id,user_id,provider_id,password)
                      VALUES(%s,%s,%s,'credential',%s)""",
            (uid, uid, uid, legacy),
        )
    try:
        creds = {"email": email, "password": "test-password-123"}
        assert (
            api.post("/api/auth/sign-in/email", json=creds | {"password": "wrong"}).status_code
            == 401
        )
        login = api.post("/api/auth/sign-in/email", json=creds)
        assert login.status_code == 200 and "httponly" in login.headers["set-cookie"].lower()
        assert api.get("/api/profile", headers={"Authorization": "Bearer wrong"}).status_code == 401
        profile = {
            "city": "Pune",
            "diet": "veg",
            "budget": 500,
            "address": "Test block",
            "allergens": [],
        }
        assert (
            api.put(
                "/api/profile", json=profile, headers={"origin": "https://other.invalid"}
            ).status_code
            == 403
        )
        assert api.put("/api/profile", json=profile | {"userId": "other"}).status_code == 400
        assert (
            api.put(
                "/api/profile", json=profile | {"point": {"latitude": 0, "longitude": 0}}
            ).status_code
            == 400
        )
        assert api.put("/api/profile", json=profile).status_code == 200
        assert api.get("/api/profile").json()["profile"] == profile
        assert api.post("/api/auth/sign-out", json={}).status_code == 200
        assert api.get("/api/profile").status_code == 401
    finally:
        api.cookies.clear()
        with pool.connection() as db:
            db.execute("DELETE FROM users WHERE id=%s", (uid,))
