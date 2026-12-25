import { useState } from "react";
import { formatLocalDate } from "../../../utils/dates";
import { scheduledDayIndexes } from "./weekTasks";

/** Окошко отметки объёма: какая задача, какой день и где стоит его клетка. */
export default function useVolumeEdit(weekDays) {
  // { task, dayIndex, anchor } или null.
  const [volumeEdit, setVolumeEdit] = useState(null);

  // Клик по полоске — день под курсором, по названию — сегодня (или ближайший день задачи).
  function open(task, event, fromBar) {
    const track = event.currentTarget
      .closest(".week-grid-row")
      ?.querySelector(".week-grid-days-track");
    const allowed = scheduledDayIndexes(task, weekDays);
    if (!track || allowed.length === 0) return;

    const rect = track.getBoundingClientRect();
    const columnWidth = rect.width / 7;
    const today = formatLocalDate(new Date());
    const todayIndex = weekDays.findIndex(({ str }) => str === today);
    const wanted = fromBar
      ? Math.floor((event.clientX - rect.left) / columnWidth)
      : todayIndex >= 0 ? todayIndex : allowed[0];
    const dayIndex = allowed.reduce((best, index) =>
      Math.abs(index - wanted) < Math.abs(best - wanted) ? index : best
    );

    setVolumeEdit({
      task,
      dayIndex,
      anchor: {
        left: rect.left + dayIndex * columnWidth,
        width: columnWidth,
        top: rect.top,
        bottom: rect.bottom,
      },
    });
  }

  return { volumeEdit, open, close: () => setVolumeEdit(null) };
}
