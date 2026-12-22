from __future__ import annotations

from datetime import date, timedelta
from datetime import time as _time
from typing import Any, List, cast

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from db import (
    DaySettings,
    DayTask,
    TaskCategory,
    User,
    WeekTask,
)
from dependencies import get_current_user, get_db
from schedule_sync import lock_day_plan, lock_user_plan
from task_progress import planned_remind_at, sync_task_progress, sync_task_reminder
from volume_progress import day_tasks_to_out, set_day_volume
from schemas import *
from serializers import *

router = APIRouter()

MAX_PLAN_SPAN_MIN = 48 * 60


def _clock_to_minutes(value: _time) -> int:
    return value.hour * 60 + value.minute


def _parse_clock(value: str, field_name: str) -> _time:
    try:
        parts = value.split(":")
        return _time(hour=int(parts[0]), minute=int(parts[1]))
    except (ValueError, IndexError):
        raise HTTPException(400, f"Bad {field_name} format, use HH:MM")


def _validate_day_offset(value: int, *, anchor: bool = False) -> int:
    upper = 2 if anchor else 1
    if value < 0 or value > upper:
        raise HTTPException(400, f"day offset must be between 0 and {upper}")
    return value


def _day_start_for_limit(db: Session, user: Any, d: date) -> _time:
    settings = (
        db.query(DaySettings)
        .filter(DaySettings.user_id == user.id, DaySettings.day == d)
        .order_by(DaySettings.id.asc())
        .first()
    )
    if settings is not None:
        return cast(Any, settings).start_time
    if d > date.today():
        return getattr(user, "default_day_start_time", None) or _time(6, 0)
    return _time(6, 0)


def _validate_day_timeline_limit(db: Session, user: Any, d: date) -> None:
    """Reject a logical day only when it extends beyond 48h from its start."""
    day_start_min = _clock_to_minutes(_day_start_for_limit(db, user, d))
    cursor = day_start_min
    hard_end = day_start_min + MAX_PLAN_SPAN_MIN
    rows = (
        db.query(DayTask)
        .filter(DayTask.user_id == user.id, DayTask.day == d)
        .order_by(DayTask.order_index.asc(), DayTask.id.asc())
        .all()
    )

    for raw in rows:
        task = cast(Any, raw)
        duration = int(task.duration_min or 0)
        if duration < 0 or duration > MAX_PLAN_SPAN_MIN:
            raise HTTPException(400, "Task duration must be between 0 and 48 hours.")

        if task.start_time is not None:
            day_offset = _validate_day_offset(int(getattr(task, "start_day_offset", 0) or 0))
            cursor = day_offset * 1440 + _clock_to_minutes(task.start_time)

        task_end = cursor + duration
        if cursor > hard_end or task_end > hard_end:
            raise HTTPException(
                400,
                "План не может продолжаться более 48 часов от начала дня.",
            )
        cursor = task_end


def _sync_computed_day_reminders(db: Session, user: Any, d: date) -> None:
    """Re-anchor duration-mode reminders to the current day timeline."""
    cursor = _clock_to_minutes(_day_start_for_limit(db, user, d))
    rows = (
        db.query(DayTask)
        .filter(DayTask.user_id == user.id, DayTask.day == d)
        .order_by(DayTask.order_index.asc(), DayTask.id.asc())
        .all()
    )

    for raw in rows:
        task = cast(Any, raw)
        planned_before = planned_remind_at(task)
        if task.start_time is not None:
            cursor = (
                int(getattr(task, "start_day_offset", 0) or 0) * 1440
                + _clock_to_minutes(task.start_time)
            )
        elif getattr(task, "remind_lead_min", None) is not None:
            anchor_minutes = cursor % 1440
            task.remind_anchor_time = _time(
                anchor_minutes // 60, anchor_minutes % 60
            )
            task.remind_anchor_day_offset = cursor // 1440

        sync_task_reminder(db, user.id, task, planned_before)
        cursor += int(task.duration_min or 0)


