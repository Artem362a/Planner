"""Перетаскивание в плане недели: сдвиг и растягивание задачи, перенос дня повтора.

Записанный объём и выполненные дни — факты своей даты, они остаются на месте.
Едет план: незакрытые строки целиком, а с дня, занятого фактом, — копия его настроек.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any, Callable, Iterable

from fastapi import HTTPException
from sqlalchemy.orm import Session

from db import DayTask
from schedule_sync import lock_user_plan
from schemas import WeekTaskDatesIn, WeekTaskMoveDayIn, WeekTaskOut, WeekTaskRepeatDaysIn
from services.day_moves import _remove_moved_source
from services.day_plan import next_order_index, validate_timeline_limit
from services.week_days import (
    create_missing_days,
    new_day_task,
    repeat_weekdays,
    schedule_check,
    scheduled_days,
)
from services.week_tasks import (
    _drop_unscheduled_days,
    _hide_left_days,
    _is_recurring,
    get_own_week_task,
    week_task_out,
)
from task_progress import planned_remind_at, sync_task_reminder
from volume_progress import is_volume_task, week_bounds

# Всё, что пользователь мог настроить у дня; записанный объём сюда не входит.
_SETTINGS = (
    "title", "category", "priority", "start_time", "start_day_offset", "duration_min", "subtasks",
    "remind_lead_min", "remind_anchor_time", "remind_anchor_day_offset", "source_inbox_task_id",
)


@dataclass
class _DayPlan:
    """План одного дня, который переезжает на day.

    row — сама незакрытая строка; None, если на прежнем дне остаётся факт.
    done — этот факт — уже выполненный день.
    """
    day: date
    settings: dict[str, Any]
    row: Any = None
    done: bool = False


def _task_rows(db: Session, task: Any) -> list[Any]:
    return (
        db.query(DayTask)
        .filter(DayTask.user_id == task.user_id, DayTask.source_week_task_id == task.id)
        .order_by(DayTask.day.asc(), DayTask.order_index.asc(), DayTask.id.asc())
        .all()
    )


def _is_fact(row: Any) -> bool:
    return row.status == 1 or row.volume_done is not None


def _row_settings(row: Any) -> dict[str, Any]:
    settings = {field: getattr(row, field) for field in _SETTINGS}
    settings["subtasks"] = list(row.subtasks or [])
    return settings


def _fact_settings(task: Any, row: Any) -> dict[str, Any]:
    settings = _row_settings(row)
    if not is_volume_task(task):
        # Подзадачи обычной задачи общие для всех дней, а у закрытого дня — старый
        # снимок: с ним новый день сбросил бы сегодняшний прогресс.
        settings["subtasks"] = list(task.subtasks or [])
    return settings


def _plans_to_move(
    task: Any, rows: list[Any], was_scheduled: Callable[[date], bool], delta: timedelta
) -> list[_DayPlan]:
    plans = [_DayPlan(row.day + delta, _row_settings(row), row) for row in rows if not _is_fact(row)]
    planned_days = {row.day for row in rows if not _is_fact(row)}
    has_active = any(row.status != 1 and not row.dismissed for row in rows)

    def has_plan(fact: Any) -> bool:
        if fact.status == 1:
            return was_scheduled(fact.day)
        # Скрытый день с объёмом — след переноса: его план уже стоит в другом дне.
        # Когда скрыто всё, это «Игнорировать» у просроченной, и план ещё здесь.
        return not (fact.dismissed and has_active)

    # Незакрытый день с объёмом важнее выполненной строки того же дня.
    for fact in sorted(filter(_is_fact, rows), key=lambda row: row.status):
        if fact.day not in planned_days and has_plan(fact):
            planned_days.add(fact.day)
            plans.append(
                _DayPlan(fact.day + delta, _fact_settings(task, fact), done=fact.status == 1)
            )
    # С дальнего края: день успевает освободиться до того, как на него встанет соседний.
    return sorted(plans, key=lambda plan: plan.day, reverse=delta > timedelta(0))


def _accepts_plan(fact: Any, plan: _DayPlan, was_scheduled: Callable[[date], bool]) -> bool:
    """Строка с объёмом принимает план приехавшего дня вместо второй строки рядом.

    Закрытая внутри прежних дат — выполненный день, его не открываем. Закрытую вне
    их закрыла смена дат: задача вернулась, и день снова в работе.
    """
    if fact.volume_done is None:
        return False
    return fact.status != 1 or (not plan.done and not was_scheduled(fact.day))


def _is_same_day_done(task: Any, fact: Any, plan: _DayPlan) -> bool:
    """Приехавший план ничем не отличается от уже выполненного здесь дня."""
    if fact.status != 1:
        return False
    done = _row_settings(fact)
    return all(
        done[field] == plan.settings[field]
        for field in _SETTINGS
        if field != "subtasks" or is_volume_task(task)
    )


def _open_fact(fact: Any) -> None:
    fact.status = 0
    fact.dismissed = False
    # Исправленный на 0 объём (см. set_day_volume) больше не факт.
    fact.volume_done = fact.volume_done or None


def _merge_into(db: Session, fact: Any, plan: _DayPlan) -> None:
    inbox_id = fact.source_inbox_task_id
    for field, value in plan.settings.items():
        setattr(fact, field, value)
    fact.source_inbox_task_id = fact.source_inbox_task_id or inbox_id
    _open_fact(fact)
    if plan.row is not None:
        db.delete(plan.row)
    db.flush()


def _place(db: Session, task: Any, plan: _DayPlan) -> Any:
    """Ставит день в конец плана: ту же строку или, если её держит факт, копию."""
    row = plan.row
    if row is None:
        row = new_day_task(db, task, plan.day, **plan.settings)
        db.add(row)
    else:
        row.order_index = next_order_index(db, task.user_id, plan.day)
        row.day = plan.day
        row.dismissed = False
    # Следующая строка этого же дня должна увидеть занятое место.
    db.flush()
    return row


def _leave_fact(db: Session, fact: Any, in_schedule: Callable[[date], bool]) -> None:
    """План дня уехал, другой на его место не приехал: остаётся записанный объём."""
    if in_schedule(fact.day):
        _remove_moved_source(db, fact)
        return
    fact.status = 1
    fact.dismissed = True
    sync_task_reminder(db, fact.user_id, fact)


def _validate_days(db: Session, user: Any, days: Iterable[date]) -> None:
    db.flush()
    for day in sorted(set(days)):
        validate_timeline_limit(db, user, day)


def _shift(db: Session, user: Any, task: Any, delta: timedelta) -> None:
    was_scheduled = schedule_check(task)
    rows = _task_rows(db, task)
    planned_before = {row.id: planned_remind_at(row) for row in rows}
    try:
        plans = _plans_to_move(task, rows, was_scheduled, delta)
    except OverflowError:
        raise HTTPException(400, "Дни задачи выходят за пределы календаря")

    task.start_date += delta
    task.end_date += delta
    if weekdays := repeat_weekdays(task):
        task.repeat_days = sorted((weekday + delta.days) % 7 for weekday in weekdays)

    facts: dict[date, list[Any]] = {}
    for row in filter(_is_fact, rows):
        facts.setdefault(row.day, []).append(row)

    moved: list[Any] = []
    already_done: list[_DayPlan] = []
    for plan in plans:
        standing = facts.get(plan.day, [])
        target = next(
            (f for f in standing if f not in moved and _accepts_plan(f, plan, was_scheduled)), None
        )
        if target is not None:
            _merge_into(db, target, plan)
            moved.append(target)
        elif plan.done and standing:
            continue
        elif any(_is_same_day_done(task, fact, plan) for fact in standing):
            already_done.append(plan)
        else:
            moved.append(_place(db, task, plan))

    # Второй такой же строкой рядом с выполненной день не ставим: иначе перенос туда и
    # обратно удваивал бы его. Но совсем без незакрытых дней задачу не оставляем.
    keep = not moved
    for plan in already_done:
        if keep:
            moved.append(_place(db, task, plan))
        elif plan.row is not None:
            db.delete(plan.row)

    in_schedule = schedule_check(task)
    for fact in filter(_is_fact, rows):
        if fact.status != 1 and not fact.dismissed and fact not in moved:
            _leave_fact(db, fact, in_schedule)

    db.flush()
    _hide_left_days(db, user.id, task, was_scheduled)
    for row in moved:
        sync_task_reminder(db, user.id, row, planned_before.get(row.id))
    _validate_days(db, user, (row.day for row in moved))


def _resize(db: Session, user: Any, task: Any, start: date, end: date) -> None:
    was_scheduled = schedule_check(task)
    task.start_date, task.end_date = start, end
    _drop_unscheduled_days(db, user.id, task, was_scheduled)
    create_missing_days(db, task, lambda day: not was_scheduled(day))
    db.flush()

    added = {day for day in scheduled_days(task, start, end) if not was_scheduled(day)}
    if not added:
        return
    rows = [row for row in _task_rows(db, task) if row.day in added]
    open_days = {row.day for row in rows if row.status != 1}
    for row in rows:
        # День с объёмом закрылся, когда выпал из дат; теперь он снова в них.
        if row.volume_done is not None and row.day not in open_days:
            open_days.add(row.day)
            _open_fact(row)
            sync_task_reminder(db, user.id, row)
    _validate_days(db, user, added)


def move_dates(db: Session, user: Any, task_id: int, body: WeekTaskDatesIn) -> WeekTaskOut:
    """Сдвинуть обычную или объёмную задачу целиком либо потянуть её за один край."""
    # Только общий замок: lock_day_plan закрепил бы эти дни от синхронизации расписания.
    lock_user_plan(db, user.id)
    task = get_own_week_task(db, user.id, task_id)
    if _is_recurring(task):
        raise HTTPException(400, "Повторяющуюся задачу можно переносить только по дням")
    if task.status == 1:
        raise HTTPException(400, "Выполненную задачу нельзя перенести")
    if (body.from_start_date, body.from_end_date) != (task.start_date, task.end_date):
        raise HTTPException(409, "Даты задачи уже изменились, обновите страницу")

    if (body.start_date, body.end_date) != (task.start_date, task.end_date):
        if body.end_date < body.start_date:
            raise HTTPException(400, "Дата окончания не может быть раньше даты начала")
        delta = body.start_date - task.start_date
        if body.end_date - task.end_date == delta:
            _shift(db, user, task, delta)
        elif body.start_date == task.start_date or body.end_date == task.end_date:
            _resize(db, user, task, body.start_date, body.end_date)
        else:
            raise HTTPException(400, "За один раз можно изменить только один край задачи")
        db.commit()
    return week_task_out(db, user.id, task, body.week_start)


def _check_repeat_can_change(task: Any, days: Iterable[date]) -> None:
    """Дни повтора меняем только у задачи одной недели и только внутри этой недели."""
    if not _is_recurring(task):
        raise HTTPException(400, "По дням меняется только повторяющаяся задача")
    if task.status == 1:
        raise HTTPException(400, "Повтор этой задачи остановлен")
    week = week_bounds(task.start_date)
    if week_bounds(task.end_date) != week:
        raise HTTPException(400, "Задача повторяется не одну неделю, её дни здесь не изменить")
    if not all(week[0] <= day <= week[1] for day in days):
        raise HTTPException(400, "Дни повтора можно менять только внутри недели задачи")


def _set_repeat_days(task: Any, days: set[date]) -> None:
    """Задача повторяется ровно в эти дни; даты расширяются, только если день вне их."""
    task.repeat_days = sorted(day.weekday() for day in days)
    task.start_date = min(task.start_date, *days)
    task.end_date = max(task.end_date, *days)


def _check_day_can_move(db: Session, task: Any, from_day: date, to_day: date) -> list[Any]:
    """Строки задачи на from_day, если этот день повтора можно перенести на to_day."""
    _check_repeat_can_change(task, [to_day])
    in_schedule = schedule_check(task)
    if not in_schedule(from_day):
        raise HTTPException(400, "В этот день задача не повторяется")

    rows = _task_rows(db, task)
    from_rows = [row for row in rows if row.day == from_day]
    if from_day == to_day:
        return from_rows
    if from_rows and all(row.status == 1 for row in from_rows):
        raise HTTPException(400, "Выполненный день нельзя перенести")
    if any(row.volume_done is not None for row in from_rows):
        raise HTTPException(409, "За этот день уже записан объём, перенести его нельзя")
    if in_schedule(to_day) or any(row.day == to_day for row in rows):
        raise HTTPException(409, "Задача уже стоит на этом дне")
    return from_rows


def move_day(db: Session, user: Any, task_id: int, body: WeekTaskMoveDayIn) -> WeekTaskOut:
    """Перенести один день повторяющейся задачи, не трогая остальные."""
    lock_user_plan(db, user.id)
    task = get_own_week_task(db, user.id, task_id)
    from_day, to_day = body.from_day, body.to_day
    from_rows = _check_day_can_move(db, task, from_day, to_day)
    if from_day == to_day:
        return week_task_out(db, user.id, task, body.week_start)

    scheduled = set(scheduled_days(task, task.start_date, task.end_date))
    _set_repeat_days(task, scheduled - {from_day} | {to_day})

    for row in from_rows:
        if row.status == 1:
            continue
        planned_before = planned_remind_at(row)
        _place(db, task, _DayPlan(to_day, {}, row))
        sync_task_reminder(db, user.id, row, planned_before)
    # На исходном дне строки могло не быть: её создаёт только открытие недели.
    create_missing_days(db, task, lambda day: day == to_day)
    _validate_days(db, user, [to_day])
    db.commit()
    return week_task_out(db, user.id, task, body.week_start)


def change_repeat_days(
    db: Session, user: Any, task_id: int, body: WeekTaskRepeatDaysIn
) -> WeekTaskOut:
    """Добавить и убрать дни повтора: полосу повторяющейся задачи потянули за край."""
    lock_user_plan(db, user.id)
    task = get_own_week_task(db, user.id, task_id)
    _check_repeat_can_change(task, [*body.add, *body.remove])
    if set(body.add) & set(body.remove):
        raise HTTPException(400, "Один и тот же день нельзя и добавить, и убрать")

    # Уже добавленный и уже убранный день пропускаем: запрос могли повторить без ответа.
    scheduled = set(scheduled_days(task, task.start_date, task.end_date))
    added, removed = set(body.add) - scheduled, set(body.remove) & scheduled
    if not added and not removed:
        return week_task_out(db, user.id, task, body.week_start)
    days = scheduled - removed | added
    if not days:
        raise HTTPException(400, "У задачи должен остаться хотя бы один день")

    removed_rows = [row for row in _task_rows(db, task) if row.day in removed]
    if any(row.volume_done is not None for row in removed_rows):
        raise HTTPException(409, "За этот день уже записан объём, убрать его нельзя")
    open_days = {row.day for row in removed_rows if row.status != 1}
    if any(row.day not in open_days for row in removed_rows):
        raise HTTPException(409, "Выполненный день нельзя убрать")

    _set_repeat_days(task, days)
    # До удаления: ссылку на Inbox новые дни берут у имеющихся строк.
    create_missing_days(db, task, lambda day: day in added)
    db.flush()
    for row in removed_rows:
        if row.status != 1:
            db.delete(row)
    _validate_days(db, user, added)
    db.commit()
    return week_task_out(db, user.id, task, body.week_start)
