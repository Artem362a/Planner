"""Цели и этапы: список, правка, повторы и отметки за день."""
from __future__ import annotations

from datetime import date
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session, selectinload

from db import Goal, GoalCheckin, GoalStage
from schedule_sync import lock_user_plan
from schemas import GoalIn, GoalOut, GoalStageIn
from serializers import _goal_to_out, _sync_goal_status


def get_own_goal(db: Session, user_id: int, goal_id: int) -> Any:
    goal = db.query(Goal).filter(Goal.id == goal_id, Goal.user_id == user_id).first()
    if goal is None:
        raise HTTPException(404, "Goal not found")
    return goal


def get_own_stage(db: Session, user_id: int, goal_id: int, stage_id: int) -> Any:
    stage = (
        db.query(GoalStage)
        .join(Goal, Goal.id == GoalStage.goal_id)
        .filter(
            GoalStage.id == stage_id,
            GoalStage.goal_id == goal_id,
            Goal.user_id == user_id,
        )
        .first()
    )
    if stage is None:
        raise HTTPException(404, "Goal stage not found")
    return stage


def repeats_on(goal: Any, day: date) -> bool:
    """Нужно ли отметить регулярную цель в этот день: недельную — по
    понедельникам, месячную — первого числа, и не позже срока цели."""
    if goal.target_date is not None and day > goal.target_date:
        return False
    return (
        goal.repeat_unit == "day"
        or (goal.repeat_unit == "week" and day.weekday() == 0)
        or (goal.repeat_unit == "month" and day.day == 1)
    )


def checkins_between(db: Session, user_id: int, first: date, last: date) -> dict[tuple[int, date], bool]:
    """Отметки регулярных целей за период по паре (цель, день).

    Из старых дублей в словарь попадает отметка с меньшим id: её же меняет
    переключатель.
    """
    rows: list[Any] = (
        db.query(GoalCheckin)
        .filter(
            GoalCheckin.user_id == user_id,
            GoalCheckin.check_date >= first,
            GoalCheckin.check_date <= last,
        )
        .order_by(GoalCheckin.id.desc())
        .all()
    )
    return {(row.goal_id, row.check_date): bool(row.done) for row in rows}


def toggle_checkin(db: Session, user_id: int, goal_id: int, day: date) -> bool:
    """Переключить отметку регулярной цели за день, вернуть новое значение."""
    lock_user_plan(db, user_id)
    checkin: Any = (
        db.query(GoalCheckin)
        .filter(
            GoalCheckin.goal_id == goal_id,
            GoalCheckin.user_id == user_id,
            GoalCheckin.check_date == day,
        )
        .order_by(GoalCheckin.id.asc())
        .first()
    )
    if checkin is None:
        checkin = GoalCheckin(goal_id=goal_id, user_id=user_id, check_date=day, done=True)
        db.add(checkin)
    else:
        checkin.done = not bool(checkin.done)
    done = bool(checkin.done)
    db.commit()
    return done


def sync_status_with_stages(goal: Any) -> None:
    # Callers hold lock_user_plan: of two changes at once, neither would count the other.
    # An archived goal leaves the archive only by an explicit status change.
    if goal.status != "archived":
        _sync_goal_status(goal)


def _validate_date(value: date | None) -> None:
    if value is not None and value.year < 1900:
        raise HTTPException(400, "Укажите год от 1900 до 9999. Проверьте, что год введён полностью.")


def list_goals(db: Session, user: Any) -> list[GoalOut]:
    rows = (
        db.query(Goal)
        .options(selectinload(Goal.stages))
        .filter(Goal.user_id == user.id)
        .order_by(Goal.order_index.asc(), Goal.id.asc())
        .all()
    )
    return [_goal_to_out(row) for row in rows]


