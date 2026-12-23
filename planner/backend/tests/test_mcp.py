from __future__ import annotations

import asyncio
import threading
from datetime import date, datetime, timedelta
from urllib.parse import parse_qs, urlparse

import pytest
from mcp.server.auth.provider import AccessToken
from mcp.server.fastmcp.exceptions import ToolError
from mcp.shared.memory import create_connected_server_and_client_session
from sqlalchemy.orm import Session

import mcp_server
from db import (
    DailySuccess,
    DayTask,
    McpAllowlistEntry,
    McpAuditLog,
    McpOAuthAccessToken,
    McpOAuthClient,
    McpOAuthGrant,
    McpOAuthRefreshToken,
    Reminder,
)
from mcp_auth import MCP_RESOURCE_URL, issue_tokens, pkce_s256


def _allow(db, user, developer=None):
    db.add(
        McpAllowlistEntry(
            user_id=user.id,
            enabled=True,
            granted_by_user_id=developer.id if developer else None,
        )
    )
    db.commit()


@pytest.fixture
def mcp_user(monkeypatch, _txn, db, user):
    """A user whose direct and in-memory MCP calls hit the test transaction."""
    _allow(db, user)
    user.daily_successes_enabled = True
    db.commit()
    access = AccessToken(
        token="test",
        client_id="test-client",
        scopes=[
            "planner:read", "tasks:create", "tasks:edit", "tasks:delete",
            "goals:create", "organizer:edit",
        ],
        subject=str(user.id),
        resource=MCP_RESOURCE_URL,
        claims={"grant_id": 0},
    )
    monkeypatch.setattr(mcp_server, "get_access_token", lambda: access)
    monkeypatch.setattr(
        mcp_server,
        "SessionLocal",
        lambda: Session(bind=_txn, join_transaction_mode="create_savepoint"),
    )
    return user


def _call_tool(tool, **arguments):
    """Call a tool through a real in-memory MCP session."""
    async def run():
        async with create_connected_server_and_client_session(mcp_server.mcp) as session:
            return await session.call_tool(tool, arguments)

    return asyncio.run(run())


def test_mcp_metadata_and_redirect_use_canonical_resource(client):
    for discovery_path in (
        "/.well-known/oauth-protected-resource/mcp",
        "/.well-known/oauth-protected-resource/mcp/",
    ):
        metadata = client.get(discovery_path)
        assert metadata.status_code == 200
        assert metadata.headers["content-type"].startswith("application/json")
        assert metadata.json()["resource"] == MCP_RESOURCE_URL
    assert MCP_RESOURCE_URL.endswith("/mcp/")

    redirect = client.post("/mcp", follow_redirects=False)
    assert redirect.status_code == 308
    assert redirect.headers["location"] == MCP_RESOURCE_URL


def test_allowlist_is_developer_managed_and_disable_revokes_grants(
    client, db, user, auth_headers, developer, developer_headers
):
    forbidden = client.get("/experimental/mcp/allowlist", headers=auth_headers)
    assert forbidden.status_code == 403

    enabled = client.put(
        f"/experimental/mcp/allowlist/{user.id}",
        headers=developer_headers,
        json={"enabled": True},
    )
    assert enabled.status_code == 200
    assert enabled.json() == {"user_id": user.id, "mcp_enabled": True}

    oauth_client = McpOAuthClient(
        client_id="test-client",
        client_name="Test client",
        redirect_uris=["http://127.0.0.1:8765/callback"],
        token_endpoint_auth_method="none",
    )
    db.add(oauth_client)
    db.flush()
    grant = McpOAuthGrant(
        user_id=user.id,
        client_id=oauth_client.client_id,
        scopes=["planner:read"],
        resource=MCP_RESOURCE_URL,
    )
    db.add(grant)
    db.flush()
    issue_tokens(db, grant)
    db.commit()

    status = client.get("/experimental/mcp/status", headers=auth_headers)
    assert status.status_code == 200
    assert status.json()["enabled"] is True
    assert status.json()["access_token_minutes"] == 30

    disabled = client.put(
        f"/experimental/mcp/allowlist/{user.id}",
        headers=developer_headers,
        json={"enabled": False},
    )
    assert disabled.status_code == 200
    assert disabled.json()["mcp_enabled"] is False
    db.expire_all()
    persisted_grant = db.query(McpOAuthGrant).filter(McpOAuthGrant.id == grant.id).one()
    assert persisted_grant.revoked_at is not None
    assert db.query(McpOAuthAccessToken).filter(
        McpOAuthAccessToken.grant_id == grant.id,
        McpOAuthAccessToken.revoked_at.is_(None),
    ).count() == 0
    assert db.query(McpOAuthRefreshToken).filter(
        McpOAuthRefreshToken.grant_id == grant.id,
        McpOAuthRefreshToken.revoked_at.is_(None),
    ).count() == 0


