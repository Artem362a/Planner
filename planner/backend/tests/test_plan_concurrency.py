"""Parallel requests of one user must not duplicate day rows, settings, notes or check-ins."""
from concurrent.futures import ThreadPoolExecutor, wait
from contextlib import contextmanager
from datetime import date, datetime, time
from threading import Barrier, BrokenBarrierError
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from mcp.server.auth.provider import AccessToken
from sqlalchemy import event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.schema import CreateSchema, DropSchema

import mcp_server
from auth import create_access_token
from db import (
    Base, SCHEMAS, DayNote, DaySettings, DayTask, Goal, GoalCheckin, GoalStage, InboxTask, McpAllowlistEntry,
    Reminder, TaskCategory, User, UserSession, WeekTask, engine,
)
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


@pytest.fixture
def mcp_parallel(parallel, monkeypatch):
    _, sessions, user_id = parallel
    with sessions() as db:
        db.add(McpAllowlistEntry(user_id=user_id, enabled=True))
        db.commit()
    access = AccessToken(
        token="race", client_id="race", scopes=["tasks:create", "tasks:edit", "goals:edit"], subject=str(user_id),
    )
    monkeypatch.setattr(mcp_server, "get_access_token", lambda: access)
    monkeypatch.setattr(mcp_server, "SessionLocal", sessions)
    return parallel


def _run_together(sessions, *calls, written=None, statuses=None):
    """Hold each first insert until every request is about to insert.
    With a model in `written`, hold instead until every request has written such a row.

    Requests that take turns never meet here, so the wait for a partner ends early.
    """
    barrier = Barrier(len(calls))

    def rendezvous(session, *_):
        rows = [*session.new, *session.dirty, *session.deleted]
        if any(isinstance(row, written) for row in rows) if written else session.new:
            try:
                barrier.wait(timeout=1)
            except BrokenBarrierError:
                pass

    moment = "after_flush" if written else "before_flush"
    event.listen(sessions, moment, rendezvous)
    try:
        with ThreadPoolExecutor(max_workers=len(calls)) as pool:
            responses = [future.result() for future in [pool.submit(call) for call in calls]]
    finally:
        event.remove(sessions, moment, rendezvous)
    expected = statuses or [200] * len(calls)
    assert sorted(r.status_code for r in responses) == expected, [r.text for r in responses]


@contextmanager
def _just_before_lock(change):
    """Another request finishes its change while this one waits for the user's lock."""
    pending = [change]

    def run(conn, cursor, statement, *_):
        if "pg_advisory_xact_lock" in statement and pending:
            pending.pop()()

    event.listen(engine, "before_cursor_execute", run)
    try:
        yield
    finally:
        event.remove(engine, "before_cursor_execute", run)
    assert not pending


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


@pytest.mark.parametrize("fields, expected", [
    ({"repeat_days": [2]}, [date(2025, 6, 4)]),
    ({"status": 1}, []),
    (None, []),
], ids=["narrowed", "stopped", "deleted"])
def test_opening_the_week_uses_the_schedule_changed_meanwhile(parallel, fields, expected):
    client, sessions, user_id = parallel
    task_id = _add_week_task(sessions, user_id, end_date=date(2025, 7, 6), task_type="recurring", repeat_days=[0, 2])

    def change():
        with sessions() as db:
            row = db.get(WeekTask, task_id)
            if fields is None:
                db.delete(row)
            for name, value in (fields or {}).items():
                setattr(row, name, value)
            db.commit()

    with _just_before_lock(change):
        response = client.get("/week-tasks", params={"week_start": MONDAY.isoformat()})
    assert response.status_code == 200
    assert len(response.json()) == (0 if fields is None else 1)
    assert _days(sessions) == expected


def test_deleting_a_task_while_its_week_is_being_opened(parallel):
    client, sessions, user_id = parallel
    task_id = _add_week_task(sessions, user_id, end_date=date(2025, 7, 6), task_type="recurring", repeat_days=[0, 2])
    deletes = []

    with ThreadPoolExecutor(max_workers=1) as pool:
        def delete_first(session, *_):
            if session.new and not deletes:
                deletes.append(pool.submit(client.delete, f"/week-tasks/{task_id}"))
                # Удаление, которое ждёт своей очереди, за это время не закончится.
                wait(deletes, timeout=1)

        event.listen(sessions, "before_flush", delete_first)
        try:
            opened = client.get("/week-tasks", params={"week_start": MONDAY.isoformat()})
        finally:
            event.remove(sessions, "before_flush", delete_first)
    assert (opened.status_code, deletes[0].result().status_code) == (200, 200)
    assert _days(sessions) == []