def create_goal(db: Session, user: Any, body: GoalIn) -> GoalOut:
    title = body.title.strip()
    if not title:
        raise HTTPException(400, "Goal title is required")
    if body.goal_type == "one_time" and body.target_date is None:
        raise HTTPException(400, "Target date is required for one-time goal")
    if body.goal_type == "recurring" and not body.repeat_unit:
        raise HTTPException(400, "Repeat unit is required for recurring goal")
    if body.goal_type == "recurring" and body.target_date is None:
        raise HTTPException(400, "Target date is required for recurring goal")
    _validate_date(body.target_date)

    last_order = db.query(func.max(Goal.order_index)).filter(Goal.user_id == user.id).scalar()
    goal = Goal(
        user_id=user.id,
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
        order_index=(last_order if last_order is not None else -1) + 1,
    )
    db.add(goal)
    db.commit()
    db.refresh(goal)
    return _goal_to_out(goal)


def update_goal(db: Session, user: Any, goal_id: int, body: GoalIn) -> GoalOut:
    goal = get_own_goal(db, user.id, goal_id)
    title = body.title.strip()
    if not title:
        raise HTTPException(400, "Goal title is required")
    if body.target_date != goal.target_date:
        _validate_date(body.target_date)

    goal.title = title
    goal.description = (body.description or "").strip() or None
    goal.color = body.color or "#7ECF8A"
    goal.status = body.status or "active"
    goal.goal_type = body.goal_type or "one_time"
    goal.has_stages = bool(body.has_stages)
    goal.schedule_mode = body.schedule_mode if goal.has_stages else None
    goal.category_key = body.category_key or None
    goal.repeat_unit = (body.repeat_unit or "day") if goal.goal_type == "recurring" else None
    goal.target_date = body.target_date

    db.commit()
    db.refresh(goal)
    return _goal_to_out(goal)


def delete_goal(db: Session, user: Any, goal_id: int) -> None:
    goal = get_own_goal(db, user.id, goal_id)
    db.query(GoalCheckin).filter(GoalCheckin.goal_id == goal_id).delete(synchronize_session=False)
    db.delete(goal)
    db.commit()


def _save_stages(db: Session, goal: Any, *, sync_status: bool = True) -> GoalOut:
    db.flush()
    db.refresh(goal)
    if sync_status:
        sync_status_with_stages(goal)
    db.commit()
    db.refresh(goal)
    return _goal_to_out(goal)


def create_stage(db: Session, user: Any, goal_id: int, body: GoalStageIn) -> GoalOut:
    lock_user_plan(db, user.id)
    goal = get_own_goal(db, user.id, goal_id)
    _validate_date(body.planned_date)

    order_index = body.order_index
    if order_index is None:
        last_order = (
            db.query(func.max(GoalStage.order_index)).filter(GoalStage.goal_id == goal_id).scalar()
        )
        order_index = (last_order if last_order is not None else -1) + 1

    db.add(GoalStage(
        goal_id=goal_id,
        title=body.title.strip(),
        done=body.done,
        planned_date=body.planned_date,
        order_index=order_index,
    ))
    return _save_stages(db, goal)


def update_stage(
    db: Session, user: Any, goal_id: int, stage_id: int, body: GoalStageIn
) -> GoalOut:
    lock_user_plan(db, user.id)
    goal = get_own_goal(db, user.id, goal_id)
    stage = get_own_stage(db, user.id, goal_id, stage_id)
    if body.planned_date != stage.planned_date:
        _validate_date(body.planned_date)

    done_changed = bool(stage.done) != body.done
    stage.title = body.title.strip()
    stage.done = body.done
    stage.planned_date = body.planned_date
    if body.order_index is not None:
        stage.order_index = body.order_index
    # Other edits must not reopen a goal closed by hand with unfinished stages.
    return _save_stages(db, goal, sync_status=done_changed)


def delete_stage(db: Session, user: Any, goal_id: int, stage_id: int) -> GoalOut:
    lock_user_plan(db, user.id)
    goal = get_own_goal(db, user.id, goal_id)
    db.delete(get_own_stage(db, user.id, goal_id, stage_id))
    return _save_stages(db, goal)
