from __future__ import annotations

from datetime import date
from datetime import time as _time
from typing import Annotated, Any, List, Literal, Protocol

from pydantic import AfterValidator, BaseModel, Field

class NotificationCreateIn(BaseModel):
    title: str
    message: str
    audience_type: Literal["single", "group", "all"]
    user_ids: list[int] = []

class NotificationOut(BaseModel):
    id: int
    title: str
    message: str
    created_at: str
    is_read: bool

class NotificationCountOut(BaseModel):
    unread_count: int


class ScheduleSubscriptionIn(BaseModel):
    feed_url: str | None = None
    subgroup: Literal["1", "2", "all"] = "all"


class ScheduleSubscriptionOut(BaseModel):
    connected: bool
    feed_url_masked: str | None = None
    subgroup: Literal["1", "2", "all"] = "all"
    last_synced_at: str | None = None
    last_attempt_at: str | None = None
    last_error: str | None = None
    auto_sync_times: list[str] = ["08:00", "20:00"]


class ScheduleSyncResultOut(BaseModel):
    unchanged: bool = False
    added: int = 0
    updated: int = 0
    removed: int = 0
    protected_days: int = 0
    events: int = 0


class ScheduleEventOut(BaseModel):
    id: int
    day: date
    start_time: str
    end_time: str
    duration_min: int
    subject: str
    teacher: str | None = None
    location: str | None = None
    lesson_type: Literal["lecture", "practice", "lab", "other"]
    subgroup: str | None = None
    conference_url: str | None = None


class ScheduleWeekOut(BaseModel):
    connected: bool
    subgroup: Literal["1", "2", "all"] = "all"
    events: list[ScheduleEventOut] = []


class ReminderIn(BaseModel):
    text: str
    remind_at: str  # "YYYY-MM-DDTHH:MM" (локальное время)
    # Повторяемость: каждые recur_every единиц recur_unit; оба либо заданы, либо нет.
    recur_every: int | None = None
    recur_unit: Literal["day", "week", "month"] | None = None

class ReminderOut(BaseModel):
    id: int
    text: str
    remind_at: str
    sent: bool
    kind: str = "manual"
    recur_every: int | None = None
    recur_unit: str | None = None
    ack: str | None = None

class ReminderSnoozeIn(BaseModel):
    # На сколько минут отложить (1 мин … 7 дней).
    minutes: int

class ReminderAckIn(BaseModel):
    # Ответ на сработавшее напоминание: done останавливает повторы
    # (и отмечает задачу-источник выполненной), read — только останавливает.
    status: Literal["done", "read"]

class UserShortOut(BaseModel):
    id: int
    email: str
    username: str
    role: str

MAX_CATEGORY_KEYWORDS = 100
MAX_KEYWORD_LENGTH = 100


def keyword_key(word: str) -> str:
    """Ключ сравнения слов: регистр и ё/е не различаются."""
    return word.lower().replace("ё", "е")


def clean_keywords(words: list[str]) -> list[str]:
    """Убрать лишние пробелы, пустые слова и повторы; регистр букв сохраняется."""
    unique: dict[str, str] = {}
    for raw in words:
        word = " ".join(raw.split())
        if word:
            unique.setdefault(keyword_key(word), word)
    return list(unique.values())


def _validate_keywords(words: list[str]) -> list[str]:
    cleaned = clean_keywords(words)
    if len(cleaned) > MAX_CATEGORY_KEYWORDS:
        raise ValueError(f"В категории может быть не больше {MAX_CATEGORY_KEYWORDS} слов")
    if any(len(word) > MAX_KEYWORD_LENGTH for word in cleaned):
        raise ValueError(f"Слово не может быть длиннее {MAX_KEYWORD_LENGTH} символов")
    return cleaned


Keywords = Annotated[list[str], AfterValidator(_validate_keywords)]


class CategoryIn(BaseModel):
    title: str = Field(max_length=50)
    color: str
    icon: str = "tag"
    keywords: Keywords | None = None


class CategoryUpdateIn(BaseModel):
    title: str = Field(max_length=50)
    color: str
    icon: str = "tag"
    # None — слова не менять: их не присылают старый фронтенд и MCP.
    keywords: Keywords | None = None


class CategoryOut(BaseModel):
    id: int
    key: str
    title: str
    color: str
    icon: str = "tag"
    keywords: list[str]


class MessageOut(BaseModel):
    message: str

class FeedbackIn(BaseModel):
    category: str
    type: str
    name: str | None = None
    contact: str | None = None
    message: str


