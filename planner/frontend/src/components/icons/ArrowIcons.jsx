import React from "react";

// Единые SVG-стрелки вместо текстовых глифов (←, ‹, ▼ …): глифы зависят от
// метрик шрифта и в кнопках-кружках встают не по центру.
const baseProps = {
  width: 16,
  height: 16,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2.25,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
  focusable: "false",
};

const CHEVRON_ROTATION = { right: 0, down: 90, left: 180, up: 270 };

export function ChevronIcon({ direction = "right", size = 16, className = "", style, ...rest }) {
  const rotation = CHEVRON_ROTATION[direction] ?? 0;
  return (
    <svg
      {...baseProps}
      width={size}
      height={size}
      className={`ui-icon ui-icon-chevron ${className}`.trim()}
      style={rotation ? { transform: `rotate(${rotation}deg)`, ...style } : style}
      {...rest}
    >
      <path d="M9.5 5.5 16 12l-6.5 6.5" />
    </svg>
  );
}

export function ArrowIcon({ direction = "right", size = 16, className = "", style, ...rest }) {
  const rotation = CHEVRON_ROTATION[direction] ?? 0;
  return (
    <svg
      {...baseProps}
      width={size}
      height={size}
      className={`ui-icon ui-icon-arrow ${className}`.trim()}
      style={rotation ? { transform: `rotate(${rotation}deg)`, ...style } : style}
      {...rest}
    >
      <path d="M4.5 12h15M13.5 6l6 6-6 6" />
    </svg>
  );
}

// Раскрывающийся список/блок: стрелка вниз, при открытии — вверх.
export function DisclosureIcon({ open = false, size = 12, className = "", ...rest }) {
  return (
    <ChevronIcon
      direction={open ? "up" : "down"}
      size={size}
      className={`ui-icon-disclosure ${className}`.trim()}
      {...rest}
    />
  );
}
