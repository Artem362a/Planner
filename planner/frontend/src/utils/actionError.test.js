import { expect, it } from "vitest";
import { actionErrorText } from "./actionError";

it("keeps a Russian explanation and replaces technical text", () => {
  expect(actionErrorText(new Error("Дата вне плана"), "Не удалось")).toBe("Дата вне плана");
  expect(actionErrorText(new TypeError("Failed to fetch"), "Не удалось")).toBe("Не удалось");
  expect(actionErrorText(undefined, "Не удалось")).toBe("Не удалось");
});
