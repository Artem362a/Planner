"""Нижнее меню и инлайн-кнопки."""

from __future__ import annotations

from datetime import date, timedelta

from telebot import types

from planner_bot.message_text import RU_WD
from planner_bot.plan import today_tasks
from planner_bot.reminders import active_reminders

# Telegram принимает до 100 инлайн-кнопок.
KEYBOARD_LIMIT = 100

# Постоянная нижняя панель (как «нативное» меню приложения).
BTN_TODAY = "🗓 Сегодня"
BTN_INBOX = "📥 Входящие"
BTN_DAY = "➕ В день"
BTN_WEEK = "📅 В неделю"
BTN_REMIND = "⏰ Напоминание"
BTN_HELP = "❓ Помощь"
MAIN_LABELS = {BTN_TODAY, BTN_INBOX, BTN_DAY, BTN_WEEK, BTN_REMIND, BTN_HELP}


def main_reply_kb() -> types.ReplyKeyboardMarkup:
    kb = types.ReplyKeyboardMarkup(resize_keyboard=True)
    kb.row(BTN_TODAY, BTN_INBOX)
    kb.row(BTN_DAY, BTN_WEEK)
    kb.row(BTN_REMIND, BTN_HELP)
    return kb


def today_keyboard(user_id: int, day: date) -> types.InlineKeyboardMarkup | None:
    """Кнопка статуса на каждую задачу дня. В кнопке — итоговый статус, а не
    «переключить»: сообщение могло устареть."""
    tasks = today_tasks(user_id, day)
    if not tasks:
        return None
    kb = types.InlineKeyboardMarkup()
    for t in tasks[:KEYBOARD_LIMIT]:
        mark = "✅" if t.status == 1 else "▫️"
        label = f"{mark} {t.title}"
        if len(label) > 40:
            label = label[:39] + "…"
        target = 0 if t.status == 1 else 1
        kb.add(types.InlineKeyboardButton(label, callback_data=f"tgl:{t.id}:{target}"))
    return kb


def capture_keyboard() -> types.InlineKeyboardMarkup:
    kb = types.InlineKeyboardMarkup()
    kb.add(
        types.InlineKeyboardButton("📥 Во входящие", callback_data="cap:in"),
        types.InlineKeyboardButton("🗓 В план дня", callback_data="cap:day"),
    )
    return kb


def _menu_keyboard() -> types.InlineKeyboardMarkup:
    kb = types.InlineKeyboardMarkup()
    kb.add(types.InlineKeyboardButton("🗓 План на сегодня", callback_data="menu:today"))
    kb.add(types.InlineKeyboardButton("➕ Задача в план дня", callback_data="menu:add"))
    kb.add(types.InlineKeyboardButton("📥 Во «Входящие»", callback_data="menu:inbox"))
    kb.add(types.InlineKeyboardButton("❓ Помощь", callback_data="menu:help"))
    return kb


def day_picker_kb() -> types.InlineKeyboardMarkup:
    """Инлайн-выбор дня: ближайшие 7 дней."""
    kb = types.InlineKeyboardMarkup()
    today = date.today()
    row = []
    for offset in range(7):
        d = today + timedelta(days=offset)
        if offset == 0:
            label = "Сегодня"
        elif offset == 1:
            label = "Завтра"
        else:
            label = f"{RU_WD[d.weekday()]} {d.day:02d}.{d.month:02d}"
        row.append(types.InlineKeyboardButton(label, callback_data=f"pick:{d.isoformat()}"))
        if len(row) == 2:
            kb.row(*row)
            row = []
    if row:
        kb.row(*row)
    kb.row(types.InlineKeyboardButton("✖ Отмена", callback_data="pick:cancel"))
    return kb


def reminders_menu(user_id: int) -> tuple[str, types.InlineKeyboardMarkup]:
    """Текст + клавиатура меню напоминаний: активные (тап — удалить) и «новое»."""
    items = active_reminders(user_id)
    kb = types.InlineKeyboardMarkup()
    for r in items:
        title = r.text if len(r.text) <= 24 else r.text[:23] + "…"
        when = (
            f"{RU_WD[r.remind_at.weekday()]} "
            f"{r.remind_at.day:02d}.{r.remind_at.month:02d} "
            f"{r.remind_at.hour:02d}:{r.remind_at.minute:02d}"
        )
        kb.add(
            types.InlineKeyboardButton(
                f"❌ {when} · {title}",
                callback_data=f"rem:del:{r.id}",
            )
        )
    kb.add(
        types.InlineKeyboardButton("➕ Новое напоминание", callback_data="rem:new")
    )
    if items:
        text = (
            f"⏰ <b>Активные напоминания</b> — {len(items)}\n\n"
            "Нажми на напоминание, чтобы удалить его."
        )
    else:
        text = "⏰ Активных напоминаний нет."
    return text, kb


def reminder_keyboard(reminder_id: int) -> types.InlineKeyboardMarkup:
    """Кнопки под сработавшим напоминанием: ответ + «отложить»."""
    kb = types.InlineKeyboardMarkup()
    kb.row(
        types.InlineKeyboardButton("✅ Сделано", callback_data=f"rack:{reminder_id}:done"),
        types.InlineKeyboardButton("👀 Прочитано", callback_data=f"rack:{reminder_id}:read"),
    )
    kb.row(
        types.InlineKeyboardButton("⏰ +10 мин", callback_data=f"rsnz:{reminder_id}:10"),
        types.InlineKeyboardButton("+1 час", callback_data=f"rsnz:{reminder_id}:60"),
    )
    kb.row(
        types.InlineKeyboardButton("+3 часа", callback_data=f"rsnz:{reminder_id}:180"),
        types.InlineKeyboardButton("Завтра утром", callback_data=f"rsnz:{reminder_id}:tom"),
    )
    return kb
