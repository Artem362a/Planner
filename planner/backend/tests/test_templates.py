"""Tests for /day-templates/* and /week-templates/* endpoints."""
from __future__ import annotations

from datetime import date, time

import pytest


TODAY = date.today().isoformat()
MONDAY = date(2025, 6, 2)


# ---- Day templates ----


class TestDayTemplates:
    def test_create_and_list(self, client, auth_headers):
        body = {
            "name": "Morning routine",
            "color": "#abc123",
            "tasks": [
                {"title": "Wake up", "start_time": "07:00", "priority": "high"},
                {"title": "Coffee", "priority": "medium"},
            ],
        }
        r = client.post("/day-templates", headers=auth_headers, json=body)
        assert r.status_code == 200
        created = r.json()
        assert created["name"] == "Morning routine"
        assert len(created["tasks"]) == 2

        listed = client.get("/day-templates", headers=auth_headers).json()
        assert any(t["id"] == created["id"] for t in listed)

    def test_list_filters_by_user(self, client, db, user, other_user, auth_headers):
        from db import DayTemplate

        db.add(DayTemplate(user_id=user.id, name="mine", color="#fff", tasks_json=[]))
        db.add(DayTemplate(user_id=other_user.id, name="theirs", color="#fff", tasks_json=[]))
        db.commit()

        names = [t["name"] for t in client.get("/day-templates", headers=auth_headers).json()]
        assert "mine" in names
        assert "theirs" not in names

    def test_delete(self, client, db, user, auth_headers):
        from db import DayTemplate

        t = DayTemplate(user_id=user.id, name="x", color="#fff", tasks_json=[])
        db.add(t)
        db.commit()
        db.refresh(t)

        r = client.delete(f"/day-templates/{t.id}", headers=auth_headers)
        assert r.status_code == 200

        assert db.query(DayTemplate).filter(DayTemplate.id == t.id).first() is None

    def test_delete_404(self, client, auth_headers):
        r = client.delete("/day-templates/99999", headers=auth_headers)
        assert r.status_code == 404


