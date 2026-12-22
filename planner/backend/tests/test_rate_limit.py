"""Tests for rate limiting on /auth/* and the outbound schedule sync."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from rate_limit import limiter


@pytest.fixture
def rate_limited():
    """Включает лимитер на время теста (в conftest он выключен глобально)."""
    limiter.reset()
    limiter.enabled = True
    try:
        yield
    finally:
        limiter.enabled = False
        limiter.reset()


class TestRateLimit:
    def test_login_returns_429_after_limit(self, client, rate_limited):
        body = {"email": "nobody@test.com", "password": "wrong-password"}
        for _ in range(10):
            r = client.post("/auth/login", json=body)
            assert r.status_code == 401
        r = client.post("/auth/login", json=body)
        assert r.status_code == 429

    def test_register_returns_429_after_limit(self, client, rate_limited):
        statuses = []
        for i in range(6):
            r = client.post(
                "/auth/register",
                json={
                    "email": f"user{i}@test.com",
                    "username": f"user{i}",
                    "password": "pass1234",
                },
            )
            statuses.append(r.status_code)
        assert statuses[:5] == [200] * 5
        assert statuses[5] == 429

    @pytest.mark.parametrize("method, path, body", [
        ("PATCH", "/auth/password", {"current_password": "guess", "new_password": "newpass99"}),
        ("DELETE", "/auth/account", {"password": "guess"}),
    ])
    def test_password_guessing_with_a_session_is_limited(
        self, client, auth_headers, rate_limited, method, path, body
    ):
        statuses = [
            client.request(method, path, headers=auth_headers, json=body).status_code
            for _ in range(11)
        ]
        assert statuses == [400] * 10 + [429]

    @pytest.mark.parametrize("path, body", [
        ("/schedule/sync", None),
        ("/schedule/subscription", {"subgroup": "all"}),
    ])
    def test_schedule_fetches_are_limited(
        self, client, db, user, auth_headers, rate_limited, monkeypatch, path, body
    ):
        import schedule_sync
        from db import ScheduleSubscription

        fetched = []

        def unavailable(url):
            fetched.append(url)
            raise schedule_sync.ScheduleSyncError("unavailable")

        monkeypatch.setattr(schedule_sync, "fetch_ics", unavailable)
        db.add(ScheduleSubscription(
            user_id=user.id, feed_url="https://stud.l9labs.ru/bot/ics/test-token", subgroup="all",
        ))
        db.commit()
        statuses = [client.post(path, headers=auth_headers, json=body).status_code for _ in range(7)]
        assert statuses == [400] * 6 + [429]
        assert len(fetched) == 6

    def test_limit_is_per_ip(self, client, rate_limited):
        """Use the ASGI client address, already resolved by Uvicorn in production."""
        body = {"email": "nobody@test.com", "password": "wrong-password"}
        first = TestClient(client.app, client=("198.51.100.1", 12345))
        second = TestClient(client.app, client=("198.51.100.2", 12345))
        try:
            for _ in range(10):
                assert first.post("/auth/login", json=body).status_code == 401
            assert first.post("/auth/login", json=body).status_code == 429
            assert second.post("/auth/login", json=body).status_code == 401
        finally:
            first.close()
            second.close()

    def test_forged_forwarded_addresses_do_not_reset_limit(self, client, rate_limited):
        body = {"email": "nobody@test.com", "password": "wrong-password"}
        statuses = [
            client.post(
                "/auth/login", json=body,
                headers={"X-Forwarded-For": f"198.51.100.{i + 1}, 192.0.2.10"},
            ).status_code
            for i in range(12)
        ]
        assert statuses == [401] * 10 + [429] * 2

    def test_disabled_by_default_in_tests(self, client):
        body = {"email": "nobody@test.com", "password": "wrong-password"}
        for _ in range(12):
            assert client.post("/auth/login", json=body).status_code == 401
