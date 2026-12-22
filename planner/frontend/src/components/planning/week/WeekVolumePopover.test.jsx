import { act, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import WeekVolumePopover from "./WeekVolumePopover";

function Host({ onSave = async () => {} }) {
  const [open, setOpen] = useState(false);
  return (
    <StrictMode>
      <button id="opener" onClick={() => setOpen(true)}>Задача</button>
      <button id="other">Другое</button>
      {open && (
        <WeekVolumePopover
          anchor={{ left: 0, width: 50, top: 10, bottom: 30 }}
          dayLabel="пн"
          initialValue="5"
          progressLabel=""
          onSave={onSave}
          onToggleDone={() => {}}
          onClose={() => setOpen(false)}
        />
      )}
    </StrictMode>
  );
}

let root, container;
const popover = () => document.querySelector(".week-volume-pop");
const byId = (id) => document.getElementById(id);
const submit = () => popover().querySelector("form").requestSubmit();
const open = async (props) => {
  await act(async () => root.render(<Host {...props} />));
  byId("opener").focus();
  await act(async () => byId("opener").click());
  expect(popover().contains(document.activeElement)).toBe(true);
};
const clickOutside = () =>
  act(async () => {
    byId("other").dispatchEvent(new Event("pointerdown", { bubbles: true }));
    byId("other").focus();
  });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it.each([
  ["Escape", () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))],
  ["save", submit],
  ["toggle", () => document.querySelector(".week-volume-pop-done").click()],
])("returns focus to the opener after closing by %s", async (_name, close) => {
  await open();
  await act(async () => close());
  expect(popover()).toBeNull();
  expect(document.activeElement).toBe(byId("opener"));
});

it("does not take focus from what was clicked outside, even if a save ends later", async () => {
  let finish;
  await open({ onSave: () => new Promise((resolve) => { finish = resolve; }) });
  await act(async () => submit());
  await clickOutside();
  expect(popover()).toBeNull();
  await act(async () => finish());
  expect(document.activeElement).toBe(byId("other"));
});
