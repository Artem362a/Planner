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
