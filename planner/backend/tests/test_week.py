"""Tests for /week-tasks/* endpoints."""
from __future__ import annotations

from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient


# Use a fixed historical Monday so weekdays and dates are deterministic.
MONDAY = date(2025, 6, 2)   # Monday
SUNDAY = date(2025, 6, 8)   # Sunday


def _create_week_task(client, headers, **overrides):
    payload = {
        "name": "wt",
        "start_date": MONDAY.isoformat(),
        "end_date": SUNDAY.isoformat(),
        "important": False,
        "status": 0,
        "task_type": "normal",
        "repeat_days": [],
        "subtasks": [],
    }
    payload.update(overrides)
    return client.post("/week-tasks", headers=headers, json=payload)


class TestCreateWeekTask:
    def test_basic_create(self, client, auth_headers):
        r = _create_week_task(client, auth_headers, name="Work out")
        assert r.status_code == 200
        body = r.json()
        assert body["name"] == "Work out"
        assert body["start_date"] == MONDAY.isoformat()
        assert body["end_date"] == SUNDAY.isoformat()
        assert body["id"] > 0

    def test_create_normal_spawns_daytask_per_day(self, client, db, user, auth_headers):
        from db import DayTask

        r = _create_week_task(client, auth_headers, name="Daily thing")
        wt_id = r.json()["id"]

        day_tasks = (
            db.query(DayTask)
            .filter(DayTask.user_id == user.id, DayTask.source_week_task_id == wt_id)
            .all()
        )
        assert len(day_tasks) == 7  # Mon-Sun
        # Each is tied to the right title and category.
        assert all(t.title == "Daily thing" for t in day_tasks)

    def test_create_with_repeat_days_only_spawns_those_days(self, client, db, user, auth_headers):
        from db import DayTask

        # repeat_days uses weekday() ints: Mon=0..Sun=6
        r = _create_week_task(
            client, auth_headers, name="Mon/Wed/Fri", repeat_days=[0, 2, 4]
        )
        wt_id = r.json()["id"]

        day_tasks = (
            db.query(DayTask)
            .filter(DayTask.user_id == user.id, DayTask.source_week_task_id == wt_id)
            .all()
        )
        assert len(day_tasks) == 3
        weekdays = sorted(t.day.weekday() for t in day_tasks)
        assert weekdays == [0, 2, 4]

    def test_important_creates_high_priority_daytasks(self, client, db, user, auth_headers):
        from db import DayTask

        r = _create_week_task(client, auth_headers, important=True)
        wt_id = r.json()["id"]

        tasks = (
            db.query(DayTask)
            .filter(DayTask.user_id == user.id, DayTask.source_week_task_id == wt_id)
            .all()
        )
        assert all(t.priority == "high" for t in tasks)


class TestInvertedRange:
    def _day_count(self, db, week_id):
        from db import DayTask

        db.expire_all()
        return db.query(DayTask).filter(DayTask.source_week_task_id == week_id).count()

    def test_create_is_rejected(self, client, db, user, auth_headers):
        from db import WeekTask

        r = _create_week_task(client, auth_headers, end_date="2025-06-01")
        assert r.status_code == 400
        assert db.query(WeekTask).filter(WeekTask.user_id == user.id).count() == 0

    def test_update_is_rejected_and_keeps_days(self, client, db, auth_headers):
        week_id = _create_week_task(client, auth_headers).json()["id"]
        r = client.patch(
            f"/week-tasks/{week_id}",
            headers=auth_headers,
            json={"name": "wt", "start_date": "2025-06-09", "end_date": SUNDAY.isoformat()},
        )
        assert r.status_code == 400
        assert self._day_count(db, week_id) == 7

    def test_stored_inverted_task_is_still_listed(self, client, db, user, auth_headers):
        from db import WeekTask

        db.add(WeekTask(
            user_id=user.id, name="old", start_date=date(2025, 6, 4), end_date=MONDAY,
            task_type="normal", status=0,
        ))
        db.commit()
        r = client.get("/week-tasks", headers=auth_headers, params={"week_start": MONDAY.isoformat()})
        assert [t["name"] for t in r.json()] == ["old"]

    def test_stored_inverted_task_can_be_ticked_and_renamed(self, client, db, user, auth_headers):
        from db import WeekTask

        row = WeekTask(
            user_id=user.id, name="old", start_date=date(2025, 6, 4), end_date=MONDAY,
            task_type="normal", status=0,
        )
        db.add(row)
        db.commit()
        body = {"name": "old", "start_date": "2025-06-04", "end_date": MONDAY.isoformat()}
        for change in ({"status": 1}, {"status": 0}, {"name": "new"}):
            r = client.patch(f"/week-tasks/{row.id}", headers=auth_headers, json={**body, **change})
            assert r.status_code == 200, r.text
        r = client.patch(
            f"/week-tasks/{row.id}", headers=auth_headers, json={**body, "end_date": "2025-06-03"}
        )
        assert r.status_code == 400


