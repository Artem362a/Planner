"""Tests for /inbox/* endpoints."""
from __future__ import annotations

from datetime import date, timedelta
import pytest


class TestInboxCRUD:
    @pytest.mark.parametrize("destination", ["day", "week"])
    def test_delete_assigned_inbox_preserves_scheduled_tasks(self, client, db, auth_headers, destination):
        from db import DayTask

        created = client.post("/inbox", headers=auth_headers, json={"title": "keep in plan"}).json()
        payload = {"day" if destination == "day" else "week_start": "2026-09-07"}
        assigned = client.post(f"/inbox/{created['id']}/assign-{destination}", headers=auth_headers, json=payload)
        assert assigned.status_code == 200
        tasks = db.query(DayTask).filter(DayTask.source_inbox_task_id == created["id"]).all()
        task_ids = [t.id for t in tasks]
        assert len(task_ids) == (1 if destination == "day" else 7)

        assert client.delete(f"/inbox/{created['id']}", headers=auth_headers).status_code == 200
        db.expire_all()
        remaining = db.query(DayTask).filter(DayTask.id.in_(task_ids)).all()
        assert len(remaining) == len(task_ids)
        assert all(t.source_inbox_task_id is None and t.title == "keep in plan" for t in remaining)

    def test_create(self, client, auth_headers):
        r = client.post(
            "/inbox",
            headers=auth_headers,
            json={"title": "thing to do", "priority": "high"},
        )
        assert r.status_code == 200
        body = r.json()
        assert body["title"] == "thing to do"
        assert body["priority"] == "high"
        assert body["id"] > 0

    def test_list_only_my_inbox(self, client, db, user, other_user, auth_headers):
        from db import InboxTask

        db.add(InboxTask(user_id=user.id, title="mine", priority="medium"))
        db.add(InboxTask(user_id=other_user.id, title="theirs", priority="medium"))
        db.commit()

        titles = [t["title"] for t in client.get("/inbox", headers=auth_headers).json()]
        assert titles == ["mine"]

    def test_list_ordered_newest_first(self, client, auth_headers):
        client.post("/inbox", headers=auth_headers, json={"title": "first"})
        client.post("/inbox", headers=auth_headers, json={"title": "second"})

        titles = [t["title"] for t in client.get("/inbox", headers=auth_headers).json()]
        assert titles == ["second", "first"]

    def test_update(self, client, auth_headers):
        created = client.post("/inbox", headers=auth_headers, json={"title": "old"}).json()
        r = client.patch(
            f"/inbox/{created['id']}",
            headers=auth_headers,
            json={"title": "new", "priority": "high"},
        )
        assert r.status_code == 200
        assert r.json()["title"] == "new"
        assert r.json()["priority"] == "high"

    def test_partial_update_keeps_the_other_fields(self, client, auth_headers):
        subtasks = [{"id": 1, "title": "s", "done": False}]
        created = client.post(
            "/inbox",
            headers=auth_headers,
            json={"title": " t ", "description": " d ", "category": "work", "subtasks": subtasks},
        ).json()
        assert (created["title"], created["description"]) == ("t", "d")
        assert created["created_at"].endswith("Z")
        url = f"/inbox/{created['id']}"

        assert client.patch(url, headers=auth_headers, json={}).json() == created
        changed = client.patch(
            url,
            headers=auth_headers,
            json={"description": "  ", "category": "", "subtasks": [{"id": 2, "title": "x", "done": True}]},
        )
        assert changed.json() == {
            **created,
            "description": None,
            "category": None,
            "subtasks": [{"id": 2, "title": "x", "done": True}],
        }

    def test_update_404_for_wrong_user(self, client, db, other_user, auth_headers):
        from db import InboxTask

        row = InboxTask(user_id=other_user.id, title="t", priority="medium")
        db.add(row)
        db.commit()
        db.refresh(row)

        r = client.patch(f"/inbox/{row.id}", headers=auth_headers, json={"title": "x"})
        assert r.status_code == 404

    def test_delete(self, client, auth_headers):
        created = client.post("/inbox", headers=auth_headers, json={"title": "t"}).json()
        r = client.delete(f"/inbox/{created['id']}", headers=auth_headers)
        assert r.status_code == 200
        assert client.get("/inbox", headers=auth_headers).json() == []