@pytest.mark.parametrize("method, url, body", [
    ("PATCH", "/day/{day}/tasks/{id}", {"title": "renamed"}),
    ("PUT", "/day/{day}/tasks/{id}/volume", {"done": 3}),
    ("POST", "/day/{day}/reorder", {"ordered_ids": [1]}),
    ("DELETE", "/day/{day}/tasks/{id}", None),
    ("DELETE", "/day-tasks/{id}/dismiss", None),
    ("POST", "/day-tasks/{id}/reschedule", {"new_date": "2999-01-01"}),
    ("PUT", "/week-tasks/{week_id}/volume", {"day": MONDAY.isoformat(), "done": 3}),
    ("PUT", "/week-tasks/{week_id}/status", {"status": 1}),
    ("PUT", "/week-tasks/{week_id}/dates", {
        "from_start_date": "2025-06-02", "from_end_date": "2025-06-02",
        "start_date": "2025-06-03", "end_date": "2025-06-03",
    }),
], ids=["edit", "volume", "reorder", "delete", "dismiss", "reschedule", "week_volume", "week_status", "week_dates"])
def test_changing_a_task_removed_meanwhile_is_not_found(parallel, method, url, body):
    client, sessions, user_id = parallel
    week_id = _add_week_task(sessions, user_id, end_date=MONDAY, task_type="volume", volume_value=10)
    with sessions() as db:
        row = DayTask(user_id=user_id, day=MONDAY, title="t", source_week_task_id=week_id)
        db.add(row)
        db.commit()
        assert row.id == 1

    def remove():
        with sessions() as db:
            db.query(DayTask).delete()
            db.query(WeekTask).delete()
            db.commit()

    with _just_before_lock(remove):
        response = client.request(method, url.format(day=MONDAY, id=1, week_id=week_id), json=body)
    assert response.status_code == 404


def test_answering_a_reminder_of_a_task_removed_meanwhile_is_not_found(parallel):
    client, sessions, user_id = parallel
    with sessions() as db:
        task = DayTask(user_id=user_id, day=MONDAY, title="t")
        db.add(task)
        db.flush()
        reminder = Reminder(
            user_id=user_id, text="t", remind_at=datetime(2025, 6, 2, 9), sent=True,
            kind="task", source_task_id=task.id,
        )
        db.add(reminder)
        db.commit()
        reminder_id = reminder.id

    def remove():
        with sessions() as db:
            db.query(DayTask).delete()
            db.commit()

    with _just_before_lock(remove):
        response = client.post(f"/reminders/{reminder_id}/ack", json={"status": "done"})
    assert response.status_code == 404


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


def _plain_task(client, **fields):
    """Задача на понедельник и вторник: сдвиг на день освобождает понедельник."""
    response = client.post("/week-tasks", json={
        "name": "w", "start_date": "2025-06-02", "end_date": "2025-06-03", **fields,
    })
    assert response.status_code == 200
    return response.json()["id"]


def _shift(client, task_id):
    return client.put(f"/week-tasks/{task_id}/dates", json={
        "from_start_date": "2025-06-02", "from_end_date": "2025-06-03",
        "start_date": "2025-06-03", "end_date": "2025-06-04",
    })


def _tick(client, task_id):
    return client.put(f"/week-tasks/{task_id}/status", json={"status": 1})


SHIFTED = [date(2025, 6, 3), date(2025, 6, 4)]


@pytest.mark.parametrize("fields", [{}, {"task_type": "volume", "volume_value": 10}], ids=["normal", "volume"])
def test_two_moves_at_once(parallel, fields):
    client, sessions, _ = parallel
    task_id = _plain_task(client, **fields)
    volume = bool(fields)
    if volume:
        body = {"day": MONDAY.isoformat(), "done": 3}
        assert client.put(f"/week-tasks/{task_id}/volume", json=body).status_code == 200

    def move():
        return _shift(client, task_id)

    _run_together(sessions, move, move, written=DayTask, statuses=[200, 409])
    assert _days(sessions) == [MONDAY, *SHIFTED] if volume else SHIFTED


