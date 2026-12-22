"""План дня и недели, «Входящие»: чтение, изменение и текст плана."""

from __future__ import annotations

import html
from datetime import date, datetime

from db import DayTask, InboxTask, SessionLocal, WeekTask
from overdue import overdue_tasks
from schedule_sync import lock_user_plan
from task_progress import set_task_status, sync_task_reminder

from planner_bot.message_text import MESSAGE_LIMIT, RU_MONTHS, TITLE_LIMIT, cut, tg_len


def add_day_task(user_id: int, title: str, day: date) -> None:
    """Создаёт задачу дня без фиксированного времени (потоковую) — встаёт
    в конец дня, поэтому конфликтов по времени не возникает."""
    with SessionLocal() as db:
        max_order = (
            db.query(DayTask.order_index)
            .filter(DayTask.user_id == user_id, DayTask.day == day)
            .order_by(DayTask.order_index.desc())
            .first()
        )
        next_order = (max_order[0] + 1) if max_order else 0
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
                order_index=next_order,
            )
        )
        db.commit()


def add_week_task(user_id: int, title: str, day: date) -> None:
    """Создаёт недельную задачу на один день (start=end=day) и, как в
    приложении, зеркалит её в план дня (DayTask с source_week_task_id)."""
    title = title.strip()[:TITLE_LIMIT]
    with SessionLocal() as db:
        max_wo = (
            db.query(WeekTask.order_index)
            .filter(WeekTask.user_id == user_id)
            .order_by(WeekTask.order_index.desc())
            .first()
        )
        wt = WeekTask(
            user_id=user_id,
            name=title,
            start_date=day,
            end_date=day,
            category=None,
            important=False,
            status=0,
            task_type="normal",
            repeat_days=[],
            volume_value=None,
            subtasks=[],
            order_index=(max_wo[0] + 1) if max_wo else 0,
        )
        db.add(wt)
        db.flush()

        max_do = (
            db.query(DayTask.order_index)
            .filter(DayTask.user_id == user_id, DayTask.day == day)
            .order_by(DayTask.order_index.desc())
            .first()
        )
        db.add(
            DayTask(
                user_id=user_id,
                day=day,
                title=title,
                start_time=None,
                duration_min=None,
                priority="medium",
                category=None,
                status=0,
                subtasks=[],
                source_week_task_id=wt.id,
                order_index=(max_do[0] + 1) if max_do else 0,
            )
        )
        db.commit()


def add_inbox(user_id: int, text: str) -> None:
    text = text.strip()
    with SessionLocal() as db:
        db.add(
            InboxTask(
                user_id=user_id,
                title=text[:TITLE_LIMIT],
                description=text if len(text) > TITLE_LIMIT else None,
                priority="medium",
                category=None,
                subtasks=[],
                created_at=datetime.utcnow(),
            )
        )
        db.commit()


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
    with SessionLocal() as db:
        lock_user_plan(db, user_id)
        task = (
            db.query(DayTask)
            .filter(DayTask.id == task_id, DayTask.user_id == user_id)
            .first()
        )
        if task is None:
            return False
        if status is None:
            status = 0 if task.status == 1 else 1
        if task.status == status:
            return True
        set_task_status(db, user_id, task, status)
        sync_task_reminder(db, user_id, task)
        db.commit()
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
