"""Telegram-бот: доставка, привязка чата и диалоги. Сеть не используется:
методы Telegram подменены, а прокси указывает на закрытый локальный порт."""
from __future__ import annotations

import html
import logging
import re
import subprocess
import sys
from contextlib import contextmanager
from datetime import date, datetime, time, timedelta
from types import SimpleNamespace

import pytest
import requests
from sqlalchemy import delete, event
from telebot import apihelper, types
from telebot.apihelper import ApiTelegramException

from db import (
    DaySettings,
    DayTask,
    Goal,
    InboxTask,
    Notification,
    Reminder,
    ScheduleSyncAlert,
    TelegramLink,
    WeekTask,
    engine,
)
from tests.bot_loader import BOT_DIR, TOKEN, load_planner_bot


@pytest.fixture
def planner_bot(_txn, monkeypatch):
    package = load_planner_bot(_txn, monkeypatch)
    closed_port = "http://127.0.0.1:9"
    monkeypatch.setattr(apihelper, "proxy", {"https": closed_port, "http": closed_port})
    try:
        yield package
    finally:
        package.client.bot.stop_bot()


@contextmanager
def _removed_before_lock(task_id):
    """Задачу удаляют, пока бот ждёт очереди на изменение плана."""
    pending = [task_id]

    def run(conn, cursor, statement, *_):
        if "pg_advisory_xact_lock" in statement and pending:
            conn.execute(delete(DayTask).where(DayTask.id == pending.pop()))

    event.listen(engine, "before_cursor_execute", run)
    try:
        yield
    finally:
        event.remove(engine, "before_cursor_execute", run)
    assert not pending


def _link(db, user, chat="1", **kw):
    row = TelegramLink(user_id=user.id, chat_id=chat, **kw)
    db.add(row)
    db.commit()
    return row


