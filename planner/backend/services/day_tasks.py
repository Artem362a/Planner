"""Задачи дня: список, создание, правка, порядок, удаление и просроченные."""
from __future__ import annotations

from datetime import date
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from db import DayTask, TaskCategory, WeekTask
from overdue import overdue_tasks
from schedule_sync import lock_day_plan, lock_user_plan
from schemas import OverdueTaskOut, SubTask, TaskIn, TaskOut
from serializers import _task_to_out
from services.day_plan import (
    next_order_index,
    parse_clock,
    sync_computed_reminders,
    validate_day_offset,
    validate_timeline_limit,
)
from task_progress import (
    planned_remind_at,
    set_task_status,
    sync_task_progress,
    sync_task_reminder,
)
from volume_progress import day_tasks_to_out, set_day_volume


def get_own_task(db: Session, user_id: int, task_id: int, day: date | None = None) -> Any:
    query = db.query(DayTask).filter(DayTask.id == task_id)
    if day is not None:
        query = query.filter(DayTask.day == day)
    task = query.filter(DayTask.user_id == user_id).first()
    if task is None:
        raise HTTPException(404, "Task not found")
    return task


def list_tasks(db: Session, user: Any, day: date) -> list[TaskOut]:
    tasks = (
        db.query(DayTask)
        .filter(DayTask.user_id == user.id, DayTask.day == day)
        .order_by(DayTask.order_index, DayTask.id)
        .all()
    )
    return day_tasks_to_out(db, user.id, tasks)


def _make_room_before(db: Session, user_id: int, day: date, task_id: int) -> int:
    """Сдвинуть задачу task_id и все следующие, вернуть освободившуюся позицию."""
    before_task: Any = (
        db.query(DayTask)
        .filter(DayTask.id == task_id, DayTask.day == day, DayTask.user_id == user_id)
        .first()
    )
    if before_task is None:
        raise HTTPException(404, "Insert target task not found")

    order_index = before_task.order_index
    tasks_to_shift: list[Any] = (
        db.query(DayTask)
        .filter(
            DayTask.user_id == user_id,
            DayTask.day == day,
            DayTask.order_index >= order_index,
        )
        .all()
    )
    for task in tasks_to_shift:
        task.order_index += 1
    return order_index


def create_task(db: Session, user: Any, day: date, body: TaskIn) -> TaskOut:
    lock_day_plan(db, user.id, day)

    start_time = None
    start_day_offset = 0
    if body.start_time:
        start_time = parse_clock(body.start_time, "start_time")
        start_day_offset = validate_day_offset(int(body.start_day_offset or 0))

    remind_anchor_time = None
    remind_anchor_day_offset = 0
    if body.remind_anchor_time:
        remind_anchor_time = parse_clock(body.remind_anchor_time, "remind_anchor_time")
        remind_anchor_day_offset = validate_day_offset(
            int(body.remind_anchor_day_offset or 0), anchor=True
        )

    if body.insert_before_id is None:
        order_index = next_order_index(db, user.id, day)
    else:
        order_index = _make_room_before(db, user.id, day, body.insert_before_id)

    task: Any = DayTask(
        user_id=user.id,
        day=day,
        title=body.title,
        start_time=start_time,
        start_day_offset=start_day_offset,
        duration_min=body.duration_min,
        priority=body.priority,
        category=body.category,
        status=body.status,
        subtasks=[s.dict() for s in body.subtasks] if body.subtasks else [],
        order_index=order_index,
        remind_lead_min=(
            body.remind_lead_min
            if body.remind_lead_min is not None and body.remind_lead_min >= 0
            else None
        ),
        remind_anchor_time=remind_anchor_time,
        remind_anchor_day_offset=remind_anchor_day_offset,
    )

    db.add(task)
    db.flush()
    validate_timeline_limit(db, user, day)
    sync_task_reminder(db, user.id, task)
    db.commit()
    db.refresh(task)

    return _task_to_out(task)


def _check_own_week_task(db: Session, user_id: int, week_task_id: int) -> None:
    own_week_task = (
        db.query(WeekTask.id)
        .filter(WeekTask.id == week_task_id, WeekTask.user_id == user_id)
        .first()
    )
    if own_week_task is None:
        raise HTTPException(404, "Week task not found")


def _apply_changes(task: Any, body: TaskIn) -> None:
    """Записать присланные поля; None значит «не менять»."""
    if body.title is not None:
        task.title = body.title
    if body.priority is not None:
        task.priority = body.priority
    if body.duration_min is not None:
        task.duration_min = body.duration_min
    if body.start_time is not None:
        if body.start_time == "":
            task.start_time = None
            task.start_day_offset = 0
        else:
            task.start_time = parse_clock(body.start_time, "start_time")
    if body.start_day_offset is not None:
        task.start_day_offset = validate_day_offset(int(body.start_day_offset))
    if body.category is not None:
        task.category = body.category
    if body.status is not None:
        task.status = body.status
    if body.subtasks is not None:
        task.subtasks = [s.dict() for s in body.subtasks]
    if body.source_week_task_id is not None:
        task.source_week_task_id = body.source_week_task_id
    if body.remind_lead_min is not None:
        # Отрицательное значение = снять напоминание.
        task.remind_lead_min = body.remind_lead_min if body.remind_lead_min >= 0 else None
    if body.remind_anchor_time is not None:
        task.remind_anchor_time = parse_clock(body.remind_anchor_time, "remind_anchor_time")
    if body.remind_anchor_day_offset is not None:
        task.remind_anchor_day_offset = validate_day_offset(
            int(body.remind_anchor_day_offset), anchor=True
        )
    if task.start_time is None:
        task.start_day_offset = 0


