"""Tests for /goals/* endpoints."""
from __future__ import annotations

from datetime import date, timedelta

import pytest


class TestGoalDateValidation:
    @pytest.mark.parametrize("target, status", [("0005-08-07", 400), ("1899-12-31", 400), ("1900-01-01", 200)])
    def test_goal_date_year(self, client, auth_headers, target, status):
        r = client.post("/goals", headers=auth_headers,
                        json={"title": "Дата цели", "target_date": target})
        assert r.status_code == status

    def test_rejects_invalid_dates_on_goal_and_stage_update(self, client, auth_headers):
        goal = client.post("/goals", headers=auth_headers,
                           json={"title": "Цель", "target_date": "2027-01-01", "has_stages": True}).json()
        r = client.patch(f"/goals/{goal['id']}", headers=auth_headers,
                         json={"title": "Цель", "target_date": "0005-08-07"})
        assert r.status_code == 400
        r = client.post(f"/goals/{goal['id']}/stages", headers=auth_headers,
                        json={"title": "Этап", "planned_date": "0005-08-07"})
        assert r.status_code == 400
        created = client.post(f"/goals/{goal['id']}/stages", headers=auth_headers,
                              json={"title": "Этап", "planned_date": "2027-01-01"}).json()
        stage = created["stages"][0]
        r = client.patch(f"/goals/{goal['id']}/stages/{stage['id']}", headers=auth_headers,
                         json={"title": "Этап", "planned_date": "0005-08-07"})
        assert r.status_code == 400

    def test_legacy_dates_still_allow_completion_and_correction(self, client, db, user, auth_headers):
        from db import Goal, GoalStage

        goal = Goal(user_id=user.id, title="Старая цель", color="#fff", target_date=date(5, 8, 7))
        db.add(goal)
        db.flush()
        stage = GoalStage(goal_id=goal.id, title="Старый этап", planned_date=date(5, 8, 7), order_index=0)
        db.add(stage)
        db.commit()
        assert client.get("/goals", headers=auth_headers).status_code == 200
        r = client.patch(f"/goals/{goal.id}", headers=auth_headers,
                         json={"title": goal.title, "target_date": "0005-08-07", "status": "done"})
        assert r.status_code == 200
        r = client.patch(f"/goals/{goal.id}/stages/{stage.id}", headers=auth_headers,
                         json={"title": stage.title, "planned_date": "0005-08-07", "done": True})
        assert r.status_code == 200
        r = client.patch(f"/goals/{goal.id}", headers=auth_headers,
                         json={"title": goal.title, "target_date": "2027-01-01"})
        assert r.status_code == 200


class TestCreateGoal:
    def test_create_one_time_goal(self, client, auth_headers):
        target = (date.today() + timedelta(days=30)).isoformat()
        r = client.post(
            "/goals",
            headers=auth_headers,
            json={
                "title": "Run a marathon",
                "goal_type": "one_time",
                "target_date": target,
            },
        )
        assert r.status_code == 200
        body = r.json()
        assert body["title"] == "Run a marathon"
        assert body["goal_type"] == "one_time"
        assert body["target_date"] == target

    def test_one_time_goal_requires_target_date(self, client, auth_headers):
        r = client.post(
            "/goals",
            headers=auth_headers,
            json={"title": "x", "goal_type": "one_time"},
        )
        assert r.status_code == 400

    def test_recurring_goal_requires_repeat_unit(self, client, auth_headers):
        target = (date.today() + timedelta(days=30)).isoformat()
        r = client.post(
            "/goals",
            headers=auth_headers,
            json={
                "title": "Daily run",
                "goal_type": "recurring",
                "target_date": target,
            },
        )
        assert r.status_code == 400

    def test_recurring_goal_requires_target_date(self, client, auth_headers):
        r = client.post(
            "/goals",
            headers=auth_headers,
            json={"title": "x", "goal_type": "recurring", "repeat_unit": "day"},
        )
        assert r.status_code == 400

    def test_empty_title_rejected(self, client, auth_headers):
        r = client.post(
            "/goals",
            headers=auth_headers,
            json={
                "title": "   ",
                "goal_type": "one_time",
                "target_date": date.today().isoformat(),
            },
        )
        assert r.status_code == 400


