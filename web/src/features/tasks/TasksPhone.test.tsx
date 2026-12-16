import { act, render, screen, waitFor, within } from "@testing-library/react";
import { firstRunDoneForTests } from "../../test-setup";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../app/App";
import { ClockProvider } from "../../state/clock";
import { LocalStore } from "../../data/local/LocalStore";
import { MemoryPersistence } from "../../data/local/persistence";

const NOW = new Date(2026, 10, 7, 9, 30);

/** A realistic matchMedia for a 390 px phone: (max-width: 767px) matches, (min-width: 768px) does not, like the browser. */
function matchMediaAt(width: number) {
  return (query: string) => {
    const min = /\(min-width:\s*(\d+)px\)/.exec(query);
    const max = /\(max-width:\s*(\d+)px\)/.exec(query);
    const matches = min ? width >= Number(min[1]) : max ? width <= Number(max[1]) : false;
    return { matches, media: query, addEventListener: () => undefined, removeEventListener: () => undefined };
  };
}

async function openPhone(seed: (s: LocalStore) => void) {
  window.history.replaceState(null, "", "/tasks");
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
  vi.stubGlobal("matchMedia", matchMediaAt(390));
  const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => NOW, broadcast: false });
  await store.ready;
  render(<ClockProvider value={() => NOW}><App store={store} /></ClockProvider>);
  await act(async () => seed(store));
  await screen.findByRole("heading", { level: 1, name: "Tasks" });
  return store;
}

function seed(s: LocalStore) {
  s.addTask({ title: "Review the Q2 budget", due: "2026-11-06" });
  s.addTask({ title: "Send the launch brief to Priya", due: "2026-11-07T12:00" });
  const blocked = s.addTask({ title: "Book a table for the book club", due: "2026-11-07" });
  s.updateTask(blocked.id, { status: "blocked" });
  const done = s.addTask({ title: "Reply to the school about the trip", due: "2026-11-07" });
  s.setDone(done.id, true);
  s.addTask({ title: "Choose kitchen tiles", due: "2026-11-09" });
}

beforeEach(() => {
  localStorage.clear();
  firstRunDoneForTests();
});
afterEach(() => vi.unstubAllGlobals());

describe("Tasks on a phone", () => {
  it("is the native grouped list with 44 px rows and the quick add at the foot, with no top row or header action", async () => {
    await openPhone(seed);
    expect(document.querySelector(".topbar")).toBeNull();
    expect(document.querySelector(".pn-ph")).toHaveTextContent("Tasks4 open");
    expect(document.querySelector(".pn-filters")).toBeInTheDocument();
    expect(screen.getByText("Overdue")).toBeInTheDocument();
    expect(screen.getByText("Today (planned or due)")).toBeInTheDocument();
    expect(screen.getByText("Next week")).toBeInTheDocument();
    const rows = Array.from(document.querySelectorAll(".pn-task"));
    expect(rows.map((r) => r.textContent)).toEqual([
      "Review the Q2 budgetOverdue 1d",
      "Send the launch brief to PriyaToday 12:00",
      "Book a table for the book club · BlockedToday",
      "Reply to the school about the tripToday",
      "Choose kitchen tilesMon 9",
    ]);
    expect(screen.queryByRole("button", { name: "Add a task" })).toBeNull(); // the quick add is the way in
    expect(screen.getByRole("textbox", { name: "Add a task" })).toHaveAttribute("placeholder", "Add a task: Call Sam tomorrow 3pm #work !high");
    expect(document.querySelector(".p-tabbar, .tabbar")).not.toBeNull();
  });

  it("searches tasks inline at 390 px: the Search tasks button opens the field and filters the grouped rows", async () => {
    await openPhone(seed);
    await userEvent.click(screen.getByRole("button", { name: "Search tasks" }));
    const input = await screen.findByRole("textbox", { name: "Search tasks" });
    expect(input).toHaveFocus();
    await userEvent.type(input, "launch");
    expect(await screen.findByText("Send the launch brief to Priya")).toBeInTheDocument();
    expect(screen.queryByText("Review the Q2 budget")).toBeNull();
    expect(screen.getByText("1 task matches “launch”")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("textbox", { name: "Search tasks" })).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Tasks" })).toBeInTheDocument();
    expect(screen.getByText("Review the Q2 budget")).toBeInTheDocument();
  });

  it("opens the task panel as a full-screen dialog, keeps its rows and closes back to the list", async () => {
    await openPhone(seed);
    await userEvent.click(screen.getByRole("button", { name: /Book a table for the book club/ }));
    const panel = await screen.findByRole("dialog", { name: "Task" });
    expect(panel).toHaveClass("task-panel", "pn-panel");
    expect(within(panel).getByRole("textbox", { name: "Title" })).toHaveValue("Book a table for the book club");
    expect(within(panel).getByText("Status")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Complete" })).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Task" })).not.toBeInTheDocument());
    expect(screen.getByRole("heading", { level: 1, name: "Tasks" })).toBeInTheDocument();
  });
});
