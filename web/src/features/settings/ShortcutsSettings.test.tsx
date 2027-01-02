import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../../app/App";
import { LocalStore } from "../../data/local/LocalStore";
import { MemoryPersistence } from "../../data/local/persistence";
import { getShortcuts, isRecordingShortcut, resetShortcuts } from "../../state/shortcuts";
import { ShortcutsSettings } from "./ShortcutsSettings";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetShortcuts();
});

const button = (name: string) => screen.getByRole("button", { name });

async function settings(platform: string, desktop: boolean) {
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  if (desktop) vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
  window.history.replaceState(null, "", "/settings");
  const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  await store.ready;
  render(<App store={store} />);
  await screen.findByRole("heading", { name: "Planning", level: 2 });
}

it.each([["MacIntel", false], ["Win32", true], ["Linux", true]] as const)(
  "keeps the category hidden on %s (desktop %s)", async (platform, desktop) => {
    await settings(platform, desktop);
    expect(screen.queryByRole("button", { name: "Shortcuts" })).toBeNull();
  },
);

it("opens Shortcuts after Assistant on Mac and stops recording on category change", async () => {
  await settings("MacIntel", true);
  expect(button("Planning").nextElementSibling).toBe(button("Assistant"));
  expect(button("Assistant").nextElementSibling).toBe(button("Shortcuts"));
  expect(button("Shortcuts").querySelector("svg")).not.toBeNull();
  await userEvent.click(button("Shortcuts"));
  expect(screen.getByRole("heading", { name: "Shortcuts" })).toBeInTheDocument();
  await userEvent.click(button("New task, ⌘N"));
  expect(isRecordingShortcut()).toBe(true);
  await userEvent.click(button("Planning"));
  expect(isRecordingShortcut()).toBe(false);
});

it("captures keys before page handlers and releases on Escape, blur and unmount", async () => {
  const { unmount } = render(<ShortcutsSettings />);
  const task = button("New task, ⌘N");
  const event = button("New event, ⇧⌘E");
  const handler = vi.fn();
  document.addEventListener("keydown", handler, true);
  try {
    await userEvent.click(task);
    expect(fireEvent.keyDown(task, { key: "Meta", metaKey: true })).toBe(false);
    expect(task).toHaveTextContent("Press keys…");
    expect(fireEvent.keyDown(task, { key: "Escape" })).toBe(false);
    expect(handler).not.toHaveBeenCalled();
    expect(task).toHaveFocus();
    expect(isRecordingShortcut()).toBe(false);
  } finally {
    document.removeEventListener("keydown", handler, true);
  }
  await userEvent.click(task);
  await userEvent.click(event);
  expect(task).toHaveTextContent("⌘N");
  expect(event).toHaveTextContent("Press keys…");
  fireEvent.blur(window);
  expect(isRecordingShortcut()).toBe(false);
  await userEvent.click(task);
  fireEvent.blur(task);
  expect(isRecordingShortcut()).toBe(false);
  await userEvent.click(event);
  unmount();
  expect(isRecordingShortcut()).toBe(false);
});

it("announces rejected keys without changing the saved shortcut", async () => {
  render(<ShortcutsSettings />);
  const search = button("Search, ⌘K");
  for (const [key, message] of [["q", "macOS uses ⌘Q to quit. Choose another shortcut."], ["b", "Include ⌘ in the shortcut."]] as const) {
    await userEvent.click(search);
    fireEvent.keyDown(search, { key, metaKey: key === "q" });
    expect(screen.getByText(message)).toHaveAttribute("role", "status");
    expect(search).toHaveTextContent(key === "q" ? "⌘Q" : "B");
    expect(search).toHaveAccessibleName(`Search, ${search.textContent}`);
    expect(isRecordingShortcut()).toBe(false);
    expect(getShortcuts().search).toBe("meta+k");
    await userEvent.click(button("OK"));
    expect(search).toHaveFocus();
  }
});

it("asks before moving a binding, including on reset, and restores all defaults", async () => {
  render(<ShortcutsSettings />);
  const project = button("New project, ⇧⌘P");
  const calendar = button("Calendar, ⌘3");
  expect(button("Reset all")).toBeDisabled();
  await userEvent.click(project);
  fireEvent.keyDown(project, { key: "3", metaKey: true });
  expect(screen.getByText("Calendar already uses ⌘3.")).toBeInTheDocument();
  expect(project).toHaveTextContent("⌘3");
  expect(project).toHaveAccessibleName("New project, ⌘3");
  expect(isRecordingShortcut()).toBe(false);
  expect(getShortcuts().calendar).toBe("meta+3");
  await userEvent.click(button("Use here instead"));
  expect(project).toHaveFocus();
  expect(calendar).toHaveTextContent("Add");
  const row = within(calendar.closest<HTMLElement>(".shortcut-row")!);
  await userEvent.click(row.getByRole("button", { name: "Reset" }));
  expect(screen.getByText("New project already uses ⌘3.")).toBeInTheDocument();
  await userEvent.click(button("Cancel"));
  expect(calendar).toHaveFocus();
  expect(getShortcuts().calendar).toBeNull();
  await userEvent.click(row.getByRole("button", { name: "Reset" }));
  await userEvent.click(button("Use here instead"));
  expect(project).toHaveTextContent("Add");
  await userEvent.click(button("Reset all"));
  expect(project).toHaveTextContent("⇧⌘P");
  expect(button("Reset all")).toBeDisabled();
});

it("removes, adds, cancels and resets a shortcut in place", async () => {
  render(<ShortcutsSettings />);
  const task = button("New task, ⌘N");
  await userEvent.click(task);
  await userEvent.click(button("Cancel"));
  expect(isRecordingShortcut()).toBe(false);
  await userEvent.click(task);
  await userEvent.click(button("Remove"));
  expect(isRecordingShortcut()).toBe(false);
  expect(button("New task, Add")).toHaveFocus();
  await userEvent.click(task);
  fireEvent.keyDown(task, { key: "j", metaKey: true });
  expect(isRecordingShortcut()).toBe(false);
  expect(button("New task, ⌘J")).toHaveFocus();
  await userEvent.click(button("Reset"));
  expect(button("New task, ⌘N")).toHaveFocus();
});
