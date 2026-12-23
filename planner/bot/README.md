# Telegram-бот планировщика

Тонкий слой поверх той же БД, что и бэкенд. Работает через long polling
(за NAT, без вебхуков). Запускается на том же хосте, что и бэкенд.

## Что умеет (MVP)

- **Привязка аккаунта**: `/start <код>`. Код берётся в вебе: Аккаунт →
  «Подключить Telegram».
- **Быстрый захват**: любое текстовое сообщение → запись во «Входящие».
- **`/today`**: план на сегодня.
- **Ежедневный дайджест**: план дня + число просроченных задач, в
  `TELEGRAM_DIGEST_HOUR` (по умолчанию 8 утра, время сервера).

## Настройка

1. Создать бота у **@BotFather** → `/newbot` → получить **токен** и **username**.
   Желательно `/setprivacy` → **Disable**, чтобы бот видел обычные сообщения
   (для захвата во «Входящие» в личке это и так работает).

2. В `planner/backend/.env` добавить:
   ```
   TELEGRAM_BOT_TOKEN=123456:ABC...
   TELEGRAM_BOT_USERNAME=my_planner_bot      # без @
   TELEGRAM_DIGEST_HOUR=8                      # опционально
   ```

3. Поставить зависимость бота в venv бэкенда (новый только telebot):
   ```bash
   planner/backend/.venv/bin/pip install pyTelegramBotAPI
   ```

## Запуск

Вручную:
```bash
planner/backend/.venv/bin/python planner/bot/bot.py
```

Как сервис (см. `deploy/planner-bot.service`):
```bash
sudo cp deploy/planner-bot.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now planner-bot.service
sudo systemctl status planner-bot.service
journalctl -u planner-bot.service -f
```

## Привязка аккаунта (для пользователя)

Аккаунт → «Подключить Telegram» → «Открыть бота и привязать» (или вручную
`/start <код>` в боте). Код живёт 15 минут.

## Устройство кода

`bot.py` — точка входа: подключает `planner/backend` и его `.env`, затем
запускает пакет `planner_bot`:

| Модуль | За что отвечает |
|---|---|
| `startup.py` | меню команд, фоновые потоки, long polling |
| `client.py` | единственный экземпляр бота, прокси, логи без токена |
| `handlers.py` | команды, тексты и нажатия кнопок (порядок обработчиков важен) |
| `keyboards.py` | нижнее меню и инлайн-кнопки |
| `message_text.py` | лимиты Telegram, сокращение текста, разбор времени |
| `linking.py` | привязка чата к аккаунту |
| `user_session.py` | сессия базы и пользователь для сервисов бэкенда |
| `plan.py` | план дня и недели, «Входящие»; текст плана |
| `reminders.py` | создание, перенос и ответы на напоминания |
| `reminder_delivery.py` | доставка напоминаний и повторы без ответа |
| `retries.py` | повтор сообщений после временной ошибки |
| `digest.py` | дайджест дня и дедлайны целей |
| `schedule_alerts.py` | изменения расписания |

Правила задач и напоминаний общие с сайтом: бот вызывает сервисы
`planner/backend/services`. Исключение — задача в план дня: бот добавляет её сам,
не закрепляя начало дня.

Тесты: `planner/backend/tests/test_bot.py`.
