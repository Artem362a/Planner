"""Уведомления в приложении: рассылка, прочтение и сводка просроченных задач."""
from __future__ import annotations

from datetime import date, datetime
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session, contains_eager

from db import Notification, NotificationRecipient, User
from overdue import overdue_tasks
from schemas import NotificationCreateIn, NotificationOut, UserShortOut
from serializers import _notification_to_out

OVERDUE_TITLE = "Просроченные задачи"


def list_users(db: Session) -> list[UserShortOut]:
    rows: list[Any] = db.query(User).order_by(User.username.asc(), User.email.asc()).all()
    return [
        UserShortOut(id=row.id, email=row.email, username=row.username, role=row.role)
        for row in rows
    ]


def list_notifications(db: Session, user: Any) -> list[NotificationOut]:
    rows = (
        db.query(NotificationRecipient)
        .join(NotificationRecipient.notification)
        .options(contains_eager(NotificationRecipient.notification))
        .filter(NotificationRecipient.user_id == user.id)
        .order_by(Notification.created_at.desc(), Notification.id.desc())
        .all()
    )
    return [_notification_to_out(row) for row in rows]


def _unread(db: Session, user_id: int) -> Any:
    return db.query(NotificationRecipient).filter(
        NotificationRecipient.user_id == user_id,
        NotificationRecipient.is_read == False,  # noqa: E712
    )


def count_unread(db: Session, user: Any) -> int:
    return _unread(db, user.id).count()


def _find_received(db: Session, user_id: int, notification_id: int) -> Any:
    return (
        db.query(NotificationRecipient)
        .filter(
            NotificationRecipient.notification_id == notification_id,
            NotificationRecipient.user_id == user_id,
        )
        .first()
    )


def _get_received(db: Session, user_id: int, notification_id: int) -> Any:
    row = _find_received(db, user_id, notification_id)
    if row is None:
        raise HTTPException(404, "Notification not found")
    return row


def mark_read(db: Session, user: Any, notification_id: int) -> None:
    row = _get_received(db, user.id, notification_id)
    row.is_read = True
    row.read_at = datetime.utcnow()
    db.commit()


def mark_all_read(db: Session, user: Any) -> None:
    for row in _unread(db, user.id).all():
        row.is_read = True
        row.read_at = datetime.utcnow()
    db.commit()


def delete_received(db: Session, user: Any, notification_id: int) -> None:
    db.delete(_get_received(db, user.id, notification_id))
    db.commit()


def _recipient_ids(db: Session, body: NotificationCreateIn) -> list[int]:
    if body.audience_type == "all":
        return [user_id for (user_id,) in db.query(User.id).all()]

    if body.audience_type == "single":
        if len(body.user_ids) != 1:
            raise HTTPException(400, "Single notification requires exactly one user_id")
        user_ids = body.user_ids
    elif body.audience_type == "group":
        if not body.user_ids:
            raise HTTPException(400, "Group notification requires at least one user_id")
        user_ids = list(set(body.user_ids))
    else:
        raise HTTPException(400, "Invalid audience_type")

    existing = {user_id for (user_id,) in db.query(User.id).filter(User.id.in_(user_ids))}
    if set(user_ids) != existing:
        raise HTTPException(400, "Some users were not found")
    return user_ids


def _add_notification(
    db: Session, author_id: int, title: str, message: str, audience_type: str, user_ids: list[int]
) -> None:
    notification = Notification(
        title=title,
        message=message,
        created_by_user_id=author_id,
        audience_type=audience_type,
    )
    db.add(notification)
    db.flush()
    db.add_all(
        NotificationRecipient(notification_id=notification.id, user_id=user_id, is_read=False)
        for user_id in user_ids
    )
    db.commit()


def send(db: Session, author: Any, body: NotificationCreateIn) -> None:
    title = body.title.strip()
    message = body.message.strip()
    if not title:
        raise HTTPException(400, "Title is required")
    if not message:
        raise HTTPException(400, "Message is required")

    user_ids = _recipient_ids(db, body)
    _add_notification(db, author.id, title, message, body.audience_type, user_ids)


def _tasks_word(count: int) -> str:
    if 11 <= count % 100 <= 19:
        return "задач"
    if count % 10 == 1:
        return "задача"
    if 2 <= count % 10 <= 4:
        return "задачи"
    return "задач"


def _overdue_message(count: int) -> str:
    adjective = "просроченная" if count % 10 == 1 and count % 100 != 11 else "просроченных"
    return (
        f"У вас {count} {adjective} {_tasks_word(count)}. "
        "Откройте план на день, чтобы перенести или игнорировать их."
    )


def remind_about_overdue(db: Session, user: Any) -> dict[str, Any]:
    """Создаёт или обновляет сегодняшнее уведомление о просроченных задачах."""
    today = date.today()
    count = len(overdue_tasks(db, user.id, today))
    if count == 0:
        return {"created": False, "count": 0}

    message = _overdue_message(count)
    sent_today: list[Any] = (
        db.query(Notification)
        .join(NotificationRecipient, NotificationRecipient.notification_id == Notification.id)
        .filter(
            NotificationRecipient.user_id == user.id,
            Notification.title == OVERDUE_TITLE,
            Notification.created_at >= datetime.combine(today, datetime.min.time()),
        )
        .order_by(Notification.created_at.asc())
        .all()
    )
    if not sent_today:
        _add_notification(db, user.id, OVERDUE_TITLE, message, "single", [user.id])
        return {"created": True, "count": count}

    # Обновляем самое первое, остальные удаляем (вместе с их recipients по cascade)
    first, *duplicates = sent_today
    first.message = message
    received = _find_received(db, user.id, first.id)
    if received is not None:
        received.is_read = False
    for duplicate in duplicates:
        db.delete(duplicate)
    db.commit()
    return {"created": False, "updated": True, "count": count}