def update_task(db: Session, user: Any, day: date, task_id: int, body: TaskIn) -> TaskOut:
    lock_user_plan(db, user.id)
    task = get_own_task(db, user.id, task_id, day)
    if body.source_week_task_id is not None and body.source_week_task_id != task.source_week_task_id:
        _check_own_week_task(db, user.id, body.source_week_task_id)

    lock_day_plan(db, user.id, day)
    old_status = task.status
    planned_before = planned_remind_at(task)
    old_subtasks = [SubTask(**s).dict() for s in (task.subtasks or [])]
    old_week_task_id = task.source_week_task_id

    _apply_changes(task, body)

    # Клиенты присылают задачу целиком, поэтому сравниваем с сохранённым: иначе
    # правка старого дня затёрла бы текущий прогресс его снимком подзадач.
    sync_task_progress(
        db,
        user.id,
        task,
        old_status,
        subtasks_changed=(
            list(task.subtasks or []) != old_subtasks
            or task.source_week_task_id != old_week_task_id
        ),
    )

    db.flush()
    validate_timeline_limit(db, user, day)
    sync_task_reminder(db, user.id, task, planned_before)
    db.commit()
    db.refresh(task)

    return day_tasks_to_out(db, user.id, [task])[0]


def set_status(db: Session, user: Any, task_id: int, status: int | None = None) -> int:
    """Поставить задаче status, без него — переключить; вернуть новый статус."""
    lock_user_plan(db, user.id)
    task = get_own_task(db, user.id, task_id)
    if status is None:
        status = 0 if task.status == 1 else 1
    if task.status != status:
        set_task_status(db, user.id, task, status)
        sync_task_reminder(db, user.id, task)
        db.commit()
    return status


def log_volume(db: Session, user: Any, day: date, task_id: int, done: int) -> TaskOut:
    lock_user_plan(db, user.id)
    task = get_own_task(db, user.id, task_id, day)

    lock_day_plan(db, user.id, day)
    planned_before = planned_remind_at(task)
    set_day_volume(db, user.id, task, done)
    sync_task_reminder(db, user.id, task, planned_before)
    db.commit()
    db.refresh(task)
    return day_tasks_to_out(db, user.id, [task])[0]


def reorder_tasks(db: Session, user: Any, day: date, ordered_ids: list[int]) -> None:
    lock_user_plan(db, user.id)
    rows: list[Any] = (
        db.query(DayTask)
        .filter(
            DayTask.user_id == user.id,
            DayTask.day == day,
            DayTask.id.in_(ordered_ids),
        )
        .all()
    )
    if len(rows) != len(ordered_ids):
        raise HTTPException(404, "Some tasks not found")

    lock_day_plan(db, user.id, day)
    tasks_by_id = {task.id: task for task in rows}
    for index, task_id in enumerate(ordered_ids):
        tasks_by_id[task_id].order_index = index

    db.flush()
    validate_timeline_limit(db, user, day)
    sync_computed_reminders(db, user, day)
    db.commit()


def delete_task(db: Session, user: Any, day: date, task_id: int) -> None:
    lock_user_plan(db, user.id)
    task = get_own_task(db, user.id, task_id, day)

    lock_day_plan(db, user.id, day)
    db.delete(task)
    db.commit()


def list_overdue(db: Session, user: Any) -> list[OverdueTaskOut]:
    today = date.today()

    category_colors: dict[str, str] = {}
    categories: list[Any] = db.query(TaskCategory).filter(TaskCategory.user_id == user.id).all()
    for category in categories:
        category_colors[category.key] = category.color
        category_colors[category.title] = category.color  # fallback по title

    return [
        OverdueTaskOut(
            id=task.id,
            title=task.title,
            category=task.category,
            category_color=category_colors.get(task.category) if task.category else None,
            priority=task.priority,
            day=task.day,
            source_week_task_id=task.source_week_task_id,
            week_start_date=week_task.start_date if week_task else None,
            week_end_date=week_task.end_date if week_task else None,
            subtasks=task.subtasks or [],
        )
        for task, week_task in overdue_tasks(db, user.id, today)
    ]


def dismiss_overdue(db: Session, user: Any, task_id: int) -> None:
    today = date.today()

    lock_user_plan(db, user.id)
    task = get_own_task(db, user.id, task_id)
    lock_day_plan(db, user.id, task.day)

    if task.source_week_task_id is not None:
        # Прошлые незакрытые инстансы этой недельной задачи — тоже скрываем.
        db.query(DayTask).filter(
            DayTask.user_id == user.id,
            DayTask.source_week_task_id == task.source_week_task_id,
            DayTask.day < today,
            DayTask.status == 0,
        ).update({"dismissed": True}, synchronize_session=False)

    # Саму задачу помечаем всегда (в т.ч. сегодняшний инстанс недельной —
    # прошлая ветка его не покрывала, «Игнорировать» был no-op).
    task.dismissed = True

    db.commit()
