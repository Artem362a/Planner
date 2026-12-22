import { useEffect, useState } from "react";
import { fetchScheduleSubscription } from "../../../api/schedule";

/** Подключено ли расписание и открыто ли его окно. Отключить могли в другой вкладке. */
export default function useWeekSchedule() {
  const [isConnected, setIsConnected] = useState(false);
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    let active = true;

    function refreshConnection() {
      fetchScheduleSubscription()
        .then((value) => {
          if (!active) return;
          const connected = Boolean(value?.connected);
          setIsConnected(connected);
          if (!connected) setIsOpen(false);
        })
        .catch(() => {
          if (active) setIsConnected(false);
        });
    }

    function handleVisibility() {
      if (document.visibilityState === "visible") refreshConnection();
    }

    refreshConnection();
    window.addEventListener("focus", refreshConnection);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      active = false;
      window.removeEventListener("focus", refreshConnection);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  return { isConnected, isOpen, open: () => setIsOpen(true), close: () => setIsOpen(false) };
}
