const PLACEMENTS = [
  { value: "start", label: "В начало", title: "При применении шаблона ставить перед всеми задачами дня" },
  { value: "end", label: "В конец", title: "При применении шаблона ставить после всех задач дня" },
];

/** Закрепить задачу шаблона в начале или в конце дня; повторное нажатие открепляет. */
export default function TemplatePlacement({ task, onChange }) {
  return (
    <div
      className="template-placement"
      role="group"
      aria-label={`Место в дне: ${task.title}`}
      onClick={(e) => e.stopPropagation()} // нажатие на саму карточку — другое действие
    >
      {PLACEMENTS.map(({ value, label, title }) => {
        const isActive = task.placement === value;
        return (
          <button
            key={value}
            type="button"
            className={"template-placement-btn" + (isActive ? " template-placement-btn--active" : "")}
            aria-pressed={isActive}
            title={title}
            onClick={() => onChange(isActive ? null : value)}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
