import { useState } from "react";
import { VOLUME_UNIT_SUGGESTIONS } from "../../../utils/volume";
import CategorySelect from "../../forms/CategorySelect";
import ModalDialog from "../../ModalDialog";
import { WEEK_DAY_LABELS } from "./weekDates";
import { pickRangeDay, toggleRepeatDay } from "./weekTaskForm";

function TaskTypeField({ form, onChange }) {
  const taskTypeOption = (value, label) => (
    <label className="week-task-type-option">
      <input
        type="radio"
        name="taskType"
        value={value}
        checked={form.taskType === value}
        onChange={() => onChange({ taskType: value, rangeAnchor: null })}
      />
      <span>{label}</span>
    </label>
  );

  return (
    <div className="week-task-type-block">
      <div className="week-task-type-title">Тип задачи</div>

      <div className="week-task-type-row">
        {taskTypeOption("normal", "Обычная")}
        {taskTypeOption("recurring", "Повторяющаяся")}

        <label className="week-task-type-option">
          <input
            type="checkbox"
            name="isVolume"
            checked={form.isVolume}
            onChange={(e) => onChange({ isVolume: e.target.checked })}
          />
          <span>Объёмная</span>
        </label>
      </div>
    </div>
  );
}

function RangeDaysField({ form, onPick }) {
  const { startOffset, endOffset, rangeAnchor } = form;

  return (
    <div className="week-repeat-block week-range-block">
      <div className="week-repeat-title">
        Дни выполнения
      </div>

      <div className="week-repeat-days week-range-days">
        {WEEK_DAY_LABELS.map((label, index) => {
          const isSelected = index >= startOffset && index <= endOffset;
          const isEdge = index === startOffset || index === endOffset;

          return (
            <label
              key={index}
              className={
                "week-repeat-day week-range-day" +
                (isSelected ? " is-selected" : "") +
                (isEdge ? " is-edge" : "") +
                (rangeAnchor === index ? " is-anchor" : "")
              }
            >
              <input
                type="checkbox"
                checked={isSelected}
                onChange={() => onPick(index)}
              />
              <span>{label}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

function RepeatDaysField({ repeatDays, onToggle }) {
  return (
    <div className="week-repeat-block">
      <div className="week-repeat-title">
        Повторять по дням недели
      </div>

      <div className="week-repeat-days">
        {WEEK_DAY_LABELS.map((label, index) => {
          const isSelected = repeatDays.includes(index);
          return (
            <label key={index} className={"week-repeat-day" + (isSelected ? " is-selected" : "")}>
              <input
                type="checkbox"
                checked={isSelected}
                onChange={() => onToggle(index)}
              />
              <span>{label}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

function VolumeField({ form, onChange }) {
  const isRecurring = form.taskType === "recurring";

  return (
    <div className="week-volume-block">
      <div className="week-repeat-title">
        {isRecurring
          ? "Сколько нужно сделать за неделю"
          : "Сколько нужно сделать за эти дни"}
      </div>
      <div className="week-volume-row">
        <input
          type="number"
          min="1"
          max="1000000"
          step="1"
          inputMode="numeric"
          required
          aria-label="Объём"
          value={form.volumeValue}
          onChange={(e) => onChange({ volumeValue: e.target.value })}
          placeholder="100"
        />
        <input
          type="text"
          list="week-volume-units"
          maxLength={24}
          aria-label="Единица"
          value={form.volumeUnit}
          onChange={(e) => onChange({ volumeUnit: e.target.value })}
          placeholder="стр., км, мин…"
        />
        <datalist id="week-volume-units">
          {VOLUME_UNIT_SUGGESTIONS.map((unit) => (
            <option key={unit} value={unit} />
          ))}
        </datalist>
      </div>
      <p className="week-volume-hint">
        {isRecurring
          ? "В плане дня отмечай, сколько сделал. Каждую неделю счёт начинается заново."
          : "В плане дня отмечай, сколько сделал. Задача закроется сама, когда наберётся весь объём."}
      </p>
    </div>
  );
}

function SubtasksField({ subtasks, newTitle, onNewTitleChange, onAdd, onRemove }) {
  return (
    <div className="subtasks-form-block">
      <div className="subtasks-form-title">Подзадачи</div>

      <div className="subtasks-form-input-row">
        <input
          type="text"
          placeholder="Новая подзадача"
          value={newTitle}
          onChange={(e) => onNewTitleChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault(); // Enter добавляет подзадачу, а не сохраняет форму
              onAdd();
            }
          }}
        />

        <button
          type="button"
          aria-label="Добавить подзадачу"
          onClick={onAdd}
        >
          +
        </button>
      </div>

      {subtasks.length > 0 && (
        <ul className="subtasks-form-list">
          {subtasks.map((s) => (
            <li key={s.id}>
              <span className="subtasks-form-text">
                {s.title}
              </span>
              <button
                type="button"
                className="subtasks-form-remove"
                aria-label={`Удалить подзадачу ${s.title}`}
                onClick={() => onRemove(s.id)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function WeekTaskFormModal({ editor, categories, errorNotice, isSaving, onManageCategories }) {
  const { form, setForm } = editor;
  const [newSubtaskTitle, setNewSubtaskTitle] = useState("");
  const isRecurring = form.taskType === "recurring";

  function updateForm(changes) {
    setForm((prev) => ({ ...prev, ...changes }));
  }

  function addSubtask() {
    const title = newSubtaskTitle.trim();
    if (!title) return;

    const subtask = { id: Date.now(), title, done: false };
    setForm((prev) => ({ ...prev, subtasks: [...prev.subtasks, subtask] }));
    setNewSubtaskTitle("");
  }

  function removeSubtask(id) {
    setForm((prev) => ({ ...prev, subtasks: prev.subtasks.filter((s) => s.id !== id) }));
  }

  return (
    <div className="modal-overlay">
      <ModalDialog
        aria-labelledby="week-task-form-title"
        className={"modal" + (isRecurring ? " modal-wide" : "")}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="week-task-form-title">
          {editor.isNew ? "Новая задача на неделю" : "Редактировать задачу недели"}
        </h3>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            editor.save();
          }}
          className="task-modal-form"
        >
          <label>
            Название
            <input
              type="text"
              name="name"
              value={form.name}
              onChange={(e) => updateForm({ name: e.target.value })}
              placeholder="Например, Прога Week"
            />
          </label>

          <label>
            Категория
            <CategorySelect
              value={form.category}
              categories={categories}
              onChange={(category) => updateForm({ category })}
              onManageClick={onManageCategories}
            />
          </label>

          <TaskTypeField form={form} onChange={updateForm} />

          <div className="week-important-row">
            <label className="week-checkbox-pretty">
              <input
                type="checkbox"
                name="important"
                checked={form.important}
                onChange={(e) => updateForm({ important: e.target.checked })}
              />
              <span className="week-checkbox-box"></span>
              <span className="week-checkbox-text">Важно</span>
            </label>
          </div>

          {isRecurring ? (
            <RepeatDaysField
              repeatDays={form.repeatDays}
              onToggle={(day) => setForm((prev) => toggleRepeatDay(prev, day))}
            />
          ) : (
            <RangeDaysField form={form} onPick={(day) => setForm((prev) => pickRangeDay(prev, day))} />
          )}

          {form.isVolume ? (
            <VolumeField form={form} onChange={updateForm} />
          ) : (
            <SubtasksField
              subtasks={form.subtasks}
              newTitle={newSubtaskTitle}
              onNewTitleChange={setNewSubtaskTitle}
              onAdd={addSubtask}
              onRemove={removeSubtask}
            />
          )}

          {errorNotice}

          <div className="modal-buttons">
            <button
              type="submit"
              className="week-add-btn"
              disabled={isSaving}
            >
              {isSaving ? "Сохраняю…" : "Сохранить"}
            </button>

            <button
              type="button"
              className="modal-cancel-btn"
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