def test_oauth_pkce_flow_refresh_rotation_and_reuse_detection(
    client, db, user, auth_headers, developer
):
    _allow(db, user, developer)
    registration = client.post(
        "/oauth/register",
        json={
            "client_name": "Test MCP client",
            "redirect_uris": ["http://127.0.0.1:8765/callback"],
            "token_endpoint_auth_method": "none",
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
        },
    )
    assert registration.status_code == 201
    client_id = registration.json()["client_id"]

    verifier = "v" * 64
    authorization = client.get(
        "/oauth/authorize",
        params={
            "response_type": "code",
            "client_id": client_id,
            "redirect_uri": "http://127.0.0.1:8765/callback",
            "code_challenge": pkce_s256(verifier),
            "code_challenge_method": "S256",
            # Slashless is the resource identifier published before the
            # canonical redirect fix and remains accepted for compatibility.
            "resource": MCP_RESOURCE_URL.rstrip("/"),
            "scope": "planner:read tasks:create tasks:edit tasks:delete feedback:read_all",
            "state": "csrf-state",
        },
        follow_redirects=False,
    )
    assert authorization.status_code == 302
    request_id = parse_qs(urlparse(authorization.headers["location"]).query)["request"][0]

    details = client.get(
        f"/experimental/mcp/oauth-requests/{request_id}", headers=auth_headers
    )
    assert details.status_code == 200
    assert details.json()["client_name"] == "Test MCP client"
    assert "feedback:read_all" not in details.json()["requested_scopes"]

    approved = client.post(
        f"/experimental/mcp/oauth-requests/{request_id}/approve",
        headers=auth_headers,
        json={"scopes": ["planner:read", "tasks:create", "tasks:edit"]},
    )
    assert approved.status_code == 200
    callback = urlparse(approved.json()["redirect_url"])
    callback_query = parse_qs(callback.query)
    assert callback_query["state"] == ["csrf-state"]
    code = callback_query["code"][0]

    exchanged = client.post(
        "/oauth/token",
        data={
            "grant_type": "authorization_code",
            "client_id": client_id,
            "code": code,
            "redirect_uri": "http://127.0.0.1:8765/callback",
            "code_verifier": verifier,
            "resource": MCP_RESOURCE_URL.rstrip("/"),
        },
    )
    assert exchanged.status_code == 200
    first_tokens = exchanged.json()
    assert first_tokens["expires_in"] == 1800
    assert "tasks:delete" not in first_tokens["scope"]

    refreshed = client.post(
        "/oauth/token",
        data={
            "grant_type": "refresh_token",
            "client_id": client_id,
            "refresh_token": first_tokens["refresh_token"],
            "resource": MCP_RESOURCE_URL.rstrip("/"),
        },
    )
    assert refreshed.status_code == 200
    assert refreshed.json()["refresh_token"] != first_tokens["refresh_token"]

    reused = client.post(
        "/oauth/token",
        data={
            "grant_type": "refresh_token",
            "client_id": client_id,
            "refresh_token": first_tokens["refresh_token"],
            "resource": MCP_RESOURCE_URL,
        },
    )
    assert reused.status_code == 400
    grant = db.query(McpOAuthGrant).filter(McpOAuthGrant.client_id == client_id).one()
    assert grant.revoked_at is not None
    rotated = db.query(McpOAuthRefreshToken).filter(
        McpOAuthRefreshToken.grant_id == grant.id,
        McpOAuthRefreshToken.replaced_by_id.is_(None),
    ).order_by(McpOAuthRefreshToken.id.desc()).first()
    assert rotated is not None


