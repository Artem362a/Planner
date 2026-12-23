import { apiRequest } from "./client";

function normalizeGoalPayload(body = {}) {
  return {
    title: (body.title || "").trim(),
    description: (body.description || "").trim() || null,
    color: body.color || "#7ECF8A",
    category_key: body.category_key || null,
    status: body.status || "active",

    goal_type: body.goal_type || "one_time",
    target_date: body.target_date || null,
    repeat_unit: body.repeat_unit || null,
    has_stages: Boolean(body.has_stages),
    schedule_mode: body.schedule_mode || null,
  };
}

function normalizeGoal(goal) {
  return {
    ...goal,
    title: goal?.title || "",
    description: goal?.description || null,
    color: goal?.color || "#7ECF8A",
    status: goal?.status || "active",
    goal_type: goal?.goal_type || "one_time",
    target_date: goal?.target_date || null,
    repeat_unit: goal?.repeat_unit || null,
    has_stages: Boolean(goal?.has_stages),
    schedule_mode: goal?.schedule_mode || null,
    stages: Array.isArray(goal?.stages) ? goal.stages : [],
    progress: typeof goal?.progress === "number" ? goal.progress : 0,
    day_done: Boolean(goal?.day_done),
  };
}

export async function fetchGoals() {
  const data = await apiRequest("/goals", "Failed to fetch goals");
  return Array.isArray(data) ? data.map(normalizeGoal) : [];
}

export async function createGoal(body) {
  const data = await apiRequest("/goals", "Failed to create goal", {
    method: "POST",
    body: normalizeGoalPayload(body),
  });
  return normalizeGoal(data);
}

export async function updateGoal(goalId, body) {
  const data = await apiRequest(`/goals/${goalId}`, "Failed to update goal", {
    method: "PATCH",
    body: normalizeGoalPayload(body),
  });
  return normalizeGoal(data);
}

export function deleteGoal(goalId) {
  return apiRequest(`/goals/${goalId}`, "Failed to delete goal", { method: "DELETE" });
}

export async function toggleGoalFocus(goalId) {
  const data = await apiRequest(`/goals/${goalId}/focus`, "Failed to toggle goal focus", {
    method: "PATCH",
  });
  return normalizeGoal(data);
}

export async function createGoalStage(goalId, body) {
  const data = await apiRequest(`/goals/${goalId}/stages`, "Failed to create goal stage", {
    method: "POST",
    body: {
      title: (body.title || "").trim(),
      done: Boolean(body.done),
      planned_date: body.planned_date || null,
      ...(body.order_index != null ? { order_index: body.order_index } : {}),
    },
  });
  return normalizeGoal(data);
}

export async function updateGoalStage(goalId, stageId, body) {
  const data = await apiRequest(`/goals/${goalId}/stages/${stageId}`, "Failed to update goal stage", {
    method: "PATCH",
    body: {
      title: (body.title || "").trim(),
      done: Boolean(body.done),
      planned_date: body.planned_date || null,
      ...(body.order_index != null ? { order_index: body.order_index } : {}),
    },
  });
  return normalizeGoal(data);
}

export async function deleteGoalStage(goalId, stageId) {
  const data = await apiRequest(`/goals/${goalId}/stages/${stageId}`, "Failed to delete goal stage", {
    method: "DELETE",
  });
  return normalizeGoal(data);
}

export async function fetchGoalsForDay(day) {
  const data = await apiRequest(`/goals/day/${day}`, "Failed to fetch goals for day");
  return Array.isArray(data) ? data.map(normalizeGoal) : [];
}

export async function toggleGoalDayItem(body) {
  const data = await apiRequest("/goals/day-item/toggle", "Failed to toggle day goal item", {
    method: "PATCH",
    body,
  });
  return normalizeGoal(data);
}

export function toggleGoalWeekItem(body) {
  return apiRequest("/goals/week-item/toggle", "Failed to toggle week goal item", {
    method: "PATCH",
    body,
  });
}

// Цели строками недельной сетки: [{ goal_id, title, color, markers: [{ date,
// kind, stage_id, title, done }] }].
export async function fetchGoalsWeekGrid(weekStart) {
  const data = await apiRequest(
    `/goals/week-grid?week_start=${weekStart}`,
    "Failed to fetch goals week grid"
  );
  return Array.isArray(data) ? data : [];
}
