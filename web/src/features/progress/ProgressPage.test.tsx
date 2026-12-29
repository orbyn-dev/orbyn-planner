import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LocalStore } from "../../data/local/LocalStore";
import { dayPlanKey } from "../../state/dayPlan";
import { openToday, resizable } from "../../testing/openToday";

const now = new Date(2026, 11, 29, 16, 40);
const progress = () => screen.getByRole("link", { name: "Progress" });
const heading = () => screen.findByRole("heading", { name: "Progress" });

const day = "2026-12-29";

function sample(store: LocalStore) {
  const project = store.addProject({ name: "Orbyn Engineering", colour: "c1" });
  store.addProject({ name: "Unused", colour: "c2" });
  for (const [i, title] of ["Review crew dashboard", "Fix sync retry", "Clean up worktree report", "Trim settings copy",
    "Reminder snooze bug", "Update contract types", "Call the accountant", "Today project cards"].entries()) {
    const task = store.addTask({ title, due: day, projectId: i < 4 ? project.id : null });
    if (![0, 4, 5].includes(i)) store.setDone(task.id, true);
  }
  for (const title of ["Fix flaky pairing test", "Bump Tauri"]) store.setDone(store.addTask({ title }).id, true);
}

async function openProgress(seed?: (store: LocalStore) => void) {
  const store = await openToday(seed, now);
  await userEvent.click(progress());
  await heading();
  return store;
}

function counts(planned: number, done: number, left: number) {
  for (const name of [`${planned} Planned`, `${done} Done`, `${left} Left`]) {
    expect(screen.getByRole("heading", { name })).toBeVisible();
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Progress page", () => {
  it("opens from the title bar tab, the phone menu and its shortcut", async () => {
    const resize = resizable();
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke: vi.fn().mockResolvedValue(false) });
    await openToday(undefined, now);
    await userEvent.click(progress());
    expect(await heading()).toBeInTheDocument();
    const today = () => within(screen.getByRole("navigation", { name: "Primary" })).getByRole("link", { name: "Today" });
    await userEvent.click(today());
    fireEvent.keyDown(window, { key: "9", metaKey: true });
    expect(window.location.pathname).toBe("/progress");
    expect(await heading()).toBeInTheDocument();
    await userEvent.click(today());
    resize("phone");
    await userEvent.click(await screen.findByRole("button", { name: "Menu" }));
    const menu = within(screen.getByRole("dialog", { name: "Menu" }));
    await userEvent.click(menu.getByRole("link", { name: "Progress" }));
    expect(await heading()).toBeInTheDocument();
  });

  it("answers planned, done and left", async () => {
    await openProgress(sample);
    counts(8, 5, 3);
    expect(screen.getByText("Tuesday 29 December, updated 16:40")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Finished, not planned 2" })).toBeVisible();
    expect(screen.getByText("Bump Tauri")).toBeVisible();
  });

  it("ticking a task moves it to Done and updates the counts", async () => {
    await openProgress(sample);
    await userEvent.click(screen.getByRole("checkbox", { name: "Complete Review crew dashboard" }));
    counts(8, 6, 2);
    const done = screen.getByRole("list", { name: "Done" });
    expect(within(done).getByText("Review crew dashboard")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    counts(8, 5, 3);
    expect(within(done).queryByText("Review crew dashboard")).toBeNull();
  });

  it("filters the lists and the counts by project", async () => {
    await openProgress(sample);
    expect(screen.queryByRole("button", { name: "Unused" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Orbyn Engineering" }));
    counts(4, 3, 1);
    expect(screen.getByText("Review crew dashboard")).toBeVisible();
    for (const title of ["Reminder snooze bug", "Call the accountant", "Bump Tauri"]) expect(screen.queryByText(title)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "No project" }));
    counts(4, 2, 2);
    expect(screen.getByText("Bump Tauri")).toBeVisible();
  });

  it("shows the week as numbers", async () => {
    const history = [[28, 8, 5], [27, 1, 1], [25, 0, 0], [24, 4, 4], [23, 7, 6]].map(([date, planned, done]) =>
      ({ day: `2026-12-${date}`, items: [], closed: { planned, done } }));
    localStorage.setItem(dayPlanKey(null), JSON.stringify(history));
    await openProgress(sample);
    await userEvent.click(screen.getByRole("button", { name: "Week" }));
    counts(28, 21, 7);
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows.map((row) => Array.from(row.children, (cell) => cell.textContent).join(" "))).toEqual([
      "Day Planned Done Left", "Today so far 8 5 3", "Mon 28 8 5 3", "Sun 27 1 1 0", "Sat 26 No record",
      "Fri 25 Nothing planned", "Thu 24 4 4 0", "Wed 23 7 6 1",
    ]);
  });

  it("says when nothing is planned", async () => {
    await openProgress();
    expect(screen.getByRole("heading", { name: "Nothing planned today" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Add a task" }));
    expect(screen.getByRole("dialog", { name: "New task" })).toBeVisible();
  });

  it("shows a finished repeating task as ticked", async () => {
    await openProgress((store) => store.addTask({ title: "Water plants", due: day,
      repeat: { frequency: "daily", interval: 1, weekdays: [], end: { type: "never" } } }));
    const check = () => screen.getByRole("checkbox", { name: "Complete Water plants" });
    await userEvent.click(check());
    expect(check()).toBeChecked();
    expect(check()).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(check()).not.toBeChecked();
    expect(check()).toBeEnabled();
  });

  it("keeps moved tasks in Left and opens their live task", async () => {
    const store = await openProgress((s) => s.addTask({ title: "Update contract types", due: day }));
    act(() => store.updateTask(store.getState().tasks[0]!.id, { due: "2026-12-30" }));
    counts(1, 0, 1);
    expect(screen.getByText("Moved to Wed 30")).toBeVisible();
    await userEvent.click(screen.getByText("Update contract types"));
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Update contract types");
  });

  it("shows a dropped task without a checkbox", async () => {
    const items = [{ taskId: "gone", title: "Saved title", addedAt: now.toISOString(), projectId: null }];
    localStorage.setItem(dayPlanKey(null), JSON.stringify([{ day, items, closed: null }]));
    await openProgress();
    const left = within(screen.getByRole("list", { name: "Left" }));
    expect(left.getByText("Saved title")).toBeVisible();
    expect(left.getByText("Dropped")).toBeVisible();
    expect(left.queryByRole("checkbox")).toBeNull();
    counts(1, 0, 1);
  });
});
