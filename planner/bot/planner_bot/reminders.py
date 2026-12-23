"""Напоминания в базе: создание, удаление, перенос и ответ."""

from __future__ import annotations

from datetime import datetime

from db import Reminder, SessionLocal
from fastapi import HTTPException
from services import reminders

from planner_bot.message_text import REMINDER_LIMIT
from planner_bot.user_session import user_session


def add_reminder(user_id: int, text: str, remind_at: datetime) -> bool:
    """False — время remind_at уже прошло."""
    try:
        with user_session(user_id) as (db, user):
            reminders.add_reminder(db, user, text.strip()[:REMINDER_LIMIT], remind_at)
    except HTTPException as e:
        if e.status_code != 400:
            raise
        return False
    return True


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
    try:
        with user_session(user_id) as (db, user):
            reminders.delete_reminder(db, user, reminder_id)
    except HTTPException as e:
        if e.status_code != 404:
            raise
        return False
    return True


def snooze_reminder(user_id: int, reminder_id: int, remind_at: datetime) -> datetime | None:
    """Переносит напоминание на remind_at и возвращает его в очередь доставки.
    None — напоминание не найдено (удалено или чужое)."""
    try:
        with user_session(user_id) as (db, user):
            return reminders.snooze_until(db, user, reminder_id, remind_at).remind_at
    except HTTPException as e:
        if e.status_code != 404:
            raise
        return None


def ack_reminder(user_id: int, reminder_id: int, status: str) -> tuple[str, datetime | None] | None:
    """Ответ на сработавшее напоминание («сделано»/«прочитано»).

    Возвращает ("ok", None) | ("next", следующее срабатывание) для
    повторяющегося | ("pending", None), если напоминание ещё не сработало
    (например, уже отложено с другой кнопки); None — не найдено.
    """
    try:
        with user_session(user_id) as (db, user):
            row = reminders.ack(db, user, reminder_id, status)
            return ("next", row.remind_at) if row.recur_every else ("ok", None)
    except HTTPException as e:
        if e.status_code == 400:
            return ("pending", None)
        if e.status_code == 404:
            return None
        raise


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
