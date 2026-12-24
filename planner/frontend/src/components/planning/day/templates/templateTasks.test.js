import { expect, it } from "vitest";
import { withPlanTimes } from "../planTimes";
import { dayTasksToTemplate, projectTemplate, templateToDayTasks } from "./templateTasks";

it("turns a template into tasks with local ids and back", () => {
  const row = {
    title: "Лекция", start_time: "09:00", start_day_offset: 1, duration_min: 90,
    priority: "high", category: "work", subtasks: [{ id: 1, title: "Конспект", done: false }],
  };
  let id = -1;
  const tasks = templateToDayTasks({ tasks: [row, { title: "Обед" }] }, () => id--);
  expect(tasks.map((task) => [task.id, task.order_index, task.status])).toEqual([[-1, 0, 0], [-2, 1, 0]]);
  expect(dayTasksToTemplate(tasks)).toEqual([row, {
    title: "Обед", start_time: null, start_day_offset: 0, duration_min: null,
    priority: "medium", category: null, subtasks: [],
  }]);
  expect(templateToDayTasks({}, () => 0)).toEqual([]);
});

it("keeps the pinned place of a task unless it has an exact time", () => {
  const [pinned, timed] = dayTasksToTemplate(templateToDayTasks({ tasks: [
    { title: "Душ", placement: "start" }, { title: "Лекция", start_time: "09:00", placement: "end" },
  ] }, () => 0));
  expect(pinned.placement).toBe("start");
  expect(timed).not.toHaveProperty("placement");
});

it("puts pinned tasks around the plan when it counts the end", () => {
  const plan = withPlanTimes([{ id: 1, duration_min: 60, start_time: "22:30" }], "06:00");
  const template = (placement) => ({ tasks: [{ duration_min: 60, placement }] });
  expect(projectTemplate(template("start"), plan, "06:00")).toEqual({ end: 23 * 60 + 30 });
  expect(projectTemplate(template("end"), plan, "06:00")).toEqual({ end: 24 * 60 + 30 });
});

it("counts a task pinned to the end from the latest task, not from an early lecture", () => {
  const plan = withPlanTimes([{ id: 1, duration_min: 600 }], "06:00");
  const tasks = [{ duration_min: 30, start_time: "08:00" }, { duration_min: 30, placement: "end" }];
  expect(projectTemplate({ tasks }, plan, "06:00")).toEqual({ end: 16 * 60 + 30 });
});

it("counts where the plan ends with a template and keeps it within 48 hours", () => {
  const plan = (...tasks) => withPlanTimes(tasks, "06:00");
  const template = (hours) => ({ tasks: [{ duration_min: hours * 60 }] });
  expect(projectTemplate(template(2), plan(), "06:00")).toEqual({ end: 8 * 60 });
  expect(projectTemplate(template(2), plan({ id: 1, duration_min: 60, start_time: "20:00" }), "06:00")).toEqual({ end: 23 * 60 });
  expect(projectTemplate(template(40), plan({ id: 1, duration_min: 9 * 60 }), "06:00").error).toContain("Суммарная длительность");
  expect(projectTemplate(template(40), plan({ id: 1, duration_min: 60, start_time: "20:00" }), "06:00").error).toContain("от начала дня");
});