class TestApplyDayTemplate:
    def test_apply_creates_day_tasks(self, client, db, user, auth_headers):
        from db import DayTask

        body = {
            "name": "tpl",
            "color": "#abc",
            "tasks": [
                {"title": "A", "start_time": "08:00", "priority": "high", "duration_min": 30},
                {"title": "B", "priority": "medium"},
                {"title": "C", "category": "home"},
            ],
        }
        tpl = client.post("/day-templates", headers=auth_headers, json=body).json()

        r = client.post(
            f"/day-templates/{tpl['id']}/apply/{TODAY}",
            headers=auth_headers,
        )
        assert r.status_code == 200
        out = r.json()
        assert len(out) == 3
        assert [t["title"] for t in out] == ["A", "B", "C"]

        # Order indices are sequential.
        order_indices = sorted(t["order_index"] for t in out)
        assert order_indices == [0, 1, 2]

        # Tasks really landed in the day.
        from datetime import date as _date
        d = _date.fromisoformat(TODAY)
        assert db.query(DayTask).filter(
            DayTask.user_id == user.id, DayTask.day == d
        ).count() == 3

    def test_apply_preserves_following_day_start(self, client, auth_headers):
        target = date.today().isoformat()
        tpl = client.post(
            "/day-templates",
            headers=auth_headers,
            json={
                "name": "late",
                "tasks": [
                    {
                        "title": "Night task",
                        "start_time": "00:30",
                        "start_day_offset": 1,
                        "duration_min": 30,
                    }
                ],
            },
        ).json()

        r = client.post(
            f"/day-templates/{tpl['id']}/apply/{target}", headers=auth_headers
        )
        assert r.status_code == 200
        assert r.json()[0]["start_day_offset"] == 1

    def test_apply_appends_to_existing_day(self, client, auth_headers):
        # Existing task on the day.
        client.post(f"/day/{TODAY}/tasks", headers=auth_headers, json={"title": "existing"})

        tpl = client.post(
            "/day-templates",
            headers=auth_headers,
            json={"name": "tpl", "color": "#abc", "tasks": [{"title": "from-tpl"}]},
        ).json()

        client.post(f"/day-templates/{tpl['id']}/apply/{TODAY}", headers=auth_headers)

        titles = [t["title"] for t in client.get(f"/day/{TODAY}", headers=auth_headers).json()]
        assert titles == ["existing", "from-tpl"]

    def _apply_to_day(self, client, auth_headers, tasks):
        tpl = client.post(
            "/day-templates",
            headers=auth_headers,
            json={"name": "tpl", "color": "#abc", "tasks": tasks},
        ).json()
        r = client.post(f"/day-templates/{tpl['id']}/apply/{TODAY}", headers=auth_headers)
        assert r.status_code == 200
        return tpl, client.get(f"/day/{TODAY}", headers=auth_headers).json()

    def test_apply_keeps_pinned_tasks_at_the_edges_of_the_day(self, client, auth_headers):
        for title in ("existing 1", "existing 2"):
            client.post(f"/day/{TODAY}/tasks", headers=auth_headers, json={"title": title})

        tpl, day = self._apply_to_day(client, auth_headers, [
            {"title": "evening", "placement": "end"},
            {"title": "wash", "placement": "start"},
            {"title": "usual"},
            {"title": "breakfast", "placement": "start"},
            {"title": "sleep", "placement": "end"},
        ])
        assert [t["placement"] for t in tpl["tasks"]] == ["end", "start", None, "start", "end"]
        assert [t["title"] for t in day] == [
            "wash", "breakfast", "existing 1", "existing 2", "usual", "evening", "sleep",
        ]

    def test_apply_ignores_the_pin_of_a_task_with_exact_time(self, client, auth_headers):
        client.post(f"/day/{TODAY}/tasks", headers=auth_headers, json={"title": "existing"})
        _, day = self._apply_to_day(client, auth_headers, [
            {"title": "lecture", "start_time": "09:00", "placement": "start"},
        ])
        assert [t["title"] for t in day] == ["existing", "lecture"]

    def test_end_pin_goes_after_the_latest_task_not_after_an_early_lecture(self, client, auth_headers):
        client.post(
            f"/day/{TODAY}/tasks", headers=auth_headers, json={"title": "work", "duration_min": 600}
        )
        _, day = self._apply_to_day(client, auth_headers, [
            {"title": "lecture", "start_time": "08:00", "duration_min": 30},
            {"title": "after lecture", "duration_min": 30},
            {"title": "sleep", "duration_min": 30, "placement": "end"},
        ])
        # «sleep» идёт сразу за «work» и начинается в 16:00, а не в 09:00.
        assert [t["title"] for t in day] == ["work", "sleep", "lecture", "after lecture"]

    def test_pinned_start_moves_reminders_of_the_tasks_after_it(
        self, client, db, user, auth_headers
    ):
        client.post(
            f"/day/{TODAY}/tasks",
            headers=auth_headers,
            json={"title": "existing", "remind_lead_min": 5, "remind_anchor_time": "06:00"},
        )
        from db import DayTask

        self._apply_to_day(client, auth_headers, [
            {"title": "wash", "duration_min": 30, "placement": "start"},
        ])
        task = db.query(DayTask).filter(
            DayTask.user_id == user.id, DayTask.title == "existing"
        ).one()
        assert task.remind_anchor_time == time(6, 30)

    def test_placement_must_be_known(self, client, auth_headers):
        r = client.post(
            "/day-templates",
            headers=auth_headers,
            json={"name": "tpl", "tasks": [{"title": "A", "placement": "middle"}]},
        )
        assert r.status_code == 422

    def test_apply_sets_day_start_when_template_has_one(self, client, auth_headers):
        tpl = client.post(
            "/day-templates",
            headers=auth_headers,
            json={
                "name": "tpl",
                "color": "#abc",
                "tasks": [{"title": "A"}],
                "day_start": "07:30",
            },
        ).json()
        assert tpl["day_start"] == "07:30"

        client.post(f"/day-templates/{tpl['id']}/apply/{TODAY}", headers=auth_headers)

        settings = client.get(f"/day/{TODAY}/settings", headers=auth_headers).json()
        assert settings["start_time"] == "07:30"

    def test_apply_with_day_start_creates_one_settings_row(self, client, db, user, auth_headers):
        from db import DaySettings

        tpl = client.post(
            "/day-templates",
            headers=auth_headers,
            json={"name": "tpl", "color": "#abc", "tasks": [{"title": "A"}], "day_start": "07:30"},
        ).json()
        r = client.post(f"/day-templates/{tpl['id']}/apply/{TODAY}", headers=auth_headers)
        assert r.status_code == 200

        rows = db.query(DaySettings).filter(DaySettings.user_id == user.id).all()
        assert [(row.start_time, row.plan_locked) for row in rows] == [(time(7, 30), True)]

    def test_apply_without_day_start_keeps_settings(self, client, auth_headers):
        client.put(
            f"/day/{TODAY}/settings", headers=auth_headers, json={"start_time": "05:00"}
        )
        tpl = client.post(
            "/day-templates",
            headers=auth_headers,
            json={"name": "tpl", "color": "#abc", "tasks": [{"title": "A"}]},
        ).json()
        assert tpl["day_start"] is None

        client.post(f"/day-templates/{tpl['id']}/apply/{TODAY}", headers=auth_headers)

        settings = client.get(f"/day/{TODAY}/settings", headers=auth_headers).json()
        assert settings["start_time"] == "05:00"

    def test_apply_unticks_subtasks(self, client, auth_headers):
        tpl = client.post(
            "/day-templates",
            headers=auth_headers,
            json={
                "name": "tpl",
                "color": "#abc",
                "tasks": [{"title": "A", "subtasks": [{"id": 1, "title": "step", "done": True}]}],
            },
        ).json()
        r = client.post(f"/day-templates/{tpl['id']}/apply/{TODAY}", headers=auth_headers)
        assert r.status_code == 200
        assert r.json()[0]["subtasks"] == [{"id": 1, "title": "step", "done": False}]

    def test_apply_404_for_unknown_template(self, client, auth_headers):
        r = client.post(f"/day-templates/99999/apply/{TODAY}", headers=auth_headers)
        assert r.status_code == 404

    def test_apply_bad_date(self, client, auth_headers):
        tpl = client.post(
            "/day-templates",
            headers=auth_headers,
            json={"name": "tpl", "color": "#abc", "tasks": []},
        ).json()

        r = client.post(f"/day-templates/{tpl['id']}/apply/bad-date", headers=auth_headers)
        assert r.status_code == 400


