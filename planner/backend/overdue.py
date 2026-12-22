"""Просроченные задачи дня.

Один отбор для списка в приложении, уведомления о просрочке и бота.
"""

from __future__ import annotations

from datetime import date, time, timedelta
from typing import Any, cast

from sqlalchemy.orm import Session

from db import DaySettings, DayTask, WeekTask


def _clock_to_minutes(value: time) -> int:
    return value.hour * 60 + value.minute


def overdue_tasks(db: Session, user_id: int, today: date) -> list[tuple[Any, Any]]:
    """Пары (задача дня, её недельная задача или None) по порядку дней.

    Прошедшие невыполненные неотклонённые задачи. Из дней одной недельной
    задачи остаётся первый, и только когда сама недельная закончилась невыполненной.
    """
    pending_past = (
        db.query(DayTask)
        .filter(
            DayTask.user_id == user_id,
            DayTask.day < today,
            DayTask.status == 0,
            DayTask.dismissed.isnot(True),
        )
        .order_by(DayTask.day.asc(), DayTask.order_index.asc(), DayTask.id.asc())
        .all()
    )

    origin_days = {cast(Any, row).day for row in pending_past}
    # Все дни прошедшие, поэтому без своих настроек день начинается в 06:00.
    cursors = dict.fromkeys(origin_days, _clock_to_minutes(time(6, 0)))
    for day, start_time in (
        db.query(DaySettings.day, DaySettings.start_time)
        .filter(DaySettings.user_id == user_id, DaySettings.day.in_(origin_days))
        .order_by(DaySettings.id.desc())
    ):
        cursors[day] = _clock_to_minutes(start_time)

    actual_task_days: dict[int, date] = {}
    for raw_day_task in (
        db.query(DayTask)
        .filter(DayTask.user_id == user_id, DayTask.day.in_(origin_days))
        .order_by(DayTask.day.asc(), DayTask.order_index.asc(), DayTask.id.asc())
    ):
        day_task = cast(Any, raw_day_task)
        cursor = cursors[day_task.day]
        if day_task.start_time is not None:
            cursor = (
                int(getattr(day_task, "start_day_offset", 0) or 0) * 1440
                + _clock_to_minutes(day_task.start_time)
            )
        actual_task_days[day_task.id] = day_task.day + timedelta(days=cursor // 1440)
        cursors[day_task.day] = cursor + int(day_task.duration_min or 0)

    week_tasks = {
        cast(Any, row).id: row
        for row in db.query(WeekTask).filter(
            WeekTask.user_id == user_id,
            WeekTask.id.in_({cast(Any, t).source_week_task_id for t in pending_past} - {None}),
        )
    }

    result: list[tuple[Any, Any]] = []
    seen_week_task_ids: set[int] = set()
    for task in pending_past:
        t = cast(Any, task)
        # A task kept in yesterday's logical plan but scheduled after midnight
        # belongs to today's real calendar time and is not overdue yet.
        if actual_task_days.get(t.id, t.day) >= today:
            continue
        if t.source_week_task_id is None:
            result.append((t, None))
            continue
        week_task = cast(Any, week_tasks.get(t.source_week_task_id))
        if (
            week_task is None
            or week_task.end_date >= today
            or (week_task.status == 1 and week_task.task_type != "recurring")
            or t.source_week_task_id in seen_week_task_ids
        ):
            continue
        seen_week_task_ids.add(t.source_week_task_id)
        result.append((t, week_task))
    return result