class TestLastRepresentableDay:
    LAST = "9999-12-31"

    @pytest.mark.parametrize("overrides", [
        {}, {"task_type": "recurring"}, {"task_type": "volume", "volume_value": 10},
    ], ids=["normal", "recurring", "volume"])
    def test_week_task_works(self, client, auth_headers, overrides):
        start = "9999-12-30"
        payload = {"start_date": start, "end_date": self.LAST, **overrides}
        created = _create_week_task(client, auth_headers, **payload)
        assert created.status_code == 200, created.text
        url = f"/week-tasks/{created.json()['id']}"
        assert client.patch(url, headers=auth_headers, json={"name": "w", **payload}).status_code == 200

        listed = client.get("/week-tasks", headers=auth_headers, params={"week_start": "9999-12-27"})
        assert [t["id"] for t in listed.json()] == [created.json()["id"]]
        important = client.get(
            "/week-tasks/important", headers=auth_headers,
            params={"week_start": "9999-12-27", "fallback_to_pending": True},
        )
        assert important.status_code == 200
        for day in (start, self.LAST):
            assert len(client.get(f"/day/{day}", headers=auth_headers).json()) == 1

        if overrides.get("task_type") == "recurring":
            r = client.put(
                f"{url}/week-status", headers=auth_headers, json={"week_start": "9999-12-27", "status": 1}
            )
            assert set(r.json()["day_status"].values()) == {1}
        if overrides.get("task_type") == "volume":
            r = client.put(f"{url}/volume", headers=auth_headers, json={"day": self.LAST, "done": 3})
            assert r.json()["volume_done"] == 3

    def test_day_can_be_completed_and_reopened(self, client, auth_headers):
        _create_week_task(client, auth_headers, start_date="9999-12-30", end_date=self.LAST)
        for day in ("9999-12-30", self.LAST):
            task = client.get(f"/day/{day}", headers=auth_headers).json()[0]
            for status in (1, 0):
                r = client.patch(
                    f"/day/{day}/tasks/{task['id']}", headers=auth_headers, json={**task, "status": status}
                )
                assert (r.status_code, r.json()["status"]) == (200, status)


class TestFailedDaySyncSavesNothing:
    @pytest.fixture
    def failing_sync(self, client, monkeypatch):
        """Sends one request during which creating the day tasks fails."""
        from services import week_tasks

        def fail(*args, **kwargs):
            raise RuntimeError("connection dropped")

        def send(method, url, **kwargs):
            soft_client = TestClient(client.app, raise_server_exceptions=False)
            with monkeypatch.context() as patch:
                patch.setattr(week_tasks, "create_missing_days", fail)
                assert soft_client.request(method, url, **kwargs).status_code == 500

        return send

    def test_create(self, db, user, auth_headers, failing_sync):
        from db import WeekTask

        failing_sync("POST", "/week-tasks", headers=auth_headers, json={
            "name": "wt", "start_date": MONDAY.isoformat(), "end_date": SUNDAY.isoformat(),
        })
        assert db.query(WeekTask).filter(WeekTask.user_id == user.id).count() == 0

    def test_update(self, client, db, auth_headers, failing_sync):
        from db import WeekTask

        week_id = _create_week_task(client, auth_headers).json()["id"]
        failing_sync("PATCH", f"/week-tasks/{week_id}", headers=auth_headers, json={
            "name": "wt", "start_date": "2025-06-09", "end_date": "2025-06-10",
        })
        row = db.get(WeekTask, week_id)
        assert (row.start_date, row.end_date) == (MONDAY, SUNDAY)


