"""Wording rules of the texts that the backend builds for the user."""
from __future__ import annotations

from datetime import date, timedelta

import pytest

from db import DayTask, Notification


class TestPluralize:
    """The rule is nested in create_overdue_reminder, so check the message it builds.

    11..19 -> "задач", last digit 1 -> "задача", 2..4 -> "задачи", otherwise "задач".
    """

    @pytest.mark.parametrize(
        "n,expected",
        [
            (1, "задача"),
            (2, "задачи"),
            (3, "задачи"),
            (4, "задачи"),
            (5, "задач"),
            (10, "задач"),
            (11, "задач"),
            (12, "задач"),
            (14, "задач"),
            (15, "задач"),
            (19, "задач"),
            (20, "задач"),
            (21, "задача"),
            (22, "задачи"),
            (25, "задач"),
            (101, "задача"),
            (111, "задач"),
            (112, "задач"),
            (122, "задачи"),
            (1001, "задача"),
        ],
    )
    def test_pluralize(self, client, db, user, auth_headers, n, expected):
        yesterday = date.today() - timedelta(days=1)
        db.add_all(
            DayTask(user_id=user.id, day=yesterday, title="late", priority="medium", status=0, order_index=i)
            for i in range(n)
        )
        db.commit()

        r = client.post("/notifications/overdue-reminder", headers=auth_headers)

        assert r.json()["count"] == n
        message = db.query(Notification.message).filter(Notification.created_by_user_id == user.id).scalar()
        adjective = "просроченная" if expected == "задача" else "просроченных"
        assert f" {n} {adjective} {expected}. " in message