class TestListGoals:
    def test_empty_list(self, client, auth_headers):
        r = client.get("/goals", headers=auth_headers)
        assert r.status_code == 200
        assert r.json() == []

    def test_list_only_my_goals(self, client, db, user, other_user, auth_headers):
        from db import Goal

        db.add(Goal(user_id=user.id, title="mine", color="#fff"))
        db.add(Goal(user_id=other_user.id, title="theirs", color="#fff"))
        db.commit()

        titles = [g["title"] for g in client.get("/goals", headers=auth_headers).json()]
        assert titles == ["mine"]

    def test_list_ordered_by_order_index(self, client, db, user, auth_headers):
        from db import Goal

        db.add(Goal(user_id=user.id, title="b", color="#fff", order_index=1))
        db.add(Goal(user_id=user.id, title="a", color="#fff", order_index=0))
        db.commit()

        titles = [g["title"] for g in client.get("/goals", headers=auth_headers).json()]
        assert titles == ["a", "b"]


class TestUpdateGoal:
    def test_update_title(self, client, auth_headers):
        target = (date.today() + timedelta(days=10)).isoformat()
        created = client.post(
            "/goals",
            headers=auth_headers,
            json={"title": "old", "goal_type": "one_time", "target_date": target},
        ).json()

        r = client.patch(
            f"/goals/{created['id']}",
            headers=auth_headers,
            json={"title": "new", "goal_type": "one_time", "target_date": target},
        )
        assert r.status_code == 200
        assert r.json()["title"] == "new"


class TestDeleteGoal:
    def test_delete(self, client, db, user, auth_headers):
        from db import Goal

        g = Goal(user_id=user.id, title="t", color="#fff")
        db.add(g)
        db.commit()
        db.refresh(g)

        r = client.delete(f"/goals/{g.id}", headers=auth_headers)
        assert r.status_code == 200
        assert db.query(Goal).filter(Goal.user_id == user.id).count() == 0

    def test_delete_goal_with_checkin(self, client, db, auth_headers):
        from db import Goal, GoalCheckin

        today = date.today().isoformat()
        goal_id = client.post("/goals", headers=auth_headers, json={
            "title": "Run", "goal_type": "recurring", "repeat_unit": "day", "target_date": today,
        }).json()["id"]
        r = client.patch("/goals/day-item/toggle", headers=auth_headers, json={"goal_id": goal_id, "day": today})
        assert r.status_code == 200
        assert db.query(GoalCheckin).filter(GoalCheckin.goal_id == goal_id).count() == 1

        r = client.delete(f"/goals/{goal_id}", headers=auth_headers)
        assert r.status_code == 200
        db.expire_all()
        assert db.query(Goal).filter(Goal.id == goal_id).first() is None
        assert db.query(GoalCheckin).filter(GoalCheckin.goal_id == goal_id).count() == 0

    def test_delete_other_users_goal_returns_404(self, client, db, other_user, auth_headers):
        from db import Goal

        g = Goal(user_id=other_user.id, title="theirs", color="#fff")
        db.add(g)
        db.commit()
        db.refresh(g)

        r = client.delete(f"/goals/{g.id}", headers=auth_headers)
        assert r.status_code == 404


class TestReorderGoals:
    def test_reorder(self, client, db, user, auth_headers):
        from db import Goal

        a = Goal(user_id=user.id, title="a", color="#fff", order_index=0)
        b = Goal(user_id=user.id, title="b", color="#fff", order_index=1)
        c = Goal(user_id=user.id, title="c", color="#fff", order_index=2)
        db.add_all([a, b, c])
        db.commit()
        db.refresh(a)
        db.refresh(b)
        db.refresh(c)

        r = client.post(
            "/goals/reorder",
            headers=auth_headers,
            json={"ordered_ids": [c.id, a.id, b.id]},
        )
        assert r.status_code == 200

        titles = [g["title"] for g in client.get("/goals", headers=auth_headers).json()]
        assert titles == ["c", "a", "b"]