class TestListWeekTasks:
    def test_list_returns_task_for_week(self, client, auth_headers):
        _create_week_task(client, auth_headers, name="in week")

        r = client.get(
            "/week-tasks", headers=auth_headers, params={"week_start": MONDAY.isoformat()}
        )
        assert r.status_code == 200
        names = [t["name"] for t in r.json()]
        assert "in week" in names

    def test_list_filters_out_other_weeks(self, client, auth_headers):
        # Normal task in week of June 2.
        _create_week_task(client, auth_headers, name="this week")

        # Task far in the past.
        _create_week_task(
            client,
            auth_headers,
            name="ancient",
            start_date="2020-01-06",
            end_date="2020-01-12",
        )

        r = client.get(
            "/week-tasks", headers=auth_headers, params={"week_start": MONDAY.isoformat()}
        )
        names = [t["name"] for t in r.json()]
        assert "this week" in names
        assert "ancient" not in names

    def test_list_includes_recurring_overlapping_week(self, client, auth_headers):
        # Recurring task spanning a long range that overlaps the target week.
        _create_week_task(
            client,
            auth_headers,
            name="ongoing",
            task_type="recurring",
            start_date="2025-01-01",
            end_date="2025-12-31",
            repeat_days=[0, 1, 2, 3, 4, 5, 6],
        )

        r = client.get(
            "/week-tasks", headers=auth_headers, params={"week_start": MONDAY.isoformat()}
        )
        names = [t["name"] for t in r.json()]
        assert "ongoing" in names

    def test_list_ordered_important_first(self, client, auth_headers):
        _create_week_task(client, auth_headers, name="normal")
        _create_week_task(client, auth_headers, name="urgent", important=True)

        r = client.get(
            "/week-tasks", headers=auth_headers, params={"week_start": MONDAY.isoformat()}
        )
        names = [t["name"] for t in r.json()]
        assert names.index("urgent") < names.index("normal")

    def test_recurring_listing_backfills_missing_day_tasks(self, client, db, user, auth_headers):
        """Listing a recurring week task should lazily create missing DayTasks
        for any day in the requested week."""
        from db import DayTask

        r = _create_week_task(
            client,
            auth_headers,
            name="lazy",
            task_type="recurring",
            start_date="2025-01-01",
            end_date="2025-12-31",
            repeat_days=[0, 1, 2, 3, 4, 5, 6],
        )
        wt_id = r.json()["id"]

        # Delete the day tasks the POST created — pretend they were never made
        # for this particular week.
        db.query(DayTask).filter(
            DayTask.user_id == user.id, DayTask.source_week_task_id == wt_id
        ).delete()
        db.commit()

        # List for a week far in the future; no day tasks yet.
        future_monday = date(2025, 7, 7)
        before = (
            db.query(DayTask)
            .filter(DayTask.user_id == user.id, DayTask.source_week_task_id == wt_id)
            .filter(DayTask.day >= future_monday)
            .filter(DayTask.day <= future_monday + timedelta(days=6))
            .count()
        )
        assert before == 0

        client.get(
            "/week-tasks", headers=auth_headers, params={"week_start": future_monday.isoformat()}
        )

        after = (
            db.query(DayTask)
            .filter(DayTask.user_id == user.id, DayTask.source_week_task_id == wt_id)
            .filter(DayTask.day >= future_monday)
            .filter(DayTask.day <= future_monday + timedelta(days=6))
            .count()
        )
        assert after == 7


class TestImportantWeekTasks:
    def test_only_returns_important_pending(self, client, auth_headers):
        _create_week_task(client, auth_headers, name="not important")
        _create_week_task(client, auth_headers, name="very important", important=True)

        r = client.get(
            "/week-tasks/important",
            headers=auth_headers,
            params={"week_start": MONDAY.isoformat()},
        )
        names = [t["name"] for t in r.json()]
        assert names == ["very important"]

    def test_excludes_completed(self, client, auth_headers):
        _create_week_task(
            client, auth_headers, name="done", important=True, status=1
        )

        r = client.get(
            "/week-tasks/important",
            headers=auth_headers,
            params={"week_start": MONDAY.isoformat()},
        )
        names = [t["name"] for t in r.json()]
        assert "done" not in names


