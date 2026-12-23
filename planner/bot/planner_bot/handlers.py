"""Диалог с пользователем: команды, тексты и нажатия кнопок.

telebot берёт первый подходящий обработчик, поэтому порядок объявления важен:
handle_text ловит любой текст и должен быть последним.
"""

from __future__ import annotations

import html
from datetime import date, datetime, timedelta

from telebot import types

from planner_bot.client import bot
from planner_bot.keyboards import (
    BTN_DAY,
    BTN_HELP,
    BTN_INBOX,
    BTN_REMIND,
    BTN_TODAY,
    BTN_WEEK,
    MAIN_LABELS,
    capture_keyboard,
    day_picker_kb,
    main_reply_kb,
    reminders_menu,
    today_keyboard,
)
from planner_bot.linking import (
    return_link_attempt,
    take_link_attempt,
    try_link,
    user_id_for_chat,
)
from planner_bot.message_text import (
    REMINDER_LIMIT,
    RU_WD,
    parse_hhmm,
    saved_inbox_text,
    saved_text,
)
from planner_bot.plan import (
    add_day_task,
    add_inbox,
    add_week_task,
    format_plan,
    toggle_day_task,
)
from planner_bot.reminders import (
    ack_reminder,
    add_reminder,
    delete_reminder,
    snooze_reminder,
)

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