# ---- Week templates ----


class TestWeekTemplates:
    def test_create_and_list(self, client, auth_headers):
        body = {
            "name": "Standard week",
            "color": "#abc123",
            "tasks": [
                {"name": "task A", "start_offset": 0, "end_offset": 6, "important": True},
                {"name": "task B", "start_offset": 1, "end_offset": 1, "category": "home"},
            ],
        }
        r = client.post("/week-templates", headers=auth_headers, json=body)
        assert r.status_code == 200
        assert len(r.json()["tasks"]) == 2

    def test_delete(self, client, db, user, auth_headers):
        from db import WeekTemplate

        t = WeekTemplate(user_id=user.id, name="x", color="#fff", tasks_json=[])
        db.add(t)
        db.commit()
        db.refresh(t)

        r = client.delete(f"/week-templates/{t.id}", headers=auth_headers)
        assert r.status_code == 200

    def test_patch_updates_name_and_color(self, client, auth_headers):
        body = {
            "name": "Old name",
            "color": "#abc123",
            "tasks": [{"name": "task A", "start_offset": 0, "end_offset": 6}],
        }
        tpl = client.post("/week-templates", headers=auth_headers, json=body).json()

        r = client.patch(
            f"/week-templates/{tpl['id']}",
            headers=auth_headers,
            json={"name": "New name", "color": "#ff0000"},
        )
        assert r.status_code == 200
        data = r.json()
        assert data["name"] == "New name"
        assert data["color"] == "#ff0000"
        # tasks не трогали — остаются на месте
        assert len(data["tasks"]) == 1

    def test_patch_replaces_tasks(self, client, auth_headers):
        body = {
            "name": "Tpl",
            "color": "#abc123",
            "tasks": [{"name": "task A", "start_offset": 0, "end_offset": 0}],
        }
        tpl = client.post("/week-templates", headers=auth_headers, json=body).json()

        r = client.patch(
            f"/week-templates/{tpl['id']}",
            headers=auth_headers,
            json={
                "tasks": [
                    {"name": "B", "start_offset": 1, "end_offset": 2},
                    {"name": "C", "start_offset": 3, "end_offset": 3},
                ]
            },
        )
        assert r.status_code == 200
        data = r.json()
        assert data["name"] == "Tpl"  # без изменений
        assert [t["name"] for t in data["tasks"]] == ["B", "C"]

    def test_patch_404_for_unknown(self, client, auth_headers):
        r = client.patch(
            "/week-templates/99999", headers=auth_headers, json={"name": "x"}
        )
        assert r.status_code == 404

    def test_patch_other_users_template_404(
        self, client, db, other_user, auth_headers
    ):
        from db import WeekTemplate

        t = WeekTemplate(user_id=other_user.id, name="x", color="#fff", tasks_json=[])
        db.add(t)
        db.commit()
        db.refresh(t)

        r = client.patch(
            f"/week-templates/{t.id}", headers=auth_headers, json={"name": "hacked"}
        )
        assert r.status_code == 404


