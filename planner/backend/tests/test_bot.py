"""Telegram-бот: доставка, привязка чата и диалоги. Сеть не используется:
методы Telegram подменены, а прокси указывает на закрытый локальный порт."""
from __future__ import annotations

import importlib.util
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy.orm import Session

from db import Notification, Reminder, TelegramLink

TOKEN = "123456:unit-test-token"


@pytest.fixture
def planner_bot(_txn, monkeypatch):
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", TOKEN)
    monkeypatch.setenv("TELEGRAM_PROXY", "")
    monkeypatch.setenv("PYTHON_DOTENV_DISABLED", "1")
    path = Path(__file__).resolve().parents[2] / "bot" / "bot.py"
    spec = importlib.util.spec_from_file_location("planner_bot_test", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(
        module,
        "SessionLocal",
        lambda: Session(bind=_txn, join_transaction_mode="create_savepoint", autoflush=False),
    )
    closed_port = "http://127.0.0.1:9"
    monkeypatch.setattr(module.apihelper, "proxy", {"https": closed_port, "http": closed_port})
    try:
        yield module
    finally:
        module.bot.stop_bot()


def _link(db, user, chat="1", **kw):
    row = TelegramLink(user_id=user.id, chat_id=chat, **kw)
    db.add(row)
    db.commit()
    return row


def _tick(bot, n=1):
    """Проходы _reminders_loop."""
    for _ in range(n):
        bot._deliver_due_reminders()
        bot._redeliver_unacked()


def _bell_count(db, user):
    return db.query(Notification).filter(Notification.created_by_user_id == user.id).count()


class TestRecurringDelivery:
    def _planned(self):
        return datetime.now().replace(second=0, microsecond=0) - timedelta(minutes=1)

    @pytest.mark.parametrize("with_telegram", [True, False])
    @pytest.mark.parametrize(
        "unit, step", [("day", timedelta(days=1)), ("week", timedelta(weeks=1))]
    )
    def test_unanswered_reminder_fires_on_the_next_occurrence(
        self, planner_bot, db, user, monkeypatch, with_telegram, unit, step
    ):
        messages = []
        monkeypatch.setattr(planner_bot.bot, "send_message", lambda *a, **k: messages.append(a))
        if with_telegram:
            _link(db, user)
        planned = self._planned()
        row = Reminder(
            user_id=user.id, text="r", remind_at=planned - step, recur_every=1,
            recur_unit=unit, sent=True, sent_at=planned - step, repeat_count=3,
        )
        db.add(row)
        db.commit()

        _tick(planner_bot, 4)

        db.expire_all()
        assert _bell_count(db, user) == 1
        assert len(messages) == (1 if with_telegram else 0)
        assert row.sent is True
        assert row.remind_at == planned

    @pytest.mark.parametrize("sent", [True, False])
    def test_downtime_delivers_only_the_latest_occurrence(
        self, planner_bot, db, user, monkeypatch, sent
    ):
        monkeypatch.setattr(planner_bot.bot, "send_message", lambda *a, **k: None)
        planned = self._planned()
        fired = planned - timedelta(days=5)
        row = Reminder(
            user_id=user.id, text="r", remind_at=fired, recur_every=1, recur_unit="day",
            sent=sent, sent_at=fired if sent else None,
        )
        db.add(row)
        db.commit()

        _tick(planner_bot, 4)

        db.expire_all()
        assert _bell_count(db, user) == 1
        assert row.remind_at == planned
