// Сетка недели: шапка с днями, под ней строки задач и целей.
export default function WeekGrid({ weekDays, today, children }) {
  return (
    <div className="week-grid-excel">
      <div className="week-grid-header">
        <div className="week-grid-cell week-grid-cell--corner">
          Задача
        </div>

        {weekDays.map(({ date, str }) => (
          <div
            key={str}
            className={"week-grid-cell week-grid-cell--day" + (str === today ? " is-today" : "")}
          >
            {date.toLocaleDateString("ru-RU", {
              weekday: "short",
            })}
            <br />
            {date.getDate()}.{date.getMonth() + 1}
          </div>
        ))}
      </div>

      <div className="week-grid-body">{children}</div>
    </div>
  );
}

export function WeekDayBox({ isToday, children }) {
  return (
    <div className={"week-grid-cell week-grid-cell--day-box" + (isToday ? " is-today" : "")}>
      {children}
    </div>
  );
}
