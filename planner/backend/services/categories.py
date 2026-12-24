"""Категории задач пользователя."""
from __future__ import annotations

from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from bootstrap import DEFAULT_CATEGORIES
from db import (
    DayTask,
    DayTemplate,
    Goal,
    InboxTask,
    TaskCategory,
    WeekTask,
    WeekTemplate,
)
from schedule_sync import lock_user_plan
from schemas import CategoryIn, CategoryOut, CategoryUpdateIn
from serializers import _category_to_out, _make_unique_category_key


def _get_own_category(db: Session, user_id: int, category_id: int) -> Any:
    row = (
        db.query(TaskCategory)
        .filter(TaskCategory.id == category_id, TaskCategory.user_id == user_id)
        .first()
    )
    if row is None:
        raise HTTPException(404, "Category not found")
    return row


def _required_title(value: str) -> str:
    title = value.strip()
    if not title:
        raise HTTPException(400, "Category title is required")
    return title


def list_categories(db: Session, user: Any) -> list[CategoryOut]:
    rows: list[Any] = (
        db.query(TaskCategory)
        .filter(TaskCategory.user_id == user.id)
        .order_by(TaskCategory.title.asc())
        .all()
    )
    return [_category_to_out(row) for row in rows]


def create_category(db: Session, user: Any, body: CategoryIn) -> CategoryOut:
    title = _required_title(body.title)
    row: Any = TaskCategory(
        user_id=user.id,
        key=_make_unique_category_key(db, user.id, title),
        title=title,
        color=body.color,
        icon=body.icon,
        keywords=body.keywords or [],
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _category_to_out(row)


def update_category(
    db: Session, user: Any, category_id: int, body: CategoryUpdateIn
) -> CategoryOut:
    row = _get_own_category(db, user.id, category_id)
    row.title = _required_title(body.title)
    row.color = body.color
    row.icon = body.icon
    if body.keywords is not None:
        row.keywords = body.keywords
    db.commit()
    db.refresh(row)
    return _category_to_out(row)


def delete_category(db: Session, user: Any, category_id: int) -> None:
    """Удалить категорию, а всё, что к ней относилось, перевести в «Другое»."""
    lock_user_plan(db, user.id)
    row = _get_own_category(db, user.id, category_id)
    if row.key == "other":
        raise HTTPException(400, "Category 'other' cannot be deleted")

    other = (
        db.query(TaskCategory)
        .filter(
            TaskCategory.user_id == user.id,
            TaskCategory.key == "other",
        )
        .first()
    )
    if not other:
        # У старых аккаунтов (или созданных без стандартного набора) «Другое»
        # может отсутствовать — создаём его, а не падаем с 500.
        fallback = next(item for item in DEFAULT_CATEGORIES if item["key"] == "other")
        other = TaskCategory(user_id=user.id, **fallback)
        db.add(other)
        db.flush()

    db.query(DayTask).filter(
        DayTask.user_id == user.id,
        DayTask.category == row.key,
    ).update({"category": other.key}, synchronize_session=False)

    db.query(WeekTask).filter(
        WeekTask.user_id == user.id,
        WeekTask.category == row.key,
    ).update({"category": other.key}, synchronize_session=False)

    db.query(InboxTask).filter(
        InboxTask.user_id == user.id,
        InboxTask.category == row.key,
    ).update({"category": other.key}, synchronize_session=False)

    db.query(Goal).filter(
        Goal.user_id == user.id,
        Goal.category_key == row.key,
    ).update({"category_key": other.key}, synchronize_session=False)

    for model in (DayTemplate, WeekTemplate):
        for tmpl in db.query(model).filter(model.user_id == user.id):
            tasks = tmpl.tasks_json or []
            if any(t.get("category") == row.key for t in tasks):
                # Новый список: правку внутри JSON-колонки SQLAlchemy не замечает.
                tmpl.tasks_json = [
                    {**t, "category": other.key} if t.get("category") == row.key else t
                    for t in tasks
                ]

    db.delete(row)
    db.commit()
