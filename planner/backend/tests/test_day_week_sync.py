"""Cascade tests for the day↔week sync logic in PATCH /day/{day}/tasks/{id}.

When a DayTask has source_week_task_id, mutating it can ripple into other
DayTasks and the parent WeekTask. This file locks that contract.
"""
from __future__ import annotations

from datetime import date, timedelta

import pytest


MONDAY = date(2025, 6, 2)
TUESDAY = date(2025, 6, 3)
WEDNESDAY = date(2025, 6, 4)
THURSDAY = date(2025, 6, 5)
SUNDAY = date(2025, 6, 8)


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
    return client.post("/week-tasks", headers=headers, json=payload).json()


def _day_task_id(db, user_id, week_task_id, day):
    from db import DayTask
    row = (
        db.query(DayTask)
        .filter(
            DayTask.user_id == user_id,
            DayTask.source_week_task_id == week_task_id,
            DayTask.day == day,
        )
        .first()
    )
    return row.id if row else None


class TestMarkDoneCascade:
    def test_mark_wed_done_marks_past_days_done(self, client, db, user, auth_headers):
        """Marking Wednesday done should bulk-complete Monday and Tuesday."""
        from db import DayTask

        wt = _create_week_task(client, auth_headers, name="cascade")
        wed_id = _day_task_id(db, user.id, wt["id"], WEDNESDAY)

        client.patch(
            f"/day/{WEDNESDAY.isoformat()}/tasks/{wed_id}",
            headers=auth_headers,
            json={"title": "cascade", "status": 1, "source_week_task_id": wt["id"]},
        )

        mon = db.query(DayTask).filter(
            DayTask.user_id == user.id,
            DayTask.source_week_task_id == wt["id"],
            DayTask.day == MONDAY,
        ).first()
        tue = db.query(DayTask).filter(
            DayTask.user_id == user.id,
            DayTask.source_week_task_id == wt["id"],
            DayTask.day == TUESDAY,
        ).first()
        assert mon.status == 1
        assert tue.status == 1

    def test_mark_wed_done_deletes_future_days(self, client, db, user, auth_headers):
        from db import DayTask

        wt = _create_week_task(client, auth_headers, name="cascade")
        wed_id = _day_task_id(db, user.id, wt["id"], WEDNESDAY)

        client.patch(
            f"/day/{WEDNESDAY.isoformat()}/tasks/{wed_id}",
            headers=auth_headers,
            json={"title": "cascade", "status": 1, "source_week_task_id": wt["id"]},
        )

        # Days after Wed should be gone (they were status=0).
        future = (
            db.query(DayTask)
            .filter(
                DayTask.user_id == user.id,
                DayTask.source_week_task_id == wt["id"],
                DayTask.day > WEDNESDAY,
            )
            .count()
        )
        assert future == 0

    def test_mark_done_syncs_week_task_status(self, client, db, user, auth_headers):
        from db import WeekTask

        wt = _create_week_task(client, auth_headers, name="cascade")
        wed_id = _day_task_id(db, user.id, wt["id"], WEDNESDAY)

        client.patch(
            f"/day/{WEDNESDAY.isoformat()}/tasks/{wed_id}",
            headers=auth_headers,
            json={"title": "cascade", "status": 1, "source_week_task_id": wt["id"]},
        )

        week_row = db.query(WeekTask).filter(WeekTask.id == wt["id"]).first()
        assert week_row.status == 1


    @pytest.mark.parametrize("sibling, completed", [(0, 2), (3, 1)], ids=["earlier", "later_with_volume"])
    def test_closed_siblings_lose_their_reminders(
        self, client, db, user, auth_headers, sibling, completed
    ):
        from db import DayTask, Reminder

        start = date.today() + timedelta(days=1)
        wt = _create_week_task(
            client, auth_headers, task_type="volume", volume_value=100,
            start_date=start.isoformat(), end_date=(start + timedelta(days=5)).isoformat(),
        )

        def url(offset):
            day = start + timedelta(days=offset)
            return f"/day/{day}/tasks/{_day_task_id(db, user.id, wt['id'], day)}"

        sibling_id = _day_task_id(db, user.id, wt["id"], start + timedelta(days=sibling))
        client.patch(url(sibling), headers=auth_headers, json={
            "title": "t", "start_time": "12:00", "duration_min": 30, "remind_lead_min": 10,
        })
        client.put(f"{url(sibling)}/volume", headers=auth_headers, json={"done": 5})
        reminders = db.query(Reminder).filter(Reminder.source_task_id == sibling_id)
        assert reminders.count() == 1

        client.patch(url(completed), headers=auth_headers, json={"title": "t", "status": 1})
        db.expire_all()
        assert db.get(DayTask, sibling_id).status == 1
        assert reminders.count() == 0


