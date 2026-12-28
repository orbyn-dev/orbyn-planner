import { StrictMode, Suspense, type ReactNode } from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LocalStore } from "../../data/local/LocalStore";
import { MemoryPersistence } from "../../data/local/persistence";
import { consumeCalendarDay, peekCalendarDay, requestCalendarDay } from "../../state/calendarTarget";
import { ClockProvider } from "../../state/clock";
import { PrefsProvider } from "../../state/prefs";
import { RouterProvider } from "../../state/router";
import { consumeShellRequest, peekShellRequest, requestShell } from "../../state/shellRequests";
import * as shortcuts from "../../state/shortcuts";
import { StoreProvider } from "../../state/store";
import { UiProvider } from "../../ui/product/UiProvider";
import { CalendarPage } from "./CalendarPage";

const now = () => new Date(2026, 10, 6, 10);
async function open(page: ReactNode) {
  const store = new LocalStore({ persistence: new MemoryPersistence(), now, broadcast: false });
  await store.ready;
  return render(page, {
    wrapper: ({ children }) => (
      <StrictMode>
        <ClockProvider value={now}>
          <RouterProvider>
            <StoreProvider store={store}>
              <PrefsProvider><UiProvider>{children}</UiProvider></PrefsProvider>
            </StoreProvider>
          </RouterProvider>
        </ClockProvider>
      </StrictMode>
    ),
  });
}

beforeEach(() => {
  vi.spyOn(shortcuts, "hasMacShortcuts").mockReturnValue(true);
});
afterEach(() => {
  const request = peekShellRequest();
  if (request) consumeShellRequest(request);
  const day = peekCalendarDay();
  if (day) consumeCalendarDay(day);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const radio = (name: string) => screen.getByRole("radio", { name });

it("opens Calendar in Month and switches views without moving the date", async () => {
  requestShell({ kind: "calendar-view", view: "month" });
  await open(<CalendarPage />);
  expect(radio("Month")).toBeChecked();
  expect(peekShellRequest()).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Next" }));
  act(() => requestShell({ kind: "calendar-view", view: "day" }));
  expect(radio("Day")).toBeChecked();
  expect(screen.getByRole("heading", { name: "Tuesday 1 December" })).toBeInTheDocument();
  expect(peekShellRequest()).toBeNull();
});

it("handles Today on arrival and returns to today without leaving Agenda", async () => {
  requestShell({ kind: "calendar-today" });
  await open(<CalendarPage />);
  expect(radio("Week")).toBeChecked();
  expect(peekShellRequest()).toBeNull();
  await userEvent.click(radio("Agenda"));
  await userEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByRole("button", { name: "Today" })).toBeInTheDocument();
  act(() => requestShell({ kind: "calendar-today" }));
  expect(radio("Agenda")).toBeChecked();
  expect(screen.getByText("Fri 6 – Thu 12 Nov")).toBeInTheDocument();
  expect(peekShellRequest()).toBeNull();
});

it("keeps a pending view through suspension and lets a later sidebar day win", async () => {
  const pending = new Promise<never>(() => {});
  function Pause(): never { throw pending; }
  const view = { kind: "calendar-view", view: "agenda" } as const;
  requestShell(view);
  const { rerender } = await open(<Suspense fallback="Waiting"><CalendarPage /><Pause /></Suspense>);
  expect(screen.getByText("Waiting")).toBeInTheDocument();
  expect(peekShellRequest()).toBe(view);
  requestCalendarDay("2026-12-29");
  rerender(<Suspense fallback="Waiting"><CalendarPage /></Suspense>);
  expect(radio("Day")).toBeChecked();
  expect(screen.getByRole("heading", { name: "Tuesday 29 December" })).toBeInTheDocument();
  expect(peekCalendarDay()).toBeNull();
  expect(peekShellRequest()).toBeNull();
});

it("leaves other pages' requests pending", async () => {
  const request = { kind: "new-list" } as const;
  requestShell(request);
  await open(<CalendarPage />);
  expect(peekShellRequest()).toBe(request);
});

it("leaves the phone calendar on its day strip", async () => {
  vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: media.includes("max-width"), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  requestShell({ kind: "calendar-view", view: "month" });
  await open(<CalendarPage />);
  expect(screen.getByText(/Week 45 · Today/)).toBeInTheDocument();
  expect(peekShellRequest()?.kind).toBe("calendar-view");
});
