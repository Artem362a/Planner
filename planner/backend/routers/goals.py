from __future__ import annotations

from datetime import date, timedelta
from typing import Any, cast

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, selectinload

from db import Goal, User
from dependencies import get_current_user, get_db
from schedule_sync import lock_user_plan
from schemas import *
from serializers import *
from services import goals
from services.day_plan import parse_day

router = APIRouter()


@router.get("/goals/week", response_model=list[GoalWeekItemOut])
def list_goals_for_week(
    week_start: date,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)
    week_end = week_start + timedelta(days=6)

    rows = (
        db.query(Goal)
        .options(selectinload(Goal.stages))
        .filter(
            Goal.user_id == current_user_row.id,
            Goal.status != "archived",
            Goal.status != "done",
        )
        .order_by(Goal.order_index.asc(), Goal.id.desc())
        .all()
    )

    checkins = goals.checkins_between(db, current_user_row.id, week_start, week_start)

    result: list[GoalWeekItemOut] = []

    for goal in rows:
        goal_row = cast(Any, goal)
        stages = list(goal_row.stages or [])
        planned_stages = [
            stage
            for stage in stages
            if getattr(stage, "planned_date", None) is not None
            and week_start <= cast(Any, stage).planned_date <= week_end
        ]

        for stage in planned_stages:
            stage_row = cast(Any, stage)
            result.append(
                GoalWeekItemOut(
                    id=f"stage-{stage_row.id}",
                    kind="stage",
                    goal_id=goal_row.id,
                    stage_id=stage_row.id,
                    goal_title=goal_row.title,
                    title=stage_row.title,
                    meta=f"этап на {_format_week_goal_date(stage_row.planned_date)}",
                    color=goal_row.color,
                    done=bool(stage_row.done),
                )
            )

        if planned_stages:
            continue

        goal_type = goal_row.goal_type or "one_time"
        target_date = getattr(goal_row, "target_date", None)

        if goal_type == "recurring":
            if not _recurring_goal_hits_week(goal_row, week_start, week_end):
                continue

            repeat_unit = getattr(goal_row, "repeat_unit", None)
            if repeat_unit == "day":
                meta = "регулярная, каждый день"
            elif repeat_unit == "week":
                meta = "регулярная, еженедельно"
            elif repeat_unit == "month":
                meta = "регулярная, ежемесячно"
            else:
                meta = "регулярная"

            result.append(
                GoalWeekItemOut(
                    id=f"goal-{goal_row.id}",
                    kind="goal",
                    goal_id=goal_row.id,
                    stage_id=None,
                    goal_title=goal_row.title,
                    title=goal_row.title,
                    meta=meta,
                    color=goal_row.color,
                    done=checkins.get((goal_row.id, week_start), False),
                )
            )
            continue

        if target_date is not None and week_start <= target_date <= week_end:
            result.append(
                GoalWeekItemOut(
                    id=f"goal-{goal_row.id}",
                    kind="goal",
                    goal_id=goal_row.id,
                    stage_id=None,
                    goal_title=goal_row.title,
                    title=goal_row.title,
                    meta=f"дедлайн {_format_week_goal_date(target_date)}",
                    color=goal_row.color,
                    done=goal_row.status == "done",
                )
            )

    return result


