from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from db import User
from dependencies import get_current_developer, get_current_user, get_db
from schemas import *
from services import notifications, reminders

router = APIRouter()


@router.get("/notifications/users", response_model=list[UserShortOut])
def list_users_for_notifications(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_developer),
):
    return notifications.list_users(db)


@router.get("/notifications/unread-count", response_model=NotificationCountOut)
def get_unread_notifications_count(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return NotificationCountOut(unread_count=notifications.count_unread(db, current_user))


@router.patch("/notifications/{notification_id}/read", response_model=MessageOut)
def mark_notification_as_read(
    notification_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    notifications.mark_read(db, current_user, notification_id)
    return MessageOut(message="Notification marked as read")


@router.patch("/notifications/read-all", response_model=MessageOut)
def mark_all_notifications_as_read(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    notifications.mark_all_read(db, current_user)
    return MessageOut(message="All notifications marked as read")


@router.post("/notifications/send", response_model=MessageOut)
def send_notification(
    body: NotificationCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_developer),
):
    notifications.send(db, current_user, body)
    return MessageOut(message="Notification sent")


@router.post("/notifications/overdue-reminder")
def create_overdue_reminder(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Создаёт или обновляет сегодняшнее уведомление о просроченных задачах."""
    return notifications.remind_about_overdue(db, current_user)


@router.delete("/notifications/{notification_id}", response_model=MessageOut)
def delete_notification(
    notification_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    notifications.delete_received(db, current_user, notification_id)
    return MessageOut(message="Notification deleted")


# ---------------------------------------------------------------- reminders


@router.get("/reminders", response_model=list[ReminderOut])
def list_reminders(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Ожидающие (ещё не отправленные) напоминания пользователя."""
    return reminders.list_pending(db, current_user)


@router.post("/reminders", response_model=ReminderOut)
def create_reminder(
    body: ReminderIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return reminders.create_reminder(db, current_user, body)


@router.post("/reminders/{reminder_id}/snooze", response_model=ReminderOut)
def snooze_reminder(
    reminder_id: int,
    body: ReminderSnoozeIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Отложить напоминание на `minutes` минут.

    База отсчёта — max(сейчас, remind_at): уже сработавшее откладывается
    «от сейчас», ещё не сработавшее — переносится позже запланированного.
    Сброс `sent` возвращает сработавшее напоминание в очередь доставки.
    """
    row = reminders.snooze(db, current_user, reminder_id, body.minutes)
    return reminders.reminder_to_out(row)


@router.post("/reminders/{reminder_id}/ack", response_model=ReminderOut)
def ack_reminder(
    reminder_id: int,
    body: ReminderAckIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Ответ на сработавшее напоминание: «сделано» или «прочитано».

    Оба ответа останавливают повторную доставку. «Сделано» у напоминания-от-задачи
    дополнительно отмечает задачу выполненной. Повторяющееся напоминание после
    любого ответа перепланируется на следующее срабатывание.
    """
    row = reminders.ack(db, current_user, reminder_id, body.status)
    return reminders.reminder_to_out(row)


@router.delete("/reminders/{reminder_id}", response_model=MessageOut)
def delete_reminder(
    reminder_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    reminders.delete_reminder(db, current_user, reminder_id)
    return MessageOut(message="Reminder deleted")


@router.get("/notifications", response_model=list[NotificationOut])
def list_my_notifications(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return notifications.list_notifications(db, current_user)
