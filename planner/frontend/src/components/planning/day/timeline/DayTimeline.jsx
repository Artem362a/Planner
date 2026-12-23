import { useMemo } from "react";
import { splitExtendedMinutes, timeStringToMinutes } from "../../../../utils/time";
import { addLocalDays, formatDayAndMonth } from "../dayDates";
import { AttachedTaskGroup, SmallTaskGroup } from "./SmallTaskGroup";
import SmallTaskRow from "./SmallTaskRow";
import TimelineTask from "./TimelineTask";
import {
  buildTimelineItems,
  buildTimelineScale,
  getDayBoundaries,
  getNowMarker,
  getTimelineHours,
  minuteToY,
} from "./timelineLayout";

function formatDayBoundary(date, dayOffset) {
  const label = formatDayAndMonth(addLocalDays(date, dayOffset));
  return dayOffset === 1 ? `Следующий день — ${label}` : `+${dayOffset} дня — ${label}`;
}

export default function DayTimeline({
  plannedTasks,
  tasksLoaded,
  planDate,
  dayStartTime,
  currentTime,
  categories,
  remindMode,
  isTemplateMode,
  expandedGroupId,
  onToggleGroup,
  actions,
  onOpenSubtasks,
  onEdit,
}) {
  const { hours, startMinute, endMinute, scale, items } = useMemo(() => {
    const planHours = getTimelineHours(plannedTasks, dayStartTime);
    const start = timeStringToMinutes(dayStartTime);
    const end = planHours.at(-1) || start + 60;
    const planScale = buildTimelineScale(plannedTasks, {
      startMinute: start,
      endMinute: end,
      expandedGroupId,
    });
    return {
      hours: planHours,
      startMinute: start,
      endMinute: end,
      scale: planScale,
      items: buildTimelineItems(plannedTasks, planScale, expandedGroupId),
    };
  }, [plannedTasks, dayStartTime, expandedGroupId]);

  const nowMarker = isTemplateMode
    ? null
    : getNowMarker(currentTime, planDate, scale, { startMinute, endMinute });
  const rowProps = { remindMode, isTemplateMode, actions };

  const groupProps = (id) => ({
    isExpanded: expandedGroupId === id,
    onToggle: () => onToggleGroup(id),
    rowProps,
  });
  const renderAttached = (item) =>
    item.type === "attached-group" ? (
      <AttachedTaskGroup key={item.id} group={item} {...groupProps(item.id)} />
    ) : (
      <SmallTaskRow key={item.id} task={item} {...rowProps} />
    );

  return (
    <div className="day-timeline-board" style={{ "--timeline-height": `${scale.height}px` }}>
      <div className="day-timeline-hours">
        {hours.map((minute) => (
          <div
            key={minute}
            className="day-timeline-hour-label"
            style={{ top: `${minuteToY(scale, minute)}px` }}
          >
            {splitExtendedMinutes(minute).clock}
          </div>
        ))}
      </div>

      <div className="day-timeline-track">
        {nowMarker && (
          <div
            className="day-timeline-now-marker"
            style={{ "--now-marker-top": `${nowMarker.top}px` }}
            title={`Сейчас ${nowMarker.label}`}
            aria-hidden="true"
          >
            <span className="day-timeline-now-line" />
            <span className="day-timeline-now-dot" />
          </div>
        )}

        {hours.map((minute) => (
          <div
            key={minute}
            className="day-timeline-grid-line"
            style={{ top: `${minuteToY(scale, minute)}px` }}
          />
        ))}

        {getDayBoundaries(startMinute, endMinute).map(({ minute, dayOffset }) => (
          <div
            key={`day-boundary-${minute}`}
            className="day-timeline-midnight"
            style={{ top: `${minuteToY(scale, minute)}px` }}
          >
            <span>{formatDayBoundary(planDate, dayOffset)}</span>
          </div>
        ))}

        {items.map((item) =>
          item.type === "group" ? (
            <SmallTaskGroup
              key={item.id}
              group={item}
              categories={categories}
              {...groupProps(item.id)}
            />
          ) : (
            <TimelineTask
              key={item.task.id}
              task={item.task}
              top={item.top}
              height={item.height}
              before={item.before.map(renderAttached)}
              after={item.after.map(renderAttached)}
              category={categories[item.task.category]}
              remindMode={remindMode}
              isTemplateMode={isTemplateMode}
              actions={actions}
              onOpenSubtasks={onOpenSubtasks}
              onEdit={onEdit}
            />
          )
        )}

        {tasksLoaded && plannedTasks.length === 0 && (
          <div className="day-timeline-empty">
            Пока нет задач на этот день
          </div>
        )}
      </div>
    </div>
  );
}
