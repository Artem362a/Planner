from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from db import User
from dependencies import get_current_user, get_db
from schemas import *
from services import week_moves, week_tasks

router = APIRouter()


@router.get("/week-tasks", response_model=list[WeekTaskOut])
def api_list_week_tasks(
    week_start: date,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return week_tasks.list_week(db, current_user, week_start)


@router.get("/week-tasks/important", response_model=list[WeekTaskOut])
def api_list_important_week_tasks(
    week_start: date,
    fallback_to_pending: bool = False,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return week_tasks.list_important(db, current_user, week_start, fallback_to_pending)


@router.put("/week-tasks/{task_id}/week-status", response_model=WeekTaskOut)
def api_set_week_task_week_status(
    task_id: int,
    body: WeekTaskWeekStatusIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Чекбокс recurring-задачи в плане недели: выполнить/снять сразу все её
    дни в пределах недели. Статус самой WeekTask не трогаем — для recurring
    он означает «повтор остановлен», а не «неделя закрыта»."""
    return week_tasks.set_week_status(db, current_user, task_id, body.week_start, body.status)


@router.put("/week-tasks/{task_id}/day-status", response_model=WeekTaskOut)
def api_set_week_task_day_status(
    task_id: int,
    body: WeekTaskDayStatusIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Выполнить/снять один день повторяющейся задачи."""
    return week_tasks.set_day_status(db, current_user, task_id, body.day, body.status)


@router.put("/week-tasks/{task_id}/status", response_model=WeekTaskOut)
def api_set_week_task_status(
    task_id: int,
    body: WeekTaskStatusIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """То же, что PATCH с новым статусом, но без остальных полей клиента."""
    return week_tasks.set_status(db, current_user, task_id, body.status, body.week_start)


@router.put("/week-tasks/{task_id}/dates", response_model=WeekTaskOut)
def api_move_week_task(
    task_id: int,
    body: WeekTaskDatesIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Сдвинуть обычную или объёмную задачу либо потянуть её за край."""
    return week_moves.move_dates(db, current_user, task_id, body)


@router.put("/week-tasks/{task_id}/move-day", response_model=WeekTaskOut)
def api_move_week_task_day(
    task_id: int,
    body: WeekTaskMoveDayIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Перенести один день повторяющейся задачи внутри её недели."""
    return week_moves.move_day(db, current_user, task_id, body)


@router.put("/week-tasks/{task_id}/repeat-days", response_model=WeekTaskOut)
def api_change_week_task_repeat_days(
    task_id: int,
    body: WeekTaskRepeatDaysIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Добавить и убрать дни повтора внутри недели задачи (полосу потянули за край)."""
    return week_moves.change_repeat_days(db, current_user, task_id, body)


@router.post("/week-tasks/reorder")
def api_reorder_week_tasks(
    body: WeekTaskReorderIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    week_tasks.reorder_tasks(db, current_user, body.ordered_ids)
    return {"ok": True}


@router.post("/week-tasks", response_model=WeekTaskOut)
def api_create_week_task(
    body: WeekTaskIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return week_tasks.create_task(db, current_user, body)


@router.patch("/week-tasks/{task_id}", response_model=WeekTaskOut)
def api_update_week_task(
    task_id: int,
    body: WeekTaskIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return week_tasks.update_task(db, current_user, task_id, body)


@router.delete("/week-tasks/{task_id}")
def api_delete_week_task(
    task_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    week_tasks.delete_task(db, current_user, task_id)
    return {"ok": True}


@router.put("/week-tasks/{task_id}/volume", response_model=WeekTaskOut)
def api_log_week_task_volume(
    task_id: int,
    body: WeekTaskVolumeIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Сколько сделано в день body.day по объёмной задаче — прямо из плана недели.

    Если дневного экземпляра на этот день нет (например, его убрали из плана),
    он создаётся. Значение за день абсолютное, как и в плане дня.
    """
    return week_tasks.log_volume(db, current_user, task_id, body.day, body.done)
