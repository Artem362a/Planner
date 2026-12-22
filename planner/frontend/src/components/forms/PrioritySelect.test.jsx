import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PrioritySelect from "./PrioritySelect";

let container;
let root;
let onChange;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onChange = vi.fn();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<PrioritySelect value="medium" onChange={onChange} />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const trigger = () => container.querySelector(".priority-select-trigger");
const options = () => [...container.querySelectorAll(".priority-select-option")];
const click = (element) => act(async () => element.click());
const escape = () => act(async () => {
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
});

it("exposes whether it is open and which priority is chosen, and returns focus after a choice", async () => {
  expect(trigger().getAttribute("aria-expanded")).toBe("false");
  await click(trigger());
  expect(trigger().getAttribute("aria-expanded")).toBe("true");
  expect(options().map((option) => option.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
  options()[1].focus();
  await click(options()[1]);
  expect(onChange).toHaveBeenCalledWith("high");
  expect(document.activeElement).toBe(trigger());
});

it("takes focus on Escape only when it is open", async () => {
  await escape();
  expect(document.activeElement).toBe(document.body);
  await click(trigger());
  await escape();
  expect(options()).toEqual([]);
  expect(document.activeElement).toBe(trigger());
});