@router.get("/day/{day}", response_model=List[TaskOut])
def get_day(
    day: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    try:
        d = date.fromisoformat(day)
    except ValueError:
        raise HTTPException(400, "Bad date format, use YYYY-MM-DD")

    tasks = (
        db.query(DayTask)
        .filter(
            DayTask.user_id == current_user_row.id,
            DayTask.day == d,
        )
        .order_by(DayTask.order_index, DayTask.id)
        .all()
    )

    return day_tasks_to_out(db, current_user_row.id, tasks)


@router.get("/day/{day}/settings")
def get_day_settings(
    day: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    try:
        d = date.fromisoformat(day)
    except ValueError:
        raise HTTPException(400, "Bad date format, use YYYY-MM-DD")

    settings = (
        db.query(DaySettings)
        .filter(
            DaySettings.user_id == current_user_row.id,
            DaySettings.day == d,
        )
        .order_by(DaySettings.id.asc())
        .first()
    )

    if settings is None:
        today = date.today()
        if d > today:
            user_default = getattr(current_user_row, "default_day_start_time", None)
            default_str = user_default.strftime("%H:%M") if user_default else "06:00"
        else:
            default_str = "06:00"
        return {"day": d, "start_time": default_str}

    settings_row = cast(DaySettingsRow, settings)
    return {
        "day": settings_row.day,
        "start_time": settings_row.start_time.strftime("%H:%M"),
    }


@router.put("/day/{day}/settings")
def save_day_settings(
    day: str,
    body: DaySettingsIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    try:
        d = date.fromisoformat(day)
    except ValueError:
        raise HTTPException(400, "Bad date format, use YYYY-MM-DD")

    try:
        parts = body.start_time.split(":")
        hh, mm = int(parts[0]), int(parts[1])
        parsed_time = _time(hour=hh, minute=mm)
    except Exception:
        raise HTTPException(400, "Bad time format, use HH:MM")

    lock_user_plan(db, current_user_row.id)
    settings = (
        db.query(DaySettings)
        .filter(
            DaySettings.user_id == current_user_row.id,
            DaySettings.day == d,
        )
        .order_by(DaySettings.id.asc())
        .first()
    )

    if settings is None:
        new_settings = DaySettings(
            user_id=current_user_row.id,
            day=d,
            start_time=parsed_time,
            plan_locked=True,
        )
        db.add(new_settings)
    else:
        settings_row = cast(DaySettingsRow, settings)
        settings_row.start_time = parsed_time
        settings_row.plan_locked = True

    db.flush()
    _validate_day_timeline_limit(db, current_user_row, d)
    db.commit()
    return {"ok": True, "start_time": body.start_time}


@router.post("/day/{day}/tasks", response_model=TaskOut)
def create_task(
    day: str,
    body: TaskIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    try:
        d = date.fromisoformat(day)
    except ValueError:
        raise HTTPException(400, "Bad date format, use YYYY-MM-DD")

    lock_day_plan(db, current_user_row.id, d)

    start_time = None
    start_day_offset = 0
    if body.start_time:
        start_time = _parse_clock(body.start_time, "start_time")
        start_day_offset = _validate_day_offset(int(body.start_day_offset or 0))

    remind_anchor_time = None
    remind_anchor_day_offset = 0
    if body.remind_anchor_time:
        remind_anchor_time = _parse_clock(body.remind_anchor_time, "remind_anchor_time")
        remind_anchor_day_offset = _validate_day_offset(
            int(body.remind_anchor_day_offset or 0), anchor=True
        )

    subtasks_payload = [s.dict() for s in body.subtasks] if body.subtasks else []
    insert_before_id = body.insert_before_id
    new_order_index = 0

    if insert_before_id is None:
        max_order = (
            db.query(DayTask.order_index)
            .filter(
                DayTask.user_id == current_user_row.id,
                DayTask.day == d,
            )
            .order_by(DayTask.order_index.desc())
            .first()
        )
        new_order_index = (max_order[0] + 1) if max_order else 0
    else:
        before_task = (
            db.query(DayTask)
            .filter(
                DayTask.id == insert_before_id,
                DayTask.day == d,
                DayTask.user_id == current_user_row.id,
            )
            .first()
        )

        if before_task is None:
            raise HTTPException(404, "Insert target task not found")

        before_task_row = cast(DayTaskRow, before_task)
        new_order_index = before_task_row.order_index

        tasks_to_shift = (
            db.query(DayTask)
            .filter(
                DayTask.user_id == current_user_row.id,
                DayTask.day == d,
                DayTask.order_index >= new_order_index,
            )
            .all()
        )

        for existing_task in tasks_to_shift:
            existing_task_row = cast(DayTaskRow, existing_task)
            existing_task_row.order_index += 1

    task = DayTask(
        user_id=current_user_row.id,
        day=d,
        title=body.title,
        start_time=start_time,
        start_day_offset=start_day_offset,
        duration_min=body.duration_min,
        priority=body.priority,
        category=body.category,
        status=body.status,
        subtasks=subtasks_payload,
        order_index=new_order_index,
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
    _validate_day_timeline_limit(db, current_user_row, d)
    sync_task_reminder(db, current_user_row.id, cast(Any, task))
    db.commit()
    db.refresh(task)

    return _task_to_out(cast(DayTaskRow, task))


@router.patch("/day/{day}/tasks/{task_id}", response_model=TaskOut)
def update_task(
    day: str,
    task_id: int,
    body: TaskIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    try:
        d = date.fromisoformat(day)
    except ValueError:
        raise HTTPException(400, "Bad date format, use YYYY-MM-DD")

    lock_user_plan(db, current_user_row.id)
    db_task = (
        db.query(DayTask)
        .filter(
            DayTask.id == task_id,
            DayTask.day == d,
            DayTask.user_id == current_user_row.id,
        )
        .first()
    )

    if db_task is None:
        raise HTTPException(404, "Task not found")

    task = cast(DayTaskRow, db_task)
    if body.source_week_task_id is not None and body.source_week_task_id != task.source_week_task_id:
        own_week_task = (
            db.query(WeekTask.id)
            .filter(
                WeekTask.id == body.source_week_task_id,
                WeekTask.user_id == current_user_row.id,
            )
            .first()
        )
        if own_week_task is None:
            raise HTTPException(404, "Week task not found")

    lock_day_plan(db, current_user_row.id, d)
    old_status = task.status
    planned_before = planned_remind_at(task)
    old_subtasks = [SubTask(**s).dict() for s in (task.subtasks or [])]
    old_week_task_id = task.source_week_task_id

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
            task.start_time = _parse_clock(body.start_time, "start_time")
    if body.start_day_offset is not None:
        task.start_day_offset = _validate_day_offset(int(body.start_day_offset))
    if body.category is not None:
        task.category = body.category
    if body.status is not None:
        task.status = body.status
    if body.subtasks is not None:
        task.subtasks = [s.dict() for s in body.subtasks]
    if body.source_week_task_id is not None:
        task.source_week_task_id = body.source_week_task_id
    if body.remind_lead_min is not None:
        # Отрицательное значение = снять напоминание (None в PATCH значит «не менять»).
        task.remind_lead_min = body.remind_lead_min if body.remind_lead_min >= 0 else None
    if body.remind_anchor_time is not None:
        task.remind_anchor_time = _parse_clock(body.remind_anchor_time, "remind_anchor_time")
    if body.remind_anchor_day_offset is not None:
        task.remind_anchor_day_offset = _validate_day_offset(
            int(body.remind_anchor_day_offset), anchor=True
        )
    if task.start_time is None:
        task.start_day_offset = 0

    # Клиенты присылают задачу целиком, поэтому сравниваем с сохранённым: иначе
    # правка старого дня затёрла бы текущий прогресс его снимком подзадач.
    sync_task_progress(
        db,
        current_user_row.id,
        task,
        old_status,
        subtasks_changed=(
            list(task.subtasks or []) != old_subtasks
            or task.source_week_task_id != old_week_task_id
        ),
    )

    db.flush()
    _validate_day_timeline_limit(db, current_user_row, d)
    sync_task_reminder(db, current_user_row.id, cast(Any, task), planned_before)
    db.commit()
    db.refresh(db_task)

    return day_tasks_to_out(db, current_user_row.id, [db_task])[0]


@router.put("/day/{day}/tasks/{task_id}/volume", response_model=TaskOut)
def log_task_volume(
    day: str,
    task_id: int,
    body: VolumeLogIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Сколько сделано в этот день по объёмной задаче недели.

    Значение за день абсолютное (повторная отправка не удваивает прогресс).
    При достижении цели задача закрывается обычным каскадом.
    """
    current_user_row = cast(Any, current_user)
    try:
        d = date.fromisoformat(day)
    except ValueError:
        raise HTTPException(400, "Bad date format, use YYYY-MM-DD")

    lock_user_plan(db, current_user_row.id)
    db_task = (
        db.query(DayTask)
        .filter(DayTask.id == task_id, DayTask.day == d, DayTask.user_id == current_user_row.id)
        .first()
    )
    if db_task is None:
        raise HTTPException(404, "Task not found")

    lock_day_plan(db, current_user_row.id, d)
    planned_before = planned_remind_at(db_task)
    set_day_volume(db, current_user_row.id, db_task, body.done)
    sync_task_reminder(db, current_user_row.id, cast(Any, db_task), planned_before)
    db.commit()
    db.refresh(db_task)
    return day_tasks_to_out(db, current_user_row.id, [db_task])[0]


@router.post("/day/{day}/reorder")
def reorder_day_tasks(
    day: str,
    body: DayTaskReorderIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    try:
        d = date.fromisoformat(day)
    except ValueError:
        raise HTTPException(400, "Bad date format, use YYYY-MM-DD")

    lock_user_plan(db, current_user_row.id)
    db_rows = (
        db.query(DayTask)
        .filter(
            DayTask.user_id == current_user_row.id,
            DayTask.day == d,
            DayTask.id.in_(body.ordered_ids),
        )
        .all()
    )

    if len(db_rows) != len(body.ordered_ids):
        raise HTTPException(404, "Some tasks not found")

    lock_day_plan(db, current_user_row.id, d)
    rows = [cast(DayTaskRow, row) for row in db_rows]
    task_map: dict[int, DayTaskRow] = {task.id: task for task in rows}

    for index, task_id in enumerate(body.ordered_ids):
        task_map[task_id].order_index = index

    db.flush()
    _validate_day_timeline_limit(db, current_user_row, d)
    _sync_computed_day_reminders(db, current_user_row, d)
    db.commit()
    return {"ok": True}


@router.delete("/day/{day}/tasks/{task_id}")
def delete_task(
    day: str,
    task_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    try:
        d = date.fromisoformat(day)
    except ValueError:
        raise HTTPException(400, "Bad date format, use YYYY-MM-DD")

    lock_user_plan(db, current_user_row.id)
    task = (
        db.query(DayTask)
        .filter(
            DayTask.id == task_id,
            DayTask.day == d,
            DayTask.user_id == current_user_row.id,
        )
        .first()
    )
    if not task:
        raise HTTPException(404, "Task not found")

    lock_day_plan(db, current_user_row.id, d)
    db.delete(task)
    db.commit()
    return {"ok": True}


@router.get("/day-tasks/overdue", response_model=list[OverdueTaskOut])
def get_overdue_tasks(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    today = date.today()
    current_user_row = cast(Any, current_user)

    # Загружаем цвета категорий пользователя один раз
    cat_rows = db.query(TaskCategory).filter(TaskCategory.user_id == current_user_row.id).all()
    cat_color_map: dict[str, str] = {}
    for c in cat_rows:
        cr = cast(Any, c)
        cat_color_map[cr.key] = cr.color
        cat_color_map[cr.title] = cr.color  # fallback по title

    pending_past = (
        db.query(DayTask)
        .filter(
            DayTask.user_id == current_user_row.id,
            DayTask.day < today,
            DayTask.status == 0,
            DayTask.dismissed.isnot(True),
        )
        .order_by(DayTask.day.asc(), DayTask.order_index.asc())
        .all()
    )

    origin_days = {cast(Any, row).day for row in pending_past}
    # Все дни прошедшие, поэтому без своих настроек день начинается в 06:00.
    cursors = dict.fromkeys(origin_days, _clock_to_minutes(_time(6, 0)))
    for day, start_time in (
        db.query(DaySettings.day, DaySettings.start_time)
        .filter(DaySettings.user_id == current_user_row.id, DaySettings.day.in_(origin_days))
        .order_by(DaySettings.id.desc())
    ):
        cursors[day] = _clock_to_minutes(start_time)

    actual_task_days: dict[int, date] = {}
    for raw_day_task in (
        db.query(DayTask)
        .filter(DayTask.user_id == current_user_row.id, DayTask.day.in_(origin_days))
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
            WeekTask.user_id == current_user_row.id,
            WeekTask.id.in_({cast(Any, t).source_week_task_id for t in pending_past} - {None}),
        )
    }

    result = []
    seen_week_task_ids: set[int] = set()

    for task in pending_past:
        t = cast(Any, task)
        # A task kept in yesterday's logical plan but scheduled after midnight
        # belongs to today's real calendar time and is not overdue yet.
        actual_day = actual_task_days.get(t.id, t.day)
        if actual_day >= today:
            continue
        cat_color = cat_color_map.get(t.category) if t.category else None

        if t.source_week_task_id is not None:
            if t.source_week_task_id in seen_week_task_ids:
                continue

            week_task = week_tasks.get(t.source_week_task_id)
            if week_task is None:
                continue

            wt = cast(Any, week_task)
            if wt.end_date >= today:
                continue
            if wt.status == 1 and wt.task_type != "recurring":
                continue

            seen_week_task_ids.add(t.source_week_task_id)
            result.append(OverdueTaskOut(
                id=t.id,
                title=t.title,
                category=t.category,
                category_color=cat_color,
                priority=t.priority,
                day=t.day,
                source_week_task_id=t.source_week_task_id,
                week_start_date=wt.start_date,
                week_end_date=wt.end_date,
                subtasks=t.subtasks or [],
            ))
        else:
            result.append(OverdueTaskOut(
                id=t.id,
                title=t.title,
                category=t.category,
                category_color=cat_color,
                priority=t.priority,
                day=t.day,
                subtasks=t.subtasks or [],
            ))

    return result


@router.delete("/day-tasks/{task_id}/dismiss")
def dismiss_overdue_task(
    task_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    today = date.today()
    current_user_row = cast(Any, current_user)

    lock_user_plan(db, current_user_row.id)
    task = (
        db.query(DayTask)
        .filter(
            DayTask.id == task_id,
            DayTask.user_id == current_user_row.id,
        )
        .first()
    )
    if task is None:
        raise HTTPException(404, "Task not found")

    t = cast(Any, task)
    lock_day_plan(db, current_user_row.id, t.day)

    if t.source_week_task_id is not None:
        # Прошлые незакрытые инстансы этой недельной задачи — тоже скрываем.
        db.query(DayTask).filter(
            DayTask.user_id == current_user_row.id,
            DayTask.source_week_task_id == t.source_week_task_id,
            DayTask.day < today,
            DayTask.status == 0,
        ).update({"dismissed": True}, synchronize_session=False)

    # Саму задачу помечаем всегда (в т.ч. сегодняшний инстанс недельной —
    # прошлая ветка его не покрывала, «Игнорировать» был no-op).
    t.dismissed = True

    db.commit()
    return {"ok": True}


def _pending_week_instance(
    db: Session,
    user_id: int,
    source_week_task_id: int,
    target_date: date,
    exclude_id: int | None = None,
):
    """Незакрытый инстанс той же недельной задачи на target_date (кроме exclude_id).

    Выполненный не подходит: переносимая задача пропала бы вместе с ним.
    """
    q = db.query(DayTask).filter(
        DayTask.user_id == user_id,
        DayTask.source_week_task_id == source_week_task_id,
        DayTask.day == target_date,
        DayTask.status == 0,
    )
    if exclude_id is not None:
        q = q.filter(DayTask.id != exclude_id)
    return q.order_by(DayTask.id.asc()).first()


def _moved_task_row(user_id: int, t: Any, new_date: date, order_index: int) -> DayTask:
    """Копия задачи на новую дату: сохраняем содержимое, статус сбрасываем в 0.

    Общая заготовка для переноса одной задачи (reschedule) и массового
    переноса незакрытых на следующий день (carry-over).
    """
    return DayTask(
        user_id=user_id,
        day=new_date,
        title=t.title,
        duration_min=t.duration_min,
        start_time=t.start_time,
        # Moving a +1-day task to that calendar date should keep its actual
        # clock time instead of shifting it by yet another day.
        start_day_offset=0,
        priority=t.priority,
        category=t.category,
        status=0,
        subtasks=list(t.subtasks) if t.subtasks else [],
        order_index=order_index,
        # Сохраняем связь с источником при переносе: иначе выполнение
        # перенесённой задачи не отметило бы исходное входящее/недельную задачу.
        source_inbox_task_id=getattr(t, "source_inbox_task_id", None),
        source_week_task_id=t.source_week_task_id,
        remind_lead_min=getattr(t, "remind_lead_min", None),
        remind_anchor_time=getattr(t, "remind_anchor_time", None),
        remind_anchor_day_offset=0,
    )


def _keep_moved_edits(db: Session, target: Any, t: Any) -> None:
    """Перенести правки задачи t на экземпляр, который уже стоит на новой дате.

    Если пользователь успел настроить и его, он остаётся как есть.
    """
    week_task = cast(Any, db.get(WeekTask, t.source_week_task_id))
    untouched = (
        target.title == week_task.name
        and target.category == week_task.category
        and target.start_time is None
        and target.duration_min is None
        and target.remind_lead_min is None
        # Подзадачи обычной задачи общие для всех её дней.
        and (target.subtasks or []) in (week_task.subtasks or [], t.subtasks or [])
    )
    if not untouched:
        return

    moved = cast(Any, _moved_task_row(target.user_id, t, target.day, target.order_index))
    for field in (
        "title", "category", "start_time", "start_day_offset", "duration_min", "subtasks",
        "remind_lead_min", "remind_anchor_time", "remind_anchor_day_offset",
    ):
        setattr(target, field, getattr(moved, field))
    # Приоритет по умолчанию — не правка: он не должен сбросить заданный на новой дате.
    if t.priority != ("high" if week_task.important else "medium"):
        target.priority = t.priority


def _remove_moved_source(db: Session, user_id: int, t: Any) -> None:
    """Убрать экземпляр, который переехал на другой день.

    Записанный объём — факт своего дня (и своей недели), поэтому такая строка
    остаётся на месте, но больше не считается незакрытой.
    """
    if t.volume_done is None:
        db.delete(t)
        return
    t.dismissed = True
    t.remind_lead_min = None
    sync_task_reminder(db, user_id, t)


@router.post("/day/{day}/carry-over")
def carry_over_unfinished(
    day: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Перенести все незакрытые задачи дня на следующий день.

    Задачи со статусом «не выполнено» переезжают на day+1 (в конец списка),
    выполненные остаются на месте. Один коммит на всю пачку.
    """
    current_user_row = cast(Any, current_user)

    try:
        src_day = date.fromisoformat(day)
    except ValueError:
        raise HTTPException(400, "Bad date format, use YYYY-MM-DD")

    target = src_day + timedelta(days=1)
    lock_day_plan(db, current_user_row.id, src_day)
    lock_day_plan(db, current_user_row.id, target)

    tasks = (
        db.query(DayTask)
        .filter(
            DayTask.user_id == current_user_row.id,
            DayTask.day == src_day,
            DayTask.status == 0,
            DayTask.dismissed.isnot(True),
        )
        .order_by(DayTask.order_index.asc(), DayTask.id.asc())
        .all()
    )

    if not tasks:
        return {"moved": 0, "target": target.isoformat()}

    max_order = (
        db.query(DayTask.order_index)
        .filter(DayTask.user_id == current_user_row.id, DayTask.day == target)
        .order_by(DayTask.order_index.desc())
        .first()
    )
    next_order = (max_order[0] + 1) if max_order else 0

    moved = 0
    skipped = 0
    for task in tasks:
        t = cast(Any, task)
        # Недельная задача уже стоит на завтрашней дате по расписанию — не плодим
        # дубль: просто убираем сегодняшний незакрытый инстанс.
        existing = (
            _pending_week_instance(
                db, current_user_row.id, t.source_week_task_id, target, exclude_id=t.id
            )
            if t.source_week_task_id is not None
            else None
        )
        if existing is not None:
            existing.dismissed = False
            _keep_moved_edits(db, existing, t)
            db.flush()
            sync_task_reminder(db, current_user_row.id, existing)
            _remove_moved_source(db, current_user_row.id, t)
            skipped += 1
            continue

        new_task = _moved_task_row(current_user_row.id, t, target, next_order)
        next_order += 1
        db.add(new_task)
        db.flush()
        sync_task_reminder(db, current_user_row.id, cast(Any, new_task))
        _remove_moved_source(db, current_user_row.id, t)
        moved += 1

    db.flush()
    _validate_day_timeline_limit(db, current_user_row, target)
    db.commit()
    return {"moved": moved, "skipped": skipped, "target": target.isoformat()}


@router.post("/day-tasks/{task_id}/reschedule", response_model=TaskOut)
def reschedule_task(
    task_id: int,
    body: RescheduleIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    today = date.today()
    current_user_row = cast(Any, current_user)

    if body.new_date < today:
        raise HTTPException(400, "Новая дата не может быть в прошлом")

    lock_user_plan(db, current_user_row.id)
    task = (
        db.query(DayTask)
        .filter(
            DayTask.id == task_id,
            DayTask.user_id == current_user_row.id,
        )
        .first()
    )
    if task is None:
        raise HTTPException(404, "Task not found")

    t = cast(Any, task)
    if body.new_date == t.day:
        return _task_to_out(cast(DayTaskRow, task))

    lock_day_plan(db, current_user_row.id, t.day)
    lock_day_plan(db, current_user_row.id, body.new_date)

    moved_rows = [t]
    new_task: Any = None
    if t.source_week_task_id is not None:
        week_task = (
            db.query(WeekTask)
            .filter(
                WeekTask.id == t.source_week_task_id,
                WeekTask.user_id == current_user_row.id,
            )
            .first()
        )
        # Просроченная обычная задача показана одной карточкой за все прошлые
        # дни, поэтому они уходят вместе. Дни повторяющейся независимы.
        if week_task is None or cast(Any, week_task).task_type != "recurring":
            moved_rows += (
                db.query(DayTask)
                .filter(
                    DayTask.user_id == current_user_row.id,
                    DayTask.source_week_task_id == t.source_week_task_id,
                    DayTask.id != t.id,
                    DayTask.day < today,
                    DayTask.status == 0,
                )
                .all()
            )
        new_task = _pending_week_instance(
            db, current_user_row.id, t.source_week_task_id, body.new_date, exclude_id=t.id
        )

    if new_task is None:
        max_order = (
            db.query(DayTask.order_index)
            .filter(DayTask.user_id == current_user_row.id, DayTask.day == body.new_date)
            .order_by(DayTask.order_index.desc())
            .first()
        )
        new_task = _moved_task_row(
            current_user_row.id,
            t,
            body.new_date,
            (max_order[0] + 1) if max_order else 0,
        )
        db.add(new_task)
    else:
        new_task.dismissed = False
        _keep_moved_edits(db, new_task, t)

    for row in moved_rows:
        _remove_moved_source(db, current_user_row.id, row)

    db.flush()
    _validate_day_timeline_limit(db, current_user_row, body.new_date)
    sync_task_reminder(db, current_user_row.id, cast(Any, new_task))
    db.commit()
    db.refresh(new_task)

    return _task_to_out(cast(DayTaskRow, new_task))


@router.get("/week-import-candidates/{day}", response_model=list[WeekImportCandidateOut])
def get_week_import_candidates(
    day: str,
    days_ahead: int = 2,
    days_back: int = 7,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    try:
        base_day = date.fromisoformat(day)
    except ValueError:
        raise HTTPException(400, "Bad date format, use YYYY-MM-DD")

    days_ahead = max(0, min(days_ahead, 7))
    days_back = max(0, min(days_back, 30))

    upcoming_days = []
    for offset in range(0, days_ahead + 1):
        upcoming_days.append(base_day + timedelta(days=offset))

    overdue_window_start = base_day - timedelta(days=days_back)

    week_rows = (
        db.query(WeekTask)
        .filter(
            WeekTask.user_id == current_user_row.id,
            WeekTask.status != 1,
        )
        .order_by(
            WeekTask.important.desc(),
            WeekTask.order_index.asc(),
            WeekTask.id.asc(),
        )
        .all()
    )

    upcoming_candidates: list[WeekImportCandidateOut] = []
    overdue_candidates: list[WeekImportCandidateOut] = []

    seen_upcoming_keys: set[tuple[Any, ...]] = set()
    seen_overdue_keys: set[tuple[Any, ...]] = set()

    for target_day in upcoming_days:
        existing_rows = (
            db.query(DayTask)
            .filter(
                DayTask.user_id == current_user_row.id,
                DayTask.day == target_day,
            )
            .all()
        )

        existing_pairs = {
            (
                cast(DayTaskRow, row).title.strip().lower(),
                cast(DayTaskRow, row).category,
            )
            for row in existing_rows
        }

        for raw_row in week_rows:
            row = cast(WeekTaskRow, raw_row)

            if not _is_week_task_available_on_day(row, target_day):
                continue

            normalized_title = row.name.strip().lower()
            pair = (normalized_title, row.category)

            if pair in existing_pairs:
                continue

            if (row.task_type or "").strip() == "recurring":
                dedupe_key = (
                    normalized_title,
                    row.category,
                    target_day.isoformat(),
                    "recurring",
                )
            else:
                dedupe_key = (
                    normalized_title,
                    row.category,
                    row.start_date.isoformat(),
                    row.end_date.isoformat(),
                    "range",
                )

            if dedupe_key in seen_upcoming_keys:
                continue

            seen_upcoming_keys.add(dedupe_key)
            upcoming_candidates.append(
                _week_task_to_import_candidate(
                    row,
                    target_day,
                    is_overdue=False,
                )
            )

    # Невыполненные: не recurring, уже закончились, но закончились не раньше чем 7 дней назад
    existing_today_rows = (
        db.query(DayTask)
        .filter(
            DayTask.user_id == current_user_row.id,
            DayTask.day == base_day,
        )
        .all()
    )

    existing_today_pairs = {
        (
            cast(DayTaskRow, row).title.strip().lower(),
            cast(DayTaskRow, row).category,
        )
        for row in existing_today_rows
    }

    for raw_row in week_rows:
        row = cast(WeekTaskRow, raw_row)

        if (row.task_type or "").strip() == "recurring":
            continue

        if row.end_date >= base_day:
            continue

        if row.end_date < overdue_window_start:
            continue

        normalized_title = row.name.strip().lower()
        pair = (normalized_title, row.category)

        if pair in existing_today_pairs:
            continue

        dedupe_key = (
            normalized_title,
            row.category,
            row.start_date.isoformat(),
            row.end_date.isoformat(),
            "overdue",
        )

        if dedupe_key in seen_overdue_keys:
            continue

        seen_overdue_keys.add(dedupe_key)
        overdue_candidates.append(
            _week_task_to_import_candidate(
                row,
                base_day,
                is_overdue=True,
            )
        )

    return upcoming_candidates + overdue_candidates

@router.post("/day/import-week-tasks", response_model=list[TaskOut])
def import_week_tasks_to_days(
    body: ImportWeekTasksIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    created_tasks: list[DayTask] = []
    target_day = body.target_day

    lock_user_plan(db, current_user_row.id)
    max_order_row = (
        db.query(DayTask.order_index)
        .filter(
            DayTask.user_id == current_user_row.id,
            DayTask.day == target_day,
        )
        .order_by(DayTask.order_index.desc())
        .first()
    )
    next_order = (max_order_row[0] + 1) if max_order_row else 0

    for item in body.items:
        week_task = (
            db.query(WeekTask)
            .filter(
                WeekTask.id == item.week_task_id,
                WeekTask.user_id == current_user_row.id,
                WeekTask.status != 1,
            )
            .first()
        )
        if week_task is None:
            continue

        row = cast(WeekTaskRow, week_task)

        if not item.is_overdue:
            if not _is_week_task_available_on_day(row, item.import_day):
                continue

        duplicate = (
            db.query(DayTask)
            .filter(
                DayTask.user_id == current_user_row.id,
                DayTask.day == target_day,
                DayTask.title == row.name,
                DayTask.category == row.category,
            )
            .first()
        )
        if duplicate is not None:
            continue

        new_task = DayTask(
            user_id=current_user_row.id,
            day=target_day,
            title=row.name,
            start_time=None,
            duration_min=None,
            priority="high" if row.important else "medium",
            category=row.category,
            status=0,
            subtasks=cast(list[dict[str, Any]] | None, row.subtasks) or [],
            order_index=next_order,
            source_week_task_id=row.id,
        )

        db.add(new_task)
        # Чтобы следующий элемент той же задачи нашёл её в проверке на дубль.
        db.flush()
        created_tasks.append(new_task)
        next_order += 1

    if created_tasks:
        lock_day_plan(db, current_user_row.id, target_day)
    db.commit()

    for task in created_tasks:
        db.refresh(task)

    return [_task_to_out(cast(DayTaskRow, task)) for task in created_tasks]