class TestAllSubtasksDoneAutoCompletes:
    def test_all_subtasks_done_marks_task_done(self, client, db, user, auth_headers):
        """When the route receives a payload where every subtask is done, it
        auto-flips status to 1 even if status wasn't explicitly set."""
        from db import DayTask

        wt = _create_week_task(
            client,
            auth_headers,
            name="multi",
            subtasks=[{"title": "s1"}, {"title": "s2"}],
        )
        wed_id = _day_task_id(db, user.id, wt["id"], WEDNESDAY)

        client.patch(
            f"/day/{WEDNESDAY.isoformat()}/tasks/{wed_id}",
            headers=auth_headers,
            json={
                "title": "multi",
                "status": 0,  # explicitly 0; route will flip to 1.
                "source_week_task_id": wt["id"],
                "subtasks": [{"title": "s1", "done": True}, {"title": "s2", "done": True}],
            },
        )

        row = db.query(DayTask).filter(DayTask.id == wed_id).first()
        assert row.status == 1

    def test_partial_subtasks_done_keeps_status(self, client, db, user, auth_headers):
        from db import DayTask

        wt = _create_week_task(
            client,
            auth_headers,
            name="multi",
            subtasks=[{"title": "s1"}, {"title": "s2"}],
        )
        wed_id = _day_task_id(db, user.id, wt["id"], WEDNESDAY)

        client.patch(
            f"/day/{WEDNESDAY.isoformat()}/tasks/{wed_id}",
            headers=auth_headers,
            json={
                "title": "multi",
                "status": 0,
                "source_week_task_id": wt["id"],
                "subtasks": [{"title": "s1", "done": True}, {"title": "s2", "done": False}],
            },
        )

        row = db.query(DayTask).filter(DayTask.id == wed_id).first()
        assert row.status == 0


class TestReopenWithAllSubtasksDone:
    @pytest.mark.parametrize("task_type", ["normal", "recurring"])
    def test_untick_reopens_the_task(self, client, auth_headers, task_type):
        _create_week_task(
            client, auth_headers, task_type=task_type, end_date=MONDAY.isoformat(),
            subtasks=[{"id": 1, "title": "a"}, {"id": 2, "title": "b"}],
        )
        task = client.get(f"/day/{MONDAY}", headers=auth_headers).json()[0]
        url = f"/day/{MONDAY}/tasks/{task['id']}"

        ticked = [{**s, "done": True} for s in task["subtasks"]]
        done = client.patch(url, headers=auth_headers, json={**task, "subtasks": ticked}).json()
        assert done["status"] == 1

        reopened = client.patch(url, headers=auth_headers, json={**done, "status": 0}).json()
        assert reopened["status"] == 0
        assert all(s["done"] for s in reopened["subtasks"])


