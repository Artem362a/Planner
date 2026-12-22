import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App";

vi.mock("./components/planning/day/DayOverview", () => ({ default: () => null }));
vi.mock("./components/planning/month/MonthCalendar", () => ({ default: () => null }));
vi.mock("./components/planning/week/week_plan", () => ({ default: () => null }));
vi.mock("./components/goals/Targets", () => ({ default: () => null }));
vi.mock("./components/NotificationsBell", () => ({ default: () => null }));
vi.mock("./pages/landing/LandingPage", () => ({ default: () => <div>landing</div> }));

const USER = { id: 1, username: "Лиза", email: "user@example.com", theme: "light" };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

let container, root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom reports every real navigation as "not implemented" through console.error.
  vi.spyOn(console, "error").mockImplementation(() => {});
  window.history.replaceState(null, "", "/");
  localStorage.setItem("access_token", "valid-token");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const render = () => act(async () => root.render(<App />));
const click = (element) => act(async () => element.click());

it.each([
  ["a network failure", async () => { throw new TypeError("Failed to fetch"); }],
  ["502 from the proxy", async () => new Response("<html>", { status: 502 })],
  ["500 from the backend", async () => json({}, 500)],
])("keeps the session after %s and lets the user retry", async (_name, response) => {
  vi.stubGlobal("fetch", vi.fn(response));
  await render();
  expect(localStorage.getItem("access_token")).toBe("valid-token");
  expect(container.textContent).not.toContain("landing");

  fetch.mockImplementation(async () => json(USER));
  await click(container.querySelector(".auth-card button"));
  expect(container.querySelector(".side-menu-user-name").textContent).toBe("Лиза");
});

it("ends the session when the server rejects the token", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => json({ detail: "Invalid token" }, 401)));
  await render();
  expect(localStorage.getItem("access_token")).toBeNull();
  expect(container.textContent).toContain("landing");
});

function stubSessionApi(revoke) {
  vi.stubGlobal("fetch", vi.fn(async (url, { method = "GET", headers } = {}) => {
    if (url === "/api/auth/me") return json(USER);
    if (headers?.Authorization !== "Bearer valid-token") return json({}, 401);
    if (url === "/api/auth/sessions") return json([{ id: 8, is_current: false }, { id: 7, is_current: true }]);
    return revoke(`${method} ${url}`);
  }));
}

it("revokes only the current server session on logout", async () => {
  const revoke = vi.fn(async () => json({ message: "ok" }));
  stubSessionApi(revoke);
  await render();
  const logout = container.querySelector(".side-menu-logout");
  await act(async () => { logout.click(); logout.click(); });
  await vi.waitFor(() => expect(localStorage.getItem("access_token")).toBeNull());
  expect(revoke.mock.calls).toEqual([["DELETE /api/auth/sessions/7"]]);
});

it("logs out locally even when the session cannot be revoked", async () => {
  const revoke = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
  stubSessionApi(revoke);
  await render();
  await click(container.querySelector(".side-menu-logout"));
  await vi.waitFor(() => expect(localStorage.getItem("access_token")).toBeNull());
  expect(revoke).toHaveBeenCalled();
});

const shownTheme = () => document.documentElement.getAttribute("data-theme");

it("keeps the stored dark theme until the profile arrives, then follows the profile", async () => {
  localStorage.setItem("theme", "dark");
  let answer;
  vi.stubGlobal("fetch", vi.fn(() => new Promise((resolve) => { answer = resolve; })));
  await render();
  expect(shownTheme()).toBe("dark");
  expect(localStorage.getItem("theme")).toBe("dark");

  await act(async () => answer(json(USER)));
  expect(shownTheme()).toBe("light");
  expect(localStorage.getItem("theme")).toBe("light");
});

it("does not lose the stored theme when the profile request fails", async () => {
  localStorage.setItem("theme", "dark");
  vi.stubGlobal("fetch", vi.fn(async () => json({}, 502)));
  await render();
  expect(shownTheme()).toBe("dark");
  expect(localStorage.getItem("theme")).toBe("dark");
});

it("shows the public pages in the light theme without a valid session", async () => {
  localStorage.setItem("theme", "dark");
  vi.stubGlobal("fetch", vi.fn(async () => json({}, 401)));
  await render();
  expect(container.textContent).toContain("landing");
  expect(shownTheme()).toBe("light");
});

it("returns to the light theme after logout", async () => {
  stubSessionApi(async () => json({ message: "ok" }));
  fetch.mockImplementationOnce(async () => json({ ...USER, theme: "dark" }));
  await render();
  expect(shownTheme()).toBe("dark");
  await click(container.querySelector(".side-menu-logout"));
  await vi.waitFor(() => expect(container.textContent).toContain("landing"));
  expect(shownTheme()).toBe("light");
  expect(localStorage.getItem("theme")).toBe("light");
});

it("keeps the closed side menu out of the tab order and manages its focus", async () => {
  stubSessionApi(async () => json({ message: "ok" }));
  await render();
  const menu = container.querySelector(".side-menu");
  const trigger = container.querySelector('[aria-label="Открыть меню"]');
  expect(menu.hasAttribute("inert")).toBe(true);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(trigger.getAttribute("aria-controls")).toBe(menu.id);

  await click(trigger);
  expect(menu.hasAttribute("inert")).toBe(false);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(menu.contains(document.activeElement)).toBe(true);

  await act(async () => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(menu.classList.contains("open")).toBe(false);
  expect(document.activeElement).toBe(trigger);

  for (const selector of [".side-menu-close", ".side-menu-backdrop"]) {
    await click(trigger);
    await click(container.querySelector(selector));
    expect(menu.hasAttribute("inert")).toBe(true);
    expect(document.activeElement).toBe(trigger);
  }
});
