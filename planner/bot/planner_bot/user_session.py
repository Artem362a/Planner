"""Сессия базы и владелец данных — всё, что нужно сервисам бэкенда."""

from __future__ import annotations

from contextlib import contextmanager
from typing import Iterator

from db import SessionLocal, User
from fastapi import HTTPException
from sqlalchemy.orm import Session


@contextmanager
def user_session(user_id: int) -> Iterator[tuple[Session, User]]:
    """Удалённый аккаунт — та же ошибка 404, что и удалённая запись."""
    with SessionLocal() as db:
        user = db.get(User, user_id)
        if user is None:
            raise HTTPException(404, "User not found")
        yield db, user
