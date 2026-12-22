from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from db import User
from dependencies import get_current_user, get_db
from schemas import DayNoteIn, DayNoteOut
from services import day_notes

router = APIRouter()


@router.get("/day-notes/{day}", response_model=DayNoteOut)
def get_day_note(
    day: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return day_notes.get_note(db, current_user, day)


@router.put("/day-notes/{day}", response_model=DayNoteOut)
def upsert_day_note(
    day: str,
    body: DayNoteIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return day_notes.save_note(db, current_user, day, body.text)
