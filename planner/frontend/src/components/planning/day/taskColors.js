import { hexToRgba } from "../../../utils/colors";

export const DONE_COLOR = "#aaaaaa";
export const NO_CATEGORY_COLOR = "#BBBBBB";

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