@bot.message_handler(commands=["start"])
def handle_start(message):
    parts = (message.text or "").split(maxsplit=1)
    code = parts[1] if len(parts) > 1 else ""

    if code:
        # Не по чату: один аккаунт может перебирать коды из многих групп.
        sender_id = message.from_user.id if message.from_user else message.chat.id
        if not take_link_attempt(sender_id):
            bot.reply_to(message, "Слишком много попыток. Попробуй ещё раз через 15 минут.")
            return
        if try_link(message.chat.id, code):
            return_link_attempt(sender_id)
            bot.send_message(
                message.chat.id,
                "✅ <b>Аккаунт привязан!</b>\nПользуйся кнопками снизу 👇",
                reply_markup=main_reply_kb(),
            )
            return

    if user_id_for_chat(message.chat.id):
        bot.send_message(
            message.chat.id,
            "С возвращением 👋 Выбирай действие снизу.",
            reply_markup=main_reply_kb(),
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
    user_id = user_id_for_chat(message.chat.id)
    if not user_id:
        bot.reply_to(message, "Сначала привяжи аккаунт: /start КОД")
        return
    bot.send_message(
        message.chat.id, "📋 Меню — выбирай снизу 👇", reply_markup=main_reply_kb()
    )


@bot.message_handler(func=lambda m: (m.text or "") in MAIN_LABELS)
def handle_main_buttons(message):
    user_id = user_id_for_chat(message.chat.id)
    if not user_id:
        bot.reply_to(message, "Сначала привяжи аккаунт: /start КОД")
        return

    label = message.text
    if label == BTN_TODAY:
        today = date.today()
        bot.send_message(
            message.chat.id,
            format_plan(user_id, today),
            reply_markup=today_keyboard(user_id, today),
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
        text, kb = reminders_menu(user_id)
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
        reply_markup=day_picker_kb(),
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
    label = f"{RU_WD[day.weekday()]} {day.day:02d}.{day.month:02d}"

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
        add_week_task(pending["user_id"], text, day)
        result = f"📅 В план на неделю ({label}): {saved_text(text)}"
    else:
        add_day_task(pending["user_id"], text, day)
        result = f"🗓 В план дня ({label}): {saved_text(text)}"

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

    parsed = parse_hhmm(raw)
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

    add_reminder(user_id, text, remind_at)
    label = f"{RU_WD[day.weekday()]} {day.day:02d}.{day.month:02d}"
    bot.reply_to(
        message,
        f"⏰ Напомню {label} в {hh:02d}:{mm:02d}: {saved_text(text, REMINDER_LIMIT)}",
    )


@bot.callback_query_handler(func=lambda c: c.data and c.data.startswith("rem:"))
def cb_reminders(call):
    chat_id = call.message.chat.id
    user_id = user_id_for_chat(chat_id)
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
        deleted = delete_reminder(user_id, int(parts[2]))
        bot.answer_callback_query(call.id, "Удалено" if deleted else "Уже удалено")
        text, kb = reminders_menu(user_id)
        try:
            bot.edit_message_text(
                text, chat_id, call.message.message_id, reply_markup=kb
            )
        except Exception:  # noqa: BLE001
            pass


@bot.message_handler(commands=["remind"])
def handle_remind(message):
    user_id = user_id_for_chat(message.chat.id)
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
    user_id = user_id_for_chat(message.chat.id)
    if not user_id:
        bot.reply_to(message, "Сначала привяжи аккаунт: /start КОД")
        return
    text, kb = reminders_menu(user_id)
    bot.send_message(message.chat.id, text, reply_markup=kb)


@bot.message_handler(commands=["add"])
def handle_add(message):
    user_id = user_id_for_chat(message.chat.id)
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

    add_day_task(user_id, title, date.today())
    bot.reply_to(message, f"🗓 Добавил в план на сегодня: {saved_text(title)}")


@bot.message_handler(commands=["today"])
def handle_today(message):
    user_id = user_id_for_chat(message.chat.id)
    if not user_id:
        bot.reply_to(message, "Сначала привяжи аккаунт: /start КОД")
        return
    today = date.today()
    bot.send_message(
        message.chat.id,
        format_plan(user_id, today),
        reply_markup=today_keyboard(user_id, today),
    )


@bot.message_handler(commands=["inbox", "in"])
def handle_inbox(message):
    user_id = user_id_for_chat(message.chat.id)
    if not user_id:
        bot.reply_to(message, "Сначала привяжи аккаунт: /start КОД")
        return

    parts = (message.text or "").split(maxsplit=1)
    text = parts[1].strip() if len(parts) > 1 else ""
    if not text:
        bot.reply_to(message, "Напиши текст: <code>/inbox Позвонить врачу</code>")
        return

    add_inbox(user_id, text)
    bot.reply_to(message, f"📥 Во «Входящие»: {saved_inbox_text(text)}")


@bot.message_handler(func=lambda m: True, content_types=["text"])
def handle_text(message):
    text = (message.text or "").strip()

    # Неизвестные команды не обрабатываем как текст.
    if text.startswith("/"):
        bot.reply_to(message, "Не знаю такую команду. Список — /help")
        return

    user_id = user_id_for_chat(message.chat.id)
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
        reply_markup=capture_keyboard(),
    )


@bot.callback_query_handler(func=lambda c: c.data and c.data.startswith("tgl:"))
def cb_toggle(call):
    user_id = user_id_for_chat(call.message.chat.id)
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

    found = toggle_day_task(user_id, task_id, status)
    today = date.today()
    try:
        bot.edit_message_text(
            format_plan(user_id, today),
            call.message.chat.id,
            call.message.message_id,
            reply_markup=today_keyboard(user_id, today),
        )
    except Exception:  # noqa: BLE001 — например, "message is not modified"
        pass
    bot.answer_callback_query(call.id, "Готово" if found else "Задача уже удалена")


@bot.callback_query_handler(func=lambda c: c.data and c.data.startswith("cap:"))
def cb_capture(call):
    user_id = user_id_for_chat(call.message.chat.id)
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
        add_day_task(user_id, text, date.today())
        result = f"🗓 В план на сегодня: {saved_text(text)}"
    else:
        add_inbox(user_id, text)
        result = f"📥 Во «Входящие»: {saved_inbox_text(text)}"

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
    add_day_task(user_id, text, date.today())
    bot.reply_to(message, f"🗓 В план на сегодня: {saved_text(text)}")


def _step_add_inbox(message, user_id):
    if _left_for_menu(message):
        return
    text = (message.text or "").strip()
    if not text or text.startswith("/"):
        bot.reply_to(message, "Отменено.")
        return
    add_inbox(user_id, text)
    bot.reply_to(message, f"📥 Во «Входящие»: {saved_inbox_text(text)}")


# Бот больше не шлёт кнопки menu:*, но они могли остаться в старых сообщениях.
@bot.callback_query_handler(func=lambda c: c.data and c.data.startswith("menu:"))
def cb_menu(call):
    user_id = user_id_for_chat(call.message.chat.id)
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
            format_plan(user_id, today),
            reply_markup=today_keyboard(user_id, today),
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


@bot.callback_query_handler(func=lambda c: c.data and c.data.startswith("rsnz:"))
def cb_snooze(call):
    user_id = user_id_for_chat(call.message.chat.id)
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

    new_at = snooze_reminder(user_id, reminder_id, remind_at)
    if new_at is None:
        bot.answer_callback_query(call.id, "Напоминание уже удалено")
        return

    label = (
        f"{RU_WD[new_at.weekday()]} {new_at.day:02d}.{new_at.month:02d} "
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


@bot.callback_query_handler(func=lambda c: c.data and c.data.startswith("rack:"))
def cb_ack(call):
    user_id = user_id_for_chat(call.message.chat.id)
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

    result = ack_reminder(user_id, reminder_id, status)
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
            f"{RU_WD[next_at.weekday()]} {next_at.day:02d}.{next_at.month:02d} "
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
