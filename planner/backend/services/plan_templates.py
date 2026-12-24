"""Шаблоны дня и недели: список, правка и применение к плану."""
from __future__ import annotations

from datetime import date, time, timedelta
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from db import DayTask, DayTemplate, WeekTask, WeekTemplate
from overdue import _clock_to_minutes
from schedule_sync import lock_day_plan
from schemas import (
    DayTemplateIn,
    DayTemplateOut,
    DayTemplatePatch,
    TaskOut,
    WeekTaskOut,
    WeekTemplateIn,
    WeekTemplateOut,
    WeekTemplatePatch,
)
from serializers import (
    _task_to_out,
    _template_to_out,
    _week_task_model_to_out,
    _week_template_to_out,
)
from services.day_plan import (
    MAX_PLAN_SPAN_MIN,
    day_start_time,
    find_settings,
    ordered_tasks,
    parse_clock,
    sync_computed_reminders,
    validate_timeline_limit,
)
from services.week_days import create_missing_days
from services.week_tasks import next_week_order_index


def _own_templates(db: Session, user_id: int, model: Any) -> list[Any]:
    return db.query(model).filter(model.user_id == user_id).order_by(model.id).all()


def _get_own_template(db: Session, user_id: int, model: Any, template_id: int) -> Any:
    template = (
        db.query(model)
        .filter(model.id == template_id, model.user_id == user_id)
        .first()
    )
    if template is None:
        raise HTTPException(
            404, "Template not found" if model is DayTemplate else "Week template not found"
        )
    return template


def _apply_patch(template: Any, body: DayTemplatePatch | WeekTemplatePatch) -> None:
    """Записать присланные поля, общие для шаблонов дня и недели."""
    if body.name is not None:
        template.name = body.name
    if body.color is not None:
        template.color = body.color
    if body.tasks is not None:
        template.tasks_json = [task.dict() for task in body.tasks]


def _open_subtasks(template_task: dict[str, Any]) -> list[dict[str, Any]]:
    """Подзадачи шаблона без отметок: шаблон могли сохранить с уже сделанных задач."""
    return [{**s, "done": False} for s in template_task.get("subtasks") or []]


def _placement(template_task: dict[str, Any]) -> str | None:
    """Закреплённое место задачи; у задачи с точным временем место задаёт время."""
    return None if template_task.get("start_time") else template_task.get("placement")


def _latest_end_index(tasks: list[Any], day_start: time) -> int:
    """Место задачи, которая заканчивается позже всех (не обязательно последней по порядку)."""
    cursor = _clock_to_minutes(day_start)
    latest_index, latest_end = -1, cursor
    for index, task in enumerate(tasks):
        if task.start_time is not None:
            cursor = int(task.start_day_offset or 0) * 1440 + _clock_to_minutes(task.start_time)
        cursor += int(task.duration_min or 0)
        if cursor >= latest_end:
            latest_index, latest_end = index, cursor
    return latest_index


def _arrange(
    existing: list[Any], created: list[Any], placements: list[str | None], day_start: time
) -> None:
    """Порядок дня: закреплённые в начало, стоявшие, обычные из шаблона, закреплённые в конец."""
    def placed(where: str | None) -> list[Any]:
        return [task for task, place in zip(created, placements) if place == where]

    day_order = [*placed("start"), *existing, *placed(None)]
    # Время задачи без точного начала идёт от предыдущей. Если последней стоит
    # ранняя задача с точным временем, конец дня — раньше неё по порядку. Сдвига
    # не будет: следом за самой поздней может идти только задача с точным временем.
    after_latest = _latest_end_index(day_order, day_start) + 1
    day_order[after_latest:after_latest] = placed("end")
    for index, task in enumerate(day_order):
        task.order_index = index


def list_day_templates(db: Session, user: Any) -> list[DayTemplateOut]:
    return [_template_to_out(row) for row in _own_templates(db, user.id, DayTemplate)]


def create_day_template(db: Session, user: Any, body: DayTemplateIn) -> DayTemplateOut:
    template: Any = DayTemplate(
        user_id=user.id,
        name=body.name,
        color=body.color,
        tasks_json=[task.dict() for task in body.tasks],
        day_start=body.day_start,
    )
    db.add(template)
    db.commit()
    db.refresh(template)
    return _template_to_out(template)


def update_day_template(
    db: Session, user: Any, template_id: int, body: DayTemplatePatch
) -> DayTemplateOut:
    template = _get_own_template(db, user.id, DayTemplate, template_id)
    _apply_patch(template, body)
    if body.day_start is not None:
        # Пустая строка очищает значение.
        template.day_start = body.day_start or None

    db.commit()
    db.refresh(template)
    return _template_to_out(template)


def delete_day_template(db: Session, user: Any, template_id: int) -> None:
    db.delete(_get_own_template(db, user.id, DayTemplate, template_id))
    db.commit()


