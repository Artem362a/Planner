"""Просмотр импортированного расписания; ничего не синхронизирует и не меняет."""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any, cast

from fastapi import HTTPException
from sqlalchemy.orm import Session

from db import ScheduleEvent, ScheduleSubscription
from schedule_sync import _event_from_row, event_matches_subgroup
from schemas import ScheduleEventOut, ScheduleWeekOut


def get_week(
    db: Session, user: Any, week_start: date, lesson_type: str = "all"
) -> ScheduleWeekOut:
    if lesson_type not in {"all", "lecture", "practice", "lab"}:
        raise HTTPException(400, "Неизвестный тип занятия")

    subscription = (
        db.query(ScheduleSubscription)
        .filter(ScheduleSubscription.user_id == user.id)
        .first()
    )
    if subscription is None:
        return ScheduleWeekOut(connected=False, events=[])

    week_end = week_start + timedelta(days=6)
    query = db.query(ScheduleEvent).filter(
        ScheduleEvent.subscription_id == subscription.id,
        ScheduleEvent.day >= week_start,
        ScheduleEvent.day <= week_end,
    )
    if lesson_type != "all":
        query = query.filter(ScheduleEvent.lesson_type == lesson_type)
    rows = query.order_by(ScheduleEvent.day, ScheduleEvent.start_time, ScheduleEvent.id).all()

    result: list[ScheduleEventOut] = []
    for row in rows:
        parsed = _event_from_row(row)
        if not event_matches_subgroup(parsed, subscription.subgroup):
            continue
        result.append(
            ScheduleEventOut(
                id=row.id,
                day=row.day,
                start_time=row.start_time.strftime("%H:%M"),
                end_time=row.end_time.strftime("%H:%M"),
                duration_min=row.duration_min,
                subject=row.subject,
                teacher=row.teacher,
                location=row.location,
                lesson_type=cast(Any, row.lesson_type),
                subgroup=row.subgroup,
                conference_url=row.conference_url,
            )
        )
    return ScheduleWeekOut(
        connected=True,
        subgroup=cast(Any, subscription.subgroup),
        events=result,
    )
