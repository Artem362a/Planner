import { afterEach, expect, it } from "vitest";
import { hexToRgba } from "../../../utils/colors";
import { getBlockSurface } from "./taskColors";

afterEach(() => document.documentElement.removeAttribute("data-theme"));

it.each([["#9B7BE8", "rgba(155, 123, 232, 0.2)"], ["#abc", "rgba(170, 187, 204, 0.2)"],
  [undefined, "rgba(187, 187, 187, 0.2)"], ["zzz", "rgba(187, 187, 187, 0.2)"]])(
  "adds transparency to %s", (color, expected) => { expect(hexToRgba(color, 0.2)).toBe(expected); }
);

it("paints blocks opaque only in the dark theme", () => {
  const shades = { darkPercent: 6, lightFrom: 0.2, lightTo: 0.1 };
  expect(getBlockSurface("#000000", shades)).toEqual({
    background: "linear-gradient(90deg, rgba(0, 0, 0, 0.2) 0%, rgba(0, 0, 0, 0.1) 100%)",
  });
  document.documentElement.setAttribute("data-theme", "dark");
  expect(getBlockSurface("#000000", shades)).toMatchObject({
    background: "color-mix(in srgb, #000000 6%, var(--surface-secondary))", borderTopColor: "var(--line)",
  });
});
