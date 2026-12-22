"""Telegram-бот: доставка, привязка чата и диалоги. Сеть не используется:
методы Telegram подменены, а прокси указывает на закрытый локальный порт."""
from __future__ import annotations

import importlib.util
import logging
from datetime import date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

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


class TestLinkCodes:
    @pytest.fixture(autouse=True)
    def replies(self, planner_bot, monkeypatch):
        sent = []
        monkeypatch.setattr(planner_bot.bot, "send_message", lambda chat, text, **k: sent.append(text))
        monkeypatch.setattr(planner_bot.bot, "reply_to", lambda msg, text, **k: sent.append(text))
        return sent

    def _start(self, bot, code, *, sender=5, chat=None):
        bot.handle_start(
            SimpleNamespace(
                text=f"/start {code}",
                chat=SimpleNamespace(id=chat or sender),
                from_user=SimpleNamespace(id=sender),
            )
        )

    def _expires(self, minutes=10):
        return datetime.utcnow() + timedelta(minutes=minutes)

    def test_valid_code_links_the_chat(self, planner_bot, db, user):
        row = _link(db, user, chat=None, link_code="000200", link_code_expires=self._expires())
        self._start(planner_bot, "000200")
        db.expire_all()
        assert row.chat_id == "5"
        assert row.link_code is None

    @pytest.mark.parametrize("many_chats", [False, True])
    def test_guessing_is_limited_per_sender(self, planner_bot, db, user, replies, many_chats):
        row = _link(db, user, chat="100", link_code="000020", link_code_expires=self._expires())
        for n in range(21):
            self._start(planner_bot, f"{n:06d}", sender=666, chat=1000 + n if many_chats else None)
        db.expire_all()
        assert row.chat_id == "100"
        assert "Слишком много" in replies[-1]

        # Чужие неудачи не мешают владельцу кода.
        self._start(planner_bot, "000020", sender=5)
        db.expire_all()
        assert row.chat_id == "5"

    def test_limit_expires(self, planner_bot, db, user, monkeypatch):
        row = _link(db, user, chat=None, link_code="000200", link_code_expires=self._expires())
        for _ in range(6):
            self._start(planner_bot, "999999")
        monkeypatch.setattr(planner_bot, "LINK_ATTEMPTS_WINDOW", timedelta(0))
        self._start(planner_bot, "000200")
        db.expire_all()
        assert row.chat_id == "5"

    def test_successful_link_is_free_but_keeps_earlier_failures(self, planner_bot, db, user, replies):
        row = _link(db, user, chat=None)
        for _ in range(6):
            row.link_code = "000200"
            row.link_code_expires = self._expires()
            db.commit()
            self._start(planner_bot, "000200")
            db.expire_all()
            assert row.link_code is None

        for _ in range(4):
            self._start(planner_bot, "999999")
        row.link_code = "000200"
        row.link_code_expires = self._expires()
        db.commit()
        self._start(planner_bot, "000200")
        self._start(planner_bot, "999999")
        assert "Слишком много" not in replies[-1]
        self._start(planner_bot, "999999")
        assert "Слишком много" in replies[-1]

    def test_expired_row_does_not_hide_a_valid_code(self, planner_bot, db, user, other_user):
        _link(db, user, chat=None, link_code="123456", link_code_expires=self._expires(-60))
        valid = _link(db, other_user, chat=None, link_code="123456", link_code_expires=self._expires())
        self._start(planner_bot, "123456")
        db.expire_all()
        assert valid.chat_id == "5"

    def test_expired_code_is_refused(self, planner_bot, db, user):
        row = _link(db, user, chat=None, link_code="123456", link_code_expires=self._expires(-1))
        self._start(planner_bot, "123456")
        db.expire_all()
        assert row.chat_id is None

    def test_ambiguous_code_is_refused(self, planner_bot, db, user, other_user):
        rows = [
            _link(db, owner, chat=None, link_code="123456", link_code_expires=self._expires())
            for owner in (user, other_user)
        ]
        self._start(planner_bot, "123456")
        db.expire_all()
        assert [row.chat_id for row in rows] == [None, None]


@pytest.mark.parametrize("minutes, expected", [(10, "000008"), (-10, "000007")])
def test_api_does_not_issue_an_active_duplicate_code(
    client, db, auth_headers, other_user, monkeypatch, minutes, expected
):
    import routers.telegram as telegram

    expires = datetime.utcnow() + timedelta(minutes=minutes)
    _link(db, other_user, chat=None, link_code="000007", link_code_expires=expires)
    values = iter([7, 8, 9])
    monkeypatch.setattr(telegram.secrets, "randbelow", lambda n: next(values))
    response = client.post("/telegram/link-code", headers=auth_headers)
    assert response.status_code == 200
    assert response.json()["code"] == expected


class _StopLoop(BaseException):
    pass


class TestDigestLoop:
    @pytest.fixture
    def run_loop(self, planner_bot, monkeypatch):
        """Запускает _digest_loop на заданное число минут часа дайджеста."""

        def run(ticks):
            left = [ticks]

            def sleep(_):
                left[0] -= 1
                if left[0] <= 0:
                    raise _StopLoop

            monkeypatch.setattr(planner_bot, "_time", SimpleNamespace(sleep=sleep))
            monkeypatch.setattr(planner_bot, "DIGEST_HOUR", datetime.now().hour)
            with pytest.raises(_StopLoop):
                planner_bot._digest_loop()

        return run

    @pytest.fixture
    def sent(self, planner_bot, monkeypatch):
        messages = []
        monkeypatch.setattr(
            planner_bot.bot, "send_message", lambda chat, text, **k: messages.append(text)
        )
        return messages

    def _goal_bells(self, db, user):
        return (
            db.query(Notification)
            .filter(
                Notification.title == "Дедлайн цели",
                Notification.created_by_user_id == user.id,
            )
            .count()
        )

    @pytest.mark.parametrize("failing", ["_send_daily_digest", "_send_goal_deadline_alerts"])
    def test_steps_fail_and_retry_independently(self, planner_bot, monkeypatch, run_loop, failing):
        calls = {"_send_daily_digest": 0, "_send_goal_deadline_alerts": 0}

        def step(name):
            def run():
                calls[name] += 1
                if name == failing and calls[name] < 3:
                    raise RuntimeError("db")

            return run

        for name in calls:
            monkeypatch.setattr(planner_bot, name, step(name))
        run_loop(5)
        assert calls.pop(failing) == 3
        assert list(calls.values()) == [1]

    def test_restart_does_not_repeat_goal_alert(self, db, user, run_loop, sent):
        _link(db, user)
        # Одинаковые цели — это две цели, а не повтор.
        db.add_all(
            Goal(user_id=user.id, title="G", status="active", target_date=date.today())
            for _ in range(2)
        )
        db.commit()
        for _ in range(2):
            run_loop(1)
        assert self._goal_bells(db, user) == 2
        assert len([text for text in sent if "дедлайн" in text]) == 2

    def test_yesterdays_alert_does_not_block_todays(self, planner_bot, db, user, sent):
        db.add(Goal(user_id=user.id, title="G", status="active", target_date=date.today()))
        db.add(
            Notification(
                title="Дедлайн цели",
                message="Сегодня дедлайн цели «G»",
                created_by_user_id=user.id,
                audience_type="single",
                created_at=datetime.now().astimezone() - timedelta(days=1),
            )
        )
        db.commit()
        planner_bot._send_goal_deadline_alerts()
        assert self._goal_bells(db, user) == 2
