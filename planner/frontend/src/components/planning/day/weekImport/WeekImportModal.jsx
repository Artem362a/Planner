import ModalDialog from "../../../ModalDialog";

function formatShortWeekdayDate(dateStr) {
  return new Date(dateStr).toLocaleDateString("ru-RU", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
  });
}

function formatCandidateDate(item) {
  if (!item.start_date || !item.end_date) return formatShortWeekdayDate(item.import_day);
  if (item.start_date === item.end_date) return formatShortWeekdayDate(item.start_date);
  return `${formatShortWeekdayDate(item.start_date)} – ${formatShortWeekdayDate(item.end_date)}`;
}

function ImportCandidate({ item, category, checked, onToggle }) {
  const categoryTitle = category?.title || item.category;

  return (
    <label className={"week-import-item" + (item.is_overdue ? " week-import-item--overdue" : "")}>
      <input type="checkbox" checked={checked} onChange={onToggle} />

      <div className="week-import-item-content">
        <div className="week-import-item-top">
          <span className="week-import-item-title">{item.title}</span>
          <span className="week-import-item-day">{formatCandidateDate(item)}</span>
        </div>

        <div className="week-import-item-meta">
          {item.category && (
            <span className="day-task-category" title={categoryTitle}>
              #{categoryTitle}
            </span>
          )}
          {item.important && <span className="tag tag-important">важно</span>}
          {!item.is_overdue && item.task_type === "recurring" && (
            <span className="tag tag-light">повтор</span>
          )}
          {item.is_overdue && <span className="tag tag-overdue">просрочено</span>}
        </div>
      </div>
    </label>
  );
}

/** weekImport — результат useWeekImport. */
export default function WeekImportModal({ weekImport, categories }) {
  const { candidates, selectedKeys, isLoading, isImporting, error, close, toggle, submit } = weekImport;
  const upcoming = candidates.filter((item) => !item.is_overdue);
  const overdue = candidates.filter((item) => item.is_overdue);

  const renderCandidate = (item) => (
    <ImportCandidate
      key={item.key}
      item={item}
      category={categories[item.category]}
      checked={selectedKeys.includes(item.key)}
      onToggle={() => toggle(item.key)}
    />
  );

  return (
    <div className="task-modal-backdrop" onClick={close}>
      <ModalDialog
        aria-labelledby="day-import-title"
        className="task-modal week-import-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="day-import-title">Импорт из плана на неделю</h3>

        {isLoading && <div className="day-task-empty">Загрузка...</div>}

        {!isLoading && candidates.length === 0 && (
          <div className="day-task-empty">
            Подходящих задач из недели для этого дня нет
          </div>
        )}

        {!isLoading && candidates.length > 0 && (
          <div className="week-import-list">
            {upcoming.length > 0 && (
              <>
                <div className="week-import-section-title">Предстоит выполнить</div>
                {upcoming.map(renderCandidate)}
              </>
            )}

            {overdue.length > 0 && (
              <>
                <div className="week-import-section-title week-import-section-title--overdue">
                  Невыполненные
                </div>
                {overdue.map(renderCandidate)}
              </>
            )}
          </div>
        )}

        {error && (
          <p className="form-error-banner" role="alert">{error}</p>
        )}

        <div className="task-modal-buttons">
          <button
            type="button"
            className="primary-btn"
            onClick={submit}
            disabled={selectedKeys.length === 0 || isImporting}
          >
            Импортировать
          </button>

          <button type="button" className="secondary-btn" onClick={close}>
            Отмена
          </button>
        </div>
      </ModalDialog>
    </div>
  );
}