class TestHomeWeekTasks:
    def _list(self, client, headers, **params):
        response = client.get(
            "/week-tasks/important",
            headers=headers,
            params={"week_start": MONDAY.isoformat(), "fallback_to_pending": True, **params},
        )
        assert response.status_code == 200
        return [task["name"] for task in response.json()]

    def test_switches_to_remaining_tasks_after_important_tasks_are_done(
        self, client, db, auth_headers, other_auth_headers
    ):
        from db import WeekTask

        important_id = _create_week_task(
            client, auth_headers, name="important", important=True
        ).json()["id"]
        ordinary_id = _create_week_task(client, auth_headers, name="ordinary").json()["id"]
        _create_week_task(client, auth_headers, name="already done", status=1)
        _create_week_task(client, other_auth_headers, name="another user's task", important=True)
        _create_week_task(
            client, auth_headers, name="another week", important=True,
            start_date="2025-06-09", end_date="2025-06-15",
        )

        assert self._list(client, auth_headers) == ["important"]

        db.get(WeekTask, important_id).status = 1
        db.commit()
        assert self._list(client, auth_headers) == ["ordinary"]
        # The original endpoint contract remains important-only without the option.
        assert self._list(client, auth_headers, fallback_to_pending=False) == []

        db.get(WeekTask, ordinary_id).status = 1
        db.commit()
        assert self._list(client, auth_headers) == []

    def test_returns_ordinary_tasks_when_week_has_no_important_tasks(self, client, auth_headers):
        _create_week_task(client, auth_headers, name="ordinary")
        _create_week_task(client, auth_headers, name="volume", task_type="volume", volume_value=3)
        _create_week_task(client, auth_headers, name="done", status=1)

        assert self._list(client, auth_headers) == ["ordinary", "volume"]

    def test_completed_recurring_week_unlocks_fallback(self, client, auth_headers):
        recurring_id = _create_week_task(
            client, auth_headers, name="important recurring", important=True,
            task_type="recurring", repeat_days=[0, 2, 4],
        ).json()["id"]
        _create_week_task(client, auth_headers, name="ordinary")
        ordinary_recurring_id = _create_week_task(
            client, auth_headers, name="ordinary recurring", task_type="recurring", repeat_days=[1, 3],
        ).json()["id"]

        assert self._list(client, auth_headers) == ["important recurring"]
        for task_id in (recurring_id, ordinary_recurring_id):
            response = client.put(
                f"/week-tasks/{task_id}/week-status", headers=auth_headers,
                json={"week_start": MONDAY.isoformat(), "status": 1},
            )
            assert response.status_code == 200

        assert self._list(client, auth_headers) == ["ordinary"]

        client.put(
            f"/week-tasks/{recurring_id}/week-status", headers=auth_headers,
            json={"week_start": MONDAY.isoformat(), "status": 0},
        )
        assert self._list(client, auth_headers) == ["important recurring"]

    def test_missing_recurring_day_keeps_important_task_pending(self, client, db, auth_headers):
        from db import DayTask

        recurring_id = _create_week_task(
            client, auth_headers, name="important recurring", important=True,
            task_type="recurring", repeat_days=[0, 2, 4],
        ).json()["id"]
        _create_week_task(client, auth_headers, name="ordinary")
        client.put(
            f"/week-tasks/{recurring_id}/week-status", headers=auth_headers,
            json={"week_start": MONDAY.isoformat(), "status": 1},
        )
        db.query(DayTask).filter(
            DayTask.source_week_task_id == recurring_id, DayTask.day == MONDAY
        ).delete()
        db.commit()

        assert self._list(client, auth_headers) == ["important recurring"]
        # Reading the home widget must not create missing recurring instances.
        assert db.query(DayTask).filter(
            DayTask.source_week_task_id == recurring_id, DayTask.day == MONDAY
        ).count() == 0


