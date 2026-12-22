import { useEffect, useRef, useState } from "react";
import { volumePercent } from "../../utils/volume";
import { errorText } from "./errorText";

function formatAmount(value) {
  return new Intl.NumberFormat("ru-RU").format(Number(value) || 0);
}

/** «35 / 100 стр.» с тонкой полоской прогресса. */
export function VolumeProgressBadge({ done = 0, target, unit, className = "" }) {
  const percent = volumePercent(done, target);
  const label = target
    ? `${formatAmount(done)} / ${formatAmount(target)}${unit ? ` ${unit}` : ""}`
    : `${formatAmount(done)}${unit ? ` ${unit}` : ""}`;
  return (
    <span
      className={`volume-badge ${percent >= 100 ? "is-complete" : ""} ${className}`.trim()}
      title={target ? `Сделано ${percent}%` : "Сделано"}
    >
      <span className="volume-badge-text">{label}</span>
      {!!target && (
        <span className="volume-badge-bar" aria-hidden="true">
          <span style={{ width: `${percent}%` }} />
        </span>
      )}
    </span>
  );
}

/**
 * Отметка в плане дня: «сегодня [ 20 ] стр.» + общий прогресс.
 * Сохраняет по Enter/потере фокуса; значение — сколько сделано именно в этот день.
 */
export function VolumeLogControl({ volume, disabled = false, onSave }) {
  const [draft, setDraft] = useState(String(volume?.done_today || ""));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef(null);

  useEffect(() => {
    setDraft(String(volume?.done_today || ""));
  }, [volume?.done_today]);

  if (!volume) return null;

  async function commit() {
    const trimmed = draft.trim();
    const next = trimmed === "" ? 0 : Number(trimmed);
    if (!Number.isInteger(next) || next < 0 || next > 1_000_000) {
      setError("Целое число от 0");
      return;
    }
    setError("");
    if (next === (volume.done_today || 0)) return;
    try {
      setSaving(true);
      await onSave(next);
    } catch (err) {
      setError(errorText(err, "Не сохранилось"));
      setDraft(String(volume.done_today || ""));
    } finally {
      setSaving(false);
    }
  }

  return (
    <span
      className="volume-log"
      // Строка задачи открывает редактор по клику и перетаскивается мышью —
      // поле ввода не должно запускать ни то, ни другое.
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onTouchStart={(event) => event.stopPropagation()}
    >
      <label className="volume-log-field">
        <span>сегодня</span>
        <input
          ref={inputRef}
          type="text"
          inputMode="numeric"
          aria-label="Сделано сегодня"
          placeholder="0"
          value={draft}
          disabled={disabled || saving}
          onChange={(event) => setDraft(event.target.value.replace(/[^\d]/g, "").slice(0, 7))}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              inputRef.current?.blur();
            }
            if (event.key === "Escape") {
              setDraft(String(volume.done_today || ""));
              setError("");
            }
          }}
        />
        {volume.unit && <span>{volume.unit}</span>}
      </label>
      <VolumeProgressBadge done={volume.done_total} target={volume.target} unit={volume.unit} />
      {error && <span className="volume-log-error" role="alert">{error}</span>}
    </span>
  );
}
