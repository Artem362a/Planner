import { apiRequest } from "./client";

export async function fetchStatistics(
  periodDays = 30,
  { startDate = null, endDate = null, allTime = false } = {},
) {
  const params = new URLSearchParams({ period_days: String(periodDays) });
  if (startDate && !allTime) params.set("start_date", startDate);
  if (endDate && !allTime) params.set("end_date", endDate);
  if (allTime) params.set("all_time", "true");

  return apiRequest(`/statistics?${params.toString()}`, "Ошибка загрузки статистики");
}
