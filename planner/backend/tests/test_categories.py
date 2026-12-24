"""Tests for /categories/* endpoints."""
from __future__ import annotations

from datetime import date

import pytest


def _make_category(db, user_id, *, key, title="Cat", color="#123456", icon="tag"):
    from db import TaskCategory

    row = TaskCategory(user_id=user_id, key=key, title=title, color=color, icon=icon)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


class TestCreateAndList:
    @pytest.mark.parametrize("length, status", [(50, 200), (51, 422)])
    def test_category_title_length_limit(self, client, auth_headers, length, status):
        title = "Я" * length
        r = client.post("/categories", headers=auth_headers,
                        json={"title": title, "color": "#FF0000"})
        assert r.status_code == status
        titles = [c["title"] for c in client.get("/categories", headers=auth_headers).json()]
        assert (title in titles) == (status == 200)

    def test_create(self, client, auth_headers):
        r = client.post(
            "/categories",
            headers=auth_headers,
            json={"title": "Спорт", "color": "#FF0000", "icon": "run"},
        )
        assert r.status_code == 200
        body = r.json()
        assert body["title"] == "Спорт"
        assert body["color"] == "#FF0000"
        assert body["icon"] == "run"
        assert body["id"] > 0
        assert body["key"]

    def test_create_rejects_blank_title(self, client, auth_headers):
        r = client.post(
            "/categories",
            headers=auth_headers,
            json={"title": "   ", "color": "#FF0000"},
        )
        assert r.status_code == 400

    def test_list_only_my_categories(self, client, db, user, other_user, auth_headers):
        _make_category(db, user.id, key="mine", title="Mine")
        _make_category(db, other_user.id, key="theirs", title="Theirs")

        titles = [c["title"] for c in client.get("/categories", headers=auth_headers).json()]
        assert titles == ["Mine"]

    def test_list_requires_auth(self, client):
        assert client.get("/categories").status_code in (401, 403)


class TestUpdate:
    def test_legacy_long_title_can_be_read_and_shortened(self, client, db, user, auth_headers):
        row = _make_category(db, user.id, key="legacy", title="Я" * 1000)
        listed = client.get("/categories", headers=auth_headers).json()
        assert listed[0]["title"] == "Я" * 1000
        r = client.patch(f"/categories/{row.id}", headers=auth_headers,
                         json={"title": "Я" * 50, "color": "#123456"})
        assert r.status_code == 200
        assert r.json()["title"] == "Я" * 50

    def test_overlong_rename_leaves_category_unchanged(self, client, db, user, auth_headers):
        row = _make_category(db, user.id, key="original", title="Исходная")
        r = client.patch(f"/categories/{row.id}", headers=auth_headers,
                         json={"title": "Я" * 51, "color": "#123456"})
        assert r.status_code == 422
        db.refresh(row)
        assert row.title == "Исходная"

    def test_update_own(self, client, db, user, auth_headers):
        row = _make_category(db, user.id, key="c1", title="Old", color="#000000")
        r = client.patch(
            f"/categories/{row.id}",
            headers=auth_headers,
            json={"title": "New", "color": "#FFFFFF", "icon": "star"},
        )
        assert r.status_code == 200
        assert r.json()["title"] == "New"
        assert r.json()["color"] == "#FFFFFF"
        assert r.json()["icon"] == "star"

    def test_update_404_for_other_user(self, client, db, other_user, auth_headers):
        row = _make_category(db, other_user.id, key="theirs", title="Theirs")
        r = client.patch(
            f"/categories/{row.id}",
            headers=auth_headers,
            json={"title": "Hacked", "color": "#000000"},
        )
        assert r.status_code == 404


class TestDelete:
    def test_delete_reassigns_tasks_to_other(self, client, db, user, auth_headers):
        from db import DayTask

        _make_category(db, user.id, key="other", title="Другое")
        work = _make_category(db, user.id, key="work", title="Работа")

        db.add(
            DayTask(
                user_id=user.id,
                day=date.today(),
                title="task",
                priority="medium",
                status=0,
                order_index=0,
                category="work",
            )
        )
        db.commit()

        r = client.delete(f"/categories/{work.id}", headers=auth_headers)
        assert r.status_code == 200

        # The orphaned task is moved to the fallback "other" category.
        moved = db.query(DayTask).filter(DayTask.user_id == user.id).first()
        assert moved.category == "other"

    def test_cannot_delete_other_category(self, client, db, user, auth_headers):
        row = _make_category(db, user.id, key="other", title="Другое")
        r = client.delete(f"/categories/{row.id}", headers=auth_headers)
        assert r.status_code == 400

    def test_delete_404_for_other_user(self, client, db, other_user, auth_headers):
        _make_category(db, other_user.id, key="other", title="Другое")
        row = _make_category(db, other_user.id, key="theirs", title="Theirs")
        r = client.delete(f"/categories/{row.id}", headers=auth_headers)
        assert r.status_code == 404


def _seed_references(db, user_id):
    """Everything besides tasks that stores a category key."""
    from db import DayTemplate, Goal, InboxTask, WeekTemplate

    rows = [
        InboxTask(user_id=user_id, title="i", category="sport"),
        Goal(user_id=user_id, title="g", category_key="sport"),
        DayTemplate(user_id=user_id, name="d", tasks_json=[
            {"title": "x", "category": "sport"}, {"title": "y", "category": "home"},
        ]),
        WeekTemplate(user_id=user_id, name="w", tasks_json=[
            {"name": "x", "category": "sport"}, {"name": "y", "category": None},
        ]),
    ]
    db.add_all(rows)
    db.commit()
    return rows