class TestUpdateWeekTask:
    def test_rename_updates_pending_day_tasks(self, client, db, user, auth_headers):
        from db import DayTask

        r = _create_week_task(client, auth_headers, name="old")
        wt_id = r.json()["id"]

        client.patch(
            f"/week-tasks/{wt_id}",
            headers=auth_headers,
            json={
                "name": "new",
                "start_date": MONDAY.isoformat(),
                "end_date": SUNDAY.isoformat(),
                "important": False,
                "status": 0,
                "task_type": "normal",
                "repeat_days": [],
                "subtasks": [],
            },
        )

        titles = {
            t.title
            for t in db.query(DayTask)
            .filter(DayTask.user_id == user.id, DayTask.source_week_task_id == wt_id)
            .all()
        }
        assert titles == {"new"}

    def test_adding_subtasks_later_propagates_to_day_tasks(
        self, client, db, user, auth_headers
    ):
        """Подзадачи, добавленные в недельную задачу после создания, должны
        дотянуться в уже авто-созданные дневные задачи (баг: импорт в день без
        подзадач)."""
        from db import DayTask

        r = _create_week_task(client, auth_headers, name="wt")  # без подзадач
        wt_id = r.json()["id"]

        # День уже создан без подзадач.
        day_task = (
            db.query(DayTask)
            .filter(DayTask.user_id == user.id, DayTask.source_week_task_id == wt_id)
            .first()
        )
        assert not day_task.subtasks

        client.patch(
            f"/week-tasks/{wt_id}",
            headers=auth_headers,
            json={
                "name": "wt",
                "start_date": MONDAY.isoformat(),
                "end_date": SUNDAY.isoformat(),
                "important": False,
                "status": 0,
                "task_type": "normal",
                "repeat_days": [],
                "subtasks": [
                    {"id": 1, "title": "sub A", "done": False},
                    {"id": 2, "title": "sub B", "done": False},
                ],
            },
        )

        db.expire_all()
        day_tasks = (
            db.query(DayTask)
            .filter(DayTask.user_id == user.id, DayTask.source_week_task_id == wt_id)
            .all()
        )
        assert day_tasks
        for dt in day_tasks:
            assert [s["title"] for s in dt.subtasks] == ["sub A", "sub B"]

    def test_rename_does_not_overwrite_completed_day_tasks(
        self, client, db, user, auth_headers
    ):
        """If a DayTask was already completed (status=1), renaming the WeekTask
        should NOT rewrite its title — it's a historical record."""
        from db import DayTask

        r = _create_week_task(client, auth_headers, name="old")
        wt_id = r.json()["id"]

        # Mark Monday's day-task as completed.
        monday_task = (
            db.query(DayTask)
            .filter(
                DayTask.user_id == user.id,
                DayTask.source_week_task_id == wt_id,
                DayTask.day == MONDAY,
            )
            .first()
        )
        monday_task.status = 1
        db.commit()

        client.patch(
            f"/week-tasks/{wt_id}",
            headers=auth_headers,
            json={
                "name": "new",
                "start_date": MONDAY.isoformat(),
                "end_date": SUNDAY.isoformat(),
                "important": False,
                "status": 0,
                "task_type": "normal",
                "repeat_days": [],
                "subtasks": [],
            },
        )

        db.refresh(monday_task)
        assert monday_task.title == "old"  # Completed one keeps the old name.

    def test_shrink_range_deletes_pending_outside(self, client, db, user, auth_headers):
        from db import DayTask

        r = _create_week_task(client, auth_headers, name="full")
        wt_id = r.json()["id"]

        # Shrink to Tue-Thu.
        new_start = date(2025, 6, 3)  # Tuesday
        new_end = date(2025, 6, 5)    # Thursday
        client.patch(
            f"/week-tasks/{wt_id}",
            headers=auth_headers,
            json={
                "name": "full",
                "start_date": new_start.isoformat(),
                "end_date": new_end.isoformat(),
                "important": False,
                "status": 0,
                "task_type": "normal",
                "repeat_days": [],
                "subtasks": [],
            },
        )

        remaining = (
            db.query(DayTask)
            .filter(DayTask.user_id == user.id, DayTask.source_week_task_id == wt_id)
            .all()
        )
        days = sorted(t.day for t in remaining)
        assert days == [new_start, date(2025, 6, 4), new_end]

    def test_change_repeat_days_filters_day_tasks(self, client, db, user, auth_headers):
        from db import DayTask

        r = _create_week_task(client, auth_headers, name="all days")
        wt_id = r.json()["id"]

        # Switch to Mon/Wed/Fri only.
        client.patch(
            f"/week-tasks/{wt_id}",
            headers=auth_headers,
            json={
                "name": "all days",
                "start_date": MONDAY.isoformat(),
                "end_date": SUNDAY.isoformat(),
                "important": False,
                "status": 0,
                "task_type": "normal",
                "repeat_days": [0, 2, 4],
                "subtasks": [],
            },
        )

        remaining = (
            db.query(DayTask)
            .filter(DayTask.user_id == user.id, DayTask.source_week_task_id == wt_id)
            .all()
        )
        weekdays = sorted(t.day.weekday() for t in remaining)
        assert weekdays == [0, 2, 4]