class TestApplyWeekTemplate:
    def test_apply_with_offsets(self, client, db, user, auth_headers):
        from db import WeekTask

        # Mon..Sun span and a single-day task on the Monday.
        body = {
            "name": "tpl",
            "color": "#abc",
            "tasks": [
                {"name": "all week", "start_offset": 0, "end_offset": 6, "important": True},
                {"name": "mon only", "start_offset": 0, "end_offset": 0},
            ],
        }
        tpl = client.post("/week-templates", headers=auth_headers, json=body).json()

        r = client.post(
            f"/week-templates/{tpl['id']}/apply",
            headers=auth_headers,
            json={"week_start": MONDAY.isoformat()},
        )
        assert r.status_code == 200
        out = r.json()
        assert len(out) == 2

        by_name = {t["name"]: t for t in out}
        assert by_name["all week"]["start_date"] == MONDAY.isoformat()
        assert by_name["all week"]["end_date"] == "2025-06-08"
        assert by_name["all week"]["important"] is True

        assert by_name["mon only"]["start_date"] == MONDAY.isoformat()
        assert by_name["mon only"]["end_date"] == MONDAY.isoformat()

        # WeekTasks really persisted.
        assert db.query(WeekTask).filter(
            WeekTask.user_id == user.id,
            WeekTask.start_date == MONDAY,
        ).count() == 2

    def test_apply_auto_creates_day_tasks(self, client, db, user, auth_headers):
        """Применение недельного шаблона должно сразу заводить задачи в днях."""
        from db import DayTask

        body = {
            "name": "tpl",
            "color": "#abc",
            "tasks": [{"name": "mon only", "start_offset": 0, "end_offset": 0}],
        }
        tpl = client.post("/week-templates", headers=auth_headers, json=body).json()

        r = client.post(
            f"/week-templates/{tpl['id']}/apply",
            headers=auth_headers,
            json={"week_start": MONDAY.isoformat()},
        )
        assert r.status_code == 200

        day_tasks = db.query(DayTask).filter(
            DayTask.user_id == user.id,
            DayTask.day == MONDAY,
            DayTask.title == "mon only",
        ).all()
        assert len(day_tasks) == 1
        assert day_tasks[0].source_week_task_id is not None

    def test_apply_clamps_negative_end_offset(self, client, auth_headers):
        """If end_offset < start_offset, the route clamps end to start so
        the WeekTask range is always valid."""
        body = {
            "name": "tpl",
            "color": "#abc",
            "tasks": [
                {"name": "weird", "start_offset": 3, "end_offset": 1},
            ],
        }
        tpl = client.post("/week-templates", headers=auth_headers, json=body).json()

        r = client.post(
            f"/week-templates/{tpl['id']}/apply",
            headers=auth_headers,
            json={"week_start": MONDAY.isoformat()},
        )
        out = r.json()
        # start_offset=3 -> Thursday, end clamped to start.
        assert out[0]["start_date"] == "2025-06-05"
        assert out[0]["end_date"] == "2025-06-05"

    @pytest.mark.parametrize("offset", [10**7, 10**10])
    def test_apply_rejects_offsets_beyond_the_calendar(self, client, db, user, auth_headers, offset):
        from db import WeekTask

        tpl = client.post("/week-templates", headers=auth_headers, json={
            "name": "tpl",
            "tasks": [
                {"name": "ok", "start_offset": 0, "end_offset": 0},
                {"name": "far", "start_offset": offset, "end_offset": offset},
            ],
        }).json()
        r = client.post(
            f"/week-templates/{tpl['id']}/apply",
            headers=auth_headers,
            json={"week_start": MONDAY.isoformat()},
        )
        assert r.status_code == 400
        assert db.query(WeekTask).filter(WeekTask.user_id == user.id).count() == 0

    def test_apply_404_for_unknown_template(self, client, auth_headers):
        r = client.post(
            "/week-templates/99999/apply",
            headers=auth_headers,
            json={"week_start": MONDAY.isoformat()},
        )
        assert r.status_code == 404

    def test_apply_template_of_a_finished_week_starts_open(self, client, db, user, auth_headers):
        from db import DayTask, WeekTask

        tpl = client.post(
            "/week-templates",
            headers=auth_headers,
            json={
                "name": "tpl",
                "color": "#abc",
                "tasks": [{
                    "name": "Cleaning",
                    "status": 1,
                    "start_offset": 0,
                    "end_offset": 1,
                    "subtasks": [{"id": 1, "title": "floor", "done": True}],
                }],
            },
        ).json()
        r = client.post(
            f"/week-templates/{tpl['id']}/apply",
            headers=auth_headers,
            json={"week_start": MONDAY.isoformat()},
        )
        assert r.status_code == 200

        week_task = db.query(WeekTask).filter(WeekTask.user_id == user.id).one()
        assert week_task.status == 0
        assert week_task.subtasks == [{"id": 1, "title": "floor", "done": False}]
        days = db.query(DayTask).filter(DayTask.source_week_task_id == week_task.id).all()
        assert [(d.status, d.subtasks[0]["done"]) for d in days] == [(0, False)] * 2


