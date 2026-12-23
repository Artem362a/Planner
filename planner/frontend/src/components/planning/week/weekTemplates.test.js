import { expect, it } from "vitest";
import { parseLocalDate } from "../../../utils/dates";
import { templateTaskToWeekTask, weekTaskToTemplateTask } from "./weekTemplates";

const weekStart = parseLocalDate("2026-10-05");
const templateTask = {
  name: "Бег", category: "sport", important: true, status: 0, task_type: "recurring", repeat_days: [0, 2],
  volume_value: 5, volume_unit: "км", start_offset: 1, end_offset: 6, subtasks: [{ id: 1, title: "a", done: false }],
};

it("puts a template task on the visible week and back", () => {
  const task = templateTaskToWeekTask(templateTask, weekStart, { id: -3, orderIndex: 2 });
  expect(task).toMatchObject({ id: -3, order_index: 2, start_date: "2026-10-06", end_date: "2026-10-11" });
  expect(weekTaskToTemplateTask(task, weekStart)).toEqual(templateTask);
});

it("fills the gaps of an old template", () => {
  expect(templateTaskToWeekTask({ start_offset: 3 }, weekStart, { id: -1, orderIndex: 0 })).toEqual({
    id: -1, name: "", category: null, important: false, status: 0, task_type: "normal", repeat_days: [],
    volume_value: null, volume_unit: null, subtasks: [], start_date: "2026-10-08", end_date: "2026-10-08", order_index: 0,
  });
  expect(templateTaskToWeekTask({ start_offset: 3, end_offset: 1 }, weekStart, { id: -1, orderIndex: 0 }).end_date).toBe("2026-10-08");
});

it("keeps only the part of a longer task that is inside the week", () => {
  expect(weekTaskToTemplateTask({ name: "Долгая", status: 1, start_date: "2026-09-01", end_date: "2026-10-30" }, weekStart))
    .toMatchObject({ status: 1, start_offset: 0, end_offset: 6 });
});
