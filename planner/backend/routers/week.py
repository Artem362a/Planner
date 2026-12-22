from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Callable, Iterable, cast

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from db import (
    DayTask,
    User,
    WeekTask,
)
from dependencies import get_current_user, get_db
from task_progress import (
    complete_week_task_days,
    date_range,
    planned_remind_at,
    reopen_week_task_day,
    sync_task_reminder,
)
from volume_progress import (
    is_volume_task,
    normalize_volume_fields,
    set_day_volume,
    week_last_day,
    week_volume_summary,
)
from schedule_sync import lock_day_plan, lock_user_plan
from schemas import *
from serializers import *

router = APIRouter()


def _get_next_day_order(db: Session, user_id: int, d: date) -> int:
    max_order = (
        db.query(DayTask.order_index)
        .filter(DayTask.user_id == user_id, DayTask.day == d)
        .order_by(DayTask.order_index.desc())
        .first()
    )
    return (max_order[0] + 1) if max_order else 0


def _validate_range(body: WeekTaskIn) -> None:
    # Не валидатор схемы: WeekTaskOut наследует WeekTaskIn, и список с уже
    # сохранённой такой задачей перестал бы открываться.
    if body.end_date < body.start_date:
        raise HTTPException(400, "Дата окончания не может быть раньше даты начала")


def _schedule_check(row: Any) -> Callable[[date], bool]:
    """Проверка «день входит в расписание» по текущим датам и дням повтора row."""
    start, end = row.start_date, row.end_date
    repeat_days: set[int] = set()
    for rd in (getattr(row, "repeat_days", None) or []):
        try:
            repeat_days.add(int(rd))
        except (TypeError, ValueError):
            pass
    return lambda d: start <= d <= end and (not repeat_days or d.weekday() in repeat_days)


def _sync_day_tasks_for_week_task(
    db: Session, week_task: Any, user_id: int, wanted: Callable[[date], bool] | None = None
) -> None:
    """Создаёт DayTask для каждого дня диапазона, если их ещё нет.

    wanted сужает создание до нужных дней расписания.
    """
    in_schedule = _schedule_check(week_task)
    # У самой недельной задачи ссылки на Inbox нет, она хранится в её днях.
    source_inbox_id = (
        db.query(DayTask.source_inbox_task_id)
        .filter(
            DayTask.user_id == user_id,
            DayTask.source_week_task_id == week_task.id,
            DayTask.source_inbox_task_id.isnot(None),
        )
        .limit(1)
        .scalar()
    )

    for d in date_range(week_task.start_date, week_task.end_date):
        if not in_schedule(d) or (wanted is not None and not wanted(d)):
            continue

        existing = (
            db.query(DayTask)
            .filter(
                DayTask.user_id == user_id,
                DayTask.day == d,
                DayTask.source_week_task_id == week_task.id,
            )
            .first()
        )
        if existing is None:
            db.add(DayTask(
                user_id=user_id,
                day=d,
                title=week_task.name,
                duration_min=None,
                priority="high" if getattr(week_task, "important", False) else "medium",
                category=week_task.category,
                status=0,
                subtasks=list(week_task.subtasks) if week_task.subtasks else [],
                source_week_task_id=week_task.id,
                source_inbox_task_id=source_inbox_id,
                order_index=_get_next_day_order(db, user_id, d),
            ))

def _repeat_days_in_week(row: Any, week_start: date, week_end: date) -> list[date]:
    """Даты повторяемых дней recurring-задачи, попадающие в неделю
    (обрезаны диапазоном самой задачи)."""
    repeat_set: set[int] = set()
    for rd in (row.repeat_days or []):
        try:
            repeat_set.add(int(rd))
        except (TypeError, ValueError):
            pass

    return [
        d
        for d in date_range(max(row.start_date, week_start), min(row.end_date, week_end))
        if not repeat_set or d.weekday() in repeat_set
    ]


