"""Telegram-бот планировщика.

Тонкий слой поверх той же БД, что и бэкенд: шарит SQLAlchemy-модели,
работает через long polling (за NAT, без вебхуков).

MVP:
  - /start <код>  — привязка Telegram-чата к аккаунту (код берётся в вебе).
  - любое сообщение — быстрый захват во «Входящие».
  - /today        — задачи на сегодня.
  - /help         — помощь.
  - ежедневный дайджест (план на день + просрочка) в DIGEST_HOUR.
"""

from __future__ import annotations

import html
import logging
import os
import re
import sys
import threading
import time as _time
from collections import Counter, deque
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import NamedTuple

import telebot
from telebot import apihelper, types
from dotenv import load_dotenv

# Бот шарит модели и БД с бэкендом.
BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
sys.path.insert(0, str(BACKEND_DIR))

# .env бэкенда содержит DATABASE_URL (+ туда же кладём TELEGRAM_BOT_TOKEN).
load_dotenv(BACKEND_DIR / ".env")
load_dotenv()  # на случай локального .env рядом с ботом

from db import (  # noqa: E402
    DayTask,
    Goal,
    InboxTask,
    Notification,
    NotificationRecipient,
    Reminder,
    ScheduleSyncAlert,
    SessionLocal,
    TelegramLink,
    User,
    WeekTask,
)
from reminder_rules import (  # noqa: E402
    add_interval,
    catch_up_recurring,
    latest_occurrence,
    reschedule_recurring,
)
from task_progress import set_task_status, sync_task_reminder  # noqa: E402

TOKEN = os.environ["TELEGRAM_BOT_TOKEN"]
DIGEST_HOUR = int(os.getenv("TELEGRAM_DIGEST_HOUR", "8"))

# Прокси для доступа к api.telegram.org (если провайдер блокирует Telegram).
# Пример: TELEGRAM_PROXY=socks5h://127.0.0.1:10808  или  http://127.0.0.1:8080
TELEGRAM_PROXY = os.getenv("TELEGRAM_PROXY", "").strip()
if TELEGRAM_PROXY:
    apihelper.proxy = {"https": TELEGRAM_PROXY, "http": TELEGRAM_PROXY}

bot = telebot.TeleBot(TOKEN, parse_mode="HTML")


# ---------------------------------------------------------------- logging


def _describe_error(e: Exception) -> str:
    """Описание ошибки для лога. str(e) сетевой ошибки содержит URL запроса,
    а в нём — токен бота и текст сообщения."""
    if isinstance(e, apihelper.ApiTelegramException):
        return f"{type(e).__name__} {e.error_code}: {e.description}"
    return type(e).__name__


class _RedactRequestUrl(logging.Filter):
    """Убирает токен и параметры запроса из собственных логов telebot."""

    _url = re.compile(r"/bot[^/\s]+/(\w+)(\?\S*)?")

    def filter(self, record: logging.LogRecord) -> bool:
        message = self._url.sub(r"/bot<token>/\1", record.getMessage())
        record.msg = message.replace(TOKEN, "<token>")
        record.args = None
        return True


telebot.logger.addFilter(_RedactRequestUrl())


# ---------------------------------------------------------------- limits

# Telegram принимает до 4096 символов и 100 инлайн-кнопок. Запас — на
# заголовок и приписку «Сделано»/«Отложено» к уже отправленному.
MESSAGE_LIMIT = 3900
KEYBOARD_LIMIT = 100
TITLE_LIMIT = 500
REMINDER_LIMIT = 1000


def _tg_len(text: str) -> int:
    """Длина в единицах Telegram (UTF-16): эмодзи считается за два символа."""
    return len(text.encode("utf-16-le")) // 2


def _cut(text: str, limit: int = MESSAGE_LIMIT) -> str:
    """Укоротить исходный текст до вставки в HTML: резать разметку нельзя."""
    if _tg_len(text) <= limit:
        return text
    return text.encode("utf-16-le")[: (limit - 1) * 2].decode("utf-16-le", "ignore") + "…"


def _saved_text(text: str, limit: int = TITLE_LIMIT) -> str:
    """Подтверждение: текст в том виде, в каком сохранён."""
    saved = f"<b>{html.escape(text[:limit])}</b>"
    if len(text) > limit:
        saved += f"\n\n✂️ Текст длинный, сохранил только первые {limit} символов."
    return saved


def _saved_inbox_text(text: str) -> str:
    saved = f"<b>{html.escape(text[:TITLE_LIMIT])}</b>"
    if len(text) > TITLE_LIMIT:
        saved += "\n\nПолный текст — в описании."
    return saved


# ---------------------------------------------------------------- helpers


def _user_id_for_chat(chat_id: int) -> int | None:
    with SessionLocal() as db:
        link = (
            db.query(TelegramLink)
            .filter(TelegramLink.chat_id == str(chat_id))
            .first()
        )
        return link.user_id if link else None


# Код короткий, поэтому подбор ограничиваем: отправитель -> время его попыток.
LINK_ATTEMPTS_MAX = 5
LINK_ATTEMPTS_WINDOW = timedelta(minutes=15)
_link_attempts: dict[int, list[datetime]] = {}
_link_attempts_lock = threading.Lock()


def _take_link_attempt(sender_id: int) -> bool:
    """Записать попытку привязки; False — лимит отправителя исчерпан."""
    since = datetime.now() - LINK_ATTEMPTS_WINDOW
    with _link_attempts_lock:
        for key, times in list(_link_attempts.items()):
            if times[-1] <= since:
                del _link_attempts[key]
        recent = [t for t in _link_attempts.get(sender_id, []) if t > since]
        if len(recent) >= LINK_ATTEMPTS_MAX:
            return False
        _link_attempts[sender_id] = [*recent, datetime.now()]
        return True


def _return_link_attempt(sender_id: int) -> None:
    """Удачная попытка не в счёт. Прежние неудачи остаются: иначе лимит
    можно сбрасывать привязкой собственного аккаунта."""
    with _link_attempts_lock:
        times = _link_attempts.pop(sender_id, [])[:-1]
        if times:
            _link_attempts[sender_id] = times


def _try_link(chat_id: int, code: str) -> bool:
    """Привязать чат к аккаунту по одноразовому коду."""
    code = (code or "").strip()
    if not code:
        return False

    with SessionLocal() as db:
        matches = (
            db.query(TelegramLink)
            .filter(
                TelegramLink.link_code == code,
                TelegramLink.link_code_expires >= datetime.utcnow(),
            )
            .limit(2)
            .all()
        )
        # Совпавший у двух аккаунтов код мог бы привязать чужой.
        if len(matches) != 1:
            return False
        link = matches[0]

        # Освобождаем chat_id, если он был привязан к другому аккаунту.
        existing = (
            db.query(TelegramLink)
            .filter(
                TelegramLink.chat_id == str(chat_id),
                TelegramLink.id != link.id,
            )
            .first()
        )
        if existing:
            existing.chat_id = None
            # chat_id уникален, а порядок UPDATE в одном flush задаёт id строки.
            db.flush()

        link.chat_id = str(chat_id)
        link.link_code = None
        link.link_code_expires = None
        link.linked_at = datetime.utcnow()
        db.commit()
        return True


