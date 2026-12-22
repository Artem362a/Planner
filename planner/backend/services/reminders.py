"""Напоминания: создание, перенос, ответ и удаление — для REST, MCP и бота."""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from db import DayTask, Reminder
from reminder_rules import RECUR_EVERY_MAX, RECUR_UNITS, reschedule, reschedule_recurring
from schedule_sync import lock_user_plan
from schemas import ReminderIn, ReminderOut
from task_progress import set_task_status

MAX_SNOOZE_MIN = 7 * 24 * 60


def reminder_to_out(row: Any) -> ReminderOut:
    return ReminderOut(
        id=row.id,
        text=row.text,
        remind_at=row.remind_at.strftime("%Y-%m-%dT%H:%M"),
        sent=bool(row.sent),
        kind=row.kind or "manual",
        recur_every=row.recur_every,
        recur_unit=row.recur_unit,
        ack=row.ack,
    )


def _get_own_reminder(db: Session, user_id: int, reminder_id: int) -> Any:
    row = (
        db.query(Reminder)
        .filter(Reminder.id == reminder_id, Reminder.user_id == user_id)
        .first()
    )
    if row is None:
        raise HTTPException(404, "Reminder not found")
    return row


def _local_minutes(value: datetime) -> datetime:
    """Секунды/таймзону отбрасываем: храним наивные минуты локального времени."""
    return value.replace(second=0, microsecond=0, tzinfo=None)


def list_pending(db: Session, user: Any) -> list[ReminderOut]:
    """Ожидающие (ещё не отправленные) напоминания пользователя."""
    rows = (
        db.query(Reminder)
        .filter(Reminder.user_id == user.id, Reminder.sent == False)  # noqa: E712
        .order_by(Reminder.remind_at.asc(), Reminder.id.asc())
        .all()
    )
    return [reminder_to_out(row) for row in rows]


def _validate_recurrence(every: int | None, unit: str | None) -> None:
    if (every is None) != (unit is None):
        raise HTTPException(400, "recur_every и recur_unit задаются вместе")
    if every is None:
        return
    if unit not in RECUR_UNITS:
        raise HTTPException(400, "recur_unit must be day|week|month")
    if not (1 <= every <= RECUR_EVERY_MAX):
        raise HTTPException(400, f"recur_every must be 1..{RECUR_EVERY_MAX}")


def add_reminder(
    db: Session,
    user: Any,
    text: str,
    remind_at: datetime,
    recur_every: int | None = None,
    recur_unit: str | None = None,
) -> Any:
    """Создать напоминание и вернуть его строку."""
    text = text.strip()
    if not text:
        raise HTTPException(400, "Text is required")
    remind_at = _local_minutes(remind_at)
    if remind_at <= datetime.now():
        raise HTTPException(400, "Время напоминания уже прошло")
    _validate_recurrence(recur_every, recur_unit)

    row = Reminder(
        user_id=user.id,
        text=text,
        remind_at=remind_at,
        recur_every=recur_every,
        recur_unit=recur_unit,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def create_reminder(db: Session, user: Any, body: ReminderIn) -> ReminderOut:
    if not body.text.strip():
        raise HTTPException(400, "Text is required")
    try:
        remind_at = datetime.fromisoformat(body.remind_at)
    except ValueError:
        raise HTTPException(400, "Bad remind_at, use YYYY-MM-DDTHH:MM")
    return reminder_to_out(
        add_reminder(db, user, body.text, remind_at, body.recur_every, body.recur_unit)
    )


def _move(db: Session, row: Any, remind_at: datetime) -> Any:
    reschedule(row, _local_minutes(remind_at))
    db.commit()
    db.refresh(row)
    return row


def snooze_until(db: Session, user: Any, reminder_id: int, remind_at: datetime) -> Any:
    """Перенести напоминание на remind_at и вернуть его в очередь доставки."""
    return _move(db, _get_own_reminder(db, user.id, reminder_id), remind_at)


def snooze(db: Session, user: Any, reminder_id: int, minutes: int) -> Any:
    """Отложить напоминание на minutes минут.

    База отсчёта — max(сейчас, remind_at): уже сработавшее откладывается
    «от сейчас», ещё не сработавшее — переносится позже запланированного.
    """
    if not (1 <= minutes <= MAX_SNOOZE_MIN):
        raise HTTPException(400, f"minutes must be 1..{MAX_SNOOZE_MIN}")
    row = _get_own_reminder(db, user.id, reminder_id)
    base = max(_local_minutes(datetime.now()), row.remind_at)
    return _move(db, row, base + timedelta(minutes=minutes))


def ack(db: Session, user: Any, reminder_id: int, status: str) -> Any:
    """Ответ на сработавшее напоминание: done («сделано») или read («прочитано»).

    Оба ответа останавливают повторную доставку. «Сделано» у напоминания-от-задачи
    дополнительно отмечает задачу выполненной. Повторяющееся напоминание после
    любого ответа перепланируется: у возвращённой строки remind_at — следующее
    срабатывание. Ещё не сработавшее напоминание — ошибка 400, чужое — 404.
    """
    lock_user_plan(db, user.id)
    row = _get_own_reminder(db, user.id, reminder_id)
    if not row.sent:
        raise HTTPException(400, "Reminder has not fired yet")

    now = datetime.now()
    if status == "done" and row.source_task_id is not None:
        task = (
            db.query(DayTask)
            .filter(DayTask.id == row.source_task_id, DayTask.user_id == user.id)
            .first()
        )
        if task is not None:
            set_task_status(db, user.id, task, 1)

    if row.recur_every:
        reschedule_recurring(row, now)
    else:
        row.ack = status
        row.ack_at = now

    db.commit()
    db.refresh(row)
    return row


def delete_reminder(db: Session, user: Any, reminder_id: int) -> None:
    db.delete(_get_own_reminder(db, user.id, reminder_id))
    db.commit()