class TestGoalsForDay:
    def test_recurring_day_goal_appears_every_day(self, client, db, user, auth_headers):
        from db import Goal

        target = date.today() + timedelta(days=365)
        db.add(Goal(
            user_id=user.id,
            title="daily run",
            color="#fff",
            goal_type="recurring",
            repeat_unit="day",
            target_date=target,
        ))
        db.commit()

        r = client.get(f"/goals/day/{date.today().isoformat()}", headers=auth_headers)
        assert len(r.json()) == 1

    def test_recurring_week_goal_only_on_mondays(self, client, db, user, auth_headers):
        from db import Goal

        target = date.today() + timedelta(days=365)
        db.add(Goal(
            user_id=user.id,
            title="weekly",
            color="#fff",
            goal_type="recurring",
            repeat_unit="week",
            target_date=target,
        ))
        db.commit()

        # Find next Monday and next Tuesday.
        today = date.today()
        monday = today + timedelta(days=(7 - today.weekday()) % 7)
        if monday.weekday() != 0:
            monday = today  # In case today is Monday.
        while monday.weekday() != 0:
            monday += timedelta(days=1)
        tuesday = monday + timedelta(days=1)

        r_mon = client.get(f"/goals/day/{monday.isoformat()}", headers=auth_headers)
        r_tue = client.get(f"/goals/day/{tuesday.isoformat()}", headers=auth_headers)

        assert len(r_mon.json()) == 1
        assert len(r_tue.json()) == 0

    def test_one_time_goal_appears_only_on_target_day(self, client, db, user, auth_headers):
        from db import Goal

        target = date.today() + timedelta(days=5)
        db.add(Goal(
            user_id=user.id,
            title="exam",
            color="#fff",
            goal_type="one_time",
            target_date=target,
        ))
        db.commit()

        on_target = client.get(f"/goals/day/{target.isoformat()}", headers=auth_headers).json()
        before = client.get(f"/goals/day/{(target - timedelta(days=1)).isoformat()}", headers=auth_headers).json()

        assert len(on_target) == 1
        assert before == []

    def test_done_goal_not_shown(self, client, db, user, auth_headers):
        from db import Goal

        target = date.today()
        db.add(Goal(
            user_id=user.id,
            title="done already",
            color="#fff",
            goal_type="one_time",
            target_date=target,
            status="done",
        ))
        db.commit()

        r = client.get(f"/goals/day/{target.isoformat()}", headers=auth_headers)
        assert r.json() == []

    def test_archived_goal_not_shown(self, client, db, user, auth_headers):
        from db import Goal

        db.add(Goal(user_id=user.id, title="old", color="#fff", target_date=date.today(), status="archived"))
        db.commit()

        r = client.get(f"/goals/day/{date.today().isoformat()}", headers=auth_headers)
        assert r.json() == []


