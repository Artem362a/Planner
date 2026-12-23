"""Tests for /day/* and /day-tasks/* endpoints."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta

import pytest


TODAY = date.today().isoformat()


class TestGetDay:
    def test_empty_day(self, client, auth_headers):
        r = client.get(f"/day/{TODAY}", headers=auth_headers)
        assert r.status_code == 200
        assert r.json() == []

    def test_returns_only_my_tasks(self, client, db, user, other_user, auth_headers):
        from db import DayTask
        from datetime import date

        d = date.today()
        db.add(DayTask(user_id=user.id, day=d, title="mine", priority="medium", status=0, order_index=0))
        db.add(DayTask(user_id=other_user.id, day=d, title="theirs", priority="medium", status=0, order_index=0))
        db.commit()

        r = client.get(f"/day/{TODAY}", headers=auth_headers)
        titles = [t["title"] for t in r.json()]
        assert titles == ["mine"]

    def test_bad_date_format(self, client, auth_headers):
        r = client.get("/day/not-a-date", headers=auth_headers)
        assert r.status_code == 400

    def test_ordered_by_order_index(self, client, db, user, auth_headers):
        from db import DayTask
        from datetime import date

        d = date.today()
        db.add(DayTask(user_id=user.id, day=d, title="b", priority="medium", status=0, order_index=1))
        db.add(DayTask(user_id=user.id, day=d, title="a", priority="medium", status=0, order_index=0))
        db.commit()

        r = client.get(f"/day/{TODAY}", headers=auth_headers)
        titles = [t["title"] for t in r.json()]
        assert titles == ["a", "b"]


@pytest.mark.parametrize("method, path, body", [
    ("GET", "/day/2026-02-30", None),
    ("GET", "/day/2026-02-30/settings", None),
    ("PUT", "/day/2026-02-30/settings", {"start_time": "nope"}),
    ("POST", "/day/2026-02-30/tasks", {"title": "t"}),
    ("PATCH", "/day/2026-02-30/tasks/1", {"title": "t"}),
    ("PUT", "/day/2026-02-30/tasks/1/volume", {"done": 1}),
    ("DELETE", "/day/2026-02-30/tasks/1", None),
    ("POST", "/day/2026-02-30/reorder", {"ordered_ids": []}),
    ("POST", "/day/2026-02-30/carry-over", None),
    ("GET", "/week-import-candidates/2026-02-30", None),
])
def test_bad_date_is_rejected_everywhere(client, auth_headers, method, path, body):
    r = client.request(method, path, headers=auth_headers, json=body)
    assert r.status_code == 400
    assert r.json() == {"detail": "Bad date format, use YYYY-MM-DD"}


class TestCreateTask:
    def test_basic_create(self, client, auth_headers):
        r = client.post(
            f"/day/{TODAY}/tasks",
            headers=auth_headers,
            json={"title": "Buy milk"},
        )
        assert r.status_code == 200
        body = r.json()
        assert body["title"] == "Buy milk"
        assert body["status"] == 0
        assert body["priority"] == "medium"
        assert body["id"] > 0

    def test_create_with_time_and_duration(self, client, auth_headers):
        r = client.post(
            f"/day/{TODAY}/tasks",
            headers=auth_headers,
            json={"title": "Run", "start_time": "07:30", "duration_min": 45},
        )
        assert r.status_code == 200
        body = r.json()
        assert body["start_time"].startswith("07:30")
        assert body["duration_min"] == 45

    def test_create_at_same_clock_on_following_day(self, client, auth_headers):
        r = client.post(
            f"/day/{TODAY}/tasks",
            headers=auth_headers,
            json={
                "title": "After midnight",
                "start_time": "00:30",
                "start_day_offset": 1,
                "duration_min": 45,
            },
        )
        assert r.status_code == 200
        assert r.json()["start_time"].startswith("00:30")
        assert r.json()["start_day_offset"] == 1

    def test_rejects_plan_beyond_48_hours(self, client, auth_headers):
        target = (date.today() + timedelta(days=2)).isoformat()
        r = client.post(
            f"/day/{target}/tasks",
            headers=auth_headers,
            json={"title": "Too long", "duration_min": 48 * 60 + 1},
        )
        assert r.status_code == 400
        assert "48" in r.json()["detail"]

    def test_rejects_start_beyond_48_hours_after_the_day_start(self, client, auth_headers):
        url = f"/day/{TODAY}/tasks"
        first = {"title": "long", "start_time": "06:00", "duration_min": 48 * 60}
        assert client.post(url, headers=auth_headers, json=first).status_code == 200
        r = client.post(url, headers=auth_headers, json={"title": "after it", "duration_min": 1})
        assert r.status_code == 400
        assert r.json() == {"detail": "План не может продолжаться более 48 часов от начала дня."}
        assert len(client.get(f"/day/{TODAY}", headers=auth_headers).json()) == 1

    @pytest.mark.parametrize("fields, detail", [
        ({"start_time": "25:00"}, "Bad start_time format, use HH:MM"),
        ({"start_time": "10"}, "Bad start_time format, use HH:MM"),
        ({"start_time": "99999999999:00"}, "Bad start_time format, use HH:MM"),
        ({"start_time": "10:00", "start_day_offset": 2}, "day offset must be between 0 and 1"),
        ({"start_time": "10:00", "start_day_offset": -1}, "day offset must be between 0 and 1"),
        ({"remind_anchor_time": "x:y"}, "Bad remind_anchor_time format, use HH:MM"),
        (
            {"remind_anchor_time": "10:00", "remind_anchor_day_offset": 3},
            "day offset must be between 0 and 2",
        ),
    ])
    def test_rejects_bad_clock_fields_on_create_and_update(self, client, auth_headers, fields, detail):
        url = f"/day/{TODAY}/tasks"
        created = client.post(url, headers=auth_headers, json={"title": "t"}).json()
        for method, path in (("POST", url), ("PATCH", f"{url}/{created['id']}")):
            r = client.request(method, path, headers=auth_headers, json={"title": "new", **fields})
            assert r.status_code == 400
            assert r.json() == {"detail": detail}
        assert [t["title"] for t in client.get(f"/day/{TODAY}", headers=auth_headers).json()] == ["t"]

    def test_insert_before_unknown_task_is_404(self, client, auth_headers):
        r = client.post(
            f"/day/{TODAY}/tasks", headers=auth_headers, json={"title": "t", "insert_before_id": 99999}
        )
        assert r.status_code == 404
        assert r.json() == {"detail": "Insert target task not found"}

    def test_create_appends_to_end(self, client, auth_headers):
        for title in ("a", "b", "c"):
            client.post(f"/day/{TODAY}/tasks", headers=auth_headers, json={"title": title})

        r = client.get(f"/day/{TODAY}", headers=auth_headers)
        order_indices = [t["order_index"] for t in r.json()]
        assert order_indices == sorted(order_indices)
        assert order_indices == [0, 1, 2]

    def test_create_insert_before_shifts_others(self, client, auth_headers):
        first = client.post(f"/day/{TODAY}/tasks", headers=auth_headers, json={"title": "first"}).json()
        client.post(f"/day/{TODAY}/tasks", headers=auth_headers, json={"title": "second"})

        # Insert "new" before "first".
        r = client.post(
            f"/day/{TODAY}/tasks",
            headers=auth_headers,
            json={"title": "new", "insert_before_id": first["id"]},
        )
        assert r.status_code == 200

        titles = [t["title"] for t in client.get(f"/day/{TODAY}", headers=auth_headers).json()]
        assert titles == ["new", "first", "second"]


class TestUpdateTask:
    def test_update_title(self, client, auth_headers):
        created = client.post(f"/day/{TODAY}/tasks", headers=auth_headers, json={"title": "old"}).json()
        r = client.patch(
            f"/day/{TODAY}/tasks/{created['id']}",
            headers=auth_headers,
            json={"title": "new"},
        )
        assert r.status_code == 200
        assert r.json()["title"] == "new"

    def test_partial_update_preserves_following_day(self, client, auth_headers):
        created = client.post(
            f"/day/{TODAY}/tasks",
            headers=auth_headers,
            json={"title": "old", "start_time": "00:30", "start_day_offset": 1},
        ).json()
        r = client.patch(
            f"/day/{TODAY}/tasks/{created['id']}",
            headers=auth_headers,
            json={"title": "new"},
        )
        assert r.status_code == 200
        assert r.json()["start_day_offset"] == 1

    def test_update_status_to_done(self, client, auth_headers):
        created = client.post(f"/day/{TODAY}/tasks", headers=auth_headers, json={"title": "t"}).json()
        r = client.patch(
            f"/day/{TODAY}/tasks/{created['id']}",
            headers=auth_headers,
            json={"title": "t", "status": 1},
        )
        assert r.json()["status"] == 1

    def test_update_clears_start_time(self, client, auth_headers):
        created = client.post(
            f"/day/{TODAY}/tasks",
            headers=auth_headers,
            json={"title": "t", "start_time": "10:00"},
        ).json()
        r = client.patch(
            f"/day/{TODAY}/tasks/{created['id']}",
            headers=auth_headers,
            json={"title": "t", "start_time": ""},
        )
        assert r.json()["start_time"] is None

    def test_update_404_for_wrong_user(self, client, db, other_user, auth_headers):
        from db import DayTask
        from datetime import date

        task = DayTask(
            user_id=other_user.id,
            day=date.today(),
            title="theirs",
            priority="medium",
            status=0,
            order_index=0,
        )
        db.add(task)
        db.commit()
        db.refresh(task)

        r = client.patch(
            f"/day/{TODAY}/tasks/{task.id}",
            headers=auth_headers,
            json={"title": "hacked"},
        )
        assert r.status_code == 404


class TestDeleteTask:
    def test_delete(self, client, auth_headers):
        created = client.post(f"/day/{TODAY}/tasks", headers=auth_headers, json={"title": "t"}).json()
        r = client.delete(f"/day/{TODAY}/tasks/{created['id']}", headers=auth_headers)
        assert r.status_code == 200

        listing = client.get(f"/day/{TODAY}", headers=auth_headers).json()
        assert listing == []

    def test_delete_404(self, client, auth_headers):
        r = client.delete(f"/day/{TODAY}/tasks/9999", headers=auth_headers)
        assert r.status_code == 404


class TestReorder:
    def test_reorder(self, client, auth_headers):
        a = client.post(f"/day/{TODAY}/tasks", headers=auth_headers, json={"title": "a"}).json()
        b = client.post(f"/day/{TODAY}/tasks", headers=auth_headers, json={"title": "b"}).json()
        c = client.post(f"/day/{TODAY}/tasks", headers=auth_headers, json={"title": "c"}).json()

        client.post(
            f"/day/{TODAY}/reorder",
            headers=auth_headers,
            json={"ordered_ids": [c["id"], a["id"], b["id"]]},
        )

        titles = [t["title"] for t in client.get(f"/day/{TODAY}", headers=auth_headers).json()]
        assert titles == ["c", "a", "b"]

    def test_reorder_404_unknown_id(self, client, auth_headers):
        a = client.post(f"/day/{TODAY}/tasks", headers=auth_headers, json={"title": "a"}).json()
        r = client.post(
            f"/day/{TODAY}/reorder",
            headers=auth_headers,
            json={"ordered_ids": [a["id"], 99999]},
        )
        assert r.status_code == 404


class TestDaySettings:
    def test_get_returns_user_default_for_future_day(self, client, db, user, auth_headers):
        from datetime import time as _time
        user.default_day_start_time = _time(8, 0)
        db.commit()

        tomorrow = (date.today() + timedelta(days=1)).isoformat()
        r = client.get(f"/day/{tomorrow}/settings", headers=auth_headers)
        assert r.status_code == 200
        assert r.json()["start_time"] == "08:00"

    @pytest.mark.parametrize("offset, default, expected", [
        (1, time(8, 0), time(8, 0)),
        (1, None, time(6, 0)),
        (0, time(8, 0), time(6, 0)),
    ])
    def test_plan_limit_starts_where_the_shown_day_starts(self, db, user, offset, default, expected):
        from services.day_plan import day_start_time

        user.default_day_start_time = default
        assert day_start_time(db, user, date.today() + timedelta(days=offset)) == expected

    def test_get_returns_06_for_past_day_without_row(self, client, db, user, auth_headers):
        from datetime import time as _time
        user.default_day_start_time = _time(8, 0)
        db.commit()

        yesterday = (date.today() - timedelta(days=1)).isoformat()
        r = client.get(f"/day/{yesterday}/settings", headers=auth_headers)
        assert r.json()["start_time"] == "06:00"

    @pytest.mark.parametrize("offset, expected", [(2, "09:00"), (0, "06:00")])
    @pytest.mark.parametrize("method, path, body", [
        ("POST", "/day/{day}/tasks", {"title": "t"}),
        ("PUT", "/day-notes/{day}", {"text": "note"}),
    ], ids=["task", "note"])
    def test_first_action_keeps_the_start_shown_before_it(
        self, client, db, user, auth_headers, offset, expected, method, path, body
    ):
        user.default_day_start_time = time(9, 0)
        db.commit()
        day = (date.today() + timedelta(days=offset)).isoformat()

        def start_time():
            return client.get(f"/day/{day}/settings", headers=auth_headers).json()["start_time"]

        assert start_time() == expected
        r = client.request(method, path.format(day=day), headers=auth_headers, json=body)
        assert r.status_code == 200
        assert start_time() == expected

    def test_save_settings_persists(self, client, auth_headers):
        r = client.put(
            f"/day/{TODAY}/settings",
            headers=auth_headers,
            json={"start_time": "09:30"},
        )
        assert r.status_code == 200

        r2 = client.get(f"/day/{TODAY}/settings", headers=auth_headers)
        assert r2.json()["start_time"] == "09:30"

    def test_save_settings_bad_time(self, client, auth_headers):
        r = client.put(
            f"/day/{TODAY}/settings",
            headers=auth_headers,
            json={"start_time": "nope"},
        )
        assert r.status_code == 400


class TestOverdueTasks:
    def test_returns_past_pending(self, client, db, user, auth_headers):
        from db import DayTask

        yesterday = date.today() - timedelta(days=1)
        db.add(DayTask(user_id=user.id, day=yesterday, title="late", priority="medium", status=0, order_index=0))
        db.commit()

        r = client.get("/day-tasks/overdue", headers=auth_headers)
        assert r.status_code == 200
        assert len(r.json()) == 1
        assert r.json()[0]["title"] == "late"

    def test_following_day_task_is_not_overdue_early(self, client, db, user, auth_headers):
        from datetime import time as _time
        from db import DayTask

        yesterday = date.today() - timedelta(days=1)
        db.add(
            DayTask(
                user_id=user.id,
                day=yesterday,
                title="after midnight",
                start_time=_time(0, 30),
                start_day_offset=1,
                priority="medium",
                status=0,
                order_index=0,
            )
        )
        db.commit()

        r = client.get("/day-tasks/overdue", headers=auth_headers)
        assert r.status_code == 200
        assert r.json() == []

    def test_sequential_task_after_midnight_is_not_overdue_early(
        self, client, db, user, auth_headers
    ):
        from datetime import time as _time
        from db import DaySettings, DayTask

        yesterday = date.today() - timedelta(days=1)
        db.add(DaySettings(user_id=user.id, day=yesterday, start_time=_time(23, 30)))
        db.add(
            DayTask(
                user_id=user.id,
                day=yesterday,
                title="before midnight",
                duration_min=60,
                priority="medium",
                status=0,
                order_index=0,
            )
        )
        db.add(
            DayTask(
                user_id=user.id,
                day=yesterday,
                title="after midnight",
                duration_min=30,
                priority="medium",
                status=0,
                order_index=1,
            )
        )
        db.commit()

        titles = [
            row["title"]
            for row in client.get("/day-tasks/overdue", headers=auth_headers).json()
        ]
        assert titles == ["before midnight"]

    def test_excludes_dismissed(self, client, db, user, auth_headers):
        from db import DayTask

        yesterday = date.today() - timedelta(days=1)
        db.add(DayTask(user_id=user.id, day=yesterday, title="kept", priority="medium", status=0, order_index=0))
        db.add(DayTask(user_id=user.id, day=yesterday, title="dismissed", priority="medium", status=0, dismissed=True, order_index=1))
        db.commit()

        r = client.get("/day-tasks/overdue", headers=auth_headers)
        titles = [t["title"] for t in r.json()]
        assert titles == ["kept"]

    def test_excludes_completed(self, client, db, user, auth_headers):
        from db import DayTask

        yesterday = date.today() - timedelta(days=1)
        db.add(DayTask(user_id=user.id, day=yesterday, title="done", priority="medium", status=1, order_index=0))
        db.commit()

        r = client.get("/day-tasks/overdue", headers=auth_headers)
        assert r.json() == []

    def test_excludes_today(self, client, db, user, auth_headers):
        from db import DayTask

        db.add(DayTask(user_id=user.id, day=date.today(), title="today", priority="medium", status=0, order_index=0))
        db.commit()

        r = client.get("/day-tasks/overdue", headers=auth_headers)
        assert r.json() == []


    def test_whole_card_for_a_week_task_and_a_plain_one(self, client, db, user, auth_headers):
        from db import DayTask, TaskCategory, WeekTask

        past = date.today() - timedelta(days=5)
        week_task = WeekTask(
            user_id=user.id, name="week", start_date=past, end_date=past, status=0,
            task_type="normal", repeat_days=[], subtasks=[], order_index=0,
        )
        db.add_all([
            week_task,
            TaskCategory(user_id=user.id, key="home_key", title="Дом", color="#112233"),
        ])
        db.commit()
        by_key = DayTask(
            user_id=user.id, day=past, title="week", priority="high", status=0, order_index=0,
            category="home_key", source_week_task_id=week_task.id,
            subtasks=[{"id": 1, "title": "s", "done": True}],
        )
        by_title = DayTask(
            user_id=user.id, day=past, title="plain", priority="low", status=0, order_index=1,
            category="Дом",
        )
        unknown = DayTask(
            user_id=user.id, day=past, title="other", priority="low", status=0, order_index=2,
            category="gone",
        )
        db.add_all([by_key, by_title, unknown])
        db.commit()

        day = past.isoformat()
        plain = {
            "priority": "low", "day": day, "source_week_task_id": None,
            "week_start_date": None, "week_end_date": None, "subtasks": [],
        }
        assert client.get("/day-tasks/overdue", headers=auth_headers).json() == [
            {
                "id": by_key.id, "title": "week", "category": "home_key",
                "category_color": "#112233", "priority": "high", "day": day,
                "source_week_task_id": week_task.id, "week_start_date": day, "week_end_date": day,
                "subtasks": [{"id": 1, "title": "s", "done": True}],
            },
            {"id": by_title.id, "title": "plain", "category": "Дом", "category_color": "#112233", **plain},
            {"id": unknown.id, "title": "other", "category": "gone", "category_color": None, **plain},
        ]


class TestDismiss:
    def test_dismiss_marks_dismissed(self, client, db, user, auth_headers):
        from db import DayTask

        yesterday = date.today() - timedelta(days=1)
        task = DayTask(user_id=user.id, day=yesterday, title="late", priority="medium", status=0, order_index=0)
        db.add(task)
        db.commit()
        db.refresh(task)

        r = client.delete(f"/day-tasks/{task.id}/dismiss", headers=auth_headers)
        assert r.status_code == 200

        db.refresh(task)
        assert task.dismissed is True

    def test_dismiss_404(self, client, auth_headers):
        r = client.delete("/day-tasks/9999/dismiss", headers=auth_headers)
        assert r.status_code == 404

    def test_dismiss_today_week_sourced_marks_itself(self, client, db, user, auth_headers):
        # Регресс: раньше week-ветка помечала только day < today, и сегодняшний
        # инстанс недельной задачи оставался неотмеченным (dismiss был no-op).
        from db import DayTask, WeekTask

        d = date.today()
        wt = WeekTask(
            user_id=user.id, name="routine", start_date=d,
            end_date=d + timedelta(days=2), status=0, task_type="normal",
            repeat_days=[], subtasks=[], order_index=0,
        )
        db.add(wt)
        db.commit()
        db.refresh(wt)

        task = DayTask(user_id=user.id, day=d, title="routine", priority="medium",
                       status=0, order_index=0, source_week_task_id=wt.id)
        db.add(task)
        db.commit()
        db.refresh(task)

        r = client.delete(f"/day-tasks/{task.id}/dismiss", headers=auth_headers)
        assert r.status_code == 200
        db.refresh(task)
        assert task.dismissed is True


class TestReschedule:
    def test_reschedule_moves_task_to_new_date(self, client, db, user, auth_headers):
        from db import DayTask

        yesterday = date.today() - timedelta(days=1)
        task = DayTask(user_id=user.id, day=yesterday, title="late", priority="medium", status=0, order_index=0)
        db.add(task)
        db.commit()
        db.refresh(task)
        old_id = task.id

        tomorrow = date.today() + timedelta(days=1)
        r = client.post(
            f"/day-tasks/{old_id}/reschedule",
            headers=auth_headers,
            json={"new_date": tomorrow.isoformat()},
        )
        assert r.status_code == 200
        assert r.json()["day"] == tomorrow.isoformat()
        assert r.json()["title"] == "late"

        # Old task gone, new exists.
        assert db.query(DayTask).filter(DayTask.id == old_id).first() is None
        assert db.query(DayTask).filter(
            DayTask.user_id == user.id, DayTask.day == tomorrow
        ).count() == 1

    def test_reschedule_to_past_is_forbidden(self, client, db, user, auth_headers):
        from db import DayTask

        yesterday = date.today() - timedelta(days=1)
        task = DayTask(user_id=user.id, day=yesterday, title="late", priority="medium", status=0, order_index=0)
        db.add(task)
        db.commit()
        db.refresh(task)

        r = client.post(
            f"/day-tasks/{task.id}/reschedule",
            headers=auth_headers,
            json={"new_date": (date.today() - timedelta(days=2)).isoformat()},
        )
        assert r.status_code == 400


class TestRescheduleWeekInstance:
    """Offsets are days from today."""

    def _create(self, client, headers, start, end, **overrides):
        r = client.post("/week-tasks", headers=headers, json={
            "name": "w",
            "start_date": self._day(start).isoformat(),
            "end_date": self._day(end).isoformat(),
            **overrides,
        })
        assert r.status_code == 200, r.text
        return r.json()["id"]

    def _day(self, offset):
        return date.today() + timedelta(days=offset)

    def _instances(self, db, week_id):
        from db import DayTask

        db.expire_all()
        rows = (
            db.query(DayTask)
            .filter(DayTask.source_week_task_id == week_id)
            .order_by(DayTask.day, DayTask.id)
            .all()
        )
        return [((row.day - date.today()).days, row.id) for row in rows]

    def _move(self, client, headers, task_id, offset):
        return client.post(
            f"/day-tasks/{task_id}/reschedule",
            headers=headers,
            json={"new_date": self._day(offset).isoformat()},
        )

    def test_today_moves_to_a_free_day(self, client, db, auth_headers):
        week_id = self._create(client, auth_headers, 0, 0)
        [(_, task_id)] = self._instances(db, week_id)
        assert self._move(client, auth_headers, task_id, 1).status_code == 200
        assert [day for day, _ in self._instances(db, week_id)] == [1]

    def test_occupied_target_is_reused(self, client, db, auth_headers):
        week_id = self._create(client, auth_headers, 0, 2)
        ids = dict(self._instances(db, week_id))
        r = self._move(client, auth_headers, ids[0], 1)
        assert r.status_code == 200
        assert r.json()["id"] == ids[1]
        assert self._instances(db, week_id) == [(1, ids[1]), (2, ids[2])]

        # Repeating the call must not add anything.
        assert self._move(client, auth_headers, ids[0], 1).status_code == 404
        assert self._instances(db, week_id) == [(1, ids[1]), (2, ids[2])]

    @pytest.mark.parametrize("carry_over", [False, True])
    def test_completed_target_does_not_swallow_the_moved_day(
        self, client, db, auth_headers, carry_over
    ):
        from db import DayTask

        week_id = self._create(client, auth_headers, -1, 0, task_type="recurring")
        ids = dict(self._instances(db, week_id))
        r = client.patch(
            f"/day/{self._day(0)}/tasks/{ids[0]}",
            headers=auth_headers,
            json={"title": "w", "status": 1},
        )
        assert r.status_code == 200, r.text

        if carry_over:
            r = client.post(f"/day/{self._day(-1)}/carry-over", headers=auth_headers)
            assert (r.json()["moved"], r.json()["skipped"]) == (1, 0)
        else:
            r = self._move(client, auth_headers, ids[-1], 0)
            assert r.status_code == 200, r.text
            assert r.json()["status"] == 0

        rows = self._instances(db, week_id)
        assert [day for day, _ in rows] == [0, 0]
        assert {task_id: db.get(DayTask, task_id).status for _, task_id in rows} == {
            ids[0]: 1,
            rows[1][1]: 0,
        }

    def test_pending_target_is_reused_next_to_a_completed_one(self, client, db, auth_headers):
        week_id = self._create(client, auth_headers, -2, 0, task_type="recurring")
        ids = dict(self._instances(db, week_id))
        client.patch(
            f"/day/{self._day(0)}/tasks/{ids[0]}",
            headers=auth_headers,
            json={"title": "w", "status": 1},
        )
        first = self._move(client, auth_headers, ids[-2], 0).json()
        second = self._move(client, auth_headers, ids[-1], 0).json()
        assert second["id"] == first["id"]
        assert self._instances(db, week_id) == [(0, ids[0]), (0, first["id"])]

    def _edit(self, client, headers, offset, task_id, **fields):
        r = client.patch(
            f"/day/{self._day(offset)}/tasks/{task_id}", headers=headers, json=fields
        )
        assert r.status_code == 200, r.text

    def _move_to_next_day(self, client, headers, task_id, offset, carry_over):
        if carry_over:
            r = client.post(f"/day/{self._day(offset)}/carry-over", headers=headers)
        else:
            r = self._move(client, headers, task_id, offset + 1)
        assert r.status_code == 200, r.text

    @pytest.mark.parametrize("carry_over", [False, True])
    @pytest.mark.parametrize("task_type", ["normal", "recurring"])
    def test_edits_move_onto_an_untouched_target(
        self, client, db, auth_headers, task_type, carry_over
    ):
        from db import DayTask, Reminder

        week_id = self._create(
            client, auth_headers, 1, 3, task_type=task_type,
            subtasks=[{"title": "a"}, {"title": "b"}],
        )
        ids = dict(self._instances(db, week_id))
        self._edit(
            client, auth_headers, 1, ids[1],
            title="call bank, ask X", start_time="12:00", duration_min=30, priority="high",
            category="work", remind_lead_min=10,
            subtasks=[{"title": "a", "done": True}, {"title": "b"}],
        )

        self._move_to_next_day(client, auth_headers, ids[1], 1, carry_over)

        assert self._instances(db, week_id) == [(2, ids[2]), (3, ids[3])]
        target = db.get(DayTask, ids[2])
        assert (target.title, target.start_time, target.duration_min) == (
            "call bank, ask X", time(12, 0), 30,
        )
        assert (target.priority, target.category, target.remind_lead_min) == ("high", "work", 10)
        assert [s["done"] for s in target.subtasks] == [True, False]
        [reminder] = db.query(Reminder).filter(Reminder.source_task_id.in_(ids.values())).all()
        assert reminder.source_task_id == ids[2]
        assert reminder.remind_at == datetime.combine(self._day(2), time(11, 50))

    @pytest.mark.parametrize("carry_over", [False, True])
    def test_edited_target_keeps_its_own_edits(self, client, db, auth_headers, carry_over):
        from db import DayTask

        week_id = self._create(client, auth_headers, 1, 2)
        ids = dict(self._instances(db, week_id))
        self._edit(client, auth_headers, 1, ids[1], title="source", duration_min=30)
        self._edit(client, auth_headers, 2, ids[2], title="target", start_time="15:00")

        self._move_to_next_day(client, auth_headers, ids[1], 1, carry_over)

        assert self._instances(db, week_id) == [(2, ids[2])]
        target = db.get(DayTask, ids[2])
        assert (target.title, target.start_time, target.duration_min) == (
            "target", time(15, 0), None,
        )

    @pytest.mark.parametrize("carry_over", [False, True])
    @pytest.mark.parametrize("days_ahead", [0, 2])
    def test_target_keeps_its_snoozed_reminder(
        self, client, db, user, auth_headers, days_ahead, carry_over
    ):
        from db import Reminder

        week_id = self._create(client, auth_headers, days_ahead - 1, days_ahead)
        ids = dict(self._instances(db, week_id))
        # Lead time puts the planned reminder on the previous day: already past for today.
        self._edit(
            client, auth_headers, days_ahead, ids[days_ahead],
            title="target", start_time="00:00", remind_lead_min=10,
        )
        db.query(Reminder).filter(Reminder.source_task_id == ids[days_ahead]).delete()
        snoozed_to = datetime.now().replace(microsecond=0) + timedelta(hours=1)
        reminder = Reminder(
            user_id=user.id, text="old", remind_at=snoozed_to,
            kind="task", source_task_id=ids[days_ahead],
        )
        db.add(reminder)
        db.commit()
        reminder_id = reminder.id

        self._move_to_next_day(
            client, auth_headers, ids[days_ahead - 1], days_ahead - 1, carry_over
        )

        db.expire_all()
        kept = db.get(Reminder, reminder_id)
        assert kept is not None
        assert (kept.remind_at, kept.sent) == (snoozed_to, False)

    def test_untouched_day_does_not_reset_the_target_priority(self, client, db, auth_headers):
        from db import DayTask

        week_id = self._create(client, auth_headers, 1, 2)
        ids = dict(self._instances(db, week_id))
        self._edit(client, auth_headers, 2, ids[2], title="w", priority="high")
        self._move_to_next_day(client, auth_headers, ids[1], 1, False)
        db.expire_all()
        assert db.get(DayTask, ids[2]).priority == "high"

    def test_ignored_target_becomes_visible_again(self, client, db, auth_headers):
        from db import DayTask

        week_id = self._create(client, auth_headers, 0, 1)
        ids = dict(self._instances(db, week_id))
        client.delete(f"/day-tasks/{ids[1]}/dismiss", headers=auth_headers)
        assert self._move(client, auth_headers, ids[0], 1).status_code == 200
        db.expire_all()
        assert db.get(DayTask, ids[1]).dismissed is False

    def test_same_day_changes_nothing(self, client, db, auth_headers):
        week_id = self._create(client, auth_headers, 1, 1)
        before = self._instances(db, week_id)
        r = self._move(client, auth_headers, before[0][1], 1)
        assert r.status_code == 200
        assert r.json()["id"] == before[0][1]
        assert self._instances(db, week_id) == before

    def test_recurring_keeps_its_other_days(self, client, db, auth_headers):
        week_id = self._create(client, auth_headers, -5, -1, task_type="recurring")
        ids = dict(self._instances(db, week_id))
        assert self._move(client, auth_headers, ids[-1], 1).status_code == 200
        assert [day for day, _ in self._instances(db, week_id)] == [-5, -4, -3, -2, 1]

    def test_overdue_ordinary_task_collapses_its_past_days(self, client, db, auth_headers):
        week_id = self._create(client, auth_headers, -4, -2)
        ids = dict(self._instances(db, week_id))
        assert self._move(client, auth_headers, ids[-4], 1).status_code == 200
        assert [day for day, _ in self._instances(db, week_id)] == [1]


class TestCarryOver:
    def test_moves_only_unfinished_to_next_day(self, client, db, user, auth_headers):
        from db import DayTask

        d = date.today()
        nxt = d + timedelta(days=1)
        db.add(DayTask(user_id=user.id, day=d, title="undone1", priority="medium", status=0, order_index=0))
        db.add(DayTask(user_id=user.id, day=d, title="undone2", priority="medium", status=0, order_index=1))
        db.add(DayTask(user_id=user.id, day=d, title="done", priority="medium", status=1, order_index=2))
        db.commit()

        r = client.post(f"/day/{d.isoformat()}/carry-over", headers=auth_headers)
        assert r.status_code == 200
        assert r.json()["moved"] == 2
        assert r.json()["target"] == nxt.isoformat()

        # На исходном дне остаётся только выполненная.
        src = db.query(DayTask).filter(DayTask.user_id == user.id, DayTask.day == d).all()
        assert [t.title for t in src] == ["done"]

        # Незакрытые переехали на завтра, статус 0.
        moved = db.query(DayTask).filter(DayTask.user_id == user.id, DayTask.day == nxt).all()
        assert sorted(t.title for t in moved) == ["undone1", "undone2"]
        assert all(t.status == 0 for t in moved)

    def test_preserves_fields_and_appends(self, client, db, user, auth_headers):
        from db import DayTask

        d = date.today()
        nxt = d + timedelta(days=1)
        # На завтра уже есть задача — перенесённые должны встать в конец.
        db.add(DayTask(user_id=user.id, day=nxt, title="existing", priority="medium", status=0, order_index=0))
        db.add(DayTask(
            user_id=user.id, day=d, title="carry", priority="high", status=0,
            order_index=0, duration_min=45, category="work",
        ))
        db.commit()

        r = client.post(f"/day/{d.isoformat()}/carry-over", headers=auth_headers)
        assert r.json()["moved"] == 1

        carried = (
            db.query(DayTask)
            .filter(DayTask.user_id == user.id, DayTask.day == nxt, DayTask.title == "carry")
            .one()
        )
        assert carried.priority == "high"
        assert carried.duration_min == 45
        assert carried.category == "work"
        assert carried.order_index > 0

    def test_empty_day_moves_nothing(self, client, auth_headers):
        r = client.post(f"/day/{TODAY}/carry-over", headers=auth_headers)
        assert r.status_code == 200
        assert r.json()["moved"] == 0

    def test_week_sourced_not_duplicated_if_target_has_instance(self, client, db, user, auth_headers):
        from db import DayTask, WeekTask

        d = date.today()
        nxt = d + timedelta(days=1)
        wt = WeekTask(
            user_id=user.id, name="routine", start_date=d - timedelta(days=3),
            end_date=d + timedelta(days=3), status=0, task_type="normal",
            repeat_days=[], subtasks=[], order_index=0,
        )
        db.add(wt)
        db.commit()
        db.refresh(wt)

        # Инстанс недельной задачи стоит и сегодня, и уже завтра.
        db.add(DayTask(user_id=user.id, day=d, title="routine", priority="medium",
                       status=0, order_index=0, source_week_task_id=wt.id))
        db.add(DayTask(user_id=user.id, day=nxt, title="routine", priority="medium",
                       status=0, order_index=0, source_week_task_id=wt.id))
        db.commit()

        r = client.post(f"/day/{d.isoformat()}/carry-over", headers=auth_headers)
        assert r.status_code == 200
        assert r.json()["moved"] == 0
        assert r.json()["skipped"] == 1

        # Завтра остаётся ровно один инстанс, сегодня — пусто.
        assert db.query(DayTask).filter(DayTask.user_id == user.id, DayTask.day == nxt).count() == 1
        assert db.query(DayTask).filter(DayTask.user_id == user.id, DayTask.day == d).count() == 0