def test_mcp_tools_cannot_read_or_delete_another_users_task(
    monkeypatch, _txn, db, user, other_user
):
    _allow(db, user)
    own_task = DayTask(
        user_id=user.id,
        day=date(2026, 9, 5),
        title="Own task",
        priority="medium",
        status=0,
        subtasks=[],
        order_index=0,
    )
    other_task = DayTask(
        user_id=other_user.id,
        day=date(2026, 9, 5),
        title="Other user's secret task",
        priority="medium",
        status=0,
        subtasks=[],
        order_index=0,
    )
    db.add_all([own_task, other_task])
    db.commit()

    access = AccessToken(
        token="test",
        client_id="test-client",
        scopes=["planner:read", "tasks:delete"],
        subject=str(user.id),
        resource=MCP_RESOURCE_URL,
        claims={"grant_id": 0},
    )
    monkeypatch.setattr(mcp_server, "get_access_token", lambda: access)
    monkeypatch.setattr(
        mcp_server,
        "SessionLocal",
        lambda: Session(bind=_txn, autoflush=False, join_transaction_mode="create_savepoint"),
    )

    visible = mcp_server.get_day_plan("2026-09-05")
    assert [item["title"] for item in visible] == ["Own task"]

    with pytest.raises(ToolError, match="Task not found"):
        mcp_server.delete_day_task("2026-09-05", other_task.id)

    db.expire_all()
    assert db.query(DayTask).filter(DayTask.id == other_task.id).one().title == "Other user's secret task"


def test_token_verifier_rejects_user_removed_from_allowlist(
    monkeypatch, _txn, db, user
):
    _allow(db, user)
    oauth_client = McpOAuthClient(
        client_id="verifier-client",
        client_name="Verifier client",
        redirect_uris=["http://127.0.0.1:8765/callback"],
        token_endpoint_auth_method="none",
    )
    grant = McpOAuthGrant(
        user_id=user.id,
        client_id=oauth_client.client_id,
        scopes=["planner:read"],
        resource=MCP_RESOURCE_URL.rstrip("/"),
    )
    db.add(oauth_client)
    db.add(grant)
    db.flush()
    access_secret = issue_tokens(db, grant)["access_token"]
    db.commit()

    monkeypatch.setattr(
        mcp_server,
        "SessionLocal",
        lambda: Session(bind=_txn, autoflush=False, join_transaction_mode="create_savepoint"),
    )
    verified = asyncio.run(mcp_server.DayPlanTokenVerifier().verify_token(access_secret))
    assert verified is not None
    assert verified.subject == str(user.id)
    assert verified.resource == MCP_RESOURCE_URL
    db.expire_all()
    assert db.query(McpOAuthGrant).filter(McpOAuthGrant.id == grant.id).one().resource == MCP_RESOURCE_URL

    allowlist_row = db.query(McpAllowlistEntry).filter(
        McpAllowlistEntry.user_id == user.id
    ).one()
    allowlist_row.enabled = False
    db.commit()
    assert asyncio.run(mcp_server.DayPlanTokenVerifier().verify_token(access_secret)) is None


