import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalStore } from "../data/local/LocalStore";
import { MemoryPersistence } from "../data/local/persistence";
import { ClockProvider } from "../state/clock";
import { App } from "./App";

const NOW = new Date("2026-11-06T10:40:00");

async function open(path = "/today") {
  window.history.replaceState(null, "", path);
  const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => NOW });
  await store.ready;
  render(<ClockProvider value={() => NOW}><App store={store} /></ClockProvider>);
  return store;
}
const side = () => within(screen.getByRole("complementary", { name: "" }));

beforeEach(() => { vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline")))); });
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

describe("the sidebar's month", () => {
  it("marks every day an event touches and opens a day in Calendar, again when Calendar is already open", async () => {
    const store = await open();
    act(() => { store.addEvent({ title: "Trip", start: "2026-11-10", end: "2026-11-11", allDay: true }); });
    expect(side().getByRole("button", { name: "Tuesday 10 November, has events" })).toBeInTheDocument();
    expect(side().getByRole("button", { name: "Wednesday 11 November, has events" })).toBeInTheDocument();
    expect(side().getByRole("button", { name: "Thursday 12 November" })).toBeInTheDocument();
    await userEvent.click(side().getByRole("button", { name: /^Tuesday 10 November/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Tuesday 10 November" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/calendar");
    await userEvent.click(side().getByRole("button", { name: "Thursday 12 November" }));
    expect(screen.getByRole("heading", { level: 1, name: "Thursday 12 November" })).toBeInTheDocument();
  });

  it("leaves Calendar on the week when no day was asked for", async () => {
    await open("/calendar");
    expect(await screen.findByRole("radio", { name: "Week", checked: true })).toBeInTheDocument();
  });
});

describe("the sidebar's lists and calendars", () => {
  it("opens a list, shows its open count and marks it as the current page", async () => {
    const store = await open();
    act(() => {
      const work = store.addList("Work", "c1");
      store.addTask({ title: "One", listId: work.id });
    });
    const lists = within(side().getByRole("navigation", { name: "Lists" }));
    const work = lists.getByRole("button", { name: /Work/ });
    expect(within(work).getByLabelText("1 open")).toHaveTextContent("1");
    expect(work).not.toHaveAttribute("aria-current");
    await userEvent.click(work);
    expect(window.location.pathname).toBe("/lists");
    expect(await screen.findByRole("heading", { level: 1, name: "Work" })).toBeInTheDocument();
    expect(lists.getByRole("button", { name: /Work/ })).toHaveAttribute("aria-current", "page");
  });

  it("hides a calendar everywhere when it is unticked", async () => {
    const store = await open();
    act(() => { store.addEvent({ title: "Lunch", start: "2026-11-10T12:00", end: "2026-11-10T13:00" }); });
    const id = store.getState().events[0]!.calendarId;
    const calendar = store.getState().calendars.find((c) => c.id === id)!;
    await userEvent.click(side().getByRole("checkbox", { name: calendar.name }));
    expect(store.getState().calendars.find((c) => c.id === id)!.visible).toBe(false);
    expect(side().getByRole("button", { name: "Tuesday 10 November" })).toBeInTheDocument(); // no longer marked
  });
});

describe("desktop shortcuts", () => {
  const desktop = () => { (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke: vi.fn(() => Promise.resolve(false)) }; };

  for (const [platform, held, hint] of [["Win32", "Control", "Ctrl+N"], ["MacIntel", "Meta", "⌘N"]] as const) {
    it(`${hint} opens New task once and the comma opens Settings on ${platform}`, async () => {
      desktop();
      vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
      await open();
      expect(side().getByRole("button", { name: "New task" })).toHaveTextContent(hint);
      await userEvent.keyboard(`{${held}>}n{/${held}}`);
      expect(screen.getAllByRole("dialog", { name: "New task" })).toHaveLength(1);
      await userEvent.keyboard(`{${held}>},{/${held}}`); // a dialog holds the planner
      expect(window.location.pathname).toBe("/today");
      await userEvent.keyboard("{Escape}");
      await userEvent.keyboard(`{${held}>},{/${held}}`);
      expect(window.location.pathname).toBe("/settings");
    });
  }

  it("leaves Ctrl+N to the caret on a Mac, and to the browser on the web", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    await open();
    await userEvent.keyboard("{Control>}n{/Control}");
    expect(screen.queryByRole("dialog")).toBeNull();
    desktop();
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    await userEvent.keyboard("{Control>}n{/Control}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
