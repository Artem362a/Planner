from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from db import User
from dependencies import get_current_user, get_db
from schemas import *
from services import plan_templates
from services.day_plan import parse_day

router = APIRouter()


@router.get("/day-templates", response_model=list[DayTemplateOut])
def list_templates(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return plan_templates.list_day_templates(db, current_user)


@router.post("/day-templates", response_model=DayTemplateOut)
def create_template(
    body: DayTemplateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return plan_templates.create_day_template(db, current_user, body)


@router.patch("/day-templates/{template_id}", response_model=DayTemplateOut)
def patch_template(
    template_id: int,
    body: DayTemplatePatch,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return plan_templates.update_day_template(db, current_user, template_id, body)


@router.delete("/day-templates/{template_id}")
def delete_template(
    template_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    plan_templates.delete_day_template(db, current_user, template_id)
    return {"ok": True}


@router.post("/day-templates/{template_id}/apply/{day}", response_model=list[TaskOut])
def apply_template(
    template_id: int,
    day: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return plan_templates.apply_day_template(db, current_user, template_id, parse_day(day))


@router.get("/week-templates", response_model=list[WeekTemplateOut])
def list_week_templates(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return plan_templates.list_week_templates(db, current_user)


@router.post("/week-templates", response_model=WeekTemplateOut)
def create_week_template(
    body: WeekTemplateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return plan_templates.create_week_template(db, current_user, body)


@router.patch("/week-templates/{template_id}", response_model=WeekTemplateOut)
def patch_week_template(
    template_id: int,
    body: WeekTemplatePatch,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return plan_templates.update_week_template(db, current_user, template_id, body)


@router.delete("/week-templates/{template_id}")
def delete_week_template(
    template_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    plan_templates.delete_week_template(db, current_user, template_id)
    return {"ok": True}


@router.post("/week-templates/{template_id}/apply", response_model=list[WeekTaskOut])
def apply_week_template(
    template_id: int,
    body: WeekTemplateApplyIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return plan_templates.apply_week_template(db, current_user, template_id, body.week_start)
