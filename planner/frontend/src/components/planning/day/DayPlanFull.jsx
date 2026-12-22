import { useMemo, useState } from "react";
import { VolumeLogControl } from "../VolumeProgress";
import CategoryManagerModal from "../../categories/CategoryManagerModal";
import { PlusIcon, DisclosureIcon } from "../../icons";
import { formatPlanTime } from "../../../utils/time";
import DayGoalsPanel from "../../goals/DayGoalsPanel";
import DailySuccessesButton from "./DailySuccessesButton";
import DayNotes from "./DayNotes";
import DayStartInput from "./DayStartInput";
import ErrorNotice from "./ErrorNotice";
import SubtasksModal from "./SubtasksModal";
import { addLocalDays, formatLocalDate } from "./dayDates";
import FixedTaskShiftModal from "./editor/FixedTaskShiftModal";
import TaskEditorModal from "./editor/TaskEditorModal";
import { useTaskEditor } from "./editor/useTaskEditor";
import { useInsertHover } from "./list/useInsertHover";
import { useReorderAnimation } from "./list/useReorderAnimation";
import { useTaskDrag } from "./list/useTaskDrag";
import { useTaskSelection } from "./list/useTaskSelection";
import { minutesToDurationString, withPlanTimes } from "./planTimes";
import { BellIcon, LessonTypeBadge, ReminderBadge } from "./taskBadges";
import { hexToRgba } from "./taskColors";
import SaveTemplateModal from "./templates/SaveTemplateModal";
import TemplateEditBanner from "./templates/TemplateEditBanner";
import TemplateListModal from "./templates/TemplateListModal";
import TemplateOverflowModal from "./templates/TemplateOverflowModal";
import { useDayTemplates } from "./templates/useDayTemplates";
import DayTimeline from "./timeline/DayTimeline";
import { useCategories } from "./useCategories";
import { useCurrentTime } from "./useCurrentTime";
import { useDayStart } from "./useDayStart";
import { useDayTasks } from "./useDayTasks";
import { useGlobalEvent } from "./useGlobalEvent";
import { useNextDayTasks } from "./useNextDayTasks";
import { useResetOnChange } from "./useResetOnChange";
import { useShownView } from "./useShownView";
import { useTaskActions } from "./useTaskActions";
import { useTaskRefresh } from "./useTaskRefresh";
import WeekImportModal from "./weekImport/WeekImportModal";
import { useWeekImport } from "./weekImport/useWeekImport";

