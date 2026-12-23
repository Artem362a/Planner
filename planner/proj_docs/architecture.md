# Архитектура

Day Plan — персональный планировщик: план на день/неделю, цели, «Входящие»,
напоминания, статистика. Веб-приложение + Telegram-бот поверх общей БД.

## Компоненты

| Компонент | Стек | Где живёт |
|---|---|---|
| Frontend | React 19, Vite 7, antd, Tailwind, PWA (vite-plugin-pwa) | статика на VDS (nginx, `/var/www/planner`) |
| Backend | FastAPI, SQLAlchemy 2, Alembic, JWT-аутентификация | Docker-контейнер на домашнем ноуте |
| Telegram-бот | pyTelegramBotAPI (telebot), long polling + 3 фоновых потока | Docker-контейнер на ноуте (network_mode: host) |
| БД | PostgreSQL 17, 5 доменных схем | Docker-контейнер на ноуте, volume `postgres_data` |

Backend и бот собираются из одного образа (multi-stage `Dockerfile`),
различаются командой запуска. Бот ходит в БД напрямую через SQLAlchemy
(общие модели из `backend/db.py`), а не через REST API. Правила задач и
напоминаний у REST, MCP и бота общие: все трое вызывают `backend/services/`.

## Инфраструктура

```mermaid
flowchart LR
    U[Пользователь<br/>браузер] -->|http :80| NGINX
    U2[Пользователь<br/>Telegram] --> TG[Telegram API]

    subgraph VDS["VDS (185.68.21.222)"]
        NGINX[nginx<br/>статика фронта +<br/>прокси /api]
        FRPS[frps :7000<br/>вход туннеля :8080]
        NGINX -->|/api/* → :8080| FRPS
    end

    subgraph LAPTOP["Домашний ноут (docker compose)"]
        FRPC[frpc] --- BE[backend<br/>FastAPI :8000]
        BE --- PG[(PostgreSQL 17<br/>127.0.0.1:5433)]
        BOT[bot<br/>host network] --- PG
        BOT -->|SOCKS 127.0.0.1:10808| XRAY[xray-прокси]
    end

    FRPS <-->|FRP-туннель| FRPC
    XRAY --> TG
```

Ключевые особенности:

- **FRP-туннель**: у ноута нет белого IP. `frpc` на ноуте пробрасывает
  `127.0.0.1:8000` на VDS как `:8080`; nginx на VDS проксирует `/api/*` туда.
- **Telegram заблокирован по IP в РФ** — бот ходит в Telegram API через
  SOCKS-прокси xray (`TELEGRAM_PROXY`, слушает только `127.0.0.1:10808`),
  поэтому контейнер бота работает в `network_mode: host`
  (см. `docker-compose.override.yml` на ноуте, в git его нет).
- **Время**: приложение хранит наивные локальные даты; всюду `TZ=Europe/Samara`
  (env контейнеров + tzdata в образе). UTC сдвинул бы напоминания на 4 часа.
- Порты Postgres (`127.0.0.1:5433`) и backend (`127.0.0.1:8000`) опубликованы
  только на loopback ноута — снаружи доступа нет, всё ходит через туннель.
- Автозапуск после отключения света: docker/frpc/xray включены в systemd,
  контейнеры с `restart: unless-stopped`, ноут сам включается при подаче питания.

## Запросы фронта к API

Фронт делает запросы на `/api/...`: функции лежат в `frontend/src/api/*.js`, а токен,
JSON и ошибки обрабатывает общий `apiRequest` из `api/client.js`.
Префикс `/api` срезается прокси: в dev — vite dev server, в prod — nginx на VDS.
Роуты backend'а живут без префикса (`/auth/login`, `/reminders`, ...).
Авторизация — `Authorization: Bearer <JWT>`, токен в `localStorage`.

## Деплой

Прод трогаем **только по явной команде** (правило проекта).

```mermaid
flowchart TD
    DEV[Разработка на Windows] --> COMMIT[commit + push в v0.1]
    COMMIT --> BE_DEPLOY["Ноут: git pull +<br/>docker compose up -d --build backend bot"]
    COMMIT --> FE_BUILD["Windows: npm run build (vite)"]
    FE_BUILD --> FE_SHIP["dist → scp на ноут → VDS:<br/>бэкап /var/www/planner.bak.TS →<br/>rsync --delete → chmod 755"]
    BE_DEPLOY --> MIG["alembic upgrade head<br/>(если есть новые миграции)"]
```

- Перед любыми операциями с прод-БД — свежий проверенный дамп
  (`~/backup.sh` на ноуте: `pg_dump` из контейнера → gzip → scp на VDS `/root/backups/`).
- Штатный деплой идёт через GitHub Actions, порядок — в
  [RUNBOOK](../../docs/RUNBOOK.md). Схема выше — прежний ручной порядок.
- `deploy.sh` в репо устарел (ссылается на снесённый systemd-стек) — не использовать.

## Структура репозитория

```
planner/
├── backend/          # FastAPI: main.py, db.py (модели), mcp_server.py
│   ├── routers/      # эндпоинты по доменам (см. api.md)
│   ├── services/     # логика задач, целей, напоминаний — для REST, MCP и бота
│   ├── alembic/      # миграции (см. database.md)
│   └── tests/        # pytest, БД поднимается миграциями в conftest.py
├── bot/              # bot.py — точка входа, planner_bot/ — код (см. bot/README.md)
├── frontend/src/     # React SPA
│   ├── pages/        # страницы
│   ├── components/   # компоненты; planning/day и planning/week — планы дня и недели
│   ├── api/          # запросы к backend, общий помощник — client.js
│   ├── utils/        # общие даты, время, категории, цвета
│   └── styles/       # стили по компонентам и страницам
└── proj_docs/        # эта документация
docker-compose.yml    # postgres + backend + bot
Dockerfile            # общий образ backend/bot
```
