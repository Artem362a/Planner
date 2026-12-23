"""Раз в сутки: дайджест дня и предупреждения о дедлайнах целей."""

from __future__ import annotations

import html
import os
import time
from collections import Counter
from datetime import date, datetime

from db import (
    Goal,
    Notification,
    NotificationRecipient,
    SessionLocal,
    TelegramLink,
    User,
)

from planner_bot.client import bot, describe_error, is_permanent
from planner_bot.message_text import cut
from planner_bot.plan import format_plan
from planner_bot.retries import queue_retry

DIGEST_HOUR = int(os.getenv("TELEGRAM_DIGEST_HOUR", "8"))


def _send_daily_digest() -> None:
    today = date.today()
    with SessionLocal() as db:
        links = (
            db.query(TelegramLink)
            .filter(TelegramLink.chat_id.isnot(None))
            .all()
        )
        targets = [(link.chat_id, link.user_id) for link in links]

    print(f"sending daily digest to {len(targets)} chat(s)", flush=True)
    for chat_id, user_id in targets:
        try:
            bot.send_message(int(chat_id), format_plan(user_id, today))
        except Exception as e:  # noqa: BLE001
            print(f"digest send failed for {chat_id}: {describe_error(e)}", flush=True)


GOAL_DEADLINE_TITLE = "Дедлайн цели"


def _send_goal_deadline_alerts() -> None:
    """Предупреждения о дедлайнах целей: за goal_deadline_days дней (настройка
    пользователя, 0 = выключено) и в сам день дедлайна. Колокольчик + TG.
    Вызывается раз в сутки вместе с дайджестом."""
    today = date.today()
    tg_targets: list[tuple[int, int, str]] = []  # (chat_id, user_id, message)

    with SessionLocal() as db:
        rows = (
            db.query(Goal, User)
            .join(User, User.id == Goal.user_id)
            .filter(
                Goal.status == "active",
                Goal.target_date.isnot(None),
            )
            .all()
        )
        if not rows:
            return

        links = {
            link.user_id: link.chat_id
            for link in db.query(TelegramLink).filter(TelegramLink.chat_id.isnot(None)).all()
        }

        # После перезапуска бота в час дайджеста не повторяем уже отправленное.
        # Смотрим на само уведомление: получателя пользователь мог удалить.
        midnight = datetime(today.year, today.month, today.day).astimezone()
        already_sent = Counter(
            (user_id, message)
            for user_id, message in db.query(
                Notification.created_by_user_id, Notification.message
            ).filter(
                Notification.title == GOAL_DEADLINE_TITLE,
                Notification.created_at >= midnight,
            )
        )

        sent = 0
        for g, u in rows:
            lead_days = u.goal_deadline_days or 0
            if lead_days <= 0:
                continue
            days_left = (g.target_date - today).days
            if days_left != lead_days and days_left != 0:
                continue

            title = g.title
            when = g.target_date.strftime("%d.%m")
            if days_left == 0:
                message = f"Сегодня дедлайн цели «{title}»"
            else:
                message = f"Через {days_left} дн. дедлайн цели «{title}» ({when})"

            if already_sent[(g.user_id, message)] > 0:
                already_sent[(g.user_id, message)] -= 1
                continue

            notif = Notification(
                title=GOAL_DEADLINE_TITLE,
                message=message,
                created_by_user_id=g.user_id,
                audience_type="single",
            )
            db.add(notif)
            db.flush()
            db.add(
                NotificationRecipient(
                    notification_id=notif.id,
                    user_id=g.user_id,
                    is_read=False,
                )
            )
            sent += 1

            chat_id = links.get(g.user_id)
            if chat_id is not None:
                tg_targets.append((int(chat_id), g.user_id, message))
        db.commit()

    if sent:
        print(f"goal deadline alerts: {sent}, tg={len(tg_targets)}", flush=True)
    for chat_id, user_id, message in tg_targets:
        text = f"🎯 <b>{html.escape(cut(message))}</b>"
        try:
            bot.send_message(chat_id, text)
        except Exception as e:  # noqa: BLE001
            print(f"goal deadline send failed for {chat_id}: {describe_error(e)}", flush=True)
            if not is_permanent(e):
                queue_retry(user_id, text)


def digest_loop() -> None:
    """Раз в сутки в DIGEST_HOUR шлём дайджест всем привязанным.

    Тело обёрнуто в try/except: разовая ошибка (БД/сеть) не должна убивать
    поток — иначе дайджест молча перестаёт приходить, хотя бот «работает».
    Дайджест и цели отмечаются отдельно, чтобы сбой одного не повторял другое.
    """
    print(f"digest loop started (hour={DIGEST_HOUR}, tz local)", flush=True)
    digest_sent_for: date | None = None
    goals_sent_for: date | None = None
    while True:
        now = datetime.now()
        if now.hour == DIGEST_HOUR:
            try:
                if digest_sent_for != now.date():
                    _send_daily_digest()
                    digest_sent_for = now.date()
            except Exception as e:  # noqa: BLE001
                print(f"digest loop error: {describe_error(e)}", flush=True)
            try:
                if goals_sent_for != now.date():
                    _send_goal_deadline_alerts()
                    goals_sent_for = now.date()
            except Exception as e:  # noqa: BLE001
                print(f"goal deadline loop error: {describe_error(e)}", flush=True)
        time.sleep(60)
