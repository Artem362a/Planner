"""План дня целиком: начало дня, порядок задач и границы по времени."""
from __future__ import annotations

from datetime import date, time
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from db import DaySettings, DayTask
from overdue import _clock_to_minutes
from schedule_sync import lock_user_plan
from task_progress import planned_remind_at, sync_task_reminder

MAX_PLAN_SPAN_MIN = 48 * 60


def parse_day(value: str) -> date:
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise HTTPException(400, "Bad date format, use YYYY-MM-DD")


def parse_clock(value: str, field_name: str) -> time:
    try:
        parts = value.split(":")
        return time(hour=int(parts[0]), minute=int(parts[1]))
    except (ValueError, IndexError, OverflowError):
        raise HTTPException(400, f"Bad {field_name} format, use HH:MM")


def validate_day_offset(value: int, *, anchor: bool = False) -> int:
    upper = 2 if anchor else 1
    if value < 0 or value > upper:
        raise HTTPException(400, f"day offset must be between 0 and {upper}")
    return value


def _find_settings(db: Session, user_id: int, day: date) -> Any:
    return (
        db.query(DaySettings)
        .filter(DaySettings.user_id == user_id, DaySettings.day == day)
        .order_by(DaySettings.id.asc())
        .first()
    )


def day_start_time(db: Session, user: Any, day: date) -> time:
    settings = _find_settings(db, user.id, day)
    if settings is not None:
        return settings.start_time
    if day > date.today():
        return user.default_day_start_time or time(6, 0)
    return time(6, 0)


def get_settings(db: Session, user: Any, day: date) -> dict[str, Any]:
    return {"day": day, "start_time": day_start_time(db, user, day).strftime("%H:%M")}


def save_settings(db: Session, user: Any, day: date, start_time: str) -> dict[str, Any]:
    parsed_time = parse_clock(start_time, "time")

    lock_user_plan(db, user.id)
    settings = _find_settings(db, user.id, day)
    if settings is None:
        db.add(DaySettings(user_id=user.id, day=day, start_time=parsed_time, plan_locked=True))
    else:
        settings.start_time = parsed_time
        settings.plan_locked = True

    db.flush()
    validate_timeline_limit(db, user, day)
    db.commit()
    return {"ok": True, "start_time": start_time}


def next_order_index(db: Session, user_id: int, day: date) -> int:
    last = (
        db.query(DayTask.order_index)
        .filter(DayTask.user_id == user_id, DayTask.day == day)
        .order_by(DayTask.order_index.desc())
        .first()
    )
    return (last[0] + 1) if last else 0


def _ordered_tasks(db: Session, user_id: int, day: date) -> list[Any]:
    return (
        db.query(DayTask)
        .filter(DayTask.user_id == user_id, DayTask.day == day)
        .order_by(DayTask.order_index.asc(), DayTask.id.asc())
        .all()
    )


def validate_timeline_limit(db: Session, user: Any, day: date) -> None:
    """Reject a logical day only when it extends beyond 48h from its start."""
    cursor = _clock_to_minutes(day_start_time(db, user, day))
    hard_end = cursor + MAX_PLAN_SPAN_MIN

    for task in _ordered_tasks(db, user.id, day):
        duration = int(task.duration_min or 0)
        if duration < 0 or duration > MAX_PLAN_SPAN_MIN:
            raise HTTPException(400, "Task duration must be between 0 and 48 hours.")

        if task.start_time is not None:
            day_offset = validate_day_offset(int(task.start_day_offset or 0))
            cursor = day_offset * 1440 + _clock_to_minutes(task.start_time)

        task_end = cursor + duration
        if cursor > hard_end or task_end > hard_end:
            raise HTTPException(
                400,
                "План не может продолжаться более 48 часов от начала дня.",
            )
        cursor = task_end


def sync_computed_reminders(db: Session, user: Any, day: date) -> None:
    """Re-anchor duration-mode reminders to the current day timeline."""
    cursor = _clock_to_minutes(day_start_time(db, user, day))

    for task in _ordered_tasks(db, user.id, day):
        planned_before = planned_remind_at(task)
        if task.start_time is not None:
            cursor = int(task.start_day_offset or 0) * 1440 + _clock_to_minutes(task.start_time)
        elif task.remind_lead_min is not None:
            day_offset, minutes = divmod(cursor, 1440)
            task.remind_anchor_time = time(minutes // 60, minutes % 60)
            task.remind_anchor_day_offset = day_offset

        sync_task_reminder(db, user.id, task, planned_before)
        cursor += int(task.duration_min or 0)
