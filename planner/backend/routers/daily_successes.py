from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.orm import Session

from db import User
from dependencies import get_current_user, get_db
from services import daily_successes
from services.daily_successes import DailySuccessIn

router = APIRouter(prefix="/daily-successes", tags=["daily successes"])


def enabled_user(user: User = Depends(get_current_user)):
    return daily_successes.require_enabled(user)


@router.get("/summary")
def summarize_successes(
    start_date: date | None = None,
    end_date: date | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(enabled_user),
):
    return daily_successes.summarize_successes(db, user, start_date, end_date)


@router.get("")
def list_successes(
    start_date: date | None = None,
    end_date: date | None = None,
    category_id: int | None = Query(None, gt=0),
    category_ids: list[Annotated[int, Field(gt=0)]] | None = Query(None, max_length=100),
    uncategorized: bool = False,
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=100),
    db: Session = Depends(get_db),
    user: User = Depends(enabled_user),
):
    return daily_successes.list_successes(
        db, user, start_date=start_date, end_date=end_date, category_id=category_id,
        category_ids=category_ids, uncategorized=uncategorized, offset=offset, limit=limit,
    )


@router.post("", status_code=201)
def create_success(body: DailySuccessIn, db: Session = Depends(get_db), user: User = Depends(enabled_user)):
    return daily_successes.create_success(db, user, body)


@router.put("/{success_id}")
def update_success(success_id: int, body: DailySuccessIn, db: Session = Depends(get_db), user: User = Depends(enabled_user)):
    return daily_successes.update_success(db, user, success_id, body)


@router.delete("/{success_id}")
def delete_success(success_id: int, db: Session = Depends(get_db), user: User = Depends(enabled_user)):
    daily_successes.delete_success(db, user, success_id)
    return {"ok": True}