def test_two_moves_of_a_recurring_day_at_once(parallel):
    client, sessions, _ = parallel
    task_id = _plain_task(client, task_type="recurring", repeat_days=[0])

    def move(day):
        return client.put(f"/week-tasks/{task_id}/move-day", json={"from_day": "2025-06-02", "to_day": day})

    _run_together(
        sessions, lambda: move("2025-06-04"), lambda: move("2025-06-05"), written=DayTask, statuses=[200, 400],
    )
    assert len(_days(sessions)) == 1


def test_two_stretches_of_a_recurring_task_at_once(parallel):
    client, sessions, _ = parallel
    task_id = _plain_task(client, task_type="recurring", repeat_days=[0])

    def stretch():
        body = {"add": ["2025-06-03", "2025-06-04"], "remove": []}
        return client.put(f"/week-tasks/{task_id}/repeat-days", json=body)

    _run_together(sessions, stretch, stretch)
    assert _days(sessions) == [MONDAY, *SHIFTED]


@pytest.mark.parametrize("first", ["move", "tick"])
def test_a_move_and_a_tick_at_once(parallel, first):
    client, sessions, _ = parallel
    task_id = _plain_task(client)
    calls = {"move": lambda: _shift(client, task_id), "tick": lambda: _tick(client, task_id)}
    second = "tick" if first == "move" else "move"
    done = []
    with _just_before_lock(lambda: done.append(calls[first]())):
        response = calls[second]()
    assert done[0].status_code == 200
    # Галочка после переноса не возвращает прежние даты, выполненную уже не перенести.
    assert response.status_code == (200 if first == "move" else 400)
    with sessions() as db:
        row = db.query(WeekTask).one()
        dates = SHIFTED if first == "move" else [MONDAY, date(2025, 6, 3)]
        assert ([row.start_date, row.end_date], row.status) == (dates, 1)
        assert {status for (status,) in db.query(DayTask.status)} == {1}
    assert _days(sessions) == dates


def test_a_move_waits_for_a_volume_recorded_meanwhile(parallel):
    client, sessions, _ = parallel
    task_id = _plain_task(client, task_type="volume", volume_value=10)
    body = {"day": MONDAY.isoformat(), "done": 3}
    with _just_before_lock(lambda: client.put(f"/week-tasks/{task_id}/volume", json=body)):
        assert _shift(client, task_id).json()["volume_done"] == 3
    assert _days(sessions) == [MONDAY, *SHIFTED]


def test_opening_the_week_uses_the_day_moved_meanwhile(parallel):
    client, sessions, user_id = parallel
    task_id = _add_week_task(sessions, user_id, end_date=MONDAY, task_type="recurring", repeat_days=[0])
    body = {"from_day": "2025-06-02", "to_day": "2025-06-05"}
    with _just_before_lock(lambda: client.put(f"/week-tasks/{task_id}/move-day", json=body)):
        response = client.get("/week-tasks", params={"week_start": MONDAY.isoformat()})
    assert response.json()[0]["day_status"] == {"2025-06-05": 0}
    assert _days(sessions) == [date(2025, 6, 5)]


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


@pytest.mark.parametrize("tool, arguments, expected", [
    (mcp_server.edit_day_task, {"duration_min": 30}, ("new", 1, 30)),
    (mcp_server.complete_day_task, {"completed": False}, ("new", 0, 60)),
], ids=["edit", "complete"])
def test_mcp_day_task_edit_keeps_a_change_made_meanwhile(mcp_parallel, tool, arguments, expected):
    client, sessions, user_id = mcp_parallel
    with sessions() as db:
        db.add(DayTask(user_id=user_id, day=MONDAY, title="old", duration_min=60))
        db.commit()

    def change():
        body = {"title": "new", "status": 1, "duration_min": 60}
        assert client.patch(f"/day/{MONDAY}/tasks/1", json=body).status_code == 200

    with _just_before_lock(change):
        tool(day=MONDAY.isoformat(), task_id=1, **arguments)
    with sessions() as db:
        row = db.query(DayTask).one()
        assert (row.title, row.status, row.duration_min) == expected


