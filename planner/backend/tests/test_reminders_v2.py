"""Тесты фич напоминаний v2: повторяемость, ответы (ack), напоминания-от-задач,
настройки напоминаний пользователя."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta

import pytest

from db import DayTask, Reminder
from reminder_rules import add_interval, latest_occurrence, next_occurrence


class TestReminderRules:
    def test_add_interval_units(self):
        base = datetime(2026, 7, 14, 9, 0)
        assert add_interval(base, 3, "day") == datetime(2026, 7, 17, 9, 0)
        assert add_interval(base, 2, "week") == datetime(2026, 7, 28, 9, 0)
        assert add_interval(base, 1, "month") == datetime(2026, 8, 14, 9, 0)

    def test_add_interval_month_clamps_to_month_end(self):
        assert add_interval(datetime(2026, 1, 31, 9, 0), 1, "month") == datetime(2026, 2, 28, 9, 0)
        assert add_interval(datetime(2024, 1, 31, 9, 0), 1, "month") == datetime(2024, 2, 29, 9, 0)

    def test_next_occurrence_skips_missed_cycles(self):
        base = datetime(2026, 7, 1, 9, 0)
        now = datetime(2026, 7, 14, 12, 0)
        assert next_occurrence(base, 1, "day", now) == datetime(2026, 7, 15, 9, 0)
        assert next_occurrence(base, 1, "week", now) == datetime(2026, 7, 15, 9, 0)

    def test_month_end_survives_a_missed_short_month(self):
        """Шаги считаются от исходной даты, а не от зажатого 28 февраля."""
        base = datetime(2026, 1, 31, 9, 0)
        assert next_occurrence(base, 1, "month", datetime(2026, 3, 1, 9, 0)) == datetime(2026, 3, 31, 9, 0)
        assert latest_occurrence(base, 1, "month", datetime(2026, 4, 1, 9, 0)) == datetime(2026, 3, 31, 9, 0)

    def test_next_occurrence_is_strictly_in_the_future(self):
        base = datetime(2026, 7, 1, 9, 0)
        assert next_occurrence(base, 1, "day", base) == datetime(2026, 7, 2, 9, 0)
        assert next_occurrence(base, 1, "day", datetime(2026, 7, 2, 9, 0)) == datetime(2026, 7, 3, 9, 0)


class TestRecurringReminders:
    def test_create_with_recurrence(self, client, auth_headers):
        future = (datetime.now() + timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M")
        r = client.post(
            "/reminders",
            headers=auth_headers,
            json={"text": "зарядка", "remind_at": future, "recur_every": 2, "recur_unit": "day"},
        )
        assert r.status_code == 200
        body = r.json()
        assert body["recur_every"] == 2
        assert body["recur_unit"] == "day"

    def test_create_rejects_half_recurrence(self, client, auth_headers):
        future = (datetime.now() + timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M")
        r = client.post(
            "/reminders",
            headers=auth_headers,
            json={"text": "x", "remind_at": future, "recur_every": 2},
        )
        assert r.status_code == 400

    def test_create_rejects_bad_every(self, client, auth_headers):
        future = (datetime.now() + timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M")
        for every in (0, -1, 366):
            r = client.post(
                "/reminders",
                headers=auth_headers,
                json={"text": "x", "remind_at": future, "recur_every": every, "recur_unit": "day"},
            )
            assert r.status_code == 400

    def test_ack_reschedules_recurring(self, client, db, user, auth_headers):
        """Ответ на повторяющееся напоминание планирует следующее срабатывание."""
        fired_at = (datetime.now() - timedelta(minutes=10)).replace(second=0, microsecond=0)
        row = Reminder(
            user_id=user.id,
            text="каждый день",
            remind_at=fired_at,
            sent=True,
            sent_at=fired_at,
            recur_every=1,
            recur_unit="day",
        )
        db.add(row)
        db.commit()
        db.refresh(row)

        r = client.post(
            f"/reminders/{row.id}/ack",
            headers=auth_headers,
            json={"status": "done"},
        )
        assert r.status_code == 200
        body = r.json()
        assert body["sent"] is False
        assert body["ack"] is None
        expected = (fired_at + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M")
        assert body["remind_at"] == expected

        # Снова в списке ожидающих.
        listed = client.get("/reminders", headers=auth_headers).json()
        assert any(x["id"] == row.id for x in listed)


class TestReminderAck:
    def _fired(self, db, user, **extra):
        fired_at = datetime.now() - timedelta(minutes=5)
        row = Reminder(
            user_id=user.id,
            text="сработало",
            remind_at=fired_at,
            sent=True,
            sent_at=fired_at,
            **extra,
        )
        db.add(row)
        db.commit()
        db.refresh(row)
        return row

    def test_ack_done(self, client, db, user, auth_headers):
        row = self._fired(db, user)
        r = client.post(
            f"/reminders/{row.id}/ack", headers=auth_headers, json={"status": "done"}
        )
        assert r.status_code == 200
        assert r.json()["ack"] == "done"

    def test_ack_read(self, client, db, user, auth_headers):
        row = self._fired(db, user)
        r = client.post(
            f"/reminders/{row.id}/ack", headers=auth_headers, json={"status": "read"}
        )
        assert r.status_code == 200
        assert r.json()["ack"] == "read"

    def test_ack_pending_400(self, client, db, user, auth_headers):
        row = Reminder(
            user_id=user.id, text="ещё не сработало", remind_at=datetime.now() + timedelta(hours=1)
        )
        db.add(row)
        db.commit()
        db.refresh(row)

        r = client.post(
            f"/reminders/{row.id}/ack", headers=auth_headers, json={"status": "done"}
        )
        assert r.status_code == 400

    def test_ack_foreign_404(self, client, db, other_user, auth_headers):
        row = self._fired(db, other_user)
        r = client.post(
            f"/reminders/{row.id}/ack", headers=auth_headers, json={"status": "done"}
        )
        assert r.status_code == 404

    def test_ack_done_completes_source_task(self, client, db, user, auth_headers):
        """«Сделано» у напоминания-от-задачи отмечает задачу выполненной."""
        task = DayTask(user_id=user.id, day=date.today(), title="Позвонить", status=0)
        db.add(task)
        db.commit()
        db.refresh(task)

        row = self._fired(db, user, kind="task", source_task_id=task.id)
        r = client.post(
            f"/reminders/{row.id}/ack", headers=auth_headers, json={"status": "done"}
        )
        assert r.status_code == 200

        db.refresh(task)
        assert task.status == 1


class TestTaskReminderSync:
    def _tomorrow(self) -> str:
        return (date.today() + timedelta(days=1)).isoformat()

    def _task_reminder(self, db, task_id):
        return db.query(Reminder).filter(Reminder.source_task_id == task_id).first()

    def test_create_task_with_reminder(self, client, db, auth_headers):
        day = self._tomorrow()
        r = client.post(
            f"/day/{day}/tasks",
            headers=auth_headers,
            json={"title": "Созвон", "start_time": "12:00", "remind_lead_min": 15},
        )
        assert r.status_code == 200
        body = r.json()
        assert body["remind_lead_min"] == 15

        rem = self._task_reminder(db, body["id"])
        assert rem is not None
        assert rem.kind == "task"
        assert rem.remind_at == datetime.fromisoformat(f"{day}T11:45")
        assert "Созвон" in rem.text

    def test_update_task_time_moves_reminder(self, client, db, auth_headers):
        day = self._tomorrow()
        created = client.post(
            f"/day/{day}/tasks",
            headers=auth_headers,
            json={"title": "Созвон", "start_time": "12:00", "remind_lead_min": 15},
        ).json()

        r = client.patch(
            f"/day/{day}/tasks/{created['id']}",
            headers=auth_headers,
            json={"title": "Созвон", "start_time": "18:00"},
        )
        assert r.status_code == 200

        rem = self._task_reminder(db, created["id"])
        assert rem is not None
        assert rem.remind_at == datetime.fromisoformat(f"{day}T17:45")

    def test_following_day_task_reminder_uses_real_date(self, client, db, auth_headers):
        day = self._tomorrow()
        r = client.post(
            f"/day/{day}/tasks",
            headers=auth_headers,
            json={
                "title": "Night call",
                "start_time": "00:30",
                "start_day_offset": 1,
                "remind_lead_min": 15,
            },
        )
        assert r.status_code == 200

        rem = self._task_reminder(db, r.json()["id"])
        expected_day = date.fromisoformat(day) + timedelta(days=1)
        assert rem is not None
        assert rem.remind_at == datetime.combine(
            expected_day, datetime.min.time()
        ) + timedelta(minutes=15)

    def test_negative_lead_removes_reminder(self, client, db, auth_headers):
        day = self._tomorrow()
        created = client.post(
            f"/day/{day}/tasks",
            headers=auth_headers,
            json={"title": "Созвон", "start_time": "12:00", "remind_lead_min": 15},
        ).json()
        assert self._task_reminder(db, created["id"]) is not None

        r = client.patch(
            f"/day/{day}/tasks/{created['id']}",
            headers=auth_headers,
            json={"title": "Созвон", "remind_lead_min": -1},
        )
        assert r.status_code == 200
        assert r.json()["remind_lead_min"] is None
        assert self._task_reminder(db, created["id"]) is None

    def test_done_task_removes_reminder(self, client, db, auth_headers):
        day = self._tomorrow()
        created = client.post(
            f"/day/{day}/tasks",
            headers=auth_headers,
            json={"title": "Созвон", "start_time": "12:00", "remind_lead_min": 15},
        ).json()

        r = client.patch(
            f"/day/{day}/tasks/{created['id']}",
            headers=auth_headers,
            json={"title": "Созвон", "status": 1},
        )
        assert r.status_code == 200
        assert self._task_reminder(db, created["id"]) is None

    def test_delete_task_cascades_reminder(self, client, db, auth_headers):
        day = self._tomorrow()
        created = client.post(
            f"/day/{day}/tasks",
            headers=auth_headers,
            json={"title": "Созвон", "start_time": "12:00", "remind_lead_min": 15},
        ).json()

        r = client.delete(f"/day/{day}/tasks/{created['id']}", headers=auth_headers)
        assert r.status_code == 200
        db.expire_all()
        assert self._task_reminder(db, created["id"]) is None

    def test_past_remind_time_not_created(self, client, db, auth_headers):
        """Время напоминания уже прошло — напоминание не создаётся."""
        today = date.today().isoformat()
        r = client.post(
            f"/day/{today}/tasks",
            headers=auth_headers,
            json={"title": "Прошлое", "start_time": "00:00", "remind_lead_min": 5},
        )
        assert r.status_code == 200
        assert self._task_reminder(db, r.json()["id"]) is None


class TestReminderLeadLimit:
    @pytest.mark.parametrize("lead", [525_601, 2 * 10**9, 10**12])
    def test_rejects_unreasonable_lead(self, client, auth_headers, lead):
        day = (date.today() + timedelta(days=1)).isoformat()
        body = {"title": "Созвон", "start_time": "12:00"}
        created = client.post(f"/day/{day}/tasks", headers=auth_headers, json=body).json()
        body["remind_lead_min"] = lead
        assert client.post(f"/day/{day}/tasks", headers=auth_headers, json=body).status_code == 422
        r = client.patch(f"/day/{day}/tasks/{created['id']}", headers=auth_headers, json=body)
        assert r.status_code == 422

    @pytest.mark.parametrize("lead, saved", [(-1440, None), (0, 0), (525_600, 525_600)])
    def test_accepts_the_rest(self, client, auth_headers, lead, saved):
        day = (date.today() + timedelta(days=1)).isoformat()
        body = {"title": "Созвон", "start_time": "12:00", "remind_lead_min": lead}
        r = client.post(f"/day/{day}/tasks", headers=auth_headers, json=body)
        assert r.status_code == 200
        assert r.json()["remind_lead_min"] == saved

    def test_day_with_a_larger_saved_lead_still_opens(self, client, db, user, auth_headers):
        db.add(DayTask(user_id=user.id, day=date.today(), title="t", remind_lead_min=10**6))
        db.commit()
        r = client.get(f"/day/{date.today().isoformat()}", headers=auth_headers)
        assert r.status_code == 200
        assert r.json()[0]["remind_lead_min"] == 10**6


class TestTaskReminderAnchor:
    """Напоминание у задачи без фиксированного времени (режим «Длительность») —
    якорь передаётся фронтом отдельным полем remind_anchor_time."""

    def _tomorrow(self) -> str:
        return (date.today() + timedelta(days=1)).isoformat()

    def _task_reminder(self, db, task_id):
        return db.query(Reminder).filter(Reminder.source_task_id == task_id).first()

    def test_create_duration_task_with_anchor(self, client, db, auth_headers):
        day = self._tomorrow()
        r = client.post(
            f"/day/{day}/tasks",
            headers=auth_headers,
            json={
                "title": "Разбор почты",
                "duration_min": 30,
                "remind_lead_min": 10,
                "remind_anchor_time": "14:00",
            },
        )
        assert r.status_code == 200
        body = r.json()
        assert body["start_time"] is None

        rem = self._task_reminder(db, body["id"])
        assert rem is not None
        assert rem.kind == "task"
        assert rem.remind_at == datetime.fromisoformat(f"{day}T13:50")

    def test_no_anchor_no_reminder(self, client, db, auth_headers):
        """Без start_time и без anchor напоминание не создаётся."""
        day = self._tomorrow()
        r = client.post(
            f"/day/{day}/tasks",
            headers=auth_headers,
            json={"title": "Без времени", "duration_min": 30, "remind_lead_min": 10},
        )
        assert r.status_code == 200
        assert self._task_reminder(db, r.json()["id"]) is None

    def test_duration_anchor_after_midnight_uses_following_date(
        self, client, db, auth_headers
    ):
        day = self._tomorrow()
        r = client.post(
            f"/day/{day}/tasks",
            headers=auth_headers,
            json={
                "title": "Late work",
                "duration_min": 30,
                "remind_lead_min": 10,
                "remind_anchor_time": "00:20",
                "remind_anchor_day_offset": 1,
            },
        )
        assert r.status_code == 200

        rem = self._task_reminder(db, r.json()["id"])
        expected_day = date.fromisoformat(day) + timedelta(days=1)
        assert rem is not None
        assert rem.remind_at == datetime.combine(
            expected_day, datetime.min.time()
        ) + timedelta(minutes=10)

    def test_unrelated_patch_does_not_drop_anchor_reminder(self, client, db, auth_headers):
        """PATCH, не трогающий напоминание, не должен затирать якорь
        (учитывая, что remind_anchor_time не персистится в ответе API)."""
        day = self._tomorrow()
        created = client.post(
            f"/day/{day}/tasks",
            headers=auth_headers,
            json={
                "title": "Разбор почты",
                "duration_min": 30,
                "remind_lead_min": 10,
                "remind_anchor_time": "14:00",
            },
        ).json()
        assert self._task_reminder(db, created["id"]) is not None

        # Обновляем título без упоминания remind_lead_min/remind_anchor_time —
        # как это делает toggleStatus/toggleSubtask на фронте (шлют весь объект
        # задачи, но remind_anchor_time в нём никогда не было).
        r = client.patch(
            f"/day/{day}/tasks/{created['id']}",
            headers=auth_headers,
            json={"title": "Разбор почты (обновлено)"},
        )
        assert r.status_code == 200

        rem = self._task_reminder(db, created["id"])
        assert rem is not None
        assert rem.remind_at == datetime.fromisoformat(f"{day}T13:50")

    def test_edit_updates_anchor(self, client, db, auth_headers):
        day = self._tomorrow()
        created = client.post(
            f"/day/{day}/tasks",
            headers=auth_headers,
            json={
                "title": "Разбор почты",
                "duration_min": 30,
                "remind_lead_min": 10,
                "remind_anchor_time": "14:00",
            },
        ).json()

        r = client.patch(
            f"/day/{day}/tasks/{created['id']}",
            headers=auth_headers,
            json={"title": "Разбор почты", "remind_anchor_time": "16:00"},
        )
        assert r.status_code == 200

        rem = self._task_reminder(db, created["id"])
        assert rem.remind_at == datetime.fromisoformat(f"{day}T15:50")

    def test_reorder_moves_duration_task_reminder(self, client, db, auth_headers):
        day = self._tomorrow()
        first = client.post(
            f"/day/{day}/tasks",
            headers=auth_headers,
            json={"title": "Подготовка", "duration_min": 60},
        ).json()
        reminded = client.post(
            f"/day/{day}/tasks",
            headers=auth_headers,
            json={
                "title": "Созвон",
                "duration_min": 30,
                "remind_lead_min": 10,
                "remind_anchor_time": "07:00",
            },
        ).json()

        before = self._task_reminder(db, reminded["id"])
        assert before.remind_at == datetime.fromisoformat(f"{day}T06:50")

        response = client.post(
            f"/day/{day}/reorder",
            headers=auth_headers,
            json={"ordered_ids": [reminded["id"], first["id"]]},
        )
        assert response.status_code == 200

        db.expire_all()
        after = self._task_reminder(db, reminded["id"])
        assert after.remind_at == datetime.fromisoformat(f"{day}T05:50")
        assert after.text == "Задача «Созвон» в 06:00"

    def test_fixed_start_time_takes_priority_over_anchor(self, client, db, auth_headers):
        """Если у задачи есть настоящее start_time, оно всегда важнее якоря."""
        day = self._tomorrow()
        r = client.post(
            f"/day/{day}/tasks",
            headers=auth_headers,
            json={
                "title": "Созвон",
                "start_time": "12:00",
                "remind_lead_min": 10,
                "remind_anchor_time": "20:00",
            },
        )
        assert r.status_code == 200

        rem = self._task_reminder(db, r.json()["id"])
        assert rem.remind_at == datetime.fromisoformat(f"{day}T11:50")

    def test_reschedule_carries_anchor(self, client, db, auth_headers):
        today = date.today().isoformat()
        tomorrow = self._tomorrow()
        created = client.post(
            f"/day/{today}/tasks",
            headers=auth_headers,
            json={
                "title": "Разбор почты",
                "duration_min": 30,
                "remind_lead_min": 10,
                "remind_anchor_time": "23:59",
            },
        ).json()

        r = client.post(
            f"/day-tasks/{created['id']}/reschedule",
            headers=auth_headers,
            json={"new_date": tomorrow},
        )
        assert r.status_code == 200
        new_id = r.json()["id"]

        rem = self._task_reminder(db, new_id)
        assert rem is not None
        assert rem.remind_at == datetime.fromisoformat(f"{tomorrow}T23:49")


class TestTaskEditKeepsReminder:
    """Правка, не меняющая время напоминания, не трогает сработавшее и отложенное."""

    def _task(self, db, user, *, day_shift, remind_at=None, sent=False):
        """Задача на 10:00 с напоминанием на 9:50, отложенным на remind_at."""
        day = date.today() + timedelta(days=day_shift)
        task = DayTask(
            user_id=user.id,
            day=day,
            title="Созвон",
            priority="medium",
            status=0,
            order_index=0,
            start_time=time(10, 0),
            duration_min=30,
            remind_lead_min=10,
            subtasks=[{"id": 1, "title": "a", "done": False}, {"id": 2, "title": "b", "done": False}],
        )
        db.add(task)
        db.flush()
        rem = Reminder(
            user_id=user.id,
            text="Задача «Созвон» в 10:00",
            kind="task",
            source_task_id=task.id,
            remind_at=remind_at or datetime.combine(day, time(9, 50)),
            sent=sent,
            sent_at=datetime.now() if sent else None,
        )
        db.add(rem)
        db.commit()
        return task, rem.id

    def _patch(self, client, headers, task, **changes):
        body = {"title": task.title, "status": 0, "subtasks": task.subtasks, **changes}
        r = client.patch(f"/day/{task.day}/tasks/{task.id}", headers=headers, json=body)
        assert r.status_code == 200, r.text

    @pytest.mark.parametrize("edit", ["rename", "subtask", "reorder"])
    @pytest.mark.parametrize("state", ["snoozed", "fired"])
    def test_after_the_planned_time(self, client, db, user, auth_headers, state, edit):
        planned = datetime.combine(date.today() - timedelta(days=1), time(9, 50))
        remind_at = datetime.now().replace(microsecond=0) + timedelta(hours=1) if state == "snoozed" else planned
        task, rem_id = self._task(db, user, day_shift=-1, remind_at=remind_at, sent=state == "fired")

        if edit == "rename":
            self._patch(client, auth_headers, task, title="Планёрка")
        elif edit == "subtask":
            self._patch(client, auth_headers, task, subtasks=[{**task.subtasks[0], "done": True}, task.subtasks[1]])
        else:
            r = client.post(f"/day/{task.day}/reorder", headers=auth_headers, json={"ordered_ids": [task.id]})
            assert r.status_code == 200

        db.expire_all()
        rem = db.get(Reminder, rem_id)
        assert rem is not None
        assert (rem.remind_at, rem.sent) == (remind_at, state == "fired")
        if edit == "rename":
            assert rem.text == "Задача «Планёрка» в 10:00"

    def test_rename_keeps_a_snooze_made_before_the_planned_time(self, client, db, user, auth_headers):
        snoozed_to = datetime.combine(date.today() + timedelta(days=1), time(10, 5))
        task, rem_id = self._task(db, user, day_shift=1, remind_at=snoozed_to)
        self._patch(client, auth_headers, task, title="Планёрка")
        db.expire_all()
        assert db.get(Reminder, rem_id).remind_at == snoozed_to

    def test_new_start_time_replaces_a_snooze(self, client, db, user, auth_headers):
        tomorrow = date.today() + timedelta(days=1)
        task, rem_id = self._task(db, user, day_shift=1, remind_at=datetime.combine(tomorrow, time(10, 5)))
        self._patch(client, auth_headers, task, start_time="12:00")
        db.expire_all()
        assert db.get(Reminder, rem_id).remind_at == datetime.combine(tomorrow, time(11, 50))

    def test_done_removes_a_snoozed_reminder(self, client, db, user, auth_headers):
        task, rem_id = self._task(
            db, user, day_shift=-1, remind_at=datetime.now() + timedelta(hours=1)
        )
        self._patch(client, auth_headers, task, status=1)
        db.expire_all()
        assert db.get(Reminder, rem_id) is None


class TestReminderSettings:
    def test_update_and_read_back(self, client, auth_headers):
        r = client.patch(
            "/auth/reminder-settings",
            headers=auth_headers,
            json={
                "task_reminder_lead_min": 20,
                "reminder_repeat_min": 45,
                "reminder_repeat_max": 5,
                "goal_deadline_days": 7,
            },
        )
        assert r.status_code == 200
        body = r.json()
        assert body["task_reminder_lead_min"] == 20
        assert body["reminder_repeat_min"] == 45
        assert body["reminder_repeat_max"] == 5
        assert body["goal_deadline_days"] == 7

        me = client.get("/auth/me", headers=auth_headers).json()
        assert me["task_reminder_lead_min"] == 20
        assert me["goal_deadline_days"] == 7

    def test_defaults_in_me(self, client, auth_headers):
        me = client.get("/auth/me", headers=auth_headers).json()
        assert me["task_reminder_lead_min"] == 10
        assert me["reminder_repeat_min"] == 30
        assert me["reminder_repeat_max"] == 3
        assert me["goal_deadline_days"] == 3

    def test_rejects_out_of_range(self, client, auth_headers):
        base = {
            "task_reminder_lead_min": 10,
            "reminder_repeat_min": 30,
            "reminder_repeat_max": 3,
            "goal_deadline_days": 3,
        }
        for field, bad in [
            ("task_reminder_lead_min", -1),
            ("reminder_repeat_min", 100000),
            ("reminder_repeat_max", 11),
            ("goal_deadline_days", 61),
        ]:
            r = client.patch(
                "/auth/reminder-settings",
                headers=auth_headers,
                json={**base, field: bad},
            )
            assert r.status_code == 400, field