def _add_day_task(user_id: int, title: str, day: date) -> None:
    """Создаёт задачу дня без фиксированного времени (потоковую) — встаёт
    в конец дня, поэтому конфликтов по времени не возникает."""
    with SessionLocal() as db:
        max_order = (
            db.query(DayTask.order_index)
            .filter(DayTask.user_id == user_id, DayTask.day == day)
            .order_by(DayTask.order_index.desc())
            .first()
        )
        next_order = (max_order[0] + 1) if max_order else 0
        db.add(
            DayTask(
                user_id=user_id,
                day=day,
                title=title.strip()[:TITLE_LIMIT],
                start_time=None,
                duration_min=None,
                priority="medium",
                category=None,
                status=0,
                subtasks=[],
                order_index=next_order,
            )
        )
        db.commit()


def _add_week_task(user_id: int, title: str, day: date) -> None:
    """Создаёт недельную задачу на один день (start=end=day) и, как в
    приложении, зеркалит её в план дня (DayTask с source_week_task_id)."""
    title = title.strip()[:TITLE_LIMIT]
    with SessionLocal() as db:
        max_wo = (
            db.query(WeekTask.order_index)
            .filter(WeekTask.user_id == user_id)
            .order_by(WeekTask.order_index.desc())
            .first()
        )
        wt = WeekTask(
            user_id=user_id,
            name=title,
            start_date=day,
            end_date=day,
            category=None,
            important=False,
            status=0,
            task_type="normal",
            repeat_days=[],
            volume_value=None,
            subtasks=[],
            order_index=(max_wo[0] + 1) if max_wo else 0,
        )
        db.add(wt)
        db.flush()

        max_do = (
            db.query(DayTask.order_index)
            .filter(DayTask.user_id == user_id, DayTask.day == day)
            .order_by(DayTask.order_index.desc())
            .first()
        )
        db.add(
            DayTask(
                user_id=user_id,
                day=day,
                title=title,
                start_time=None,
                duration_min=None,
                priority="medium",
                category=None,
                status=0,
                subtasks=[],
                source_week_task_id=wt.id,
                order_index=(max_do[0] + 1) if max_do else 0,
            )
        )
        db.commit()


def _add_inbox(user_id: int, text: str) -> None:
    text = text.strip()
    with SessionLocal() as db:
        db.add(
            InboxTask(
                user_id=user_id,
                title=text[:TITLE_LIMIT],
                description=text if len(text) > TITLE_LIMIT else None,
                priority="medium",
                category=None,
                subtasks=[],
                created_at=datetime.utcnow(),
            )
        )
        db.commit()


def _add_reminder(user_id: int, text: str, remind_at: datetime) -> None:
    with SessionLocal() as db:
        db.add(
            Reminder(
                user_id=user_id,
                text=text.strip()[:REMINDER_LIMIT],
                remind_at=remind_at.replace(second=0, microsecond=0),
            )
        )
        db.commit()


def _active_reminders(user_id: int) -> list:
    with SessionLocal() as db:
        return (
            db.query(Reminder)
            .filter(
                Reminder.user_id == user_id,
                Reminder.sent == False,  # noqa: E712
            )
            .order_by(Reminder.remind_at)
            .limit(25)
            .all()
        )


def _delete_reminder(user_id: int, reminder_id: int) -> bool:
    with SessionLocal() as db:
        r = (
            db.query(Reminder)
            .filter(Reminder.id == reminder_id, Reminder.user_id == user_id)
            .first()
        )
        if not r:
            return False
        db.delete(r)
        db.commit()
        return True


def _parse_hhmm(raw: str) -> tuple[int, int] | None:
    """«18:30», «18.30», «18 30», «1830», «9» → (час, минута) или None."""
    s = (raw or "").strip().replace(".", ":").replace(" ", ":")
    if not s:
        return None
    if s.isdigit():
        if len(s) <= 2:
            hh, mm = int(s), 0
        elif len(s) == 3:
            hh, mm = int(s[0]), int(s[1:])
        elif len(s) == 4:
            hh, mm = int(s[:2]), int(s[2:])
        else:
            return None
    elif ":" in s:
        parts = s.split(":")
        if len(parts) != 2 or not parts[0].isdigit() or not parts[1].isdigit():
            return None
        hh, mm = int(parts[0]), int(parts[1])
    else:
        return None
    if not (0 <= hh <= 23 and 0 <= mm <= 59):
        return None
    return hh, mm


def _today_tasks(user_id: int, day: date) -> list[DayTask]:
    with SessionLocal() as db:
        return (
            db.query(DayTask)
            .filter(DayTask.user_id == user_id, DayTask.day == day)
            .order_by(DayTask.order_index.asc())
            .all()
        )


def _overdue_count(user_id: int, day: date) -> int:
    """Та же логика, что в приложении (GET /day-tasks/overdue):
    прошедшие невыполненные неотклонённые задачи; задачи из недельной
    дедуплицируются и не считаются, пока недельная ещё активна."""
    with SessionLocal() as db:
        pending = (
            db.query(DayTask)
            .filter(
                DayTask.user_id == user_id,
                DayTask.day < day,
                DayTask.status == 0,
                DayTask.dismissed.isnot(True),
            )
            .all()
        )

        week_tasks = {
            wt.id: wt
            for wt in db.query(WeekTask).filter(
                WeekTask.user_id == user_id,
                WeekTask.id.in_({t.source_week_task_id for t in pending} - {None}),
            )
        }

        count = 0
        seen_week_task_ids: set[int] = set()
        for t in pending:
            swid = getattr(t, "source_week_task_id", None)
            if swid is not None:
                if swid in seen_week_task_ids:
                    continue
                wt = week_tasks.get(swid)
                if wt is None:
                    continue
                if wt.end_date >= day:  # недельная ещё активна — не просрочка
                    continue
                if wt.status == 1 and wt.task_type != "recurring":
                    continue
                seen_week_task_ids.add(swid)
            count += 1
        return count


def _toggle_day_task(user_id: int, task_id: int, status: int | None = None) -> bool:
    """Поставить задаче status; без него — переключить. False — задачи нет."""
    with SessionLocal() as db:
        task = (
            db.query(DayTask)
            .filter(DayTask.id == task_id, DayTask.user_id == user_id)
            .first()
        )
        if task is None:
            return False
        if status is None:
            status = 0 if task.status == 1 else 1
        if task.status == status:
            return True
        set_task_status(db, user_id, task, status)
        sync_task_reminder(db, user_id, task)
        db.commit()
        return True


_RU_MONTHS = [
    "", "января", "февраля", "марта", "апреля", "мая", "июня",
    "июля", "августа", "сентября", "октября", "ноября", "декабря",
]


