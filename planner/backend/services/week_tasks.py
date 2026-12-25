"""Задачи недели: список, создание, правка, порядок, отметки и удаление."""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Callable

from fastapi import HTTPException
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from db import DayTask, WeekTask
from schedule_sync import lock_day_plan, lock_user_plan
from schemas import WeekTaskIn, WeekTaskOut
from serializers import _week_task_model_to_out
from services.week_days import (
    create_missing_days,
    day_statuses,
    missing_recurring_days,
    new_day_task,
    repeat_weekdays,
    schedule_check,
    scheduled_days,
)
from task_progress import (
    _current_days,
    complete_week_task_days,
    planned_remind_at,
    reopen_week_task_day,
    sync_task_reminder,
)
from volume_progress import (
    is_volume_task,
    normalize_volume_fields,
    set_day_volume,
    week_bounds,
    week_last_day,
    week_volume_summary,
)


def get_own_week_task(db: Session, user_id: int, task_id: int) -> Any:
    task = (
        db.query(WeekTask)
        .filter(WeekTask.id == task_id, WeekTask.user_id == user_id)
        .first()
    )
    if task is None:
        raise HTTPException(404, "Week task not found")
    return task


def next_week_order_index(db: Session, user_id: int) -> int:
    last = db.query(func.max(WeekTask.order_index)).filter(WeekTask.user_id == user_id).scalar()
    return (last if last is not None else -1) + 1


def _is_recurring(task: Any) -> bool:
    return (task.task_type or "").strip() == "recurring"


def _in_week(week_start: date, week_end: date) -> Any:
    """Задача относится ко всем неделям, с которыми пересекается её период.

    Начало проверяем и отдельно: у старых записей конец бывает раньше начала.
    """
    return (WeekTask.start_date <= week_end) & or_(
        WeekTask.end_date >= week_start, WeekTask.start_date >= week_start
    )


def _isoformat_keys(statuses: dict[date, int]) -> dict[str, int]:
    return {day.isoformat(): status for day, status in statuses.items()}


def list_week(db: Session, user: Any, week_start: date) -> list[WeekTaskOut]:
    week_end = week_last_day(week_start)
    query = (
        db.query(WeekTask)
        .filter(WeekTask.user_id == user.id, _in_week(week_start, week_end))
        .order_by(
            WeekTask.important.desc(),
            WeekTask.order_index.asc(),
            WeekTask.id.asc(),
        )
    )
    rows: list[Any] = query.all()

    # Для recurring задач: создаём DayTask'и на текущей неделе если их ещё нет.
    # Замок берём, только когда есть что создавать, и под ним проверяем заново:
    # пока его ждали, задачу могли изменить или удалить.
    if missing_recurring_days(db, user.id, rows, week_start, week_end):
        lock_user_plan(db, user.id)
        rows = query.populate_existing().all()
        for row, day in missing_recurring_days(db, user.id, rows, week_start, week_end):
            db.add(new_day_task(db, row, day))
        db.commit()
        # commit снял замок: строку, удалённую сразу после него, уже не дочитать.
        rows = query.all()

    # У recurring каждый день сам за себя, поэтому их факт берём из реальных DayTask.
    recurring_ids = [row.id for row in rows if _is_recurring(row)]
    statuses = day_statuses(db, user.id, recurring_ids, week_start, week_end) if recurring_ids else {}
    volume_done, day_volume = week_volume_summary(db, user.id, rows, week_start)

    return [
        _week_task_model_to_out(
            row,
            _isoformat_keys(statuses[row.id]) if row.id in statuses else None,
            volume_done.get(row.id, 0),
            day_volume.get(row.id),
        )
        for row in rows
    ]


def week_task_out(
    db: Session, user_id: int, task: Any, week_start: date | None = None
) -> WeekTaskOut:
    """Задача с прогрессом за неделю week_start, без неё — за неделю своего начала."""
    if week_start is None:
        week_start = week_bounds(task.start_date)[0]
    statuses: dict[int, dict[date, int]] = {}
    if _is_recurring(task):
        statuses = day_statuses(db, user_id, [task.id], week_start, week_last_day(week_start))
    volume_done, day_volume = week_volume_summary(db, user_id, [task], week_start)
    return _week_task_model_to_out(
        task,
        _isoformat_keys(statuses.get(task.id, {})),
        volume_done.get(task.id, 0),
        day_volume.get(task.id),
    )


