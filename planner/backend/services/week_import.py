"""Импорт недельных задач в план дня: что предложить и что добавить."""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from sqlalchemy.orm import Session

from db import DayTask, WeekTask
from schedule_sync import lock_day_plan, lock_user_plan
from schemas import ImportWeekTaskItemIn, TaskOut, WeekImportCandidateOut
from serializers import (
    _is_week_task_available_on_day,
    _task_to_out,
    _week_task_to_import_candidate,
)
from services.day_plan import next_order_index


def _is_recurring(week_task: Any) -> bool:
    return (week_task.task_type or "").strip() == "recurring"


def _match_key(title: str, category: str | None) -> tuple[str, str | None]:
    """По нему задача считается той же самой, даже если связи между строками нет."""
    return title.strip().lower(), category


def _keys_in_day(db: Session, user_id: int, day: date) -> set[tuple[str, str | None]]:
    rows: list[Any] = (
        db.query(DayTask).filter(DayTask.user_id == user_id, DayTask.day == day).all()
    )
    return {_match_key(row.title, row.category) for row in rows}


def _upcoming_candidates(
    db: Session, user_id: int, week_tasks: list[Any], days: list[date]
) -> list[WeekImportCandidateOut]:
    """Повторяющиеся предлагаются на каждый день, обычные — один раз за весь период."""
    candidates: list[WeekImportCandidateOut] = []
    seen: set[tuple[Any, ...]] = set()
    for day in days:
        planned = _keys_in_day(db, user_id, day)
        for week_task in week_tasks:
            if not _is_week_task_available_on_day(week_task, day):
                continue

            key = _match_key(week_task.name, week_task.category)
            if key in planned:
                continue

            if _is_recurring(week_task):
                seen_key = (*key, day)
            else:
                seen_key = (*key, week_task.start_date, week_task.end_date)
            if seen_key in seen:
                continue

            seen.add(seen_key)
            candidates.append(_week_task_to_import_candidate(week_task, day, is_overdue=False))
    return candidates


def _overdue_candidates(
    db: Session, user_id: int, week_tasks: list[Any], day: date, days_back: int
) -> list[WeekImportCandidateOut]:
    """Невыполненные обычные задачи, которые закончились за последние days_back дней."""
    window_start = day - timedelta(days=days_back)
    planned = _keys_in_day(db, user_id, day)
    candidates: list[WeekImportCandidateOut] = []
    seen: set[tuple[Any, ...]] = set()
    for week_task in week_tasks:
        if _is_recurring(week_task) or not (window_start <= week_task.end_date < day):
            continue

        key = _match_key(week_task.name, week_task.category)
        seen_key = (*key, week_task.start_date, week_task.end_date)
        if key in planned or seen_key in seen:
            continue

        seen.add(seen_key)
        candidates.append(_week_task_to_import_candidate(week_task, day, is_overdue=True))
    return candidates


def list_candidates(
    db: Session, user: Any, day: date, days_ahead: int, days_back: int
) -> list[WeekImportCandidateOut]:
    days_ahead = max(0, min(days_ahead, 7))
    days_back = max(0, min(days_back, 30))

    week_tasks: list[Any] = (
        db.query(WeekTask)
        .filter(WeekTask.user_id == user.id, WeekTask.status != 1)
        .order_by(
            WeekTask.important.desc(),
            WeekTask.order_index.asc(),
            WeekTask.id.asc(),
        )
        .all()
    )
    upcoming_days = [day + timedelta(days=offset) for offset in range(days_ahead + 1)]
    upcoming = _upcoming_candidates(db, user.id, week_tasks, upcoming_days)
    overdue = _overdue_candidates(db, user.id, week_tasks, day, days_back)
    return upcoming + overdue


def import_tasks(
    db: Session, user: Any, target_day: date, items: list[ImportWeekTaskItemIn]
) -> list[TaskOut]:
    lock_user_plan(db, user.id)
    next_order = next_order_index(db, user.id, target_day)
    created_tasks: list[Any] = []

    for item in items:
        week_task: Any = (
            db.query(WeekTask)
            .filter(
                WeekTask.id == item.week_task_id,
                WeekTask.user_id == user.id,
                WeekTask.status != 1,
            )
            .first()
        )
        if week_task is None:
            continue

        if not item.is_overdue and not _is_week_task_available_on_day(week_task, item.import_day):
            continue

        duplicate = (
            db.query(DayTask)
            .filter(
                DayTask.user_id == user.id,
                DayTask.day == target_day,
                DayTask.title == week_task.name,
                DayTask.category == week_task.category,
            )
            .first()
        )
        if duplicate is not None:
            continue

        new_task = DayTask(
            user_id=user.id,
            day=target_day,
            title=week_task.name,
            start_time=None,
            duration_min=None,
            priority="high" if week_task.important else "medium",
            category=week_task.category,
            status=0,
            subtasks=week_task.subtasks or [],
            order_index=next_order,
            source_week_task_id=week_task.id,
        )
        db.add(new_task)
        # Чтобы следующий элемент той же задачи нашёл её в проверке на дубль.
        db.flush()
        created_tasks.append(new_task)
        next_order += 1

    if created_tasks:
        lock_day_plan(db, user.id, target_day)
    db.commit()

    for task in created_tasks:
        db.refresh(task)

    return [_task_to_out(task) for task in created_tasks]
