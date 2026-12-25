import WeekVolumePopover from "./WeekVolumePopover";
import { reportChangeFailure } from "./changeFailures";
import { isWeekTaskDone } from "./weekTasks";

export default function WeekVolumeEditor({ volumeEdit, weekDays, onSave, onToggleDone, onClose }) {
  const { task, dayIndex, anchor } = volumeEdit;
  const day = weekDays[dayIndex];
  const unit = task.volume_unit ? ` ${task.volume_unit}` : "";

  return (
    <WeekVolumePopover
      key={`${task.id}-${day.str}`}
      anchor={anchor}
      dayLabel={day.date.toLocaleDateString("ru-RU", { weekday: "short", day: "numeric", month: "numeric" })}
      initialValue={String(task.day_volume?.[day.str] ?? "")}
      unit={task.volume_unit}
      progressLabel={`${task.task_type === "recurring" ? "За неделю" : "Всего"}: ${task.volume_done || 0} из ${task.volume_value}${unit}`}
      isDone={isWeekTaskDone(task, weekDays)}
      onSave={(amount) => onSave(task, day.str, amount)}
      onLateFailure={(error) => reportChangeFailure(task.name, error, "Не удалось сохранить объём")}
      onToggleDone={() => onToggleDone(task)}
      onClose={onClose}
    />
  );
}