def list_important(
    db: Session, user: Any, week_start: date, fallback_to_pending: bool
) -> list[WeekTaskOut]:
    week_end = week_last_day(week_start)
    query = (
        db.query(WeekTask)
        .filter(
            WeekTask.user_id == user.id,
            WeekTask.status != 1,
            _in_week(week_start, week_end),
        )
        .order_by(WeekTask.order_index.asc(), WeekTask.id.asc())
    )
    if not fallback_to_pending:
        query = query.filter(WeekTask.important == True)  # noqa: E712
    rows: list[Any] = query.all()

    # Recurring-задача с полностью закрытой неделей пропадает из «важного»,
    # как обычная выполненная (у той status=1 отфильтрован выше). День без
    # созданной DayTask считается невыполненным.
    recurring = [row for row in rows if _is_recurring(row)]
    statuses = (
        day_statuses(db, user.id, [row.id for row in recurring], week_start, week_end)
        if recurring else {}
    )
    closed_ids: set[int] = set()
    for row in recurring:
        expected = scheduled_days(row, week_start, week_end)
        if expected and all(statuses.get(row.id, {}).get(day) == 1 for day in expected):
            closed_ids.add(row.id)

    pending = [row for row in rows if row.id not in closed_ids]
    if fallback_to_pending:
        pending = [row for row in pending if row.important] or pending
    return [_week_task_model_to_out(row) for row in pending]


def _set_day_status(db: Session, user_id: int, task: Any, day: date, status: int) -> None:
    """Закрыть или открыть день повторяющейся задачи; недостающая строка создаётся."""
    instances: list[Any] = (
        db.query(DayTask)
        .filter(
            DayTask.user_id == user_id,
            DayTask.day == day,
            DayTask.source_week_task_id == task.id,
        )
        .all()
    )
    if not instances:
        db.add(new_day_task(db, task, day, status=status))
    for instance in instances:
        if instance.status == status:
            continue
        instance.status = status
        # Выполненная задача не должна оставить за собой живое напоминание
        # (и наоборот — снятая галочка возвращает его, если время впереди).
        sync_task_reminder(db, user_id, instance)


def set_week_status(
    db: Session, user: Any, task_id: int, week_start: date, status: int
) -> WeekTaskOut:
    """Выполнить/снять все дни повторяющейся задачи в пределах недели.

    Статус самой WeekTask не трогаем — для recurring он означает «повтор
    остановлен», а не «неделя закрыта».
    """
    lock_user_plan(db, user.id)
    task = get_own_week_task(db, user.id, task_id)
    if not _is_recurring(task):
        raise HTTPException(400, "Week status is only for recurring tasks")

    new_status = 1 if status else 0
    week_end = week_last_day(week_start)

    for day in scheduled_days(task, week_start, week_end):
        _set_day_status(db, user.id, task, day, new_status)

    db.commit()

    statuses = day_statuses(db, user.id, [task.id], week_start, week_end)
    return _week_task_model_to_out(task, _isoformat_keys(statuses.get(task.id, {})))


def set_day_status(db: Session, user: Any, task_id: int, day: date, status: int) -> WeekTaskOut:
    """Выполнить/снять один день повторяющейся задачи."""
    lock_user_plan(db, user.id)
    task = get_own_week_task(db, user.id, task_id)
    if not _is_recurring(task):
        raise HTTPException(400, "По дням отмечается только повторяющаяся задача")
    if not schedule_check(task)(day):
        raise HTTPException(400, "В этот день задача не повторяется")
    _set_day_status(db, user.id, task, day, status)
    db.commit()
    return week_task_out(db, user.id, task, week_bounds(day)[0])


def reorder_tasks(db: Session, user: Any, ordered_ids: list[int]) -> None:
    rows: list[Any] = (
        db.query(WeekTask)
        .filter(WeekTask.user_id == user.id, WeekTask.id.in_(ordered_ids))
        .all()
    )
    if len(rows) != len(ordered_ids):
        raise HTTPException(404, "Some week tasks not found")

    tasks_by_id = {task.id: task for task in rows}
    for index, task_id in enumerate(ordered_ids):
        tasks_by_id[task_id].order_index = index
    db.commit()


def _validate_range(body: WeekTaskIn) -> None:
    # Не валидатор схемы: WeekTaskOut наследует WeekTaskIn, и список с уже
    # сохранённой такой задачей перестал бы открываться.
    if body.end_date < body.start_date:
        raise HTTPException(400, "Дата окончания не может быть раньше даты начала")