class TestEditKeepsMovedInstance:
    """Offsets are days from today."""

    def _body(self, start, end, **overrides):
        today = date.today()
        return {
            "name": "w",
            "start_date": (today + timedelta(days=start)).isoformat(),
            "end_date": (today + timedelta(days=end)).isoformat(),
            **overrides,
        }

    def _create(self, client, headers, start, end):
        r = client.post("/week-tasks", headers=headers, json=self._body(start, end))
        return r.json()["id"]

    def _patch(self, client, headers, week_id, body):
        r = client.patch(f"/week-tasks/{week_id}", headers=headers, json=body)
        assert r.status_code == 200, r.text

    def _instances(self, db, week_id):
        from db import DayTask

        db.expire_all()
        rows = db.query(DayTask).filter(DayTask.source_week_task_id == week_id).all()
        return {(row.day - date.today()).days: row for row in rows}

    def _set_status(self, client, headers, task, status):
        r = client.patch(
            f"/day/{task.day}/tasks/{task.id}",
            headers=headers,
            json={"title": task.title, "status": status},
        )
        assert r.status_code == 200, r.text

    def _overdue_moved_to_tomorrow(self, client, db, headers):
        week_id = self._create(client, headers, -4, -2)
        first = self._instances(db, week_id)[-4]
        tomorrow = date.today() + timedelta(days=1)
        moved_id = client.post(
            f"/day-tasks/{first.id}/reschedule",
            headers=headers,
            json={"new_date": tomorrow.isoformat()},
        ).json()["id"]
        client.patch(
            f"/day/{tomorrow}/tasks/{moved_id}",
            headers=headers,
            json={"title": "w", "start_time": "10:00", "duration_min": 45},
        )
        return week_id, moved_id

    @pytest.mark.parametrize("change", [{"name": "renamed"}, {"important": True}, {"status": 1}])
    def test_unchanged_dates_leave_it_in_place(self, client, db, auth_headers, change):
        week_id, moved_id = self._overdue_moved_to_tomorrow(client, db, auth_headers)
        self._patch(client, auth_headers, week_id, self._body(-4, -2, **change))

        rows = self._instances(db, week_id)
        assert list(rows) == [1]
        assert (rows[1].id, rows[1].duration_min) == (moved_id, 45)
        assert rows[1].start_time is not None
        assert rows[1].title == change.get("name", "w")

    def test_reopening_does_not_bring_back_the_old_days(self, client, db, auth_headers):
        week_id, _ = self._overdue_moved_to_tomorrow(client, db, auth_headers)
        self._set_status(client, auth_headers, self._instances(db, week_id)[1], 1)
        self._patch(client, auth_headers, week_id, self._body(-4, -2, status=0))
        assert list(self._instances(db, week_id)) == [1]

    def test_new_dates_add_only_the_new_days(self, client, db, auth_headers):
        week_id = self._create(client, auth_headers, 0, 2)
        today_task = self._instances(db, week_id)[0]
        client.post(
            f"/day-tasks/{today_task.id}/reschedule",
            headers=auth_headers,
            json={"new_date": (date.today() + timedelta(days=5)).isoformat()},
        )
        self._patch(client, auth_headers, week_id, self._body(0, 3))
        assert sorted(self._instances(db, week_id)) == [1, 2, 3, 5]

    def test_reopening_restores_the_days_removed_by_completion(self, client, db, auth_headers):
        week_id = self._create(client, auth_headers, 0, 2)
        self._set_status(client, auth_headers, self._instances(db, week_id)[0], 1)
        assert sorted(self._instances(db, week_id)) == [0]
        self._patch(client, auth_headers, week_id, self._body(0, 2, status=0))
        assert sorted(self._instances(db, week_id)) == [0, 1, 2]

    def test_editing_a_completed_task_adds_no_pending_days(self, client, db, auth_headers):
        week_id = self._create(client, auth_headers, 0, 2)
        self._set_status(client, auth_headers, self._instances(db, week_id)[0], 1)
        self._patch(client, auth_headers, week_id, self._body(0, 3, status=1))
        assert sorted(self._instances(db, week_id)) == [0]