def _format_plan(user_id: int, day: date) -> str:
    tasks = _today_tasks(user_id, day)
    header = f"🗓 <b>{day.day} {_RU_MONTHS[day.month]}</b>"

    if not tasks:
        return f"{header}\n\nНа сегодня задач нет 🙌"

    done = sum(1 for t in tasks if t.status == 1)
    lines = [f"{header}  ·  выполнено {done}/{len(tasks)}", ""]
    size = 0
    for shown, t in enumerate(tasks):
        mark = "✅" if t.status == 1 else "▫️"
        when = ""
        if t.start_time:
            when = f"  <i>{t.start_time.strftime('%H:%M')}</i>"
        title = _cut(t.title, TITLE_LIMIT)
        size += _tg_len(f"{mark} {title}{when}\n")
        if size > MESSAGE_LIMIT:
            lines.append(f"… и ещё задач: {len(tasks) - shown}")
            break
        title = html.escape(title)
        if t.status == 1:
            title = f"<s>{title}</s>"
        lines.append(f"{mark} {title}{when}")

    overdue = _overdue_count(user_id, day)
    if overdue:
        lines.append(f"\n⚠️ Просрочено задач: <b>{overdue}</b>")
    return "\n".join(lines)


def _today_keyboard(user_id: int, day: date) -> types.InlineKeyboardMarkup | None:
    """Кнопка статуса на каждую задачу дня. В кнопке — итоговый статус, а не
    «переключить»: сообщение могло устареть."""
    tasks = _today_tasks(user_id, day)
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


def _capture_keyboard() -> types.InlineKeyboardMarkup:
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


# Постоянная нижняя панель (как «нативное» меню приложения).
BTN_TODAY = "🗓 Сегодня"
BTN_INBOX = "📥 Входящие"
BTN_DAY = "➕ В день"
BTN_WEEK = "📅 В неделю"
BTN_REMIND = "⏰ Напоминание"
BTN_HELP = "❓ Помощь"
MAIN_LABELS = {BTN_TODAY, BTN_INBOX, BTN_DAY, BTN_WEEK, BTN_REMIND, BTN_HELP}


def _main_reply_kb() -> types.ReplyKeyboardMarkup:
    kb = types.ReplyKeyboardMarkup(resize_keyboard=True)
    kb.row(BTN_TODAY, BTN_INBOX)
    kb.row(BTN_DAY, BTN_WEEK)
    kb.row(BTN_REMIND, BTN_HELP)
    return kb


# Незавершённые добавления: (chat_id, id сообщения с выбором дня) ->
# {"user_id", "dest" (day|week|remind), "text"}.
# Шаг 1 — пользователь прислал текст; шаг 2 — выбирает день кнопкой.
_pending_add: dict[tuple[int, int], dict] = {}
PENDING_ADD_PER_CHAT = 20


def _remember_pending(chat_id: int, message_id: int, pending: dict) -> None:
    _pending_add[(chat_id, message_id)] = pending
    # Брошенные выборы дня никто не закрывает — вытесняем самые старые.
    keys = [key for key in list(_pending_add) if key[0] == chat_id]
    for key in keys[:-PENDING_ADD_PER_CHAT]:
        _pending_add.pop(key, None)


_RU_WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]


def _day_picker_kb() -> types.InlineKeyboardMarkup:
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
            label = f"{_RU_WD[d.weekday()]} {d.day:02d}.{d.month:02d}"
        row.append(types.InlineKeyboardButton(label, callback_data=f"pick:{d.isoformat()}"))
        if len(row) == 2:
            kb.row(*row)
            row = []
    if row:
        kb.row(*row)
    kb.row(types.InlineKeyboardButton("✖ Отмена", callback_data="pick:cancel"))
    return kb


# ---------------------------------------------------------------- handlers


@bot.message_handler(commands=["start"])
def handle_start(message):
    parts = (message.text or "").split(maxsplit=1)
    code = parts[1] if len(parts) > 1 else ""

    if code:
        # Не по чату: один аккаунт может перебирать коды из многих групп.
        sender_id = message.from_user.id if message.from_user else message.chat.id
        if not _take_link_attempt(sender_id):
            bot.reply_to(message, "Слишком много попыток. Попробуй ещё раз через 15 минут.")
            return
        if _try_link(message.chat.id, code):
            _return_link_attempt(sender_id)
            bot.send_message(
                message.chat.id,
                "✅ <b>Аккаунт привязан!</b>\nПользуйся кнопками снизу 👇",
                reply_markup=_main_reply_kb(),
            )
            return

    if _user_id_for_chat(message.chat.id):
        bot.send_message(
            message.chat.id,
            "С возвращением 👋 Выбирай действие снизу.",
            reply_markup=_main_reply_kb(),
        )
        return

    bot.reply_to(
        message,
        "Привет! Чтобы привязать аккаунт:\n"
        "1. Открой приложение → Аккаунт → «Подключить Telegram».\n"
        "2. Нажми на ссылку или пришли мне код командой <code>/start КОД</code>.",
    )


HELP_TEXT = (
    "Пользуйся кнопками снизу 👇\n\n"
    "• <b>🗓 Сегодня</b> — план на сегодня (кнопки ✅ отмечают задачи)\n"
    "• <b>➕ В день</b> — задача в план дня (спрошу текст и день)\n"
    "• <b>📅 В неделю</b> — задача в план недели (текст и день)\n"
    "• <b>📥 Входящие</b> — закинуть во «Входящие»\n"
    "• <b>⏰ Напоминание</b> — текст, день и время; пришлю сюда и в колокольчик на сайте\n\n"
    "Ещё: просто напиши текст → спрошу, куда; /menu — показать кнопки; "
    "/start КОД — привязать аккаунт."
)


@bot.message_handler(commands=["help"])
def handle_help(message):
    bot.reply_to(message, HELP_TEXT)


@bot.message_handler(commands=["menu"])
def handle_menu(message):
    user_id = _user_id_for_chat(message.chat.id)
    if not user_id:
        bot.reply_to(message, "Сначала привяжи аккаунт: /start КОД")
        return
    bot.send_message(
        message.chat.id, "📋 Меню — выбирай снизу 👇", reply_markup=_main_reply_kb()
    )


@bot.message_handler(func=lambda m: (m.text or "") in MAIN_LABELS)
def handle_main_buttons(message):
    user_id = _user_id_for_chat(message.chat.id)
    if not user_id:
        bot.reply_to(message, "Сначала привяжи аккаунт: /start КОД")
        return

    label = message.text
    if label == BTN_TODAY:
        today = date.today()
        bot.send_message(
            message.chat.id,
            _format_plan(user_id, today),
            reply_markup=_today_keyboard(user_id, today),
        )
    elif label == BTN_HELP:
        bot.send_message(message.chat.id, HELP_TEXT)
    elif label == BTN_INBOX:
        msg = bot.send_message(
            message.chat.id,
            "Что добавить во «Входящие»? Пришли текст:",
            reply_markup=types.ForceReply(selective=False),
        )
        bot.register_next_step_handler(msg, _step_add_inbox, user_id)
    elif label == BTN_DAY:
        msg = bot.send_message(
            message.chat.id,
            "Что добавить в план дня? Пришли текст:",
            reply_markup=types.ForceReply(selective=False),
        )
        bot.register_next_step_handler(msg, _step_capture_name, user_id, "day")
    elif label == BTN_WEEK:
        msg = bot.send_message(
            message.chat.id,
            "Что добавить в план на неделю? Пришли текст:",
            reply_markup=types.ForceReply(selective=False),
        )
        bot.register_next_step_handler(msg, _step_capture_name, user_id, "week")
    elif label == BTN_REMIND:
        text, kb = _reminders_menu(user_id)
        bot.send_message(message.chat.id, text, reply_markup=kb)