def test_mcp_week_task_edit_keeps_a_change_made_meanwhile(mcp_parallel):
    client, sessions, user_id = mcp_parallel
    task_id = _add_week_task(sessions, user_id, end_date=MONDAY)
    with sessions() as db:
        db.add(DayTask(user_id=user_id, day=MONDAY, title="зарядка", source_week_task_id=task_id))
        db.commit()

    def rename():
        body = {"name": "бег", "start_date": MONDAY.isoformat(), "end_date": MONDAY.isoformat()}
        assert client.patch(f"/week-tasks/{task_id}", json=body).status_code == 200

    with _just_before_lock(rename):
        mcp_server.edit_week_task(task_id=task_id, important=True)
    with sessions() as db:
        assert (db.query(WeekTask.name).scalar(), db.query(DayTask.title).scalar()) == ("бег", "бег")


def test_mcp_reminder_of_a_new_task_counts_a_task_added_meanwhile(mcp_parallel):
    client, sessions, _ = mcp_parallel
    assert client.put(f"/day/{MONDAY}/settings", json={"start_time": "08:00"}).status_code == 200

    def add():
        response = client.post(f"/day/{MONDAY}/tasks", json={"title": "first", "duration_min": 60})
        assert response.status_code == 200

    with _just_before_lock(add):
        mcp_server.create_day_task(day=MONDAY.isoformat(), title="second", remind_lead_min=10)
    with sessions() as db:
        assert db.query(DayTask.remind_anchor_time).filter(DayTask.title == "second").scalar() == time(9)


def _add_goal_with_stages(sessions, user_id, *done):
    with sessions() as db:
        db.add(Goal(user_id=user_id, title="g", target_date=MONDAY, has_stages=True, stages=[
            GoalStage(title=f"stage {index}", done=value, order_index=index) for index, value in enumerate(done)
        ]))
        db.commit()


@pytest.mark.parametrize("method, url, body, expected", [
    ("PATCH", "/goals/1/stages/2", {"title": "stage 1", "done": True}, "done"),
    ("PATCH", "/goals/week-item/toggle", {
        "kind": "stage", "goal_id": 1, "stage_id": 2, "week_start": MONDAY.isoformat(),
    }, "done"),
    ("DELETE", "/goals/1/stages/2", None, "done"),
    ("POST", "/goals/1/stages", {"title": "one more"}, "active"),
], ids=["edit", "toggle", "delete", "create"])
def test_goal_status_follows_two_stage_changes_at_once(parallel, method, url, body, expected):
    client, sessions, user_id = parallel
    _add_goal_with_stages(sessions, user_id, False, *([False] if expected == "done" else []))
    _run_together(
        sessions,
        lambda: client.patch("/goals/1/stages/1", json={"title": "stage 0", "done": True}),
        lambda: client.request(method, url, json=body),
        written=GoalStage,
    )
    with sessions() as db:
        assert db.query(Goal.status).scalar() == expected


def test_mcp_stage_edit_wins_over_a_change_made_meanwhile(mcp_parallel):
    client, sessions, user_id = mcp_parallel
    _add_goal_with_stages(sessions, user_id, True)

    def reopen():
        response = client.patch("/goals/1/stages/1", json={"title": "stage 0", "done": False})
        assert response.status_code == 200

    with _just_before_lock(reopen):
        mcp_server.edit_goal_stage(goal_id=1, stage_id=1, done=True)
    with sessions() as db:
        assert (db.query(GoalStage.done).scalar(), db.query(Goal.status).scalar()) == (True, "done")


def test_deleting_a_category_while_its_week_task_is_being_saved(parallel):
    client, sessions, user_id = parallel
    task_id = _add_week_task(sessions, user_id, end_date=MONDAY, category="work")
    with sessions() as db:
        db.add_all([
            TaskCategory(user_id=user_id, key=key, title=key, color="#112233") for key in ("work", "other")
        ])
        db.add(DayTask(user_id=user_id, day=MONDAY, title="зарядка", category="work", source_week_task_id=task_id))
        db.commit()
        category_id = db.query(TaskCategory.id).filter(TaskCategory.key == "work").scalar()
    body = {"name": "бег", "start_date": MONDAY.isoformat(), "end_date": MONDAY.isoformat()}
    saves = []

    with ThreadPoolExecutor(max_workers=1) as pool:
        def save_between_updates(conn, cursor, statement, *_):
            if statement.startswith("UPDATE") and "day_tasks" in statement and not saves:
                saves.append(pool.submit(client.patch, f"/week-tasks/{task_id}", json=body))
                # Сохранение, которое ждёт своей очереди, за это время не закончится.
                wait(saves, timeout=1)

        event.listen(engine, "after_cursor_execute", save_between_updates)
        try:
            deleted = client.delete(f"/categories/{category_id}")
        finally:
            event.remove(engine, "after_cursor_execute", save_between_updates)
    assert (deleted.status_code, saves[0].result().status_code) == (200, 200)
    with sessions() as db:
        assert (db.query(WeekTask.name).scalar(), db.query(DayTask.title).scalar()) == ("бег", "бег")