class TestStatusChangeReachesDays:
    """Offsets are days from today."""

    def _body(self, start, end, **overrides):
        today = date.today()
        return {
            "name": "w",
            "start_date": (today + timedelta(days=start)).isoformat(),
            "end_date": (today + timedelta(days=end)).isoformat(),
            **overrides,
        }

    def _create(self, client, headers, start, end, **overrides):
        r = client.post("/week-tasks", headers=headers, json=self._body(start, end, **overrides))
        assert r.status_code == 200, r.text
        return r.json()["id"]

    def _patch(self, client, headers, week_id, start, end, **overrides):
        r = client.patch(
            f"/week-tasks/{week_id}", headers=headers, json=self._body(start, end, **overrides)
        )
        assert r.status_code == 200, r.text
        return r.json()

    def _statuses(self, db, week_id):
        return {offset: row.status for offset, row in self._rows(db, week_id).items()}

    def _rows(self, db, week_id):
        from db import DayTask

        db.expire_all()
        rows = db.query(DayTask).filter(DayTask.source_week_task_id == week_id).order_by(DayTask.day)
        return {(row.day - date.today()).days: row for row in rows}

    @pytest.mark.parametrize("start, end, expected", [
        (-3, -1, {-3: 1, -2: 1, -1: 1}),
        (-1, 2, {-1: 1, 0: 1}),
        (2, 4, {2: 1}),
    ], ids=["past", "current", "future"])
    def test_completion_closes_days(self, client, db, auth_headers, start, end, expected):
        week_id = self._create(client, auth_headers, start, end)
        self._patch(client, auth_headers, week_id, start, end, status=1)
        assert self._statuses(db, week_id) == expected
        assert client.get("/day-tasks/overdue", headers=auth_headers).json() == []

    def test_completion_removes_reminders(self, client, db, auth_headers):
        from db import Reminder

        week_id = self._create(client, auth_headers, 1, 2)
        row = self._rows(db, week_id)[1]
        client.patch(
            f"/day/{row.day}/tasks/{row.id}", headers=auth_headers,
            json={"title": "w", "start_time": "12:00", "duration_min": 30, "remind_lead_min": 10},
        )
        reminders = db.query(Reminder).filter(Reminder.source_task_id == row.id)
        assert reminders.count() == 1
        self._patch(client, auth_headers, week_id, 1, 2, status=1)
        assert reminders.count() == 0

    def test_completed_task_survives_a_day_edit(self, client, db, auth_headers):
        from db import WeekTask

        week_id = self._create(client, auth_headers, -1, 1)
        self._patch(client, auth_headers, week_id, -1, 1, status=1)
        row = self._rows(db, week_id)[-1]
        r = client.patch(
            f"/day/{row.day}/tasks/{row.id}", headers=auth_headers,
            json={"title": "w", "duration_min": 40, "status": row.status},
        )
        assert r.status_code == 200
        db.expire_all()
        assert db.get(WeekTask, week_id).status == 1

    def test_reopening_opens_the_current_day_and_restores_later_ones(self, client, db, auth_headers):
        week_id = self._create(client, auth_headers, -1, 2)
        self._patch(client, auth_headers, week_id, -1, 2, status=1)
        self._patch(client, auth_headers, week_id, -1, 2, status=0)
        assert self._statuses(db, week_id) == {-1: 1, 0: 0, 1: 0, 2: 0}

    def test_reopening_a_past_task_opens_its_last_day(self, client, db, auth_headers):
        week_id = self._create(client, auth_headers, -3, -2)
        self._patch(client, auth_headers, week_id, -3, -2, status=1)
        self._patch(client, auth_headers, week_id, -3, -2, status=0)
        assert self._statuses(db, week_id) == {-3: 1, -2: 0}

    def test_volume_day_after_today_is_closed_not_removed(self, client, db, auth_headers):
        volume = {"task_type": "volume", "volume_value": 10}
        week_id = self._create(client, auth_headers, 0, 2, **volume)
        self._log(client, auth_headers, week_id, 1, 4)
        body = self._patch(client, auth_headers, week_id, 0, 2, status=1, **volume)
        assert body["volume_done"] == 4
        assert self._statuses(db, week_id) == {0: 1, 1: 1}

    def _log(self, client, headers, week_id, offset, done):
        r = client.put(
            f"/week-tasks/{week_id}/volume", headers=headers,
            json={"day": (date.today() + timedelta(days=offset)).isoformat(), "done": done},
        )
        assert r.status_code == 200, r.text
        return r.json()

    @pytest.mark.parametrize("log_offset", [0, -1], ids=["open_day", "closed_day"])
    def test_reopened_volume_task_closes_on_reaching_the_target(
        self, client, db, auth_headers, log_offset
    ):
        volume = {"task_type": "volume", "volume_value": 10}
        week_id = self._create(client, auth_headers, -1, 1, **volume)
        assert self._log(client, auth_headers, week_id, 0, 10)["status"] == 1
        # The target is raised together with reopening, so there is something left to log.
        volume["volume_value"] = 30
        assert self._patch(client, auth_headers, week_id, -1, 1, status=0, **volume)["status"] == 0
        assert self._statuses(db, week_id) == {-1: 1, 0: 0, 1: 0}

        assert self._log(client, auth_headers, week_id, log_offset, 30)["status"] == 1
        assert self._statuses(db, week_id) == {-1: 1, 0: 1}

    @pytest.mark.parametrize("complete_by", ["week", "day", "volume"])
    def test_reopening_restores_days_around_volume_logged_ahead(
        self, client, db, auth_headers, complete_by
    ):
        volume = {"task_type": "volume", "volume_value": 100}
        week_id = self._create(client, auth_headers, -1, 4, **volume)
        self._log(client, auth_headers, week_id, 3, 5)
        if complete_by == "week":
            self._patch(client, auth_headers, week_id, -1, 4, status=1, **volume)
        elif complete_by == "volume":
            assert self._log(client, auth_headers, week_id, 0, 95)["status"] == 1
        else:
            row = self._rows(db, week_id)[0]
            r = client.patch(
                f"/day/{row.day}/tasks/{row.id}", headers=auth_headers, json={"title": "w", "status": 1}
            )
            assert r.status_code == 200
        assert self._statuses(db, week_id) == {-1: 1, 0: 1, 3: 1}

        self._patch(client, auth_headers, week_id, -1, 4, status=0, **volume)
        assert self._statuses(db, week_id) == {-1: 1, 0: 0, 1: 0, 2: 0, 3: 1, 4: 0}

    @pytest.mark.parametrize("logged, expected", [
        ([2], {1: 0, 2: 1, 3: 0}),
        ([1, 2], {1: 0, 2: 1, 3: 0}),
    ], ids=["later_day", "first_day_too"])
    def test_reopening_a_future_volume_task_restores_its_days(
        self, client, db, auth_headers, logged, expected
    ):
        volume = {"task_type": "volume", "volume_value": 100}
        week_id = self._create(client, auth_headers, 1, 3, **volume)
        for offset in logged:
            self._log(client, auth_headers, week_id, offset, 5)
        self._patch(client, auth_headers, week_id, 1, 3, status=1, **volume)
        self._patch(client, auth_headers, week_id, 1, 3, status=0, **volume)
        assert self._statuses(db, week_id) == expected

    def test_stopping_a_recurring_task_does_not_complete_its_days(self, client, db, auth_headers):
        week_id = self._create(client, auth_headers, -2, 0, task_type="recurring")
        self._patch(client, auth_headers, week_id, -2, 0, task_type="recurring", status=1)
        assert self._statuses(db, week_id) == {-2: 0, -1: 0, 0: 0}

    def test_overdue_skips_days_left_open_under_a_completed_task(self, client, db, auth_headers):
        from db import WeekTask

        week_id = self._create(client, auth_headers, -3, -2)
        db.get(WeekTask, week_id).status = 1
        db.commit()
        assert client.get("/day-tasks/overdue", headers=auth_headers).json() == []