def _left_for_menu(message) -> bool:
    """Вместо ответа на вопрос нажали кнопку нижнего меню: бросаем ввод и
    выполняем её. telebot отдаёт такое сообщение шагу, а не handle_main_buttons."""
    if (message.text or "") not in MAIN_LABELS:
        return False
    bot.clear_step_handler_by_chat_id(message.chat.id)
    handle_main_buttons(message)
    return True


def _step_capture_name(message, user_id, dest):
    """Шаг 1: получили текст задачи → спрашиваем день кнопками."""
    if _left_for_menu(message):
        return
    text = (message.text or "").strip()
    if not text or text.startswith("/"):
        bot.reply_to(message, "Отменено.")
        return
    if dest == "remind":
        question = f"На какой день поставить напоминание «{html.escape(text[:80])}»?"
    else:
        where = "в план на неделю" if dest == "week" else "в план дня"
        question = f"На какой день добавить {where} «{html.escape(text[:80])}»?"
    picker = bot.send_message(
        message.chat.id,
        question,
        reply_markup=_day_picker_kb(),
    )
    _remember_pending(
        message.chat.id,
        picker.message_id,
        {"user_id": user_id, "dest": dest, "text": text},
    )


@bot.callback_query_handler(func=lambda c: c.data and c.data.startswith("pick:"))
def cb_pick(call):
    chat_id = call.message.chat.id
    arg = call.data.split(":", 1)[1]
    pending = _pending_add.pop((chat_id, call.message.message_id), None)

    if arg == "cancel":
        bot.answer_callback_query(call.id, "Отменено")
        try:
            bot.edit_message_text("Отменено.", chat_id, call.message.message_id)
        except Exception:  # noqa: BLE001
            pass
        return

    if not pending:
        bot.answer_callback_query(call.id, "Сессия истекла, начни заново")
        return

    day = date.fromisoformat(arg)
    if pending["dest"] == "remind" and day < date.today():
        _remember_pending(chat_id, call.message.message_id, pending)
        bot.answer_callback_query(call.id, "Этот день уже прошёл, выбери другой")
        return

    text = pending["text"]
    label = f"{_RU_WD[day.weekday()]} {day.day:02d}.{day.month:02d}"

    if pending["dest"] == "remind":
        try:
            bot.edit_message_text(
                f"⏰ «{html.escape(text[:80])}» — {label}.",
                chat_id,
                call.message.message_id,
            )
        except Exception:  # noqa: BLE001
            pass
        msg = bot.send_message(
            chat_id,
            f"Во сколько напомнить ({label})? Пришли время, например 18:30",
            reply_markup=types.ForceReply(selective=False),
        )
        bot.register_next_step_handler(
            msg, _step_remind_time, pending["user_id"], text, day
        )
        bot.answer_callback_query(call.id)
        return

    if pending["dest"] == "week":
        _add_week_task(pending["user_id"], text, day)
        result = f"📅 В план на неделю ({label}): {_saved_text(text)}"
    else:
        _add_day_task(pending["user_id"], text, day)
        result = f"🗓 В план дня ({label}): {_saved_text(text)}"

    try:
        bot.edit_message_text(result, chat_id, call.message.message_id)
    except Exception:  # noqa: BLE001
        pass
    bot.answer_callback_query(call.id, "Готово")


def _step_remind_time(message, user_id, text, day: date):
    """Шаг 3 напоминания: получили время → создаём."""
    if _left_for_menu(message):
        return
    raw = (message.text or "").strip()
    if not raw or raw.startswith("/"):
        bot.reply_to(message, "Отменено.")
        return

    parsed = _parse_hhmm(raw)
    if parsed is None:
        msg = bot.reply_to(
            message,
            "Не понял время 🤔 Пришли в формате ЧЧ:ММ, например 18:30",
        )
        bot.register_next_step_handler(msg, _step_remind_time, user_id, text, day)
        return

    hh, mm = parsed
    remind_at = datetime(day.year, day.month, day.day, hh, mm)
    if remind_at <= datetime.now():
        msg = bot.reply_to(
            message,
            "Это время уже прошло 😅 Пришли другое (ЧЧ:ММ):",
        )
        bot.register_next_step_handler(msg, _step_remind_time, user_id, text, day)
        return

    _add_reminder(user_id, text, remind_at)
    label = f"{_RU_WD[day.weekday()]} {day.day:02d}.{day.month:02d}"
    bot.reply_to(
        message,
        f"⏰ Напомню {label} в {hh:02d}:{mm:02d}: {_saved_text(text, REMINDER_LIMIT)}",
    )