def _apply_body(task: Any, body: WeekTaskIn) -> None:
    task.volume_value, task.volume_unit = normalize_volume_fields(
        body.task_type, body.volume_value, body.volume_unit
    )
    task.name = body.name
    task.start_date = body.start_date
    task.end_date = body.end_date
    task.category = body.category
    task.important = body.important
    task.status = body.status
    task.task_type = body.task_type
    task.repeat_days = body.repeat_days
    # У объёмной задачи прогресс — сам объём, подзадачи ей не нужны.
    task.subtasks = [] if is_volume_task(task) else [s.dict() for s in body.subtasks]


def create_task(db: Session, user: Any, body: WeekTaskIn) -> WeekTaskOut:
    """Создать задачу недели и её экземпляры в плане каждого дня расписания."""
    _validate_range(body)
    task: Any = WeekTask(user_id=user.id)
    _apply_body(task, body)
    task.order_index = next_week_order_index(db, user.id)
    db.add(task)
    db.flush()

    create_missing_days(db, task)
    db.commit()
    return _week_task_model_to_out(task)


def _pending_instances(db: Session, user_id: int, task_id: int) -> Any:
    return db.query(DayTask).filter(
        DayTask.user_id == user_id,
        DayTask.source_week_task_id == task_id,
        DayTask.status == 0,
    )


def _drop_unscheduled_days(
    db: Session, user_id: int, task: Any, was_scheduled: Callable[[date], bool]
) -> None:
    """Удаляем незавершённые дни, выпавшие из расписания.

    Экземпляр, перенесённый пользователем за пределы прежнего расписания, не
    трогаем. День с записанным объёмом закрываем, а не удаляем: иначе прогресс
    задачи уменьшится.
    """
    in_schedule = schedule_check(task)
    for instance in _pending_instances(db, user_id, task.id).all():
        if not was_scheduled(instance.day) or in_schedule(instance.day):
            continue
        if instance.volume_done is None:
            db.delete(instance)
        elif not instance.dismissed:
            instance.status = 1
            sync_task_reminder(db, user_id, instance)
    db.flush()
    _hide_left_days(db, user_id, task, was_scheduled)


def _hide_left_days(
    db: Session, user_id: int, task: Any, was_scheduled: Callable[[date], bool]
) -> None:
    """Закрытые дни, с которых смена дат увела план, скрываем, а вернувшиеся показываем.

    Иначе снятая галочка задачи открыла бы такой день вместо текущего. День, который
    пользователь сам перенёс за даты, сюда не попадает: в расписании его не было.
    """
    if _is_recurring(task):
        return
    in_schedule = schedule_check(task)
    for row in db.query(DayTask).filter(
        DayTask.user_id == user_id, DayTask.source_week_task_id == task.id, DayTask.status == 1
    ):
        if was_scheduled(row.day) != in_schedule(row.day):
            row.dismissed = was_scheduled(row.day)
    db.flush()


def _last_closed_day(
    db: Session, user_id: int, task: Any, was_scheduled: Callable[[date], bool]
) -> date | None:
    """День, на котором выполнили задачу; None, если дней у неё не осталось.

    Будущий день с объёмом каскад оставляет на месте, а соседние с ним убирает,
    поэтому последним выполненным он не считается.
    """
    today = date.today()
    rows = (
        db.query(DayTask.day, DayTask.status, DayTask.volume_done, DayTask.dismissed)
        .filter(DayTask.user_id == user_id, DayTask.source_week_task_id == task.id)
        .all()
    )
    rows = _current_days(task, rows)
    closed = [
        row.day for row in rows
        if row.day <= today or row.volume_done is None or not was_scheduled(row.day)
    ]
    return max(closed) if closed else min((row.day for row in rows), default=None)


def _restore_days(
    db: Session, user_id: int, task: Any, was_scheduled: Callable[[date], bool], *, reopened: bool
) -> None:
    """Добавляет новые дни расписания, а открытой заново задаче — и убранные каскадом.

    Выполнение дня убирает следующие за ним дни; снятая галочка возвращает именно
    их, а не дни, с которых задачу перенесли.
    """
    last_day = _last_closed_day(db, user_id, task, was_scheduled) if reopened else None
    create_missing_days(
        db,
        task,
        lambda d: not was_scheduled(d) or (reopened and (last_day is None or d > last_day)),
    )


def _sync_pending_subtasks(db: Session, user_id: int, task: Any, *, became_volume: bool) -> None:
    """Подтягиваем подзадачи в уже существующие дневные задачи, у которых их нет.

    Например, их добавили в недельную задачу после её создания. Не трогаем те, где
    подзадачи уже есть, чтобы не сбросить отмеченный прогресс. При переводе задачи
    в объёмную, наоборот, убираем их: её прогресс — сам объём.
    """
    if not task.subtasks and not became_volume:
        return
    for instance in _pending_instances(db, user_id, task.id).all():
        if became_volume or not instance.subtasks:
            instance.subtasks = list(task.subtasks)


