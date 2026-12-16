import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../app/App";
import { ClockProvider } from "../../state/clock";
import { LocalStore } from "../../data/local/LocalStore";
import { MemoryPersistence } from "../../data/local/persistence";

// Tasks with the task panel open (Planner Designs Pass 619: nf-task-panel, nf-task-panel-loading, nf-task-panel-error).
const NOW = new Date(2026, 10, 7, 10, 0);

async function openTasks(seed?: (s: LocalStore) => void, app?: { initialTaskId?: string }) {
  window.history.replaceState(null, "", "/tasks");
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
  const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => NOW });
  await store.ready;
  seed?.(store);
  render(<ClockProvider value={() => NOW}><App store={store} initialTaskId={app?.initialTaskId ?? null} /></ClockProvider>);
  await screen.findByRole("textbox", { name: "Add a task" });
  return store;
}

const seed = (s: LocalStore) => {
  const work = s.addList("Work", "c1");
  const errands = s.addList("Errands", "c2");
  s.addTask({ title: "Send the launch brief", due: "2026-11-07T12:00", listId: work.id, priority: "high" });
  s.addTask({ title: "Fix the sign-up email bug", due: "2026-11-07T17:00", listId: work.id, priority: "high" });
  s.addTask({ title: "Book the dentist", due: "2026-11-13", listId: errands.id, priority: "medium" });
};

afterEach(() => vi.unstubAllGlobals());

describe("Tasks with the native top-row action", () => {
  it("puts Add a task in the shell top row, once, and leaves the page head to View options", async () => {
    await openTasks(seed);
    const add = screen.getByRole("button", { name: "Add a task" });
    expect(add.closest(".topbar")).not.toBeNull();
    expect(screen.getAllByRole("button", { name: "Add a task" })).toHaveLength(1);
    expect(add).toBeEnabled();
    expect(screen.getByRole("button", { name: "View options" })).toBeInTheDocument();
  });
});

describe("Tasks beside an open task panel", () => {
  it("switches to the compact table, fills the chosen row and uses the Filters chip", async () => {
    await openTasks(seed);
    await userEvent.click(screen.getByRole("button", { name: "Fix the sign-up email bug" }));
    const panel = screen.getByRole("complementary", { name: "Task" });
    expect(within(panel).getByRole("textbox", { name: "Title" })).toHaveValue("Fix the sign-up email bug");
    expect(document.querySelector(".tasks-compact")).not.toBeNull();
    const row = screen.getByRole("button", { name: "Fix the sign-up email bug" }).closest("li")!;
    expect(row).toHaveClass("tr", "compact", "active");
    expect(row.querySelector(".listline")).toHaveTextContent("Work");
    expect(row.querySelector(".pri")).toBeNull(); // no Priority column in the compact table
    expect(screen.getByRole("button", { name: "Filters" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Due date:/ })).toBeNull();
    expect(document.querySelector(".tbl .tr.h.tasks")).toHaveClass("compact");
    // The top-row Add a task stays enabled while the panel is open.
    expect(screen.getByRole("button", { name: "Add a task" })).toBeEnabled();
    await userEvent.click(within(panel).getByRole("button", { name: "Close" }));
    expect(document.querySelector(".tasks-compact")).toBeNull();
    expect(document.querySelector(".tr.tasks.active")).toBeNull();
  });

  it("shows the compact page and the error notice when its task is not there, with Add a task still enabled", async () => {
    await openTasks(seed, { initialTaskId: "missing-task" });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveClass("error-card");
    expect(alert).toHaveTextContent("Couldn’t open this task");
    expect(document.querySelector(".tasks-compact")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Add a task" })).toBeEnabled();
    expect(document.querySelector(".tr.compact.active")).toBeNull();
  });

  it("holds the compact page and the loading panel while the planner is unread for 400 ms", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      window.history.replaceState(null, "", "/tasks");
      vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
      const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => NOW });
      await store.ready;
      seed(store);
      const notReady = { ...store.getState(), ready: false, tasks: [], events: [] };
      const loading = Object.assign(Object.create(store) as LocalStore, { getState: () => notReady });
      render(<ClockProvider value={() => NOW}><App store={loading} initialTaskId={store.getState().tasks[1]!.id} /></ClockProvider>);
      // The page itself arrives through the lazy route before its 400 ms slow state.
      expect(await screen.findByText("Loading tasks")).toBeInTheDocument();
      expect(document.querySelector(".tasks-compact")).not.toBeNull();
      expect(screen.queryByRole("complementary", { name: "Task" })).toBeNull();
      await act(async () => void (await vi.advanceTimersByTimeAsync(450)));
      const panel = screen.getByRole("complementary", { name: "Task" });
      expect(panel.querySelector(".tp-loading")).toHaveTextContent("Loading this task");
      expect(panel.querySelectorAll(".tp-props > .kv")).toHaveLength(5);
      expect(screen.getByRole("button", { name: "Add a task" })).toBeDisabled();
    } finally {
      vi.useRealTimers();
    }
  });
});
