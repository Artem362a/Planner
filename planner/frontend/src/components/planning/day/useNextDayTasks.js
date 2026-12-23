import { useEffect, useMemo, useState } from "react";
import { fetchDaySettings, fetchDayTasks } from "../../../api/tasks";
import { DAY_MINUTES, withPlanTimes } from "./planTimes";
import { DEFAULT_DAY_START } from "./useDayStart";

const EMPTY_PLAN = { tasks: [], dayStartTime: DEFAULT_DAY_START };

/** Задачи следующего дня; минуты отсчитаны от полуночи текущего. */
export function useNextDayTasks(nextDayString, isTemplateMode) {
  const [plan, setPlan] = useState(EMPTY_PLAN);

  useEffect(() => {
    if (isTemplateMode) return;
    let active = true;
    Promise.all([fetchDayTasks(nextDayString), fetchDaySettings(nextDayString)])
      .then(([tasks, settings]) => {
        if (!active) return;
        setPlan({ tasks: tasks || [], dayStartTime: settings?.start_time || DEFAULT_DAY_START });
      })
      .catch((error) => {
        console.error(error);
        if (active) setPlan(EMPTY_PLAN);
      });
    return () => { active = false; };
  }, [nextDayString, isTemplateMode]);

  return useMemo(
    () =>
      withPlanTimes(plan.tasks, plan.dayStartTime).map((task) => ({
        ...task,
        timeline_start_min: DAY_MINUTES + task.timeline_start_min,
        timeline_end_min: DAY_MINUTES + task.timeline_end_min,
      })),
    [plan]
  );
}
