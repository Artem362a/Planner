import { useMemo, useState } from "react";
import { useGlobalEvent } from "../useGlobalEvent";
import { useResetOnChange } from "../useResetOnChange";

export function useTaskSelection(viewKey) {
  const [selectedIds, setSelectedIds] = useState([]);
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const clear = () => setSelectedIds([]);

  useResetOnChange(viewKey, clear);

  useGlobalEvent(window, "keydown", (event) => {
    if (event.key === "Escape") clear();
  });

  return {
    selectedIds,
    isActive: selectedIds.length > 0,
    has: (id) => selectedIdSet.has(id),
    select: setSelectedIds,
    clear,
    toggle: (id) =>
      setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])),
    deselect: (ids) => setSelectedIds((prev) => prev.filter((id) => !ids.includes(id))),
  };
}
