from __future__ import annotations

from datetime import date, timedelta
from typing import Any, cast

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session, selectinload

from db import (
    Goal,
    GoalCheckin,
    GoalStage,
    User,
)
from dependencies import get_current_user, get_db
from schedule_sync import lock_user_plan
from schemas import *
from serializers import *

router = APIRouter()


def _validate_goal_date(value: date | None) -> None:
    if value is not None and value.year < 1900:
        raise HTTPException(400, "Укажите год от 1900 до 9999. Проверьте, что год введён полностью.")


def _sync_goal_status_with_stages(goal: Any) -> None:
    # Callers hold lock_user_plan: of two changes at once, neither would count the other.
    # An archived goal leaves the archive only by an explicit status change.
    if goal.status != "archived":
        _sync_goal_status(goal)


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

    # Из старых дублей в словарь попадает отметка с меньшим id: её же меняет переключатель.
    checkins = (
        db.query(GoalCheckin)
        .filter(
            GoalCheckin.user_id == current_user_row.id,
            GoalCheckin.check_date == week_start,
        )
        .order_by(GoalCheckin.id.desc())
        .all()
    )
    checkins_by_goal_id = {
        cast(Any, row).goal_id: bool(cast(Any, row).done) for row in checkins
    }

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
                    done=checkins_by_goal_id.get(goal_row.id, False),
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

    # Чек-ины регулярных целей за все дни недели — чтобы знать done по каждой дате.
    checkins = (
        db.query(GoalCheckin)
        .filter(
            GoalCheckin.user_id == current_user_row.id,
            GoalCheckin.check_date >= week_start,
            GoalCheckin.check_date <= week_end,
        )
        .order_by(GoalCheckin.id.desc())
        .all()
    )
    checkin_done = {
        (cast(Any, c).goal_id, cast(Any, c).check_date): bool(cast(Any, c).done)
        for c in checkins
    }

    result: list[GoalWeekRowOut] = []

    for goal in rows:
        goal_row = cast(Any, goal)
        goal_type = goal_row.goal_type or "one_time"
        target_date = getattr(goal_row, "target_date", None)
        markers: list[GoalWeekMarkerOut] = []

        if goal_type == "recurring":
            cursor = week_start
            while cursor <= week_end:
                hits = (
                    goal_row.repeat_unit == "day"
                    or (goal_row.repeat_unit == "week" and cursor.weekday() == 0)
                    or (goal_row.repeat_unit == "month" and cursor.day == 1)
                )
                within = target_date is None or cursor <= target_date
                if hits and within:
                    markers.append(
                        GoalWeekMarkerOut(
                            date=cursor,
                            kind="recurring",
                            stage_id=None,
                            title=goal_row.title,
                            done=checkin_done.get((goal_row.id, cursor), False),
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
    current_user_row = cast(Any, current_user)

    goal = (
        db.query(Goal)
        .filter(
            Goal.id == body.goal_id,
            Goal.user_id == current_user_row.id,
        )
        .first()
    )
    if goal is None:
        raise HTTPException(status_code=404, detail="Goal not found")

    goal_row = cast(Any, goal)

    if body.kind == "stage":
        if body.stage_id is None:
            raise HTTPException(status_code=400, detail="Stage id is required")

        lock_user_plan(db, current_user_row.id)
        stage = (
            db.query(GoalStage)
            .filter(
                GoalStage.id == body.stage_id,
                GoalStage.goal_id == goal_row.id,
            )
            .first()
        )
        if stage is None:
            raise HTTPException(status_code=404, detail="Goal stage not found")

        stage_row = cast(Any, stage)
        stage_row.done = not bool(stage_row.done)
        db.flush()
        db.refresh(goal_row)
        _sync_goal_status_with_stages(goal_row)
        db.commit()

        return {"done": bool(stage_row.done)}

    if (goal_row.goal_type or "one_time") == "recurring":
        lock_user_plan(db, current_user_row.id)
        checkin = (
            db.query(GoalCheckin)
            .filter(
                GoalCheckin.goal_id == goal_row.id,
                GoalCheckin.user_id == current_user_row.id,
                GoalCheckin.check_date == body.week_start,
            )
            .order_by(GoalCheckin.id.asc())
            .first()
        )

        if checkin is None:
            checkin = GoalCheckin(
                goal_id=goal_row.id,
                user_id=current_user_row.id,
                check_date=body.week_start,
                done=True,
            )
            db.add(checkin)
            done = True
        else:
            checkin_row = cast(Any, checkin)
            checkin_row.done = not bool(checkin_row.done)
            done = bool(checkin_row.done)

        db.commit()
        return {"done": done}

    goal_row.status = "done" if goal_row.status != "done" else "active"
    db.commit()

    return {"done": goal_row.status == "done"}


@router.patch("/goals/day-item/toggle", response_model=GoalOut)
def toggle_goal_day_item(
    body: GoalDayItemToggleIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    goal = (
        db.query(Goal)
        .filter(
            Goal.id == body.goal_id,
            Goal.user_id == current_user_row.id,
        )
        .first()
    )
    if goal is None:
        raise HTTPException(status_code=404, detail="Goal not found")

    goal_row = cast(Any, goal)

    if body.stage_id is not None:
        stage = (
            db.query(GoalStage)
            .filter(
                GoalStage.id == body.stage_id,
                GoalStage.goal_id == goal_row.id,
            )
            .first()
        )
        if stage is None:
            raise HTTPException(status_code=404, detail="Goal stage not found")

        stage_row = cast(Any, stage)
        stage_row.done = not bool(stage_row.done)

        # Этап ≠ цель: отметка этапа в дне переключает только сам этап и НЕ
        # завершает цель целиком, даже если это последний/единственный этап.
        # Завершение цели — отдельное явное действие (галочка цели или /goals).
        db.commit()
        db.refresh(goal_row)

        return _goal_to_out(goal_row)

    if (goal_row.goal_type or "one_time") == "recurring":
        lock_user_plan(db, current_user_row.id)
        checkin = (
            db.query(GoalCheckin)
            .filter(
                GoalCheckin.goal_id == goal_row.id,
                GoalCheckin.user_id == current_user_row.id,
                GoalCheckin.check_date == body.day,
            )
            .order_by(GoalCheckin.id.asc())
            .first()
        )

        if checkin is None:
            checkin = GoalCheckin(
                goal_id=goal_row.id,
                user_id=current_user_row.id,
                check_date=body.day,
                done=True,
            )
            db.add(checkin)
        else:
            checkin_row = cast(Any, checkin)
            checkin_row.done = not bool(checkin_row.done)

        db.commit()
        db.refresh(goal_row)
        setattr(goal_row, "day_done", bool(cast(Any, checkin).done))

        return _goal_to_out(goal_row)

    goal_row.status = "done" if goal_row.status != "done" else "active"
    db.commit()
    db.refresh(goal_row)

    return _goal_to_out(goal_row)

@router.get("/goals", response_model=list[GoalOut])
def list_goals(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    rows = (
        db.query(Goal)
        .options(selectinload(Goal.stages))
        .filter(Goal.user_id == current_user_row.id)
        .order_by(Goal.order_index.asc(), Goal.id.asc())
        .all()
    )

    return [_goal_to_out(row) for row in rows]


@router.post("/goals", response_model=GoalOut)
def create_goal(
    body: GoalIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    title = body.title.strip()
    if not title:
        raise HTTPException(status_code=400, detail="Goal title is required")

    if body.goal_type == "one_time" and body.target_date is None:
        raise HTTPException(status_code=400, detail="Target date is required for one-time goal")

    if body.goal_type == "recurring" and not body.repeat_unit:
        raise HTTPException(status_code=400, detail="Repeat unit is required for recurring goal")

    if body.goal_type == "recurring" and body.target_date is None:
        raise HTTPException(status_code=400, detail="Target date is required for recurring goal")

    _validate_goal_date(body.target_date)

    max_order = (
        db.query(func.max(Goal.order_index))
        .filter(Goal.user_id == current_user_row.id)
        .scalar()
    )
    next_order = (max_order if max_order is not None else -1) + 1

    row = Goal(
        user_id=current_user_row.id,
        title=title,
        description=(body.description or "").strip() or None,
        color=body.color,
        status=body.status,
        goal_type=body.goal_type,
        target_date=body.target_date,
        repeat_unit=body.repeat_unit if body.goal_type == "recurring" else None,
        has_stages=body.has_stages,
        schedule_mode=body.schedule_mode if body.has_stages else None,
        category_key=body.category_key or None,
        order_index=next_order,
    )
    db.add(row)
    db.commit()
    db.refresh(row)

    return _goal_to_out(row)


@router.patch("/goals/{goal_id}/focus", response_model=GoalOut)
def toggle_goal_focus(
    goal_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    row = (
        db.query(Goal)
        .filter(Goal.id == goal_id, Goal.user_id == current_user_row.id)
        .first()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Goal not found")

    row.is_focus = not bool(getattr(row, "is_focus", False))
    db.commit()
    db.refresh(row)
    return _goal_to_out(cast(Any, row))


@router.patch("/goals/{goal_id}", response_model=GoalOut)
def update_goal(
    goal_id: int,
    body: GoalIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    row = (
        db.query(Goal)
        .filter(
            Goal.id == goal_id,
            Goal.user_id == current_user_row.id,
        )
        .first()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Goal not found")

    title = body.title.strip()
    if not title:
        raise HTTPException(status_code=400, detail="Goal title is required")

    if body.target_date != row.target_date:
        _validate_goal_date(body.target_date)

    row.title = title
    row.description = (body.description or "").strip() or None
    row.color = body.color or "#7ECF8A"
    row.status = body.status or "active"
    row.goal_type = body.goal_type or "one_time"
    row.has_stages = bool(body.has_stages)
    row.schedule_mode = body.schedule_mode if row.has_stages else None
    row.category_key = body.category_key or None

    if row.goal_type == "recurring":
        row.repeat_unit = body.repeat_unit or "day"
        row.target_date = body.target_date
    else:
        row.repeat_unit = None
        row.target_date = body.target_date

    db.commit()
    db.refresh(row)

    return _goal_to_out(row)

@router.get("/goals/day/{day}", response_model=list[GoalOut])
def list_goals_for_day(
    day: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    try:
        target_day = date.fromisoformat(day)
    except ValueError:
        raise HTTPException(status_code=400, detail="Bad date format, use YYYY-MM-DD")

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

    checkins = (
        db.query(GoalCheckin)
        .filter(
            GoalCheckin.user_id == current_user_row.id,
            GoalCheckin.check_date == target_day,
        )
        .order_by(GoalCheckin.id.desc())
        .all()
    )
    checkins_by_goal_id = {cast(Any, row).goal_id: bool(cast(Any, row).done) for row in checkins}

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
            if goal_row.repeat_unit == "day":
                include_goal = True
            elif goal_row.repeat_unit == "week" and target_day.weekday() == 0:
                include_goal = True
            elif goal_row.repeat_unit == "month" and target_day.day == 1:
                include_goal = True

        elif goal_row.target_date == target_day:
            include_goal = True

        elif any(
            getattr(stage, "planned_date", None) == target_day
            for stage in (goal_row.stages or [])
        ):
            include_goal = True

        if include_goal:
            setattr(goal_row, "day_done", checkins_by_goal_id.get(goal_row.id, False))
            result.append(_goal_to_out(goal_row))

    return result

@router.delete("/goals/{goal_id}")
def delete_goal(
    goal_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    row = (
        db.query(Goal)
        .filter(
            Goal.id == goal_id,
            Goal.user_id == current_user_row.id,
        )
        .first()
    )
    if row is None:
        raise HTTPException(404, "Goal not found")

    db.query(GoalCheckin).filter(GoalCheckin.goal_id == goal_id).delete(synchronize_session=False)
    db.delete(row)
    db.commit()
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
    current_user_row = cast(Any, current_user)

    lock_user_plan(db, current_user_row.id)
    goal = (
        db.query(Goal)
        .filter(
            Goal.id == goal_id,
            Goal.user_id == current_user_row.id,
        )
        .first()
    )
    if goal is None:
        raise HTTPException(404, "Goal not found")

    _validate_goal_date(body.planned_date)

    if body.order_index is not None:
        next_order = body.order_index
    else:
        max_order = (
            db.query(func.max(GoalStage.order_index))
            .filter(GoalStage.goal_id == goal_id)
            .scalar()
        )
        next_order = (max_order if max_order is not None else -1) + 1

    stage = GoalStage(
    goal_id=goal_id,
    title=body.title.strip(),
    done=body.done,
    planned_date=body.planned_date,
    order_index=next_order,
    )
    db.add(stage)
    db.flush()

    db.refresh(goal)
    _sync_goal_status_with_stages(goal)

    db.commit()
    db.refresh(goal)

    return _goal_to_out(goal)


@router.patch("/goals/{goal_id}/stages/{stage_id}", response_model=GoalOut)
def update_goal_stage(
    goal_id: int,
    stage_id: int,
    body: GoalStageIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    lock_user_plan(db, current_user_row.id)
    goal = (
        db.query(Goal)
        .filter(
            Goal.id == goal_id,
            Goal.user_id == current_user_row.id,
        )
        .first()
    )
    if goal is None:
        raise HTTPException(404, "Goal not found")

    stage = (
        db.query(GoalStage)
        .join(Goal, Goal.id == GoalStage.goal_id)
        .filter(
            GoalStage.id == stage_id,
            GoalStage.goal_id == goal_id,
            Goal.user_id == current_user_row.id,
        )
        .first()
    )
    if stage is None:
        raise HTTPException(404, "Goal stage not found")

    if body.planned_date != stage.planned_date:
        _validate_goal_date(body.planned_date)

    done_changed = bool(stage.done) != body.done
    stage.title = body.title.strip()
    stage.done = body.done
    stage.planned_date = body.planned_date
    if body.order_index is not None:
        stage.order_index = body.order_index

    db.flush()
    db.refresh(goal)
    if done_changed:
        # Other edits must not reopen a goal closed by hand with unfinished stages.
        _sync_goal_status_with_stages(goal)

    db.commit()
    db.refresh(goal)

    return _goal_to_out(goal)


@router.delete("/goals/{goal_id}/stages/{stage_id}", response_model=GoalOut)
def delete_goal_stage(
    goal_id: int,
    stage_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user_row = cast(Any, current_user)

    lock_user_plan(db, current_user_row.id)
    goal = (
        db.query(Goal)
        .filter(
            Goal.id == goal_id,
            Goal.user_id == current_user_row.id,
        )
        .first()
    )
    if goal is None:
        raise HTTPException(404, "Goal not found")

    stage = (
        db.query(GoalStage)
        .join(Goal, Goal.id == GoalStage.goal_id)
        .filter(
            GoalStage.id == stage_id,
            GoalStage.goal_id == goal_id,
            Goal.user_id == current_user_row.id,
        )
        .first()
    )
    if stage is None:
        raise HTTPException(404, "Goal stage not found")

    db.delete(stage)
    db.flush()

    db.refresh(goal)
    _sync_goal_status_with_stages(goal)

    db.commit()
    db.refresh(goal)

    return _goal_to_out(goal)
