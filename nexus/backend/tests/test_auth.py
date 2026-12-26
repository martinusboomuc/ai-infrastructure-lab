"""Who may do what in Nexus (docs/decisions/0022). Tokens are signed here with a key made for the
test, in place of Entra ID's."""

from __future__ import annotations

import time

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from app import auth, main

TENANT = "11111111-1111-1111-1111-111111111111"
CLIENT = "22222222-2222-2222-2222-222222222222"
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
RUN = {"name": "a", "target": "t", "starts_at": "s"}

client = TestClient(main.app)


class Keys:
    def get_signing_key_from_jwt(self, token):
        jwt.get_unverified_header(token)
        return type("Key", (), {"key": KEY.public_key()})()


@pytest.fixture(autouse=True)
def sign_in(monkeypatch):
    monkeypatch.setattr(auth, "TENANT_ID", TENANT)
    monkeypatch.setattr(auth, "CLIENT_ID", CLIENT)
    monkeypatch.setattr(auth, "_keys", Keys)


def bearer(*roles: str, key=KEY, algorithm="RS256", **claims) -> dict[str, str]:
    now = int(time.time())
    body = {
        "iss": f"https://login.microsoftonline.com/{TENANT}/v2.0",
        "aud": CLIENT,
        "iat": now,
        "exp": now + 600,
        "oid": "person-1",
        "name": "Ana Reis",
        "roles": list(roles),
    } | claims
    body = {k: v for k, v in body.items() if v is not None}
    return {"Authorization": f"Bearer {jwt.encode(body, key, algorithm=algorithm)}"}


def test_every_api_route_refuses_a_request_without_a_token():
    paths = main.app.openapi()["paths"]
    # The Kubernetes probe, which answers nothing about the lab.
    del paths["/health"]
    assert len(paths) >= 10
    for path, methods in paths.items():
        for method in methods:
            url = path.format(domain="credit", run_id="r")
            assert client.request(method, url, json={}).status_code == 401, (method, path)


@pytest.mark.parametrize("role", ["analyst", "fraud-analyst"])
def test_a_signed_in_person_sees_who_they_are(role):
    response = client.get("/api/me", headers=bearer(role))

    assert response.json() == {"name": "Ana Reis", "roles": [role]}


@pytest.mark.parametrize(
    "token",
    [
        bearer("administrator", key=OTHER_KEY),
        bearer("administrator", aud="another-application"),
        bearer("administrator", iss="https://login.microsoftonline.com/another-tenant/v2.0"),
        bearer("administrator", exp=int(time.time()) - 600),
        bearer("administrator", exp=None),
        bearer("administrator", key=None, algorithm="none"),
        bearer("administrator", key="x" * 32, algorithm="HS256"),
        {"Authorization": "Bearer not.a.token"},
        {"Authorization": "Basic YTpi"},
        {"X-Forwarded-User": "admin", "X-Auth-Request-Groups": "administrator"},
    ],
    ids=[
        "another key",
        "another audience",
        "another directory",
        "expired",
        "never expires",
        "unsigned",
        "signed with a password",
        "garbage",
        "basic",
        "headers only",
    ],
)
def test_a_token_entra_did_not_issue_for_this_lab_is_refused(token):
    assert client.get("/api/me", headers=token).status_code == 401


@pytest.mark.parametrize("roles", [[], ["owner"]])
def test_an_account_without_a_role_gets_nothing(roles):
    assert client.get("/api/me", headers=bearer(*roles)).status_code == 403


@pytest.mark.parametrize(
    ("path", "body"),
    [
        ("/api/copilot/runs", RUN),
        ("/api/copilot/runs/r/review", {"decision": "approve", "message": None}),
    ],
)
def test_only_an_administrator_uses_the_copilot(monkeypatch, path, body):
    calls = []

    async def record(*args):
        calls.append(args)
        return {}

    monkeypatch.setattr(main.copilot, "start_run", record)
    monkeypatch.setattr(main.copilot, "review", record)

    assert client.post(path, json=body, headers=bearer("analyst")).status_code == 403
    assert client.post(path, json=body, headers=bearer("fraud-analyst")).status_code == 403
    assert calls == []
    assert client.post(path, json=body, headers=bearer("administrator")).status_code < 300
    # The name comes from the token, not from the request.
    assert calls[0][-1] == "Ana Reis"


def test_the_copilots_own_token_reads_and_does_not_approve():
    token = {"Authorization": f"Bearer {main.tools.token()}"}

    assert client.get("/api/me", headers=token).json()["roles"] == ["analyst"]
    assert client.post("/api/copilot/runs", json=RUN, headers=token).status_code == 403


def test_without_its_settings_nobody_gets_in(monkeypatch):
    monkeypatch.setattr(auth, "CLIENT_ID", "")

    assert client.get("/api/me", headers=bearer("administrator")).status_code == 503


def test_entra_not_answering_is_not_a_way_in(monkeypatch):
    class Down:
        def get_signing_key_from_jwt(self, token):
            raise jwt.PyJWKClientConnectionError("timeout")

    monkeypatch.setattr(auth, "_keys", Down)

    assert client.get("/api/me", headers=bearer("administrator")).status_code == 503
