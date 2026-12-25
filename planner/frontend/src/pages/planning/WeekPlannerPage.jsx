import { useEffect, useEffectEvent, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { fetchCategories } from "../../api/tasks";
import CategoryManagerModal from "../../components/categories/CategoryManagerModal";
import { ChevronIcon, PlusIcon } from "../../components/icons";
import SaveWeekTemplateModal from "../../components/planning/week/SaveWeekTemplateModal";
import WeekGoalRow from "../../components/planning/week/WeekGoalRow";
import WeekGrid, { WeekSideDay } from "../../components/planning/week/WeekGrid";
import WeekTaskFormModal from "../../components/planning/week/WeekTaskFormModal";
import WeekTaskRow from "../../components/planning/week/WeekTaskRow";
import WeekTemplateBanner from "../../components/planning/week/WeekTemplateBanner";
import WeekTemplatesModal from "../../components/planning/week/WeekTemplatesModal";
import WeekToolbar from "../../components/planning/week/WeekToolbar";
import WeekVolumeEditor from "../../components/planning/week/WeekVolumeEditor";
import { clearChangeFailures, useChangeFailures } from "../../components/planning/week/changeFailures";
import useActionStatus from "../../components/planning/week/useActionStatus";
import useBarDrag from "../../components/planning/week/useBarDrag";
import useTemplateEditing from "../../components/planning/week/useTemplateEditing";
import useVolumeEdit from "../../components/planning/week/useVolumeEdit";
import useWeekActions from "../../components/planning/week/useWeekActions";
import useWeekRowDrag from "../../components/planning/week/useWeekRowDrag";
import useWeekSchedule from "../../components/planning/week/useWeekSchedule";
import useWeekTaskEditor from "../../components/planning/week/useWeekTaskEditor";
import useWeekTemplates from "../../components/planning/week/useWeekTemplates";
import useWeekView, { useReloadOnReturn } from "../../components/planning/week/useWeekView";
import {
  NEXT_MONDAY,
  PREVIOUS_SUNDAY,
  applyDragChange,
  columnAt,
  dragChange,
  movingPart,
  taskRange,
} from "../../components/planning/week/weekDrag";
import { hasVolumeGoal, isRecurring, isTaskOverdue } from "../../components/planning/week/weekTasks";
import WeekScheduleModal from "../../components/schedule/WeekScheduleModal";
import { categoriesArrayToMap } from "../../utils/categories";
import { addDays, formatLocalDate, formatPlanDate, parseLocalDate } from "../../utils/dates";

function WeekPlannerPage() {
  const [searchParams] = useSearchParams();
  const dateParam = searchParams.get("date");
  const today = formatLocalDate(new Date());

  const [categories, setCategories] = useState({});
  const [isCategoryManagerOpen, setIsCategoryManagerOpen] = useState(false);
  // Просмотр — смотреть и отмечать выполненное, редактирование — перетаскивать
  // строки, править и удалять задачи.
  const [isEditMode, setIsEditMode] = useState(false);

  const status = useActionStatus();
  const { isSaving } = status;
  const changeFailures = useChangeFailures();
  const view = useWeekView(dateParam ? parseLocalDate(dateParam) : new Date());
  const { weekStart, weekDays, tasks, goalRows, loading, tasksError, goalRowsError, isTemplateMode } = view;

  const actions = useWeekActions(view);
  const rowDrag = useWeekRowDrag(view, categories, actions.saveOrder);
  const { sortedTasks } = rowDrag;
  const volume = useVolumeEdit(weekDays);
  const schedule = useWeekSchedule();
  const templates = useWeekTemplates(view, sortedTasks, status);
  const templateEditing = useTemplateEditing(view, status, templates.replace);
  const editor = useWeekTaskEditor({
    weekStart,
    categories,
    status,
    createTask: actions.createTask,
    updateTask: actions.updateTask,
  });
  const { drag, gridRef, press } = useBarDrag(view, { onDrop: actions.moveTask, onHold: editor.openEdit });
  // Во время правки задачи список под окном не трогаем.
  useReloadOnReturn(view, editor.isOpen);

  async function loadCategories() {
    try {
      const loaded = categoriesArrayToMap((await fetchCategories()) || []);
      setCategories(loaded);
      editor.keepKnownCategory(loaded);
    } catch (e) {
      console.error(e);
    }
  }

  const loadInitialCategories = useEffectEvent(loadCategories);

  useEffect(() => {
    loadInitialCategories();
  }, []);

  function goToWeek(offset) {
    status.clearError();
    view.goToWeek(offset);
  }

  // Просмотр: клик по карточке отмечает выполнение, у объёмной — открывает
  // отметку «сколько сделал» за день под курсором. Полоска повторяющейся
  // отмечает только день под курсором, даже если соседние слиты в одну.
  // Редактирование (и шаблон): клик открывает окно правки.
  function openRow(task, event, barDays) {
    if (isEditMode || isTemplateMode) editor.openEdit(task);
    else if (hasVolumeGoal(task)) volume.open(task, event, !!barDays);
    else if (barDays && isRecurring(task) && Number(task.status) !== 1) {
      const track = event.currentTarget.closest(".week-grid-days-track").getBoundingClientRect();
      const day = columnAt(event.clientX, track) ?? barDays.start;
      actions.toggleDay(task, Math.max(barDays.start, Math.min(barDays.end, day)));
    } else actions.toggleTask(task);
  }

  // Что изменится, если отпустить полоску сейчас, и какой станет задача.
  const draggedTask = drag && tasks.find((task) => task.id === drag.taskId);
  const dropChange = draggedTask && dragChange(draggedTask, drag, weekStart, { insideWeek: isTemplateMode });
  const dragPreview = dropChange ? applyDragChange(draggedTask, dropChange, weekStart) : draggedTask;

  function renderSideDay(side, day) {
    const { start, end } = taskRange(dragPreview, weekStart);
    return (
      <WeekSideDay
        side={side}
        date={addDays(weekStart, day)}
        row={drag.row}
        isTarget={start <= day && end >= day}
      />
    );
  }

  // Ошибку показываем в открытом окне, а без окна — над календарём.
  const errorNotice = status.actionError
    ? <p className="form-error-banner" role="alert">{status.actionError}</p>
    : null;
  const isDialogOpen = editor.isOpen || templates.isSaveOpen || templates.isListOpen;

  return (
    <div className="app-wrapper week-planner-page">
      <div className="app">
        <header className="app-header">
          <div className="app-header-left">
            <Link to="/" className="back-link" aria-label="На главную">
              <ChevronIcon direction="left" size={18} />
            </Link>
          </div>

          <div className="app-header-center">
            {isTemplateMode
              ? `РЕДАКТИРОВАНИЕ ШАБЛОНА: ${view.editingTemplate.name}`
              : `ПЛАН НА НЕДЕЛЮ ${formatPlanDate(view.week, { year: "numeric" })}`}
          </div>

          <div className="app-header-right" />
        </header>

        <main className="day-page-main">
          <div className="day-big-card">
            <section className="day-tasks-page">
              <div className="page-tasks-wrapper">
                {isTemplateMode && <WeekTemplateBanner editing={templateEditing} isSaving={isSaving} />}

                <WeekToolbar
                  weekStart={weekStart}
                  isTemplateMode={isTemplateMode}
                  isEditMode={isEditMode}
                  hasSchedule={schedule.isConnected}
                  onGoToWeek={goToWeek}
                  onSaveTemplate={templates.openSave}
                  onApplyTemplate={templates.openList}
                  onOpenSchedule={schedule.open}
                  onEditModeChange={setIsEditMode}
                />

                {!isDialogOpen && errorNotice}

                {changeFailures.length > 0 && (
                  <div className="form-error-banner" role="alert">
                    Не удалось сохранить:
                    {changeFailures.map((text) => <div key={text}>{text}</div>)}
                    <button type="button" className="secondary-btn" onClick={clearChangeFailures}>
                      Понятно
                    </button>
                  </div>
                )}

                {(tasksError || goalRowsError) && (
                  <div className="form-error-banner" role="alert">
                    {tasksError ? "Не удалось загрузить задачи недели" : "Не удалось загрузить цели недели"}{" "}
                    <button
                      type="button"
                      className="secondary-btn"
                      disabled={loading}
                      onClick={view.reload}
                    >
                      Повторить
                    </button>
                  </div>
                )}

                <WeekGrid
                  weekDays={weekDays}
                  today={today}
                  gridRef={gridRef}
                  isMoving={!!draggedTask}
                  sideDays={draggedTask && drag.withSides && (
                    <>
                      {drag.edges.atStart && renderSideDay("left", PREVIOUS_SUNDAY)}
                      {drag.edges.atEnd && renderSideDay("right", NEXT_MONDAY)}
                    </>
                  )}
                >
                  {sortedTasks.length === 0 && !loading && !tasksError && (
                    <div className="week-grid-empty">
                      Пока нет задач на эту неделю — добавь первую кнопкой «+»
                    </div>
                  )}

                  {sortedTasks.map((task) => (
                    <WeekTaskRow
                      key={task.id}
                      task={task}
                      preview={task === draggedTask ? dragPreview : null}
                      moving={task === draggedTask ? movingPart(task, drag, dropChange, weekStart) : null}
                      weekDays={weekDays}
                      today={today}
                      category={categories[task.category]}
                      overdue={!isTemplateMode && isTaskOverdue(task)}
                      isEditMode={isEditMode}
                      isDragging={rowDrag.dragTaskId === task.id}
                      onPress={(event) => {
                        rowDrag.notePress(event);
                        press(event, task);
                      }}
                      onOpen={(event, barDays) => openRow(task, event, barDays)}
                      onEdit={() => editor.openEdit(task)}
                      onDelete={() => actions.deleteTask(task)}
                      onDragStart={(event) => rowDrag.startDrag(event, task.id)}
                      onDragOver={(event) => rowDrag.dragOver(event, task.id)}
                      onDragEnd={rowDrag.endDrag}
                    />
                  ))}

                  {!isTemplateMode && goalRows.length > 0 && (
                    <div className="week-grid-row week-grid-row--goals-sep">
                      <div className="week-grid-cell week-grid-cell--goals-sep-label">
                        Цели
                      </div>
                    </div>
                  )}

                  {!isTemplateMode && goalRows.map((row) => (
                    <WeekGoalRow
                      key={`goal-${row.goal_id}`}
                      row={row}
                      weekDays={weekDays}
                      today={today}
                      category={categories[row.category_key]}
                      onToggleMarker={(marker) => actions.toggleGoalMarker(row, marker)}
                    />
                  ))}
                </WeekGrid>

                {loading && <div className="week-loading">Загрузка...</div>}
              </div>

              {volume.volumeEdit && (
                <WeekVolumeEditor
                  volumeEdit={{
                    ...volume.volumeEdit,
                    task: tasks.find(({ id }) => id === volume.volumeEdit.task.id) ?? volume.volumeEdit.task,
                  }}
                  weekDays={weekDays}
                  onSave={actions.saveVolume}
                  onToggleDone={actions.toggleTask}
                  onClose={volume.close}
                />
              )}

              <button
                type="button"
                className="fab-button"
                onClick={editor.openCreate}
                title="Добавить задачу"
                aria-label="Добавить задачу"
              >
                <PlusIcon />
              </button>
            </section>

            {editor.isOpen && (
              <WeekTaskFormModal
                editor={editor}
                categories={categories}
                errorNotice={errorNotice}
                isSaving={isSaving}
                onManageCategories={() => setIsCategoryManagerOpen(true)}
              />
            )}

            {templates.isSaveOpen && (
              <SaveWeekTemplateModal
                errorNotice={errorNotice}
                isSaving={isSaving}
                onSave={templates.saveWeekAs}
                onClose={templates.closeSave}
              />
            )}

            {templates.isListOpen && (
              <WeekTemplatesModal
                templates={templates.templates}
                errorNotice={errorNotice}
                isSaving={isSaving}
                onApply={templates.apply}
                onEdit={(template) => {
                  templateEditing.start(template);
                  templates.closeList();
                }}
                onDelete={templates.remove}
                onClose={templates.closeList}
              />
            )}

            {isCategoryManagerOpen && (
              <CategoryManagerModal
                categories={categories}
                onClose={() => setIsCategoryManagerOpen(false)}
                onCategoriesChanged={loadCategories}
              />
            )}

            {schedule.isOpen && (
              <WeekScheduleModal
                weekStart={view.week}
                onClose={schedule.close}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

export default WeekPlannerPage;