class TestSubtasksSyncToWeek:
    def test_subtasks_propagate_to_week_task(self, client, db, user, auth_headers):
        from db import WeekTask

        wt = _create_week_task(
            client,
            auth_headers,
            name="t",
            subtasks=[{"title": "s1"}, {"title": "s2"}],
        )
        wed_id = _day_task_id(db, user.id, wt["id"], WEDNESDAY)

        client.patch(
            f"/day/{WEDNESDAY.isoformat()}/tasks/{wed_id}",
            headers=auth_headers,
            json={
                "title": "t",
                "status": 0,
                "source_week_task_id": wt["id"],
                "subtasks": [{"title": "s1", "done": True}, {"title": "s2", "done": False}],
            },
        )

        week_row = db.query(WeekTask).filter(WeekTask.id == wt["id"]).first()
        subtasks = list(week_row.subtasks or [])
        assert len(subtasks) == 2
        done_flags = {s["title"]: s["done"] for s in subtasks}
        assert done_flags == {"s1": True, "s2": False}

    def test_subtasks_propagate_to_sibling_day_tasks(self, client, db, user, auth_headers):
        """Checking a subtask in one day-instance of a multi-day week task
        should reflect on the other (pending) day-instances too — they all
        track the same underlying work."""
        from db import DayTask

        wt = _create_week_task(
            client,
            auth_headers,
            name="multi-day",
            subtasks=[{"title": "s1"}, {"title": "s2"}],
        )

        mon_id = _day_task_id(db, user.id, wt["id"], MONDAY)
        tue_id = _day_task_id(db, user.id, wt["id"], TUESDAY)
        thu_id = _day_task_id(db, user.id, wt["id"], THURSDAY)

        # Mark s1 done on Wednesday.
        wed_id = _day_task_id(db, user.id, wt["id"], WEDNESDAY)
        client.patch(
            f"/day/{WEDNESDAY.isoformat()}/tasks/{wed_id}",
            headers=auth_headers,
            json={
                "title": "multi-day",
                "status": 0,
                "source_week_task_id": wt["id"],
                "subtasks": [{"title": "s1", "done": True}, {"title": "s2", "done": False}],
            },
        )

        def done_map(task_id):
            row = db.query(DayTask).filter(DayTask.id == task_id).first()
            db.refresh(row)
            return {s["title"]: s["done"] for s in (row.subtasks or [])}

        # All sibling pending day-tasks see s1 done.
        assert done_map(mon_id) == {"s1": True, "s2": False}
        assert done_map(tue_id) == {"s1": True, "s2": False}
        assert done_map(thu_id) == {"s1": True, "s2": False}

    def test_subtask_propagation_skips_completed_siblings(
        self, client, db, user, auth_headers
    ):
        """Completed day-tasks are historical — their subtask snapshot must
        survive even if a later day's subtasks get updated."""
        from db import DayTask

        wt = _create_week_task(
            client,
            auth_headers,
            name="hist",
            subtasks=[{"title": "s1"}, {"title": "s2"}],
        )

        # Manually complete Monday's day-task with its own subtask snapshot.
        mon_row = (
            db.query(DayTask)
            .filter(
                DayTask.user_id == user.id,
                DayTask.source_week_task_id == wt["id"],
                DayTask.day == MONDAY,
            )
            .first()
        )
        mon_row.status = 1
        mon_row.subtasks = [{"title": "s1", "done": True}, {"title": "s2", "done": True}]
        db.commit()

        # On Wednesday, change s2 back to not-done.
        wed_id = _day_task_id(db, user.id, wt["id"], WEDNESDAY)
        client.patch(
            f"/day/{WEDNESDAY.isoformat()}/tasks/{wed_id}",
            headers=auth_headers,
            json={
                "title": "hist",
                "status": 0,
                "source_week_task_id": wt["id"],
                "subtasks": [{"title": "s1", "done": False}, {"title": "s2", "done": False}],
            },
        )

        db.refresh(mon_row)
        # Completed Monday keeps its historical "both done" snapshot.
        done_map = {s["title"]: s["done"] for s in mon_row.subtasks}
        assert done_map == {"s1": True, "s2": True}


class TestEditCompletedPastDay:
    def _reopened_with_progress(self, client, db, user, headers):
        """Monday is closed with an old snapshot; Tuesday is open with "a" ticked."""
        week_id = _create_week_task(client, headers, subtasks=self._subtasks(False))["id"]
        for status, done in [(1, False), (0, False), (0, True)]:
            self._patch(client, db, user, headers, week_id, TUESDAY, status=status, subtasks=self._subtasks(done))
        return week_id

    def _subtasks(self, a_done):
        return [{"id": 1, "title": "a", "done": a_done}, {"id": 2, "title": "b", "done": False}]

    def _patch(self, client, db, user, headers, week_id, day, **body):
        task_id = _day_task_id(db, user.id, week_id, day)
        r = client.patch(f"/day/{day}/tasks/{task_id}", headers=headers, json={"title": "wt", **body})
        assert r.status_code == 200, r.text

    def test_duration_edit_keeps_current_progress(self, client, db, user, auth_headers):
        """The web editor sends the unchanged status and subtasks along."""
        from db import DayTask, WeekTask

        week_id = self._reopened_with_progress(client, db, user, auth_headers)
        self._patch(
            client, db, user, auth_headers, week_id, MONDAY,
            status=1, subtasks=self._subtasks(False), duration_min=45,
        )

        db.expire_all()
        week_row = db.get(WeekTask, week_id)
        tuesday = db.get(DayTask, _day_task_id(db, user.id, week_id, TUESDAY))
        monday = db.get(DayTask, _day_task_id(db, user.id, week_id, MONDAY))
        assert monday.duration_min == 45
        assert (week_row.status, tuesday.status) == (0, 0)
        assert [s["done"] for s in week_row.subtasks] == [True, False]
        assert [s["done"] for s in tuesday.subtasks] == [True, False]