def _tick(bot, n=1):
    """Проходы _reminders_loop."""
    for _ in range(n):
        bot.retries.retry_failed_sends()
        bot.reminder_delivery._deliver_due_reminders()
        bot.reminder_delivery._redeliver_unacked()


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
        monkeypatch.setattr(planner_bot.client.bot, "send_message", lambda *a, **k: messages.append(a))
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
        monkeypatch.setattr(planner_bot.client.bot, "send_message", lambda *a, **k: None)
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
        bot.digest._send_daily_digest()

    def _goal(self, bot, db, user):
        db.add(Goal(user_id=user.id, title=SECRET_TEXT, status="active", target_date=date.today()))
        db.commit()
        bot.digest._send_goal_deadline_alerts()

    def _due(self, bot, db, user):
        self._reminder(db, user)
        bot.reminder_delivery._deliver_due_reminders()

    def _repeat(self, bot, db, user):
        self._reminder(db, user, sent=True, sent_at=datetime.now() - timedelta(minutes=40))
        bot.reminder_delivery._redeliver_unacked()

    def _schedule(self, bot, db, user):
        db.add(ScheduleSyncAlert(user_id=user.id, message=SECRET_TEXT))
        db.commit()
        bot.schedule_alerts._deliver_schedule_alerts()

    def _commands(self, bot, db, user):
        bot.startup._set_commands()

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
        error = apihelper.ApiTelegramException(
            "sendMessage", None, {"error_code": 403, "description": "Forbidden: bot was blocked"}
        )
        described = planner_bot.client.describe_error(error)
        assert "403" in described
        assert "Forbidden: bot was blocked" in described

    def test_polling_crash_ends_without_traceback(self, planner_bot, monkeypatch, capsys):
        for name in ("_set_commands", "digest_loop", "reminders_loop", "schedule_alerts_loop"):
            monkeypatch.setattr(planner_bot.startup, name, lambda: None)
        monkeypatch.setattr(planner_bot.client.bot, "get_updates", lambda *a, **k: [])

        def crash(*args, **kwargs):
            raise requests.exceptions.ProxyError(SECRET_URL)

        monkeypatch.setattr(planner_bot.client.bot, "infinity_polling", crash)
        with pytest.raises(SystemExit) as stopped:
            planner_bot.startup.main()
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
        monkeypatch.setattr(planner_bot.client.bot, "send_message", lambda chat, text, **k: sent.append(text))
        monkeypatch.setattr(planner_bot.client.bot, "reply_to", lambda msg, text, **k: sent.append(text))
        return sent

    def _start(self, bot, code, *, sender=5, chat=None):
        bot.handlers.handle_start(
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
        monkeypatch.setattr(planner_bot.linking, "LINK_ATTEMPTS_WINDOW", timedelta(0))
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

    @pytest.mark.parametrize("target_first", [True, False])
    def test_relink_moves_the_chat_between_accounts(
        self, planner_bot, db, user, other_user, target_first
    ):
        rows = [_link(db, user, chat=None), _link(db, other_user, chat=None)]
        target, old = rows if target_first else reversed(rows)
        old.chat_id = "5"
        target.link_code = "000200"
        target.link_code_expires = self._expires()
        db.commit()
        self._start(planner_bot, "000200")
        db.expire_all()
        assert (target.chat_id, old.chat_id) == ("5", None)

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

            monkeypatch.setattr(planner_bot.digest, "time", SimpleNamespace(sleep=sleep))
            monkeypatch.setattr(planner_bot.digest, "DIGEST_HOUR", datetime.now().hour)
            with pytest.raises(_StopLoop):
                planner_bot.digest.digest_loop()

        return run

    @pytest.fixture
    def sent(self, planner_bot, monkeypatch):
        messages = []
        monkeypatch.setattr(
            planner_bot.client.bot, "send_message", lambda chat, text, **k: messages.append(text)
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
            monkeypatch.setattr(planner_bot.digest, name, step(name))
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
        planner_bot.digest._send_goal_deadline_alerts()
        assert self._goal_bells(db, user) == 2


def _api_error(code):
    return ApiTelegramException("sendMessage", None, {"error_code": code, "description": "x"})


NETWORK_DOWN = requests.exceptions.ConnectionError("down")
TEMPORARY_ERRORS = pytest.mark.parametrize(
    "error",
    [NETWORK_DOWN, requests.exceptions.ReadTimeout("slow"), _api_error(429), _api_error(502)],
    ids=["connection", "timeout", "429", "502"],
)


class _Telegram:
    """send_message, который падает, пока задан error."""

    def __init__(self, error=None):
        self.error, self.attempts, self.sent = error, 0, []

    def __call__(self, chat_id, text, **kwargs):
        self.attempts += 1
        if self.error:
            raise self.error
        self.sent.append((chat_id, text))


class TestFailedSends:
    @pytest.fixture
    def telegram(self, planner_bot, monkeypatch):
        fake = _Telegram(NETWORK_DOWN)
        monkeypatch.setattr(planner_bot.client.bot, "send_message", fake)
        return fake

    def _due(self, db, user, repeat_min=0):
        _link(db, user)
        user.reminder_repeat_min = repeat_min
        row = Reminder(
            user_id=user.id, text="r", remind_at=datetime.now() - timedelta(minutes=1)
        )
        db.add(row)
        db.commit()
        return row

    def _fired(self, db, user):
        _link(db, user)
        fired = datetime.now() - timedelta(minutes=31)
        row = Reminder(user_id=user.id, text="r", remind_at=fired, sent=True, sent_at=fired)
        db.add(row)
        db.commit()
        return row

    @TEMPORARY_ERRORS
    def test_first_send_is_retried_until_delivered(self, planner_bot, db, user, telegram, error):
        telegram.error = error
        self._due(db, user)
        _tick(planner_bot, 3)
        assert telegram.sent == []
        telegram.error = None
        _tick(planner_bot, 3)
        assert len(telegram.sent) == 1
        assert _bell_count(db, user) == 1

    def test_blocked_chat_is_not_retried(self, planner_bot, db, user, telegram):
        telegram.error = _api_error(403)
        self._due(db, user)
        _tick(planner_bot, 3)
        assert telegram.attempts == 1

    @pytest.mark.parametrize("change", ["ack", "snooze", "delete", "unlink"])
    def test_outdated_message_is_dropped(self, planner_bot, db, user, telegram, change):
        row = self._due(db, user)
        _tick(planner_bot)
        if change == "ack":
            planner_bot.reminders.ack_reminder(user.id, row.id, "read")
        elif change == "snooze":
            planner_bot.reminders.snooze_reminder(user.id, row.id, datetime.now() + timedelta(hours=1))
        elif change == "delete":
            planner_bot.reminders.delete_reminder(user.id, row.id)
        else:
            db.query(TelegramLink).delete()
            db.commit()
        telegram.error = None
        _tick(planner_bot, 2)
        assert telegram.sent == []

    def test_retry_goes_to_the_currently_linked_chat(self, planner_bot, db, user, telegram):
        self._due(db, user)
        _tick(planner_bot)
        db.query(TelegramLink).update({"chat_id": "2"})
        db.commit()
        telegram.error = None
        _tick(planner_bot)
        assert [chat for chat, _ in telegram.sent] == [2]

    def test_retry_gives_up_with_age(self, planner_bot, db, user, telegram, monkeypatch):
        self._due(db, user)
        _tick(planner_bot)
        monkeypatch.setattr(planner_bot.retries, "RETRY_MAX_AGE", timedelta(0))
        telegram.error = None
        _tick(planner_bot, 2)
        assert telegram.sent == []

    def test_queue_is_bounded(self, planner_bot, user):
        for n in range(planner_bot.retries.RETRY_QUEUE_SIZE + 5):
            planner_bot.retries.queue_retry(user.id, str(n))
        assert len(planner_bot.retries.retry_queue) == planner_bot.retries.RETRY_QUEUE_SIZE

    def test_repeats_wait_for_the_first_message(self, planner_bot, db, user, telegram):
        row = self._due(db, user, repeat_min=30)
        _tick(planner_bot)
        # Telegram недоступен дольше интервала повтора.
        row.sent_at = datetime.now() - timedelta(minutes=31)
        db.commit()
        _tick(planner_bot)
        telegram.error = None
        _tick(planner_bot, 2)
        db.expire_all()
        assert len(telegram.sent) == 1
        assert "повтор" not in telegram.sent[0][1]
        assert row.repeat_count == 0

    @pytest.mark.parametrize("error", [NETWORK_DOWN, _api_error(429), _api_error(502)])
    def test_failed_repeat_does_not_use_the_limit(self, planner_bot, db, user, telegram, error):
        telegram.error = error
        row = self._fired(db, user)
        _tick(planner_bot, 5)
        db.expire_all()
        assert row.repeat_count == 0
        telegram.error = None
        _tick(planner_bot, 2)
        db.expire_all()
        assert row.repeat_count == 1
        assert ["(повтор 1/3)" in text for _, text in telegram.sent] == [True]

    def test_repeats_without_a_response_use_the_limit(self, planner_bot, db, user, telegram):
        # Запрос мог дойти, а потеряться — только ответ.
        telegram.error = requests.exceptions.ReadTimeout("slow")
        row = self._fired(db, user)
        for _ in range(user.reminder_repeat_max + 2):
            _tick(planner_bot, 2)
            db.expire_all()
            row.sent_at = datetime.now() - timedelta(minutes=31)
            db.commit()
        assert telegram.attempts == row.repeat_count == user.reminder_repeat_max

    def test_repeat_to_a_blocked_chat_uses_the_limit(self, planner_bot, db, user, telegram):
        telegram.error = _api_error(403)
        row = self._fired(db, user)
        _tick(planner_bot, 2)
        db.expire_all()
        assert (telegram.attempts, row.repeat_count) == (1, 1)

    def test_goal_alert_is_retried(self, planner_bot, db, user, telegram):
        _link(db, user)
        db.add(Goal(user_id=user.id, title="G", status="active", target_date=date.today()))
        db.commit()
        planner_bot.digest._send_goal_deadline_alerts()
        telegram.error = None
        _tick(planner_bot, 2)
        assert len(telegram.sent) == 1
        assert "дедлайн" in telegram.sent[0][1]


class TestScheduleAlerts:
    @pytest.fixture
    def telegram(self, planner_bot, monkeypatch):
        fake = _Telegram()
        monkeypatch.setattr(planner_bot.client.bot, "send_message", fake)
        return fake

    def _alert(self, db, user, **kw):
        row = ScheduleSyncAlert(user_id=user.id, message="m", **kw)
        db.add(row)
        db.commit()
        return row

    @TEMPORARY_ERRORS
    def test_alert_survives_an_outage(self, planner_bot, db, user, telegram, error):
        _link(db, user)
        rows = [self._alert(db, user), self._alert(db, user)]
        telegram.error = error
        for _ in range(12):
            planner_bot.schedule_alerts._deliver_schedule_alerts()
        assert telegram.attempts == 12  # один запрос за проход, пока Telegram недоступен
        telegram.error = None
        planner_bot.schedule_alerts._deliver_schedule_alerts()
        db.expire_all()
        assert all(row.telegram_sent_at is not None for row in rows)
        assert len(telegram.sent) == 2

    def test_blocked_chat_gives_up(self, planner_bot, db, user, telegram):
        _link(db, user)
        self._alert(db, user)
        telegram.error = _api_error(403)
        for _ in range(15):
            planner_bot.schedule_alerts._deliver_schedule_alerts()
        assert telegram.attempts == 10

    def test_stale_alert_does_not_hold_the_queue(self, planner_bot, db, user, telegram):
        _link(db, user)
        expired = datetime.utcnow() - planner_bot.schedule_alerts.SCHEDULE_ALERT_MAX_AGE - timedelta(minutes=1)
        self._alert(db, user, created_at=expired)
        planner_bot.schedule_alerts._deliver_schedule_alerts()
        assert telegram.attempts == 0


CHAT = 77


class _Chat:
    """Диалог через настоящий диспетчер telebot. Соблюдает лимиты Telegram:
    4096 символов после разбора разметки и 100 инлайн-кнопок."""

    def __init__(self, module, monkeypatch):
        self.bot = module
        self.sent, self.edits, self.answers = [], [], []
        self._id = 1000
        module.client.bot.threaded = False
        monkeypatch.setattr(module.client.bot, "send_message", self._send)
        monkeypatch.setattr(module.client.bot, "edit_message_text", self._edit)
        monkeypatch.setattr(module.client.bot, "answer_callback_query", self._answer)

    @staticmethod
    def _check(text, markup):
        visible = html.unescape(re.sub(r"<[^>]+>", "", text))
        if len(visible.encode("utf-16-le")) // 2 > 4096:
            raise _api_error(400)
        if isinstance(markup, types.InlineKeyboardMarkup) and sum(map(len, markup.keyboard)) > 100:
            raise _api_error(400)

    def _next(self):
        self._id += 1
        return self._id

    def _send(self, chat_id, text, reply_markup=None, **kwargs):
        self._check(text, reply_markup)
        message = SimpleNamespace(
            chat=SimpleNamespace(id=chat_id), message_id=self._next(), text=text,
            html_text=text, reply_markup=reply_markup, reply_to_message=None,
        )
        self.sent.append(message)
        return message

    def _edit(self, text, chat_id=None, message_id=None, reply_markup=None, **kwargs):
        self._check(text, reply_markup)
        self.edits.append(text)

    def _answer(self, callback_query_id, text=None, **kwargs):
        self.answers.append(text)

    def say(self, text):
        user = types.User(id=CHAT, is_bot=False, first_name="u")
        chat = types.Chat(id=CHAT, type="private")
        message = types.Message(self._next(), user, 0, chat, "text", {}, "")
        message.text = text
        self.bot.client.bot.process_new_messages([message])

    def press(self, message, label=None, index=0):
        buttons = [b for row in message.reply_markup.keyboard for b in row]
        button = next(b for b in buttons if b.text == label) if label else buttons[index]
        self.press_data(message, button.callback_data)

    def press_data(self, message, data):
        self.bot.client.bot.process_new_callback_query(
            [SimpleNamespace(id="1", data=data, message=message)]
        )


@pytest.fixture
def chat(planner_bot, db, user, monkeypatch):
    _link(db, user, chat=str(CHAT))
    return _Chat(planner_bot, monkeypatch)


class TestMenuButtonsDuringInput:
    """Кнопка нижнего меню во время ожидания текста — навигация, а не ввод."""

    def test_inbox_prompt(self, chat, db):
        chat.say(chat.bot.keyboards.BTN_INBOX)
        chat.say(chat.bot.keyboards.BTN_TODAY)
        assert db.query(InboxTask).count() == 0
        assert "На сегодня задач нет" in chat.sent[-1].text
        chat.say("обычный текст")
        assert db.query(InboxTask).count() == 0
        assert "Куда добавить" in chat.sent[-1].text

    @pytest.mark.parametrize("button", ["BTN_DAY", "BTN_WEEK"])
    def test_name_prompt(self, chat, button):
        chat.say(getattr(chat.bot.keyboards, button))
        chat.say(chat.bot.keyboards.BTN_TODAY)
        assert "На сегодня задач нет" in chat.sent[-1].text

    def test_inline_add_prompt(self, chat, db):
        old_menu = SimpleNamespace(chat=SimpleNamespace(id=CHAT), message_id=1)
        chat.press_data(old_menu, "menu:add")
        chat.say(chat.bot.keyboards.BTN_TODAY)
        assert db.query(DayTask).count() == 0
        assert "На сегодня задач нет" in chat.sent[-1].text

    def test_time_prompt(self, chat):
        chat.say("/remind")
        chat.say("позвонить")
        chat.press(chat.sent[-1], "Завтра")
        chat.say(chat.bot.keyboards.BTN_TODAY)
        assert "На сегодня задач нет" in chat.sent[-1].text

    def test_same_button_twice_saves_the_text_once(self, chat, db):
        chat.say(chat.bot.keyboards.BTN_INBOX)
        chat.say(chat.bot.keyboards.BTN_INBOX)
        chat.say("молоко")
        assert [task.title for task in db.query(InboxTask)] == ["молоко"]


class TestDayPicker:
    def _open(self, chat, button, text):
        chat.say(button)
        chat.say(text)
        return chat.sent[-1]

    def _pass_midnight(self, chat, monkeypatch):
        class Tomorrow(date):
            @classmethod
            def today(cls):
                return date.today() + timedelta(days=1)

        monkeypatch.setattr(chat.bot.handlers, "date", Tomorrow)

    def test_open_pickers_keep_their_own_text(self, chat, db):
        first = self._open(chat, chat.bot.keyboards.BTN_DAY, "A")
        second = self._open(chat, chat.bot.keyboards.BTN_WEEK, "B")
        chat.press(first, "Завтра")
        assert [task.title for task in db.query(DayTask)] == ["A"]
        assert db.query(WeekTask).count() == 0
        chat.press(second, "Завтра")
        assert [week.name for week in db.query(WeekTask)] == ["B"]

    def test_cancel_drops_only_its_own_picker(self, chat, db):
        first = self._open(chat, chat.bot.keyboards.BTN_DAY, "A")
        second = self._open(chat, chat.bot.keyboards.BTN_WEEK, "B")
        chat.press(first, "✖ Отмена")
        chat.press(second, "Завтра")
        assert [week.name for week in db.query(WeekTask)] == ["B"]

    def test_picker_works_once(self, chat, db):
        picker = self._open(chat, chat.bot.keyboards.BTN_DAY, "A")
        chat.press(picker, "Завтра")
        chat.press(picker, "Завтра")
        assert db.query(DayTask).count() == 1
        assert "Сессия истекла" in chat.answers[-1]

    def test_button_keeps_its_date_after_midnight(self, chat, db, monkeypatch):
        picker = self._open(chat, chat.bot.keyboards.BTN_DAY, "A")
        shown = date.today() + timedelta(days=2)
        self._pass_midnight(chat, monkeypatch)
        chat.press(picker, index=2)
        assert [task.day for task in db.query(DayTask)] == [shown]

    def test_reminder_does_not_accept_a_day_that_has_passed(self, chat, monkeypatch):
        chat.say("/remind")
        chat.say("позвонить")
        picker = chat.sent[-1]
        self._pass_midnight(chat, monkeypatch)
        chat.press(picker, "Сегодня")
        assert "уже прошёл" in chat.answers[-1]
        chat.press(picker, "Завтра")
        assert "Во сколько напомнить" in chat.sent[-1].text

    def test_abandoned_pickers_are_bounded(self, chat):
        limit = chat.bot.handlers.PENDING_ADD_PER_CHAT
        for n in range(limit + 3):
            self._open(chat, chat.bot.keyboards.BTN_DAY, str(n))
        assert len(chat.bot.handlers._pending_add) == limit
        assert [p["text"] for p in chat.bot.handlers._pending_add.values()][-1] == str(limit + 2)


class TestPlanButtons:
    def _task(self, db, user, **kw):
        row = DayTask(user_id=user.id, day=date.today(), title="t", status=0, subtasks=[], **kw)
        db.add(row)
        db.commit()
        return row

    def _plan(self, chat):
        chat.say("/today")
        return chat.sent[-1]

    def test_fresh_buttons_work_both_ways(self, chat, db, user):
        task = self._task(db, user)
        for expected in (1, 0):
            chat.press(self._plan(chat))
            db.expire_all()
            assert task.status == expected
            assert chat.answers[-1] == "Готово"

    def test_stale_button_does_not_reopen_a_done_task(self, chat, client, auth_headers, db, user):
        task = self._task(db, user)
        plan = self._plan(chat)
        response = client.patch(
            f"/day/{date.today()}/tasks/{task.id}",
            headers=auth_headers,
            json={"title": "t", "status": 1},
        )
        assert response.status_code == 200
        chat.press(plan)
        db.expire_all()
        assert task.status == 1

    def test_double_press_does_not_reopen_a_week_task(self, chat, db, user):
        today = date.today()
        week = WeekTask(
            user_id=user.id, name="w", start_date=today, end_date=today + timedelta(days=2),
            task_type="normal", status=0,
        )
        db.add(week)
        db.flush()
        self._task(db, user, source_week_task_id=week.id)
        plan = self._plan(chat)
        chat.press(plan)
        chat.press(plan)
        db.expire_all()
        assert week.status == 1

    def test_deleted_task_is_reported(self, chat, db, user):
        task = self._task(db, user)
        plan = self._plan(chat)
        db.delete(task)
        db.commit()
        chat.press(plan)
        assert chat.answers[-1] == "Задача уже удалена"
        assert "На сегодня задач нет" in chat.edits[-1]

    def test_task_deleted_while_waiting_is_reported(self, chat, db, user):
        task = self._task(db, user)
        plan = self._plan(chat)
        with _removed_before_lock(task.id):
            chat.press(plan)
        assert chat.answers[-1] == "Задача уже удалена"

    def test_reminder_of_a_task_deleted_while_waiting(self, chat, db, user):
        task = self._task(db, user)
        reminder = Reminder(
            user_id=user.id, text="t", remind_at=datetime.now(), sent=True,
            kind="task", source_task_id=task.id,
        )
        db.add(reminder)
        db.commit()
        with _removed_before_lock(task.id):
            assert chat.bot.reminders.ack_reminder(user.id, reminder.id, "done") is None

    def test_buttons_sent_before_the_update_still_toggle(self, chat, db, user):
        task = self._task(db, user)
        plan = self._plan(chat)
        for expected in (1, 0):
            chat.press_data(plan, f"tgl:{task.id}")
            db.expire_all()
            assert task.status == expected


class TestOverdueCount:
    """Приложение, уведомление о просрочке и бот отбирают одни и те же задачи."""

    @pytest.mark.parametrize("status, task_type, expected", [
        (0, "normal", 1),
        (1, "normal", 0),
        (1, "volume", 0),
        (1, "recurring", 1),
    ])
    def test_matches_the_app(
        self, planner_bot, client, db, user, auth_headers, status, task_type, expected
    ):
        today = date.today()
        start, end = today - timedelta(days=3), today - timedelta(days=2)
        week_task = WeekTask(
            user_id=user.id, name="w", start_date=start, end_date=end, status=status, task_type=task_type
        )
        db.add(week_task)
        db.flush()
        db.add_all(
            DayTask(user_id=user.id, day=day, title="w", source_week_task_id=week_task.id)
            for day in (start, end)
        )
        db.commit()
        assert len(client.get("/day-tasks/overdue", headers=auth_headers).json()) == expected
        assert planner_bot.plan._overdue_count(user.id, today) == expected

    def test_reads_all_week_tasks_at_once(self, planner_bot, db, user):
        today = date.today()
        day = today - timedelta(days=1)
        for i in range(3):
            week_task = WeekTask(user_id=user.id, name=f"w{i}", start_date=day, end_date=day)
            db.add(week_task)
            db.flush()
            db.add(DayTask(user_id=user.id, day=day, title="t", source_week_task_id=week_task.id))
        db.commit()
        user_id = user.id
        selects = []

        def record(conn, cursor, statement, *_):
            if statement.lstrip().upper().startswith("SELECT"):
                selects.append(statement)

        event.listen(engine, "before_cursor_execute", record)
        try:
            assert planner_bot.plan._overdue_count(user_id, today) == 3
        finally:
            event.remove(engine, "before_cursor_execute", record)
        # Сами задачи, начало дней, все строки этих дней и недельные задачи.
        assert len(selects) == 4

    def _task(self, db, user, days_ago=1, **kw):
        db.add(DayTask(user_id=user.id, day=date.today() - timedelta(days=days_ago), title="t", **kw))
        db.commit()

    def _counts(self, planner_bot, client, user, headers):
        return (
            planner_bot.plan._overdue_count(user.id, date.today()),
            len(client.get("/day-tasks/overdue", headers=headers).json()),
            client.post("/notifications/overdue-reminder", headers=headers).json()["count"],
        )

    def test_task_after_midnight_is_not_overdue_yet(self, planner_bot, client, db, user, auth_headers):
        self._task(db, user, start_time=time(0, 30), start_day_offset=1)
        assert self._counts(planner_bot, client, user, auth_headers) == (0, 0, 0)

    @pytest.mark.parametrize("ends_in, status, expected", [(1, 0, 0), (-1, 0, 1), (-1, 1, 0)])
    def test_days_of_one_week_task_count_once(
        self, planner_bot, client, db, user, auth_headers, ends_in, status, expected
    ):
        week_task = WeekTask(
            user_id=user.id, name="w", status=status,
            start_date=date.today() - timedelta(days=3), end_date=date.today() + timedelta(days=ends_in),
        )
        db.add(week_task)
        db.commit()
        for days_ago in (1, 2, 3):
            self._task(db, user, days_ago, source_week_task_id=week_task.id)
        assert self._counts(planner_bot, client, user, auth_headers) == (expected,) * 3

    def test_empty_day_still_shows_overdue(self, planner_bot, db, user):
        self._task(db, user)
        text = planner_bot.plan.format_plan(user.id, date.today())
        assert "На сегодня задач нет" in text
        assert "Просрочено задач: <b>1</b>" in text


class TestSavedRows:
    """Что именно бот пишет в базу: веб показывает эти строки как свои."""

    DAY_TASK_DEFAULTS = {
        "start_time": None, "start_day_offset": 0, "duration_min": None, "priority": "medium",
        "category": None, "status": 0, "subtasks": [], "source_inbox_task_id": None,
        "dismissed": False, "volume_done": None, "remind_lead_min": None,
    }

    @staticmethod
    def _fields(row, names):
        return {name: getattr(row, name) for name in names}

    def test_day_task(self, planner_bot, db, user):
        tomorrow = date.today() + timedelta(days=1)
        for title in (" A ", "B"):
            planner_bot.plan.add_day_task(user.id, title, tomorrow)
        rows = db.query(DayTask).order_by(DayTask.id).all()
        assert [(r.title, r.day, r.order_index) for r in rows] == [("A", tomorrow, 0), ("B", tomorrow, 1)]
        assert self._fields(rows[0], self.DAY_TASK_DEFAULTS) == self.DAY_TASK_DEFAULTS
        assert rows[0].source_week_task_id is None

    def test_day_task_does_not_fix_the_start_of_the_day(self, planner_bot, db, user):
        planner_bot.plan.add_day_task(user.id, "A", date.today() + timedelta(days=1))
        assert db.query(DaySettings).count() == 0

    def test_day_task_is_accepted_by_a_full_day(self, planner_bot, db, user):
        db.add(DayTask(user_id=user.id, day=date.today(), title="long", status=0, duration_min=60 * 60))
        db.commit()
        planner_bot.plan.add_day_task(user.id, "A", date.today())
        assert db.query(DayTask).count() == 2

    def test_week_task(self, planner_bot, db, user):
        day = date.today() + timedelta(days=1)
        db.add(DayTask(user_id=user.id, day=day, title="first", status=0, order_index=4))
        db.commit()
        for title in (" A ", "B"):
            planner_bot.plan.add_week_task(user.id, title, day)
        weeks = db.query(WeekTask).order_by(WeekTask.id).all()
        assert [(w.name, w.order_index) for w in weeks] == [("A", 0), ("B", 1)]
        expected = {
            "start_date": day, "end_date": day, "category": None, "important": False, "status": 0,
            "task_type": "normal", "repeat_days": [], "volume_value": None, "volume_unit": None,
            "subtasks": [],
        }
        assert self._fields(weeks[0], expected) == expected
        mirrors = db.query(DayTask).filter(DayTask.source_week_task_id.isnot(None)).order_by(DayTask.id).all()
        assert [(m.title, m.day, m.order_index, m.source_week_task_id) for m in mirrors] == [
            ("A", day, 5, weeks[0].id), ("B", day, 6, weeks[1].id)
        ]
        assert self._fields(mirrors[0], self.DAY_TASK_DEFAULTS) == self.DAY_TASK_DEFAULTS
        assert db.query(DaySettings).count() == 0

    def test_inbox_task(self, planner_bot, db, user):
        planner_bot.plan.add_inbox(user.id, " A ")
        row = db.query(InboxTask).one()
        expected = {
            "title": "A", "description": None, "priority": "medium", "category": None,
            "subtasks": [], "assigned_at": None, "completed_at": None,
        }
        assert self._fields(row, expected) == expected
        assert abs(row.created_at - datetime.utcnow()) < timedelta(minutes=1)

    def test_reminder(self, chat, db):
        chat.say("/remind")
        chat.say("позвонить")
        chat.press(chat.sent[-1], "Завтра")
        chat.say("9:05")
        day = date.today() + timedelta(days=1)
        row = db.query(Reminder).one()
        expected = {
            "text": "позвонить", "remind_at": datetime.combine(day, time(9, 5)), "sent": False,
            "recur_every": None, "recur_unit": None, "source_task_id": None, "ack": None,
        }
        assert self._fields(row, expected) == expected
        assert (row.kind or "manual") == "manual"
        assert "в 09:05: <b>позвонить</b>" in chat.sent[-1].text

    def test_time_that_has_passed_is_asked_again(self, chat, db):
        chat.say("/remind")
        chat.say("позвонить")
        chat.press(chat.sent[-1], "Сегодня")
        chat.say("00:00")
        assert chat.sent[-1].text == "Это время уже прошло 😅 Пришли другое (ЧЧ:ММ):"
        assert db.query(Reminder).count() == 0
        chat.say("/cancel")
        assert chat.sent[-1].text == "Отменено."


class TestReminderAnswers:
    def _reminder(self, db, user, **kw):
        fired = datetime.now().replace(second=0, microsecond=0) - timedelta(minutes=5)
        values = {"text": "r", "remind_at": fired, "sent": True, "sent_at": fired, "repeat_count": 2, **kw}
        row = Reminder(user_id=user.id, **values)
        db.add(row)
        db.commit()
        return row

    def _press(self, chat, data):
        message = SimpleNamespace(chat=SimpleNamespace(id=CHAT), message_id=1, html_text="⏰ r")
        chat.press_data(message, data)
        return chat.answers[-1]

    @pytest.mark.parametrize("status, answer", [("done", "✅ Сделано"), ("read", "👀 Прочитано")])
    def test_answer_is_saved(self, chat, db, user, status, answer):
        row = self._reminder(db, user)
        assert self._press(chat, f"rack:{row.id}:{status}") == answer
        assert chat.edits == [f"⏰ r\n\n<i>{answer}</i>"]
        db.expire_all()
        assert (row.ack, row.sent) == (status, True)
        assert row.ack_at is not None

    def test_recurring_answer_names_the_next_time(self, chat, db, user):
        row = self._reminder(db, user, recur_every=1, recur_unit="day")
        following = row.remind_at + timedelta(days=1)
        assert self._press(chat, f"rack:{row.id}:done").endswith(f"следующее {self._label(chat, following)}")
        db.expire_all()
        assert (row.remind_at, row.sent, row.ack, row.repeat_count) == (following, False, None, 0)

    def test_answer_to_a_moved_reminder(self, chat, db, user):
        row = self._reminder(db, user, sent=False)
        assert self._press(chat, f"rack:{row.id}:done") == "Напоминание уже перенесено"
        db.expire_all()
        assert row.ack is None

    @staticmethod
    def _label(chat, at):
        return f"{chat.bot.message_text.RU_WD[at.weekday()]} {at:%d.%m %H:%M}"

    def test_snooze_until_tomorrow_morning(self, chat, db, user):
        row = self._reminder(db, user, ack="read", ack_at=datetime.now())
        at = datetime.combine(date.today() + timedelta(days=1), time(9, 0))
        answer = f"Отложено до {self._label(chat, at)}"
        assert self._press(chat, f"rsnz:{row.id}:tom") == answer
        assert chat.edits == [f"⏰ r\n\n🔁 <i>{answer}</i>"]
        db.expire_all()
        assert (row.remind_at, row.sent, row.sent_at, row.ack, row.ack_at, row.repeat_count) == (
            at, False, None, None, None, 0
        )

    def test_snooze_by_minutes_counts_from_now(self, chat, db, user):
        row = self._reminder(db, user)
        before = datetime.now().replace(second=0, microsecond=0)
        self._press(chat, f"rsnz:{row.id}:30")
        db.expire_all()
        assert timedelta(minutes=30) <= row.remind_at - before <= timedelta(minutes=31)
        assert row.remind_at.second == 0

    @pytest.mark.parametrize("action", ["rack:{}:done", "rsnz:{}:30"])
    def test_other_users_reminder_is_reported_as_deleted(self, chat, db, other_user, action):
        row = self._reminder(db, other_user)
        assert self._press(chat, action.format(row.id)) == "Напоминание уже удалено"
        db.expire_all()
        assert (row.sent, row.ack) == (True, None)

    def test_delete_button(self, chat, db, user, other_user):
        own, foreign = self._reminder(db, user), self._reminder(db, other_user)
        assert self._press(chat, f"rem:del:{foreign.id}") == "Уже удалено"
        assert self._press(chat, f"rem:del:{own.id}") == "Удалено"
        assert self._press(chat, f"rem:del:{own.id}") == "Уже удалено"
        assert [r.id for r in db.query(Reminder)] == [foreign.id]


class TestTelegramSizeLimits:
    def _tasks(self, db, user, count, title):
        db.add_all(
            DayTask(
                user_id=user.id, day=date.today(), title=title, status=0, subtasks=[], order_index=i
            )
            for i in range(count)
        )
        db.commit()

    @pytest.mark.parametrize(
        "count, title",
        [(101, "t"), (30, "д" * 200), (30, "<&>" * 60), (30, "🙂" * 100), (1, "д" * 5000)],
        ids=["buttons", "text", "html", "emoji", "title"],
    )
    def test_long_plan_is_sent(self, chat, db, user, count, title):
        self._tasks(db, user, count, title)
        db.add(DayTask(user_id=user.id, day=date.today() - timedelta(days=1), title="o", status=0))
        db.commit()
        chat.say("/today")
        chat.bot.digest._send_daily_digest()
        assert len(chat.sent) == 2
        for message in chat.sent:
            assert "Просрочено задач" in message.text
            shown = message.text.count("▫️")
            assert shown > 0
            assert (f"и ещё задач: {count - shown}" in message.text) == (shown < count)

    def test_short_plan_is_not_cut(self, chat, db, user):
        self._tasks(db, user, 3, "д" * 200)
        chat.say("/today")
        assert chat.sent[-1].text.count("д" * 200) == 3
        assert "и ещё" not in chat.sent[-1].text
        assert len(chat.sent[-1].reply_markup.keyboard) == 3

    @pytest.mark.parametrize("char", ["д", "🙂", "&"])
    def test_long_notifications_are_sent(self, chat, db, user, char):
        text = char * 4090
        now = datetime.now()
        fired = now - timedelta(minutes=31)
        db.add_all([
            Reminder(user_id=user.id, text=text, remind_at=now - timedelta(minutes=1)),
            Reminder(user_id=user.id, text=text, remind_at=fired, sent=True, sent_at=fired),
            Goal(user_id=user.id, title=text, status="active", target_date=date.today()),
            ScheduleSyncAlert(user_id=user.id, message=text),
        ])
        db.commit()
        _tick(chat.bot)
        chat.bot.digest._send_goal_deadline_alerts()
        chat.bot.schedule_alerts._deliver_schedule_alerts()
        assert len(chat.sent) == 4
        assert _bell_count(db, user) == 2

    def test_long_inbox_text_is_kept_in_the_description(self, chat, db):
        text = "начало " + "д" * 4000 + " конец"
        chat.say(chat.bot.keyboards.BTN_INBOX)
        chat.say(text)
        task = db.query(InboxTask).one()
        assert task.title == text[:500]
        assert task.description == text
        assert "описании" in chat.sent[-1].text

    def test_short_inbox_text_has_no_description(self, chat, db):
        chat.say("/inbox молоко")
        assert db.query(InboxTask).one().description is None
        assert chat.sent[-1].text == "📥 Во «Входящие»: <b>молоко</b>"

    def test_shortened_day_task_is_reported(self, chat, db):
        chat.say("/add " + "д" * 4000)
        assert len(db.query(DayTask).one().title) == 500
        assert "только первые 500" in chat.sent[-1].text

    @pytest.mark.parametrize("button, model", [("BTN_DAY", DayTask), ("BTN_WEEK", WeekTask)])
    def test_shortened_picked_task_is_reported(self, chat, db, button, model):
        chat.say(getattr(chat.bot.keyboards, button))
        chat.say("д" * 4090)
        chat.press(chat.sent[-1], "Завтра")
        assert db.query(model).count() == 1
        assert "только первые 500" in chat.edits[-1]

    @pytest.mark.parametrize(
        "button, note", [("📥 Во входящие", "описании"), ("🗓 В план дня", "только первые 500")]
    )
    def test_long_captured_text_is_confirmed(self, chat, button, note):
        text = "д" * 4090
        chat.say(text)
        question = chat.sent[-1]
        question.reply_to_message = SimpleNamespace(text=text)
        chat.press(question, button)
        assert note in chat.edits[-1]

    def test_shortened_reminder_is_reported(self, chat, db):
        chat.say("/remind")
        chat.say("д" * 4090)
        chat.press(chat.sent[-1], "Завтра")
        chat.say("12:00")
        assert len(db.query(Reminder).one().text) == 1000
        assert "только первые 1000" in chat.sent[-1].text


class TestStartup:
    @pytest.fixture
    def pauses(self, planner_bot, monkeypatch):
        for name in ("_set_commands", "digest_loop", "reminders_loop", "schedule_alerts_loop"):
            monkeypatch.setattr(planner_bot.startup, name, lambda: None)
        slept = []
        monkeypatch.setattr(planner_bot.startup, "time", SimpleNamespace(sleep=slept.append))
        return slept

    def _run(self, bot, monkeypatch, outage):
        """main() с подменёнными запросами; возвращает вызовы в порядке следования."""
        calls = []

        def get_updates(offset=None, **kwargs):
            calls.append(("get_updates", offset))
            if len(calls) <= outage:
                raise requests.exceptions.ConnectionError(SECRET_URL)
            return []

        monkeypatch.setattr(bot.client.bot, "get_updates", get_updates)
        monkeypatch.setattr(
            bot.client.bot, "infinity_polling", lambda **kw: calls.append(("polling", kw.get("skip_pending")))
        )
        bot.startup.main()
        return calls

    def test_outage_is_waited_out_with_backoff(self, planner_bot, monkeypatch, pauses, capsys):
        calls = self._run(planner_bot, monkeypatch, outage=7)
        assert pauses == [3, 6, 12, 24, 48, 60, 60]
        assert calls[-1][0] == "polling"
        out = "".join(capsys.readouterr())
        assert out.count("ConnectionError") == 7
        assert TOKEN not in out

    def test_updates_from_downtime_are_still_discarded(self, planner_bot, monkeypatch, pauses):
        # Пропуск делает сам бот: у telebot он вне защищённого цикла.
        calls = self._run(planner_bot, monkeypatch, outage=0)
        assert calls == [("get_updates", -1), ("polling", None)]
        assert pauses == []


# telebot берёт первый подходящий обработчик, поэтому порядок — часть поведения.
MESSAGE_HANDLERS = [
    ("handle_start", ["start"]),
    ("handle_help", ["help"]),
    ("handle_menu", ["menu"]),
    ("handle_main_buttons", None),
    ("handle_remind", ["remind"]),
    ("handle_reminders", ["reminders"]),
    ("handle_add", ["add"]),
    ("handle_today", ["today"]),
    ("handle_inbox", ["inbox", "in"]),
    ("handle_text", None),
]
CALLBACK_HANDLERS = [
    ("cb_pick", "pick:2026-01-01"),
    ("cb_reminders", "rem:new"),
    ("cb_toggle", "tgl:1:1"),
    ("cb_capture", "cap:in"),
    ("cb_menu", "menu:today"),
    ("cb_snooze", "rsnz:1:10"),
    ("cb_ack", "rack:1:done"),
]

# Настоящий запуск файла, но вместо Telegram и фоновых потоков — печать.
RUN_ENTRY_POINT = """
import runpy, sys, threading, telebot

start_thread = threading.Thread.start

def start(self):
    if type(self) is threading.Thread:
        print("thread", self._target.__name__)
    else:
        start_thread(self)

threading.Thread.start = start
telebot.TeleBot.set_my_commands = lambda self, commands: print("commands", *[c.command for c in commands])
telebot.TeleBot.get_updates = lambda self, offset: print("get_updates", offset)
telebot.TeleBot.infinity_polling = lambda self, timeout: print(
    "polling", len(self.message_handlers), len(self.callback_query_handlers)
)
sys.path[0] = sys.argv[1]
runpy.run_path(sys.argv[1] + "/bot.py", run_name="__main__")
"""


class TestHandlers:
    def test_message_handlers_keep_their_order(self, planner_bot):
        handlers = planner_bot.client.bot.message_handlers
        assert [
            (h["function"].__name__, h["filters"].get("commands")) for h in handlers
        ] == MESSAGE_HANDLERS
        assert all(h["filters"]["content_types"] == ["text"] for h in handlers)

    @pytest.mark.parametrize(
        "text, expected",
        [
            ("/start 000001", "handle_start"),
            ("/help", "handle_help"),
            ("/menu", "handle_menu"),
            ("🗓 Сегодня", "handle_main_buttons"),
            ("📥 Входящие", "handle_main_buttons"),
            ("➕ В день", "handle_main_buttons"),
            ("📅 В неделю", "handle_main_buttons"),
            ("⏰ Напоминание", "handle_main_buttons"),
            ("❓ Помощь", "handle_main_buttons"),
            ("/remind", "handle_remind"),
            ("/reminders", "handle_reminders"),
            ("/add молоко", "handle_add"),
            ("/today", "handle_today"),
            ("/inbox молоко", "handle_inbox"),
            ("/in молоко", "handle_inbox"),
            ("/unknown", "handle_text"),
            ("молоко", "handle_text"),
        ],
    )
    def test_text_reaches_its_handler(self, planner_bot, text, expected):
        bot = planner_bot.client.bot
        message = SimpleNamespace(text=text, content_type="text", chat=SimpleNamespace(type="private"))
        matching = [h for h in bot.message_handlers if bot._test_message_handler(h, message)]
        assert matching[0]["function"].__name__ == expected
        assert matching[-1]["function"].__name__ == "handle_text"

    def test_each_callback_has_exactly_one_handler(self, planner_bot):
        handlers = planner_bot.client.bot.callback_query_handlers
        assert [h["function"].__name__ for h in handlers] == [name for name, _ in CALLBACK_HANDLERS]
        for name, data in CALLBACK_HANDLERS:
            call = SimpleNamespace(data=data)
            matching = [h for h in handlers if h["filters"]["func"](call)]
            assert [h["function"].__name__ for h in matching] == [name]


def test_entry_point_starts_as_a_script(monkeypatch):
    """Как в docker-compose: рабочая папка — backend, запускается bot/bot.py."""
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", TOKEN)
    monkeypatch.setenv("TELEGRAM_PROXY", "")
    monkeypatch.setenv("PYTHON_DOTENV_DISABLED", "1")
    monkeypatch.setenv("PYTHONIOENCODING", "utf-8")
    result = subprocess.run(
        [sys.executable, "-c", RUN_ENTRY_POINT, str(BOT_DIR)],
        cwd=BOT_DIR.parent / "backend", capture_output=True, text=True, encoding="utf-8", timeout=60,
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.splitlines() == [
        "commands menu today add remind reminders inbox help",
        "thread digest_loop",
        "thread reminders_loop",
        "thread schedule_alerts_loop",
        "get_updates -1",
        "Telegram bot started (long polling)…",
        f"polling {len(MESSAGE_HANDLERS)} {len(CALLBACK_HANDLERS)}",
    ]
