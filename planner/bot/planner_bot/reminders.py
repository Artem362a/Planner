"""Напоминания в базе: создание, удаление, перенос и ответ."""

from __future__ import annotations

from datetime import datetime

from db import DayTask, Reminder, SessionLocal
from reminder_rules import reschedule_recurring
from schedule_sync import lock_user_plan
from task_progress import set_task_status

from planner_bot.message_text import REMINDER_LIMIT


def add_reminder(user_id: int, text: str, remind_at: datetime) -> None:
    with SessionLocal() as db:
        db.add(
            Reminder(
                user_id=user_id,
                text=text.strip()[:REMINDER_LIMIT],
                remind_at=remind_at.replace(second=0, microsecond=0),
            )
        )
        db.commit()


def active_reminders(user_id: int) -> list:
    with SessionLocal() as db:
        return (
            db.query(Reminder)
            .filter(
                Reminder.user_id == user_id,
                Reminder.sent == False,  # noqa: E712
            )
            .order_by(Reminder.remind_at)
            .limit(25)
            .all()
        )


def delete_reminder(user_id: int, reminder_id: int) -> bool:
    with SessionLocal() as db:
        r = (
            db.query(Reminder)
            .filter(Reminder.id == reminder_id, Reminder.user_id == user_id)
            .first()
        )
        if not r:
            return False
        db.delete(r)
        db.commit()
        return True


def snooze_reminder(user_id: int, reminder_id: int, remind_at: datetime) -> datetime | None:
    """Переносит напоминание на remind_at и возвращает его в очередь доставки.
    None — напоминание не найдено (удалено или чужое)."""
    with SessionLocal() as db:
        r = (
            db.query(Reminder)
            .filter(Reminder.id == reminder_id, Reminder.user_id == user_id)
            .first()
        )
        if r is None:
            return None
        r.remind_at = remind_at.replace(second=0, microsecond=0)
        r.sent = False
        r.sent_at = None
        r.ack = None
        r.ack_at = None
        r.repeat_count = 0
        db.commit()
        return r.remind_at


def ack_reminder(user_id: int, reminder_id: int, status: str) -> tuple[str, datetime | None] | None:
    """Ответ на сработавшее напоминание («сделано»/«прочитано»).

    Возвращает ("ok", None) | ("next", следующее срабатывание) для
    повторяющегося | ("pending", None), если напоминание ещё не сработало
    (например, уже отложено с другой кнопки); None — не найдено.
    """
    with SessionLocal() as db:
        lock_user_plan(db, user_id)
        r = (
            db.query(Reminder)
            .filter(Reminder.id == reminder_id, Reminder.user_id == user_id)
            .first()
        )
        if r is None:
            return None
        if not r.sent:
            return ("pending", None)

        now = datetime.now()

        if status == "done" and r.source_task_id is not None:
            task = (
                db.query(DayTask)
                .filter(DayTask.id == r.source_task_id, DayTask.user_id == user_id)
                .first()
            )
            if task is not None:
                set_task_status(db, user_id, task, 1)

        result: tuple[str, datetime | None]
        if r.recur_every:
            reschedule_recurring(r, now)
            result = ("next", r.remind_at)
        else:
            r.ack = status
            r.ack_at = now
            result = ("ok", None)
        db.commit()
        return result


def unanswered_reminder(db, reminder_id: int, remind_at: datetime) -> Reminder | None:
    """Напоминание, если на срабатывание remind_at всё ещё ждём ответа."""
    return (
        db.query(Reminder)
        .filter(
            Reminder.id == reminder_id,
            Reminder.remind_at == remind_at,
            Reminder.sent == True,  # noqa: E712
            Reminder.ack.is_(None),
        )
        .first()
    )
