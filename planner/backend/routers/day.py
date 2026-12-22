from __future__ import annotations

from typing import List

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from db import User
from dependencies import get_current_user, get_db
# mcp_server and routers.templates still take the aliased helpers from this module.
from overdue import _clock_to_minutes  # noqa: F401
from schemas import *
from services import day_moves, day_plan, day_tasks, week_import
from services.day_plan import day_start_time as _day_start_for_limit  # noqa: F401
from services.day_plan import parse_day
from services.day_plan import validate_timeline_limit as _validate_day_timeline_limit  # noqa: F401

router = APIRouter()


@router.get("/day/{day}", response_model=List[TaskOut])
def get_day(
    day: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return day_tasks.list_tasks(db, current_user, parse_day(day))


@router.get("/day/{day}/settings")
def get_day_settings(
    day: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return day_plan.get_settings(db, current_user, parse_day(day))


@router.put("/day/{day}/settings")
def save_day_settings(
    day: str,
    body: DaySettingsIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return day_plan.save_settings(db, current_user, parse_day(day), body.start_time)


@router.post("/day/{day}/tasks", response_model=TaskOut)
def create_task(
    day: str,
    body: TaskIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return day_tasks.create_task(db, current_user, parse_day(day), body)


@router.patch("/day/{day}/tasks/{task_id}", response_model=TaskOut)
def update_task(
    day: str,
    task_id: int,
    body: TaskIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return day_tasks.update_task(db, current_user, parse_day(day), task_id, body)


@router.put("/day/{day}/tasks/{task_id}/volume", response_model=TaskOut)
def log_task_volume(
    day: str,
    task_id: int,
    body: VolumeLogIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Сколько сделано в этот день по объёмной задаче недели.

    Значение за день абсолютное (повторная отправка не удваивает прогресс).
    При достижении цели задача закрывается обычным каскадом.
    """
    return day_tasks.log_volume(db, current_user, parse_day(day), task_id, body.done)


@router.post("/day/{day}/reorder")
def reorder_day_tasks(
    day: str,
    body: DayTaskReorderIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    day_tasks.reorder_tasks(db, current_user, parse_day(day), body.ordered_ids)
    return {"ok": True}


@router.delete("/day/{day}/tasks/{task_id}")
def delete_task(
    day: str,
    task_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    day_tasks.delete_task(db, current_user, parse_day(day), task_id)
    return {"ok": True}


@router.get("/day-tasks/overdue", response_model=list[OverdueTaskOut])
def get_overdue_tasks(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return day_tasks.list_overdue(db, current_user)


@router.delete("/day-tasks/{task_id}/dismiss")
def dismiss_overdue_task(
    task_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    day_tasks.dismiss_overdue(db, current_user, task_id)
    return {"ok": True}


@router.post("/day/{day}/carry-over")
def carry_over_unfinished(
    day: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Перенести все незакрытые задачи дня на следующий день.

    Задачи со статусом «не выполнено» переезжают на day+1 (в конец списка),
    выполненные остаются на месте. Один коммит на всю пачку.
    """
    return day_moves.carry_over_unfinished(db, current_user, parse_day(day))


@router.post("/day-tasks/{task_id}/reschedule", response_model=TaskOut)
def reschedule_task(
    task_id: int,
    body: RescheduleIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return day_moves.reschedule_task(db, current_user, task_id, body.new_date)


@router.get("/week-import-candidates/{day}", response_model=list[WeekImportCandidateOut])
def get_week_import_candidates(
    day: str,
    days_ahead: int = 2,
    days_back: int = 7,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return week_import.list_candidates(db, current_user, parse_day(day), days_ahead, days_back)


@router.post("/day/import-week-tasks", response_model=list[TaskOut])
def import_week_tasks_to_days(
    body: ImportWeekTasksIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return week_import.import_tasks(db, current_user, body.target_day, body.items)
