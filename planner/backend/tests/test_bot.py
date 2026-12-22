"""Telegram-бот: доставка, привязка чата и диалоги. Сеть не используется:
методы Telegram подменены, а прокси указывает на закрытый локальный порт."""
from __future__ import annotations

import importlib.util
import logging
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest
import requests
from sqlalchemy.orm import Session

from db import Goal, Notification, Reminder, ScheduleSyncAlert, TelegramLink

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


SECRET_TEXT = "PrivateReminderText"
SECRET_URL = f"/bot{TOKEN}/sendMessage?chat_id=1&text={SECRET_TEXT}"


class TestLogsHideSecrets:
    def _reminder(self, db, user, **kw):
        fired = datetime.now() - timedelta(minutes=40)
        db.add(Reminder(user_id=user.id, text=SECRET_TEXT, remind_at=fired, **kw))
        db.commit()

    def _digest(self, bot, db, user):
        bot._send_daily_digest()

    def _goal(self, bot, db, user):
        db.add(Goal(user_id=user.id, title=SECRET_TEXT, status="active", target_date=date.today()))
        db.commit()
        bot._send_goal_deadline_alerts()

    def _due(self, bot, db, user):
        self._reminder(db, user)
        bot._deliver_due_reminders()

    def _repeat(self, bot, db, user):
        self._reminder(db, user, sent=True, sent_at=datetime.now() - timedelta(minutes=40))
        bot._redeliver_unacked()

    def _schedule(self, bot, db, user):
        db.add(ScheduleSyncAlert(user_id=user.id, message=SECRET_TEXT))
        db.commit()
        bot._deliver_schedule_alerts()

    def _commands(self, bot, db, user):
        bot._set_commands()

    # Прокси закрыт, поэтому requests поднимает настоящий ProxyError с URL запроса.
    @pytest.mark.parametrize(
        "action", ["_digest", "_goal", "_due", "_repeat", "_schedule", "_commands"]
    )
    def test_failed_request(self, planner_bot, db, user, capsys, action):
        _link(db, user)
        getattr(self, action)(planner_bot, db, user)
        out = "".join(capsys.readouterr())
        assert "failed" in out
        assert "ProxyError" in out
        assert TOKEN not in out
        assert SECRET_TEXT not in out

    def test_telegram_error_keeps_code_and_description(self, planner_bot):
        error = planner_bot.apihelper.ApiTelegramException(
            "sendMessage", None, {"error_code": 403, "description": "Forbidden: bot was blocked"}
        )
        described = planner_bot._describe_error(error)
        assert "403" in described
        assert "Forbidden: bot was blocked" in described

    def test_polling_crash_ends_without_traceback(self, planner_bot, monkeypatch, capsys):
        for name in ("_set_commands", "_digest_loop", "_reminders_loop", "_schedule_alerts_loop"):
            monkeypatch.setattr(planner_bot, name, lambda: None)
        monkeypatch.setattr(planner_bot.bot, "get_updates", lambda *a, **k: [])

        def crash(*args, **kwargs):
            raise requests.exceptions.ProxyError(SECRET_URL)

        monkeypatch.setattr(planner_bot.bot, "infinity_polling", crash)
        with pytest.raises(SystemExit) as stopped:
            planner_bot.main()
        assert stopped.value.code == 1
        assert stopped.value.__suppress_context__
        out = "".join(capsys.readouterr())
        assert "ProxyError" in out
        assert TOKEN not in out
        assert SECRET_TEXT not in out

    def test_telebot_logger_is_redacted(self, planner_bot):
        records = []

        class Capture(logging.Handler):
            def emit(self, record):
                records.append(self.format(record))

        logger = logging.getLogger("TeleBot")
        handler = Capture()
        logger.addHandler(handler)
        try:
            # telebot сам маскирует только секретную часть токена.
            masked = SECRET_URL.replace("unit-test-token", "*" * 15)
            logger.error("Infinity polling exception: %s", f"refused url: {masked} (Caused by X)")
            logger.error("Polling exception: %s", f"refused url: {SECRET_URL} (Caused by X)")
        finally:
            logger.removeHandler(handler)
        assert len(records) == 2
        for record in records:
            assert "polling exception" in record.lower()
            assert "sendMessage" in record
            assert "(Caused by X)" in record
            assert TOKEN not in record
            assert SECRET_TEXT not in record
