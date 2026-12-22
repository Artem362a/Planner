"""Привязка чата к аккаунту по одноразовому коду."""

from __future__ import annotations

import threading
from datetime import datetime, timedelta

from db import SessionLocal, TelegramLink


def user_id_for_chat(chat_id: int) -> int | None:
    with SessionLocal() as db:
        link = (
            db.query(TelegramLink)
            .filter(TelegramLink.chat_id == str(chat_id))
            .first()
        )
        return link.user_id if link else None


# Код короткий, поэтому подбор ограничиваем: отправитель -> время его попыток.
LINK_ATTEMPTS_MAX = 5
LINK_ATTEMPTS_WINDOW = timedelta(minutes=15)
_link_attempts: dict[int, list[datetime]] = {}
_link_attempts_lock = threading.Lock()


def take_link_attempt(sender_id: int) -> bool:
    """Записать попытку привязки; False — лимит отправителя исчерпан."""
    since = datetime.now() - LINK_ATTEMPTS_WINDOW
    with _link_attempts_lock:
        for key, times in list(_link_attempts.items()):
            if times[-1] <= since:
                del _link_attempts[key]
        recent = [t for t in _link_attempts.get(sender_id, []) if t > since]
        if len(recent) >= LINK_ATTEMPTS_MAX:
            return False
        _link_attempts[sender_id] = [*recent, datetime.now()]
        return True


def return_link_attempt(sender_id: int) -> None:
    """Удачная попытка не в счёт. Прежние неудачи остаются: иначе лимит
    можно сбрасывать привязкой собственного аккаунта."""
    with _link_attempts_lock:
        times = _link_attempts.pop(sender_id, [])[:-1]
        if times:
            _link_attempts[sender_id] = times


def try_link(chat_id: int, code: str) -> bool:
    """Привязать чат к аккаунту по одноразовому коду."""
    code = (code or "").strip()
    if not code:
        return False

    with SessionLocal() as db:
        matches = (
            db.query(TelegramLink)
            .filter(
                TelegramLink.link_code == code,
                TelegramLink.link_code_expires >= datetime.utcnow(),
            )
            .limit(2)
            .all()
        )
        # Совпавший у двух аккаунтов код мог бы привязать чужой.
        if len(matches) != 1:
            return False
        link = matches[0]

        # Освобождаем chat_id, если он был привязан к другому аккаунту.
        existing = (
            db.query(TelegramLink)
            .filter(
                TelegramLink.chat_id == str(chat_id),
                TelegramLink.id != link.id,
            )
            .first()
        )
        if existing:
            existing.chat_id = None
            # chat_id уникален, а порядок UPDATE в одном flush задаёт id строки.
            db.flush()

        link.chat_id = str(chat_id)
        link.link_code = None
        link.link_code_expires = None
        link.linked_at = datetime.utcnow()
        db.commit()
        return True