@router.get("/goals/week-grid", response_model=list[GoalWeekRowOut])
def list_goals_week_grid(
    week_start: date,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Цели строками недельной сетки: у каждой цели — отметки по дням.

    Одна строка = одна цель. markers несут дату (в какой день недели ставить
    отметку), тип и done. Этап двигается через week-item/toggle (kind=stage),
    регулярная — через day-item/toggle по дате дня, дедлайн одноразовой —
    через week-item/toggle (kind=goal).
    """
    current_user_row = cast(Any, current_user)
    week_end = week_start + timedelta(days=6)

    # Завершённые цели НЕ отфильтровываем — пусть остаются в сетке зачёркнутыми
    # (как выполненные задачи), а не исчезают. Прячем только архивные.
    rows = (
        db.query(Goal)
        .options(selectinload(Goal.stages))
        .filter(
            Goal.user_id == current_user_row.id,
            Goal.status != "archived",
        )
        .order_by(Goal.order_index.asc(), Goal.id.desc())
        .all()
    )

    checkins = goals.checkins_between(db, current_user_row.id, week_start, week_end)

    result: list[GoalWeekRowOut] = []

    for goal in rows:
        goal_row = cast(Any, goal)
        goal_type = goal_row.goal_type or "one_time"
        target_date = getattr(goal_row, "target_date", None)
        markers: list[GoalWeekMarkerOut] = []

        if goal_type == "recurring":
            cursor = week_start
            while cursor <= week_end:
                if goals.repeats_on(goal_row, cursor):
                    markers.append(
                        GoalWeekMarkerOut(
                            date=cursor,
                            kind="recurring",
                            stage_id=None,
                            title=goal_row.title,
                            done=checkins.get((goal_row.id, cursor), False),
                        )
                    )
                cursor += timedelta(days=1)
        else:
            planned_stages = [
                cast(Any, stage)
                for stage in (goal_row.stages or [])
                if getattr(stage, "planned_date", None) is not None
                and week_start <= cast(Any, stage).planned_date <= week_end
            ]
            if planned_stages:
                for stage_row in planned_stages:
                    markers.append(
                        GoalWeekMarkerOut(
                            date=stage_row.planned_date,
                            kind="stage",
                            stage_id=stage_row.id,
                            title=stage_row.title,
                            done=bool(stage_row.done),
                        )
                    )
            elif target_date is not None and week_start <= target_date <= week_end:
                markers.append(
                    GoalWeekMarkerOut(
                        date=target_date,
                        kind="deadline",
                        stage_id=None,
                        title=goal_row.title,
                        done=goal_row.status == "done",
                    )
                )

        if markers:
            markers.sort(key=lambda m: m.date)
            result.append(
                GoalWeekRowOut(
                    goal_id=goal_row.id,
                    title=goal_row.title,
                    color=goal_row.color,
                    category_key=getattr(goal_row, "category_key", None),
                    done=goal_row.status == "done",
                    markers=markers,
                )
            )

    return result


@router.patch("/goals/week-item/toggle")
def toggle_goal_week_item(
    body: GoalWeekItemToggleIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    goal = goals.get_own_goal(db, current_user.id, body.goal_id)

    if body.kind == "stage":
        if body.stage_id is None:
            raise HTTPException(status_code=400, detail="Stage id is required")

        lock_user_plan(db, current_user.id)
        stage = goals.get_own_stage(db, current_user.id, goal.id, body.stage_id)
        stage.done = not bool(stage.done)
        db.flush()
        db.refresh(goal)
        goals.sync_status_with_stages(goal)
        db.commit()
        return {"done": bool(stage.done)}

    if (goal.goal_type or "one_time") == "recurring":
        return {"done": goals.toggle_checkin(db, current_user.id, goal.id, body.week_start)}

    goal.status = "done" if goal.status != "done" else "active"
    db.commit()
    return {"done": goal.status == "done"}


@router.patch("/goals/day-item/toggle", response_model=GoalOut)
def toggle_goal_day_item(
    body: GoalDayItemToggleIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    goal = goals.get_own_goal(db, current_user.id, body.goal_id)
    day_done = None

    if body.stage_id is not None:
        # Этап ≠ цель: отметка этапа в дне переключает только сам этап и НЕ
        # завершает цель целиком, даже если это последний/единственный этап.
        # Завершение цели — отдельное явное действие (галочка цели или /goals).
        stage = goals.get_own_stage(db, current_user.id, goal.id, body.stage_id)
        stage.done = not bool(stage.done)
        db.commit()
    elif (goal.goal_type or "one_time") == "recurring":
        day_done = goals.toggle_checkin(db, current_user.id, goal.id, body.day)
    else:
        goal.status = "done" if goal.status != "done" else "active"
        db.commit()

    db.refresh(goal)
    if day_done is not None:
        goal.day_done = day_done
    return _goal_to_out(goal)


@router.get("/goals", response_model=list[GoalOut])
def list_goals(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return goals.list_goals(db, current_user)


@router.post("/goals", response_model=GoalOut)
def create_goal(
    body: GoalIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return goals.create_goal(db, current_user, body)


@router.patch("/goals/{goal_id}/focus", response_model=GoalOut)
def toggle_goal_focus(
    goal_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    goal = goals.get_own_goal(db, current_user.id, goal_id)
    goal.is_focus = not bool(goal.is_focus)
    db.commit()
    db.refresh(goal)
    return _goal_to_out(goal)


@router.patch("/goals/{goal_id}", response_model=GoalOut)
def update_goal(
    goal_id: int,
    body: GoalIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return goals.update_goal(db, current_user, goal_id, body)


@router.get("/goals/day/{day}", response_model=list[GoalOut])
def list_goals_for_day(
    day: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    target_day = parse_day(day)

    rows = (
        db.query(Goal)
        .options(selectinload(Goal.stages))
        .filter(
            Goal.user_id == current_user_row.id,
            Goal.status != "archived",
            Goal.status != "done",
        )
        .order_by(Goal.order_index.asc(), Goal.id.asc())
        .all()
    )

    checkins = goals.checkins_between(db, current_user_row.id, target_day, target_day)

    # Раньше здесь было focus-замыкание: если хоть одна цель «в фокусе» — день
    # возвращал ТОЛЬКО её, целиком, с бесполезной галочкой на всю цель. Убрано:
    # фокус — это про страницу «Цели», а в дне показываем то, что реально
    # актуально сегодня (этап на сегодня / чек-ин регулярной / дедлайн).
    result: list[GoalOut] = []

    for goal in rows:
        goal_row = cast(Any, goal)
        include_goal = False
        if goal_row.target_date is not None and target_day > goal_row.target_date:
            continue

        if (goal_row.goal_type or "one_time") == "recurring":
            include_goal = goals.repeats_on(goal_row, target_day)

        elif goal_row.target_date == target_day:
            include_goal = True

        elif any(
            getattr(stage, "planned_date", None) == target_day
            for stage in (goal_row.stages or [])
        ):
            include_goal = True

        if include_goal:
            setattr(goal_row, "day_done", checkins.get((goal_row.id, target_day), False))
            result.append(_goal_to_out(goal_row))

    return result

@router.delete("/goals/{goal_id}")
def delete_goal(
    goal_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    goals.delete_goal(db, current_user, goal_id)
    return {"ok": True}


@router.post("/goals/reorder")
def reorder_goals(
    body: GoalReorderIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    rows = (
        db.query(Goal)
        .filter(
            Goal.user_id == current_user_row.id,
            Goal.id.in_(body.ordered_ids),
        )
        .all()
    )

    if len(rows) != len(body.ordered_ids):
        raise HTTPException(404, "Some goals not found")

    row_map = {row.id: row for row in rows}
    for index, goal_id in enumerate(body.ordered_ids):
        row_map[goal_id].order_index = index

    db.commit()
    return {"ok": True}


@router.post("/goals/{goal_id}/stages", response_model=GoalOut)
def create_goal_stage(
    goal_id: int,
    body: GoalStageIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return goals.create_stage(db, current_user, goal_id, body)


@router.patch("/goals/{goal_id}/stages/{stage_id}", response_model=GoalOut)
def update_goal_stage(
    goal_id: int,
    stage_id: int,
    body: GoalStageIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return goals.update_stage(db, current_user, goal_id, stage_id, body)


@router.delete("/goals/{goal_id}/stages/{stage_id}", response_model=GoalOut)
def delete_goal_stage(
    goal_id: int,
    stage_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return goals.delete_stage(db, current_user, goal_id, stage_id)