def _missing_recurring_days(
    db: Session, user_id: int, rows: list[Any], week_start: date, week_end: date
) -> list[tuple[Any, date]]:
    """Дни недели, на которые у повторяющихся задач ещё нет DayTask."""
    active = [row for row in rows if (row.task_type or "").strip() == "recurring" and row.status != 1]
    if not active:
        return []
    existing = {
        (source_id, day)
        for source_id, day in db.query(DayTask.source_week_task_id, DayTask.day).filter(
            DayTask.user_id == user_id,
            DayTask.source_week_task_id.in_([row.id for row in active]),
            DayTask.day >= week_start,
            DayTask.day <= week_end,
        )
    }
    return [
        (row, d)
        for row in active
        for d in _repeat_days_in_week(row, week_start, week_end)
        if (row.id, d) not in existing
    ]


def _merge_day_statuses(rows: Iterable[Any]) -> dict[date, int]:
    """Статус каждого дня по парам (day, status) его строк.

    После переноса на уже закрытый день у задачи там две строки: день закрыт,
    только когда закрыты все.
    """
    statuses: dict[date, int] = {}
    for day, status in rows:
        statuses[day] = min(int(status), statuses.get(day, 1))
    return statuses


@router.get("/week-tasks", response_model=list[WeekTaskOut])
def api_list_week_tasks(
    week_start: date,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    week_end = week_last_day(week_start)

    query = (
        db.query(WeekTask)
        .filter(
            WeekTask.user_id == current_user_row.id,
            or_(
                # Обычные задачи: start_date в текущей неделе
                (WeekTask.start_date >= week_start) & (WeekTask.start_date <= week_end),
                # Recurring задачи: диапазон перекрывается с текущей неделей
                (WeekTask.task_type == "recurring")
                & (WeekTask.start_date <= week_end)
                & (WeekTask.end_date >= week_start),
            ),
        )
        .order_by(
            WeekTask.important.desc(),
            WeekTask.order_index.asc(),
            WeekTask.id.asc(),
        )
    )
    rows = query.all()

    # Для recurring задач: создаём DayTask'и на текущей неделе если их ещё нет.
    # Замок берём, только когда есть что создавать, и под ним проверяем заново:
    # пока его ждали, задачу могли изменить или удалить.
    if _missing_recurring_days(db, current_user_row.id, rows, week_start, week_end):
        lock_user_plan(db, current_user_row.id)
        rows = query.populate_existing().all()
        for row, d in _missing_recurring_days(db, current_user_row.id, rows, week_start, week_end):
            db.add(DayTask(
                user_id=current_user_row.id,
                day=d,
                title=row.name,
                duration_min=None,
                priority="high" if row.important else "medium",
                category=row.category,
                status=0,
                subtasks=list(row.subtasks) if row.subtasks else [],
                source_week_task_id=row.id,
                order_index=_get_next_day_order(db, current_user_row.id, d),
            ))
        db.commit()
        # commit снял замок: строку, удалённую сразу после него, уже не дочитать.
        rows = query.all()

    # Для recurring задач подтягиваем факт по каждому дню недели из реальных
    # DayTask (у recurring они независимы — см. day.py: каждый день сам за себя).
    recurring_ids = [
        cast(Any, row).id for row in rows if (cast(Any, row).task_type or "").strip() == "recurring"
    ]
    day_status_by_task: dict[int, dict[str, int]] = {}
    if recurring_ids:
        day_rows = (
            db.query(DayTask.source_week_task_id, DayTask.day, DayTask.status)
            .filter(
                DayTask.user_id == current_user_row.id,
                DayTask.source_week_task_id.in_(recurring_ids),
                DayTask.day >= week_start,
                DayTask.day <= week_end,
            )
            .all()
        )
        rows_by_task: dict[int, list[tuple[date, int]]] = {}
        for source_id, day, status in day_rows:
            rows_by_task.setdefault(source_id, []).append((day, status))
        for source_id, task_rows in rows_by_task.items():
            day_status_by_task[source_id] = {
                day.isoformat(): status for day, status in _merge_day_statuses(task_rows).items()
            }

    volume_done, day_volume = week_volume_summary(db, current_user_row.id, rows, week_start)

    return [
        _week_task_model_to_out(
            row,
            day_status_by_task.get(cast(Any, row).id),
            volume_done.get(cast(Any, row).id, 0),
            day_volume.get(cast(Any, row).id),
        )
        for row in rows
    ]


@router.get("/week-tasks/important", response_model=list[WeekTaskOut])
def api_list_important_week_tasks(
    week_start: date,
    fallback_to_pending: bool = False,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    week_end = week_last_day(week_start)

    query = (
        db.query(WeekTask)
        .filter(
            WeekTask.user_id == current_user_row.id,
            WeekTask.status != 1,
            or_(
                (WeekTask.start_date >= week_start) & (WeekTask.start_date <= week_end),
                (WeekTask.task_type == "recurring")
                & (WeekTask.start_date <= week_end)
                & (WeekTask.end_date >= week_start),
            ),
        )
        .order_by(
            WeekTask.order_index.asc(),
            WeekTask.id.asc(),
        )
    )
    if not fallback_to_pending:
        query = query.filter(WeekTask.important == True)  # noqa: E712
    rows = query.all()

    # Recurring-задача с полностью закрытой неделей пропадает из «важного»,
    # как обычная выполненная (у той status=1 отфильтрован выше). День без
    # созданной DayTask считается невыполненным.
    recurring_rows = [
        r for r in rows if (cast(Any, r).task_type or "").strip() == "recurring"
    ]
    done_week_ids: set[int] = set()
    if recurring_rows:
        day_rows = (
            db.query(DayTask.source_week_task_id, DayTask.day, DayTask.status)
            .filter(
                DayTask.user_id == current_user_row.id,
                DayTask.source_week_task_id.in_(
                    [cast(Any, r).id for r in recurring_rows]
                ),
                DayTask.day >= week_start,
                DayTask.day <= week_end,
            )
            .all()
        )
        rows_by_task: dict[int, list[tuple[date, int]]] = {}
        for source_id, day, status in day_rows:
            rows_by_task.setdefault(source_id, []).append((day, status))

        for r in recurring_rows:
            rr = cast(Any, r)
            expected = _repeat_days_in_week(rr, week_start, week_end)
            statuses = _merge_day_statuses(rows_by_task.get(rr.id, []))
            if expected and all(statuses.get(d) == 1 for d in expected):
                done_week_ids.add(rr.id)

    pending_rows = [row for row in rows if cast(Any, row).id not in done_week_ids]
    if fallback_to_pending:
        important_rows = [row for row in pending_rows if cast(Any, row).important]
        pending_rows = important_rows or pending_rows

    return [
        _week_task_model_to_out(row)
        for row in pending_rows
    ]


@router.put("/week-tasks/{task_id}/week-status", response_model=WeekTaskOut)
def api_set_week_task_week_status(
    task_id: int,
    body: WeekTaskWeekStatusIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Чекбокс recurring-задачи в плане недели: выполнить/снять сразу все её
    дни в пределах недели. Статус самой WeekTask не трогаем — для recurring
    он означает «повтор остановлен», а не «неделя закрыта»."""

    current_user_row = cast(Any, current_user)

    lock_user_plan(db, current_user_row.id)
    db_row = (
        db.query(WeekTask)
        .filter(
            WeekTask.id == task_id,
            WeekTask.user_id == current_user_row.id,
        )
        .first()
    )
    if db_row is None:
        raise HTTPException(404, "Week task not found")

    row = cast(Any, db_row)
    if (row.task_type or "").strip() != "recurring":
        raise HTTPException(400, "Week status is only for recurring tasks")

    new_status = 1 if body.status else 0
    week_end = week_last_day(body.week_start)

    for d in _repeat_days_in_week(row, body.week_start, week_end):
        day_tasks = (
            db.query(DayTask)
            .filter(
                DayTask.user_id == current_user_row.id,
                DayTask.day == d,
                DayTask.source_week_task_id == row.id,
            )
            .all()
        )
        if not day_tasks:
            db.add(DayTask(
                user_id=current_user_row.id,
                day=d,
                title=row.name,
                duration_min=None,
                priority="high" if row.important else "medium",
                category=row.category,
                status=new_status,
                subtasks=list(row.subtasks) if row.subtasks else [],
                source_week_task_id=row.id,
                order_index=_get_next_day_order(db, current_user_row.id, d),
            ))
        for day_task in day_tasks:
            if cast(Any, day_task).status == new_status:
                continue
            cast(Any, day_task).status = new_status
            # Выполненная задача не должна оставить за собой живое напоминание
            # (и наоборот — снятая галочка возвращает его, если время впереди).
            sync_task_reminder(db, current_user_row.id, cast(Any, day_task))

    db.commit()

    day_rows = (
        db.query(DayTask.day, DayTask.status)
        .filter(
            DayTask.user_id == current_user_row.id,
            DayTask.source_week_task_id == row.id,
            DayTask.day >= body.week_start,
            DayTask.day <= week_end,
        )
        .all()
    )
    day_status = {
        day.isoformat(): status for day, status in _merge_day_statuses(day_rows).items()
    }

    return _week_task_model_to_out(db_row, day_status)


@router.post("/week-tasks/reorder")
def api_reorder_week_tasks(
    body: WeekTaskReorderIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    db_rows = (
        db.query(WeekTask)
        .filter(
            WeekTask.user_id == current_user_row.id,
            WeekTask.id.in_(body.ordered_ids),
        )
        .all()
    )

    if len(db_rows) != len(body.ordered_ids):
        raise HTTPException(404, "Some week tasks not found")

    row_map = {cast(Any, row).id: cast(Any, row) for row in db_rows}
    for index, task_id in enumerate(body.ordered_ids):
        row_map[task_id].order_index = index

    db.commit()
    return {"ok": True}


@router.post("/week-tasks", response_model=WeekTaskOut)
def api_create_week_task(
    body: WeekTaskIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)
    _validate_range(body)
    volume_value, volume_unit = normalize_volume_fields(
        body.task_type, body.volume_value, body.volume_unit
    )

    max_order = (
        db.query(func.max(WeekTask.order_index))
        .filter(WeekTask.user_id == current_user_row.id)
        .scalar()
    )
    next_order = (max_order if max_order is not None else -1) + 1

    db_row = WeekTask(
        user_id=current_user_row.id,
        name=body.name,
        start_date=body.start_date,
        end_date=body.end_date,
        category=body.category,
        important=body.important,
        status=body.status,
        task_type=body.task_type,
        repeat_days=body.repeat_days,
        volume_value=volume_value,
        volume_unit=volume_unit,
        # У объёмной задачи прогресс — сам объём, подзадачи ей не нужны.
        subtasks=[] if volume_value is not None or body.task_type == "volume" else [s.dict() for s in body.subtasks],
        order_index=next_order,
    )

    db.add(db_row)
    db.flush()

    _sync_day_tasks_for_week_task(db, cast(Any, db_row), current_user_row.id)
    db.commit()

    return _week_task_model_to_out(db_row)


@router.patch("/week-tasks/{task_id}", response_model=WeekTaskOut)
def api_update_week_task(
    task_id: int,
    body: WeekTaskIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    lock_user_plan(db, current_user_row.id)
    db_row = (
        db.query(WeekTask)
        .filter(
            WeekTask.id == task_id,
            WeekTask.user_id == current_user_row.id,
        )
        .first()
    )
    if db_row is None:
        raise HTTPException(404, "Week task not found")

    row = cast(Any, db_row)
    # Клиент присылает задачу целиком: сохранённую раньше с такими датами
    # всё равно можно отметить или переименовать.
    if (body.start_date, body.end_date) != (row.start_date, row.end_date):
        _validate_range(body)
    was_scheduled = _schedule_check(row)
    old_status = row.status
    was_volume = is_volume_task(row)

    row.name = body.name
    row.start_date = body.start_date
    row.end_date = body.end_date
    row.category = body.category
    row.important = body.important
    row.status = body.status
    row.task_type = body.task_type
    row.repeat_days = body.repeat_days
    row.volume_value, row.volume_unit = normalize_volume_fields(
        body.task_type, body.volume_value, body.volume_unit
    )
    is_volume = row.volume_value is not None or body.task_type == "volume"
    row.subtasks = [] if is_volume else [s.dict() for s in body.subtasks]

    db.flush()

    # Обновляем название и категорию в уже существующих незавершённых дневных задачах
    db.query(DayTask).filter(
        DayTask.user_id == current_user_row.id,
        DayTask.source_week_task_id == task_id,
        DayTask.status == 0,
    ).update({"title": body.name, "category": body.category}, synchronize_session=False)

    # Удаляем незавершённые дни, выпавшие из расписания. Экземпляр, перенесённый
    # пользователем за пределы прежнего расписания, не трогаем. День с записанным
    # объёмом закрываем, а не удаляем: иначе прогресс задачи уменьшится.
    in_schedule = _schedule_check(row)
    pending_rows = (
        db.query(DayTask)
        .filter(
            DayTask.user_id == current_user_row.id,
            DayTask.source_week_task_id == task_id,
            DayTask.status == 0,
        )
        .all()
    )
    for raw_day_task in pending_rows:
        day_task = cast(Any, raw_day_task)
        if not was_scheduled(day_task.day) or in_schedule(day_task.day):
            continue
        if day_task.volume_done is None:
            db.delete(raw_day_task)
        elif not day_task.dismissed:
            day_task.status = 1
            sync_task_reminder(db, current_user_row.id, day_task)
    db.flush()

    if row.status != 1:
        # Выполнение дня убирает следующие за ним дни; снятая галочка
        # возвращает именно их, а не дни, с которых задачу перенесли.
        # Будущий день с объёмом каскад оставляет на месте, а соседние с ним
        # убирает, поэтому последним выполненным он не считается.
        last_day = None
        if old_status == 1:
            today = date.today()
            day_rows = (
                db.query(DayTask.day, DayTask.volume_done)
                .filter(
                    DayTask.user_id == current_user_row.id,
                    DayTask.source_week_task_id == task_id,
                )
                .all()
            )
            closed_days = [
                d for d, volume_done in day_rows
                if d <= today or volume_done is None or not was_scheduled(d)
            ]
            last_day = max(closed_days) if closed_days else min((d for d, _ in day_rows), default=None)
        _sync_day_tasks_for_week_task(
            db,
            row,
            current_user_row.id,
            lambda d: not was_scheduled(d)
            or (old_status == 1 and (last_day is None or d > last_day)),
        )

    # У recurring status=1 значит «повтор остановлен», её дни сами по себе.
    if row.task_type != "recurring":
        if row.status == 1 and old_status != 1:
            complete_week_task_days(db, current_user_row.id, task_id)
        elif row.status != 1 and old_status == 1:
            reopen_week_task_day(db, current_user_row.id, task_id)

    # Подтягиваем подзадачи в уже существующие дневные задачи, у которых их нет
    # (например, подзадачи добавили в недельную задачу уже после её создания —
    # тогда авто-созданная дневная задача осталась без них). Не трогаем те, где
    # подзадачи уже есть, чтобы не сбросить отмеченный прогресс.
    # При переводе задачи в объёмную, наоборот, убираем их: её прогресс — сам объём.
    week_subtasks = row.subtasks
    clear_subtasks = is_volume and not was_volume
    if week_subtasks or clear_subtasks:
        existing_day_tasks = (
            db.query(DayTask)
            .filter(
                DayTask.user_id == current_user_row.id,
                DayTask.source_week_task_id == task_id,
                DayTask.status == 0,
            )
            .all()
        )
        for dt in existing_day_tasks:
            if clear_subtasks or not cast(Any, dt).subtasks:
                cast(Any, dt).subtasks = list(week_subtasks)

    db.commit()

    summary_week = body.start_date - timedelta(days=body.start_date.weekday())
    volume_done, day_volume = week_volume_summary(db, current_user_row.id, [db_row], summary_week)
    return _week_task_model_to_out(
        db_row, volume_done=volume_done.get(task_id, 0), day_volume=day_volume.get(task_id)
    )


@router.delete("/week-tasks/{task_id}")
def api_delete_week_task(
    task_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    lock_user_plan(db, current_user_row.id)
    row = (
        db.query(WeekTask)
        .filter(
            WeekTask.id == task_id,
            WeekTask.user_id == current_user_row.id,
        )
        .first()
    )
    if row is None:
        raise HTTPException(404, "Week task not found")

    # Удаляем незавершённые дневные задачи, связанные с этой недельной
    db.query(DayTask).filter(
        DayTask.user_id == current_user_row.id,
        DayTask.source_week_task_id == task_id,
        DayTask.status == 0,
    ).delete(synchronize_session=False)

    # У завершённых дневных задач обнуляем FK, чтобы они пережили удаление недельной
    db.query(DayTask).filter(
        DayTask.user_id == current_user_row.id,
        DayTask.source_week_task_id == task_id,
    ).update({"source_week_task_id": None}, synchronize_session=False)

    db.delete(row)
    db.commit()
    return {"ok": True}


@router.put("/week-tasks/{task_id}/volume", response_model=WeekTaskOut)
def api_log_week_task_volume(
    task_id: int,
    body: WeekTaskVolumeIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Сколько сделано в день body.day по объёмной задаче — прямо из плана недели.

    Если дневного экземпляра на этот день нет (например, его убрали из плана),
    он создаётся. Значение за день абсолютное, как и в плане дня.
    """
    current_user_row = cast(Any, current_user)
    lock_user_plan(db, current_user_row.id)
    row = (
        db.query(WeekTask)
        .filter(WeekTask.id == task_id, WeekTask.user_id == current_user_row.id)
        .first()
    )
    if row is None:
        raise HTTPException(404, "Week task not found")
    week_row = cast(Any, row)
    if not is_volume_task(week_row):
        raise HTTPException(400, "Объём можно отмечать только у объёмной задачи")
    if not (week_row.start_date <= body.day <= week_row.end_date):
        raise HTTPException(400, "Этот день вне дат задачи")
    repeat_days = {int(d) for d in (week_row.repeat_days or []) if str(d).lstrip("-").isdigit()}
    if (week_row.task_type or "") == "recurring" and repeat_days and body.day.weekday() not in repeat_days:
        raise HTTPException(400, "В этот день задача не повторяется")

    lock_day_plan(db, current_user_row.id, body.day)
    day_task = (
        db.query(DayTask)
        .filter(
            DayTask.user_id == current_user_row.id,
            DayTask.source_week_task_id == week_row.id,
            DayTask.day == body.day,
        )
        .order_by(DayTask.id.asc())
        .first()
    )
    if day_task is None:
        day_task = DayTask(
            user_id=current_user_row.id,
            day=body.day,
            title=week_row.name,
            duration_min=None,
            priority="high" if week_row.important else "medium",
            category=week_row.category,
            status=0,
            subtasks=[],
            source_week_task_id=week_row.id,
            order_index=_get_next_day_order(db, current_user_row.id, body.day),
        )
        db.add(day_task)
        db.flush()

    planned_before = planned_remind_at(day_task)
    set_day_volume(db, current_user_row.id, day_task, body.done)
    sync_task_reminder(db, current_user_row.id, cast(Any, day_task), planned_before)
    db.commit()
    db.refresh(row)

    week_start = body.day - timedelta(days=body.day.weekday())
    volume_done, day_volume = week_volume_summary(db, current_user_row.id, [row], week_start)
    return _week_task_model_to_out(
        row, volume_done=volume_done.get(task_id, 0), day_volume=day_volume.get(task_id)
    )
