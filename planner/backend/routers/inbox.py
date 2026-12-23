from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from dependencies import get_current_user, get_db
from schemas import (
    InboxAssignDayIn,
    InboxAssignWeekIn,
    InboxTaskIn,
    InboxTaskOut,
    InboxTaskUpdateIn,
    TaskOut,
    WeekTaskOut,
)
from services import inbox_tasks

router = APIRouter()


@router.get("/inbox", response_model=list[InboxTaskOut])
def list_inbox(
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    return inbox_tasks.list_inbox(db, current_user)


@router.post("/inbox", response_model=InboxTaskOut)
def create_inbox_task(
    body: InboxTaskIn,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    return inbox_tasks.create_inbox_task(db, current_user, body)


@router.patch("/inbox/{task_id}", response_model=InboxTaskOut)
def update_inbox_task(
    task_id: int,
    body: InboxTaskUpdateIn,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    return inbox_tasks.update_inbox_task(db, current_user, task_id, body)


@router.delete("/inbox/{task_id}")
def delete_inbox_task(
    task_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    inbox_tasks.delete_inbox_task(db, current_user, task_id)
    return {"ok": True}


@router.post("/inbox/{task_id}/assign-day", response_model=TaskOut)
def assign_inbox_to_day(
    task_id: int,
    body: InboxAssignDayIn,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    return inbox_tasks.assign_to_day(db, current_user, task_id, body.day)


@router.post("/inbox/{task_id}/assign-week", response_model=WeekTaskOut)
def assign_inbox_to_week(
    task_id: int,
    body: InboxAssignWeekIn,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    return inbox_tasks.assign_to_week(db, current_user, task_id, body.week_start)
