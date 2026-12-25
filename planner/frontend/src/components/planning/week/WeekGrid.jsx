import { SIDE_OVERHANG, SIDE_WIDTH } from "./weekDrag";

const weekdayName = (date) => date.toLocaleDateString("ru-RU", { weekday: "short" });

/**
 * Сетка недели: шапка с днями, под ней строки задач и целей.
 * gridRef — прокручиваемая сетка, sideDays — дни соседних недель на время перетаскивания.
 */
export default function WeekGrid({ weekDays, today, gridRef, sideDays, isMoving, children }) {
  return (
    <div className={"week-grid-frame" + (isMoving ? " is-moving" : "")}>
      <div className="week-grid-excel" ref={gridRef}>
        <div className="week-grid-header">
          <div className="week-grid-cell week-grid-cell--corner">
            Задача
          </div>

          {weekDays.map(({ date, str }) => (
            <div
              key={str}
              className={"week-grid-cell week-grid-cell--day" + (str === today ? " is-today" : "")}
            >
              {weekdayName(date)}
              <br />
              {date.getDate()}.{date.getMonth() + 1}
            </div>
          ))}
        </div>

        <div className="week-grid-body">{children}</div>
      </div>

      {sideDays}
    </div>
  );
}

/**
 * Узкая колонка соседней недели поверх края сетки, на неё можно бросить задачу.
 * row — где строка этой задачи, isTarget — задача встанет и на этот день.
 */
export function WeekSideDay({ side, date, row, isTarget }) {
  return (
    <div
      className={`week-side-day week-side-day--${side}` + (isTarget ? " is-target" : "")}
      style={{ width: SIDE_WIDTH, "--side-overhang": `${SIDE_OVERHANG}px` }}
      aria-hidden="true"
    >
      <div className="week-side-day-title">
        {weekdayName(date)}
        <br />
        {date.getDate()}.{date.getMonth() + 1}
      </div>
      <div className="week-side-day-mark" style={row}>{weekdayName(date)}</div>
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