export default function DayPlanFull({ selectedDate, onTemplateModeChange, user }) {
  const dayString = formatLocalDate(selectedDate);
  // Дефолт «напомнить за N минут» из настроек аккаунта.
  const defaultRemindLead = user?.task_reminder_lead_min ?? 10;
  // Шаблон, который редактируется прямо в интерфейсе плана дня.
  const [editingTemplate, setEditingTemplate] = useState(null);
  const isTemplateMode = !!editingTemplate;

  const [viewMode, setViewMode] = useState("timeline");
  // Режим «🔔»: на задачах с временем показываются свичи напоминаний.
  const [remindMode, setRemindMode] = useState(false);
  const [expandedGroupId, setExpandedGroupId] = useState(null);
  const [expandedTaskId, setExpandedTaskId] = useState(null);
  const [subtaskModalTaskId, setSubtaskModalTaskId] = useState(null);
  const [isCategoryManagerOpen, setIsCategoryManagerOpen] = useState(false);
  const [actionError, setActionError] = useState("");
  // Одно на редактор и применение шаблона: пока идёт одно, другое не начать.
  const savingState = useState(false);
  const [isSaving] = savingState;

  const currentTime = useCurrentTime();
  const { categories, reloadCategories } = useCategories();
  const { viewRef, viewKey, watchView } = useShownView(dayString, isTemplateMode);
  useResetOnChange(viewKey, () => setActionError(""));

  const dayTasks = useDayTasks({ dayString, isTemplateMode, viewRef, viewKey });
  const { tasks, tasksLoaded, tasksLoadFailed, loadTasks } = dayTasks;
  const dayStart = useDayStart({
    dayString,
    isTemplateMode,
    viewRef,
    viewKey,
    onError: setActionError,
  });
  const { dayStartTime } = dayStart;
  const plannedTasks = useMemo(() => withPlanTimes(tasks, dayStartTime), [tasks, dayStartTime]);
  const nextDayTasks = useNextDayTasks(
    formatLocalDate(addLocalDays(selectedDate, 1)),
    isTemplateMode
  );

  const selection = useTaskSelection(viewKey);
  const hover = useInsertHover();
  const drag = useTaskDrag({
    dayTasks,
    dayStartTime,
    selection,
    hover,
    viewRef,
    watchView,
    onError: setActionError,
  });
  const setTaskItemRef = useReorderAnimation({
    tasks,
    dragIndex: drag.dragIndex,
    draggedTaskIdsRef: drag.draggedTaskIdsRef,
    dayString,
    isTemplateMode,
  });
  const actions = useTaskActions({
    dayString,
    dayTasks,
    defaultRemindLead,
    onDeleted: selection.deselect,
    onError: setActionError,
  });
  const editor = useTaskEditor({
    dayTasks,
    plannedTasks,
    nextDayTasks,
    dayStartTime,
    categories,
    defaultRemindLead,
    savingState,
    watchView,
    onOpenChange: hover.hide,
    onError: setActionError,
  });
  const weekImport = useWeekImport({
    dayString,
    isTemplateMode,
    loadTasks,
    watchView,
    onError: setActionError,
  });
  const templates = useDayTemplates({
    dayString,
    editingTemplate,
    dayTasks,
    plannedTasks,
    dayStart,
    applyingState: savingState,
    watchView,
    onEditStart: (template) => {
      setEditingTemplate(template);
      setViewMode("list");
      setExpandedTaskId(null);
      onTemplateModeChange?.(template);
    },
    // Реальный день после выхода загружают эффекты, зависящие от isTemplateMode.
    onEditEnd: () => {
      setEditingTemplate(null);
      onTemplateModeChange?.(null);
    },
    onError: setActionError,
  });

  useTaskRefresh({
    isOnHold: editor.isOpen || editor.pendingShift !== null || isSaving || drag.dragIndex !== null,
    isTemplateMode,
    viewRef,
    deletingViewRef: drag.deletingViewRef,
    missedRefreshRef: dayTasks.missedRefreshRef,
    loadTasks,
  });

  useGlobalEvent(window, "open-day-create-task", () => editor.openCreate());
  useGlobalEvent(window, "open-day-import-week", () => weekImport.open());

  const unfinishedCount = tasks.filter((t) => Number(t.status) !== 1).length;

  const subtaskModalTask = plannedTasks.find((t) => t.id === subtaskModalTaskId);
  const actionNotice = (
    <ErrorNotice message={actionError} onClose={() => setActionError("")} />
  );
  const showActionNotice = Boolean(actionError) && !subtaskModalTask;
  const dayNotices = (showActionNotice || tasksLoadFailed) && (
    <>
      {showActionNotice && actionNotice}
      {tasksLoadFailed && (
        <ErrorNotice message="Не удалось загрузить задачи этого дня." onRetry={loadTasks} />
      )}
    </>
  );

  const sidePanel = (
    <aside
      className={
        "day-side-panel" + (isTemplateMode ? " is-template-disabled" : "")
      }
    >
      <DayNotes key={dayString} day={dayString} disabled={isTemplateMode} />

      <DayGoalsPanel selectedDay={dayString} />
    </aside>
  );

  return (
    <div className="day-tasks-page">
      <div className="day-tasks-wrapper">
        {isTemplateMode && <TemplateEditBanner edit={templates.edit} />}

        <div className="day-plan-toolbar">
          <div
            className={
              "day-templates-buttons" +
              (isTemplateMode ? " is-template-disabled" : "")
            }
          >
            <button
              type="button"
              className="secondary-btn"
              disabled={isTemplateMode}
              onClick={templates.save.open}
            >
              Сохранить как шаблон
            </button>

            <button
              type="button"
              className="secondary-btn"
              disabled={isTemplateMode}
              onClick={templates.list.open}
            >
              Применить шаблон
            </button>

            {!isTemplateMode &&
              dayString === formatLocalDate(currentTime) &&
              unfinishedCount > 0 && (
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() =>
                    window.dispatchEvent(new CustomEvent("open-overdue-modal"))
                  }
                  title="Разобрать незакрытые задачи: перенести или отметить"
                >
                  Незакрытые ({unfinishedCount})
                </button>
              )}
          </div>

          <div className="day-toolbar-right">
            {!isTemplateMode && user?.daily_successes_enabled && (
              <DailySuccessesButton key={dayString} day={dayString} categories={categories} onCategoriesChanged={reloadCategories} />
            )}
            {!isTemplateMode && (
              <button
                type="button"
                className={
                  "day-remind-mode-btn" +
                  (remindMode ? " day-remind-mode-btn--active" : "")
                }
                title="Режим напоминаний: отметь задачи, о которых напомнить"
                aria-pressed={remindMode}
                onClick={() => { setRemindMode((prev) => !prev); selection.clear(); }}
              >
                <BellIcon />
              </button>
            )}

            <div className="day-view-toggle" aria-label="Режим отображения">
              <button
                type="button"
                className={viewMode === "timeline" ? "active" : ""}
                onClick={() => { setViewMode("timeline"); selection.clear(); }}
              >
                Таймлайн
              </button>

              <button
                type="button"
                className={viewMode === "list" ? "active" : ""}
                onClick={() => setViewMode("list")}
              >
                Список
              </button>
            </div>
          </div>
        </div>

        {remindMode && !isTemplateMode && (
          <div className="day-remind-mode-hint">
            <BellIcon size={14} /> Нажимай на задачи, чтобы выделить их — бот и
            колокольчик напомнят за {defaultRemindLead} мин до начала. Своё
            время — в редактировании задачи.
          </div>
        )}

        <div className="day-start-bar">
          <span>Начало дня:</span>
          {/* В режиме шаблона начало дня сохраняется вместе с шаблоном
              (кнопка «Сохранить шаблон»), а не в настройки реального дня. */}
          <DayStartInput
            key={isTemplateMode ? "template" : dayString}
            value={dayStartTime}
            disabled={isTemplateMode && !templates.edit.keepsDayStart}
            onChange={dayStart.setDayStartEdit}
            onSave={isTemplateMode ? undefined : dayStart.saveDayStart}
          />
          {isTemplateMode && (
            <label className="day-start-tpl-check" title="При импорте шаблон установит это время начала дня">
              <input
                type="checkbox"
                checked={templates.edit.keepsDayStart}
                onChange={(e) => templates.edit.setKeepsDayStart(e.target.checked)}
              />
              фиксировать в шаблоне
            </label>
          )}
        </div>

        {viewMode !== "list" && dayNotices}

        {viewMode === "list" ? (
          <div className="day-timeline-layout">
          <div className="day-list-pane">
            {selection.isActive && (
              <div className="day-list-selection-actions">
                <span>Выбрано: {selection.selectedIds.length}</span>
                <button type="button" className="secondary-btn" onClick={() => selection.select(tasks.map((t) => t.id))}>Выбрать всё</button>
                <button
                  type="button"
                  className="day-selection-clear"
                  onClick={selection.clear}
                >
                  Снять выделение
                </button>
              </div>
            )}
            <ul className={"day-tasks-list" + (drag.dragIndex !== null ? " day-tasks-list--dragging" : "")}>
            {/* Здесь, а не над списком: там уведомление закрыла бы панель выделения. */}
            {dayNotices && <li>{dayNotices}</li>}
            {plannedTasks.map((t, index) => {
            const nextTask = plannedTasks[index + 1];
            const isHovered = hover.taskId === t.id;
            const isSelected = selection.has(t.id);
            const isInDraggedGroup = drag.draggedTaskIds.includes(t.id);

            return (
              <li key={t.id} className="day-task-hover-wrap">
                {!editor.isOpen && isHovered && hover.side === "top" && (
                  <button
                    type="button"
                    className="day-hover-insert day-hover-insert--top"
                    onMouseEnter={() => hover.show(t.id, "top")}
                    onClick={() => editor.openCreate(t.id)}
                    aria-label="Добавить задачу перед этой"
                  >
                    <PlusIcon width={16} height={16} />
                  </button>
                )}

                <div
                  ref={setTaskItemRef(t.id)}
                  className={
                    "day-task-item" +
                    (t.status === 1 ? " done" : "") +
                    (t.has_time_conflict ? " day-task-item--conflict" : "") +
                    (isHovered ? " day-task-item--hovered" : "") +
                    (isSelected ? " day-task-item--selected" : "") +
                    (isInDraggedGroup ? " day-task-item--group-dragging" : "") +
                    (index === drag.dragIndex ? " day-task-item--dragging" : "") +
                    (remindMode && t.status !== 1 ? " remind-pickable" : "") +
                    (remindMode && t.status !== 1 && t.remind_lead_min != null
                      ? " remind-picked"
                      : "")
                  }
                  onClick={() => {
                    if (remindMode && t.status !== 1) actions.toggleReminder(t);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setActionError("");
                    setRemindMode(false);
                    selection.toggle(t.id);
                  }}
                  aria-selected={isSelected}
                  title={isSelected ? "Выбрано для групповой операции" : "Правый клик — выбрать задачу"}
                  style={{
                    "--task-list-tint": hexToRgba(
                      categories[t.category]?.color,
                      t.status === 1 ? 0.08 : 0.15
                    ),
                  }}
                  data-task-index={index}
                  data-task-id={t.id}
                  onDragOver={(e) => drag.onDragOver(e, t.id)}
                  onDragEnd={drag.onDragEnd}
                  onMouseMove={(e) => {
                    if (!drag.isDragging()) hover.followPointer(e, t.id);
                  }}
                  onMouseLeave={hover.handleLeave}
                >
                  <div
                    className="day-task-drag-handle"
                    draggable
                    onDragStart={(e) => drag.onDragStart(e, t.id)}
                    onMouseEnter={hover.hide}
                    onTouchStart={(e) => drag.onTouchStart(e, t.id)}
                    onTouchMove={drag.onTouchMove}
                    onTouchEnd={drag.onTouchEnd}
                    onTouchCancel={drag.onTouchCancel}
                  >
                    ⋮⋮
                  </div>

                  <label className="day-task-checkbox">
                    <input
                      type="checkbox"
                      checked={selection.isActive ? isSelected : t.status === 1}
                      aria-label={`${selection.isActive ? "Выбрать" : "Выполнить"} задачу: ${t.title}`}
                      onChange={() => selection.isActive
                        ? selection.toggle(t.id)
                        : actions.toggleStatus(t)}
                    />
                    <span />
                  </label>

                  <div className="day-task-content">
                    <div className="day-task-title">
                      {t.title}
                      <LessonTypeBadge type={t.schedule_lesson_type} />
                    </div>

                    <div className="day-task-meta">
                      {t.has_time_conflict && (
                        <span
                          className="day-task-conflict-tag"
                          title="Время задачи пересекается с предыдущей. Сдвиньте начало или измените время вручную."
                        >
                          ⚠ наложение
                        </span>
                      )}

                      {t.duration_min != null && (
                        <span>{minutesToDurationString(t.duration_min)}</span>
                      )}

                      {t.priority && <span>{t.priority === "high" ? "Важная" : "Обычная"}</span>}

                      {t.category && (
                        <span className="day-task-category" title={categories[t.category]?.title || t.category}>
                          #{categories[t.category]?.title || t.category}
                        </span>
                      )}

                      {!isTemplateMode && t.volume && (
                        <VolumeLogControl
                          volume={t.volume}
                          onSave={(done) => actions.saveVolume(t, done)}
                        />
                      )}

                      {t.subtasks && t.subtasks.length > 0 && (
                        <button
                          type="button"
                          className="subtasks-count-btn"
                          aria-expanded={expandedTaskId === t.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedTaskId((prev) => (prev === t.id ? null : t.id));
                          }}
                        >
                          {t.subtasks.length} подзадач
                          <DisclosureIcon open={expandedTaskId === t.id} size={11} />
                        </button>
                      )}
                    </div>

                    {expandedTaskId === t.id && (
                      <div
                        className="subtasks-inline-block"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {t.subtasks && t.subtasks.length > 0 && (
                          <ul className="subtasks-list">
                            {t.subtasks.map((s) => (
                              <li key={s.id} className="subtask-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={!!s.done}
                                    onChange={(e) => {
                                      e.stopPropagation();
                                      actions.toggleSubtask(t, s);
                                    }}
                                  />
                                  <span>{s.title}</span>
                                </label>

                                <button
                                  type="button"
                                  className="subtask-remove-btn"
                                  aria-label={`Удалить подзадачу ${s.title}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    actions.removeSubtask(t, s);
                                  }}
                                >
                                  ×
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}

                        <div className="subtask-inline-add-row">
                          <input
                            type="text"
                            placeholder="Новая подзадача"
                            value={actions.subtaskDrafts[t.id] || ""}
                            onChange={(e) =>
                              actions.setSubtaskDraft(t, e.target.value)
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                actions.addSubtask(t);
                              }
                            }}
                          />

                          <button
                            type="button"
                            aria-label="Добавить подзадачу"
                            onClick={(e) => {
                              e.stopPropagation();
                              actions.addSubtask(t);
                            }}
                          >
                            +
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <ReminderBadge task={t} />

                  <div className={`day-task-time${t.start_time ? " day-task-time--fixed" : ""}`}>
                    {formatPlanTime(t.computed_start_time)}
                    {t.duration_min ? `–${formatPlanTime(t.computed_end_time)}` : null}
                  </div>

                  <div
                    className="day-task-color"
                    style={{
                      backgroundColor:
                        categories[t.category]?.color || "#BBBBBB",
                    }}
                  />

                  <div className="day-task-actions">
                    <button
                      type="button"
                      className="day-task-delete"
                      aria-label={`Удалить задачу ${t.title}`}
                      onClick={() => actions.removeTask(t)}
                    >
                      ×
                    </button>

                    <button
                      type="button"
                      className="day-task-edit"
                      aria-label={`Редактировать задачу ${t.title}`}
                      onClick={() => editor.openEdit(t)}
                    >
                      ✎
                    </button>
                  </div>
                </div>

                {!editor.isOpen && isHovered && hover.side === "bottom" && (
                  <button
                    type="button"
                    className="day-hover-insert day-hover-insert--bottom"
                    onMouseEnter={() => hover.show(t.id, "bottom")}
                    onClick={() =>
                      editor.openCreate(nextTask ? nextTask.id : null)
                    }
                    aria-label="Добавить задачу после этой"
                  >
                    <PlusIcon width={16} height={16} />
                  </button>
                )}
              </li>
            );
            })}

            {tasksLoaded && plannedTasks.length === 0 && (
              <li className="day-task-empty">Пока нет задач на этот день</li>
            )}
            </ul>
          </div>
          {sidePanel}
          </div>
        ) : (
          <div className="day-timeline-layout">
            <DayTimeline
              plannedTasks={plannedTasks}
              tasksLoaded={tasksLoaded}
              planDate={selectedDate}
              dayStartTime={dayStartTime}
              currentTime={currentTime}
              categories={categories}
              remindMode={remindMode}
              isTemplateMode={isTemplateMode}
              expandedGroupId={expandedGroupId}
              onToggleGroup={(id) => setExpandedGroupId((prev) => (prev === id ? null : id))}
              actions={actions}
              onOpenSubtasks={(task) => setSubtaskModalTaskId(task.id)}
              onEdit={editor.openEdit}
            />

            {sidePanel}
          </div>
        )}
      </div>

      {drag.dragIndex !== null && (
        <div
          className={`day-task-trash${drag.isTrashActive ? " day-task-trash--active" : ""}`}
          onDragEnter={drag.onTrashDragOver}
          onDragOver={drag.onTrashDragOver}
          onDragLeave={drag.onTrashDragLeave}
          onDrop={drag.onTrashDrop}
          role="button"
          aria-label="Удалить перетаскиваемые задачи"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 6h18M9 6V4h6v2m-9 0 1 15h10l1-15M10 10v7m4-7v7" />
          </svg>
          <span>
            Перетащите сюда, чтобы удалить
          </span>
        </div>
      )}

      {subtaskModalTask && (
        <SubtasksModal
          task={subtaskModalTask}
          notice={actionNotice}
          onToggle={actions.toggleSubtask}
          onClose={() => setSubtaskModalTaskId(null)}
        />
      )}
      {editor.isOpen && (
        <TaskEditorModal
          editor={editor}
          planDate={selectedDate}
          categories={categories}
          isTemplateMode={isTemplateMode}
          onManageCategories={() => setIsCategoryManagerOpen(true)}
        />
      )}
      {editor.pendingShift && (
        <FixedTaskShiftModal
          shift={editor.pendingShift}
          onConfirm={editor.confirmShift}
          onCancel={editor.cancelShift}
        />
      )}
      {templates.save.isOpen && <SaveTemplateModal save={templates.save} />}
      {templates.list.isOpen && <TemplateListModal list={templates.list} />}
      {templates.overflow && <TemplateOverflowModal overflow={templates.overflow} />}
      {weekImport.isOpen && <WeekImportModal weekImport={weekImport} categories={categories} />}
      {isCategoryManagerOpen && (
        <CategoryManagerModal
          categories={categories}
          onClose={() => setIsCategoryManagerOpen(false)}
          onCategoriesChanged={reloadCategories}
        />
      )}
    </div>
  );
}
