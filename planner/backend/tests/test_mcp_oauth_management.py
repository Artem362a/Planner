"""OAuth consent refusal, token revocation and connection management."""
from __future__ import annotations

from datetime import timedelta
from urllib.parse import parse_qs, urlparse

import pytest

from db import (
    McpAllowlistEntry,
    McpOAuthAccessToken,
    McpOAuthAuthorizationCode,
    McpOAuthAuthorizationRequest,
    McpOAuthClient,
    McpOAuthGrant,
    McpOAuthRefreshToken,
)
from mcp_auth import MCP_RESOURCE_URL, hash_secret, issue_tokens, pkce_s256, utcnow

REDIRECT = "https://client.example/callback"
VERIFIER = "v" * 64


@pytest.fixture
def oauth_client(db):
    row = McpOAuthClient(client_id="test-client", client_name="Test", redirect_uris=[REDIRECT])
    db.add(row)
    db.commit()
    return row


@pytest.fixture
def grant(db, user, oauth_client):
    db.add(McpAllowlistEntry(user_id=user.id, enabled=True))
    row = McpOAuthGrant(user_id=user.id, client_id="test-client", scopes=["planner:read"], resource=MCP_RESOURCE_URL)
    db.add(row)
    db.flush()
    tokens = issue_tokens(db, row)
    db.commit()
    return row, tokens


def _live(db, grant_id):
    db.expire_all()
    return (
        db.query(McpOAuthGrant).filter_by(id=grant_id).one().revoked_at is None,
        db.query(McpOAuthAccessToken).filter_by(grant_id=grant_id, revoked_at=None).count(),
        db.query(McpOAuthRefreshToken).filter_by(grant_id=grant_id, revoked_at=None).count(),
    )


@pytest.mark.parametrize("kind", ["access_token", "refresh_token"])
@pytest.mark.parametrize("client_id", ["test-client", None])
def test_revoke_by_either_token_kills_the_grant(client, db, grant, kind, client_id):
    row, tokens = grant
    data = {"token": tokens[kind]}
    if client_id:
        data["client_id"] = client_id
    assert client.post("/oauth/revoke", data=data).status_code == 200
    assert _live(db, row.id) == (False, 0, 0)
    refresh = client.post("/oauth/token", data={
        "grant_type": "refresh_token", "client_id": "test-client", "refresh_token": tokens["refresh_token"]})
    assert refresh.status_code == 400 and refresh.json()["error"] == "invalid_grant"


def test_revoke_wrong_client_or_unknown_token_is_a_silent_noop(client, db, grant):
    row, tokens = grant
    assert client.post("/oauth/revoke", data={"token": tokens["access_token"], "client_id": "x"}).status_code == 200
    assert client.post("/oauth/revoke", data={"token": "nope"}).status_code == 200
    assert _live(db, row.id) == (True, 1, 1)


def test_connections_are_private_to_their_owner(client, db, grant, auth_headers, other_auth_headers):
    row, _ = grant
    url = f"/experimental/mcp/connections/{row.id}"
    assert client.get("/experimental/mcp/connections", headers=other_auth_headers).json() == []
    assert client.delete(url, headers=other_auth_headers).status_code == 404
    assert _live(db, row.id) == (True, 1, 1)
    assert [c["id"] for c in client.get("/experimental/mcp/connections", headers=auth_headers).json()] == [row.id]
    assert client.delete(url, headers=auth_headers).status_code == 200
    assert _live(db, row.id) == (False, 0, 0)


def _authorize(client, **changes):
    params = {
        "response_type": "code", "client_id": "test-client", "redirect_uri": REDIRECT,
        "code_challenge": pkce_s256(VERIFIER), "code_challenge_method": "S256",
        "resource": MCP_RESOURCE_URL, "state": "s1", **changes}
    return client.get("/oauth/authorize", params=params, follow_redirects=False)


def test_deny_redirects_and_consumes_the_request(client, db, grant, auth_headers, other_auth_headers):
    request_id = parse_qs(urlparse(_authorize(client).headers["location"]).query)["request"][0]
    base = f"/experimental/mcp/oauth-requests/{request_id}"
    assert client.post(f"{base}/deny", headers=other_auth_headers).status_code == 403
    denied = client.post(f"{base}/deny", headers=auth_headers)
    query = parse_qs(urlparse(denied.json()["redirect_url"]).query)
    assert denied.json()["redirect_url"].startswith(REDIRECT)
    assert query["error"] == ["access_denied"] and query["state"] == ["s1"] and "code" not in query
    assert client.post(f"{base}/approve", headers=auth_headers, json={"scopes": []}).status_code == 400
    assert db.query(McpOAuthAuthorizationCode).count() == 0


@pytest.mark.parametrize("changes", [{"redirect_uri": "https://evil.example/cb"}, {"client_id": "unknown"}])
def test_authorize_never_redirects_to_an_unregistered_uri(client, db, oauth_client, changes):
    response = _authorize(client, **changes)
    assert response.status_code == 400 and "location" not in response.headers


@pytest.mark.parametrize("changes,error", [
    ({"response_type": "token"}, "unsupported_response_type"),
    ({"code_challenge_method": "plain"}, "invalid_request"),
    ({"resource": "https://evil.example/mcp/"}, "invalid_target"),
    ({"scope": "root"}, "invalid_scope"),
])
def test_authorize_rejections(client, db, oauth_client, changes, error):
    query = parse_qs(urlparse(_authorize(client, **changes).headers["location"]).query)
    assert query["error"] == [error] and query["state"] == ["s1"]
    assert db.query(McpOAuthAuthorizationRequest).count() == 0


@pytest.mark.parametrize("changes,expired", [
    ({"code_verifier": "w" * 64}, False),
    ({"redirect_uri": "https://client.example/other"}, False),
    ({"resource": "https://evil.example/mcp/"}, False),
    ({"client_id": "second-client"}, False),
    ({}, True),
])
def test_code_exchange_rejections(client, db, user, oauth_client, changes, expired):
    db.add_all([
        McpAllowlistEntry(user_id=user.id, enabled=True),
        McpOAuthClient(client_id="second-client", client_name="2", redirect_uris=[REDIRECT]),
        McpOAuthAuthorizationCode(
            code_hash=hash_secret("the-code"), client_id="test-client", user_id=user.id,
            redirect_uri=REDIRECT, scopes=["planner:read"], code_challenge=pkce_s256(VERIFIER),
            resource=MCP_RESOURCE_URL, expires_at=utcnow() + timedelta(minutes=-1 if expired else 5)),
    ])
    db.commit()
    data = {"grant_type": "authorization_code", "client_id": "test-client", "code": "the-code",
            "redirect_uri": REDIRECT, "code_verifier": VERIFIER, "resource": MCP_RESOURCE_URL, **changes}
    response = client.post("/oauth/token", data=data)
    assert response.status_code == 400 and response.json()["error"] == "invalid_grant"
    assert db.query(McpOAuthGrant).count() == 0
