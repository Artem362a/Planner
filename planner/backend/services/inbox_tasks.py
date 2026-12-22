"""Входящие: список, правка и назначение в план дня или недели."""
from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from db import DayTask, InboxTask, WeekTask
from schedule_sync import lock_day_plan, lock_user_plan
from schemas import InboxTaskIn, InboxTaskOut, InboxTaskUpdateIn, TaskOut, WeekTaskOut
from serializers import _task_to_out, _week_task_model_to_out
from services.day_plan import next_order_index
from task_progress import date_range


def _inbox_to_out(task: Any) -> InboxTaskOut:
    return InboxTaskOut(
        id=task.id,
        title=task.title,
        description=task.description,
        priority=task.priority or "medium",
        category=task.category,
        subtasks=task.subtasks or [],
        created_at=task.created_at.isoformat() + "Z",
        assigned_at=(task.assigned_at.isoformat() + "Z") if task.assigned_at else None,
        completed_at=(task.completed_at.isoformat() + "Z") if task.completed_at else None,
    )


def _get_own_inbox_task(db: Session, user_id: int, task_id: int) -> Any:
    task = (
        db.query(InboxTask)
        .filter(InboxTask.id == task_id, InboxTask.user_id == user_id)
        .first()
    )
    if task is None:
        raise HTTPException(404, "Inbox task not found")
    return task


def list_inbox(db: Session, user: Any) -> list[InboxTaskOut]:
    rows = (
        db.query(InboxTask)
        .filter(InboxTask.user_id == user.id)
        .order_by(InboxTask.created_at.desc())
        .all()
    )
    return [_inbox_to_out(row) for row in rows]


def create_inbox_task(db: Session, user: Any, body: InboxTaskIn) -> InboxTaskOut:
    task = InboxTask(
        user_id=user.id,
        title=body.title.strip(),
        description=body.description.strip() if body.description else None,
        priority=body.priority,
        category=body.category,
        subtasks=[s.dict() for s in body.subtasks] if body.subtasks else [],
        created_at=datetime.utcnow(),
    )
    db.add(task)
    db.commit()
    db.refresh(task)
    return _inbox_to_out(task)


def update_inbox_task(
    db: Session, user: Any, task_id: int, body: InboxTaskUpdateIn
) -> InboxTaskOut:
    task = _get_own_inbox_task(db, user.id, task_id)
    if body.title is not None:
        task.title = body.title.strip()
    if body.description is not None:
        task.description = body.description.strip() or None
    if body.priority is not None:
        task.priority = body.priority
    if body.category is not None:
        task.category = body.category or None
    if body.subtasks is not None:
        task.subtasks = [s.dict() for s in body.subtasks]

    db.commit()
    db.refresh(task)
    return _inbox_to_out(task)


def delete_inbox_task(db: Session, user: Any, task_id: int) -> None:
    lock_user_plan(db, user.id)
    task = _get_own_inbox_task(db, user.id, task_id)
    # Scheduled tasks remain in the plan after removing their inbox source.
    db.query(DayTask).filter(
        DayTask.source_inbox_task_id == task_id,
        DayTask.user_id == user.id,
    ).update({"source_inbox_task_id": None}, synchronize_session=False)
    db.delete(task)
    db.commit()


def assign_to_day(db: Session, user: Any, task_id: int, day: date) -> TaskOut:
    lock_user_plan(db, user.id)
    inbox_task = _get_own_inbox_task(db, user.id, task_id)

    lock_day_plan(db, user.id, day)
    day_task: Any = DayTask(
        user_id=user.id,
        day=day,
        title=inbox_task.title,
        start_time=None,
        duration_min=None,
        priority=inbox_task.priority or "medium",
        category=inbox_task.category,
        status=0,
        subtasks=list(inbox_task.subtasks) if inbox_task.subtasks else [],
        order_index=next_order_index(db, user.id, day),
        source_inbox_task_id=inbox_task.id,
    )
    db.add(day_task)
    inbox_task.assigned_at = datetime.utcnow()
    db.commit()
    db.refresh(day_task)

    return _task_to_out(day_task)


def assign_to_week(db: Session, user: Any, task_id: int, week_day: date) -> WeekTaskOut:
    """Поставить задачу на всю неделю, в которую входит week_day."""
    lock_user_plan(db, user.id)
    inbox_task = _get_own_inbox_task(db, user.id, task_id)

    week_start = week_day - timedelta(days=week_day.weekday())
    week_end = week_start + timedelta(days=6)

    max_order = (
        db.query(WeekTask.order_index)
        .filter(
            WeekTask.user_id == user.id,
            WeekTask.start_date >= week_start,
            WeekTask.start_date <= week_end,
        )
        .order_by(WeekTask.order_index.desc())
        .first()
    )

    week_task: Any = WeekTask(
        user_id=user.id,
        name=inbox_task.title,
        start_date=week_start,
        end_date=week_end,
        category=inbox_task.category,
        important=(inbox_task.priority == "high"),
        status=0,
        task_type="normal",
        repeat_days=[],
        volume_value=None,
        subtasks=list(inbox_task.subtasks) if inbox_task.subtasks else [],
        order_index=(max_order[0] + 1) if max_order else 0,
    )
    db.add(week_task)
    db.flush()

    for day in date_range(week_start, week_end):
        db.add(DayTask(
            user_id=user.id,
            day=day,
            title=week_task.name,
            duration_min=None,
            priority="high" if week_task.important else "medium",
            category=week_task.category,
            status=0,
            subtasks=list(week_task.subtasks) if week_task.subtasks else [],
            source_week_task_id=week_task.id,
            source_inbox_task_id=inbox_task.id,
            order_index=next_order_index(db, user.id, day),
        ))

    inbox_task.assigned_at = datetime.utcnow()
    db.commit()
    db.refresh(week_task)

    return _week_task_model_to_out(week_task)
