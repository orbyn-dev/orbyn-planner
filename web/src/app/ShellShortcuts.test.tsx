import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMemoryKeyStore } from "../data/account/keyStore";
import { LocalStore } from "../data/local/LocalStore";
import { MemoryPersistence } from "../data/local/persistence";
import { createAuthServices, type AuthServices } from "../state/services/auth";
import * as requests from "../state/shellRequests";
import { resetShortcuts, setRecordingShortcut, setShortcut } from "../state/shortcuts";
import { App } from "./App";

beforeEach(() => {
  window.history.replaceState(null, "", "/today");
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: vi.fn().mockResolvedValue(false) });
});

afterEach(() => {
  setRecordingShortcut(false);
  act(resetShortcuts);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(auth?: AuthServices) {
  const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  await store.ready;
  render(<App store={store} auth={auth} />);
  return store;
}

const press = (key: string, modifiers: KeyboardEventInit = {}) =>
  fireEvent.keyDown(window, { key, metaKey: true, ...modifiers });

it("replaces old keys, toggles Search through its own lock and updates hints live", async () => {
  await open();
  const search = screen.getByRole("button", { name: "Search or add" });
  const task = screen.getByRole("button", { name: "New task" });
  act(() => {
    setShortcut("search", "shift+meta+f");
    setShortcut("new-task", "alt+meta+j");
    setShortcut("settings", null);
  });
  expect(search).toHaveAttribute("title", "Search or add (⇧⌘F)");
  expect(search).toHaveAttribute("aria-keyshortcuts", "Shift+Meta+F");
  expect(task).toHaveTextContent("⌥⌘J");
  expect(task).toHaveAttribute("aria-keyshortcuts", "Alt+Meta+J");
  for (const key of ["k", "n", ","]) expect(press(key)).toBe(true);
  expect(press("f", { shiftKey: true })).toBe(false);
  expect(screen.getByRole("dialog", { name: "Search or add" })).toBeInTheDocument();
  press("2");
  expect(location.pathname).toBe("/today");
  press("f", { shiftKey: true });
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => {
    setShortcut("search", null);
    setShortcut("new-task", null);
  });
  expect(search).toHaveAttribute("title", "Search or add");
  expect(search).not.toHaveAttribute("aria-keyshortcuts");
  expect(task).not.toHaveAttribute("aria-keyshortcuts");
  expect(task.querySelector("kbd")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Profile,/ }));
  expect(screen.getByRole("dialog", { name: "Profile" }).querySelector("kbd")).toBeNull();
});

it("leaves recording and selected actions alone and respects the new event dialog", async () => {
  await open();
  setRecordingShortcut(true);
  expect(press("3")).toBe(true);
  setRecordingShortcut(false);
  expect(press("n", { altKey: true })).toBe(true);
  press("e", { shiftKey: true });
  expect(screen.getByRole("dialog", { name: "New event" })).toBeInTheDocument();
  press("k");
  expect(screen.queryByRole("dialog", { name: "Search or add" })).toBeNull();
});

it("routes creation and view requests, including on the current page", async () => {
  await open();
  const request = vi.spyOn(requests, "requestShell").mockImplementation(() => {});
  press("p", { shiftKey: true });
  expect(location.pathname).toBe("/projects");
  expect(request).toHaveBeenLastCalledWith({ kind: "new-project" });
  press("8", { ctrlKey: true });
  expect(request).toHaveBeenLastCalledWith({ kind: "projects-show", show: "done" });
  press("2", { ctrlKey: true });
  expect(location.pathname).toBe("/tasks");
  expect(request).toHaveBeenLastCalledWith({ kind: "tasks-view", view: "board" });
  press("5", { ctrlKey: true });
  expect(location.pathname).toBe("/calendar");
  expect(request).toHaveBeenLastCalledWith({ kind: "calendar-view", view: "day" });
  press("t");
  expect(request).toHaveBeenLastCalledWith({ kind: "calendar-today" });
  press("l", { shiftKey: true });
  expect(location.pathname).toBe("/lists");
  expect(request).toHaveBeenLastCalledWith({ kind: "new-list" });
});

it("uses the mounted sidebar and owned history and updates tab and bell titles", async () => {
  await open();
  act(() => {
    setShortcut("tasks", "meta+j");
    setShortcut("notifications", null);
  });
  expect(screen.getByTitle("Tasks (⌘J)")).toHaveAttribute("href", "/tasks");
  expect(screen.getByTitle("Notifications")).toHaveAttribute("href", "/notifications");
  press("s", { ctrlKey: true });
  expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
  press("j");
  expect(location.pathname).toBe("/tasks");
  press("[");
  await waitFor(() => expect(location.pathname).toBe("/today"));
  press("]");
  await waitFor(() => expect(location.pathname).toBe("/tasks"));
});

it("does not run behind sign-in when the planner stays mounted", async () => {
  localStorage.setItem("orbyn-planner.local-only", "1");
  await open(createAuthServices({ keys: createMemoryKeyStore(), ensureCrypto: async () => {} }));
  fireEvent.click(await screen.findByRole("button", { name: /Profile,/ }));
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(screen.queryByRole("navigation", { name: "Primary" })).toBeNull();
  expect(press("2")).toBe(true);
  expect(location.pathname).toBe("/today");
});

it("selects Inbox even from another list and opens Calendars in Settings", async () => {
  const store = await open();
  act(() => { store.addList("Work", "c1"); });
  fireEvent.click(screen.getByRole("button", { name: "Work" }));
  await screen.findByRole("heading", { name: "Work", level: 1 });
  press("5");
  expect(screen.getByRole("heading", { name: "Inbox", level: 1 })).toBeInTheDocument();
  press("m", { shiftKey: true });
  expect(await screen.findByRole("heading", { name: "Calendars", level: 2 })).toBeInTheDocument();
});

it("marks unread reminders without leaving the current page", async () => {
  const store = await open();
  act(() => { store.addTask({ title: "Due", due: "2020-01-01", reminder: 0 }); });
  expect(screen.getByTitle("Notifications, 1 unread (⌘7)")).toBeInTheDocument();
  press("r", { shiftKey: true });
  expect(screen.getByTitle("Notifications (⌘7)")).toBeInTheDocument();
  expect(location.pathname).toBe("/today");
});

it("keeps shortcuts out of setup", async () => {
  localStorage.removeItem("orbyn-planner.first-run.local");
  await open();
  await screen.findByRole("region", { name: "Welcome to Orbyn Planner" });
  press("k");
  press("n");
  press("2");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(location.pathname).toBe("/today");
});

it.each(["Profile", "context menu"])("ignores navigation and Search while %s is open", async (menu) => {
  await open();
  const profile = screen.getByRole("button", { name: /Profile,/ });
  if (menu === "Profile") fireEvent.click(profile);
  else fireEvent.contextMenu(profile);
  press("2");
  expect(location.pathname).toBe("/today");
  press("k");
  expect(screen.queryByRole("dialog", { name: "Search or add" })).toBeNull();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  press("k");
  expect(screen.getByRole("dialog", { name: "Search or add" })).toBeInTheDocument();
});
