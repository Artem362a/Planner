"""Клиент Telegram: единственный экземпляр бота, прокси и безопасные логи."""

from __future__ import annotations

import logging
import os
import re

import telebot
from telebot import apihelper

TOKEN = os.environ["TELEGRAM_BOT_TOKEN"]

# Прокси для доступа к api.telegram.org (если провайдер блокирует Telegram).
# Пример: TELEGRAM_PROXY=socks5h://127.0.0.1:10808  или  http://127.0.0.1:8080
TELEGRAM_PROXY = os.getenv("TELEGRAM_PROXY", "").strip()
if TELEGRAM_PROXY:
    apihelper.proxy = {"https": TELEGRAM_PROXY, "http": TELEGRAM_PROXY}

bot = telebot.TeleBot(TOKEN, parse_mode="HTML")


def describe_error(e: Exception) -> str:
    """Описание ошибки для лога. str(e) сетевой ошибки содержит URL запроса,
    а в нём — токен бота и текст сообщения."""
    if isinstance(e, apihelper.ApiTelegramException):
        return f"{type(e).__name__} {e.error_code}: {e.description}"
    return type(e).__name__


def is_permanent(e: Exception) -> bool:
    """Telegram отклонил сам запрос (чат заблокирован и т.п.) — повторять незачем."""
    return (
        isinstance(e, apihelper.ApiTelegramException)
        and 400 <= e.error_code < 500
        and e.error_code != 429
    )


class _RedactRequestUrl(logging.Filter):
    """Убирает токен и параметры запроса из собственных логов telebot."""

    _url = re.compile(r"/bot[^/\s]+/(\w+)(\?\S*)?")

    def filter(self, record: logging.LogRecord) -> bool:
        message = self._url.sub(r"/bot<token>/\1", record.getMessage())
        record.msg = message.replace(TOKEN, "<token>")
        record.args = None
        return True


telebot.logger.addFilter(_RedactRequestUrl())