class FeedbackOut(BaseModel):
    id: int
    category: str
    type: str
    name: str | None = None
    contact: str | None = None
    message: str
    created_at: str
    status: str
    developer_reply: str | None = None
    developer_replied_at: str | None = None
    screenshots: list[str] | None = None

class FeedbackReplyIn(BaseModel):
    reply: str

class FeedbackStatusUpdateIn(BaseModel):
    status: Literal["new", "in_progress", "resolved"]

class TaskCategoryRow(Protocol):
    id: int
    key: str
    title: str
    color: str
    icon: str
    keywords: list[str]


class UserRegisterIn(BaseModel):
    email: str
    username: str
    password: str


class UserLoginIn(BaseModel):
    email: str
    password: str


class UserProfileUpdateIn(BaseModel):
    username: str
    avatar: str | None = None


class UserPasswordUpdateIn(BaseModel):
    current_password: str
    new_password: str


class UserThemeUpdateIn(BaseModel):
    theme: Literal["light", "dark"]


class UserDayStartUpdateIn(BaseModel):
    default_day_start_time: str  # "HH:MM" or "HH:MM:SS"


class UserReminderSettingsIn(BaseModel):
    task_reminder_lead_min: int  # дефолт «за N минут» для задач дня
    reminder_repeat_min: int     # интервал повторной доставки, 0 = выключено
    reminder_repeat_max: int     # максимум повторов
    goal_deadline_days: int      # предупреждать о дедлайне цели за N дней, 0 = выключено


class UserHomeSettingsIn(BaseModel):
    """Вид главной страницы. None = не менять."""
    home_titles_hidden: bool | None = None
    home_cards_clickable: bool | None = None
    home_tabs_hidden: bool | None = None


class UserResponse(BaseModel):
    id: int
    email: str
    username: str
    role: str
    avatar: str | None = None
    theme: str = "light"
    default_day_start_time: str = "06:00"
    task_reminder_lead_min: int = 10
    reminder_repeat_min: int = 30
    reminder_repeat_max: int = 3
    goal_deadline_days: int = 3
    daily_successes_enabled: bool = False
    home_titles_hidden: bool = False
    home_cards_clickable: bool = False
    home_tabs_hidden: bool = False


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"


class SessionOut(BaseModel):
    id: int
    user_agent: str | None = None
    ip_address: str | None = None
    created_at: str
    last_seen_at: str
    is_current: bool = False


class AccountDeleteIn(BaseModel):
    password: str


class SubTask(BaseModel):
    id: int | None = None
    title: str
    done: bool = False


class TaskIn(BaseModel):
    title: str
    start_time: str | None = None
    start_day_offset: int | None = None
    duration_min: int | None = None
    priority: str = "medium"
    category: str | None = None
    status: int = 0
    subtasks: List[SubTask] = []
    insert_before_id: int | None = None
    source_week_task_id: int | None = None
    # Напомнить за N минут до начала. None = не менять (в PATCH),
    # отрицательное значение = снять напоминание. Не больше года: дальше время
    # напоминания выходит за пределы календаря и колонки.
    remind_lead_min: int | None = Field(default=None, le=525_600)
    # Якорь для задач без start_time (режим «Длительность»): "HH:MM",
    # снимок текущего computed_start_time с фронта. None = не менять.
    remind_anchor_time: str | None = None
    remind_anchor_day_offset: int | None = None

class VolumeProgressOut(BaseModel):
    """Прогресс объёмной недельной задачи, к которой относится дневная."""
    week_task_id: int
    target: int | None = None
    unit: str | None = None
    done_total: int = 0
    done_today: int = 0
    # "task" — цель на весь период задачи, "week" — на каждую неделю (повтор).
    period: Literal["task", "week"] = "task"


class VolumeLogIn(BaseModel):
    # Сколько сделано в этот день (абсолютное значение за день, не прибавка).
    done: int = Field(ge=0, le=1_000_000)


class TaskOut(TaskIn):
    id: int
    day: date
    start_day_offset: int = 0
    # Без ограничения из TaskIn: ранее сохранённое значение не должно мешать открыть день.
    remind_lead_min: int | None = None
    order_index: int = 0
    dismissed: bool = False
    schedule_lesson_type: Literal["lecture", "practice", "lab", "other"] | None = None
    volume: VolumeProgressOut | None = None


class DayTaskReorderIn(BaseModel):
    ordered_ids: list[int]


class DayNoteOut(BaseModel):
    day: date
    text: str


class DayNoteIn(BaseModel):
    text: str


class DaySettingsIn(BaseModel):
    start_time: str