def apply_day_template(db: Session, user: Any, template_id: int, day: date) -> list[TaskOut]:
    template = _get_own_template(db, user.id, DayTemplate, template_id)

    lock_day_plan(db, user.id, day)
    planned_min = (
        db.query(func.coalesce(func.sum(DayTask.duration_min), 0))
        .filter(DayTask.user_id == user.id, DayTask.day == day)
        .scalar()
    ) or 0
    template_tasks: list[dict[str, Any]] = template.tasks_json or []
    template_min = sum(int(t.get("duration_min") or 0) for t in template_tasks)
    if planned_min + template_min > MAX_PLAN_SPAN_MIN:
        raise HTTPException(400, "План не может продолжаться более 48 часов.")

    existing = ordered_tasks(db, user.id, day)
    next_order = existing[-1].order_index + 1 if existing else 0
    created: list[Any] = [
        DayTask(
            user_id=user.id,
            day=day,
            title=t["title"],
            start_time=parse_clock(t["start_time"], "start_time") if t.get("start_time") else None,
            start_day_offset=int(t.get("start_day_offset") or 0),
            duration_min=t.get("duration_min"),
            priority=t.get("priority", "medium"),
            category=t.get("category"),
            status=0,
            subtasks=_open_subtasks(t),
            order_index=next_order + index,
        )
        for index, t in enumerate(template_tasks)
    ]

    # Если в шаблоне задано начало дня — применяем его к настройкам этого дня.
    if template.day_start:
        try:
            day_start = parse_clock(template.day_start, "day_start")
        except HTTPException:
            day_start = None
        if day_start is not None:
            find_settings(db, user.id, day).start_time = day_start

    placements = [_placement(t) for t in template_tasks]
    if any(placements):
        _arrange(existing, created, placements, day_start_time(db, user, day))
    db.add_all(created)

    db.flush()
    validate_timeline_limit(db, user, day)
    if "start" in placements:
        # Стоявшие задачи сдвинулись — вместе с ними и их напоминания.
        sync_computed_reminders(db, user, day)
    db.commit()
    for task in created:
        db.refresh(task)
    return [_task_to_out(task) for task in created]


def list_week_templates(db: Session, user: Any) -> list[WeekTemplateOut]:
    return [_week_template_to_out(row) for row in _own_templates(db, user.id, WeekTemplate)]


def create_week_template(db: Session, user: Any, body: WeekTemplateIn) -> WeekTemplateOut:
    template: Any = WeekTemplate(
        user_id=user.id,
        name=body.name,
        color=body.color,
        tasks_json=[task.dict() for task in body.tasks],
    )
    db.add(template)
    db.commit()
    db.refresh(template)
    return _week_template_to_out(template)


def update_week_template(
    db: Session, user: Any, template_id: int, body: WeekTemplatePatch
) -> WeekTemplateOut:
    template = _get_own_template(db, user.id, WeekTemplate, template_id)
    _apply_patch(template, body)
    db.commit()
    db.refresh(template)
    return _week_template_to_out(template)


def delete_week_template(db: Session, user: Any, template_id: int) -> None:
    db.delete(_get_own_template(db, user.id, WeekTemplate, template_id))
    db.commit()


def _template_task_dates(template_task: dict[str, Any], week_start: date) -> tuple[date, date]:
    start_offset = int(template_task.get("start_offset", 0))
    end_offset = max(int(template_task.get("end_offset", start_offset)), start_offset)
    try:
        return week_start + timedelta(days=start_offset), week_start + timedelta(days=end_offset)
    except OverflowError:
        raise HTTPException(400, "Дни задачи в шаблоне выходят за пределы календаря")


def apply_week_template(
    db: Session, user: Any, template_id: int, week_start: date
) -> list[WeekTaskOut]:
    template = _get_own_template(db, user.id, WeekTemplate, template_id)

    first_order = next_week_order_index(db, user.id)
    created: list[Any] = []
    for index, t in enumerate(template.tasks_json or []):
        start_date, end_date = _template_task_dates(t, week_start)
        created.append(WeekTask(
            user_id=user.id,
            name=t.get("name", ""),
            start_date=start_date,
            end_date=end_date,
            category=t.get("category"),
            important=bool(t.get("important", False)),
            status=0,
            task_type=t.get("task_type", "normal"),
            repeat_days=t.get("repeat_days") or [],
            volume_value=t.get("volume_value"),
            volume_unit=t.get("volume_unit"),
            subtasks=_open_subtasks(t),
            order_index=first_order + index,
        ))
    db.add_all(created)
    # Нужны id созданных задач до синка задач дня.
    db.flush()

    # Как и при обычном создании недельной задачи — заводим соответствующие
    # DayTask на дни диапазона, иначе шаблон не «доезжает» в план дня.
    for task in created:
        create_missing_days(db, task)
    db.commit()

    for task in created:
        db.refresh(task)
    return [_week_task_model_to_out(task) for task in created]