def _references(db, rows):
    db.expire_all()
    inbox, goal, day_template, week_template = rows
    return [
        inbox.category,
        goal.category_key,
        [t["category"] for t in day_template.tasks_json],
        [t["category"] for t in week_template.tasks_json],
    ]


class TestDeleteMovesReferences:
    def test_inbox_goals_and_templates_move_to_other(self, client, db, user, other_user, auth_headers):
        sport = _make_category(db, user.id, key="sport", title="Sport")
        _make_category(db, user.id, key="other", title="Другое")
        own = _seed_references(db, user.id)
        foreign = _seed_references(db, other_user.id)

        r = client.delete(f"/categories/{sport.id}", headers=auth_headers)
        assert r.status_code == 200

        assert _references(db, own) == ["other", "other", ["other", "home"], ["other", None]]
        assert _references(db, foreign) == ["sport", "sport", ["sport", "home"], ["sport", None]]

    def test_new_category_does_not_inherit_old_references(self, client, db, user, auth_headers):
        sport = _make_category(db, user.id, key="sport", title="Sport")
        inbox = _seed_references(db, user.id)[0]
        client.delete(f"/categories/{sport.id}", headers=auth_headers)

        new = client.post(
            "/categories", headers=auth_headers, json={"title": "Sport", "color": "#ffffff"}
        ).json()
        db.expire_all()
        assert inbox.category != new["key"]


def _set_keywords(db, row, keywords):
    row.keywords = keywords
    db.commit()


class TestKeywords:
    BODY = {"title": "Учёба", "color": "#123456", "icon": "book"}

    def test_create_without_words(self, client, auth_headers):
        r = client.post("/categories", headers=auth_headers, json=self.BODY)
        assert r.status_code == 200
        assert r.json()["keywords"] == []

    def test_words_are_cleaned_and_keep_letter_case(self, client, db, user, auth_headers):
        words = ["  ТЗИ ", "тзи", "", "   ", "Безопасность \t операционных\n систем", "Зачёт", "зачет"]
        cleaned = ["ТЗИ", "Безопасность операционных систем", "Зачёт"]
        r = client.post("/categories", headers=auth_headers, json={**self.BODY, "keywords": words})
        assert r.json()["keywords"] == cleaned

        row = _make_category(db, user.id, key="c1")
        r = client.patch(f"/categories/{row.id}", headers=auth_headers, json={**self.BODY, "keywords": words})
        assert r.json()["keywords"] == cleaned
        assert [c["keywords"] for c in client.get("/categories", headers=auth_headers).json()] == [cleaned] * 2

    @pytest.mark.parametrize("words, status", [
        ([f"w{i}" for i in range(100)], 200),
        ([f"w{i}" for i in range(101)], 422),
        ([f"w{i}" for i in range(100)] + ["W1", " "], 200),
        (["Я" * 100], 200),
        (["Я" * 101], 422),
    ])
    def test_limits(self, client, db, user, auth_headers, words, status):
        row = _make_category(db, user.id, key="c1")
        body = {**self.BODY, "keywords": words}
        assert client.post("/categories", headers=auth_headers, json=body).status_code == status
        assert client.patch(f"/categories/{row.id}", headers=auth_headers, json=body).status_code == status

    @pytest.mark.parametrize("extra", [{}, {"keywords": None}])
    def test_update_without_words_keeps_them(self, client, db, user, auth_headers, extra):
        row = _make_category(db, user.id, key="c1")
        _set_keywords(db, row, ["ТЗИ"])
        r = client.patch(f"/categories/{row.id}", headers=auth_headers, json={**self.BODY, **extra})
        assert r.status_code == 200
        assert r.json()["title"] == "Учёба"
        assert r.json()["keywords"] == ["ТЗИ"]

    def test_empty_list_clears_words(self, client, db, user, auth_headers):
        row = _make_category(db, user.id, key="c1")
        _set_keywords(db, row, ["ТЗИ"])
        r = client.patch(f"/categories/{row.id}", headers=auth_headers, json={**self.BODY, "keywords": []})
        assert r.json()["keywords"] == []


def test_mcp_returns_words_and_edit_keeps_them(monkeypatch, _txn, db, user):
    import mcp_server
    from db import McpAllowlistEntry
    from mcp.server.auth.provider import AccessToken
    from mcp_auth import MCP_RESOURCE_URL
    from sqlalchemy.orm import Session

    row = _make_category(db, user.id, key="university", title="Учёба")
    _set_keywords(db, row, ["лаба", "ТЗИ"])
    db.add(McpAllowlistEntry(user_id=user.id, enabled=True))
    db.commit()
    access = AccessToken(
        token="test", client_id="categories-test", subject=str(user.id),
        scopes=["planner:read", "organizer:edit"],
        resource=MCP_RESOURCE_URL, claims={"grant_id": 0},
    )
    monkeypatch.setattr(mcp_server, "get_access_token", lambda: access)
    monkeypatch.setattr(
        mcp_server, "SessionLocal",
        lambda: Session(bind=_txn, autoflush=False, join_transaction_mode="create_savepoint"),
    )

    edited = mcp_server.edit_category(row.id, "Вуз", "#aabbcc", "book")
    assert edited["title"] == "Вуз" and edited["keywords"] == ["лаба", "ТЗИ"]
    assert [c["keywords"] for c in mcp_server.list_categories()] == [["лаба", "ТЗИ"]]
