"""Прогресс объёмных недельных задач («прочитать 100 страниц за неделю»).

Цель (volume_value) и единица (volume_unit) живут у WeekTask. Сколько сделано
— у каждого дневного экземпляра (DayTask.volume_done).

* Обычная объёмная задача (task_type="volume") — прогресс за весь её период.
  Когда сумма достигает цели, задача закрывается тем же каскадом, что и
  обычная: прошлые незакрытые дни отмечаются выполненными, будущие убираются.
* Повторяющаяся с объёмом (task_type="recurring" + volume_value) — цель на
  каждую неделю, счётчик начинается заново с понедельника. Дни повтора
  независимы, поэтому при достижении цели закрываются дни этой недели.
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Iterable, cast

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from db import DayTask, WeekTask
from schemas import TaskOut, VolumeProgressOut
from serializers import _task_to_out
from task_progress import complete_week_task_days, set_task_status, sync_task_reminder

MAX_VOLUME = 1_000_000
MAX_UNIT_LENGTH = 24


def week_last_day(week_start: date) -> date:
    return week_start + min(timedelta(days=6), date.max - week_start)


def week_bounds(day: date) -> tuple[date, date]:
    monday = day - timedelta(days=day.weekday())
    return monday, week_last_day(monday)


def is_volume_task(row: Any) -> bool:
    task_type = (getattr(row, "task_type", None) or "normal").strip()
    if task_type == "volume":
        return True
    return task_type == "recurring" and getattr(row, "volume_value", None) is not None


def is_weekly_volume(row: Any) -> bool:
    return (getattr(row, "task_type", None) or "").strip() == "recurring"


def normalize_volume_fields(
    task_type: str | None, value: int | None, unit: str | None
) -> tuple[int | None, str | None]:
    """Проверить цель/единицу из формы. Объём допустим у volume и у recurring."""
    task_type = (task_type or "normal").strip()
    if task_type not in ("volume", "recurring"):
        return None, None
    if task_type == "recurring" and value is None:
        return None, None
    if value is not None and not (1 <= int(value) <= MAX_VOLUME):
        raise HTTPException(422, f"Объём должен быть от 1 до {MAX_VOLUME}")
    clean_unit = (unit or "").strip()[:MAX_UNIT_LENGTH] or None
    return value, clean_unit


def volume_totals(
    db: Session,
    user_id: int,
    week_task_ids: Iterable[int],
    start: date | None = None,
    end: date | None = None,
) -> dict[int, int]:
    ids = list({int(i) for i in week_task_ids})
    if not ids:
        return {}
    query = db.query(DayTask.source_week_task_id, func.coalesce(func.sum(DayTask.volume_done), 0)).filter(
        DayTask.user_id == user_id, DayTask.source_week_task_id.in_(ids)
    )
    if start is not None:
        query = query.filter(DayTask.day >= start)
    if end is not None:
        query = query.filter(DayTask.day <= end)
    rows = query.group_by(DayTask.source_week_task_id).all()
    return {int(source_id): int(total or 0) for source_id, total in rows}


def week_volume_summary(
    db: Session, user_id: int, rows: Iterable[Any], week_start: date
) -> tuple[dict[int, int], dict[int, dict[str, int]]]:
    """Для списка недели: сколько сделано (итого) и по дням этой недели.

    У обычной объёмной итог — за весь период задачи, у повторяющейся — за неделю.
    """
    volume_rows = [row for row in rows if is_volume_task(row)]
    if not volume_rows:
        return {}, {}
    last_day = week_last_day(week_start)
    weekly_ids = [row.id for row in volume_rows if is_weekly_volume(row)]
    overall_ids = [row.id for row in volume_rows if not is_weekly_volume(row)]
    totals = volume_totals(db, user_id, overall_ids)
    totals.update(volume_totals(db, user_id, weekly_ids, week_start, last_day))

    per_day: dict[int, dict[str, int]] = {}
    day_rows = (
        db.query(DayTask.source_week_task_id, DayTask.day, func.coalesce(func.sum(DayTask.volume_done), 0))
        .filter(
            DayTask.user_id == user_id,
            DayTask.source_week_task_id.in_([row.id for row in volume_rows]),
            DayTask.day >= week_start,
            DayTask.day <= last_day,
            DayTask.volume_done.isnot(None),
        )
        .group_by(DayTask.source_week_task_id, DayTask.day)
        .all()
    )
    for source_id, day, total in day_rows:
        if total:
            per_day.setdefault(int(source_id), {})[day.isoformat()] = int(total)
    return totals, per_day


def _volume_week_tasks(db: Session, user_id: int, week_task_ids: Iterable[int]) -> dict[int, Any]:
    ids = list({int(i) for i in week_task_ids if i is not None})
    if not ids:
        return {}
    rows = db.query(WeekTask).filter(WeekTask.user_id == user_id, WeekTask.id.in_(ids)).all()
    return {cast(Any, row).id: row for row in rows if is_volume_task(row)}


def _total_for(db: Session, user_id: int, week_row: Any, day: date) -> int:
    if is_weekly_volume(week_row):
        start, end = week_bounds(day)
        return volume_totals(db, user_id, [week_row.id], start, end).get(week_row.id, 0)
    return volume_totals(db, user_id, [week_row.id]).get(week_row.id, 0)


def day_tasks_to_out(db: Session, user_id: int, tasks: list[Any]) -> list[TaskOut]:
    """Сериализовать дневные задачи, добавив прогресс объёмных."""
    week_rows = _volume_week_tasks(db, user_id, (t.source_week_task_id for t in tasks))
    # Повторяющиеся считаем по неделям (ключ — понедельник), обычные — за весь период.
    ids_by_week: dict[date | None, set[int]] = {}
    for task in tasks:
        week_row = week_rows.get(task.source_week_task_id)
        if week_row is not None:
            monday = week_bounds(task.day)[0] if is_weekly_volume(week_row) else None
            ids_by_week.setdefault(monday, set()).add(week_row.id)
    totals = {
        monday: volume_totals(db, user_id, ids, monday, week_last_day(monday) if monday else None)
        for monday, ids in ids_by_week.items()
    }

    result: list[TaskOut] = []
    for task in tasks:
        out = _task_to_out(task)
        week_row = week_rows.get(task.source_week_task_id)
        if week_row is not None:
            monday = week_bounds(task.day)[0] if is_weekly_volume(week_row) else None
            out.volume = VolumeProgressOut(
                week_task_id=week_row.id,
                target=week_row.volume_value,
                unit=week_row.volume_unit,
                done_total=totals[monday].get(week_row.id, 0),
                done_today=int(task.volume_done or 0),
                period="week" if is_weekly_volume(week_row) else "task",
            )
        result.append(out)
    return result


def _set_week_days_status(db: Session, user_id: int, week_row: Any, day: date, status: int) -> None:
    """Закрыть или открыть все дни повтора той недели, в которую входит day."""
    start, end = week_bounds(day)
    rows = (
        db.query(DayTask)
        .filter(
            DayTask.user_id == user_id,
            DayTask.source_week_task_id == week_row.id,
            DayTask.day >= start,
            DayTask.day <= end,
            DayTask.status != status,
        )
        .all()
    )
    for row in rows:
        cast(Any, row).status = status
        sync_task_reminder(db, user_id, row)


def set_day_volume(db: Session, user_id: int, task: Any, done: int) -> None:
    """Записать, сколько сделано в этот день, и закрыть задачу при достижении цели.

    Если исправленное значение вернуло прогресс ниже цели, задача открывается снова.
    """
    week_row = _volume_week_tasks(db, user_id, [task.source_week_task_id]).get(task.source_week_task_id)
    if week_row is None:
        raise HTTPException(400, "Прогресс можно отмечать только у объёмной задачи недели")
    if not (0 <= int(done) <= MAX_VOLUME):
        raise HTTPException(422, f"Значение должно быть от 0 до {MAX_VOLUME}")

    total_before = _total_for(db, user_id, week_row, task.day)
    # Закрытый сменой дат день исправили на 0: с пустым значением он стал бы неотличим от
    # выполненного, и вернувшаяся задача не поставила бы его снова в план.
    in_dates = week_row.start_date <= task.day <= week_row.end_date
    left_day = task.status == 1 and task.dismissed and not in_dates
    task.volume_done = int(done) or (0 if left_day else None)
    db.flush()

    target = week_row.volume_value
    if not target:
        return
    total = _total_for(db, user_id, week_row, task.day)
    if total < target:
        if total_before >= target:
            if is_weekly_volume(week_row):
                _set_week_days_status(db, user_id, week_row, task.day, 0)
            elif task.status == 1:
                set_task_status(db, user_id, task, 0)
        return

    if is_weekly_volume(week_row):
        # Цель недели набрана — закрываем все дни повтора этой недели.
        _set_week_days_status(db, user_id, week_row, task.day, 1)
    elif task.status == 0:
        set_task_status(db, user_id, task, 1)
    elif week_row.status != 1:
        # Цель набрана записью в уже закрытый день заново открытой задачи.
        week_row.status = 1
        complete_week_task_days(db, user_id, week_row.id)
