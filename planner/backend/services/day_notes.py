"""Заметка к дню."""
from __future__ import annotations

from datetime import date
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from db import DayNote
from schedule_sync import lock_day_plan
from schemas import DayNoteOut


def _parse_date(day: str) -> date:
    try:
        return date.fromisoformat(day)
    except ValueError:
        raise HTTPException(400, "Invalid date format")


def _find_note(db: Session, user_id: int, day: date) -> DayNote | None:
    return db.query(DayNote).filter(DayNote.user_id == user_id, DayNote.day == day).first()


def get_note(db: Session, user: Any, day: str) -> DayNoteOut:
    parsed_day = _parse_date(day)
    note = _find_note(db, user.id, parsed_day)
    return DayNoteOut(day=parsed_day, text=note.text if note else "")


def save_note(db: Session, user: Any, day: str, text: str) -> DayNoteOut:
    parsed_day = _parse_date(day)
    lock_day_plan(db, user.id, parsed_day)
    note = _find_note(db, user.id, parsed_day)
    if note:
        note.text = text
    else:
        note = DayNote(user_id=user.id, day=parsed_day, text=text)
        db.add(note)
    db.commit()
    db.refresh(note)
    return DayNoteOut(day=parsed_day, text=note.text)