class TestAssignToDay:
    def test_assign_creates_day_task_and_marks_inbox_assigned(
        self, client, db, user, auth_headers
    ):
        """Assigning an inbox task to a day creates the DayTask and stamps the
        inbox row with assigned_at so the user can still see it in the inbox
        as a reminder."""
        from db import DayTask, InboxTask

        created = client.post(
            "/inbox",
            headers=auth_headers,
            json={"title": "buy milk", "priority": "high", "category": "home"},
        ).json()

        today = date.today()
        r = client.post(
            f"/inbox/{created['id']}/assign-day",
            headers=auth_headers,
            json={"day": today.isoformat()},
        )
        assert r.status_code == 200
        body = r.json()
        assert body["title"] == "buy milk"
        assert body["priority"] == "high"
        assert body["category"] == "home"
        assert body["day"] == today.isoformat()

        # Inbox row still alive, now stamped.
        rows = db.query(InboxTask).filter(InboxTask.user_id == user.id).all()
        assert len(rows) == 1
        assert rows[0].assigned_at is not None
        # Day task exists.
        assert db.query(DayTask).filter(DayTask.user_id == user.id).count() == 1

    def test_assigned_at_visible_in_listing(self, client, auth_headers):
        from datetime import date as _date

        created = client.post("/inbox", headers=auth_headers, json={"title": "x"}).json()
        assert created["assigned_at"] is None

        client.post(
            f"/inbox/{created['id']}/assign-day",
            headers=auth_headers,
            json={"day": _date.today().isoformat()},
        )

        listing = client.get("/inbox", headers=auth_headers).json()
        assert len(listing) == 1
        assert listing[0]["assigned_at"] is not None

    def test_assign_404_for_unknown_inbox_id(self, client, auth_headers):
        r = client.post(
            "/inbox/9999/assign-day",
            headers=auth_headers,
            json={"day": date.today().isoformat()},
        )
        assert r.status_code == 404

    def test_assign_appends_to_end_of_day(self, client, db, user, auth_headers):
        from db import DayTask

        today = date.today()
        db.add(DayTask(user_id=user.id, day=today, title="existing", priority="medium", status=0, order_index=0))
        db.commit()

        created = client.post("/inbox", headers=auth_headers, json={"title": "from inbox"}).json()
        client.post(
            f"/inbox/{created['id']}/assign-day",
            headers=auth_headers,
            json={"day": today.isoformat()},
        )

        listing = client.get(f"/day/{today.isoformat()}", headers=auth_headers).json()
        titles = [t["title"] for t in listing]
        assert titles == ["existing", "from inbox"]


class TestAssignToWeek:
    def test_assign_creates_week_task_and_day_tasks(self, client, db, user, auth_headers):
        from db import DayTask, InboxTask, WeekTask

        created = client.post(
            "/inbox",
            headers=auth_headers,
            json={"title": "weekly thing", "priority": "high"},
        ).json()

        # Normalises week_start to Monday.
        any_day = date(2025, 6, 4)  # A Wednesday.
        r = client.post(
            f"/inbox/{created['id']}/assign-week",
            headers=auth_headers,
            json={"week_start": any_day.isoformat()},
        )
        assert r.status_code == 200
        body = r.json()
        assert body["name"] == "weekly thing"
        assert body["start_date"] == "2025-06-02"  # Monday of that week.
        assert body["end_date"] == "2025-06-08"
        assert body["important"] is True  # priority=high

        # Inbox row still alive, now stamped.
        rows = db.query(InboxTask).filter(InboxTask.user_id == user.id).all()
        assert len(rows) == 1
        assert rows[0].assigned_at is not None
        # One WeekTask + 7 DayTasks for the test user.
        assert db.query(WeekTask).filter(WeekTask.user_id == user.id).count() == 1
        assert db.query(DayTask).filter(
            DayTask.user_id == user.id,
            DayTask.day >= date(2025, 6, 2),
            DayTask.day <= date(2025, 6, 8),
        ).count() == 7

    def test_completing_week_day_task_marks_inbox_completed(
        self, client, db, user, auth_headers
    ):
        """Inbox task assigned to a week keeps its link: completing one of the
        generated day tasks stamps the inbox row's completed_at."""
        from db import DayTask, InboxTask

        created = client.post(
            "/inbox", headers=auth_headers, json={"title": "weekly thing"}
        ).json()

        today = date.today()
        client.post(
            f"/inbox/{created['id']}/assign-week",
            headers=auth_headers,
            json={"week_start": today.isoformat()},
        )

        day_task = (
            db.query(DayTask)
            .filter(DayTask.user_id == user.id, DayTask.day == today)
            .first()
        )
        assert day_task is not None
        assert day_task.source_inbox_task_id == created["id"]

        r = client.patch(
            f"/day/{today.isoformat()}/tasks/{day_task.id}",
            headers=auth_headers,
            json={"title": day_task.title, "status": 1},
        )
        assert r.status_code == 200

        db.expire_all()
        inbox_row = db.query(InboxTask).filter(InboxTask.id == created["id"]).first()
        assert inbox_row.completed_at is not None