def _out_with_volume(db: Session, user_id: int, task: Any, day: date) -> WeekTaskOut:
    """Ответ с прогрессом объёма за неделю, в которую входит day."""
    week_start = day - timedelta(days=day.weekday())
    volume_done, day_volume = week_volume_summary(db, user_id, [task], week_start)
    return _week_task_model_to_out(
        task, volume_done=volume_done.get(task.id, 0), day_volume=day_volume.get(task.id)
    )


def update_task(db: Session, user: Any, task_id: int, body: WeekTaskIn) -> WeekTaskOut:
    lock_user_plan(db, user.id)
    task = get_own_week_task(db, user.id, task_id)
    # Клиент присылает задачу целиком: сохранённую раньше с такими датами
    # всё равно можно отметить или переименовать.
    if (body.start_date, body.end_date) != (task.start_date, task.end_date):
        _validate_range(body)
    was_scheduled = schedule_check(task)
    old_status = task.status
    was_volume = is_volume_task(task)

    _apply_body(task, body)
    db.flush()

    _pending_instances(db, user.id, task_id).update(
        {"title": body.name, "category": body.category}, synchronize_session=False
    )
    _drop_unscheduled_days(db, user.id, task, was_scheduled)
    if task.status != 1:
        _restore_days(db, user.id, task, was_scheduled, reopened=old_status == 1)

    # У recurring status=1 значит «повтор остановлен», её дни сами по себе.
    if task.task_type != "recurring":
        if task.status == 1 and old_status != 1:
            complete_week_task_days(db, user.id, task_id)
        elif task.status != 1 and old_status == 1:
            reopen_week_task_day(db, user.id, task_id)

    _sync_pending_subtasks(
        db, user.id, task, became_volume=is_volume_task(task) and not was_volume
    )
    db.commit()

    return _out_with_volume(db, user.id, task, body.start_date)


def set_status(
    db: Session, user: Any, task_id: int, status: int, week_start: date | None = None
) -> WeekTaskOut:
    """Только статус, остальное — из базы: галочка с устаревшей страницы не вернёт
    задаче прежние даты."""
    lock_user_plan(db, user.id)
    task = get_own_week_task(db, user.id, task_id)
    if task.status != status:
        body = _week_task_model_to_out(task)
        body.status = status
        update_task(db, user, task_id, body)
    return week_task_out(db, user.id, task, week_start)


def delete_task(db: Session, user: Any, task_id: int) -> None:
    lock_user_plan(db, user.id)
    task = get_own_week_task(db, user.id, task_id)

    _pending_instances(db, user.id, task_id).delete(synchronize_session=False)
    # У завершённых дневных задач обнуляем FK, чтобы они пережили удаление недельной
    db.query(DayTask).filter(
        DayTask.user_id == user.id,
        DayTask.source_week_task_id == task_id,
    ).update({"source_week_task_id": None}, synchronize_session=False)

    db.delete(task)
    db.commit()


def log_volume(db: Session, user: Any, task_id: int, day: date, done: int) -> WeekTaskOut:
    """Записать, сколько сделано за день; недостающий экземпляр дня создаётся."""
    lock_user_plan(db, user.id)
    task = get_own_week_task(db, user.id, task_id)
    if not is_volume_task(task):
        raise HTTPException(400, "Объём можно отмечать только у объёмной задачи")
    if not (task.start_date <= day <= task.end_date):
        raise HTTPException(400, "Этот день вне дат задачи")
    weekdays = repeat_weekdays(task)
    if (task.task_type or "") == "recurring" and weekdays and day.weekday() not in weekdays:
        raise HTTPException(400, "В этот день задача не повторяется")

    lock_day_plan(db, user.id, day)
    instance: Any = (
        db.query(DayTask)
        .filter(
            DayTask.user_id == user.id,
            DayTask.source_week_task_id == task.id,
            DayTask.day == day,
        )
        .order_by(DayTask.id.asc())
        .first()
    )
    if instance is None:
        instance = new_day_task(db, task, day, subtasks=[])
        db.add(instance)
        db.flush()

    planned_before = planned_remind_at(instance)
    set_day_volume(db, user.id, instance, done)
    sync_task_reminder(db, user.id, instance, planned_before)
    db.commit()
    db.refresh(task)

    return _out_with_volume(db, user.id, task, day)
