"""Parallel requests of one user must not duplicate day rows, settings, notes or check-ins."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from threading import Barrier, BrokenBarrierError
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.schema import CreateSchema, DropSchema

from auth import create_access_token
from db import Base, SCHEMAS, DayNote, DaySettings, DayTask, Goal, GoalCheckin, User, UserSession, WeekTask, engine
from dependencies import get_db
from main import app

MONDAY = date(2025, 6, 2)


@pytest.fixture
def parallel():
    # The ordinary test SAVEPOINT cannot be shared between concurrent requests.
    # Give this test its own schemas, so even committed fixtures are isolated.
    prefix = f"test_plan_{uuid4().hex}_"
    schemas = {name: prefix + name for name in SCHEMAS}
    test_engine = engine.execution_options(schema_translate_map=schemas)
    sessions = sessionmaker(bind=test_engine, autoflush=False)
    with engine.begin() as connection:
        for name in schemas.values():
            connection.execute(CreateSchema(name))
    try:
        Base.metadata.create_all(test_engine)
        with sessions() as db:
            user = User(email="race@test.com", username="race", password_hash="unused", email_verified=True)
            db.add(user)
            db.flush()
            token, jti = create_access_token({"sub": str(user.id)})
            db.add(UserSession(user_id=user.id, jti=jti))
            db.commit()
            user_id = user.id

        def get_test_db():
            with sessions() as db:
                yield db

        app.dependency_overrides[get_db] = get_test_db
        yield TestClient(app, headers={"Authorization": f"Bearer {token}"}), sessions, user_id
    finally:
        app.dependency_overrides.pop(get_db, None)
        with engine.begin() as connection:
            for name in schemas.values():
                connection.execute(DropSchema(name, cascade=True))


def _run_together(sessions, *calls):
    """Hold each first insert until every request is about to insert.

    Requests that take turns never meet here, so the wait for a partner ends early.
    """
    barrier = Barrier(len(calls))

    def rendezvous(session, *_):
        if session.new:
            try:
                barrier.wait(timeout=1)
            except BrokenBarrierError:
                pass

    event.listen(sessions, "before_flush", rendezvous)
    try:
        with ThreadPoolExecutor(max_workers=len(calls)) as pool:
            responses = [future.result() for future in [pool.submit(call) for call in calls]]
    finally:
        event.remove(sessions, "before_flush", rendezvous)
    assert [r.status_code for r in responses] == [200] * len(calls), [r.text for r in responses]


def _add_week_task(sessions, user_id, **kwargs):
    with sessions() as db:
        row = WeekTask(user_id=user_id, name="зарядка", start_date=MONDAY, subtasks=[], **kwargs)
        db.add(row)
        db.commit()
        return row.id


def _days(sessions):
    with sessions() as db:
        return sorted(day for (day,) in db.query(DayTask.day))


def test_two_tabs_opening_a_new_recurring_week(parallel):
    client, sessions, user_id = parallel
    _add_week_task(sessions, user_id, end_date=date(2025, 7, 6), task_type="recurring", repeat_days=[0, 2])

    def open_week():
        return client.get("/week-tasks", params={"week_start": MONDAY.isoformat()})

    _run_together(sessions, open_week, open_week)
    assert _days(sessions) == [MONDAY, date(2025, 6, 4)]


def test_week_status_races_opening_the_week(parallel):
    client, sessions, user_id = parallel
    task_id = _add_week_task(sessions, user_id, end_date=date(2025, 7, 6), task_type="recurring", repeat_days=[0, 2])
    _run_together(
        sessions,
        lambda: client.get("/week-tasks", params={"week_start": MONDAY.isoformat()}),
        lambda: client.put(
            f"/week-tasks/{task_id}/week-status", json={"week_start": MONDAY.isoformat(), "status": 1}
        ),
    )
    assert _days(sessions) == [MONDAY, date(2025, 6, 4)]


def test_two_volume_logs_on_a_day_without_an_instance(parallel):
    client, sessions, user_id = parallel
    task_id = _add_week_task(sessions, user_id, end_date=MONDAY, task_type="volume", volume_value=10, repeat_days=[])

    def log():
        return client.put(f"/week-tasks/{task_id}/volume", json={"day": MONDAY.isoformat(), "done": 3})

    _run_together(sessions, log, log)
    assert _days(sessions) == [MONDAY]


@pytest.mark.parametrize("other", ["note", "settings"])
def test_task_save_races_another_first_save_of_the_day(parallel, other):
    client, sessions, _ = parallel
    saves = {
        "note": lambda: client.put(f"/day-notes/{MONDAY}", json={"text": "note"}),
        "settings": lambda: client.put(f"/day/{MONDAY}/settings", json={"start_time": "08:00"}),
    }
    _run_together(sessions, saves[other], lambda: client.post(f"/day/{MONDAY}/tasks", json={"title": "task"}))
    with sessions() as db:
        assert db.query(DaySettings).count() == 1


def test_two_note_autosaves(parallel):
    client, sessions, _ = parallel
    _run_together(
        sessions,
        lambda: client.put(f"/day-notes/{MONDAY}", json={"text": "no"}),
        lambda: client.put(f"/day-notes/{MONDAY}", json={"text": "note"}),
    )
    with sessions() as db:
        assert db.query(DayNote).count() == 1
        assert db.query(DaySettings).count() == 1


@pytest.mark.parametrize("url, body", [
    ("/goals/week-item/toggle", {"kind": "goal", "week_start": MONDAY.isoformat()}),
    ("/goals/day-item/toggle", {"day": MONDAY.isoformat()}),
], ids=["week", "day"])
def test_two_toggles_of_a_recurring_goal(parallel, url, body):
    client, sessions, user_id = parallel
    with sessions() as db:
        goal = Goal(user_id=user_id, title="g", goal_type="recurring", repeat_unit="day", target_date=MONDAY)
        db.add(goal)
        db.commit()
        goal_id = goal.id

    def toggle():
        return client.patch(url, json={"goal_id": goal_id, **body})

    _run_together(sessions, toggle, toggle)
    with sessions() as db:
        assert [row.done for row in db.query(GoalCheckin)] == [False]