class TestDeleteWeekTask:
    def test_delete_removes_pending_day_tasks(self, client, db, user, auth_headers):
        from db import DayTask, WeekTask

        r = _create_week_task(client, auth_headers, name="t")
        wt_id = r.json()["id"]

        client.delete(f"/week-tasks/{wt_id}", headers=auth_headers)

        assert db.query(WeekTask).filter(WeekTask.id == wt_id).first() is None
        assert (
            db.query(DayTask)
            .filter(DayTask.user_id == user.id, DayTask.source_week_task_id == wt_id)
            .count()
            == 0
        )

    def test_delete_keeps_completed_day_tasks(self, client, db, user, auth_headers):
        from db import DayTask

        r = _create_week_task(client, auth_headers, name="t")
        wt_id = r.json()["id"]

        monday_task = (
            db.query(DayTask)
            .filter(
                DayTask.user_id == user.id,
                DayTask.source_week_task_id == wt_id,
                DayTask.day == MONDAY,
            )
            .first()
        )
        monday_task.status = 1
        db.commit()
        monday_id = monday_task.id

        client.delete(f"/week-tasks/{wt_id}", headers=auth_headers)

        assert db.query(DayTask).filter(DayTask.id == monday_id).first() is not None

    def test_delete_404_for_unknown_id(self, client, auth_headers):
        r = client.delete("/week-tasks/99999", headers=auth_headers)
        assert r.status_code == 404


class TestReorderWeekTasks:
    def test_reorder(self, client, db, user, auth_headers):
        a = _create_week_task(client, auth_headers, name="a").json()
        b = _create_week_task(client, auth_headers, name="b").json()
        c = _create_week_task(client, auth_headers, name="c").json()

        r = client.post(
            "/week-tasks/reorder",
            headers=auth_headers,
            json={"ordered_ids": [c["id"], a["id"], b["id"]]},
        )
        assert r.status_code == 200

        from db import WeekTask
        rows = (
            db.query(WeekTask)
            .filter(WeekTask.user_id == user.id)
            .order_by(WeekTask.order_index)
            .all()
        )
        assert [r.name for r in rows] == ["c", "a", "b"]

    def test_reorder_404_for_unknown_id(self, client, auth_headers):
        a = _create_week_task(client, auth_headers, name="a").json()
        r = client.post(
            "/week-tasks/reorder",
            headers=auth_headers,
            json={"ordered_ids": [a["id"], 99999]},
        )
        assert r.status_code == 404


class TestWeekTaskRules:
    @pytest.mark.parametrize("method, suffix, body", [
        ("PATCH", "", {"name": "x", "start_date": "2025-06-02", "end_date": "2025-06-02"}),
        ("PUT", "/week-status", {"week_start": "2025-06-02", "status": 1}),
        ("PUT", "/volume", {"day": "2025-06-02", "done": 1}),
        ("DELETE", "", None),
    ])
    def test_other_users_task_is_not_found(self, client, db, other_user, auth_headers, method, suffix, body):
        from db import WeekTask

        theirs = WeekTask(
            user_id=other_user.id, name="theirs", start_date=MONDAY, end_date=SUNDAY, task_type="recurring"
        )
        db.add(theirs)
        db.commit()
        r = client.request(method, f"/week-tasks/{theirs.id}{suffix}", headers=auth_headers, json=body)
        assert (r.status_code, r.json()["detail"]) == (404, "Week task not found")
        db.expire_all()
        assert db.get(WeekTask, theirs.id).name == "theirs"

    def test_volume_is_only_for_volume_tasks(self, client, auth_headers):
        task = _create_week_task(client, auth_headers).json()
        r = client.put(
            f"/week-tasks/{task['id']}/volume", headers=auth_headers,
            json={"day": MONDAY.isoformat(), "done": 1},
        )
        assert (r.status_code, r.json()["detail"]) == (
            400, "Объём можно отмечать только у объёмной задачи"
        )