class TestRescheduleKeepsInboxLink:
    def test_reschedule_preserves_source_inbox_and_marks_completed(
        self, client, db, user, auth_headers
    ):
        """Rescheduling an inbox-sourced day task carries source_inbox_task_id
        over, so completing the rescheduled task still stamps the inbox row."""
        from db import DayTask, InboxTask

        created = client.post(
            "/inbox", headers=auth_headers, json={"title": "deferred"}
        ).json()

        yesterday = date.today() - timedelta(days=1)
        client.post(
            f"/inbox/{created['id']}/assign-day",
            headers=auth_headers,
            json={"day": yesterday.isoformat()},
        )
        old_task = (
            db.query(DayTask)
            .filter(DayTask.user_id == user.id, DayTask.day == yesterday)
            .first()
        )

        tomorrow = date.today() + timedelta(days=1)
        r = client.post(
            f"/day-tasks/{old_task.id}/reschedule",
            headers=auth_headers,
            json={"new_date": tomorrow.isoformat()},
        )
        assert r.status_code == 200

        new_task = (
            db.query(DayTask)
            .filter(DayTask.user_id == user.id, DayTask.day == tomorrow)
            .first()
        )
        assert new_task is not None
        assert new_task.source_inbox_task_id == created["id"]

        client.patch(
            f"/day/{tomorrow.isoformat()}/tasks/{new_task.id}",
            headers=auth_headers,
            json={"title": new_task.title, "status": 1},
        )
        db.expire_all()
        inbox_row = db.query(InboxTask).filter(InboxTask.id == created["id"]).first()
        assert inbox_row.completed_at is not None