class TestGoalStages:
    @staticmethod
    def _goal(db, user, status):
        from db import Goal, GoalStage

        goal = Goal(user_id=user.id, title="g", color="#fff", status=status, has_stages=True)
        db.add(goal)
        db.flush()
        stages = [GoalStage(goal_id=goal.id, title=title, order_index=i) for i, title in enumerate("ab")]
        db.add_all(stages)
        db.commit()
        return goal.id, stages[0].id

    @pytest.mark.parametrize("method, own_stage, body", [
        ("POST", False, {"title": "new"}),
        ("PATCH", True, {"title": "renamed"}),
        ("PATCH", True, {"title": "a", "done": True}),
        ("DELETE", True, None),
    ], ids=["add", "rename", "complete", "delete"])
    def test_stage_changes_keep_an_archived_goal_archived(
        self, client, db, user, auth_headers, method, own_stage, body
    ):
        goal_id, stage_id = self._goal(db, user, "archived")
        path = f"/goals/{goal_id}/stages" + (f"/{stage_id}" if own_stage else "")
        r = client.request(method, path, headers=auth_headers, json=body)
        assert r.status_code == 200
        assert r.json()["status"] == "archived"

    def test_ticking_a_stage_in_the_week_keeps_an_archived_goal_archived(self, client, db, user, auth_headers):
        from db import Goal

        goal_id, stage_id = self._goal(db, user, "archived")
        r = client.patch("/goals/week-item/toggle", headers=auth_headers, json={
            "goal_id": goal_id, "stage_id": stage_id, "kind": "stage", "week_start": "2027-01-04",
        })
        assert r.status_code == 200
        db.expire_all()
        assert db.get(Goal, goal_id).status == "archived"

    def test_only_a_tick_reopens_a_goal_closed_by_hand(self, client, db, user, auth_headers):
        goal_id, stage_id = self._goal(db, user, "done")
        path = f"/goals/{goal_id}/stages/{stage_id}"
        renamed = client.patch(path, headers=auth_headers, json={"title": "renamed"})
        assert renamed.json()["status"] == "done"
        ticked = client.patch(path, headers=auth_headers, json={"title": "renamed", "done": True})
        assert ticked.json()["status"] == "active"
    def test_create_stage(self, client, auth_headers):
        target = (date.today() + timedelta(days=10)).isoformat()
        goal = client.post(
            "/goals",
            headers=auth_headers,
            json={"title": "g", "goal_type": "one_time", "target_date": target, "has_stages": True},
        ).json()

        r = client.post(
            f"/goals/{goal['id']}/stages",
            headers=auth_headers,
            json={"title": "stage 1"},
        )
        assert r.status_code == 200
        body = r.json()
        assert len(body["stages"]) == 1
        assert body["stages"][0]["title"] == "stage 1"

    def test_delete_stage(self, client, db, user, auth_headers):
        from db import Goal, GoalStage

        g = Goal(user_id=user.id, title="g", color="#fff", has_stages=True)
        db.add(g)
        db.commit()
        db.refresh(g)

        s = GoalStage(goal_id=g.id, title="s", order_index=0)
        db.add(s)
        db.commit()
        db.refresh(s)

        r = client.delete(f"/goals/{g.id}/stages/{s.id}", headers=auth_headers)
        assert r.status_code == 200
        assert db.query(GoalStage).filter(GoalStage.goal_id == g.id).count() == 0

    def test_create_stage_with_explicit_order_index(self, client, db, user, auth_headers):
        from db import Goal, GoalStage

        g = Goal(user_id=user.id, title="g", color="#fff", has_stages=True)
        db.add(g)
        db.commit()
        db.refresh(g)

        r = client.post(
            f"/goals/{g.id}/stages",
            headers=auth_headers,
            json={"title": "s", "order_index": 5},
        )
        assert r.status_code == 200
        stage = db.query(GoalStage).filter(GoalStage.goal_id == g.id).one()
        assert stage.order_index == 5

    def test_update_stage_order_index_reorders(self, client, db, user, auth_headers):
        from db import Goal, GoalStage

        g = Goal(user_id=user.id, title="g", color="#fff", has_stages=True)
        db.add(g)
        db.commit()
        db.refresh(g)

        a = GoalStage(goal_id=g.id, title="a", order_index=0)
        b = GoalStage(goal_id=g.id, title="b", order_index=1)
        db.add_all([a, b])
        db.commit()
        db.refresh(a)
        db.refresh(b)

        # Ставим "a" строго после "b" (order_index=2 > 1), как это делает
        # фронт после перетаскивания. Значение больше, а не равное, чтобы не
        # было ничьей по order_index (её порядок в SQLite/Postgres разный).
        r = client.patch(
            f"/goals/{g.id}/stages/{a.id}",
            headers=auth_headers,
            json={"title": "a", "order_index": 2},
        )
        assert r.status_code == 200
        # GoalOut отдаёт этапы в порядке order_index — "b" теперь первым.
        titles = [s["title"] for s in r.json()["stages"]]
        assert titles == ["b", "a"]

    def test_update_stage_without_order_index_keeps_position(self, client, db, user, auth_headers):
        from db import Goal, GoalStage

        g = Goal(user_id=user.id, title="g", color="#fff", has_stages=True)
        db.add(g)
        db.commit()
        db.refresh(g)

        s = GoalStage(goal_id=g.id, title="s", order_index=3)
        db.add(s)
        db.commit()
        db.refresh(s)

        r = client.patch(
            f"/goals/{g.id}/stages/{s.id}",
            headers=auth_headers,
            json={"title": "renamed"},
        )
        assert r.status_code == 200
        db.refresh(s)
        assert s.order_index == 3


class TestToggleGoalDayItem:
    def test_toggle_one_time_marks_done(self, client, db, user, auth_headers):
        from db import Goal

        target = date.today()
        g = Goal(
            user_id=user.id,
            title="g",
            color="#fff",
            goal_type="one_time",
            target_date=target,
            status="active",
        )
        db.add(g)
        db.commit()
        db.refresh(g)

        r = client.patch(
            "/goals/day-item/toggle",
            headers=auth_headers,
            json={"goal_id": g.id, "day": target.isoformat()},
        )
        assert r.status_code == 200

        db.refresh(g)
        assert g.status == "done"

    def test_toggle_recurring_creates_checkin(self, client, db, user, auth_headers):
        from db import Goal, GoalCheckin

        target = date.today() + timedelta(days=30)
        g = Goal(
            user_id=user.id,
            title="g",
            color="#fff",
            goal_type="recurring",
            repeat_unit="day",
            target_date=target,
        )
        db.add(g)
        db.commit()
        db.refresh(g)

        today = date.today()
        r = client.patch(
            "/goals/day-item/toggle",
            headers=auth_headers,
            json={"goal_id": g.id, "day": today.isoformat()},
        )
        assert r.status_code == 200

        checkin = (
            db.query(GoalCheckin)
            .filter(GoalCheckin.goal_id == g.id, GoalCheckin.check_date == today)
            .first()
        )
        assert checkin is not None
        assert checkin.done is True


