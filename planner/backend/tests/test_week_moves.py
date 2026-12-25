"""Перетаскивание в плане недели: ничего из настроенного и записанного не теряется."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta

import pytest

from db import DayTask, InboxTask, Reminder, WeekTask

TODAY = date.today()
# Будущая неделя: напоминания живут только впереди.
MONDAY = TODAY + timedelta(days=14 - TODAY.weekday())


def _day(offset):
    return MONDAY + timedelta(days=offset)


def _iso(offset):
    return _day(offset).isoformat()


def _create(client, headers, start=0, end=2, **overrides):
    r = client.post("/week-tasks", headers=headers, json={
        "name": "w", "start_date": _iso(start), "end_date": _iso(end), **overrides,
    })
    assert r.status_code == 200, r.text
    return r.json()["id"]


VOLUME = {"task_type": "volume", "volume_value": 100, "volume_unit": "стр."}
RECURRING = {"task_type": "recurring", "repeat_days": [0, 2, 4]}


def _move(client, headers, week_id, old, new, status=200, **extra):
    r = client.put(f"/week-tasks/{week_id}/dates", headers=headers, json={
        "from_start_date": _iso(old[0]), "from_end_date": _iso(old[1]),
        "start_date": _iso(new[0]), "end_date": _iso(new[1]), **extra,
    })
    assert r.status_code == status, r.text
    return r.json()


def _move_day(client, headers, week_id, from_offset, to_offset, status=200):
    r = client.put(f"/week-tasks/{week_id}/move-day", headers=headers, json={
        "from_day": _iso(from_offset), "to_day": _iso(to_offset),
    })
    assert r.status_code == status, r.text
    return r.json()


def _log(client, headers, week_id, offset, done):
    r = client.put(
        f"/week-tasks/{week_id}/volume", headers=headers, json={"day": _iso(offset), "done": done}
    )
    assert r.status_code == 200, r.text


def _rows(db, week_id):
    db.expire_all()
    return (
        db.query(DayTask)
        .filter(DayTask.source_week_task_id == week_id)
        .order_by(DayTask.day, DayTask.status.desc(), DayTask.id)
        .all()
    )


def _row(db, week_id, offset):
    (row,) = [row for row in _rows(db, week_id) if row.day == _day(offset)]
    return row


def _statuses(db, week_id):
    return [((row.day - MONDAY).days, row.status) for row in _rows(db, week_id)]


def _set(db, row, **fields):
    for name, value in fields.items():
        setattr(row, name, value)
    db.commit()


FIELDS = (
    "title", "category", "priority", "start_time", "start_day_offset", "duration_min", "subtasks",
    "remind_lead_min", "remind_anchor_time", "remind_anchor_day_offset", "status", "dismissed",
    "volume_done", "source_inbox_task_id",
)


def _state(db, week_id):
    """Всё, что видит пользователь; id и место в дне после переноса могут смениться."""
    task = db.get(WeekTask, week_id)
    rows = [((row.day - MONDAY).days, *(getattr(row, f) for f in FIELDS)) for row in _rows(db, week_id)]
    reminders = sorted(
        r.remind_at for r in db.query(Reminder).join(DayTask, Reminder.source_task_id == DayTask.id)
        .filter(DayTask.source_week_task_id == week_id)
    )
    return (task.start_date, task.end_date, task.status, task.repeat_days), rows, reminders


def _reminder(db, row):
    return db.query(Reminder).filter(Reminder.source_task_id == row.id).one_or_none()


class TestShift:
    def test_keeps_the_same_rows_with_their_settings(self, client, db, auth_headers):
        subtasks = [{"id": 1, "title": "s", "done": True}, {"id": 2, "title": "s2", "done": False}]
        week_id = _create(client, auth_headers, subtasks=subtasks)
        before = _rows(db, week_id)
        ids = [row.id for row in before]
        r = client.patch(f"/day/{_day(1)}/tasks/{ids[1]}", headers=auth_headers, json={
            "title": "свой", "start_time": "01:30", "start_day_offset": 1, "duration_min": 45,
            "priority": "high", "remind_lead_min": 10, "subtasks": subtasks,
        })
        assert r.status_code == 200, r.text
        out = _move(client, auth_headers, week_id, (0, 2), (5, 7))
        assert (out["start_date"], out["end_date"]) == (_iso(5), _iso(7))

        rows = _rows(db, week_id)
        assert [(row.id, row.day) for row in rows] == list(zip(ids, map(_day, (5, 6, 7))))
        moved = rows[1]
        assert (moved.title, moved.start_time, moved.start_day_offset, moved.duration_min, moved.priority) == (
            "свой", time(1, 30), 1, 45, "high"
        )
        assert moved.subtasks == subtasks
        assert _reminder(db, moved).remind_at == datetime.combine(_day(7), time(1, 20))

    @pytest.mark.parametrize("delta", [1, -1, 3, 7, -7])
    def test_there_and_back(self, client, db, auth_headers, delta):
        week_id = _create(client, auth_headers, 0, 4)
        for hour, row in enumerate(_rows(db, week_id), 10):
            _set(db, row, start_time=time(hour), duration_min=hour, title=f"t{hour}", remind_lead_min=5)
            db.add(Reminder(
                user_id=row.user_id, text="t", kind="task", source_task_id=row.id,
                remind_at=datetime.combine(row.day, time(hour)) - timedelta(minutes=5),
            ))
        db.commit()
        before, ids = _state(db, week_id), [row.id for row in _rows(db, week_id)]
        _move(client, auth_headers, week_id, (0, 4), (delta, 4 + delta))
        assert [row.id for row in _rows(db, week_id)] == ids
        assert _state(db, week_id) != before
        _move(client, auth_headers, week_id, (delta, 4 + delta), (0, 4))
        assert [row.id for row in _rows(db, week_id)] == ids
        assert _state(db, week_id) == before

    @pytest.mark.parametrize("delta", [1, -1, 2, 7, -7])
    @pytest.mark.parametrize("logged", [[0], [1], [2], [0, 1], [1, 2], [0, 1, 2]])
    def test_there_and_back_with_recorded_volume(self, client, db, auth_headers, delta, logged):
        week_id = _create(client, auth_headers, **VOLUME)
        for hour, row in enumerate(_rows(db, week_id), 10):
            _set(db, row, start_time=time(hour), title=f"t{hour}", remind_lead_min=5)
        for offset in logged:
            _log(client, auth_headers, week_id, offset, 10 + offset)
        before = _state(db, week_id)
        out = _move(client, auth_headers, week_id, (0, 2), (delta, 2 + delta))
        assert out["volume_done"] == sum(10 + offset for offset in logged)
        rows = _rows(db, week_id)
        # Объём остался на своих датах, а в новых датах стоит весь план без пропусков.
        assert {(r.day - MONDAY).days: r.volume_done for r in rows if r.volume_done} == {
            offset: 10 + offset for offset in logged
        }
        open_rows = [r for r in rows if r.status == 0]
        assert [(r.day - MONDAY).days for r in open_rows] == [delta, 1 + delta, 2 + delta]
        assert [r.title for r in open_rows] == ["t10", "t11", "t12"]
        assert [r.start_time.hour for r in open_rows] == [10, 11, 12]
        _move(client, auth_headers, week_id, (delta, 2 + delta), (0, 2))
        after = _state(db, week_id)
        assert after[:2] == before[:2]
        # Напоминания появились у всех дней: в начале их не было лишь потому, что не звали.
        assert len(after[2]) == 3

    @pytest.mark.parametrize("delta", [1, -1, 7, -7])
    @pytest.mark.parametrize("task_type", [{}, VOLUME], ids=["normal", "volume"])
    def test_there_and_back_with_a_closed_day(self, client, db, auth_headers, delta, task_type):
        week_id = _create(client, auth_headers, 0, 4, **task_type)
        for row in _rows(db, week_id)[:2]:
            _set(db, row, status=1)
        before = _state(db, week_id)
        closed = [row.id for row in _rows(db, week_id)[:2]]
        _move(client, auth_headers, week_id, (0, 4), (delta, 4 + delta))
        done = [row for row in _rows(db, week_id) if row.status == 1]
        assert [(row.id, row.day) for row in done] == list(zip(closed, (_day(0), _day(1))))
        _move(client, auth_headers, week_id, (delta, 4 + delta), (0, 4))
        assert _state(db, week_id) == before

    def test_closed_days_with_volume_stay_closed_after_a_one_day_shift_back(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, 0, 3, **VOLUME)
        for offset in (0, 1):
            _log(client, auth_headers, week_id, offset, 5)
            _set(db, _row(db, week_id, offset), status=1)
        before = _state(db, week_id)
        _move(client, auth_headers, week_id, (0, 3), (1, 4))
        assert _statuses(db, week_id) == [(0, 1), (1, 1), (2, 0), (3, 0), (4, 0)]
        _move(client, auth_headers, week_id, (1, 4), (0, 3))
        assert _state(db, week_id) == before

    def test_differing_row_stands_beside_a_closed_day(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, 1, 3)
        _set(db, _row(db, week_id, 1), status=1)
        own = _row(db, week_id, 2)
        _set(db, own, start_time=time(15), duration_min=30)
        own_id = own.id
        _move(client, auth_headers, week_id, (1, 3), (0, 2))
        assert _statuses(db, week_id) == [(0, 0), (1, 1), (1, 0), (2, 0)]
        assert (_rows(db, week_id)[2].id, _rows(db, week_id)[2].start_time) == (own_id, time(15))

    def test_task_is_never_left_without_an_open_day(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, 0, 1)
        _set(db, _row(db, week_id, 0), status=1)
        _move(client, auth_headers, week_id, (0, 1), (1, 1))
        _move(client, auth_headers, week_id, (1, 1), (0, 0))
        assert _statuses(db, week_id) == [(0, 1), (0, 0)]

    def test_copy_of_a_closed_day_has_the_current_shared_subtasks(self, client, db, auth_headers):
        old = [{"id": 1, "title": "s", "done": False}]
        week_id = _create(client, auth_headers, subtasks=old)
        _set(db, _row(db, week_id, 0), status=1)
        ticked = [{"id": 1, "title": "s", "done": True}]
        _set(db, db.get(WeekTask, week_id), subtasks=ticked)
        _move(client, auth_headers, week_id, (0, 2), (7, 9))
        assert _row(db, week_id, 7).subtasks == ticked
        assert _row(db, week_id, 0).subtasks == old

    def test_days_moved_elsewhere_or_deleted(self, client, db, auth_headers):
        week_id = _create(client, auth_headers)
        monday = _row(db, week_id, 0)
        r = client.post(
            f"/day-tasks/{monday.id}/reschedule", headers=auth_headers, json={"new_date": _iso(4)}
        )
        assert r.status_code == 200
        assert client.delete(
            f"/day/{_day(1)}/tasks/{_row(db, week_id, 1).id}", headers=auth_headers
        ).status_code == 200
        ids = [row.id for row in _rows(db, week_id)]
        _move(client, auth_headers, week_id, (0, 2), (7, 9))
        assert [(row.id, row.day) for row in _rows(db, week_id)] == list(zip(ids, (_day(9), _day(11))))
        _move(client, auth_headers, week_id, (7, 9), (0, 2))
        assert _statuses(db, week_id) == [(2, 0), (4, 0)]

    def test_volume_day_whose_plan_was_moved_away_is_not_planned_again(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, **VOLUME)
        _log(client, auth_headers, week_id, 0, 10)
        client.post(
            f"/day-tasks/{_row(db, week_id, 0).id}/reschedule", headers=auth_headers,
            json={"new_date": _iso(4)},
        )
        before = _state(db, week_id)
        _move(client, auth_headers, week_id, (0, 2), (7, 9))
        assert _statuses(db, week_id) == [(0, 0), (8, 0), (9, 0), (11, 0)]
        assert _row(db, week_id, 0).dismissed
        _move(client, auth_headers, week_id, (7, 9), (0, 2))
        assert _state(db, week_id) == before

    @pytest.mark.parametrize("delta", [1, -1, 7])
    def test_volume_next_to_a_deleted_day(self, client, db, auth_headers, delta):
        week_id = _create(client, auth_headers, **VOLUME)
        _log(client, auth_headers, week_id, 1, 10)
        db.delete(_row(db, week_id, 2))
        db.commit()
        before = _state(db, week_id)
        _move(client, auth_headers, week_id, (0, 2), (delta, 2 + delta))
        shown = [r for r in _rows(db, week_id) if r.status == 0 and not r.dismissed]
        assert [r.day for r in shown] == [_day(delta), _day(1 + delta)]
        _move(client, auth_headers, week_id, (delta, 2 + delta), (0, 2))
        assert _state(db, week_id) == before

    def test_volume_on_a_day_moved_outside_the_schedule(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, **VOLUME)
        moved = client.post(
            f"/day-tasks/{_row(db, week_id, 0).id}/reschedule", headers=auth_headers,
            json={"new_date": _iso(4)},
        ).json()
        assert client.put(
            f"/day/{_day(4)}/tasks/{moved['id']}/volume", headers=auth_headers, json={"done": 5}
        ).status_code == 200
        before = _state(db, week_id)
        _move(client, auth_headers, week_id, (0, 2), (7, 9))
        assert _statuses(db, week_id) == [(4, 1), (8, 0), (9, 0), (11, 0)]
        _move(client, auth_headers, week_id, (7, 9), (0, 2))
        assert _state(db, week_id) == before

    def test_ignored_overdue_task_is_planned_again(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, -21, -20, **VOLUME)
        _log(client, auth_headers, week_id, -21, 10)
        r = client.delete(f"/day-tasks/{_row(db, week_id, -21).id}/dismiss", headers=auth_headers)
        assert r.status_code == 200
        _move(client, auth_headers, week_id, (-21, -20), (0, 1))
        rows = [r for r in _rows(db, week_id) if not r.dismissed]
        assert [(r.day, r.status, r.volume_done) for r in rows] == [(_day(0), 0, None), (_day(1), 0, None)]
        assert client.get("/day-tasks/overdue", headers=auth_headers).json() == []

    def test_ticking_and_unticking_after_a_move_leaves_the_old_volume_day_closed(self, client, db, auth_headers):
        start = (TODAY - MONDAY).days - 2
        week_id = _create(client, auth_headers, start, start + 1, **VOLUME)
        _log(client, auth_headers, week_id, start, 10)
        _move(client, auth_headers, week_id, (start, start + 1), (0, 1))
        for status in (1, 0):
            r = client.put(f"/week-tasks/{week_id}/status", headers=auth_headers, json={"status": status})
            assert r.status_code == 200
        assert _statuses(db, week_id) == [(start, 1), (0, 0), (1, 0)]

    def test_several_rows_of_one_day_keep_separate_places(self, client, db, user, auth_headers):
        week_id = _create(client, auth_headers, 0, 0)
        db.add(DayTask(user_id=user.id, day=_day(0), title="ещё", order_index=1, source_week_task_id=week_id))
        db.add(DayTask(user_id=user.id, day=_day(3), title="чужая", order_index=4))
        db.commit()
        _move(client, auth_headers, week_id, (0, 0), (3, 3))
        assert sorted((r.order_index, r.title) for r in _rows(db, week_id)) == [(5, "w"), (6, "ещё")]

    def test_weekdays_of_a_plain_task_move_along(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, 0, 6, repeat_days=[0, 2, 6])
        out = _move(client, auth_headers, week_id, (0, 6), (1, 7))
        assert out["repeat_days"] == [0, 1, 3]
        assert _statuses(db, week_id) == [(1, 0), (3, 0), (7, 0)]
        client.patch(f"/week-tasks/{week_id}", headers=auth_headers, json={**out, "name": "new"})
        assert _statuses(db, week_id) == [(1, 0), (3, 0), (7, 0)]

    def test_inbox_link_is_kept(self, client, db, auth_headers):
        inbox_id = client.post("/inbox", headers=auth_headers, json={"title": "t"}).json()["id"]
        week_id = client.post(
            f"/inbox/{inbox_id}/assign-week", headers=auth_headers, json={"week_start": _iso(0)}
        ).json()["id"]
        _set(db, _row(db, week_id, 0), status=1)
        _move(client, auth_headers, week_id, (0, 6), (7, 13))
        _move(client, auth_headers, week_id, (7, 13), (7, 14))
        rows = _rows(db, week_id)
        assert len(rows) == 9 and {row.source_inbox_task_id for row in rows} == {inbox_id}
        client.put(f"/week-tasks/{week_id}/status", headers=auth_headers, json={"status": 1})
        db.expire_all()
        assert db.get(InboxTask, inbox_id).completed_at is not None

    def test_day_settings_are_not_created(self, client, db, user, auth_headers):
        """Иначе синхронизация расписания перестала бы обновлять эти дни."""
        from db import DaySettings

        week_id = _create(client, auth_headers)
        _move(client, auth_headers, week_id, (0, 2), (7, 9))
        _move(client, auth_headers, week_id, (7, 9), (7, 10))
        assert db.query(DaySettings).filter(DaySettings.user_id == user.id).count() == 0


class TestReminders:
    @pytest.mark.parametrize("fields", [
        {"remind_at": datetime.combine(_day(0), time(10, 30))},
        {"sent": True, "sent_at": datetime(2025, 6, 2), "ack": "read", "repeat_count": 2},
    ], ids=["snoozed", "sent"])
    def test_rings_again_at_the_new_time(self, client, db, auth_headers, fields):
        week_id = _create(client, auth_headers, 0, 0)
        row = _row(db, week_id, 0)
        client.patch(f"/day/{_day(0)}/tasks/{row.id}", headers=auth_headers, json={
            "title": "w", "start_time": "10:00", "remind_lead_min": 10,
        })
        reminder = _reminder(db, row)
        reminder_id = reminder.id
        _set(db, reminder, **fields)
        _move(client, auth_headers, week_id, (0, 0), (1, 1))
        db.expire_all()
        moved = _reminder(db, row)
        assert (moved.id, moved.remind_at) == (reminder_id, datetime.combine(_day(1), time(9, 50)))
        assert (moved.sent, moved.ack, moved.repeat_count) == (False, None, 0)

    def test_moving_to_the_past_and_back_restores_it(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, 0, 0)
        row = _row(db, week_id, 0)
        _set(db, row, remind_anchor_time=time(9), remind_lead_min=15)
        _move(client, auth_headers, week_id, (0, 0), (-30, -30))
        assert _reminder(db, _row(db, week_id, -30)) is None
        _move(client, auth_headers, week_id, (-30, -30), (0, 0))
        assert _reminder(db, _row(db, week_id, 0)).remind_at == datetime.combine(_day(0), time(8, 45))

    def test_fact_left_behind_does_not_ring(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, 0, 0, **VOLUME)
        row = _row(db, week_id, 0)
        client.patch(f"/day/{_day(0)}/tasks/{row.id}", headers=auth_headers, json={
            "title": "w", "start_time": "10:00", "remind_lead_min": 10,
        })
        _log(client, auth_headers, week_id, 0, 5)
        _move(client, auth_headers, week_id, (0, 0), (1, 1))
        assert _reminder(db, _row(db, week_id, 0)) is None
        assert _reminder(db, _row(db, week_id, 1)).remind_at == datetime.combine(_day(1), time(9, 50))


class TestResize:
    @pytest.mark.parametrize("new, added", [((0, 4), (3, 4)), ((-2, 2), (-2, -1))], ids=["right", "left"])
    def test_extend_and_shrink_back(self, client, db, auth_headers, new, added):
        week_id = _create(client, auth_headers)
        for row in _rows(db, week_id):
            _set(db, row, start_time=time(12), title="свой")
        before = _state(db, week_id)
        ids = {row.id for row in _rows(db, week_id)}
        _move(client, auth_headers, week_id, (0, 2), new)
        extra = [row for row in _rows(db, week_id) if row.id not in ids]
        assert [((r.day - MONDAY).days, r.title, r.start_time) for r in extra] == [
            (offset, "w", None) for offset in added
        ]
        _move(client, auth_headers, week_id, new, (0, 2))
        assert _state(db, week_id) == before

    def test_shrink_keeps_facts_and_extend_opens_the_volume_day_again(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, 0, 3, **VOLUME)
        _log(client, auth_headers, week_id, 3, 10)
        row = _row(db, week_id, 3)
        _set(db, row, start_time=time(10), remind_lead_min=5)
        _set(db, _row(db, week_id, 2), status=1)
        out = _move(client, auth_headers, week_id, (0, 3), (0, 0))
        assert out["volume_done"] == 10
        assert _statuses(db, week_id) == [(0, 0), (2, 1), (3, 1)]
        _move(client, auth_headers, week_id, (0, 0), (0, 3))
        assert _statuses(db, week_id) == [(0, 0), (1, 0), (2, 1), (3, 0)]
        row = _row(db, week_id, 3)
        assert (row.volume_done, _reminder(db, row).remind_at) == (
            10, datetime.combine(_day(3), time(9, 55))
        )

    def test_volume_day_left_by_a_shift_opens_when_the_task_is_stretched_over_it(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, **VOLUME)
        _log(client, auth_headers, week_id, 0, 10)
        _move(client, auth_headers, week_id, (0, 2), (1, 3))
        assert _statuses(db, week_id) == [(0, 1), (1, 0), (2, 0), (3, 0)]
        _move(client, auth_headers, week_id, (1, 3), (0, 3))
        assert _statuses(db, week_id) == [(0, 0), (1, 0), (2, 0), (3, 0)]
        assert not _row(db, week_id, 0).dismissed

    def test_extend_onto_a_day_the_user_moved_there(self, client, db, auth_headers):
        week_id = _create(client, auth_headers)
        moved_id = client.post(
            f"/day-tasks/{_row(db, week_id, 0).id}/reschedule", headers=auth_headers,
            json={"new_date": _iso(4)},
        ).json()["id"]
        _move(client, auth_headers, week_id, (0, 2), (0, 4))
        assert _statuses(db, week_id) == [(1, 0), (2, 0), (3, 0), (4, 0)]
        assert _row(db, week_id, 4).id == moved_id

    def test_shrink_leaves_a_day_moved_outside(self, client, db, auth_headers):
        week_id = _create(client, auth_headers)
        client.post(
            f"/day-tasks/{_row(db, week_id, 0).id}/reschedule", headers=auth_headers,
            json={"new_date": _iso(4)},
        )
        _move(client, auth_headers, week_id, (0, 2), (0, 1))
        assert _statuses(db, week_id) == [(1, 0), (4, 0)]


class TestRejected:
    @pytest.mark.parametrize("old, new, status", [
        ((0, 1), (1, 2), 409),
        ((0, 2), (1, 5), 400),
        ((0, 2), (3, 2), 400),
        ((0, 2), (0, -1), 400),
    ], ids=["stale", "both_edges", "inverted", "inverted_resize"])
    def test_nothing_changes(self, client, db, auth_headers, old, new, status):
        week_id = _create(client, auth_headers)
        before = _state(db, week_id)
        assert _move(client, auth_headers, week_id, old, new, status)["detail"]
        assert _state(db, week_id) == before

    @pytest.mark.parametrize("overrides", [RECURRING, {"status": 1}], ids=["recurring", "done"])
    def test_only_open_plain_tasks(self, client, db, auth_headers, overrides):
        week_id = _create(client, auth_headers, **overrides)
        before = _state(db, week_id)
        _move(client, auth_headers, week_id, (0, 2), (1, 3), 400)
        assert _state(db, week_id) == before

    def test_same_dates_change_nothing(self, client, db, auth_headers):
        week_id = _create(client, auth_headers)
        before = _state(db, week_id)
        assert _move(client, auth_headers, week_id, (0, 2), (0, 2))["id"] == week_id
        assert _state(db, week_id) == before

    @pytest.mark.parametrize("new", [(1, 3), (-1, 2)], ids=["shift", "resize"])
    def test_48_hour_limit_rolls_everything_back(self, client, db, user, auth_headers, new):
        week_id = _create(client, auth_headers)
        _set(db, _row(db, week_id, 1), duration_min=60)
        full = _day(2) if new == (1, 3) else _day(-1)
        db.add(DayTask(
            user_id=user.id, day=full, title="full", start_time=time(6), start_day_offset=1,
            duration_min=1440 if new == (1, 3) else 1500,
        ))
        db.commit()
        before = _state(db, week_id)
        assert "48" in _move(client, auth_headers, week_id, (0, 2), new, 400)["detail"]
        assert _state(db, week_id) == before

    def test_end_of_the_calendar(self, client, db, auth_headers):
        last = date.max
        week_id = _create(
            client, auth_headers, start_date="9999-12-20", end_date="9999-12-21"
        )
        db.add(DayTask(
            user_id=db.get(WeekTask, week_id).user_id, day=date(9999, 12, 25), title="w",
            source_week_task_id=week_id,
        ))
        db.commit()
        body = {"from_start_date": "9999-12-20", "from_end_date": "9999-12-21"}
        url = f"/week-tasks/{week_id}/dates"
        r = client.put(url, headers=auth_headers, json={
            **body, "start_date": "9999-12-30", "end_date": last.isoformat(),
        })
        assert r.status_code == 400
        r = client.put(url, headers=auth_headers, json={
            **body, "start_date": "9999-12-26", "end_date": "9999-12-27",
        })
        assert r.status_code == 200, r.text

    @pytest.mark.parametrize("suffix, body", [
        ("dates", {"start_date": _iso(1), "end_date": _iso(1), "from_start_date": _iso(0),
                   "from_end_date": _iso(0)}),
        ("move-day", {"from_day": _iso(0), "to_day": _iso(1)}),
        ("repeat-days", {"add": [_iso(1)], "remove": []}),
        ("day-status", {"day": _iso(0), "status": 1}),
        ("status", {"status": 1}),
    ])
    def test_other_users_task_is_not_found(self, client, db, auth_headers, other_auth_headers, suffix, body):
        week_id = _create(client, other_auth_headers, 0, 0, task_type="recurring")
        before = _state(db, week_id)
        url = f"/week-tasks/{week_id}/{suffix}"
        assert client.put(url, json=body).status_code == 401
        assert client.put(url, headers=auth_headers, json=body).status_code == 404
        assert _state(db, week_id) == before


class TestMoveRecurringDay:
    def _open_week(self, client, headers, week_id):
        (task,) = client.get("/week-tasks", headers=headers, params={"week_start": _iso(0)}).json()
        assert task["id"] == week_id
        return task

    def test_moves_one_day_and_back(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, 0, 4, **RECURRING)
        wednesday = _row(db, week_id, 2)
        client.patch(f"/day/{_day(2)}/tasks/{wednesday.id}", headers=auth_headers, json={
            "title": "свой", "start_time": "10:00", "duration_min": 20, "remind_lead_min": 10,
        })
        before = _state(db, week_id)
        ids = {row.day: row.id for row in _rows(db, week_id)}

        out = _move_day(client, auth_headers, week_id, 2, 6)
        assert (out["start_date"], out["end_date"], out["repeat_days"]) == (_iso(0), _iso(6), [0, 4, 6])
        assert out["day_status"] == {_iso(0): 0, _iso(4): 0, _iso(6): 0}
        moved = _row(db, week_id, 6)
        assert (moved.id, moved.title, moved.start_time, moved.duration_min) == (
            wednesday.id, "свой", time(10), 20
        )
        assert _reminder(db, moved).remind_at == datetime.combine(_day(6), time(9, 50))
        assert (_row(db, week_id, 0).id, _row(db, week_id, 4).id) == (ids[_day(0)], ids[_day(4)])
        assert self._open_week(client, auth_headers, week_id)["day_status"] == out["day_status"]
        assert _statuses(db, week_id) == [(0, 0), (4, 0), (6, 0)]

        _move_day(client, auth_headers, week_id, 6, 2)
        assert _state(db, week_id)[1:] == before[1:]
        assert self._open_week(client, auth_headers, week_id)["repeat_days"] == [0, 2, 4]

    @pytest.mark.parametrize("to_offset, dates", [(0, (0, 4)), (6, (2, 6))])
    def test_every_day_task_widens_just_enough(self, client, db, auth_headers, to_offset, dates):
        week_id = _create(client, auth_headers, 2, 4, task_type="recurring")
        out = _move_day(client, auth_headers, week_id, 3, to_offset)
        assert (out["start_date"], out["end_date"]) == tuple(map(_iso, dates))
        self._open_week(client, auth_headers, week_id)
        assert _statuses(db, week_id) == sorted([(2, 0), (4, 0), (to_offset, 0)])

    def test_day_without_a_row_gets_one(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, 0, 4, **RECURRING)
        db.delete(_row(db, week_id, 0))
        db.commit()
        _move_day(client, auth_headers, week_id, 0, 1)
        self._open_week(client, auth_headers, week_id)
        assert _statuses(db, week_id) == [(1, 0), (2, 0), (4, 0)]

    @pytest.mark.parametrize("from_offset, to_offset, status", [
        (0, 2, 409), (0, 1, 409), (4, 5, 409), (2, 3, 400), (1, 3, 400), (0, 7, 400), (0, -1, 400),
    ], ids=["scheduled", "foreign_row", "volume", "closed", "off_schedule", "next_week", "previous_week"])
    def test_rejected(self, client, db, user, auth_headers, from_offset, to_offset, status):
        week_id = _create(client, auth_headers, 0, 4, **RECURRING, volume_value=50)
        _set(db, _row(db, week_id, 2), status=1)
        _log(client, auth_headers, week_id, 4, 5)
        db.add(DayTask(user_id=user.id, day=_day(1), title="w", status=1, source_week_task_id=week_id))
        db.commit()
        before = _state(db, week_id)
        assert _move_day(client, auth_headers, week_id, from_offset, to_offset, status)["detail"]
        assert _state(db, week_id) == before

    @pytest.mark.parametrize("overrides", [
        {}, {**RECURRING, "status": 1}, {**RECURRING, "end_date": _iso(7)},
    ], ids=["plain", "stopped", "two_weeks"])
    def test_unsuitable_task(self, client, db, auth_headers, overrides):
        week_id = _create(client, auth_headers, **overrides)
        before = _state(db, week_id)
        _move_day(client, auth_headers, week_id, 0, 1, 400)
        assert _state(db, week_id) == before

    def test_same_day_changes_nothing(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, **RECURRING)
        before = _state(db, week_id)
        _move_day(client, auth_headers, week_id, 0, 0)
        assert _state(db, week_id) == before

    def test_48_hour_limit(self, client, db, user, auth_headers):
        week_id = _create(client, auth_headers, **RECURRING)
        _set(db, _row(db, week_id, 0), duration_min=60)
        db.add(DayTask(user_id=user.id, day=_day(1), title="full", duration_min=2880))
        db.commit()
        before = _state(db, week_id)
        _move_day(client, auth_headers, week_id, 0, 1, 400)
        assert _state(db, week_id) == before


class TestRepeatDays:
    def _change(self, client, headers, week_id, add=(), remove=(), status=200):
        r = client.put(f"/week-tasks/{week_id}/repeat-days", headers=headers, json={
            "add": [_iso(day) for day in add], "remove": [_iso(day) for day in remove],
        })
        assert r.status_code == status, r.text
        return r.json()

    def _open_week(self, client, headers):
        (task,) = client.get("/week-tasks", headers=headers, params={"week_start": _iso(0)}).json()
        return task

    @pytest.mark.parametrize("add, remove, days, dates", [
        ([3, 5, 6], [], [0, 2, 3, 4, 5, 6], (0, 6)),
        ([], [0, 4], [2], (0, 4)),
        ([1], [4], [0, 1, 2], (0, 4)),
    ], ids=["add", "remove", "both"])
    def test_changes_only_the_named_days(self, client, db, auth_headers, add, remove, days, dates):
        week_id = _create(client, auth_headers, 0, 4, **RECURRING)
        wednesday = _row(db, week_id, 2)
        r = client.patch(f"/day/{_day(2)}/tasks/{wednesday.id}", headers=auth_headers, json={
            "title": "свой", "start_time": "10:00", "duration_min": 20, "remind_lead_min": 10,
        })
        assert r.status_code == 200, r.text
        kept = {row.id for row in _rows(db, week_id) if (row.day - MONDAY).days not in remove}
        # Повтор того же запроса после потерянного ответа ничего не меняет.
        for _ in range(2):
            out = self._change(client, auth_headers, week_id, add, remove)
            assert out["repeat_days"] == days
            assert (out["start_date"], out["end_date"]) == tuple(map(_iso, dates))
            assert out["day_status"] == {_iso(day): 0 for day in days}
            assert self._open_week(client, auth_headers) == out
            assert _statuses(db, week_id) == [(day, 0) for day in days]
        assert kept <= {row.id for row in _rows(db, week_id)}
        row = _row(db, week_id, 2)
        assert (row.id, row.title, row.start_time, row.duration_min) == (wednesday.id, "свой", time(10), 20)
        assert _reminder(db, row).remind_at == datetime.combine(_day(2), time(9, 50))

    def test_every_day_task_gets_no_extra_days(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, 2, 4, task_type="recurring")
        out = self._change(client, auth_headers, week_id, [6], [3])
        assert (out["repeat_days"], out["start_date"], out["end_date"]) == ([2, 4, 6], _iso(2), _iso(6))
        self._open_week(client, auth_headers)
        assert _statuses(db, week_id) == [(2, 0), (4, 0), (6, 0)]

    def test_removed_day_loses_its_reminder(self, client, db, user, auth_headers):
        week_id = _create(client, auth_headers, 0, 4, **RECURRING)
        client.patch(f"/day/{_day(4)}/tasks/{_row(db, week_id, 4).id}", headers=auth_headers, json={
            "title": "w", "start_time": "10:00", "remind_lead_min": 10,
        })
        reminders = db.query(Reminder).filter(Reminder.user_id == user.id)
        assert reminders.count() == 1
        self._change(client, auth_headers, week_id, remove=[4])
        assert reminders.count() == 0

    def test_known_days_change_nothing(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, 0, 4, task_type="recurring", volume_value=50)
        _set(db, _row(db, week_id, 1), status=1)
        _log(client, auth_headers, week_id, 2, 5)
        before = _state(db, week_id)
        self._change(client, auth_headers, week_id, [1, 2, 3], [5, 6])
        self._change(client, auth_headers, week_id)
        assert _state(db, week_id) == before

    @pytest.mark.parametrize("status", [0, 1])
    def test_existing_row_on_an_added_day_is_kept(self, client, db, user, auth_headers, status):
        week_id = _create(client, auth_headers, 0, 4, **RECURRING)
        stray = DayTask(
            user_id=user.id, day=_day(5), title="свой", start_time=time(9), status=status,
            source_week_task_id=week_id,
        )
        db.add(stray)
        db.commit()
        # Не день повтора: убирать нечего, и строка остаётся.
        self._change(client, auth_headers, week_id, remove=[5])
        self._change(client, auth_headers, week_id, [5, 6])
        row = _row(db, week_id, 5)
        assert (row.id, row.title, row.start_time, row.status) == (stray.id, "свой", time(9), status)

    def test_added_days_keep_the_inbox_link(self, client, db, auth_headers):
        inbox_id = client.post("/inbox", headers=auth_headers, json={"title": "t"}).json()["id"]
        week_id = _create(client, auth_headers, 0, 0, task_type="recurring")
        _set(db, _row(db, week_id, 0), source_inbox_task_id=inbox_id)
        self._change(client, auth_headers, week_id, [1], [0])
        assert _row(db, week_id, 1).source_inbox_task_id == inbox_id

    @pytest.mark.parametrize("add, remove, status", [
        ([7], [], 400), ([], [-1], 400), ([1], [1], 400), ([], [0, 2, 4], 400),
        ([1], [2], 409), ([1], [4], 409),
    ], ids=["next_week", "previous_week", "same_day", "nothing_left", "done", "volume"])
    def test_rejected(self, client, db, auth_headers, add, remove, status):
        week_id = _create(client, auth_headers, 0, 4, **RECURRING, volume_value=50)
        _set(db, _row(db, week_id, 2), status=1)
        _log(client, auth_headers, week_id, 4, 5)
        before = _state(db, week_id)
        assert self._change(client, auth_headers, week_id, add, remove, status)["detail"]
        assert _state(db, week_id) == before

    @pytest.mark.parametrize("overrides", [
        {}, {**RECURRING, "status": 1}, {**RECURRING, "end_date": _iso(7)},
    ], ids=["plain", "stopped", "two_weeks"])
    def test_unsuitable_task(self, client, db, auth_headers, overrides):
        week_id = _create(client, auth_headers, **overrides)
        before = _state(db, week_id)
        self._change(client, auth_headers, week_id, [1], status=400)
        assert _state(db, week_id) == before


class TestDayStatus:
    def _set_day(self, client, headers, week_id, offset, status):
        return client.put(
            f"/week-tasks/{week_id}/day-status", headers=headers,
            json={"day": _iso(offset), "status": status},
        )

    def test_only_the_given_day(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, 0, 11, **RECURRING, volume_value=50)
        row = _row(db, week_id, 9)
        _set(db, row, start_time=time(10), remind_lead_min=10)
        _log(client, auth_headers, week_id, 7, 5)
        for status in (1, 0):
            r = self._set_day(client, auth_headers, week_id, 9, status)
            assert r.status_code == 200
            # Прогресс — за неделю отмеченного дня, а не за неделю начала задачи.
            assert r.json()["day_status"] == {_iso(7): 0, _iso(9): status, _iso(11): 0}
            assert (r.json()["volume_done"], r.json()["status"]) == (5, 0)
            db.expire_all()
            assert (_reminder(db, row) is None) == (status == 1)
        assert {status for _, status in _statuses(db, week_id)} == {0}

    @pytest.mark.parametrize("status", [0, 1])
    def test_creates_a_missing_row(self, client, db, auth_headers, status):
        week_id = _create(client, auth_headers, 0, 0, **RECURRING)
        db.delete(_row(db, week_id, 0))
        db.commit()
        assert self._set_day(client, auth_headers, week_id, 0, status).status_code == 200
        assert _statuses(db, week_id) == [(0, status)]

    def test_rejected(self, client, db, auth_headers):
        recurring = _create(client, auth_headers, 0, 4, **RECURRING)
        plain = _create(client, auth_headers)
        for week_id, offset, expected in ((recurring, 1, 400), (recurring, 7, 400), (plain, 0, 400)):
            assert self._set_day(client, auth_headers, week_id, offset, 1).status_code == expected
        assert self._set_day(client, auth_headers, recurring, 0, 2).status_code == 422
        assert {status for _, status in _statuses(db, recurring)} == {0}


class TestStatus:
    @pytest.mark.parametrize("overrides", [{}, VOLUME, RECURRING], ids=["normal", "volume", "recurring"])
    def test_same_as_patch(self, client, db, auth_headers, overrides):
        ids = [_create(client, auth_headers, -14, 2, subtasks=[{"title": "s"}], **overrides) for _ in range(2)]
        for status in (1, 0):
            saved = client.get(
                "/week-tasks", headers=auth_headers, params={"week_start": _iso(-14)}
            ).json()
            body = next(t for t in saved if t["id"] == ids[0])
            r = client.patch(f"/week-tasks/{ids[0]}", headers=auth_headers, json={**body, "status": status})
            assert r.status_code == 200
            r = client.put(f"/week-tasks/{ids[1]}/status", headers=auth_headers, json={"status": status})
            assert (r.status_code, r.json()["status"]) == (200, status)
            assert _state(db, ids[0]) == _state(db, ids[1])

    def test_keeps_the_moved_dates(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, **VOLUME)
        _log(client, auth_headers, week_id, 0, 10)
        _move(client, auth_headers, week_id, (0, 2), (5, 7))
        r = client.put(
            f"/week-tasks/{week_id}/status", headers=auth_headers, json={"status": 1, "week_start": _iso(0)}
        ).json()
        assert (r["start_date"], r["end_date"], r["status"]) == (_iso(5), _iso(7), 1)
        assert (r["volume_done"], r["day_volume"]) == (10, {_iso(0): 10})
        r = client.put(f"/week-tasks/{week_id}/status", headers=auth_headers, json={"status": 0}).json()
        assert (r["start_date"], r["end_date"], r["status"]) == (_iso(5), _iso(7), 0)

    def test_repeating_the_same_status_changes_nothing(self, client, db, auth_headers):
        week_id = _create(client, auth_headers)
        _set(db, _row(db, week_id, 0), title="свой")
        before = _state(db, week_id)
        client.put(f"/week-tasks/{week_id}/status", headers=auth_headers, json={"status": 0})
        assert _state(db, week_id) == before


class TestTickAfterTheDatesChanged:
    """Дни считаем от сегодня. Факты, оставшиеся на прежних датах, галочка не трогает."""

    BASE = (TODAY - MONDAY).days

    def _create(self, client, headers, start, end, **overrides):
        return _create(client, headers, self.BASE + start, self.BASE + end, **overrides)

    def _move(self, client, headers, week_id, old, new):
        shift = self.BASE
        _move(client, headers, week_id, (old[0] + shift, old[1] + shift), (new[0] + shift, new[1] + shift))

    def _tick(self, client, headers, week_id, *statuses):
        for status in statuses:
            r = client.put(f"/week-tasks/{week_id}/status", headers=headers, json={"status": status})
            assert r.status_code == 200, r.text

    def _statuses(self, db, week_id):
        return [(offset - self.BASE, status) for offset, status in _statuses(db, week_id)]

    @pytest.mark.parametrize("by_form", [False, True], ids=["drag", "form"])
    @pytest.mark.parametrize("fields", [{}, VOLUME], ids=["normal", "volume"])
    def test_done_days_left_behind_stay_done(self, client, db, auth_headers, fields, by_form):
        week_id = self._create(client, auth_headers, -3, 0, **fields)
        if fields:
            _log(client, auth_headers, week_id, self.BASE - 1, 10)
        self._tick(client, auth_headers, week_id, 1, 0)
        if by_form:
            r = client.patch(f"/week-tasks/{week_id}", headers=auth_headers, json={
                "name": "w", "start_date": _iso(self.BASE + 4), "end_date": _iso(self.BASE + 7), **fields,
            })
            assert r.status_code == 200, r.text
        else:
            self._move(client, auth_headers, week_id, (-3, 0), (4, 7))
        self._tick(client, auth_headers, week_id, 1)
        assert self._statuses(db, week_id) == [(-3, 1), (-2, 1), (-1, 1), (4, 1)]
        self._tick(client, auth_headers, week_id, 0)
        assert self._statuses(db, week_id) == [
            (-3, 1), (-2, 1), (-1, 1), (4, 0), (5, 0), (6, 0), (7, 0)
        ]

    def test_volume_day_left_by_shrinking_stays_done(self, client, db, auth_headers):
        week_id = self._create(client, auth_headers, -3, 0, **VOLUME)
        _log(client, auth_headers, week_id, self.BASE, 10)
        self._move(client, auth_headers, week_id, (-3, 0), (-3, -2))
        self._tick(client, auth_headers, week_id, 1, 0)
        assert self._statuses(db, week_id) == [(-3, 1), (-2, 0), (0, 1)]

    def test_moved_one_day_task_keeps_its_row(self, client, db, auth_headers):
        week_id = self._create(client, auth_headers, -1, -1, **VOLUME)
        _set(db, _row(db, week_id, self.BASE - 1), start_time=time(10), duration_min=30, remind_lead_min=10)
        _log(client, auth_headers, week_id, self.BASE - 1, 10)
        self._move(client, auth_headers, week_id, (-1, -1), (2, 2))
        before, row_id = _state(db, week_id), _row(db, week_id, self.BASE + 2).id
        self._tick(client, auth_headers, week_id, 1, 0)
        assert _state(db, week_id) == before
        assert _row(db, week_id, self.BASE + 2).id == row_id

    @pytest.mark.parametrize("new", [(1, 3), (1, 2)], ids=["shift", "shrink"])
    def test_fact_left_ahead_does_not_hide_the_days_to_restore(self, client, db, auth_headers, new):
        old = (3, 5) if new == (1, 3) else (1, 5)
        week_id = self._create(client, auth_headers, *old, **VOLUME)
        _log(client, auth_headers, week_id, self.BASE + 5, 10)
        self._move(client, auth_headers, week_id, old, new)
        before = self._statuses(db, week_id)
        self._tick(client, auth_headers, week_id, 1, 0)
        assert self._statuses(db, week_id) == before

    def test_done_day_outside_the_dates_opens_when_the_user_moved_it_there(self, client, db, auth_headers):
        week_id = self._create(client, auth_headers, -3, -1)
        _set(db, _row(db, week_id, self.BASE - 1), day=TODAY)
        self._tick(client, auth_headers, week_id, 1, 0)
        assert self._statuses(db, week_id) == [(-3, 1), (-2, 1), (0, 0)]
        # И смена дат её не скрывает: в расписании этого дня не было.
        self._tick(client, auth_headers, week_id, 1)
        today = _row(db, week_id, self.BASE)
        r = client.patch(f"/week-tasks/{week_id}", headers=auth_headers, json={
            "name": "w", "start_date": _iso(self.BASE - 2), "end_date": _iso(self.BASE - 1), "status": 1,
        })
        assert r.status_code == 200, r.text
        db.expire_all()
        assert (today.status, today.dismissed) == (1, False)

    def test_inbox_item_follows_the_moved_task(self, client, db, auth_headers):
        inbox_id = client.post("/inbox", headers=auth_headers, json={"title": "t"}).json()["id"]
        week_id = client.post(
            f"/inbox/{inbox_id}/assign-week", headers=auth_headers, json={"week_start": _iso(0)}
        ).json()["id"]
        _set(db, _row(db, week_id, 0), status=1)
        _move(client, auth_headers, week_id, (0, 6), (7, 13))
        for status in (1, 0):
            self._tick(client, auth_headers, week_id, status)
            db.expire_all()
            assert (db.get(InboxTask, inbox_id).completed_at is not None) == (status == 1)
        assert {row.source_inbox_task_id for row in _rows(db, week_id)} == {inbox_id}

    def test_correcting_an_ignored_task_opens_that_day(self, client, db, auth_headers):
        week_id = self._create(client, auth_headers, -3, -3, **VOLUME)
        row = _row(db, week_id, self.BASE - 3)
        client.delete(f"/day-tasks/{row.id}/dismiss", headers=auth_headers)
        for done, status in ((100, 1), (0, 0)):
            _log(client, auth_headers, week_id, self.BASE - 3, done)
            assert self._statuses(db, week_id) == [(-3, status)]
        assert _row(db, week_id, self.BASE - 3).volume_done is None

    @pytest.mark.parametrize("fields", [{}, VOLUME], ids=["normal", "volume"])
    def test_left_day_opened_by_the_user_is_shown_again(self, client, db, auth_headers, fields):
        week_id = self._create(client, auth_headers, -3, -1, **fields)
        if fields:
            _log(client, auth_headers, week_id, self.BASE - 3, 10)
        _set(db, _row(db, week_id, self.BASE - 3), status=1)
        self._move(client, auth_headers, week_id, (-3, -1), (-2, -1))
        left = _row(db, week_id, self.BASE - 3)
        assert left.dismissed
        if fields:
            r = client.put(f"/day/{left.day}/tasks/{left.id}/volume", headers=auth_headers, json={"done": 0})
            assert r.status_code == 200
        r = client.patch(
            f"/day/{left.day}/tasks/{left.id}", headers=auth_headers, json={"title": "w", "status": 0}
        )
        assert (r.status_code, r.json()["dismissed"]) == (200, False)
        overdue = client.get("/day-tasks/overdue", headers=auth_headers).json()
        assert [t["id"] for t in overdue] == [left.id]
        # Пустая запись объёма не оставляет после переноса лишней строки.
        r = client.post(
            f"/day-tasks/{left.id}/reschedule", headers=auth_headers, json={"new_date": TODAY.isoformat()}
        )
        assert r.status_code == 200
        assert self._statuses(db, week_id) == [(0, 0)]

    @pytest.mark.parametrize("logged", [0, 10], ids=["empty", "volume"])
    def test_ignored_today_counts_as_the_first_day(self, client, db, auth_headers, logged):
        week_id = self._create(client, auth_headers, 0, 2, **VOLUME)
        _log(client, auth_headers, week_id, self.BASE, logged)
        row = _row(db, week_id, self.BASE)
        assert client.delete(f"/day-tasks/{row.id}/dismiss", headers=auth_headers).status_code == 200
        for _ in range(2):
            self._tick(client, auth_headers, week_id, 1)
            assert self._statuses(db, week_id) == [(0, 1)]
            self._tick(client, auth_headers, week_id, 0)
            assert self._statuses(db, week_id) == [(0, 1), (1, 0), (2, 0)]

    @pytest.mark.parametrize("back", [(1, 3), (1, 6)], ids=["shift", "resize"])
    def test_day_corrected_to_zero_is_planned_when_the_task_returns(self, client, db, auth_headers, back):
        week_id = self._create(client, auth_headers, 1, 3, **VOLUME)
        _log(client, auth_headers, week_id, self.BASE + 1, 10)
        self._move(client, auth_headers, week_id, (1, 3), (4, 6))
        old = _row(db, week_id, self.BASE + 1)
        r = client.put(f"/day/{old.day}/tasks/{old.id}/volume", headers=auth_headers, json={"done": 0})
        assert (r.status_code, r.json()["volume"]["done_total"]) == (200, 0)
        self._move(client, auth_headers, week_id, (4, 6), back)
        assert self._statuses(db, week_id) == [(day, 0) for day in range(back[0], back[1] + 1)]
        # Записи в этом дне больше нет: дальше он переезжает целиком, как обычный.
        self._move(client, auth_headers, week_id, back, (back[0] + 7, back[1] + 7))
        assert self._statuses(db, week_id) == [(day + 7, 0) for day in range(back[0], back[1] + 1)]


class TestTaskAcrossTheWeekBorder:
    def _weeks(self, client, headers, path="/week-tasks", **params):
        result = []
        for monday in (-7, 0, 7, 14):
            r = client.get(path, headers=headers, params={"week_start": _iso(monday), **params})
            assert r.status_code == 200
            result.append(r.json())
        return result

    def test_listed_once_in_each_of_its_weeks(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, 6, 7, important=True)
        long_id = _create(client, auth_headers, 4, 15)
        ids = [[t["id"] for t in tasks] for tasks in self._weeks(client, auth_headers)]
        assert ids == [[], [week_id, long_id], [week_id, long_id], [long_id]]
        important = self._weeks(client, auth_headers, "/week-tasks/important", fallback_to_pending=True)
        assert [[t["id"] for t in tasks] for tasks in important] == [[], [week_id], [week_id], [long_id]]
        for offset in (6, 7):
            day = client.get(f"/day/{_day(offset)}", headers=auth_headers).json()
            assert [t["source_week_task_id"] for t in day] == [week_id, long_id]

    @pytest.mark.parametrize("by_day", [False, True], ids=["week", "day"])
    def test_closed_in_one_week_is_closed_in_the_other(self, client, db, auth_headers, by_day):
        week_id = _create(client, auth_headers, 6, 7, important=True)
        if by_day:
            row = _row(db, week_id, 6)
            r = client.patch(
                f"/day/{_day(6)}/tasks/{row.id}", headers=auth_headers, json={"title": "w", "status": 1}
            )
        else:
            r = client.put(
                f"/week-tasks/{week_id}/status", headers=auth_headers,
                json={"status": 1, "week_start": _iso(7)},
            )
        assert r.status_code == 200
        _, first, second, _ = self._weeks(client, auth_headers)
        assert [t["status"] for t in first + second] == [1, 1]
        assert self._weeks(client, auth_headers, "/week-tasks/important") == [[], [], [], []]

    def test_volume_total_is_common_and_days_are_of_the_asked_week(self, client, auth_headers):
        week_id = _create(client, auth_headers, 5, 8, **VOLUME)
        _log(client, auth_headers, week_id, 6, 10)
        _log(client, auth_headers, week_id, 7, 5)
        _, (first,), (second,), _ = self._weeks(client, auth_headers)
        assert (first["volume_done"], second["volume_done"]) == (15, 15)
        assert (first["day_volume"], second["day_volume"]) == ({_iso(6): 10}, {_iso(7): 5})
        out = _move(client, auth_headers, week_id, (5, 8), (6, 9), week_start=_iso(7))
        assert (out["volume_done"], out["day_volume"]) == (15, {_iso(7): 5})
        out = _move(client, auth_headers, week_id, (6, 9), (5, 8))
        assert out["day_volume"] == {_iso(6): 10}

    def test_import_offers_it_once(self, client, db, auth_headers):
        week_id = _create(client, auth_headers, 6, 7)
        for row in _rows(db, week_id):
            db.delete(row)
        db.commit()
        for offset in (6, 7):
            r = client.get(
                f"/week-import-candidates/{_day(offset)}", headers=auth_headers,
                params={"days_ahead": 7, "days_back": 7},
            )
            assert r.status_code == 200, r.text
            assert [c["week_task_id"] for c in r.json()] == [week_id]

    def test_overdue_once_and_only_after_its_last_day(self, client, auth_headers):
        shift = (TODAY - MONDAY).days
        running = _create(client, auth_headers, shift - 3, shift)
        ended = _create(client, auth_headers, shift - 8, shift - 1)
        overdue = client.get("/day-tasks/overdue", headers=auth_headers).json()
        assert [t["source_week_task_id"] for t in overdue] == [ended]
        assert running != ended

    def test_inbox_item_goes_after_a_task_from_the_previous_week(self, client, auth_headers):
        for _ in range(3):
            long_id = _create(client, auth_headers, 6, 7)
        inbox_id = client.post("/inbox", headers=auth_headers, json={"title": "t"}).json()["id"]
        new_id = client.post(
            f"/inbox/{inbox_id}/assign-week", headers=auth_headers, json={"week_start": _iso(7)}
        ).json()["id"]
        listed = client.get("/week-tasks", headers=auth_headers, params={"week_start": _iso(7)}).json()
        assert [t["id"] for t in listed][-2:] == [long_id, new_id]
