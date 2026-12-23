"""Service functions shared by the REST API and the Telegram bot."""
from __future__ import annotations

from datetime import date, datetime, timedelta

import pytest
from fastapi import HTTPException

from db import DayTask, Reminder, WeekTask
from schemas import WeekTaskIn
from services import day_tasks, reminders, week_tasks


@pytest.fixture
def task(db, user):
    row = DayTask(user_id=user.id, day=date.today(), title="t", priority="medium", status=0, order_index=0)
    db.add(row)
    db.commit()
    return row


class TestSetStatus:
    def test_toggles_without_a_target(self, db, user, task):
        assert [day_tasks.set_status(db, user, task.id) for _ in range(2)] == [1, 0]
        assert task.status == 0

    def test_target_status_is_idempotent(self, db, user, task):
        assert [day_tasks.set_status(db, user, task.id, 1) for _ in range(2)] == [1, 1]
        assert task.status == 1

    def test_reaches_the_week_task(self, db, user):
        today = date.today()
        created = week_tasks.create_task(
            db, user, WeekTaskIn(name="w", start_date=today, end_date=today)
        )
        day_task = db.query(DayTask).filter(DayTask.source_week_task_id == created.id).one()
        day_tasks.set_status(db, user, day_task.id)
        assert db.get(WeekTask, created.id).status == 1

    def test_drops_and_restores_the_reminder(self, db, user, task):
        task.day = date.today() + timedelta(days=1)
        task.start_time = datetime(2027, 1, 1, 10, 0).time()
        task.remind_lead_min = 10
        db.commit()

        def count():
            return db.query(Reminder).filter(Reminder.source_task_id == task.id).count()

        counts = []
        for status in (1, 0, 1):
            day_tasks.set_status(db, user, task.id, status)
            counts.append(count())
        assert counts == [0, 1, 0]

    def test_other_users_task_is_not_found(self, db, other_user, task):
        with pytest.raises(HTTPException) as error:
            day_tasks.set_status(db, other_user, task.id)
        assert error.value.status_code == 404
        assert task.status == 0


class TestReminders:
    SOON = datetime.now().replace(second=0, microsecond=0) + timedelta(days=1)

    def test_seconds_are_dropped(self, db, user):
        row = reminders.add_reminder(db, user, " text ", self.SOON.replace(second=59))
        assert (row.text, row.remind_at, row.sent) == ("text", self.SOON, False)

    def test_moving_puts_an_answered_reminder_back_in_the_queue(self, db, user):
        now = datetime.now()
        row = Reminder(
            user_id=user.id, text="r", remind_at=now - timedelta(hours=1),
            sent=True, sent_at=now, ack="read", ack_at=now, repeat_count=2,
        )
        db.add(row)
        db.commit()
        moved = reminders.snooze_until(db, user, row.id, self.SOON.replace(second=30))
        assert moved.remind_at == self.SOON
        assert (moved.sent, moved.sent_at, moved.ack, moved.ack_at, moved.repeat_count) == (
            False, None, None, None, 0
        )

    def test_ack_returns_the_next_time_of_a_recurring_reminder(self, db, user):
        fired_at = self.SOON - timedelta(days=1, minutes=5)
        row = Reminder(
            user_id=user.id, text="r", remind_at=fired_at, sent=True, sent_at=fired_at,
            recur_every=1, recur_unit="day",
        )
        db.add(row)
        db.commit()
        answered = reminders.ack(db, user, row.id, "done")
        assert (answered.remind_at, answered.sent) == (fired_at + timedelta(days=1), False)

        with pytest.raises(HTTPException) as error:
            reminders.ack(db, user, row.id, "done")
        assert error.value.status_code == 400

    @pytest.mark.parametrize("call", [
        lambda db, user, row: reminders.snooze_until(db, user, row, datetime(2030, 1, 1)),
        lambda db, user, row: reminders.ack(db, user, row, "done"),
        lambda db, user, row: reminders.delete_reminder(db, user, row),
    ])
    def test_other_users_reminder_is_not_found(self, db, user, other_user, call):
        row = reminders.add_reminder(db, user, "r", self.SOON)
        with pytest.raises(HTTPException) as error:
            call(db, other_user, row.id)
        assert error.value.status_code == 404
