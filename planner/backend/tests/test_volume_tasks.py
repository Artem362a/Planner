"""Объёмные недельные задачи: цель, единица и прогресс по дням."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta

import pytest

from db import DayTask, Reminder, WeekTask

MONDAY = date(2025, 6, 2)
WEDNESDAY = date(2025, 6, 4)


def _create(client, headers, **overrides):
    payload = {
        "name": "Прочитать книгу",
        "start_date": MONDAY.isoformat(),
        "end_date": WEDNESDAY.isoformat(),
        "task_type": "volume",
        "volume_value": 100,
        "volume_unit": "  стр.  ",
        "repeat_days": [],
        "subtasks": [],
    }
    payload.update(overrides)
    return client.post("/week-tasks", headers=headers, json=payload)


def _instances(db, user, week_id):
    return {
        t.day: t
        for t in db.query(DayTask).filter(DayTask.user_id == user.id, DayTask.source_week_task_id == week_id)
    }


def _log(client, headers, day, task_id, done):
    return client.put(f"/day/{day.isoformat()}/tasks/{task_id}/volume", headers=headers, json={"done": done})


def test_volume_task_keeps_unit_and_reports_zero_progress(client, auth_headers):
    created = _create(client, auth_headers)
    assert created.status_code == 200, created.text
    body = created.json()
    assert body["volume_value"] == 100
    assert body["volume_unit"] == "стр."
    assert body["volume_done"] == 0

    week = client.get("/week-tasks", headers=auth_headers, params={"week_start": MONDAY.isoformat()}).json()
    assert [(w["volume_unit"], w["volume_done"]) for w in week] == [("стр.", 0)]

    day = client.get(f"/day/{MONDAY.isoformat()}", headers=auth_headers).json()
    assert day[0]["volume"] == {
        "week_task_id": body["id"], "target": 100, "unit": "стр.", "done_total": 0, "done_today": 0,
        "period": "task",
    }


def test_logging_progress_is_absolute_per_day_and_summed_across_days(client, db, user, auth_headers):
    week_id = _create(client, auth_headers).json()["id"]
    monday = _instances(db, user, week_id)[MONDAY]

    first = _log(client, auth_headers, MONDAY, monday.id, 30)
    assert first.status_code == 200, first.text
    assert first.json()["volume"]["done_total"] == 30
    # Повторная отправка того же значения не удваивает прогресс.
    again = _log(client, auth_headers, MONDAY, monday.id, 30).json()
    assert again["volume"]["done_total"] == 30
    assert again["status"] == 0

    week = client.get("/week-tasks", headers=auth_headers, params={"week_start": MONDAY.isoformat()}).json()
    assert week[0]["volume_done"] == 30


def test_reaching_target_completes_the_week_task(client, db, user, auth_headers):
    week_id = _create(client, auth_headers).json()["id"]
    instances = _instances(db, user, week_id)
    assert len(instances) == 3

    _log(client, auth_headers, MONDAY, instances[MONDAY].id, 40)
    tuesday = date(2025, 6, 3)
    done = _log(client, auth_headers, tuesday, instances[tuesday].id, 60).json()
    assert done["status"] == 1
    assert done["volume"]["done_total"] == 100

    db.expire_all()
    assert db.get(WeekTask, week_id).status == 1
    remaining = _instances(db, user, week_id)
    assert remaining[MONDAY].status == 1
    # Будущий незакрытый экземпляр убирается, как у обычной задачи.
    assert WEDNESDAY not in remaining


def test_progress_survives_rescheduling(client, db, user, auth_headers):
    start = date.today() + timedelta(days=7 - date.today().weekday())  # следующий понедельник
    week_id = _create(
        client, auth_headers, start_date=start.isoformat(), end_date=(start + timedelta(days=2)).isoformat()
    ).json()["id"]
    first = _instances(db, user, week_id)[start]
    _log(client, auth_headers, start, first.id, 25)
    moved = client.post(
        f"/day-tasks/{first.id}/reschedule", headers=auth_headers,
        json={"new_date": (start + timedelta(days=5)).isoformat()},
    )
    assert moved.status_code == 200, moved.text
    week = client.get("/week-tasks", headers=auth_headers, params={"week_start": start.isoformat()}).json()
    assert week[0]["volume_done"] == 25


NEXT_MONDAY = date.today() + timedelta(days=7 - date.today().weekday())


def _carry_over(client, headers, task, target):
    assert target == task.day + timedelta(days=1)
    return client.post(f"/day/{task.day.isoformat()}/carry-over", headers=headers)


def _reschedule(client, headers, task, target):
    return client.post(
        f"/day-tasks/{task.id}/reschedule", headers=headers, json={"new_date": target.isoformat()}
    )


@pytest.mark.parametrize("move", [_carry_over, _reschedule])
@pytest.mark.parametrize("extra_days", [0, 1], ids=["target_free", "target_occupied"])
def test_moving_a_day_leaves_its_volume_there(client, db, user, auth_headers, move, extra_days):
    tuesday = NEXT_MONDAY + timedelta(days=1)
    week_id = _create(
        client, auth_headers, start_date=NEXT_MONDAY.isoformat(),
        end_date=(NEXT_MONDAY + timedelta(days=extra_days)).isoformat(),
    ).json()["id"]
    monday = _instances(db, user, week_id)[NEXT_MONDAY]
    _log(client, auth_headers, NEXT_MONDAY, monday.id, 20)
    client.patch(
        f"/day/{NEXT_MONDAY}/tasks/{monday.id}", headers=auth_headers,
        json={"title": monday.title, "start_time": "10:00", "remind_lead_min": 10},
    )
    assert db.query(Reminder).filter(Reminder.source_task_id == monday.id).count() == 1

    db.expire_all()
    assert move(client, auth_headers, monday, tuesday).status_code == 200

    db.expire_all()
    rows = _instances(db, user, week_id)
    source, target = rows[NEXT_MONDAY], rows[tuesday]
    # Исходный день хранит факт, но больше не считается незакрытым.
    assert (source.volume_done, source.status, source.dismissed) == (20, 0, True)
    assert db.query(Reminder).filter(Reminder.source_task_id == source.id).count() == 0
    assert (target.volume_done, target.status, target.dismissed) == (None, 0, False)
    assert client.post(f"/day/{NEXT_MONDAY}/carry-over", headers=auth_headers).json()["moved"] == 0

    volume = _log(client, auth_headers, tuesday, target.id, 15).json()["volume"]
    assert (volume["done_today"], volume["done_total"]) == (15, 35)


@pytest.mark.parametrize("move", [_carry_over, _reschedule])
def test_moving_a_day_does_not_shift_volume_to_the_next_week(client, db, user, auth_headers, move):
    sunday = NEXT_MONDAY + timedelta(days=6)
    week_id = _recurring(
        client, auth_headers, repeat_days=[], start_date=NEXT_MONDAY.isoformat(),
        end_date=(NEXT_MONDAY + timedelta(days=13)).isoformat(),
    ).json()["id"]
    task = _instances(db, user, week_id)[sunday]
    _log(client, auth_headers, sunday, task.id, 2)
    db.expire_all()
    assert move(client, auth_headers, task, sunday + timedelta(days=1)).status_code == 200
    assert _week(client, auth_headers, NEXT_MONDAY)[0]["volume_done"] == 2
    assert _week(client, auth_headers, NEXT_MONDAY + timedelta(days=7))[0]["volume_done"] == 0


def test_rescheduling_an_overdue_task_keeps_every_logged_day(client, db, user, auth_headers):
    today = date.today()
    days = [today - timedelta(days=n) for n in (4, 3, 2)]
    week_id = _create(
        client, auth_headers, start_date=days[0].isoformat(), end_date=days[2].isoformat()
    ).json()["id"]
    rows = _instances(db, user, week_id)
    _log(client, auth_headers, days[0], rows[days[0]].id, 20)
    _log(client, auth_headers, days[1], rows[days[1]].id, 5)
    db.expire_all()
    assert _reschedule(client, auth_headers, rows[days[0]], today + timedelta(days=1)).status_code == 200

    db.expire_all()
    volumes = {day: row.volume_done for day, row in _instances(db, user, week_id).items()}
    assert volumes == {days[0]: 20, days[1]: 5, today + timedelta(days=1): None}
    assert client.get("/day-tasks/overdue", headers=auth_headers).json() == []


def test_schedule_change_does_not_complete_a_moved_away_day(client, db, user, auth_headers):
    week_id = _create(
        client, auth_headers, start_date=NEXT_MONDAY.isoformat(),
        end_date=(NEXT_MONDAY + timedelta(days=1)).isoformat(),
    ).json()["id"]
    monday = _instances(db, user, week_id)[NEXT_MONDAY]
    _log(client, auth_headers, NEXT_MONDAY, monday.id, 20)
    db.expire_all()
    _reschedule(client, auth_headers, monday, NEXT_MONDAY + timedelta(days=1))
    client.patch(f"/week-tasks/{week_id}", headers=auth_headers, json={
        "name": "Прочитать книгу", "start_date": (NEXT_MONDAY + timedelta(days=1)).isoformat(),
        "end_date": (NEXT_MONDAY + timedelta(days=2)).isoformat(),
        "task_type": "volume", "volume_value": 100, "volume_unit": "стр.",
    })
    db.expire_all()
    kept = _instances(db, user, week_id)[NEXT_MONDAY]
    assert (kept.volume_done, kept.status, kept.dismissed) == (20, 0, True)


@pytest.mark.parametrize("before, after", [
    ({}, {"start_date": "2025-06-03"}),
    (
        {"task_type": "recurring", "repeat_days": [0, 2]},
        {"task_type": "recurring", "repeat_days": [2]},
    ),
], ids=["dates", "repeat_days"])
def test_schedule_change_keeps_logged_day(client, db, user, auth_headers, before, after):
    week_id = _create(client, auth_headers, **before).json()["id"]
    monday = _instances(db, user, week_id)[MONDAY]
    _log(client, auth_headers, MONDAY, monday.id, 40)
    db.add(Reminder(
        user_id=user.id, text="t", remind_at=datetime.now() + timedelta(days=1),
        kind="task", source_task_id=monday.id,
    ))
    db.commit()

    patched = client.patch(f"/week-tasks/{week_id}", headers=auth_headers, json={
        "name": "Прочитать книгу", "start_date": MONDAY.isoformat(), "end_date": WEDNESDAY.isoformat(),
        "task_type": "volume", "volume_value": 100, "volume_unit": "стр.", **after,
    })
    assert patched.status_code == 200, patched.text
    assert patched.json()["volume_done"] == 40
    assert patched.json()["status"] == 0

    db.expire_all()
    kept = _instances(db, user, week_id)[MONDAY]
    assert (kept.volume_done, kept.status) == (40, 1)
    assert db.query(Reminder).filter(Reminder.source_task_id == kept.id).count() == 0


def test_moving_onto_a_closed_logged_day_stays_pending(client, db, user, auth_headers):
    tuesday, wednesday = NEXT_MONDAY + timedelta(days=1), NEXT_MONDAY + timedelta(days=2)
    week_id = _create(
        client, auth_headers, start_date=tuesday.isoformat(), end_date=wednesday.isoformat()
    ).json()["id"]
    logged = _instances(db, user, week_id)[tuesday]
    _log(client, auth_headers, tuesday, logged.id, 40)
    client.patch(f"/week-tasks/{week_id}", headers=auth_headers, json={
        "name": "Прочитать книгу", "start_date": wednesday.isoformat(), "end_date": wednesday.isoformat(),
        "task_type": "volume", "volume_value": 100, "volume_unit": "стр.",
    })
    db.expire_all()
    assert logged.status == 1

    moved = _reschedule(client, auth_headers, _instances(db, user, week_id)[wednesday], tuesday).json()
    assert (moved["id"] != logged.id, moved["status"]) == (True, 0)
    db.expire_all()
    assert (logged.volume_done, logged.status) == (40, 1)
    volume = _log(client, auth_headers, tuesday, moved["id"], 10).json()["volume"]
    assert volume["done_total"] == 50


def test_schedule_change_removes_days_without_progress(client, db, user, auth_headers):
    week_id = _create(client, auth_headers).json()["id"]
    monday = _instances(db, user, week_id)[MONDAY]
    _log(client, auth_headers, MONDAY, monday.id, 40)
    client.patch(f"/week-tasks/{week_id}", headers=auth_headers, json={
        "name": "Прочитать книгу", "start_date": MONDAY.isoformat(), "end_date": "2025-06-03",
        "task_type": "volume", "volume_value": 100, "volume_unit": "стр.",
    })
    assert sorted(_instances(db, user, week_id)) == [MONDAY, date(2025, 6, 3)]


def test_progress_only_for_volume_tasks(client, db, user, auth_headers):
    week_id = _create(client, auth_headers, task_type="normal", volume_unit="км").json()["id"]
    row = db.get(WeekTask, week_id)
    assert row.volume_value is None and row.volume_unit is None

    monday = _instances(db, user, week_id)[MONDAY]
    rejected = _log(client, auth_headers, MONDAY, monday.id, 5)
    assert rejected.status_code == 400

    day = client.get(f"/day/{MONDAY.isoformat()}", headers=auth_headers).json()
    assert day[0]["volume"] is None


def test_volume_target_is_validated(client, auth_headers):
    assert _create(client, auth_headers, volume_value=0).status_code == 422
    assert _create(client, auth_headers, volume_unit="x" * 25).status_code == 422


def test_cannot_log_progress_for_someone_elses_task(client, db, user, auth_headers, other_auth_headers):
    week_id = _create(client, auth_headers).json()["id"]
    monday = _instances(db, user, week_id)[MONDAY]
    assert _log(client, other_auth_headers, MONDAY, monday.id, 10).status_code == 404
    assert _log(client, auth_headers, MONDAY, monday.id, -1).status_code == 422


def test_volume_task_drops_subtasks(client, auth_headers):
    body = _create(client, auth_headers, subtasks=[{"title": "глава 1", "done": False}]).json()
    assert body["subtasks"] == []


CHECKLIST = [{"id": 1, "title": "глава 1", "done": False}, {"id": 2, "title": "глава 2", "done": False}]


def _patch_volume(client, headers, week_id, **overrides):
    r = client.patch(f"/week-tasks/{week_id}", headers=headers, json={
        "name": "Прочитать книгу", "start_date": MONDAY.isoformat(), "end_date": WEDNESDAY.isoformat(),
        "task_type": "volume", "volume_value": 100, **overrides,
    })
    assert r.status_code == 200, r.text


def test_converting_to_volume_clears_subtasks_of_open_days(client, db, user, auth_headers):
    week_id = _create(client, auth_headers, task_type="normal", subtasks=CHECKLIST).json()["id"]
    monday = _instances(db, user, week_id)[MONDAY]
    monday.status = 1
    db.commit()

    _patch_volume(client, auth_headers, week_id)
    db.expire_all()
    subtasks = {day: t.subtasks for day, t in _instances(db, user, week_id).items()}
    # A completed day is history and keeps its checklist.
    assert subtasks == {MONDAY: CHECKLIST, date(2025, 6, 3): [], WEDNESDAY: []}


def test_volume_update_does_not_copy_subtasks_to_days(client, db, user, auth_headers):
    week_id = _create(client, auth_headers).json()["id"]
    _patch_volume(client, auth_headers, week_id, subtasks=CHECKLIST)
    db.expire_all()
    assert all(t.subtasks == [] for t in _instances(db, user, week_id).values())


def test_day_checklist_does_not_close_a_volume_task(client, db, user, auth_headers):
    week_id = _create(client, auth_headers).json()["id"]
    monday = _instances(db, user, week_id)[MONDAY]
    ticked = [{**s, "done": True} for s in CHECKLIST]
    r = client.patch(
        f"/day/{MONDAY}/tasks/{monday.id}", headers=auth_headers, json={"title": "t", "subtasks": ticked}
    )
    assert (r.json()["status"], r.json()["subtasks"]) == (0, ticked)
    db.expire_all()
    week_row = db.get(WeekTask, week_id)
    assert (week_row.status, week_row.subtasks) == (0, [])


def _recurring(client, headers, **overrides):
    payload = {
        "name": "Утренняя прогулка", "task_type": "recurring", "repeat_days": [0, 2, 4],
        "start_date": MONDAY.isoformat(), "end_date": (MONDAY + timedelta(days=13)).isoformat(),
        "volume_value": 5, "volume_unit": "раз",
    }
    payload.update(overrides)
    return _create(client, headers, **payload)


def _week(client, headers, start):
    return client.get("/week-tasks", headers=headers, params={"week_start": start.isoformat()}).json()


def test_recurring_volume_counts_per_week_and_closes_the_week(client, db, user, auth_headers):
    week_id = _recurring(client, auth_headers).json()["id"]
    first_week = _week(client, auth_headers, MONDAY)  # создаёт дни повтора этой недели
    assert first_week[0]["volume_value"] == 5 and first_week[0]["volume_done"] == 0

    friday = MONDAY + timedelta(days=4)
    days = {d: t for d, t in _instances(db, user, week_id).items() if d <= friday}
    assert sorted(days) == [MONDAY, WEDNESDAY, friday]

    monday_out = _log(client, auth_headers, MONDAY, days[MONDAY].id, 2).json()
    assert monday_out["volume"]["period"] == "week"
    assert monday_out["volume"]["done_total"] == 2
    assert monday_out["status"] == 0

    done = _log(client, auth_headers, WEDNESDAY, days[WEDNESDAY].id, 3).json()
    assert done["volume"]["done_total"] == 5

    db.expire_all()
    statuses = {t.day: t.status for t in _instances(db, user, week_id).values() if t.day <= friday}
    # Цель недели набрана — закрыты все дни повтора этой недели, сама задача живёт дальше.
    assert statuses == {MONDAY: 1, WEDNESDAY: 1, friday: 1}
    assert db.get(WeekTask, week_id).status == 0

    week = _week(client, auth_headers, MONDAY)[0]
    assert week["volume_done"] == 5
    assert week["day_volume"] == {MONDAY.isoformat(): 2, WEDNESDAY.isoformat(): 3}

    # Следующая неделя — счётчик с нуля.
    next_monday = MONDAY + timedelta(days=7)
    next_week = _week(client, auth_headers, next_monday)[0]
    assert next_week["volume_done"] == 0 and next_week["day_volume"] == {}
    next_day = _instances(db, user, week_id)[next_monday]
    assert _log(client, auth_headers, next_monday, next_day.id, 1).json()["volume"]["done_total"] == 1


def test_recurring_without_volume_stays_plain(client, db, user, auth_headers):
    week_id = _recurring(client, auth_headers, volume_value=None).json()["id"]
    row = db.get(WeekTask, week_id)
    assert row.volume_value is None and row.volume_unit is None
    _week(client, auth_headers, MONDAY)
    monday = _instances(db, user, week_id)[MONDAY]
    assert _log(client, auth_headers, MONDAY, monday.id, 1).status_code == 400


def test_logging_volume_from_the_week_plan(client, db, user, auth_headers):
    week_id = _create(client, auth_headers).json()["id"]
    tuesday = date(2025, 6, 3)
    # Экземпляр вторника убрали из плана дня — отметка из недели создаст его заново.
    db.query(DayTask).filter(DayTask.source_week_task_id == week_id, DayTask.day == tuesday).delete()
    db.commit()

    r = client.put(f"/week-tasks/{week_id}/volume", headers=auth_headers, json={"day": tuesday.isoformat(), "done": 30})
    assert r.status_code == 200, r.text
    assert r.json()["volume_done"] == 30
    assert r.json()["day_volume"] == {tuesday.isoformat(): 30}
    assert _instances(db, user, week_id)[tuesday].volume_done == 30

    outside = client.put(f"/week-tasks/{week_id}/volume", headers=auth_headers, json={"day": "2025-06-08", "done": 1})
    assert outside.status_code == 400

    done = client.put(f"/week-tasks/{week_id}/volume", headers=auth_headers, json={"day": MONDAY.isoformat(), "done": 70}).json()
    assert done["volume_done"] == 100 and done["status"] == 1


def _log_monday(client, headers, week_id, done):
    r = client.put(
        f"/week-tasks/{week_id}/volume", headers=headers, json={"day": MONDAY.isoformat(), "done": done}
    )
    assert r.status_code == 200, r.text
    return r.json()


@pytest.mark.parametrize("overrides", [{}, {"task_type": "recurring"}], ids=["period", "weekly"])
def test_correcting_a_mistyped_volume_reopens_the_task(client, db, user, auth_headers, overrides):
    week_id = _create(client, auth_headers, **overrides).json()["id"]
    _log_monday(client, auth_headers, week_id, 100)
    assert {t.status for t in _instances(db, user, week_id).values()} == {1}

    body = _log_monday(client, auth_headers, week_id, 10)
    assert (body["volume_done"], body["status"]) == (10, 0)
    db.expire_all()
    days = {day: t.status for day, t in _instances(db, user, week_id).items()}
    assert days == {MONDAY: 0, date(2025, 6, 3): 0, WEDNESDAY: 0}


def test_correction_above_the_target_keeps_the_task_done(client, db, user, auth_headers):
    week_id = _create(client, auth_headers, volume_value=50).json()["id"]
    _log_monday(client, auth_headers, week_id, 100)
    assert _log_monday(client, auth_headers, week_id, 60)["status"] == 1


def test_correction_below_the_target_keeps_a_manual_completion(client, db, user, auth_headers):
    week_id = _create(client, auth_headers).json()["id"]
    _log_monday(client, auth_headers, week_id, 40)
    monday = _instances(db, user, week_id)[MONDAY]
    client.patch(
        f"/day/{MONDAY}/tasks/{monday.id}", headers=auth_headers, json={"title": "t", "status": 1}
    )
    assert _log_monday(client, auth_headers, week_id, 30)["status"] == 1


def test_week_volume_rejects_non_repeat_day_and_foreign_task(client, db, user, auth_headers, other_auth_headers):
    week_id = _recurring(client, auth_headers).json()["id"]
    tuesday = date(2025, 6, 3)
    assert client.put(f"/week-tasks/{week_id}/volume", headers=auth_headers, json={"day": tuesday.isoformat(), "done": 1}).status_code == 400
    assert client.put(f"/week-tasks/{week_id}/volume", headers=other_auth_headers, json={"day": MONDAY.isoformat(), "done": 1}).status_code == 404
    ok = client.put(f"/week-tasks/{week_id}/volume", headers=auth_headers, json={"day": MONDAY.isoformat(), "done": 2}).json()
    assert ok["volume_done"] == 2


def test_logging_volume_keeps_a_snoozed_reminder(client, db, user, auth_headers):
    tomorrow = date.today() + timedelta(days=1)
    created = _create(client, auth_headers, start_date=tomorrow.isoformat(), end_date=tomorrow.isoformat()).json()
    task = db.query(DayTask).filter(DayTask.source_week_task_id == created["id"]).one()
    task.start_time, task.remind_lead_min = time(10, 0), 10
    snoozed_to = datetime.combine(tomorrow, time(10, 5))
    db.add(Reminder(user_id=user.id, text="x", kind="task", source_task_id=task.id, remind_at=snoozed_to))
    db.commit()

    for url, body in (
        (f"/day/{tomorrow}/tasks/{task.id}/volume", {"done": 5}),
        (f"/week-tasks/{created['id']}/volume", {"day": tomorrow.isoformat(), "done": 7}),
    ):
        assert client.put(url, headers=auth_headers, json=body).status_code == 200
        db.expire_all()
        assert db.query(Reminder).filter(Reminder.source_task_id == task.id).one().remind_at == snoozed_to


def test_reopening_the_week_restores_one_reminder(client, db, user, auth_headers):
    tomorrow = date.today() + timedelta(days=1)
    created = _create(
        client, auth_headers, task_type="recurring", volume_value=10,
        start_date=tomorrow.isoformat(), end_date=tomorrow.isoformat(),
    ).json()
    task = db.query(DayTask).filter(DayTask.source_week_task_id == created["id"]).one()
    task.start_time, task.remind_lead_min = time(10, 0), 10
    db.commit()

    for done, reminders in ((10, 0), (4, 1)):
        r = client.put(
            f"/day/{tomorrow}/tasks/{task.id}/volume", headers=auth_headers, json={"done": done}
        )
        assert r.status_code == 200
        assert db.query(Reminder).filter(Reminder.source_task_id == task.id).count() == reminders