class WeekImportCandidateOut(BaseModel):
    week_task_id: int
    import_day: date
    title: str
    category: str | None = None
    important: bool = False
    task_type: str = "normal"
    subtasks: list[SubTask] = []
    start_date: date | None = None
    end_date: date | None = None
    is_overdue: bool = False

class ImportWeekTaskItemIn(BaseModel):
    week_task_id: int
    import_day: date
    is_overdue: bool = False

class ImportWeekTasksIn(BaseModel):
    target_day: date
    items: list[ImportWeekTaskItemIn]


class WeekSubTask(BaseModel):
    id: int | None = None
    title: str
    done: bool = False


class WeekTaskIn(BaseModel):
    name: str
    start_date: date
    end_date: date
    category: str | None = None
    important: bool = False
    status: int = 0
    task_type: str = "normal"
    repeat_days: list[int] = []
    volume_value: int | None = None
    volume_unit: str | None = Field(default=None, max_length=24)
    subtasks: list[WeekSubTask] = []


class WeekTaskOut(WeekTaskIn):
    id: int
    order_index: int = 0
    # Только для объёмных: сколько сделано (у повторяющихся — за эту неделю)
    # и сколько в каждый день недели ("YYYY-MM-DD" -> количество).
    volume_done: int = 0
    day_volume: dict[str, int] = {}
    # Только для recurring: статус реального DayTask на каждый день недели
    # ("YYYY-MM-DD" -> 0|1). Даты без записи ещё не созданы
    # (см. services/week_days.py).
    day_status: dict[str, int] = {}


class WeekTaskReorderIn(BaseModel):
    ordered_ids: list[int]


class WeekTaskVolumeIn(BaseModel):
    """Отметка объёма из плана недели: сколько сделано в конкретный день."""
    day: date
    done: int = Field(ge=0, le=1_000_000)


class WeekTaskWeekStatusIn(BaseModel):
    """Массовое «выполнено/не выполнено» для всех дней recurring-задачи
    в пределах одной недели (чекбокс в плане недели)."""
    week_start: date
    status: int = 0


class WeekTaskDatesIn(BaseModel):
    """Новые даты задачи; from_* — те, что видел клиент, week_start — неделя для
    прогресса в ответе."""
    start_date: date
    end_date: date
    from_start_date: date
    from_end_date: date
    week_start: date | None = None


class WeekTaskMoveDayIn(BaseModel):
    """Перенос одного дня повторяющейся задачи."""
    from_day: date
    to_day: date
    week_start: date | None = None


class WeekTaskRepeatDaysIn(BaseModel):
    """Какие дни повтора добавить и какие убрать; остальных запрос не касается."""
    add: list[date] = []
    remove: list[date] = []
    week_start: date | None = None


class WeekTaskDayStatusIn(BaseModel):
    day: date
    status: Literal[0, 1]


class WeekTaskStatusIn(BaseModel):
    status: Literal[0, 1]
    week_start: date | None = None


class TemplateTask(BaseModel):
    title: str
    start_time: str | None = None
    start_day_offset: int = 0
    duration_min: int | None = None
    priority: str = "medium"
    category: str | None = None
    subtasks: list[SubTask] = []
    # Место при применении к дню: «start» — перед уже стоящими задачами,
    # «end» — после всех, None — вслед за стоящими. Для задач с точным
    # временем не действует.
    placement: Literal["start", "end"] | None = None


class DayTemplateIn(BaseModel):
    name: str
    color: str = "#f0e7ff"
    tasks: list[TemplateTask]
    day_start: str | None = None


class DayTemplatePatch(BaseModel):
    name: str | None = None
    color: str | None = None
    tasks: list[TemplateTask] | None = None
    day_start: str | None = None


class DayTemplateOut(BaseModel):
    id: int
    name: str
    color: str
    tasks: list[TemplateTask]
    day_start: str | None = None


class WeekTemplateTaskIn(BaseModel):
    name: str
    category: str | None = None
    important: bool = False
    status: int = 0
    task_type: str = "normal"
    repeat_days: list[int] = []
    volume_value: int | None = None
    volume_unit: str | None = None
    start_offset: int = 0
    end_offset: int = 0
    subtasks: list[WeekSubTask] = []


class WeekTemplateIn(BaseModel):
    name: str
    color: str = "#f0e7ff"
    tasks: list[WeekTemplateTaskIn]


class WeekTemplatePatch(BaseModel):
    name: str | None = None
    color: str | None = None
    tasks: list[WeekTemplateTaskIn] | None = None


class WeekTemplateOut(BaseModel):
    id: int
    name: str
    color: str
    tasks: list[WeekTemplateTaskIn]


