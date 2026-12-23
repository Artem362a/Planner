"""Обращения пользователей."""
from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from db import FeedbackMessage
from schemas import FeedbackOut


def feedback_to_out(row: Any) -> FeedbackOut:
    return FeedbackOut(
        id=row.id,
        category=row.category,
        type=row.feedback_type,
        name=row.name,
        contact=row.contact,
        message=row.message,
        created_at=row.created_at.strftime("%Y-%m-%dT%H:%M:%S"),
        status=row.status,
        developer_reply=row.developer_reply,
        developer_replied_at=(
            row.developer_replied_at.strftime("%Y-%m-%dT%H:%M:%S")
            if hasattr(row.developer_replied_at, "strftime")
            else None
        ) if row.developer_replied_at else None,
        screenshots=row.screenshots,
    )


def list_all(db: Session) -> list[FeedbackOut]:
    rows = (
        db.query(FeedbackMessage)
        .order_by(FeedbackMessage.created_at.desc(), FeedbackMessage.id.desc())
        .all()
    )
    return [feedback_to_out(row) for row in rows]
