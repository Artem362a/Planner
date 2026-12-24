import { formatPlanTime } from "../../../../utils/time";
import CategorySelect from "../../../forms/CategorySelect";
import DurationInput from "../../../forms/DurationInput";
import ModalDialog from "../../../ModalDialog";
import { addLocalDays, formatDayAndMonth } from "../dayDates";

/** editor — результат useTaskEditor. */
export default function TaskEditorModal({ editor, planDate, categories, isTemplateMode, onManageCategories }) {
  const { form, timeMode, timePreview } = editor;

  return (
    <div className="task-modal-backdrop">
      <ModalDialog aria-labelledby="day-task-form-title" className="task-modal task-editor-modal">
        <div className="task-modal-heading">
          <h3 id="day-task-form-title">
            {editor.isNew
              ? "Новая задача"
              : "Редактировать задачу"}
          </h3>
          {!isTemplateMode && (
            <div className="task-remind-header">
              <button
                type="button"
                role="switch"
                className="task-remind-toggle"
                aria-checked={form.remind}
                aria-label="Напомнить"
                title="Бот и колокольчик на сайте пришлют напоминание"
                onClick={() => editor.changeForm({ remind: !form.remind })}
              >
                <span className="task-remind-slider" aria-hidden="true">
                  <span className="task-remind-thumb" />
                </span>
                {!form.remind && <span className="task-remind-label">Напомнить</span>}
              </button>
              {form.remind && (
                <span className="task-remind-lead-wrap">
                  за
                  <input
                    type="number"
                    aria-label="За сколько минут напомнить"
                    className="task-remind-lead"
                    min={0}
                    max={1440}
                    autoFocus
                    value={form.remind_lead}
                    onChange={(e) => editor.changeForm({ remind_lead: e.target.value })}
                  />
                  мин
                </span>
              )}
            </div>
          )}
        </div>

        <form onSubmit={editor.submit} className="task-modal-form">
          <label>
            Название
            <input
              name="title"
              type="text"
              value={form.title}
              onChange={(e) => editor.changeTitle(e.target.value)}
              placeholder="Что нужно сделать"
            />
          </label>

          <div className="time-mode-toggle">
            <button
              type="button"
              className={`time-mode-btn${timeMode === "duration" ? " time-mode-btn--active" : ""}`}
              onClick={() => editor.changeTimeMode("duration")}
            >
              Длительность
            </button>
            <button
              type="button"
              className={`time-mode-btn${timeMode === "range" ? " time-mode-btn--active" : ""}`}
              onClick={() => editor.changeTimeMode("range")}
            >
              Начало–Конец
            </button>
          </div>

          {timeMode === "duration" ? (
            <div className="task-duration-field">
              <label htmlFor="task-duration-hours">Длительность (Ч:ММ)</label>
              <DurationInput
                id="task-duration-hours"
                name="duration"
                value={form.duration}
                onValueChange={(duration) => editor.changeTime({ duration })}
              />
            </div>
          ) : (
            <div className="time-range-row">
              <label>
                Начало
                <input
                  name="start_time"
                  type="time"
                  value={form.start_time}
                  onChange={(e) => editor.changeTime({ start_time: e.target.value })}
                />
              </label>
              <label>
                Конец
                <input
                  name="end_time"
                  type="time"
                  value={form.end_time}
                  onChange={(e) => editor.changeTime({ end_time: e.target.value })}
                />
              </label>
            </div>
          )}

          {timePreview?.crossesMidnight && !timePreview.exceedsLimit && (
            <div className="task-time-warning" role="status">
              <strong>Задача закончится на следующий день.</strong>{" "}
              Интервал будет сохранён как{" "}
              {formatPlanTime(timePreview.start)} – {formatPlanTime(timePreview.end)},
              а задача останется в текущем плане.
            </div>
          )}

          {timePreview?.nextDayConflicts.length > 0 && (
            <div className="task-time-warning task-time-warning--overlap" role="status">
              На это время в плане на {formatDayAndMonth(addLocalDays(planDate, 1))} уже есть:{" "}
              {timePreview.nextDayConflicts.map((task) => `«${task.title}»`).join(", ")}.
              Сохранение разрешено — задачи не будут изменены.
            </div>
          )}

          <div className="week-important-row">
            <label className="week-checkbox-pretty">
              <input
                name="important"
                type="checkbox"
                checked={form.priority === "high"}
                onChange={(e) => editor.changeForm({ priority: e.target.checked ? "high" : "medium" })}
              />
              <span className="week-checkbox-box"></span>
              <span className="week-checkbox-text">Важная</span>
            </label>
          </div>

          <label>
            Категория
            <CategorySelect
              value={form.category}
              categories={categories}
              onChange={editor.changeCategory}
              onManageClick={onManageCategories}
              dropUp={true}
            />
          </label>

          <div className="subtasks-form-block">
            <div className="subtasks-form-title">Подзадачи</div>

            <div className="subtasks-form-input-row">
              <input
                type="text"
                placeholder="Новая подзадача"
                value={editor.newSubtaskTitle}
                onChange={(e) => editor.setNewSubtaskTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    editor.addSubtask();
                  }
                }}
              />
              <button type="button" aria-label="Добавить подзадачу" onClick={editor.addSubtask}>
                +
              </button>
            </div>

            {form.subtasks.length > 0 && (
              <ul className="subtasks-form-list">
                {form.subtasks.map((s) => (
                  <li key={s.id}>
                    <span className="subtasks-form-text">{s.title}</span>
                    <button
                      type="button"
                      className="subtasks-form-remove"
                      aria-label={`Удалить подзадачу ${s.title}`}
                      onClick={() => editor.removeSubtask(s.id)}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {editor.error && (
            <p className="form-error-banner" role="alert">{editor.error}</p>
          )}

          <div className="task-modal-buttons">
            <button type="submit" className="primary-btn" disabled={editor.isSaving}>
              {editor.isSaving
                ? "Сохраняю…"
                : editor.isNew
                ? "Добавить"
                : "Сохранить"}
            </button>

            <button
              type="button"
              className="secondary-btn"
              onClick={editor.close}
            >
              Отмена
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