def _add_inbox_item(client):
    response = client.post("/inbox", json={"title": "t"})
    assert response.status_code == 200
    return response.json()["id"]


@pytest.mark.parametrize("status, method, url, body, moment", [
    (1, "PATCH", "/week-tasks/{week_id}", {"status": 0}, "UPDATE inbox_tasks"),
    (0, "PATCH", "/week-tasks/{week_id}", {"end_date": "2025-06-15"}, "INSERT day_tasks"),
    (0, "PATCH", "/day/2025-06-08/tasks/7", {"title": "t", "status": 1}, "UPDATE day_tasks"),
    (0, "POST", "/day-tasks/1/reschedule", {"new_date": "2999-01-01"}, "INSERT day_tasks"),
    (0, "POST", "/inbox/{inbox_id}/assign-day", {"day": MONDAY.isoformat()}, "SELECT inbox_tasks"),
    (0, "POST", "/inbox/{inbox_id}/assign-week", {"week_start": MONDAY.isoformat()}, "SELECT inbox_tasks"),
], ids=["reopen", "extend", "complete_day", "reschedule", "assign_day", "assign_week"])
def test_deleting_an_inbox_item_while_its_plan_is_being_changed(parallel, status, method, url, body, moment):
    client, sessions, _ = parallel
    inbox_id = _add_inbox_item(client)
    assigned = client.post(f"/inbox/{inbox_id}/assign-week", json={"week_start": MONDAY.isoformat()}).json()
    week_body = {"name": "t", "start_date": MONDAY.isoformat(), "end_date": assigned["end_date"], "status": status}
    week_url = f"/week-tasks/{assigned['id']}"
    assert client.patch(week_url, json=week_body).status_code == 200
    if url.startswith("/week-tasks"):
        body = {**week_body, **body}
    verb, table = moment.split()
    pending, deletes = [f"/inbox/{inbox_id}"], []

    with ThreadPoolExecutor(max_workers=1) as pool:
        def delete_meanwhile(conn, cursor, statement, *_):
            if statement.startswith(verb) and table in statement and pending:
                deletes.append(pool.submit(client.delete, pending.pop()))
                # Удаление, которое ждёт своей очереди, за это время не закончится.
                wait(deletes, timeout=1)

        event.listen(engine, "after_cursor_execute", delete_meanwhile)
        try:
            changed = client.request(
                method, url.format(week_id=assigned["id"], inbox_id=inbox_id), json=body
            )
        finally:
            event.remove(engine, "after_cursor_execute", delete_meanwhile)
    assert (changed.status_code, deletes[0].result().status_code) == (200, 200)
    with sessions() as db:
        assert db.query(InboxTask).count() == 0
        assert db.query(DayTask).filter(DayTask.source_inbox_task_id.isnot(None)).count() == 0


@pytest.mark.parametrize("method, url, body", [
    ("DELETE", "/inbox/{id}", None),
    ("POST", "/inbox/{id}/assign-day", {"day": MONDAY.isoformat()}),
    ("POST", "/inbox/{id}/assign-week", {"week_start": MONDAY.isoformat()}),
], ids=["delete", "assign_day", "assign_week"])
def test_planning_an_inbox_item_removed_meanwhile_is_not_found(parallel, method, url, body):
    client, sessions, _ = parallel
    inbox_id = _add_inbox_item(client)

    def remove():
        with sessions() as db:
            db.query(InboxTask).delete()
            db.commit()

    with _just_before_lock(remove):
        response = client.request(method, url.format(id=inbox_id), json=body)
    assert response.status_code == 404
    assert _days(sessions) == []
