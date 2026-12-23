"""Перенос незакрытых задач на другой день."""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from db import DayTask, WeekTask
from schedule_sync import lock_day_plan, lock_user_plan
from schemas import TaskOut
from serializers import _task_to_out
from services.day_plan import next_order_index, validate_timeline_limit
from services.day_tasks import get_own_task
from task_progress import planned_remind_at, sync_task_reminder


def _pending_week_instance(db: Session, task: Any, target_date: date) -> Any:
    """Другой незакрытый экземпляр той же недельной задачи на target_date.

    Выполненный не подходит: переносимая задача пропала бы вместе с ним.
    """
    if task.source_week_task_id is None:
        return None
    return (
        db.query(DayTask)
        .filter(
            DayTask.user_id == task.user_id,
            DayTask.source_week_task_id == task.source_week_task_id,
            DayTask.day == target_date,
            DayTask.status == 0,
            DayTask.id != task.id,
        )
        .order_by(DayTask.id.asc())
        .first()
    )


def _moved_task_row(task: Any, new_date: date, order_index: int) -> Any:
    """Копия задачи на новую дату: сохраняем содержимое, статус сбрасываем в 0."""
    return DayTask(
        user_id=task.user_id,
        day=new_date,
        title=task.title,
        duration_min=task.duration_min,
        start_time=task.start_time,
        # Moving a +1-day task to that calendar date should keep its actual
        # clock time instead of shifting it by yet another day.
        start_day_offset=0,
        priority=task.priority,
        category=task.category,
        status=0,
        subtasks=list(task.subtasks) if task.subtasks else [],
        order_index=order_index,
        # Сохраняем связь с источником при переносе: иначе выполнение
        # перенесённой задачи не отметило бы исходное входящее/недельную задачу.
        source_inbox_task_id=task.source_inbox_task_id,
        source_week_task_id=task.source_week_task_id,
        remind_lead_min=task.remind_lead_min,
        remind_anchor_time=task.remind_anchor_time,
        remind_anchor_day_offset=0,
    )


def _keep_moved_edits(db: Session, target: Any, task: Any) -> None:
    """Перенести правки задачи task на экземпляр, который уже стоит на новой дате.

    Если пользователь успел настроить и его, он остаётся как есть.
    """
    week_task: Any = db.get(WeekTask, task.source_week_task_id)
    untouched = (
        target.title == week_task.name
        and target.category == week_task.category
        and target.start_time is None
        and target.duration_min is None
        and target.remind_lead_min is None
        # Подзадачи обычной задачи общие для всех её дней.
        and (target.subtasks or []) in (week_task.subtasks or [], task.subtasks or [])
    )
    if not untouched:
        return

    moved = _moved_task_row(task, target.day, target.order_index)
    for field in (
        "title", "category", "start_time", "start_day_offset", "duration_min", "subtasks",
        "remind_lead_min", "remind_anchor_time", "remind_anchor_day_offset",
    ):
        setattr(target, field, getattr(moved, field))
    # Приоритет по умолчанию — не правка: он не должен сбросить заданный на новой дате.
    if task.priority != ("high" if week_task.important else "medium"):
        target.priority = task.priority


def _remove_moved_source(db: Session, task: Any) -> None:
    """Убрать экземпляр, который переехал на другой день.

    Записанный объём — факт своего дня (и своей недели), поэтому такая строка
    остаётся на месте, но больше не считается незакрытой.
    """
    if task.volume_done is None:
        db.delete(task)
        return
    task.dismissed = True
    task.remind_lead_min = None
    sync_task_reminder(db, task.user_id, task)


def carry_over_unfinished(db: Session, user: Any, day: date) -> dict[str, Any]:
    """Перенести все незакрытые задачи дня в конец следующего, одним коммитом."""
    target = day + timedelta(days=1)
    lock_day_plan(db, user.id, day)
    lock_day_plan(db, user.id, target)

    tasks: list[Any] = (
        db.query(DayTask)
        .filter(
            DayTask.user_id == user.id,
            DayTask.day == day,
            DayTask.status == 0,
            DayTask.dismissed.isnot(True),
        )
        .order_by(DayTask.order_index.asc(), DayTask.id.asc())
        .all()
    )
    if not tasks:
        return {"moved": 0, "target": target.isoformat()}

    next_order = next_order_index(db, user.id, target)
    moved = 0
    skipped = 0
    for task in tasks:
        # Недельная задача уже стоит на завтрашней дате по расписанию — не плодим
        # дубль: просто убираем сегодняшний незакрытый инстанс.
        existing = _pending_week_instance(db, task, target)
        if existing is not None:
            planned_before = planned_remind_at(existing)
            existing.dismissed = False
            _keep_moved_edits(db, existing, task)
            db.flush()
            sync_task_reminder(db, user.id, existing, planned_before)
            _remove_moved_source(db, task)
            skipped += 1
            continue

        new_task = _moved_task_row(task, target, next_order)
        next_order += 1
        db.add(new_task)
        db.flush()
        sync_task_reminder(db, user.id, new_task)
        _remove_moved_source(db, task)
        moved += 1

    db.flush()
    validate_timeline_limit(db, user, target)
    db.commit()
    return {"moved": moved, "skipped": skipped, "target": target.isoformat()}


def _overdue_days_moving_along(db: Session, task: Any, today: date) -> list[Any]:
    """Остальные прошлые незакрытые дни недельной задачи, которые переносятся вместе с task.

    Просроченная обычная задача показана одной карточкой за все прошлые
    дни, поэтому они уходят вместе. Дни повторяющейся независимы.
    """
    if task.source_week_task_id is None:
        return []
    week_task: Any = (
        db.query(WeekTask)
        .filter(WeekTask.id == task.source_week_task_id, WeekTask.user_id == task.user_id)
        .first()
    )
    if week_task is not None and week_task.task_type == "recurring":
        return []
    return (
        db.query(DayTask)
        .filter(
            DayTask.user_id == task.user_id,
            DayTask.source_week_task_id == task.source_week_task_id,
            DayTask.id != task.id,
            DayTask.day < today,
            DayTask.status == 0,
        )
        .all()
    )


def reschedule_task(db: Session, user: Any, task_id: int, new_date: date) -> TaskOut:
    today = date.today()
    if new_date < today:
        raise HTTPException(400, "Новая дата не может быть в прошлом")

    lock_user_plan(db, user.id)
    task = get_own_task(db, user.id, task_id)
    if new_date == task.day:
        return _task_to_out(task)

    lock_day_plan(db, user.id, task.day)
    lock_day_plan(db, user.id, new_date)

    moved_rows = [task, *_overdue_days_moving_along(db, task, today)]
    new_task = _pending_week_instance(db, task, new_date)
    planned_before = None
    if new_task is None:
        new_task = _moved_task_row(task, new_date, next_order_index(db, user.id, new_date))
        db.add(new_task)
    else:
        planned_before = planned_remind_at(new_task)
        new_task.dismissed = False
        _keep_moved_edits(db, new_task, task)

    for row in moved_rows:
        _remove_moved_source(db, row)

    db.flush()
    validate_timeline_limit(db, user, new_date)
    sync_task_reminder(db, user.id, new_task, planned_before)
    db.commit()
    db.refresh(new_task)

    return _task_to_out(new_task)
