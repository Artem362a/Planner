import { ChevronIcon } from "../../icons";
import { formatWeekLabel } from "./weekDates";

/** Переключатель недели, кнопки шаблонов и расписания, режим календаря. */
export default function WeekToolbar({
  weekStart,
  isTemplateMode,
  isEditMode,
  hasSchedule,
  onGoToWeek,
  onSaveTemplate,
  onApplyTemplate,
  onOpenSchedule,
  onEditModeChange,
}) {
  const disabledClass = isTemplateMode ? " is-template-disabled" : "";

  return (
    <>
      <div className={"week-period-switcher" + disabledClass}>
        <button
          type="button"
          className="week-nav-btn"
          onClick={() => onGoToWeek(-1)}
          disabled={isTemplateMode}
          aria-label="Предыдущая неделя"
        >
          <ChevronIcon direction="left" size={18} />
        </button>

        <h2 className="week-period-label">{formatWeekLabel(weekStart)}</h2>

        <button
          type="button"
          className="week-nav-btn"
          onClick={() => onGoToWeek(1)}
          disabled={isTemplateMode}
          aria-label="Следующая неделя"
        >
          <ChevronIcon direction="right" size={18} />
        </button>
      </div>

      <div className={"day-templates-buttons" + disabledClass}>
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
          onClick={onApplyTemplate}
        >
          Применить шаблон
        </button>

        {hasSchedule && (
          <button
            type="button"
            className="secondary-btn"
            disabled={isTemplateMode}
            onClick={onOpenSchedule}
          >
            Расписание
          </button>
        )}

        <div className="ui-segmented week-mode-toggle" role="group" aria-label="Режим календаря">
          <button type="button" aria-pressed={!isEditMode} onClick={() => onEditModeChange(false)}>
            Просмотр
          </button>
          <button type="button" aria-pressed={isEditMode} onClick={() => onEditModeChange(true)}>
            Редактирование
          </button>
        </div>
      </div>
    </>
  );
}