class TestReopenInboxTask:
    """Возврат задачи в работу возвращает в работу и исходную запись Inbox."""

    def _assign(self, client, headers, how, body):
        item = client.post("/inbox", headers=headers, json={"title": "Разобрать"}).json()
        r = client.post(f"/inbox/{item['id']}/assign-{how}", headers=headers, json=body)
        assert r.status_code == 200
        return item["id"]

    def _set_status(self, client, headers, task, status):
        r = client.patch(
            f"/day/{task.day}/tasks/{task.id}",
            headers=headers,
            json={"title": task.title, "status": status},
        )
        assert r.status_code == 200

    def _rows(self, db, inbox_id):
        from db import DayTask

        db.expire_all()
        return (
            db.query(DayTask)
            .filter(DayTask.source_inbox_task_id == inbox_id)
            .order_by(DayTask.day)
            .all()
        )

    def _is_completed(self, db, inbox_id):
        from db import InboxTask

        db.expire_all()
        return db.get(InboxTask, inbox_id).completed_at is not None

    def test_day_assignment(self, client, db, auth_headers):
        inbox_id = self._assign(client, auth_headers, "day", {"day": "2027-01-04"})
        (task,) = self._rows(db, inbox_id)
        self._set_status(client, auth_headers, task, 1)
        assert self._is_completed(db, inbox_id)
        self._set_status(client, auth_headers, task, 0)
        assert not self._is_completed(db, inbox_id)

    def test_stays_completed_while_another_task_from_it_is_done(self, client, db, auth_headers):
        inbox_id = self._assign(client, auth_headers, "day", {"day": "2027-01-04"})
        client.post(f"/inbox/{inbox_id}/assign-day", headers=auth_headers, json={"day": "2027-01-05"})
        first, second = self._rows(db, inbox_id)
        self._set_status(client, auth_headers, first, 1)
        self._set_status(client, auth_headers, second, 1)
        self._set_status(client, auth_headers, first, 0)
        assert self._is_completed(db, inbox_id)
        self._set_status(client, auth_headers, second, 0)
        assert not self._is_completed(db, inbox_id)

    def test_week_assignment(self, client, db, auth_headers):
        """Понедельник и вторник каскад закрыл, но сама задача снова открыта."""
        inbox_id = self._assign(client, auth_headers, "week", {"week_start": "2027-01-04"})
        wednesday = self._rows(db, inbox_id)[2]
        self._set_status(client, auth_headers, wednesday, 1)
        assert self._is_completed(db, inbox_id)
        self._set_status(client, auth_headers, wednesday, 0)
        assert not self._is_completed(db, inbox_id)
        # Возвращённые дни четверг–воскресенье тоже помнят, откуда они.
        assert len(self._rows(db, inbox_id)) == 7

    def test_reopening_in_the_week_plan(self, client, db, auth_headers):
        inbox_id = self._assign(client, auth_headers, "week", {"week_start": "2027-01-04"})
        monday = self._rows(db, inbox_id)[0]
        self._set_status(client, auth_headers, monday, 1)
        assert self._is_completed(db, inbox_id)
        r = client.patch(
            f"/week-tasks/{monday.source_week_task_id}",
            headers=auth_headers,
            json={"name": "Разобрать", "start_date": "2027-01-04", "end_date": "2027-01-10", "status": 0},
        )
        assert r.status_code == 200
        assert not self._is_completed(db, inbox_id)
        assert len(self._rows(db, inbox_id)) == 7

    def _patch_week(self, client, headers, week_id, week_start, **fields):
        r = client.patch(
            f"/week-tasks/{week_id}",
            headers=headers,
            json={
                "name": "Разобрать",
                "start_date": week_start.isoformat(),
                "end_date": (week_start + timedelta(days=6)).isoformat(),
                **fields,
            },
        )
        assert r.status_code == 200, r.text

    @pytest.mark.parametrize("weeks_ago", [0, 1])
    def test_completing_in_the_week_plan(self, client, db, auth_headers, weeks_ago):
        monday = date.today() - timedelta(days=date.today().weekday(), weeks=weeks_ago)
        inbox_id = self._assign(client, auth_headers, "week", {"week_start": monday.isoformat()})
        week_id = self._rows(db, inbox_id)[0].source_week_task_id
        self._patch_week(client, auth_headers, week_id, monday, status=1)
        assert self._is_completed(db, inbox_id)
        self._patch_week(client, auth_headers, week_id, monday, status=0)
        assert not self._is_completed(db, inbox_id)

    def test_reaching_the_volume_target_on_a_closed_day(self, client, db, auth_headers):
        monday = date.today() - timedelta(days=date.today().weekday(), weeks=1)
        inbox_id = self._assign(client, auth_headers, "week", {"week_start": monday.isoformat()})
        first, second = self._rows(db, inbox_id)[:2]
        week_id = first.source_week_task_id
        self._set_status(client, auth_headers, second, 1)
        self._set_status(client, auth_headers, second, 0)
        self._patch_week(client, auth_headers, week_id, monday, task_type="volume", volume_value=10)
        r = client.put(
            f"/week-tasks/{week_id}/volume", headers=auth_headers,
            json={"day": monday.isoformat(), "done": 10},
        )
        assert r.json()["status"] == 1
        assert self._is_completed(db, inbox_id)

    def test_reopening_in_the_week_plan_on_a_later_day(self, client, db, auth_headers):
        """Последний наступивший день создан заново, выполненным был понедельник."""
        monday = date.today() - timedelta(days=date.today().weekday(), weeks=1)
        inbox_id = self._assign(client, auth_headers, "week", {"week_start": monday.isoformat()})
        first = self._rows(db, inbox_id)[0]
        self._set_status(client, auth_headers, first, 1)
        assert self._is_completed(db, inbox_id)
        self._patch_week(client, auth_headers, first.source_week_task_id, monday, status=0)
        assert [row.status for row in self._rows(db, inbox_id)] == [1, 0, 0, 0, 0, 0, 0]
        assert not self._is_completed(db, inbox_id)