def test_streamable_http_requires_and_accepts_oauth_token(
    monkeypatch, _txn, client, db, user
):
    _allow(db, user)
    user.daily_successes_enabled = True
    db.add_all([
        DailySuccess(user_id=user.id, day=date(2026, 10, 10), text="First success"),
        DailySuccess(user_id=user.id, day=date(2026, 10, 10), text="Second success"),
        DailySuccess(user_id=user.id, day=date(2026, 10, 9), text="Outside period"),
    ])
    oauth_client = McpOAuthClient(
        client_id="transport-client",
        client_name="Transport client",
        redirect_uris=["http://127.0.0.1:8765/callback"],
        token_endpoint_auth_method="none",
    )
    grant = McpOAuthGrant(
        user_id=user.id,
        client_id=oauth_client.client_id,
        scopes=["planner:read"],
        resource=MCP_RESOURCE_URL,
    )
    db.add(oauth_client)
    db.add(grant)
    db.flush()
    access_secret = issue_tokens(db, grant)["access_token"]
    db.commit()
    monkeypatch.setattr(
        mcp_server,
        "SessionLocal",
        lambda: Session(bind=_txn, autoflush=False, join_transaction_mode="create_savepoint"),
    )

    message = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "pytest", "version": "1.0"},
        },
    }
    transport_headers = {
        "Accept": "application/json, text/event-stream",
        "Content-Type": "application/json",
        "Host": urlparse(MCP_RESOURCE_URL).netloc,
    }

    with client:
        denied = client.post("/mcp/", headers=transport_headers, json=message)
        assert denied.status_code == 401
        assert "resource_metadata" in denied.headers["WWW-Authenticate"]

        verified = asyncio.run(mcp_server.mcp._token_verifier.verify_token(access_secret))
        assert verified is not None

        accepted = client.post(
            "/mcp/",
            headers={**transport_headers, "Authorization": f"Bearer {access_secret}"},
            json=message,
        )
        assert accepted.status_code == 200, accepted.text
        assert accepted.json()["result"]["serverInfo"]["name"] == "Day Plan"

        listed = client.post(
            "/mcp/",
            headers={
                **transport_headers,
                "Authorization": f"Bearer {access_secret}",
                "MCP-Protocol-Version": accepted.json()["result"]["protocolVersion"],
            },
            json={"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
        )
        assert listed.status_code == 200, listed.text
        tool_names = {tool["name"] for tool in listed.json()["result"]["tools"]}
        assert len(tool_names) == 45
        assert "log_day_task_volume" in tool_names
        assert {"create_day_task", "edit_day_task", "delete_day_task", "get_statistics"} <= tool_names
        assert {"list_daily_successes", "get_daily_successes_summary", "create_daily_success", "edit_daily_success", "delete_daily_success"} <= tool_names
        tools = {tool["name"]: tool for tool in listed.json()["result"]["tools"]}
        assert tools["list_daily_successes"]["annotations"]["readOnlyHint"] is True
        assert tools["get_daily_successes_summary"]["annotations"]["readOnlyHint"] is True
        assert tools["create_daily_success"]["annotations"]["idempotentHint"] is False
        assert tools["delete_daily_success"]["annotations"]["destructiveHint"] is True
        assert {
            "delete_account",
            "change_password",
            "change_avatar",
            "list_sessions",
            "edit_university_schedule",
            "reply_to_feedback",
        }.isdisjoint(tool_names)

        call_headers = {
            **transport_headers,
            "Authorization": f"Bearer {access_secret}",
            "MCP-Protocol-Version": accepted.json()["result"]["protocolVersion"],
        }
        period = {"start_date": "2026-10-10", "end_date": "2026-10-10"}
        summary = client.post("/mcp/", headers=call_headers, json={
            "jsonrpc": "2.0", "id": 3, "method": "tools/call",
            "params": {"name": "get_daily_successes_summary", "arguments": period},
        })
        assert summary.status_code == 200, summary.text
        assert not summary.json()["result"].get("isError", False)
        assert summary.json()["result"]["structuredContent"] == {
            "total": 2, "days": 1,
            "categories": [{"category": None, "total": 2, "days": 1}],
        }
        history = client.post("/mcp/", headers=call_headers, json={
            "jsonrpc": "2.0", "id": 4, "method": "tools/call",
            "params": {"name": "list_daily_successes", "arguments": {**period, "limit": 1}},
        })
        assert history.status_code == 200, history.text
        result = history.json()["result"]["structuredContent"]
        assert result["has_more"] is True
        assert len(result["items"]) == 1
        assert result["items"][0]["day"] == "2026-10-10"
        denied_write = client.post("/mcp/", headers=call_headers, json={
            "jsonrpc": "2.0", "id": 5, "method": "tools/call",
            "params": {"name": "create_daily_success", "arguments": {
                "day": "2026-10-10", "text": "Unauthorized creation",
            }},
        })
        assert denied_write.status_code == 200, denied_write.text
        assert denied_write.json()["result"]["isError"] is True
        assert "organizer:edit" in denied_write.json()["result"]["content"][0]["text"]
        assert db.query(DailySuccess).filter(DailySuccess.user_id == user.id).count() == 3


def test_tools_run_off_the_event_loop(mcp_user, monkeypatch):
    # asyncio.run keeps the event loop on this thread.
    threads = []
    original = mcp_server.inbox_tasks.list_inbox

    def spy(*args):
        threads.append(threading.get_ident())
        return original(*args)

    monkeypatch.setattr(mcp_server.inbox_tasks, "list_inbox", spy)
    assert not _call_tool("list_inbox").isError
    assert len(threads) == 1
    assert threads[0] != threading.get_ident()


def test_token_verifier_runs_off_the_event_loop(mcp_user, monkeypatch):
    threads = []

    def spy(token):
        threads.append(threading.get_ident())
        return token

    monkeypatch.setattr(mcp_server, "hash_secret", spy)
    assert asyncio.run(mcp_server.DayPlanTokenVerifier().verify_token("unknown")) is None
    assert len(threads) == 1
    assert threads[0] != threading.get_ident()


def test_reminder_without_start_time_follows_the_day_timeline(mcp_user, db):
    day = (date.today() + timedelta(days=14)).isoformat()
    mcp_server.create_day_task(day, "First", duration_min=90)
    task = mcp_server.create_day_task(day, "Second", duration_min=30, remind_lead_min=10)
    assert task["remind_lead_min"] == 10
    # The day starts at 06:00 and the first task ends at 07:30.
    assert [r["remind_at"][:16] for r in mcp_server.list_reminders()] == [f"{day}T07:20"]


def test_reminder_survives_clearing_the_start_time(mcp_user, db):
    day = (date.today() + timedelta(days=14)).isoformat()
    first = mcp_server.create_day_task(day, "First", duration_min=90)
    task = mcp_server.create_day_task(day, "Second", duration_min=30, remind_lead_min=10)
    mcp_server.edit_day_task(day, task["id"], start_time="12:00")
    mcp_server.edit_day_task(day, first["id"], duration_min=120)
    edited = mcp_server.edit_day_task(day, task["id"], clear_start_time=True)
    assert edited["remind_lead_min"] == 10
    # Recomputed for the longer first task, not reused from the first anchor.
    assert [r["remind_at"][:16] for r in mcp_server.list_reminders()] == [f"{day}T07:50"]


def test_reminder_can_be_set_on_a_task_without_start_time(mcp_user, db):
    day = (date.today() + timedelta(days=14)).isoformat()
    task = mcp_server.create_day_task(day, "Task", duration_min=30)
    mcp_server.edit_day_task(day, task["id"], remind_lead_min=10)
    assert [r["remind_at"][:16] for r in mcp_server.list_reminders()] == [f"{day}T05:50"]


def test_new_reminder_keeps_fired_reminders_of_other_tasks(mcp_user, db):
    today = date.today()
    fired_task = DayTask(
        user_id=mcp_user.id, day=today, title="Fired", priority="medium", status=0,
        subtasks=[], order_index=0, remind_lead_min=0,
    )
    db.add(fired_task)
    db.flush()
    db.add(Reminder(
        user_id=mcp_user.id, text="Fired", kind="task", source_task_id=fired_task.id,
        remind_at=datetime.now() - timedelta(minutes=5), sent=True,
    ))
    db.commit()

    mcp_server.create_day_task(today.isoformat(), "New", duration_min=30, remind_lead_min=10)
    db.expire_all()
    assert db.query(Reminder).filter(Reminder.source_task_id == fired_task.id).count() == 1


@pytest.mark.parametrize("tool, arguments, field", [
    ("create_category", {"title": "SECRET" * 9, "color": "#ffffff"}, "title"),
    ("create_daily_success", {"day": "2026-10-10", "text": "   "}, "text"),
    ("create_week_task", {
        "name": "Read", "start_date": "2027-01-04", "end_date": "2027-01-04",
        "task_type": "volume", "volume_value": 5, "volume_unit": "SECRET" * 5,
    }, "volume_unit"),
    ("create_reminder", {
        "text": "SECRET", "remind_at": "2027-01-04T10:00", "recur_every": 1, "recur_unit": "SECRET",
    }, "recur_unit"),
])
def test_invalid_values_are_explained_and_audited(mcp_user, db, tool, arguments, field):
    result = _call_tool(tool, **arguments)
    assert result.isError
    message = result.content[0].text
    assert f"{field}: " in message
    assert "SECRET" not in message and "input_value" not in message
    audit = db.query(McpAuditLog).filter(McpAuditLog.user_id == mcp_user.id).one()
    assert audit.success is False
    assert audit.error.startswith(f"{field}: ")


def test_broken_stored_data_stays_an_internal_error(mcp_user, db):
    task = DayTask(
        user_id=mcp_user.id, day=date(2027, 1, 4), title="Task", priority="medium", status=0,
        subtasks=[{"broken": True}], order_index=0,
    )
    db.add(task)
    db.commit()
    with pytest.raises(ToolError, match="could not complete"):
        mcp_server.edit_day_task("2027-01-04", task.id, title="New")
    audit = db.query(McpAuditLog).filter(McpAuditLog.user_id == mcp_user.id).one()
    assert audit.error == "Internal error"


@pytest.mark.parametrize("task_type, extra", [("normal", {}), ("volume", {"volume_value": 100})])
def test_week_task_that_stops_recurring_covers_its_whole_range(mcp_user, db, task_type, extra):
    monday = date.today() + timedelta(days=14 - date.today().weekday())
    created = mcp_server.create_week_task(
        "Read", monday, monday + timedelta(days=6), task_type="recurring", repeat_days=[0, 2],
    )
    assert mcp_server.edit_week_task(created["id"], important=True)["repeat_days"] == [0, 2]

    edited = mcp_server.edit_week_task(created["id"], task_type=task_type, **extra)
    assert edited["repeat_days"] == []
    db.expire_all()
    days = db.query(DayTask.day).filter(
        DayTask.source_week_task_id == created["id"]
    ).order_by(DayTask.day)
    assert [day.weekday() for (day,) in days] == list(range(7))


@pytest.mark.parametrize("task_type, extra, edit", [
    ("normal", {}, {"name": "Read more"}),
    ("volume", {"volume_value": 100}, {"name": "Read more"}),
    ("volume", {"volume_value": 100}, {"task_type": "normal"}),
])
def test_week_task_edit_keeps_the_weekdays_of_a_non_recurring_task(mcp_user, db, task_type, extra, edit):
    monday = date.today() + timedelta(days=14 - date.today().weekday())
    created = mcp_server.create_week_task(
        "Read", monday, monday + timedelta(days=6), task_type=task_type, repeat_days=[0, 2], **extra,
    )

    edited = mcp_server.edit_week_task(created["id"], **edit)
    assert edited["repeat_days"] == [0, 2]
    db.expire_all()
    days = db.query(DayTask.day).filter(
        DayTask.source_week_task_id == created["id"]
    ).order_by(DayTask.day)
    assert [day.weekday() for (day,) in days] == [0, 2]


def test_audit_log_hides_every_free_text_argument(client, mcp_user, auth_headers):
    # A new string argument must be redacted or, if it holds no user text, listed here.
    technical = {
        "category", "category_key", "color", "day", "goal_type", "icon", "lesson_type",
        "priority", "recur_unit", "remind_at", "repeat_unit", "schedule_mode", "start_time",
        "status", "task_type", "volume_unit",
    }
    tools = asyncio.run(mcp_server.mcp.list_tools())
    free_text = {
        name
        for tool in tools
        for name, schema in tool.inputSchema["properties"].items()
        if any(
            option.get("type") == "string" and "format" not in option
            for option in schema.get("anyOf", [schema])
        )
    } - technical
    assert {"title", "text"} <= free_text
    audited = mcp_server._audit_arguments(dict.fromkeys(free_text, "SECRET"))
    assert set(audited.values()) == {"[redacted]"}, audited

    created = mcp_server.create_week_task("SECRET", date(2027, 1, 4), date(2027, 1, 4))
    mcp_server.edit_week_task(created["id"], name="SECRET again")
    audit = client.get("/experimental/mcp/audit", headers=auth_headers)
    assert len(audit.json()) == 2
    assert "SECRET" not in audit.text


@pytest.mark.parametrize("tool, arguments, message", [
    ("get_day_plan", {"day": "soon"}, "Bad date format, use YYYY-MM-DD"),
    ("get_day_note", {"day": "soon"}, "Invalid date format"),
    ("edit_day_task", {"day": "soon", "task_id": 1}, "Bad date format, use YYYY-MM-DD"),
    ("complete_day_task", {"day": "2027-01-04", "task_id": 999999999}, "Task not found"),
    ("create_day_task", {"day": "soon", "title": "t"}, "Bad date format, use YYYY-MM-DD"),
    ("reschedule_day_task", {"task_id": 999999999, "new_date": "2027-01-04"}, "Task not found"),
    ("edit_week_task", {"task_id": 999999999}, "Week task not found"),
    ("delete_week_task", {"task_id": 999999999}, "Week task not found"),
    ("edit_inbox_item", {"task_id": 999999999}, "Inbox task not found"),
    ("create_goal_stage", {"goal_id": 999999999, "title": "s"}, "Goal not found"),
    ("set_day_start", {"day": "2027-01-04", "start_time": "soon"}, "Bad time format, use HH:MM"),
    ("snooze_reminder", {"reminder_id": 999999999, "minutes": 0}, "minutes must be 1..10080"),
    ("snooze_reminder", {"reminder_id": 999999999, "minutes": 5}, "Reminder not found"),
    ("apply_day_template", {"template_id": 999999999, "day": "soon"}, "Bad date format, use YYYY-MM-DD"),
    ("apply_day_template", {"template_id": 999999999, "day": "2027-01-04"}, "Template not found"),
    ("get_university_schedule", {"week_start": "2027-01-04", "lesson_type": "exam"}, "permission"),
])
def test_refused_calls_are_explained(mcp_user, tool, arguments, message):
    result = _call_tool(tool, **arguments)
    assert result.isError
    assert message in result.content[0].text
