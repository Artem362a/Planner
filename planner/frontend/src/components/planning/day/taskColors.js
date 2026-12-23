export const DONE_COLOR = "#aaaaaa";
export const NO_CATEGORY_COLOR = "#BBBBBB";

export function hexToRgba(hex, alpha) {
  if (!hex) return `rgba(187, 187, 187, ${alpha})`;

  const clean = hex.replace("#", "");
  const normalized =
    clean.length === 3
      ? clean
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : clean;

  const bigint = parseInt(normalized, 16);
  if (Number.isNaN(bigint)) return `rgba(187, 187, 187, ${alpha})`;

  const r = (bigint >> 16) & 255;
  const g = (bigint >> 8) & 255;
  const b = bigint & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Фон блока таймлайна. Dark timeline blocks use opaque surfaces; category color
 * stays on edges and icons.
 */
export function getBlockSurface(color, { darkPercent, lightFrom, lightTo }) {
  if (document.documentElement.getAttribute("data-theme") === "dark") {
    return {
      background: `color-mix(in srgb, ${color} ${darkPercent}%, var(--surface-secondary))`,
      borderTopColor: "var(--line)",
      borderRightColor: "var(--line)",
      borderBottomColor: "var(--line)",
    };
  }
  return {
    background: `linear-gradient(90deg, ${hexToRgba(color, lightFrom)} 0%, ${hexToRgba(color, lightTo)} 100%)`,
  };
}