class TestTemplateEdits:
    @pytest.mark.parametrize("sent, stored", [("", None), ("08:30", "08:30"), (None, "07:00")])
    def test_day_template_patch_changes_only_sent_fields(self, client, auth_headers, sent, stored):
        created = client.post("/day-templates", headers=auth_headers, json={
            "name": "old", "color": "#111111", "tasks": [{"title": "a"}], "day_start": "07:00",
        }).json()
        url = f"/day-templates/{created['id']}"

        r = client.patch(url, headers=auth_headers, json={"name": "new", "day_start": sent})
        assert r.status_code == 200
        assert r.json() == {**created, "name": "new", "day_start": stored}

        r = client.patch(url, headers=auth_headers, json={"color": "#222222", "tasks": [{"title": "b"}]})
        assert (r.json()["name"], r.json()["color"]) == ("new", "#222222")
        assert [task["title"] for task in r.json()["tasks"]] == ["b"]

    @pytest.mark.parametrize("kind, method, suffix, body", [
        ("day", "PATCH", "", {"name": "x"}),
        ("day", "DELETE", "", None),
        ("day", "POST", "/apply/2027-01-04", None),
        ("week", "PATCH", "", {"name": "x"}),
        ("week", "DELETE", "", None),
        ("week", "POST", "/apply", {"week_start": "2027-01-04"}),
    ])
    def test_other_users_template_is_not_found(
        self, client, db, other_user, auth_headers, kind, method, suffix, body
    ):
        from db import DayTemplate, WeekTemplate

        model = DayTemplate if kind == "day" else WeekTemplate
        theirs = model(user_id=other_user.id, name="theirs", color="#fff", tasks_json=[])
        db.add(theirs)
        db.commit()

        r = client.request(
            method, f"/{kind}-templates/{theirs.id}{suffix}", headers=auth_headers, json=body
        )
        expected = "Template not found" if kind == "day" else "Week template not found"
        assert (r.status_code, r.json()["detail"]) == (404, expected)
        db.expire_all()
        assert db.get(model, theirs.id).name == "theirs"

    def test_day_template_longer_than_two_days_is_not_applied(self, client, db, user, auth_headers):
        from db import DayTask

        tpl = client.post("/day-templates", headers=auth_headers, json={
            "name": "tpl", "tasks": [{"title": "long", "duration_min": 2881}],
        }).json()
        r = client.post(f"/day-templates/{tpl['id']}/apply/{TODAY}", headers=auth_headers)
        assert (r.status_code, r.json()["detail"]) == (400, "План не может продолжаться более 48 часов.")
        assert db.query(DayTask).filter(DayTask.user_id == user.id).count() == 0

    @pytest.mark.parametrize("start_time", ["soon", "25:00", "9", "99999999999:00"])
    def test_unreadable_task_time_is_rejected(self, client, db, user, auth_headers, start_time):
        from db import DayTask

        tpl = client.post("/day-templates", headers=auth_headers, json={
            "name": "tpl", "tasks": [{"title": "a", "start_time": start_time}],
        }).json()
        r = client.post(f"/day-templates/{tpl['id']}/apply/{TODAY}", headers=auth_headers)
        assert (r.status_code, r.json()["detail"]) == (400, "Bad start_time format, use HH:MM")
        assert db.query(DayTask).filter(DayTask.user_id == user.id).count() == 0

    @pytest.mark.parametrize("day_start", ["soon", "99999999999:00"])
    def test_unreadable_day_start_is_ignored(self, client, auth_headers, day_start):
        tpl = client.post("/day-templates", headers=auth_headers, json={
            "name": "tpl", "tasks": [{"title": "a"}], "day_start": day_start,
        }).json()
        assert client.post(f"/day-templates/{tpl['id']}/apply/{TODAY}", headers=auth_headers).status_code == 200
        assert client.get(f"/day/{TODAY}/settings", headers=auth_headers).json()["start_time"] == "06:00"
