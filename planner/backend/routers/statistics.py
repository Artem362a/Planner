from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from dependencies import get_current_user, get_db
from services import statistics

router = APIRouter()


@router.get("/statistics")
def get_statistics(
    period_days: int = Query(30, ge=7, le=365),
    start_date: date | None = Query(None),
    end_date: date | None = Query(None),
    all_time: bool = Query(False),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    return statistics.get_statistics(
        db, current_user, period_days, start_date, end_date, all_time
    )
