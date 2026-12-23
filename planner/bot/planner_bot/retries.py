"""Очередь повторов: сообщения, не ушедшие из-за временной ошибки."""

from __future__ import annotations

from collections import deque
from datetime import datetime, timedelta
from typing import NamedTuple

from db import SessionLocal, TelegramLink

from planner_bot.client import bot, describe_error, is_permanent
from planner_bot.keyboards import reminder_keyboard
from planner_bot.reminders import unanswered_reminder

RETRY_QUEUE_SIZE = 200
RETRY_MAX_AGE = timedelta(hours=6)


class _FailedSend(NamedTuple):
    user_id: int
    text: str
    reminder_id: int | None
    remind_at: datetime | None
    failed_at: datetime


# Сообщения, не ушедшие из-за временной ошибки. Живут в памяти: при
# переполнении теряются самые старые, при перезапуске бота — все.
retry_queue: deque[_FailedSend] = deque(maxlen=RETRY_QUEUE_SIZE)


def queue_retry(
    user_id: int,
    text: str,
    reminder_id: int | None = None,
    remind_at: datetime | None = None,
) -> None:
    retry_queue.append(_FailedSend(user_id, text, reminder_id, remind_at, datetime.now()))


def _retry_target(item: _FailedSend) -> int | None:
    """Чат для повторной отправки; None — сообщение уже неактуально."""
    with SessionLocal() as db:
        if item.reminder_id is not None and (
            unanswered_reminder(db, item.reminder_id, item.remind_at) is None
        ):
            return None
        # Чат берём заново: за время сбоя его могли отвязать.
        link = db.query(TelegramLink).filter(TelegramLink.user_id == item.user_id).first()
        return int(link.chat_id) if link and link.chat_id else None


def retry_failed_sends() -> None:
    """Повторить неудавшиеся отправки. После временной ошибки остальные ждут
    следующего тика, а неудачник уходит в конец очереди, чтобы её не держать."""
    for _ in range(len(retry_queue)):
        item = retry_queue.popleft()
        if datetime.now() - item.failed_at >= RETRY_MAX_AGE:
            continue
        try:
            chat_id = _retry_target(item)
            if chat_id is None:
                continue
            keyboard = reminder_keyboard(item.reminder_id) if item.reminder_id else None
            bot.send_message(chat_id, item.text, reply_markup=keyboard)
        except Exception as e:  # noqa: BLE001
            print(f"retry failed for user {item.user_id}: {describe_error(e)}", flush=True)
            if is_permanent(e):
                continue
            retry_queue.append(item)
            return

        if item.reminder_id is not None:
            with SessionLocal() as db:
                r = unanswered_reminder(db, item.reminder_id, item.remind_at)
                if r is not None:
                    r.sent_at = datetime.now()  # повторы отсчитываем от доставки
                    db.commit()
