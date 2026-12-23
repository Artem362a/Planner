"""Тексты сообщений: лимиты Telegram, сокращение, даты и время."""

from __future__ import annotations

import html

# Telegram принимает до 4096 символов. Запас — на заголовок и приписку
# «Сделано»/«Отложено» к уже отправленному.
MESSAGE_LIMIT = 3900
TITLE_LIMIT = 500
REMINDER_LIMIT = 1000

RU_MONTHS = [
    "", "января", "февраля", "марта", "апреля", "мая", "июня",
    "июля", "августа", "сентября", "октября", "ноября", "декабря",
]
RU_WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]


def tg_len(text: str) -> int:
    """Длина в единицах Telegram (UTF-16): эмодзи считается за два символа."""
    return len(text.encode("utf-16-le")) // 2


def cut(text: str, limit: int = MESSAGE_LIMIT) -> str:
    """Укоротить исходный текст до вставки в HTML: резать разметку нельзя."""
    if tg_len(text) <= limit:
        return text
    return text.encode("utf-16-le")[: (limit - 1) * 2].decode("utf-16-le", "ignore") + "…"


def saved_text(text: str, limit: int = TITLE_LIMIT) -> str:
    """Подтверждение: текст в том виде, в каком сохранён."""
    saved = f"<b>{html.escape(text[:limit])}</b>"
    if len(text) > limit:
        saved += f"\n\n✂️ Текст длинный, сохранил только первые {limit} символов."
    return saved


def saved_inbox_text(text: str) -> str:
    saved = f"<b>{html.escape(text[:TITLE_LIMIT])}</b>"
    if len(text) > TITLE_LIMIT:
        saved += "\n\nПолный текст — в описании."
    return saved


def parse_hhmm(raw: str) -> tuple[int, int] | None:
    """«18:30», «18.30», «18 30», «1830», «9» → (час, минута) или None."""
    s = (raw or "").strip().replace(".", ":").replace(" ", ":")
    if not s:
        return None
    if s.isdigit():
        if len(s) <= 2:
            hh, mm = int(s), 0
        elif len(s) == 3:
            hh, mm = int(s[0]), int(s[1:])
        elif len(s) == 4:
            hh, mm = int(s[:2]), int(s[2:])
        else:
            return None
    elif ":" in s:
        parts = s.split(":")
        if len(parts) != 2 or not parts[0].isdigit() or not parts[1].isdigit():
            return None
        hh, mm = int(parts[0]), int(parts[1])
    else:
        return None
    if not (0 <= hh <= 23 and 0 <= mm <= 59):
        return None
    return hh, mm
