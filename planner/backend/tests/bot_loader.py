"""Загрузка бота для тестов: через настоящий bot.py, но без сети и в БД теста."""
from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

from sqlalchemy.orm import Session

import db

BOT_DIR = Path(__file__).resolve().parents[2] / "bot"
TOKEN = "123456:unit-test-token"


def load_planner_bot(connection, monkeypatch):
    """Свежий пакет planner_bot: состояние диалогов и очередей не переходит
    из теста в тест. Модули бота доступны как его атрибуты."""
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", TOKEN)
    monkeypatch.setenv("TELEGRAM_PROXY", "")
    monkeypatch.setenv("PYTHON_DOTENV_DISABLED", "1")
    monkeypatch.syspath_prepend(str(BOT_DIR))
    for name in [n for n in sys.modules if n.split(".")[0] == "planner_bot"]:
        del sys.modules[name]

    spec = importlib.util.spec_from_file_location("planner_bot_entry", BOT_DIR / "bot.py")
    with monkeypatch.context() as patch:
        # Модули бота берут SessionLocal при импорте.
        patch.setattr(
            db,
            "SessionLocal",
            lambda: Session(bind=connection, join_transaction_mode="create_savepoint", autoflush=False),
        )
        spec.loader.exec_module(importlib.util.module_from_spec(spec))
    return sys.modules["planner_bot"]
