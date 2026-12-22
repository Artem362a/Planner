"""Hot reads must not run extra queries for every row they return."""
from contextlib import contextmanager
from datetime import date, timedelta

import pytest
from sqlalchemy import event

from db import DayTask, Goal, GoalStage, Notification, NotificationRecipient, WeekTask, engine

TODAY = date.today()
MONDAY = TODAY - timedelta(days=TODAY.weekday())


@contextmanager
def _counted_selects():
    seen = []

    def record(conn, cursor, statement, *_):
        if statement.lstrip().upper().startswith("SELECT"):
            seen.append(statement)

    event.listen(engine, "before_cursor_execute", record)
    try:
        yield seen
    finally:
        event.remove(engine, "before_cursor_execute", record)


def _recurring_task(db, user_id, i):
    db.add(WeekTask(user_id=user_id, name=f"w{i}", start_date=MONDAY, end_date=MONDAY + timedelta(days=6),
                    task_type="recurring", repeat_days=[], order_index=i))


def _overdue_task(db, user_id, i):
    day = TODAY - timedelta(days=i + 1)
    week_task = WeekTask(user_id=user_id, name="w", start_date=day, end_date=day, order_index=i)
    db.add(week_task)
    db.flush()
    db.add(DayTask(user_id=user_id, day=day, title="t", source_week_task_id=week_task.id))


def _volume_task(db, user_id, i):
    recurring = i % 2 == 0
    week_task = WeekTask(user_id=user_id, name=f"v{i}", start_date=TODAY, end_date=TODAY, order_index=i,
                         task_type="recurring" if recurring else "volume", volume_value=10)
    db.add(week_task)
    db.flush()
    db.add(DayTask(user_id=user_id, day=TODAY, title=f"v{i}", order_index=i, volume_done=i,
                   source_week_task_id=week_task.id))


def _goal(db, user_id, i):
    db.add(Goal(user_id=user_id, title=f"g{i}", target_date=TODAY, order_index=i, has_stages=True,
                stages=[GoalStage(title="s", planned_date=TODAY)]))


def _notification(db, user_id, i):
    db.add(NotificationRecipient(user_id=user_id, notification=Notification(
        title=f"n{i}", message="m", created_by_user_id=user_id)))


@pytest.mark.parametrize("url, add_row", [
    (f"/week-tasks?week_start={MONDAY}", _recurring_task),
    ("/day-tasks/overdue", _overdue_task),
    (f"/day/{TODAY}", _volume_task),
    ("/goals", _goal),
    (f"/goals/day/{TODAY}", _goal),
    (f"/goals/week?week_start={MONDAY}", _goal),
    (f"/goals/week-grid?week_start={MONDAY}", _goal),
    ("/notifications", _notification),
])
def test_query_count_does_not_depend_on_rows(client, db, user, auth_headers, url, add_row):
    counts = []
    for rows in (range(2), range(2, 12)):
        for i in rows:
            add_row(db, user.id, i)
        db.commit()
        # Первое открытие недели создаёт дни повторяющихся задач.
        client.get(url, headers=auth_headers)
        with _counted_selects() as selects:
            response = client.get(url, headers=auth_headers)
        assert response.status_code == 200
        assert len(response.json()) == rows.stop
        counts.append(len(selects))
    assert counts[0] == counts[1]
