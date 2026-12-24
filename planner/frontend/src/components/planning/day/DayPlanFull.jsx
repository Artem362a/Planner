import { useMemo, useState } from "react";
import CategoryManagerModal from "../../categories/CategoryManagerModal";
import DayGoalsPanel from "../../goals/DayGoalsPanel";
import DayNotes from "./DayNotes";
import DayPlanToolbar from "./DayPlanToolbar";
import DayStartInput from "./DayStartInput";
import ErrorNotice from "./ErrorNotice";
import SubtasksModal from "./SubtasksModal";
import { formatLocalDate } from "../../../utils/dates";
import { addLocalDays } from "./dayDates";
import FixedTaskShiftModal from "./editor/FixedTaskShiftModal";
import TaskEditorModal from "./editor/TaskEditorModal";
import { useTaskEditor } from "./editor/useTaskEditor";
import DayTaskList from "./list/DayTaskList";
import TaskTrash from "./list/TaskTrash";
import { useInsertHover } from "./list/useInsertHover";
import { useReorderAnimation } from "./list/useReorderAnimation";
import { useTaskDrag } from "./list/useTaskDrag";
import { useTaskSelection } from "./list/useTaskSelection";
import { withPlanTimes } from "./planTimes";
import { BellIcon } from "./taskBadges";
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
    isTemplateMode,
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

  const isToday = dayString === formatLocalDate(currentTime);
  const unfinishedCount =
    isToday && !isTemplateMode ? tasks.filter((t) => Number(t.status) !== 1).length : 0;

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

  return (
    <div className="day-tasks-page">
      <div className="day-tasks-wrapper">
        {isTemplateMode && <TemplateEditBanner edit={templates.edit} />}

        <DayPlanToolbar
          dayString={dayString}
          isTemplateMode={isTemplateMode}
          unfinishedCount={unfinishedCount}
          onSaveTemplate={templates.save.open}
          onOpenTemplates={templates.list.open}
          hasSuccesses={!!user?.daily_successes_enabled}
          categories={categories}
          onCategoriesChanged={reloadCategories}
          remindMode={remindMode}
          onToggleRemindMode={() => {
            setRemindMode((prev) => !prev);
            selection.clear();
          }}
          viewMode={viewMode}
          onViewModeChange={(mode) => {
            setViewMode(mode);
            if (mode === "timeline") selection.clear();
          }}
        />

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

        <div className="day-timeline-layout">
          {viewMode === "list" ? (
            <DayTaskList
              plannedTasks={plannedTasks}
              tasksLoaded={tasksLoaded}
              notices={dayNotices}
              categories={categories}
              expandedTaskId={expandedTaskId}
              onToggleExpanded={(id) => setExpandedTaskId((prev) => (prev === id ? null : id))}
              setItemRef={setTaskItemRef}
              remindMode={remindMode}
              isTemplateMode={isTemplateMode}
              onPlacementChange={dayTasks.setPlacement}
              onSelect={(id) => {
                setActionError("");
                setRemindMode(false);
                selection.toggle(id);
              }}
              editor={editor}
              selection={selection}
              hover={hover}
              drag={drag}
              actions={actions}
            />
          ) : (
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
          )}

          <aside
            className={
              "day-side-panel" + (isTemplateMode ? " is-template-disabled" : "")
            }
          >
            <DayNotes key={dayString} day={dayString} disabled={isTemplateMode} />

            <DayGoalsPanel selectedDay={dayString} />
          </aside>
        </div>
      </div>

      {drag.dragIndex !== null && <TaskTrash drag={drag} />}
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
