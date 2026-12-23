"""Дни недельной задачи: расписание повторов и её экземпляры в плане дня."""
from __future__ import annotations

from datetime import date
from typing import Any, Callable, Iterable

from sqlalchemy.orm import Session

from db import DayTask
from services.day_plan import next_order_index
from task_progress import date_range


def repeat_weekdays(week_task: Any) -> set[int]:
    weekdays: set[int] = set()
    for value in week_task.repeat_days or []:
        try:
            weekdays.add(int(value))
        except (TypeError, ValueError):
            pass
    return weekdays


def schedule_check(week_task: Any) -> Callable[[date], bool]:
    """Проверка «день входит в расписание» по текущим датам и дням повтора задачи."""
    start, end = week_task.start_date, week_task.end_date
    weekdays = repeat_weekdays(week_task)
    return lambda d: start <= d <= end and (not weekdays or d.weekday() in weekdays)


def scheduled_days(week_task: Any, first: date, last: date) -> list[date]:
    """Дни расписания задачи с first по last включительно."""
    in_schedule = schedule_check(week_task)
    period = date_range(max(week_task.start_date, first), min(week_task.end_date, last))
    return [d for d in period if in_schedule(d)]


def new_day_task(db: Session, week_task: Any, day: date, **fields: Any) -> Any:
    """Экземпляр недельной задачи в конце плана дня; fields заменяет её значения."""
    values: dict[str, Any] = {
        "title": week_task.name,
        "duration_min": None,
        "priority": "high" if week_task.important else "medium",
        "category": week_task.category,
        "status": 0,
        "subtasks": list(week_task.subtasks) if week_task.subtasks else [],
        **fields,
    }
    return DayTask(
        user_id=week_task.user_id,
        day=day,
        source_week_task_id=week_task.id,
        order_index=next_order_index(db, week_task.user_id, day),
        **values,
    )


def create_missing_days(
    db: Session, week_task: Any, wanted: Callable[[date], bool] | None = None
) -> None:
    """Создаёт DayTask для каждого дня расписания, если их ещё нет.

    wanted сужает создание до нужных дней.
    """
    # У самой недельной задачи ссылки на Inbox нет, она хранится в её днях.
    source_inbox_id = (
        db.query(DayTask.source_inbox_task_id)
        .filter(
            DayTask.user_id == week_task.user_id,
            DayTask.source_week_task_id == week_task.id,
            DayTask.source_inbox_task_id.isnot(None),
        )
        .limit(1)
        .scalar()
    )

    for day in scheduled_days(week_task, week_task.start_date, week_task.end_date):
        if wanted is not None and not wanted(day):
            continue
        existing = (
            db.query(DayTask)
            .filter(
                DayTask.user_id == week_task.user_id,
                DayTask.day == day,
                DayTask.source_week_task_id == week_task.id,
            )
            .first()
        )
        if existing is None:
            db.add(new_day_task(db, week_task, day, source_inbox_task_id=source_inbox_id))


def missing_recurring_days(
    db: Session, user_id: int, week_tasks: list[Any], first: date, last: date
) -> list[tuple[Any, date]]:
    """Дни периода, на которые у повторяющихся задач ещё нет DayTask."""
    active = [
        row for row in week_tasks
        if (row.task_type or "").strip() == "recurring" and row.status != 1
    ]
    if not active:
        return []
    existing = {
        (source_id, day)
        for source_id, day in db.query(DayTask.source_week_task_id, DayTask.day).filter(
            DayTask.user_id == user_id,
            DayTask.source_week_task_id.in_([row.id for row in active]),
            DayTask.day >= first,
            DayTask.day <= last,
        )
    }
    return [
        (row, day)
        for row in active
        for day in scheduled_days(row, first, last)
        if (row.id, day) not in existing
    ]


def day_statuses(
    db: Session, user_id: int, week_task_ids: Iterable[int], first: date, last: date
) -> dict[int, dict[date, int]]:
    """Статус каждого дня недельных задач за период.

    После переноса на уже закрытый день у задачи там две строки: день закрыт,
    только когда закрыты все.
    """
    rows = (
        db.query(DayTask.source_week_task_id, DayTask.day, DayTask.status)
        .filter(
            DayTask.user_id == user_id,
            DayTask.source_week_task_id.in_(list(week_task_ids)),
            DayTask.day >= first,
            DayTask.day <= last,
        )
        .all()
    )
    result: dict[int, dict[date, int]] = {}
    for week_task_id, day, status in rows:
        statuses = result.setdefault(week_task_id, {})
        statuses[day] = min(int(status), statuses.get(day, 1))
    return result
