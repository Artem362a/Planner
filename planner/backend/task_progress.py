"""Shared day-task progress rules for the REST API and Telegram bot.

These helpers mutate the caller's transaction; committing remains its responsibility.
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import Any, Iterator, cast

from sqlalchemy.orm import Session

from db import DayTask, InboxTask, Reminder, WeekTask
from schedule_sync import lock_day_plan


def date_range(start: date, end: date) -> Iterator[date]:
    """Дни с start по end включительно; не выходит за date.max, как d += 1 день."""
    for offset in range((end - start).days + 1):
        yield start + timedelta(days=offset)


def _reminder_anchor(task: Any) -> tuple[time | None, int]:
    """Время, от которого отсчитывается напоминание, и сдвиг его дня."""
    if task.start_time is not None:
        return task.start_time, int(getattr(task, "start_day_offset", 0) or 0)
    return (
        getattr(task, "remind_anchor_time", None),
        int(getattr(task, "remind_anchor_day_offset", 0) or 0),
    )


def planned_remind_at(task: Any) -> datetime | None:
    """Когда напомнить по настройкам задачи; None, если напоминать не нужно."""
    lead = getattr(task, "remind_lead_min", None)
    anchor, anchor_day_offset = _reminder_anchor(task)
    if lead is None or anchor is None or task.status != 0:
        return None
    return datetime.combine(
        task.day + timedelta(days=anchor_day_offset), anchor
    ) - timedelta(minutes=lead)


def sync_task_reminder(
    db: Session, user_id: int, task: Any, planned_before: datetime | None = None
) -> None:
    """Приводит Reminder(kind='task') в соответствие задаче дня.

    Якорь времени — start_time (режим «Начало–Конец», авто-следует за
    переносом задачи) либо, если его нет, remind_anchor_time (режим
    «Длительность»: снимок computed_start_time с фронта на момент включения,
    не пересчитывается сам при изменении соседних задач).
    Напоминание живёт, пока есть remind_lead_min и якорь, задача не выполнена
    и время напоминания ещё впереди; иначе удаляется.
    planned_before — planned_remind_at задачи до правки. Если время не
    изменилось, существующее напоминание могло уже сработать или быть отложено:
    обновляем только текст.
    Задачу нужно flush'нуть до вызова (нужен task.id).
    """
    rem = db.query(Reminder).filter(Reminder.source_task_id == task.id).first()

    anchor, anchor_day_offset = _reminder_anchor(task)
    remind_at = planned_remind_at(task)
    unchanged = rem is not None and remind_at is not None and remind_at == planned_before

    if anchor is None or remind_at is None or (remind_at <= datetime.now() and not unchanged):
        if rem is not None:
            db.delete(rem)
        return

    if anchor_day_offset == 1:
        day_suffix = " (+1 день)"
    elif anchor_day_offset:
        day_suffix = f" (+{anchor_day_offset} дня)"
    else:
        day_suffix = ""
    text = f"Задача «{task.title}» в {anchor.strftime('%H:%M')}{day_suffix}"
    if rem is None:
        db.add(
            Reminder(
                user_id=user_id,
                text=text,
                remind_at=remind_at,
                kind="task",
                source_task_id=task.id,
            )
        )
        # Повторный вызов в том же запросе должен найти это напоминание.
        db.flush()
        return

    rem_row = cast(Any, rem)
    if unchanged:
        rem_row.text = text
        return
    if rem_row.remind_at != remind_at or rem_row.text != text:
        rem_row.text = text
        rem_row.remind_at = remind_at
        rem_row.sent = False
        rem_row.sent_at = None
        rem_row.ack = None
        rem_row.ack_at = None
        rem_row.repeat_count = 0


def _week_task_days(db: Session, user_id: int, week_task_id: int) -> list[Any]:
    db.flush()
    return cast(
        list[Any],
        db.query(DayTask)
        .filter(DayTask.user_id == user_id, DayTask.source_week_task_id == week_task_id)
        .order_by(DayTask.day.asc(), DayTask.id.asc())
        .all(),
    )


def _close_pending_days(db: Session, user_id: int, pending: list[Any], last_done_day: date) -> None:
    """Закрывает дни по last_done_day включительно, а более поздние убирает.

    День с уже записанным объёмом не удаляем: это факт, его потеря уменьшила бы
    прогресс.
    """
    for row in pending:
        if row.day <= last_done_day or row.volume_done is not None:
            row.status = 1
            sync_task_reminder(db, user_id, row)
        else:
            db.delete(row)
    db.flush()


def _inbox_source_id(days: list[Any]) -> int | None:
    """Запись Inbox недельной задачи: ссылка на неё хранится только в днях."""
    return next((row.source_inbox_task_id for row in days if row.source_inbox_task_id), None)


def _complete_inbox_item(db: Session, user_id: int, source_inbox_id: int | None) -> None:
    if source_inbox_id:
        db.query(InboxTask).filter(
            InboxTask.id == source_inbox_id, InboxTask.user_id == user_id
        ).update({"completed_at": datetime.utcnow()}, synchronize_session=False)


def _is_left_day(week_task: Any, row: Any) -> bool:
    """Скрытый день вне расписания: план увела смена дат. Внутри — «Игнорировать»."""
    weekdays = {str(day) for day in week_task.repeat_days or []}
    in_schedule = week_task.start_date <= row.day <= week_task.end_date and (
        not weekdays or str(row.day.weekday()) in weekdays
    )
    return bool(row.dismissed) and not in_schedule


def _current_days(week_task: Any, days: list[Any]) -> list[Any]:
    """Дни без фактов, оставшихся на прежних датах; если других дней нет — все."""
    return [
        row for row in days
        if not _is_left_day(week_task, row) or (row.status != 1 and row.volume_done is None)
    ] or days


def complete_week_task_days(db: Session, user_id: int, week_task_id: int) -> None:
    """Недельную задачу (не recurring) выполнили целиком: закрываем её дни.

    Если все её дни ещё впереди, выполненным остаётся первый из них.
    """
    days = _week_task_days(db, user_id, week_task_id)
    if not days:
        return
    pending = [row for row in days if row.status == 0]
    _complete_inbox_item(db, user_id, _inbox_source_id(days))
    first = _current_days(db.get(WeekTask, week_task_id), days)[0]
    _close_pending_days(db, user_id, pending, max(date.today(), first.day))


def _reopen_inbox_item(db: Session, user_id: int, task: Any, *, whole_week_task: bool) -> None:
    """Снимает completed_at с записи Inbox, если по ней больше нет выполненных задач.

    whole_week_task — открыта недельная задача целиком: её остальные дни могли
    остаться закрытыми каскадом, но выполненной она от этого не считается.
    """
    source_inbox_id = getattr(task, "source_inbox_task_id", None)
    if not source_inbox_id:
        return
    done = db.query(DayTask.id).filter(
        DayTask.user_id == user_id,
        DayTask.source_inbox_task_id == source_inbox_id,
        DayTask.status == 1,
        DayTask.id != task.id,
    )
    if whole_week_task:
        done = done.filter(DayTask.source_week_task_id.is_distinct_from(task.source_week_task_id))
    if done.first() is None:
        db.query(InboxTask).filter(
            InboxTask.id == source_inbox_id, InboxTask.user_id == user_id
        ).update({"completed_at": None}, synchronize_session=False)


def reopen_week_task_day(db: Session, user_id: int, week_task_id: int) -> None:
    """Недельную задачу (не recurring) вернули в работу: открываем её последний
    наступивший день. Более ранние остаются выполненными, как и в плане дня."""
    all_days = _week_task_days(db, user_id, week_task_id)
    linked = next((row for row in all_days if row.source_inbox_task_id), None)
    if linked is not None:
        _reopen_inbox_item(db, user_id, linked, whole_week_task=True)
    days = [row for row in all_days if not row.dismissed]
    if not days:
        return
    last_day = max(date.today(), days[0].day)
    current = [row for row in days if row.day <= last_day][-1]
    if current.status == 1:
        current.status = 0
        sync_task_reminder(db, user_id, current)
        db.flush()


def sync_task_progress(
    db: Session, user_id: int, task: Any, old_status: int, *, subtasks_changed: bool = False
) -> None:
    """Keep week instances and the inbox in sync after a day-task edit."""
    d = task.day
    whole_week_task = False
    # Синхронизация в недельную задачу, если дневная была импортирована из недели.
    # Recurring-задачи (повтор по дням недели) — исключение: там каждый день
    # независимое повторение, а не растянутый на несколько дней один инстанс.
    # Кросс-дневное зеркалирование подзадач, синк статуса недельной задачи и
    # каскад на соседние дни для них не применяются (day_task.status уже
    # выставлен независимо выше). Авто-выполнение дня по своим же подзадачам —
    # чисто локальная логика, которая применяется в обоих случаях.
    if task.source_week_task_id is not None:
        week_task = (
            db.query(WeekTask)
            .filter(
                WeekTask.id == task.source_week_task_id,
                WeekTask.user_id == user_id,
            )
            .first()
        )

        if week_task is not None:
            week_task_row = cast(Any, week_task)
            is_recurring = week_task_row.task_type == "recurring"
            whole_week_task = not is_recurring

            # У объёмной задачи прогресс — сам объём: список дня остаётся его личным.
            if subtasks_changed and week_task_row.task_type != "volume":
                synced_subtasks = list(task.subtasks or [])

                if not is_recurring:
                    # Прокидываем подзадачи как есть
                    week_task_row.subtasks = synced_subtasks

                    # Подзадачи общие для всех инстансов недельной задачи: их состояние
                    # пропихиваем в pending sibling-дни, чтобы юзер видел одно и то же
                    # на каждый день. Completed дни — это исторический снапшот, их не трогаем.
                    db.query(DayTask).filter(
                        DayTask.user_id == user_id,
                        DayTask.source_week_task_id == task.source_week_task_id,
                        DayTask.id != task.id,
                        DayTask.status == 0,
                    ).update({"subtasks": synced_subtasks}, synchronize_session=False)

                # Авто-выполнение только когда все подзадачи отмечены
                if len(synced_subtasks) > 0 and all(bool(s.get("done")) for s in synced_subtasks):
                    task.status = 1

            if not is_recurring:
                # Каскад смены статуса: недельная задача и дневные задачи в других днях
                if old_status != task.status:
                    week_task_row.status = task.status
                    if task.status == 1:
                        siblings = _week_task_days(db, user_id, task.source_week_task_id)
                        pending = [row for row in siblings if row.day != d and row.status == 0]
                        _close_pending_days(db, user_id, pending, d)
                    elif task.status == 0:
                        if _is_left_day(week_task_row, task):
                            # Пользователь сам вернул этот день в работу: он снова обычный.
                            task.dismissed = False
                            task.volume_done = task.volume_done or None
                        raw_rd = cast(list[Any] | None, getattr(week_task_row, "repeat_days", None)) or []
                        restore_repeat_days: set[int] = set()
                        for rd in raw_rd:
                            try:
                                restore_repeat_days.add(int(rd))
                            except (TypeError, ValueError):
                                pass
                        # День могли перенести раньше начала задачи: промежуток не её дни.
                        restore_from = max(d, week_task_row.start_date)
                        for restore_day in date_range(restore_from, week_task_row.end_date):
                            if restore_day == d:
                                continue
                            if restore_repeat_days and restore_day.weekday() not in restore_repeat_days:
                                continue
                            exists = (
                                db.query(DayTask)
                                .filter(
                                    DayTask.user_id == user_id,
                                    DayTask.day == restore_day,
                                    DayTask.source_week_task_id == task.source_week_task_id,
                                )
                                .first()
                            )
                            if exists is None:
                                max_ord = (
                                    db.query(DayTask.order_index)
                                    .filter(DayTask.user_id == user_id, DayTask.day == restore_day)
                                    .order_by(DayTask.order_index.desc())
                                    .first()
                                )
                                db.add(DayTask(
                                    user_id=user_id,
                                    day=restore_day,
                                    title=week_task_row.name,
                                    duration_min=None,
                                    priority="high" if getattr(week_task_row, "important", False) else "medium",
                                    category=week_task_row.category,
                                    status=0,
                                    subtasks=list(week_task_row.subtasks) if week_task_row.subtasks else [],
                                    source_week_task_id=task.source_week_task_id,
                                    source_inbox_task_id=getattr(task, "source_inbox_task_id", None),
                                    order_index=(max_ord[0] + 1) if max_ord else 0,
                                ))

    # Если задача из Inbox и только что выполнена — фиксируем completed_at
    if old_status != task.status and task.status == 1:
        _complete_inbox_item(db, user_id, getattr(task, "source_inbox_task_id", None))
    elif old_status == 1 and task.status == 0:
        _reopen_inbox_item(db, user_id, task, whole_week_task=whole_week_task)


def set_task_status(db: Session, user_id: int, task: Any, status: int) -> None:
    """Complete or reopen a task with the same cascade as an edit in the day plan.

    Reminder acknowledgements retain their delivery record, so callers manage
    the source reminder's lifecycle after updating task progress.
    """
    lock_day_plan(db, user_id, task.day)
    old_status = task.status
    task.status = status
    sync_task_progress(db, user_id, task, old_status)
