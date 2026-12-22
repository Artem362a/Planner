"""The models in db.py and the alembic migrations must describe one schema.

Autogenerate does not compare CHECK constraints, and env.py does not turn on
the comparison of server defaults, so drift in those is not noticed here.
"""
from __future__ import annotations

import logging
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from alembic.util import CommandError
from sqlalchemy import Index

import db as models

ALEMBIC_INI = Path(models.__file__).with_name("alembic.ini")


@pytest.fixture
def check_schema():
    """alembic/env.py calls fileConfig, which replaces the root handlers and
    disables existing loggers; put them back for the tests that follow."""
    root = logging.getLogger()
    handlers, level = root.handlers[:], root.level
    loggers = [item for item in logging.Logger.manager.loggerDict.values() if isinstance(item, logging.Logger)]
    states = [(item, item.disabled, item.level, item.handlers[:], item.propagate) for item in loggers]
    try:
        yield lambda: command.check(Config(str(ALEMBIC_INI)))
    finally:
        root.handlers[:] = handlers
        root.setLevel(level)
        for item, disabled, item_level, item_handlers, propagate in states:
            item.disabled = disabled
            item.setLevel(item_level)
            item.handlers[:] = item_handlers
            item.propagate = propagate


def test_models_match_migrations(check_schema):
    check_schema()


def test_a_model_change_without_a_migration_is_noticed(check_schema):
    table = models.DayTask.__table__
    index = Index("ix_day_tasks_drift_probe", table.c.user_id, table.c.day)
    try:
        with pytest.raises(CommandError, match="ix_day_tasks_drift_probe"):
            check_schema()
    finally:
        table.indexes.discard(index)
