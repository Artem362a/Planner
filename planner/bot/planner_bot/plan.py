"""План дня и недели, «Входящие»: чтение, изменение и текст плана."""

from __future__ import annotations

import html
from datetime import date

from db import DayTask, SessionLocal
from fastapi import HTTPException
from overdue import overdue_tasks
from schemas import InboxTaskIn, WeekTaskIn
from services import day_tasks, inbox_tasks, week_tasks
from services.day_plan import next_order_index

from planner_bot.message_text import MESSAGE_LIMIT, RU_MONTHS, TITLE_LIMIT, cut, tg_len
from planner_bot.user_session import user_session


def add_day_task(user_id: int, title: str, day: date) -> None:
    """Создаёт задачу дня без фиксированного времени (потоковую) — встаёт
    в конец дня, поэтому конфликтов по времени не возникает.

    Не day_tasks.create_task: тот сохраняет начало дня и отклоняет задачу,
    если план уже длиннее 48 часов."""
    with SessionLocal() as db:
        db.add(
            DayTask(
                user_id=user_id,
                day=day,
                title=title.strip()[:TITLE_LIMIT],
                start_time=None,
                duration_min=None,
                priority="medium",
                category=None,
                status=0,
                subtasks=[],
                order_index=next_order_index(db, user_id, day),
            )
        )
        db.commit()


def add_week_task(user_id: int, title: str, day: date) -> None:
    """Создаёт недельную задачу на один день; сервис зеркалит её в план дня."""
    with user_session(user_id) as (db, user):
        week_tasks.create_task(
            db, user, WeekTaskIn(name=title.strip()[:TITLE_LIMIT], start_date=day, end_date=day)
        )


def add_inbox(user_id: int, text: str) -> None:
    text = text.strip()
    with user_session(user_id) as (db, user):
        inbox_tasks.create_inbox_task(
            db,
            user,
            InboxTaskIn(
                title=text[:TITLE_LIMIT],
                description=text if len(text) > TITLE_LIMIT else None,
            ),
        )


def today_tasks(user_id: int, day: date) -> list[DayTask]:
    with SessionLocal() as db:
        return (
            db.query(DayTask)
            .filter(DayTask.user_id == user_id, DayTask.day == day)
            .order_by(DayTask.order_index.asc())
            .all()
        )


def _overdue_count(user_id: int, day: date) -> int:
    with SessionLocal() as db:
        return len(overdue_tasks(db, user_id, day))


def toggle_day_task(user_id: int, task_id: int, status: int | None = None) -> bool:
    """Поставить задаче status; без него — переключить. False — задачи нет."""
    try:
        with user_session(user_id) as (db, user):
            day_tasks.set_status(db, user, task_id, status)
    except HTTPException as e:
        if e.status_code != 404:
            raise
        return False
    return True


def format_plan(user_id: int, day: date) -> str:
    tasks = today_tasks(user_id, day)
    header = f"🗓 <b>{day.day} {RU_MONTHS[day.month]}</b>"

    overdue = _overdue_count(user_id, day)
    overdue_line = f"\n⚠️ Просрочено задач: <b>{overdue}</b>" if overdue else ""

    if not tasks:
        return f"{header}\n\nНа сегодня задач нет 🙌" + (f"\n{overdue_line}" if overdue_line else "")

    done = sum(1 for t in tasks if t.status == 1)
    lines = [f"{header}  ·  выполнено {done}/{len(tasks)}", ""]
    size = 0
    for shown, t in enumerate(tasks):
        mark = "✅" if t.status == 1 else "▫️"
        when = ""
        if t.start_time:
            when = f"  <i>{t.start_time.strftime('%H:%M')}</i>"
        title = cut(t.title, TITLE_LIMIT)
        size += tg_len(f"{mark} {title}{when}\n")
        if size > MESSAGE_LIMIT:
            lines.append(f"… и ещё задач: {len(tasks) - shown}")
            break
        title = html.escape(title)
        if t.status == 1:
            title = f"<s>{title}</s>"
        lines.append(f"{mark} {title}{when}")

    if overdue_line:
        lines.append(overdue_line)
    return "\n".join(lines)