class TestUncompleteRestoresFutureDays:
    def test_uncomplete_recreates_remaining_days(self, client, db, user, auth_headers):
        """After completing a week task on Wednesday (future days deleted),
        un-completing it should restore the future days within the range."""
        from db import DayTask

        wt = _create_week_task(client, auth_headers, name="t")
        wed_id = _day_task_id(db, user.id, wt["id"], WEDNESDAY)

        # Complete on Wednesday — future days deleted.
        client.patch(
            f"/day/{WEDNESDAY.isoformat()}/tasks/{wed_id}",
            headers=auth_headers,
            json={"title": "t", "status": 1, "source_week_task_id": wt["id"]},
        )

        future = (
            db.query(DayTask)
            .filter(
                DayTask.user_id == user.id,
                DayTask.source_week_task_id == wt["id"],
                DayTask.day > WEDNESDAY,
            )
            .count()
        )
        assert future == 0

        # Now un-complete by setting status back to 0.
        client.patch(
            f"/day/{WEDNESDAY.isoformat()}/tasks/{wed_id}",
            headers=auth_headers,
            json={"title": "t", "status": 0, "source_week_task_id": wt["id"]},
        )

        # Thu..Sun should be back.
        future_days = sorted(
            t.day
            for t in db.query(DayTask)
            .filter(
                DayTask.user_id == user.id,
                DayTask.source_week_task_id == wt["id"],
                DayTask.day > WEDNESDAY,
            )
            .all()
        )
        assert future_days == [THURSDAY, date(2025, 6, 6), date(2025, 6, 7), SUNDAY]

    def test_uncomplete_respects_repeat_days(self, client, db, user, auth_headers):
        """If the WeekTask uses repeat_days, restored days should follow them."""
        from db import DayTask

        # Mon/Wed/Fri only.
        wt = _create_week_task(client, auth_headers, name="t", repeat_days=[0, 2, 4])
        wed_id = _day_task_id(db, user.id, wt["id"], WEDNESDAY)

        # Complete on Wed.
        client.patch(
            f"/day/{WEDNESDAY.isoformat()}/tasks/{wed_id}",
            headers=auth_headers,
            json={"title": "t", "status": 1, "source_week_task_id": wt["id"]},
        )
        # Un-complete.
        client.patch(
            f"/day/{WEDNESDAY.isoformat()}/tasks/{wed_id}",
            headers=auth_headers,
            json={"title": "t", "status": 0, "source_week_task_id": wt["id"]},
        )

        restored = sorted(
            t.day
            for t in db.query(DayTask)
            .filter(
                DayTask.user_id == user.id,
                DayTask.source_week_task_id == wt["id"],
                DayTask.day > WEDNESDAY,
            )
            .all()
        )
        # Only Friday remains after Wednesday in the Mon/Wed/Fri pattern.
        assert restored == [date(2025, 6, 6)]

    def test_uncomplete_before_the_start_adds_only_scheduled_days(
        self, client, db, user, auth_headers
    ):
        """A day moved ahead of the week task's start leaves a gap that is not part of it."""
        from db import DayTask

        today = date.today()
        start, end = today + timedelta(days=3), today + timedelta(days=4)
        wt = _create_week_task(
            client, auth_headers, start_date=start.isoformat(), end_date=end.isoformat()
        )
        moved = client.post(
            f"/day-tasks/{_day_task_id(db, user.id, wt['id'], start)}/reschedule",
            headers=auth_headers,
            json={"new_date": today.isoformat()},
        ).json()
        for status in (1, 0):
            r = client.patch(
                f"/day/{today}/tasks/{moved['id']}",
                headers=auth_headers,
                json={"title": "wt", "status": status},
            )
            assert r.status_code == 200

        days = db.query(DayTask.day).filter(DayTask.source_week_task_id == wt["id"])
        assert sorted(day for (day,) in days) == [today, start, end]


class TestLinkToWeekTask:
    def _day_task(self, client, headers):
        return client.post(
            f"/day/{MONDAY}/tasks", headers=headers, json={"title": "own"}
        ).json()["id"]

    def _link(self, client, headers, task_id, week_task_id):
        return client.patch(
            f"/day/{MONDAY}/tasks/{task_id}",
            headers=headers,
            json={"title": "own", "source_week_task_id": week_task_id},
        )

    def test_foreign_week_task_is_rejected_and_stays_deletable(
        self, client, db, auth_headers, other_auth_headers
    ):
        from db import DayTask

        foreign_id = _create_week_task(client, other_auth_headers)["id"]
        task_id = self._day_task(client, auth_headers)

        assert self._link(client, auth_headers, task_id, foreign_id).status_code == 404
        db.expire_all()
        assert db.get(DayTask, task_id).source_week_task_id is None

        r = client.delete(f"/week-tasks/{foreign_id}", headers=other_auth_headers)
        assert r.status_code == 200

    def test_unknown_week_task_is_404(self, client, auth_headers):
        task_id = self._day_task(client, auth_headers)
        assert self._link(client, auth_headers, task_id, 2_000_000_000).status_code == 404

    def test_own_week_task_can_be_linked(self, client, auth_headers):
        week_id = _create_week_task(client, auth_headers)["id"]
        task_id = self._day_task(client, auth_headers)
        # The second call sends back the stored value, as MCP edits do.
        for _ in range(2):
            r = self._link(client, auth_headers, task_id, week_id)
            assert r.status_code == 200
            assert r.json()["source_week_task_id"] == week_id
