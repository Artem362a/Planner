import DailySuccessesButton from "./DailySuccessesButton";
import { BellIcon } from "./taskBadges";

export default function DayPlanToolbar({
  dayString,
  isTemplateMode,
  unfinishedCount,
  onSaveTemplate,
  onOpenTemplates,
  hasSuccesses,
  categories,
  onCategoriesChanged,
  remindMode,
  onToggleRemindMode,
  viewMode,
  onViewModeChange,
}) {
  return (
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
          onClick={onSaveTemplate}
        >
          Сохранить как шаблон
        </button>

        <button
          type="button"
          className="secondary-btn"
          disabled={isTemplateMode}
          onClick={onOpenTemplates}
        >
          Применить шаблон
        </button>

        {unfinishedCount > 0 && (
          <button
            type="button"
            className="secondary-btn"
            onClick={() => window.dispatchEvent(new CustomEvent("open-overdue-modal"))}
            title="Разобрать незакрытые задачи: перенести или отметить"
          >
            Незакрытые ({unfinishedCount})
          </button>
        )}
      </div>

      <div className="day-toolbar-right">
        {!isTemplateMode && hasSuccesses && (
          <DailySuccessesButton key={dayString} day={dayString} categories={categories} onCategoriesChanged={onCategoriesChanged} />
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
            onClick={onToggleRemindMode}
          >
            <BellIcon />
          </button>
        )}

        <div className="day-view-toggle" aria-label="Режим отображения">
          <button
            type="button"
            className={viewMode === "timeline" ? "active" : ""}
            onClick={() => onViewModeChange("timeline")}
          >
            Таймлайн
          </button>

          <button
            type="button"
            className={viewMode === "list" ? "active" : ""}
            onClick={() => onViewModeChange("list")}
          >
            Список
          </button>
        </div>
      </div>
    </div>
  );
}