class TestGoalsWeekGrid:
    def _monday(self):
        today = date.today()
        return today - timedelta(days=today.weekday())

    def test_staged_goal_returns_stage_markers(self, client, db, user, auth_headers):
        from db import Goal, GoalStage

        monday = self._monday()
        g = Goal(
            user_id=user.id,
            title="Отпуск",
            color="#fff",
            goal_type="one_time",
            target_date=monday + timedelta(days=10),
            has_stages=True,
        )
        db.add(g)
        db.commit()
        db.refresh(g)

        db.add(GoalStage(goal_id=g.id, title="Собрать", order_index=0,
                         planned_date=monday + timedelta(days=1)))
        db.add(GoalStage(goal_id=g.id, title="Ехать", order_index=1,
                         planned_date=monday + timedelta(days=3)))
        db.commit()

        r = client.get(
            f"/goals/week-grid?week_start={monday.isoformat()}", headers=auth_headers
        )
        assert r.status_code == 200
        rows = r.json()
        assert len(rows) == 1
        markers = rows[0]["markers"]
        assert [m["kind"] for m in markers] == ["stage", "stage"]
        assert markers[0]["date"] == (monday + timedelta(days=1)).isoformat()
        assert markers[0]["title"] == "Собрать"

    def test_recurring_daily_marks_each_day(self, client, db, user, auth_headers):
        from db import Goal

        monday = self._monday()
        db.add(Goal(
            user_id=user.id,
            title="Зарядка",
            color="#fff",
            goal_type="recurring",
            repeat_unit="day",
            target_date=monday + timedelta(days=365),
        ))
        db.commit()

        r = client.get(
            f"/goals/week-grid?week_start={monday.isoformat()}", headers=auth_headers
        )
        rows = r.json()
        assert len(rows) == 1
        assert len(rows[0]["markers"]) == 7
        assert all(m["kind"] == "recurring" for m in rows[0]["markers"])

    def test_deadline_goal_single_marker(self, client, db, user, auth_headers):
        from db import Goal

        monday = self._monday()
        db.add(Goal(
            user_id=user.id,
            title="Сдать отчёт",
            color="#fff",
            goal_type="one_time",
            target_date=monday + timedelta(days=2),
        ))
        db.commit()

        r = client.get(
            f"/goals/week-grid?week_start={monday.isoformat()}", headers=auth_headers
        )
        rows = r.json()
        assert len(rows) == 1
        assert len(rows[0]["markers"]) == 1
        assert rows[0]["markers"][0]["kind"] == "deadline"
        assert rows[0]["markers"][0]["date"] == (monday + timedelta(days=2)).isoformat()

    def test_done_goal_stays_shaded(self, client, db, user, auth_headers):
        # Завершённая цель не исчезает из сетки — остаётся строкой с done=True.
        from db import Goal

        monday = self._monday()
        db.add(Goal(
            user_id=user.id,
            title="done",
            color="#fff",
            goal_type="one_time",
            target_date=monday + timedelta(days=2),
            status="done",
        ))
        db.commit()

        r = client.get(
            f"/goals/week-grid?week_start={monday.isoformat()}", headers=auth_headers
        )
        rows = r.json()
        assert len(rows) == 1
        assert rows[0]["done"] is True

    def test_archived_goal_excluded(self, client, db, user, auth_headers):
        from db import Goal

        monday = self._monday()
        db.add(Goal(
            user_id=user.id,
            title="archived",
            color="#fff",
            goal_type="one_time",
            target_date=monday + timedelta(days=2),
            status="archived",
        ))
        db.commit()

        r = client.get(
            f"/goals/week-grid?week_start={monday.isoformat()}", headers=auth_headers
        )
        assert r.json() == []
