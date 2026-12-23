"""Запуск: меню команд, фоновые циклы и long polling."""

from __future__ import annotations

import threading
import time

from telebot import types

from planner_bot import handlers  # noqa: F401 — регистрирует обработчики
from planner_bot.client import bot, describe_error
from planner_bot.digest import digest_loop
from planner_bot.reminder_delivery import reminders_loop
from planner_bot.schedule_alerts import schedule_alerts_loop


def _set_commands() -> None:
    """Меню команд (кнопка «/» в чате)."""
    try:
        bot.set_my_commands(
            [
                types.BotCommand("menu", "Меню с кнопками"),
                types.BotCommand("today", "План на сегодня"),
                types.BotCommand("add", "Задача в план на сегодня"),
                types.BotCommand("remind", "Поставить напоминание"),
                types.BotCommand("reminders", "Активные напоминания"),
                types.BotCommand("inbox", "Добавить во «Входящие»"),
                types.BotCommand("help", "Помощь"),
            ]
        )
    except Exception as e:  # noqa: BLE001
        print(f"set_my_commands failed: {describe_error(e)}", flush=True)


def _skip_pending_updates() -> None:
    """Дождаться Telegram и отбросить накопившееся за простой. Параметр
    skip_pending делает этот запрос без защиты: сбой сети завершил бы процесс
    вместе с фоновыми потоками."""
    delay = 3
    while True:
        try:
            bot.get_updates(offset=-1)
            return
        except Exception as e:  # noqa: BLE001
            print(f"startup failed, retry in {delay}s: {describe_error(e)}", flush=True)
            time.sleep(delay)
            delay = min(delay * 2, 60)


def main() -> None:
    _set_commands()
    threading.Thread(target=digest_loop, daemon=True).start()
    threading.Thread(target=reminders_loop, daemon=True).start()
    threading.Thread(target=schedule_alerts_loop, daemon=True).start()
    _skip_pending_updates()
    print("Telegram bot started (long polling)…", flush=True)
    try:
        bot.infinity_polling(timeout=30)
    except Exception as e:  # noqa: BLE001
        # Без traceback: в тексте сетевой ошибки есть URL с токеном.
        print(f"polling failed: {describe_error(e)}", flush=True)
        raise SystemExit(1) from None
