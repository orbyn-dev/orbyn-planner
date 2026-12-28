import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LocalStore } from "../data/local/LocalStore";
import { MemoryPersistence } from "../data/local/persistence";
import { ClockProvider } from "../state/clock";
import { consumeShellRequest, peekShellRequest, requestShell } from "../state/shellRequests";
import { resetShortcuts, setRecordingShortcut, setShortcut } from "../state/shortcuts";
import { App } from "./App";

const NOW = new Date("2026-11-06T10:40:00");
const side = () => within(screen.getByRole("complementary", { name: "" }));
const here = (key: string) => userEvent.keyboard(`{Alt>}{Meta>}${key}{/Meta}{/Alt}`);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
});
afterEach(() => {
  const request = peekShellRequest();
  if (request) consumeShellRequest(request);
  setRecordingShortcut(false);
  resetShortcuts();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(path = "/today", desktop = true) {
  if (desktop) vi.stubGlobal("__TAURI_INTERNALS__", { invoke: vi.fn(() => Promise.resolve(false)) });
  window.history.replaceState(null, "", path);
  const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => NOW });
  await store.ready;
  const work = store.addList("Work", "c1");
  store.addCalendar("Team", "c2");
  render(<ClockProvider value={() => NOW}><App store={store} /></ClockProvider>);
  return { store, work };
}

it("starts a task in the focused list only, and never renames Inbox", async () => {
  const { work } = await open();
  await here("n");
  expect(screen.queryByRole("dialog")).toBeNull();
  side().getByRole("button", { name: "Inbox" }).focus();
  await here("r");
  expect(peekShellRequest()).toBeNull();
  expect(location.pathname).toBe("/today");
  side().getByRole("button", { name: "Work" }).focus();
  setRecordingShortcut(true);
  await here("n");
  expect(screen.queryByRole("dialog")).toBeNull();
  setRecordingShortcut(false);
  await here("n");
  expect(screen.getByLabelText("List")).toHaveValue(work.id);
});

it("uses the focused day for both dialogs and a remapped Open", async () => {
  const { store } = await open();
  side().getByRole("button", { name: "Tuesday 10 November" }).focus();
  await here("e");
  expect(screen.getByLabelText("When")).toHaveValue("Tue 10 Nov, 11:00 – 12:00");
  await userEvent.keyboard("{Escape}");
  await here("n");
  expect(screen.getByLabelText("Due")).toHaveValue("Tue 10 Nov");
  await userEvent.type(screen.getByLabelText("Title"), "Post letter{Enter}");
  expect(store.getState().tasks[0]?.due).toBe("2026-11-10");
  setShortcut("selected-open", "alt+meta+k");
  await here("k");
  expect(screen.queryByRole("dialog", { name: "Search or add" })).toBeNull();
  expect(await screen.findByRole("heading", { name: "Tuesday 10 November" })).toBeInTheDocument();
});

it("keeps Return and Space alongside the changed calendar key and shows only a hidden calendar", async () => {
  await open();
  setShortcut("selected-toggle-calendar", "alt+meta+j");
  const team = side().getByRole("checkbox", { name: "Team" });
  team.focus();
  await here("j");
  expect(team).not.toBeChecked();
  await userEvent.keyboard("{Enter}");
  expect(team).toBeChecked();
  await userEvent.keyboard(" ");
  expect(team).not.toBeChecked();
  await here("o");
  expect(team).toBeChecked();
  expect(side().getByRole("checkbox", { name: "Personal" })).not.toBeChecked();
});

it.each([
  ["Work", "button", "List name", "/lists"],
  ["Team", "checkbox", "Calendar name", "/settings"],
])("renames %s once on arrival and again on the open page", async (name, role, label, path) => {
  const resize: ((width: number) => void)[] = [];
  if (path === "/settings") {
    vi.stubGlobal("ResizeObserver", class {
      constructor(private callback: (entries: { contentRect: { width: number } }[]) => void) {}
      observe(target: Element) {
        if (target.classList.contains("sheet-grid")) resize.push(width => this.callback([{ contentRect: { width } }]));
      }
      disconnect() {}
    });
  }
  await open();
  act(() => resize.forEach(change => change(900)));
  for (const current of [name, name + "2"]) {
    if (path === "/settings" && current !== name) {
      // Narrowing the sheet brings the calendar shortcuts back while Settings stays open.
      expect(side().getByRole("navigation", { name: "Settings" })).toBeInTheDocument();
      act(() => resize.forEach(change => change(540)));
      expect(screen.getByRole("button", { name: /Category.*Calendars/ })).toBeInTheDocument();
    }
    side().getByRole(role, { name: current }).focus();
    await here("r");
    const field = await screen.findByRole("textbox", { name: label });
    expect(location.pathname).toBe(path);
    expect(field).toHaveFocus();
    expect(field).toHaveValue(current);
    expect(peekShellRequest()).toBeNull();
    await userEvent.keyboard("2{Enter}");
    expect(screen.queryByLabelText(label)).toBeNull();
  }
});

it("creates a list from requests before and after Lists mounts", async () => {
  requestShell({ kind: "new-list" });
  await open("/lists");
  for (const name of ["Home", "Travel"]) {
    if (name === "Travel") act(() => requestShell({ kind: "new-list" }));
    expect(await screen.findByLabelText("New list name")).toHaveFocus();
    expect(peekShellRequest()).toBeNull();
    await userEvent.keyboard(name + "{Enter}");
    expect(screen.getByRole("heading", { name })).toBeInTheDocument();
  }
});

it("ignores selected shortcuts in a Mac browser and on Windows", async () => {
  await open("/today", false);
  const work = side().getByRole("button", { name: "Work" });
  work.focus();
  await here("n");
  expect(screen.queryByRole("dialog")).toBeNull();
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  expect(fireEvent.keyDown(work, { key: "n", altKey: true, metaKey: true })).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("keeps native list activation when Open is changed or removed", async () => {
  await open();
  setShortcut("selected-open", "alt+meta+j");
  side().getByRole("button", { name: "Work" }).focus();
  await userEvent.keyboard("{Enter}");
  expect(await screen.findByRole("heading", { name: "Work" })).toBeInTheDocument();
  side().getByRole("button", { name: "Inbox" }).focus();
  await here("j");
  expect(screen.getByRole("heading", { name: "Inbox" })).toBeInTheDocument();
  setShortcut("selected-open", null);
  side().getByRole("button", { name: "Work" }).focus();
  await userEvent.keyboard(" ");
  expect(screen.getByRole("heading", { name: "Work" })).toBeInTheDocument();
});
