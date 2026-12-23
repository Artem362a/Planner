"""Уведомления об изменениях расписания."""

from __future__ import annotations

import html
import time
from datetime import datetime, timedelta

from db import ScheduleSyncAlert, SessionLocal, TelegramLink

from planner_bot.client import bot, describe_error, is_permanent
from planner_bot.message_text import cut

# Одно вечно падающее сообщение не должно держать очередь остальных.
SCHEDULE_ALERT_MAX_AGE = timedelta(days=2)


def _deliver_schedule_alerts() -> None:
    """Отправить очередь уведомлений. Попытки расходует только отказ самого
    Telegram; при временной ошибке очередь ждёт следующего прохода."""
    targets: list[tuple[int, int, str]] = []
    with SessionLocal() as db:
        rows = (
            db.query(ScheduleSyncAlert)
            .filter(
                ScheduleSyncAlert.telegram_sent_at.is_(None),
                ScheduleSyncAlert.attempts < 10,
                ScheduleSyncAlert.created_at >= datetime.utcnow() - SCHEDULE_ALERT_MAX_AGE,
            )
            .order_by(ScheduleSyncAlert.created_at.asc(), ScheduleSyncAlert.id.asc())
            .limit(20)
            .all()
        )
        for alert in rows:
            link = (
                db.query(TelegramLink)
                .filter(
                    TelegramLink.user_id == alert.user_id,
                    TelegramLink.chat_id.isnot(None),
                )
                .first()
            )
            if link is None:
                alert.telegram_sent_at = datetime.now()
                continue
            targets.append((alert.id, int(link.chat_id), alert.message))
        db.commit()

    for alert_id, chat_id, message in targets:
        try:
            bot.send_message(
                chat_id,
                "📚 <b>Расписание изменилось</b>\n\n" + html.escape(cut(message)),
            )
        except Exception as exc:  # noqa: BLE001
            print(f"schedule alert send failed for {chat_id}: {describe_error(exc)}", flush=True)
            if not is_permanent(exc):
                return
            with SessionLocal() as db:
                row = db.query(ScheduleSyncAlert).filter(ScheduleSyncAlert.id == alert_id).first()
                if row is not None:
                    row.attempts += 1
                    db.commit()
            continue

        with SessionLocal() as db:
            row = db.query(ScheduleSyncAlert).filter(ScheduleSyncAlert.id == alert_id).first()
            if row is not None:
                row.telegram_sent_at = datetime.now()
                db.commit()


def schedule_alerts_loop() -> None:
    print("schedule alerts loop started", flush=True)
    while True:
        try:
            _deliver_schedule_alerts()
        except Exception as exc:  # noqa: BLE001
            print(f"schedule alerts loop error: {describe_error(exc)}", flush=True)
        time.sleep(30)
