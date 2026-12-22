"""Доставка наступивших напоминаний и повторы без ответа."""

from __future__ import annotations

import html
import time
from datetime import datetime, timedelta

import requests

from db import (
    Notification,
    NotificationRecipient,
    Reminder,
    SessionLocal,
    TelegramLink,
    User,
)
from reminder_rules import add_interval, catch_up_recurring, latest_occurrence

from planner_bot.client import bot, describe_error, is_permanent
from planner_bot.keyboards import reminder_keyboard
from planner_bot.message_text import cut
from planner_bot.reminders import unanswered_reminder
from planner_bot.retries import queue_retry, retry_failed_sends, retry_queue


def _deliver_due_reminders() -> None:
    """Наступившие напоминания: колокольчик на сайте + сообщение в TG.

    Помечаем sent сразу после создания уведомления: если Telegram недоступен,
    напоминание не продублируется при следующем тике (in-app уже есть), а
    сообщение в TG уйдёт из очереди повторов.
    """
    now = datetime.now()
    # (chat_id, user_id, text, reminder_id, remind_at)
    tg_targets: list[tuple[int, int, str, int, datetime]] = []

    with SessionLocal() as db:
        due = (
            db.query(Reminder)
            .filter(
                Reminder.sent == False,  # noqa: E712
                Reminder.remind_at <= now,
            )
            .all()
        )
        if not due:
            return

        for r in due:
            notif = Notification(
                title="Напоминание",
                message=r.text,
                created_by_user_id=r.user_id,
                audience_type="single",
            )
            db.add(notif)
            db.flush()
            db.add(
                NotificationRecipient(
                    notification_id=notif.id,
                    user_id=r.user_id,
                    is_read=False,
                )
            )

            link = (
                db.query(TelegramLink)
                .filter(
                    TelegramLink.user_id == r.user_id,
                    TelegramLink.chat_id.isnot(None),
                )
                .first()
            )
            if r.recur_every:
                # После простоя бота пропущенные циклы не доставляем по одному.
                r.remind_at = latest_occurrence(r.remind_at, r.recur_every, r.recur_unit, now)
            if link:
                tg_targets.append((int(link.chat_id), r.user_id, r.text, r.id, r.remind_at))

            r.sent = True
            r.sent_at = now
        db.commit()

    print(f"delivered {len(due)} reminder(s), tg={len(tg_targets)}", flush=True)
    for chat_id, user_id, text, reminder_id, remind_at in tg_targets:
        text = f"⏰ <b>Напоминание</b>\n\n{html.escape(cut(text))}"
        try:
            bot.send_message(chat_id, text, reply_markup=reminder_keyboard(reminder_id))
        except Exception as e:  # noqa: BLE001
            print(f"reminder send failed for {chat_id}: {describe_error(e)}", flush=True)
            if not is_permanent(e):
                queue_retry(user_id, text, reminder_id, remind_at)


def _redeliver_unacked() -> None:
    """Повторная доставка напоминаний без ответа + перепланирование
    повторяющихся, у которых пропущен целый цикл.

    Интервал и максимум повторов — настройки пользователя
    (reminder_repeat_min = 0 отключает повторы). Повторы шлём только в TG:
    в колокольчике уведомление и так висит непрочитанным. Повтор засчитываем
    после отправки, чтобы сбой сети не расходовал лимит. Исключение — таймаут
    ответа: сообщение могло дойти, и без учёта повторы шли бы без конца.
    """
    now = datetime.now()
    waiting = {item.reminder_id for item in retry_queue.copy()}
    # (chat_id, text, reminder_id, remind_at, n, total)
    tg_targets: list[tuple[int, str, int, datetime, int, int]] = []

    with SessionLocal() as db:
        rows = (
            db.query(Reminder, User)
            .join(User, User.id == Reminder.user_id)
            .filter(
                Reminder.sent == True,  # noqa: E712
                Reminder.ack.is_(None),
            )
            .all()
        )
        if not rows:
            return

        links = {
            link.user_id: link.chat_id
            for link in db.query(TelegramLink).filter(TelegramLink.chat_id.isnot(None)).all()
        }

        for r, u in rows:
            # Наступил следующий цикл повторяющегося — возвращаем в очередь,
            # следующий тик доставит его.
            if r.recur_every and add_interval(r.remind_at, r.recur_every, r.recur_unit) <= now:
                catch_up_recurring(r, now)
                continue

            if r.id in waiting:  # ещё не дошло само напоминание
                continue

            repeat_min = u.reminder_repeat_min or 0
            repeat_max = u.reminder_repeat_max or 0
            if repeat_min <= 0 or r.repeat_count >= repeat_max:
                continue
            if r.sent_at is None or now < r.sent_at + timedelta(minutes=repeat_min):
                continue

            chat_id = links.get(r.user_id)
            if chat_id is None:
                continue

            tg_targets.append(
                (int(chat_id), r.text, r.id, r.remind_at, r.repeat_count + 1, repeat_max)
            )
        db.commit()

    for chat_id, text, reminder_id, remind_at, n, total in tg_targets:
        no_response = False
        try:
            bot.send_message(
                chat_id,
                f"🔔 <b>Напоминание</b> <i>(повтор {n}/{total})</i>\n\n{html.escape(cut(text))}",
                reply_markup=reminder_keyboard(reminder_id),
            )
        except Exception as e:  # noqa: BLE001
            print(f"reminder repeat failed for {chat_id}: {describe_error(e)}", flush=True)
            no_response = isinstance(e, requests.exceptions.ReadTimeout)
            if not no_response and not is_permanent(e):
                return  # остальные тоже подождут следующего тика

        with SessionLocal() as db:
            r = unanswered_reminder(db, reminder_id, remind_at)
            if r is not None:
                r.repeat_count = n
                r.sent_at = datetime.now()
                db.commit()
        if no_response:
            return


def reminders_loop() -> None:
    """Каждые ~30 сек проверяем наступившие напоминания. Как и дайджест,
    тело обёрнуто в try/except, чтобы разовая ошибка не убила поток."""
    print("reminders loop started", flush=True)
    while True:
        try:
            retry_failed_sends()
        except Exception as e:  # noqa: BLE001
            print(f"retry loop error: {describe_error(e)}", flush=True)
        try:
            _deliver_due_reminders()
        except Exception as e:  # noqa: BLE001
            print(f"reminders loop error: {describe_error(e)}", flush=True)
        try:
            _redeliver_unacked()
        except Exception as e:  # noqa: BLE001
            print(f"redeliver loop error: {describe_error(e)}", flush=True)
        time.sleep(30)
