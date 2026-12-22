import React from "react";
import { DisclosureIcon } from "../icons";

const PRIORITY_OPTIONS = [
  {
    key: "medium",
    label: "Обычный",
    color: "#8bb8ff",
  },
  {
    key: "high",
    label: "Важный",
    color: "#e46b6b",
  },
];

function PrioritySelect({ value, onChange }) {
  const [open, setOpen] = React.useState(false);
  const rootRef = React.useRef(null);
  const triggerRef = React.useRef(null);
  const listId = React.useId();

  const selected =
    PRIORITY_OPTIONS.find((item) => item.key === value) || PRIORITY_OPTIONS[0];

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  React.useEffect(() => {
    if (!open) return;

    function handleClickOutside(event) {
      if (!rootRef.current?.contains(event.target)) {
        setOpen(false);
      }
    }

    function handleEscape(event) {
      if (event.key === "Escape") close();
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  return (
    <div className="priority-select" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        className={`priority-select-trigger ${open ? "priority-select-trigger--open" : ""}`}
        onClick={() => setOpen((prev) => !prev)}
      >
        <div className="priority-select-trigger-content">
          <span
            className="priority-dot"
            style={{ backgroundColor: selected.color }}
          />
          <span>{selected.label}</span>
        </div>

        <span className="priority-select-arrow"><DisclosureIcon open={open} /></span>
      </button>

      {open && (
        <div className="priority-select-dropdown" id={listId} role="group" aria-label="Приоритет">
          <div className="priority-select-options">
            {PRIORITY_OPTIONS.map((item) => (
              <button
                key={item.key}
                type="button"
                aria-pressed={item.key === selected.key}
                className={`priority-select-option ${
                  item.key === selected.key ? "priority-select-option--active" : ""
                }`}
                onClick={() => {
                  onChange(item.key);
                  close();
                }}
              >
                <span
                  className="priority-dot"
                  style={{ backgroundColor: item.color }}
                />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default PrioritySelect;