def _reminders_menu(user_id: int) -> tuple[str, types.InlineKeyboardMarkup]:
    """Текст + клавиатура меню напоминаний: активные (тап — удалить) и «новое»."""
    items = _active_reminders(user_id)
    kb = types.InlineKeyboardMarkup()
    for r in items:
        title = r.text if len(r.text) <= 24 else r.text[:23] + "…"
        when = (
            f"{_RU_WD[r.remind_at.weekday()]} "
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


@bot.callback_query_handler(func=lambda c: c.data and c.data.startswith("rem:"))
def cb_reminders(call):
    chat_id = call.message.chat.id
    user_id = _user_id_for_chat(chat_id)
    if not user_id:
        bot.answer_callback_query(call.id, "Сначала привяжи аккаунт: /start КОД")
        return

    parts = call.data.split(":")
    action = parts[1] if len(parts) > 1 else ""

    if action == "new":
        bot.answer_callback_query(call.id)
        msg = bot.send_message(
            chat_id,
            "О чём напомнить? Пришли текст:",
            reply_markup=types.ForceReply(selective=False),
        )
        bot.register_next_step_handler(msg, _step_capture_name, user_id, "remind")
        return

    if action == "del" and len(parts) > 2:
        deleted = _delete_reminder(user_id, int(parts[2]))
        bot.answer_callback_query(call.id, "Удалено" if deleted else "Уже удалено")
        text, kb = _reminders_menu(user_id)
        try:
            bot.edit_message_text(
                text, chat_id, call.message.message_id, reply_markup=kb
            )
        except Exception:  # noqa: BLE001
            pass


@bot.message_handler(commands=["remind"])
def handle_remind(message):
    user_id = _user_id_for_chat(message.chat.id)
    if not user_id:
        bot.reply_to(message, "Сначала привяжи аккаунт: /start КОД")
        return
    msg = bot.send_message(
        message.chat.id,
        "О чём напомнить? Пришли текст:",
        reply_markup=types.ForceReply(selective=False),
    )
    bot.register_next_step_handler(msg, _step_capture_name, user_id, "remind")


@bot.message_handler(commands=["reminders"])
def handle_reminders(message):
    user_id = _user_id_for_chat(message.chat.id)
    if not user_id:
        bot.reply_to(message, "Сначала привяжи аккаунт: /start КОД")
        return
    text, kb = _reminders_menu(user_id)
    bot.send_message(message.chat.id, text, reply_markup=kb)


@bot.message_handler(commands=["add"])
def handle_add(message):
    user_id = _user_id_for_chat(message.chat.id)
    if not user_id:
        bot.reply_to(message, "Сначала привяжи аккаунт: /start КОД")
        return

    parts = (message.text or "").split(maxsplit=1)
    title = parts[1].strip() if len(parts) > 1 else ""
    if not title:
        bot.reply_to(
            message,
            "Напиши текст задачи: <code>/add Купить молоко</code>\n"
            "Задача встанет в конец плана на сегодня (без жёсткого времени).",
        )
        return

    _add_day_task(user_id, title, date.today())
    bot.reply_to(message, f"🗓 Добавил в план на сегодня: {_saved_text(title)}")


@bot.message_handler(commands=["today"])
def handle_today(message):
    user_id = _user_id_for_chat(message.chat.id)
    if not user_id:
        bot.reply_to(message, "Сначала привяжи аккаунт: /start КОД")
        return
    today = date.today()
    bot.send_message(
        message.chat.id,
        _format_plan(user_id, today),
        reply_markup=_today_keyboard(user_id, today),
    )


@bot.message_handler(commands=["inbox", "in"])
def handle_inbox(message):
    user_id = _user_id_for_chat(message.chat.id)
    if not user_id:
        bot.reply_to(message, "Сначала привяжи аккаунт: /start КОД")
        return

    parts = (message.text or "").split(maxsplit=1)
    text = parts[1].strip() if len(parts) > 1 else ""
    if not text:
        bot.reply_to(message, "Напиши текст: <code>/inbox Позвонить врачу</code>")
        return

    _add_inbox(user_id, text)
    bot.reply_to(message, f"📥 Во «Входящие»: {_saved_inbox_text(text)}")


@bot.message_handler(func=lambda m: True, content_types=["text"])
def handle_text(message):
    text = (message.text or "").strip()

    # Неизвестные команды не обрабатываем как текст.
    if text.startswith("/"):
        bot.reply_to(message, "Не знаю такую команду. Список — /help")
        return

    user_id = _user_id_for_chat(message.chat.id)
    if not user_id:
        bot.reply_to(
            message,
            "Сначала привяжи аккаунт: открой приложение → Аккаунт → "
            "«Подключить Telegram», затем /start КОД.",
        )
        return

    # Не считываем текст молча — спрашиваем, куда положить.
    bot.reply_to(
        message,
        f"Куда добавить «{html.escape(text[:80])}»?",
        reply_markup=_capture_keyboard(),
    )


# ---------------------------------------------------------------- callbacks


@bot.callback_query_handler(func=lambda c: c.data and c.data.startswith("tgl:"))
def cb_toggle(call):
    user_id = _user_id_for_chat(call.message.chat.id)
    if not user_id:
        bot.answer_callback_query(call.id, "Аккаунт не привязан")
        return

    try:
        # В старых сообщениях кнопки без статуса: tgl:<id>.
        task_id, *target = [int(part) for part in call.data.split(":")[1:]]
        status = target[0] if target else None
    except ValueError:
        bot.answer_callback_query(call.id)
        return

    found = _toggle_day_task(user_id, task_id, status)
    today = date.today()
    try:
        bot.edit_message_text(
            _format_plan(user_id, today),
            call.message.chat.id,
            call.message.message_id,
            reply_markup=_today_keyboard(user_id, today),
        )
    except Exception:  # noqa: BLE001 — например, "message is not modified"
        pass
    bot.answer_callback_query(call.id, "Готово" if found else "Задача уже удалена")


@bot.callback_query_handler(func=lambda c: c.data and c.data.startswith("cap:"))
def cb_capture(call):
    user_id = _user_id_for_chat(call.message.chat.id)
    if not user_id:
        bot.answer_callback_query(call.id, "Аккаунт не привязан")
        return

    src = call.message.reply_to_message
    text = (src.text if src and src.text else "").strip()
    if not text:
        bot.answer_callback_query(call.id, "Текст потерялся, напиши заново")
        return

    dest = call.data.split(":", 1)[1]
    if dest == "day":
        _add_day_task(user_id, text, date.today())
        result = f"🗓 В план на сегодня: {_saved_text(text)}"
    else:
        _add_inbox(user_id, text)
        result = f"📥 Во «Входящие»: {_saved_inbox_text(text)}"

    try:
        bot.edit_message_text(result, call.message.chat.id, call.message.message_id)
    except Exception:  # noqa: BLE001
        pass
    bot.answer_callback_query(call.id, "Готово")


def _step_add_day(message, user_id):
    if _left_for_menu(message):
        return
    text = (message.text or "").strip()
    if not text or text.startswith("/"):
        bot.reply_to(message, "Отменено.")
        return
    _add_day_task(user_id, text, date.today())
    bot.reply_to(message, f"🗓 В план на сегодня: {_saved_text(text)}")


def _step_add_inbox(message, user_id):
    if _left_for_menu(message):
        return
    text = (message.text or "").strip()
    if not text or text.startswith("/"):
        bot.reply_to(message, "Отменено.")
        return
    _add_inbox(user_id, text)
    bot.reply_to(message, f"📥 Во «Входящие»: {_saved_inbox_text(text)}")


@bot.callback_query_handler(func=lambda c: c.data and c.data.startswith("menu:"))
def cb_menu(call):
    user_id = _user_id_for_chat(call.message.chat.id)
    if not user_id:
        bot.answer_callback_query(call.id, "Аккаунт не привязан")
        return

    action = call.data.split(":", 1)[1]
    chat_id = call.message.chat.id
    bot.answer_callback_query(call.id)

    if action == "today":
        today = date.today()
        bot.send_message(
            chat_id,
            _format_plan(user_id, today),
            reply_markup=_today_keyboard(user_id, today),
        )
    elif action == "help":
        bot.send_message(chat_id, HELP_TEXT)
    elif action == "add":
        msg = bot.send_message(
            chat_id,
            "Что добавить в план на сегодня? Пришли текст:",
            reply_markup=types.ForceReply(selective=False),
        )
        bot.register_next_step_handler(msg, _step_add_day, user_id)
    elif action == "inbox":
        msg = bot.send_message(
            chat_id,
            "Что добавить во «Входящие»? Пришли текст:",
            reply_markup=types.ForceReply(selective=False),
        )
        bot.register_next_step_handler(msg, _step_add_inbox, user_id)


# ---------------------------------------------------------------- retries

RETRY_QUEUE_SIZE = 200
RETRY_MAX_AGE = timedelta(hours=6)


class _FailedSend(NamedTuple):
    user_id: int
    text: str
    reminder_id: int | None
    remind_at: datetime | None
    failed_at: datetime


# Сообщения, не ушедшие из-за временной ошибки. Живут в памяти: при
# переполнении теряются самые старые, при перезапуске бота — все.
_retry_queue: deque[_FailedSend] = deque(maxlen=RETRY_QUEUE_SIZE)


def _is_permanent(e: Exception) -> bool:
    """Telegram отклонил сам запрос (чат заблокирован и т.п.) — повторять незачем."""
    return (
        isinstance(e, apihelper.ApiTelegramException)
        and 400 <= e.error_code < 500
        and e.error_code != 429
    )


def _queue_retry(
    user_id: int,
    text: str,
    reminder_id: int | None = None,
    remind_at: datetime | None = None,
) -> None:
    _retry_queue.append(_FailedSend(user_id, text, reminder_id, remind_at, datetime.now()))


def _unanswered_reminder(db, reminder_id: int, remind_at: datetime) -> Reminder | None:
    """Напоминание, если на срабатывание remind_at всё ещё ждём ответа."""
    return (
        db.query(Reminder)
        .filter(
            Reminder.id == reminder_id,
            Reminder.remind_at == remind_at,
            Reminder.sent == True,  # noqa: E712
            Reminder.ack.is_(None),
        )
        .first()
    )


def _retry_target(item: _FailedSend) -> int | None:
    """Чат для повторной отправки; None — сообщение уже неактуально."""
    with SessionLocal() as db:
        if item.reminder_id is not None and (
            _unanswered_reminder(db, item.reminder_id, item.remind_at) is None
        ):
            return None
        # Чат берём заново: за время сбоя его могли отвязать.
        link = db.query(TelegramLink).filter(TelegramLink.user_id == item.user_id).first()
        return int(link.chat_id) if link and link.chat_id else None


def _retry_failed_sends() -> None:
    """Повторить неудавшиеся отправки. После временной ошибки остальные ждут
    следующего тика, а неудачник уходит в конец очереди, чтобы её не держать."""
    for _ in range(len(_retry_queue)):
        item = _retry_queue.popleft()
        if datetime.now() - item.failed_at >= RETRY_MAX_AGE:
            continue
        try:
            chat_id = _retry_target(item)
            if chat_id is None:
                continue
            keyboard = _reminder_keyboard(item.reminder_id) if item.reminder_id else None
            bot.send_message(chat_id, item.text, reply_markup=keyboard)
        except Exception as e:  # noqa: BLE001
            print(f"retry failed for user {item.user_id}: {_describe_error(e)}", flush=True)
            if _is_permanent(e):
                continue
            _retry_queue.append(item)
            return

        if item.reminder_id is not None:
            with SessionLocal() as db:
                r = _unanswered_reminder(db, item.reminder_id, item.remind_at)
                if r is not None:
                    r.sent_at = datetime.now()  # повторы отсчитываем от доставки
                    db.commit()


# ---------------------------------------------------------------- digest


def _send_daily_digest() -> None:
    today = date.today()
    with SessionLocal() as db:
        links = (
            db.query(TelegramLink)
            .filter(TelegramLink.chat_id.isnot(None))
            .all()
        )
        targets = [(link.chat_id, link.user_id) for link in links]

    print(f"sending daily digest to {len(targets)} chat(s)", flush=True)
    for chat_id, user_id in targets:
        try:
            bot.send_message(int(chat_id), _format_plan(user_id, today))
        except Exception as e:  # noqa: BLE001
            print(f"digest send failed for {chat_id}: {_describe_error(e)}", flush=True)


GOAL_DEADLINE_TITLE = "Дедлайн цели"


def _send_goal_deadline_alerts() -> None:
    """Предупреждения о дедлайнах целей: за goal_deadline_days дней (настройка
    пользователя, 0 = выключено) и в сам день дедлайна. Колокольчик + TG.
    Вызывается раз в сутки вместе с дайджестом."""
    today = date.today()
    tg_targets: list[tuple[int, int, str]] = []  # (chat_id, user_id, message)

    with SessionLocal() as db:
        rows = (
            db.query(Goal, User)
            .join(User, User.id == Goal.user_id)
            .filter(
                Goal.status == "active",
                Goal.target_date.isnot(None),
            )
            .all()
        )
        if not rows:
            return

        links = {
            link.user_id: link.chat_id
            for link in db.query(TelegramLink).filter(TelegramLink.chat_id.isnot(None)).all()
        }

        # После перезапуска бота в час дайджеста не повторяем уже отправленное.
        # Смотрим на само уведомление: получателя пользователь мог удалить.
        midnight = datetime(today.year, today.month, today.day).astimezone()
        already_sent = Counter(
            (user_id, message)
            for user_id, message in db.query(
                Notification.created_by_user_id, Notification.message
            ).filter(
                Notification.title == GOAL_DEADLINE_TITLE,
                Notification.created_at >= midnight,
            )
        )

        sent = 0
        for g, u in rows:
            lead_days = u.goal_deadline_days or 0
            if lead_days <= 0:
                continue
            days_left = (g.target_date - today).days
            if days_left != lead_days and days_left != 0:
                continue

            title = g.title
            when = g.target_date.strftime("%d.%m")
            if days_left == 0:
                message = f"Сегодня дедлайн цели «{title}»"
            else:
                message = f"Через {days_left} дн. дедлайн цели «{title}» ({when})"

            if already_sent[(g.user_id, message)] > 0:
                already_sent[(g.user_id, message)] -= 1
                continue

            notif = Notification(
                title=GOAL_DEADLINE_TITLE,
                message=message,
                created_by_user_id=g.user_id,
                audience_type="single",
            )
            db.add(notif)
            db.flush()
            db.add(
                NotificationRecipient(
                    notification_id=notif.id,
                    user_id=g.user_id,
                    is_read=False,
                )
            )
            sent += 1

            chat_id = links.get(g.user_id)
            if chat_id is not None:
                tg_targets.append((int(chat_id), g.user_id, message))
        db.commit()

    if sent:
        print(f"goal deadline alerts: {sent}, tg={len(tg_targets)}", flush=True)
    for chat_id, user_id, message in tg_targets:
        text = f"🎯 <b>{html.escape(_cut(message))}</b>"
        try:
            bot.send_message(chat_id, text)
        except Exception as e:  # noqa: BLE001
            print(f"goal deadline send failed for {chat_id}: {_describe_error(e)}", flush=True)
            if not _is_permanent(e):
                _queue_retry(user_id, text)


def _digest_loop() -> None:
    """Раз в сутки в DIGEST_HOUR шлём дайджест всем привязанным.

    Тело обёрнуто в try/except: разовая ошибка (БД/сеть) не должна убивать
    поток — иначе дайджест молча перестаёт приходить, хотя бот «работает».
    Дайджест и цели отмечаются отдельно, чтобы сбой одного не повторял другое.
    """
    print(f"digest loop started (hour={DIGEST_HOUR}, tz local)", flush=True)
    digest_sent_for: date | None = None
    goals_sent_for: date | None = None
    while True:
        now = datetime.now()
        if now.hour == DIGEST_HOUR:
            try:
                if digest_sent_for != now.date():
                    _send_daily_digest()
                    digest_sent_for = now.date()
            except Exception as e:  # noqa: BLE001
                print(f"digest loop error: {_describe_error(e)}", flush=True)
            try:
                if goals_sent_for != now.date():
                    _send_goal_deadline_alerts()
                    goals_sent_for = now.date()
            except Exception as e:  # noqa: BLE001
                print(f"goal deadline loop error: {_describe_error(e)}", flush=True)
        _time.sleep(60)


# ---------------------------------------------------------------- reminders


def _reminder_keyboard(reminder_id: int) -> types.InlineKeyboardMarkup:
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


def _snooze_reminder(user_id: int, reminder_id: int, remind_at: datetime) -> datetime | None:
    """Переносит напоминание на remind_at и возвращает его в очередь доставки.
    None — напоминание не найдено (удалено или чужое)."""
    with SessionLocal() as db:
        r = (
            db.query(Reminder)
            .filter(Reminder.id == reminder_id, Reminder.user_id == user_id)
            .first()
        )
        if r is None:
            return None
        r.remind_at = remind_at.replace(second=0, microsecond=0)
        r.sent = False
        r.sent_at = None
        r.ack = None
        r.ack_at = None
        r.repeat_count = 0
        db.commit()
        return r.remind_at


@bot.callback_query_handler(func=lambda c: c.data and c.data.startswith("rsnz:"))
def cb_snooze(call):
    user_id = _user_id_for_chat(call.message.chat.id)
    if not user_id:
        bot.answer_callback_query(call.id, "Аккаунт не привязан")
        return

    try:
        _, rid_raw, arg = call.data.split(":", 2)
        reminder_id = int(rid_raw)
    except ValueError:
        bot.answer_callback_query(call.id)
        return

    now = datetime.now()
    if arg == "tom":
        remind_at = datetime(now.year, now.month, now.day, 9, 0) + timedelta(days=1)
    else:
        remind_at = now + timedelta(minutes=int(arg))

    new_at = _snooze_reminder(user_id, reminder_id, remind_at)
    if new_at is None:
        bot.answer_callback_query(call.id, "Напоминание уже удалено")
        return

    label = (
        f"{_RU_WD[new_at.weekday()]} {new_at.day:02d}.{new_at.month:02d} "
        f"{new_at.hour:02d}:{new_at.minute:02d}"
    )
    try:
        bot.edit_message_text(
            f"{call.message.html_text}\n\n🔁 <i>Отложено до {label}</i>",
            call.message.chat.id,
            call.message.message_id,
        )
    except Exception:  # noqa: BLE001
        pass
    bot.answer_callback_query(call.id, f"Отложено до {label}")


def _ack_reminder(user_id: int, reminder_id: int, status: str) -> tuple[str, datetime | None] | None:
    """Ответ на сработавшее напоминание («сделано»/«прочитано»).

    Возвращает ("ok", None) | ("next", следующее срабатывание) для
    повторяющегося | ("pending", None), если напоминание ещё не сработало
    (например, уже отложено с другой кнопки); None — не найдено.
    """
    with SessionLocal() as db:
        r = (
            db.query(Reminder)
            .filter(Reminder.id == reminder_id, Reminder.user_id == user_id)
            .first()
        )
        if r is None:
            return None
        if not r.sent:
            return ("pending", None)

        now = datetime.now()

        if status == "done" and r.source_task_id is not None:
            task = (
                db.query(DayTask)
                .filter(DayTask.id == r.source_task_id, DayTask.user_id == user_id)
                .first()
            )
            if task is not None:
                set_task_status(db, user_id, task, 1)

        result: tuple[str, datetime | None]
        if r.recur_every:
            reschedule_recurring(r, now)
            result = ("next", r.remind_at)
        else:
            r.ack = status
            r.ack_at = now
            result = ("ok", None)
        db.commit()
        return result


@bot.callback_query_handler(func=lambda c: c.data and c.data.startswith("rack:"))
def cb_ack(call):
    user_id = _user_id_for_chat(call.message.chat.id)
    if not user_id:
        bot.answer_callback_query(call.id, "Аккаунт не привязан")
        return

    try:
        _, rid_raw, status = call.data.split(":", 2)
        reminder_id = int(rid_raw)
        assert status in ("done", "read")
    except (ValueError, AssertionError):
        bot.answer_callback_query(call.id)
        return

    result = _ack_reminder(user_id, reminder_id, status)
    if result is None:
        bot.answer_callback_query(call.id, "Напоминание уже удалено")
        return
    kind, next_at = result
    if kind == "pending":
        bot.answer_callback_query(call.id, "Напоминание уже перенесено")
        return

    mark = "✅ Сделано" if status == "done" else "👀 Прочитано"
    suffix = ""
    if kind == "next" and next_at is not None:
        label = (
            f"{_RU_WD[next_at.weekday()]} {next_at.day:02d}.{next_at.month:02d} "
            f"{next_at.hour:02d}:{next_at.minute:02d}"
        )
        suffix = f" · следующее {label}"
    try:
        bot.edit_message_text(
            f"{call.message.html_text}\n\n<i>{mark}{suffix}</i>",
            call.message.chat.id,
            call.message.message_id,
        )
    except Exception:  # noqa: BLE001
        pass
    bot.answer_callback_query(call.id, f"{mark}{suffix}")


def _deliver_due_reminders() -> None:
    """Наступившие напоминания: колокольчик на сайте + сообщение в TG.

    Помечаем sent сразу после создания уведомления: если Telegram недоступен,
    напоминание не продублируется при следующем тике (in-app уже есть), а
    сообщение в TG уйдёт из очереди повторов.
    """
    now = datetime.now()
    # (chat_id, user_id, text, reminder_id, remind_at)
    tg_targets: list[tuple[int, int, str, int, datetime]] = []

    with SessionLocal() as db:
        due = (
            db.query(Reminder)
            .filter(
                Reminder.sent == False,  # noqa: E712
                Reminder.remind_at <= now,
            )
            .all()
        )
        if not due:
            return

        for r in due:
            notif = Notification(
                title="Напоминание",
                message=r.text,
                created_by_user_id=r.user_id,
                audience_type="single",
            )
            db.add(notif)
            db.flush()
            db.add(
                NotificationRecipient(
                    notification_id=notif.id,
                    user_id=r.user_id,
                    is_read=False,
                )
            )

            link = (
                db.query(TelegramLink)
                .filter(
                    TelegramLink.user_id == r.user_id,
                    TelegramLink.chat_id.isnot(None),
                )
                .first()
            )
            if r.recur_every:
                # После простоя бота пропущенные циклы не доставляем по одному.
                r.remind_at = latest_occurrence(r.remind_at, r.recur_every, r.recur_unit, now)
            if link:
                tg_targets.append((int(link.chat_id), r.user_id, r.text, r.id, r.remind_at))

            r.sent = True
            r.sent_at = now
        db.commit()

    print(f"delivered {len(due)} reminder(s), tg={len(tg_targets)}", flush=True)
    for chat_id, user_id, text, reminder_id, remind_at in tg_targets:
        text = f"⏰ <b>Напоминание</b>\n\n{html.escape(_cut(text))}"
        try:
            bot.send_message(chat_id, text, reply_markup=_reminder_keyboard(reminder_id))
        except Exception as e:  # noqa: BLE001
            print(f"reminder send failed for {chat_id}: {_describe_error(e)}", flush=True)
            if not _is_permanent(e):
                _queue_retry(user_id, text, reminder_id, remind_at)


def _redeliver_unacked() -> None:
    """Повторная доставка напоминаний без ответа + перепланирование
    повторяющихся, у которых пропущен целый цикл.

    Интервал и максимум повторов — настройки пользователя
    (reminder_repeat_min = 0 отключает повторы). Повторы шлём только в TG:
    в колокольчике уведомление и так висит непрочитанным. Повтор засчитываем
    после отправки, чтобы сбой сети не расходовал лимит.
    """
    now = datetime.now()
    waiting = {item.reminder_id for item in _retry_queue.copy()}
    # (chat_id, text, reminder_id, remind_at, n, total)
    tg_targets: list[tuple[int, str, int, datetime, int, int]] = []

    with SessionLocal() as db:
        rows = (
            db.query(Reminder, User)
            .join(User, User.id == Reminder.user_id)
            .filter(
                Reminder.sent == True,  # noqa: E712
                Reminder.ack.is_(None),
            )
            .all()
        )
        if not rows:
            return

        links = {
            link.user_id: link.chat_id
            for link in db.query(TelegramLink).filter(TelegramLink.chat_id.isnot(None)).all()
        }

        for r, u in rows:
            # Наступил следующий цикл повторяющегося — возвращаем в очередь,
            # следующий тик доставит его.
            if r.recur_every and add_interval(r.remind_at, r.recur_every, r.recur_unit) <= now:
                catch_up_recurring(r, now)
                continue

            if r.id in waiting:  # ещё не дошло само напоминание
                continue

            repeat_min = u.reminder_repeat_min or 0
            repeat_max = u.reminder_repeat_max or 0
            if repeat_min <= 0 or r.repeat_count >= repeat_max:
                continue
            if r.sent_at is None or now < r.sent_at + timedelta(minutes=repeat_min):
                continue

            chat_id = links.get(r.user_id)
            if chat_id is None:
                continue

            tg_targets.append(
                (int(chat_id), r.text, r.id, r.remind_at, r.repeat_count + 1, repeat_max)
            )
        db.commit()

    for chat_id, text, reminder_id, remind_at, n, total in tg_targets:
        try:
            bot.send_message(
                chat_id,
                f"🔔 <b>Напоминание</b> <i>(повтор {n}/{total})</i>\n\n{html.escape(_cut(text))}",
                reply_markup=_reminder_keyboard(reminder_id),
            )
        except Exception as e:  # noqa: BLE001
            print(f"reminder repeat failed for {chat_id}: {_describe_error(e)}", flush=True)
            if not _is_permanent(e):
                return  # остальные тоже подождут следующего тика

        with SessionLocal() as db:
            r = _unanswered_reminder(db, reminder_id, remind_at)
            if r is not None:
                r.repeat_count = n
                r.sent_at = datetime.now()
                db.commit()


def _reminders_loop() -> None:
    """Каждые ~30 сек проверяем наступившие напоминания. Как и дайджест,
    тело обёрнуто в try/except, чтобы разовая ошибка не убила поток."""
    print("reminders loop started", flush=True)
    while True:
        try:
            _retry_failed_sends()
        except Exception as e:  # noqa: BLE001
            print(f"retry loop error: {_describe_error(e)}", flush=True)
        try:
            _deliver_due_reminders()
        except Exception as e:  # noqa: BLE001
            print(f"reminders loop error: {_describe_error(e)}", flush=True)
        try:
            _redeliver_unacked()
        except Exception as e:  # noqa: BLE001
            print(f"redeliver loop error: {_describe_error(e)}", flush=True)
        _time.sleep(30)


# ---------------------------------------------------------------- schedule change alerts


# Одно вечно падающее сообщение не должно держать очередь остальных.
SCHEDULE_ALERT_MAX_AGE = timedelta(days=2)


def _deliver_schedule_alerts() -> None:
    """Отправить очередь уведомлений. Попытки расходует только отказ самого
    Telegram; при временной ошибке очередь ждёт следующего прохода."""
    targets: list[tuple[int, int, str]] = []
    with SessionLocal() as db:
        rows = (
            db.query(ScheduleSyncAlert)
            .filter(
                ScheduleSyncAlert.telegram_sent_at.is_(None),
                ScheduleSyncAlert.attempts < 10,
                ScheduleSyncAlert.created_at >= datetime.utcnow() - SCHEDULE_ALERT_MAX_AGE,
            )
            .order_by(ScheduleSyncAlert.created_at.asc(), ScheduleSyncAlert.id.asc())
            .limit(20)
            .all()
        )
        for alert in rows:
            link = (
                db.query(TelegramLink)
                .filter(
                    TelegramLink.user_id == alert.user_id,
                    TelegramLink.chat_id.isnot(None),
                )
                .first()
            )
            if link is None:
                alert.telegram_sent_at = datetime.now()
                continue
            targets.append((alert.id, int(link.chat_id), alert.message))
        db.commit()

    for alert_id, chat_id, message in targets:
        try:
            bot.send_message(
                chat_id,
                "📚 <b>Расписание изменилось</b>\n\n" + html.escape(_cut(message)),
            )
        except Exception as exc:  # noqa: BLE001
            print(f"schedule alert send failed for {chat_id}: {_describe_error(exc)}", flush=True)
            if not _is_permanent(exc):
                return
            with SessionLocal() as db:
                row = db.query(ScheduleSyncAlert).filter(ScheduleSyncAlert.id == alert_id).first()
                if row is not None:
                    row.attempts += 1
                    db.commit()
            continue

        with SessionLocal() as db:
            row = db.query(ScheduleSyncAlert).filter(ScheduleSyncAlert.id == alert_id).first()
            if row is not None:
                row.telegram_sent_at = datetime.now()
                db.commit()


def _schedule_alerts_loop() -> None:
    print("schedule alerts loop started", flush=True)
    while True:
        try:
            _deliver_schedule_alerts()
        except Exception as exc:  # noqa: BLE001
            print(f"schedule alerts loop error: {_describe_error(exc)}", flush=True)
        _time.sleep(30)


# ---------------------------------------------------------------- entrypoint


def _set_commands() -> None:
    """Меню команд (кнопка «/» в чате)."""
    try:
        bot.set_my_commands(
            [
                types.BotCommand("menu", "Меню с кнопками"),
                types.BotCommand("today", "План на сегодня"),
                types.BotCommand("add", "Задача в план на сегодня"),
                types.BotCommand("remind", "Поставить напоминание"),
                types.BotCommand("reminders", "Активные напоминания"),
                types.BotCommand("inbox", "Добавить во «Входящие»"),
                types.BotCommand("help", "Помощь"),
            ]
        )
    except Exception as e:  # noqa: BLE001
        print(f"set_my_commands failed: {_describe_error(e)}", flush=True)


def _skip_pending_updates() -> None:
    """Дождаться Telegram и отбросить накопившееся за простой. Параметр
    skip_pending делает этот запрос без защиты: сбой сети завершил бы процесс
    вместе с фоновыми потоками."""
    delay = 3
    while True:
        try:
            bot.get_updates(offset=-1)
            return
        except Exception as e:  # noqa: BLE001
            print(f"startup failed, retry in {delay}s: {_describe_error(e)}", flush=True)
            _time.sleep(delay)
            delay = min(delay * 2, 60)


def main() -> None:
    _set_commands()
    threading.Thread(target=_digest_loop, daemon=True).start()
    threading.Thread(target=_reminders_loop, daemon=True).start()
    threading.Thread(target=_schedule_alerts_loop, daemon=True).start()
    _skip_pending_updates()
    print("Telegram bot started (long polling)…", flush=True)
    try:
        bot.infinity_polling(timeout=30)
    except Exception as e:  # noqa: BLE001
        # Без traceback: в тексте сетевой ошибки есть URL с токеном.
        print(f"polling failed: {_describe_error(e)}", flush=True)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
