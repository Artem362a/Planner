"""Telegram-бот планировщика.

Тонкий слой поверх той же БД, что и бэкенд: шарит SQLAlchemy-модели,
работает через long polling (за NAT, без вебхуков).

MVP:
  - /start <код>  — привязка Telegram-чата к аккаунту (код берётся в вебе).
  - любое сообщение — быстрый захват во «Входящие».
  - /today        — задачи на сегодня.
  - /help         — помощь.
  - ежедневный дайджест (план на день + просрочка) в DIGEST_HOUR.
"""

from __future__ import annotations

import sys
from pathlib import Path

from dotenv import load_dotenv

# Бот шарит модели и БД с бэкендом.
BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
sys.path.insert(0, str(BACKEND_DIR))

# .env бэкенда содержит DATABASE_URL (+ туда же кладём TELEGRAM_BOT_TOKEN).
load_dotenv(BACKEND_DIR / ".env")
load_dotenv()  # на случай локального .env рядом с ботом

from planner_bot.startup import main  # noqa: E402

if __name__ == "__main__":
    main()