class WeekTemplateApplyIn(BaseModel):
    week_start: date


class WeekTaskRow(Protocol):
    id: int
    name: str
    start_date: date
    end_date: date
    category: str | None
    important: bool
    status: int
    subtasks: Any
    order_index: int
    task_type: str
    repeat_days: Any
    volume_value: int | None
    source_week_task_id: int | None


class WeekTemplateRow(Protocol):
    id: int
    name: str
    color: str
    tasks_json: Any

class GoalStageIn(BaseModel):
    title: str
    done: bool = False
    planned_date: date | None = None
    # Позиция этапа. None при создании → назначается как max+1 (в конец);
    # при обновлении None → порядок не трогаем. Задаётся явно, когда фронт
    # сохраняет перетащенный порядок этапов.
    order_index: int | None = None


class GoalStageOut(BaseModel):
    id: int
    title: str
    done: bool
    order_index: int
    planned_date: date | None = None


class GoalIn(BaseModel):
    title: str
    description: str | None = None
    color: str = "#7ECF8A"
    status: str = "active"
    goal_type: str = "one_time"
    target_date: date | None = None
    repeat_unit: str | None = None
    has_stages: bool = False
    schedule_mode: str | None = None
    category_key: str | None = None

class GoalOut(BaseModel):
    id: int
    title: str
    description: str | None = None
    color: str
    status: str
    order_index: int
    created_at: str
    goal_type: str = "one_time"
    target_date: date | None = None
    repeat_unit: str | None = None
    has_stages: bool = False
    schedule_mode: str | None = None
    category_key: str | None = None
    stages: list[GoalStageOut] = []
    progress: float = 0.0
    day_done: bool = False
    is_focus: bool = False


class GoalReorderIn(BaseModel):
    ordered_ids: list[int]


class GoalStageReorderIn(BaseModel):
    ordered_ids: list[int]


class GoalWeekItemOut(BaseModel):
    id: str
    kind: str
    goal_id: int
    stage_id: int | None = None
    goal_title: str
    title: str
    meta: str | None = None
    color: str
    done: bool


class GoalWeekItemToggleIn(BaseModel):
    kind: str
    goal_id: int
    stage_id: int | None = None
    week_start: date


class GoalWeekMarkerOut(BaseModel):
    # Одна отметка цели в конкретный день недели. kind:
    #   "stage"     — этап цели (переключается toggle week-item, stage);
    #   "recurring" — чек-ин регулярной цели за этот день (toggle day-item);
    #   "deadline"  — дедлайн одноразовой цели (toggle week-item, goal).
    date: date
    kind: str
    stage_id: int | None = None
    title: str
    done: bool


class GoalWeekRowOut(BaseModel):
    goal_id: int
    title: str
    color: str
    category_key: str | None = None
    done: bool = False
    markers: list[GoalWeekMarkerOut]


class DaySettingsRow(Protocol):
    id: int
    day: date
    start_time: _time


class DayTemplateRow(Protocol):
    id: int
    name: str
    color: str
    tasks_json: Any
    day_start: str | None


class DayTaskRow(Protocol):
    id: int
    day: date
    title: str
    start_time: _time | None
    start_day_offset: int
    duration_min: int | None
    priority: str
    category: str | None
    status: int
    subtasks: Any
    order_index: int
    source_week_task_id: int | None
    remind_lead_min: int | None
    remind_anchor_time: Any | None
    remind_anchor_day_offset: int




class GoalDayItemToggleIn(BaseModel):
    goal_id: int
    stage_id: int | None = None
    day: date


class OverdueTaskOut(BaseModel):
    id: int
    title: str
    category: str | None = None
    category_color: str | None = None
    priority: str
    day: date
    source_week_task_id: int | None = None
    week_start_date: date | None = None
    week_end_date: date | None = None
    subtasks: List[SubTask] = []


class RescheduleIn(BaseModel):
    new_date: date


class InboxTaskIn(BaseModel):
    title: str
    description: str | None = None
    priority: str = "medium"
    category: str | None = None
    subtasks: List[SubTask] = []


class InboxTaskUpdateIn(BaseModel):
    title: str | None = None
    description: str | None = None
    priority: str | None = None
    category: str | None = None
    subtasks: List[SubTask] | None = None


class InboxTaskOut(BaseModel):
    id: int
    title: str
    description: str | None = None
    priority: str
    category: str | None = None
    subtasks: List[SubTask] = []
    created_at: str
    assigned_at: str | None = None
    completed_at: str | None = None


class InboxAssignDayIn(BaseModel):
    day: date


class InboxAssignWeekIn(BaseModel):
    week_start: date
