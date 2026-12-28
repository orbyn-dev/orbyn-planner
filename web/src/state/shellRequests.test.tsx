import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { consumeCalendarDay, peekCalendarDay, requestCalendarDay } from "./calendarTarget";
import { RouterProvider, useRouter } from "./router";
import { consumeShellRequest, peekShellRequest, requestShell, type ShellRequest } from "./shellRequests";

beforeEach(() => {
  history.replaceState(null, "", "/today");
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
});

afterEach(() => {
  const request = peekShellRequest();
  if (request) consumeShellRequest(request);
  const day = peekCalendarDay();
  if (day) consumeCalendarDay(day);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  ["/projects", { kind: "new-project" }],
  ["/projects", { kind: "projects-show", show: "done" }],
  ["/lists", { kind: "new-list" }],
  ["/lists", { kind: "rename-list", id: "work" }],
  ["/settings", { kind: "rename-calendar", id: "team" }],
  ["/tasks", { kind: "tasks-view", view: "board" }],
  ["/calendar", { kind: "calendar-view", view: "agenda" }],
  ["/calendar", { kind: "calendar-today" }],
] satisfies [string, ShellRequest][])("keeps %s requests during loading only until navigation (%j)", (path, request) => {
  const { result } = renderHook(useRouter, { wrapper: RouterProvider });
  requestShell(request);
  act(() => result.current.navigate(path));
  expect(peekShellRequest()).toBe(request);
  act(() => {
    result.current.navigate("/today");
    result.current.navigate(path);
  });
  expect(peekShellRequest()).toBeNull();
});

it.each([{ kind: "calendar-today" }, { kind: "calendar-view", view: "month" }] as const)(
  "keeps only the latest of a pending sidebar day and $kind", (request) => {
    requestCalendarDay("2026-12-29");
    requestShell(request);
    expect(peekCalendarDay()).toBeNull();
    expect(peekShellRequest()).toBe(request);
    requestCalendarDay("2026-12-30");
    expect(peekCalendarDay()?.day).toBe("2026-12-30");
    expect(peekShellRequest()).toBeNull();
  },
);
