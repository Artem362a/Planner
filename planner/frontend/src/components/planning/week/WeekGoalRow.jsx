import { CategoryIcon } from "../../icons";
import { WeekDayBox } from "./WeekGrid";
import { hexToRgba } from "../../../utils/colors";

export default function WeekGoalRow({ row, weekDays, today, category, onToggleMarker }) {
  const color = category?.color || row.color || "#7ECF8A";

  return (
    <div
      className={
        "week-grid-row week-grid-row--goal" +
        (row.done ? " week-grid-row--done" : "")
      }
    >
      <div
        className={
          "week-grid-cell week-grid-cell--task-name week-grid-cell--goal-name" +
          (row.done ? " week-grid-cell--task-name-done" : "")
        }
      >
        <span
          className="week-task-category-icon"
          style={{ color, backgroundColor: hexToRgba(color, 0.14) }}
        >
          <CategoryIcon name={category?.icon || "target"} />
        </span>
        <span className="week-task-name-text">
          {row.title}
        </span>
      </div>

      <div className="week-grid-days-track">
        {weekDays.map(({ str }) => {
          // В один день может попасть несколько этапов.
          const markers = row.markers.filter((marker) => marker.date === str);
          return (
            <WeekDayBox key={str} isToday={str === today}>
              {markers.length > 0 && (
                <div className="week-goal-cell-stack">
                  {markers.map((marker) => (
                    <div
                      key={marker.stage_id ?? `${marker.kind}-${marker.date}`}
                      className="week-goal-cell"
                    >
                      <button
                        type="button"
                        className={
                          "week-goal-marker" +
                          (marker.done ? " week-goal-marker--done" : "")
                        }
                        style={{ "--goal-accent": color }}
                        onClick={() => onToggleMarker(marker)}
                        title={marker.title}
                      >
                        {marker.done ? "✓" : ""}
                      </button>
                      {marker.kind === "stage" && (
                        <span className="week-goal-marker-label">
                          {marker.title}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </WeekDayBox>
          );
        })}
      </div>
    </div>
  );
}
