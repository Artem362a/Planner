import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { VolumeLogControl, VolumeProgressBadge } from "./VolumeProgress";
import { volumePercent } from "../../utils/volume";

let container, root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

const volume = { week_task_id: 7, target: 100, unit: "стр.", done_total: 35, done_today: 0 };

function typeInto(input, value) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

it("shows progress against the target", async () => {
  await act(async () => root.render(<VolumeProgressBadge done={35} target={100} unit="стр." />));
  expect(container.textContent).toContain("35 / 100 стр.");
  expect(volumePercent(150, 100)).toBe(100);
  expect(volumePercent(5, null)).toBe(0);
});

it("saves today's amount on Enter and ignores non-digits", async () => {
  const onSave = vi.fn().mockResolvedValue({});
  await act(async () => root.render(<VolumeLogControl volume={volume} onSave={onSave} />));
  const input = container.querySelector('[aria-label="Сделано сегодня"]');
  await act(async () => typeInto(input, "2a0"));
  expect(input.value).toBe("20");
  await act(async () => { input.focus(); input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await act(async () => input.blur());
  expect(onSave).toHaveBeenCalledWith(20);
  expect(onSave).toHaveBeenCalledTimes(1);
});

it("does not save when the value did not change", async () => {
  const onSave = vi.fn();
  await act(async () => root.render(<VolumeLogControl volume={{ ...volume, done_today: 10 }} onSave={onSave} />));
  const input = container.querySelector('[aria-label="Сделано сегодня"]');
  await act(async () => { input.focus(); input.blur(); });
  expect(onSave).not.toHaveBeenCalled();
});

it("shows a readable message when the server is unreachable", async () => {
  const onSave = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
  await act(async () => root.render(<VolumeLogControl volume={volume} onSave={onSave} />));
  const input = container.querySelector('[aria-label="Сделано сегодня"]');
  await act(async () => { input.focus(); typeInto(input, "20"); });
  await act(async () => input.blur());
  expect(container.querySelector('[role="alert"]').textContent).toBe("Не сохранилось");
});
