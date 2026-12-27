import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "../../core/planner/types";
import type { LocalStore } from "../../data/local/LocalStore";
import { followedKey, writeFollowed } from "../../state/followedChoice";
import { openLoading, openToday, resizable } from "../../testing/openToday";

beforeEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem(followedKey(null));
});
afterEach(() => vi.useRealTimers());

const section = () => within(screen.getByRole("region", { name: "Focus now" }));
/** Each row as [title, reason, the text on the right]. */
const rows = () => section().queryAllByRole("listitem").map((li) => [...li.querySelectorAll("button > *, .meta")].map((el) => el.textContent));
const titles = () => rows().map(([title]) => title);
const row = (title: string) => section().getByRole("button", { name: new RegExp(`^${title}`) });
const box = (title: string) => section().getByRole("checkbox", { name: `Complete ${title}` });
const card = () => within(screen.getByTestId("today-current-task"));
const shown = () => card().getByRole("heading").textContent;
const dayRow = (title: string) => within(document.querySelector<HTMLElement>(".today-plan")!).getByRole("button", { name: title });
const byTitle = (s: LocalStore, title: string) => s.getState().tasks.find((t) => t.title === title)!.id;
const use = (el: HTMLElement) => act(() => { el.focus(); el.click(); });
const day = () => [...document.querySelectorAll(".today-plan [data-row-id] .what")].map((el) => el.textContent);
const head = (name: string) => within(document.querySelector<HTMLElement>(".today-plan")!).getByText(name, { selector: "b" }).parentElement!.textContent;
const click = (el: HTMLElement) => act(() => el.click());
const add = (s: LocalStore, title: string, more: Partial<Task> = {}) => {
  const task = s.addTask({ title, due: more.due ?? null, projectId: more.projectId ?? null });
  s.updateTask(task.id, { status: "todo", ...more });
  return task;
};
const active = (s: LocalStore, title: string, more: Partial<Task> = {}) => add(s, title, { status: "in_progress", ...more });
/** Four tasks due today, in this order; the fourth is left out of Focus now. */
const four = (s: LocalStore) => ["A", "B", "C", "D"].map((title, i) => add(s, title, { due: `2026-11-07T1${i + 1}:00` }));

describe("Focus now", () => {
  it("lists three tasks with why and when, and the current task is the first", async () => {
    await openToday((s) => {
      const p = s.addProject({ name: "Garden", colour: "c1", goal: "2026-11-13" });
      add(s, "Plant", { due: "2026-11-06", projectId: p.id });
      active(s, "Email", { due: "2026-11-07T17:00" });
      active(s, "Receipts");
      add(s, "Call", { due: "2026-11-07" });
    });
    expect(rows()).toEqual([["Plant", "Late in Garden", "1 day late"], ["Email", "In progress", "17:00"], ["Receipts", "In progress", ""]]);
    expect(within(screen.getByRole("list", { name: "Focus now" })).getAllByRole("listitem")).toHaveLength(3);
    expect(shown()).toBe("Plant");
    expect(row("Plant")).toHaveAttribute("aria-current", "true");
    expect(section().getAllByText("In progress")[0]).not.toHaveClass("amber");
    expect(card().getByRole("button", { name: /Garden/ })).toHaveTextContent("Garden · 0%goal Friday");
  });

  it("shows the chosen task as the current one, also when it is not in progress", async () => {
    await openToday(four);
    click(row("B"));
    expect(shown()).toBe("B");
    expect(row("B")).toHaveAttribute("aria-current", "true");
    expect(row("A")).not.toHaveAttribute("aria-current");
  });

  it("moves its tasks out of the day and Overdue, whose headings still count them", async () => {
    await openToday((s) => {
      const p = s.addProject({ name: "Garden", colour: "c1", goal: "2026-11-13" });
      add(s, "Plant", { due: "2026-11-06", projectId: p.id });
      active(s, "Email", { due: "2026-11-07T17:00" });
      active(s, "Report", { due: "2026-11-04" });
      active(s, "Fourth", { due: "2026-11-08" });
      active(s, "Old", { due: "2026-11-05", projectId: p.id });
      add(s, "Call", { due: "2026-11-07" });
    });
    expect(titles()).toEqual(["Old", "Plant", "Report"]);
    expect(day()).toEqual(["Email", "Call"]);
    expect(head("Today")).toBe("Today2 left");
    expect(head("Overdue")).toBe("Overdue3 · 3 in Focus now");
    expect([...document.querySelectorAll(".stat")].map((el) => el.textContent).slice(0, 2)).toEqual(["Today2", "Overdue3"]);
  });

  it("leaves a fourth in progress task in Overdue", async () => {
    await openToday((s) => {
      for (const n of [1, 2, 3, 4]) active(s, `T${n}`, { due: `2026-11-0${n}` });
    });
    expect(titles()).toEqual(["T1", "T2", "T3"]);
    expect(day()).toEqual(["T4"]);
    expect(head("Overdue")).toBe("Overdue4 · 3 in Focus now");
  });

  it("counts as left neither what is done nor events that have ended", async () => {
    await openToday((s) => {
      s.setDone(add(s, "Dishes", { due: "2026-11-07" }).id, true);
      s.addEvent({ title: "Breakfast", start: "2026-11-07T08:00", end: "2026-11-07T09:00" });
    });
    expect(day()).toEqual(["Breakfast", "Dishes"]);
    expect(head("Today")).toBe("Today0 left");
  });

  it("draws no empty list under Overdue when all of it is in Focus now", async () => {
    await openToday((s) => add(s, "Call", { due: "2026-11-05" }));
    expect(head("Overdue")).toBe("Overdue1 · 1 in Focus now");
    expect(document.querySelectorAll(".today-plan ul")).toHaveLength(0);
  });

  it("says offline which change has not left the device", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await openToday((s) => { add(s, "Call", { due: "2026-11-05" }); active(s, "Sort"); });
    expect(rows().map((r) => r[2])).toEqual(["not synced yet", "2 days late · not synced yet"]);
    online.mockRestore();
  });

  it("does not call the day empty when all of it is in Focus now", async () => {
    await openToday((s) => add(s, "Call", { due: "2026-11-07" }));
    expect(titles()).toEqual(["Call"]);
    expect(head("Today")).toBe("Today1 left · 1 in Focus now");
    expect(screen.queryByText("Nothing planned today")).toBeNull();
  });

  it.each(["Focus now", "the day"])("offers to add a task when there is nothing to suggest, and keeps focus near the new one: %s", async (place) => {
    const store = await openToday((s) => add(s, "Someday"));
    expect(section().getByText("Nothing to focus on")).toBeVisible();
    expect(screen.queryByTestId("today-current-task")).toBeNull();
    const button = place === "the day" ? dayRow("Add a task") : section().getByRole("button", { name: "Add a task" });
    button.focus();
    click(button);
    const dialog = within(await screen.findByRole("dialog", { name: "New task" }));
    // The task arrives while the dialog is open, which takes the button away.
    act(() => void add(store, "Call", { due: "2026-11-07" }));
    click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(row("Call")).toHaveFocus());
  });
});

describe("completing from Focus now", () => {
  it("goes to the next task with focus, and Undo puts the task back", async () => {
    const store = await openToday(four);
    click(row("B"));
    const complete = card().getByRole("button", { name: "Complete" });
    complete.focus();
    click(complete);
    expect(titles()).toEqual(["A", "C", "D"]);
    expect(shown()).toBe("C");
    expect(row("C")).toHaveFocus();
    expect(day()).toEqual(["B"]); // done, so it is listed with the day
    click(screen.getByRole("button", { name: "Undo" }));
    expect(titles()).toEqual(["A", "B", "C"]);
    expect(day()).toEqual(["D"]);
    expect(store.getState().tasks.find((t) => t.title === "B")!.done).toBe(false);
    await waitFor(() => expect(row("B")).toHaveFocus());
  });

  it("from a row that is not the current one keeps the current task and gives it focus", async () => {
    await openToday(four);
    click(row("B"));
    box("A").focus();
    click(box("A"));
    expect(titles()).toEqual(["B", "C", "D"]);
    expect(shown()).toBe("B");
    expect(row("B")).toHaveFocus();
  });

  it("the last one leaves focus on the section", async () => {
    await openToday((s) => active(s, "Only"));
    click(box("Only"));
    expect(section().getByText("Nothing to focus on")).toBeVisible();
    expect(section().getByRole("heading", { name: "Focus now" })).toHaveFocus();
  });
});

describe("when the suggestions change by themselves", () => {
  it("goes back to the first task when the chosen one leaves, without taking focus from elsewhere", async () => {
    const store = await openToday((s) => { four(s); s.addProject({ name: "Garden", colour: "c1", goal: "2026-11-13" }); });
    const choose = screen.getByRole("button", { name: "Choose" });
    click(row("B"));
    choose.focus();
    act(() => store.updateTask(store.getState().tasks.find((t) => t.title === "B")!.id, { status: "blocked" }));
    expect(shown()).toBe("A");
    expect(choose).toHaveFocus();
  });

  it("does not leave the keyboard nowhere, or on another task's Complete, when the task being used leaves", async () => {
    const store = await openToday(four);
    card().getByRole("button", { name: "Complete" }).focus();
    act(() => store.setDone(store.getState().tasks.find((t) => t.title === "A")!.id, true));
    expect(shown()).toBe("B");
    expect(dayRow("A")).toHaveFocus(); // done, so it is with the day now
  });

  it("does not choose a task again when it comes back", async () => {
    const store = await openToday(four);
    click(row("B"));
    act(() => store.updateTask(byTitle(store, "B"), { status: "blocked" }));
    act(() => store.updateTask(byTitle(store, "B"), { status: "todo" }));
    expect(titles()).toEqual(["A", "B", "C"]);
    expect(shown()).toBe("A");
  });

  it("turns Due today into Late past midnight", async () => {
    vi.useFakeTimers({ now: new Date(2026, 10, 7, 23, 59, 30), shouldAdvanceTime: true });
    await openToday((s) => add(s, "Call", { due: "2026-11-07" }), () => new Date());
    expect(rows()).toEqual([["Call", "Due today", ""]]);
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(rows()).toEqual([["Call", "Late", "1 day late"]]);
    expect(section().getByText("Late")).toHaveClass("amber");
  });

  it("follows a new choice of projects at once", async () => {
    await openToday((s) => {
      const garden = s.addProject({ name: "Garden", colour: "c1", goal: null });
      const taxes = s.addProject({ name: "Taxes", colour: "c2", goal: null });
      add(s, "Plant", { projectId: garden.id });
      add(s, "File", { projectId: taxes.id });
      writeFollowed(null, [garden.id]);
    });
    expect(rows()).toEqual([["Plant", "Next in Garden", ""]]);
    click(screen.getByRole("button", { name: "Choose" }));
    const dialog = within(screen.getByRole("dialog", { name: "Projects in focus" }));
    fireEvent.click(dialog.getByRole("checkbox", { name: "Garden" }));
    fireEvent.click(dialog.getByRole("checkbox", { name: "Taxes" }));
    click(dialog.getByRole("button", { name: "Save" }));
    expect(rows()).toEqual([["File", "Next in Taxes", ""]]);
    expect(shown()).toBe("File");
  });
});

describe("when a task moves while the keyboard is on it", () => {
  const panel = () => within(screen.getByRole("complementary", { name: "Task" }));
  const closePanel = () => fireEvent.keyDown(panel().getByRole("button", { name: /^(Complete|Mark not done)$/ }), { key: "Escape" });

  it("follows a day row up into Focus now when loading ends, without scrolling", async () => {
    const load = await openLoading((s) => void four(s));
    load("day");
    act(() => dayRow("B").focus());
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    load("all");
    expect(row("B")).toHaveFocus();
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
    focus.mockRestore();
  });

  it("follows a task that was started in the task panel once the panel closes", async () => {
    const store = await openToday(four);
    use(dayRow("D"));
    act(() => store.updateTask(byTitle(store, "D"), { status: "in_progress" }));
    expect(titles()).toEqual(["D", "A", "B"]);
    expect(row("D")).not.toHaveFocus(); // the panel is still in use
    closePanel();
    expect(row("D")).toHaveFocus();
  });

  it("follows the current task to the day when it was completed in the task panel", async () => {
    await openToday(four);
    use(card().getByRole("button", { name: "Open task" }));
    use(panel().getByRole("button", { name: "Complete" }));
    closePanel();
    expect(shown()).toBe("B");
    expect(dayRow("A")).toHaveFocus();
  });

  it("goes to the current task when the task is on no list any more", async () => {
    const store = await openToday(four);
    act(() => row("B").focus());
    act(() => store.deleteTask(byTitle(store, "B")));
    expect(row("A")).toHaveFocus();
  });

  it("also when the window was in the background", async () => {
    const store = await openToday(four);
    act(() => row("B").focus());
    fireEvent.blur(row("B")); // the window loses focus; the row is still the page's active element
    expect(row("B")).toHaveFocus();
    act(() => store.deleteTask(byTitle(store, "B")));
    expect(row("A")).toHaveFocus();
  });

  it("leaves the keyboard alone once the person has moved on", async () => {
    const store = await openToday(four);
    const outside = screen.getByRole("button", { name: "New task" });
    act(() => row("B").focus());
    act(() => outside.focus());
    act(() => store.deleteTask(byTitle(store, "B")));
    expect(outside).toHaveFocus();
    act(() => row("C").focus());
    act(() => row("C").blur()); // a click on nothing
    act(() => store.deleteTask(byTitle(store, "C")));
    expect(document.body).toHaveFocus();
  });

  it("does not take focus from something that took it while the row went", async () => {
    const store = await openToday(four);
    const outside = screen.getByRole("button", { name: "New task" });
    act(() => row("B").focus());
    // Focus moves without the page hearing of it, as when another part takes it in the same update.
    const stop = (e: Event) => e.stopImmediatePropagation();
    window.addEventListener("focusout", stop, true);
    act(() => outside.focus());
    window.removeEventListener("focusout", stop, true);
    act(() => store.deleteTask(byTitle(store, "B")));
    expect(outside).toHaveFocus();
  });
});

describe("while loading", () => {
  it("waits for every task with a placeholder, and the day lists all of them until then", async () => {
    const load = await openLoading((s) => { four(s); active(s, "Late one", { due: "2026-11-05" }); });
    load("day");
    expect(section().queryAllByRole("button")).toEqual([]);
    expect(screen.getByRole("region", { name: "Focus now" })).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByTestId("today-current-task")).toBeNull();
    expect(day()).toEqual(["A", "B", "C", "D", "Late one"]);
    expect(head("Today")).toBe("Today4 left");
    load("all");
    expect(titles()).toEqual(["Late one", "A", "B"]);
    expect(day()).toEqual(["C", "D"]);
    expect(head("Today")).toBe("Today4 left · 2 in Focus now");
    cleanup();
  });
});

describe("at another width", () => {
  const order = () => [...document.querySelector(".today-cols")!.children].map((el) =>
    ["focus-now", "today-card", "pf", "today-plan", "aside", "week-fold"].find((name) => el.classList.contains(name)));

  it("draws the sections in the order they are seen", async () => {
    const resize = resizable();
    await openToday(four);
    expect(order()).toEqual(["focus-now", "today-card", "pf", "today-plan", "aside"]);
    resize("phone");
    expect(order()).toEqual(["focus-now", "today-card", "today-plan", "pf", "week-fold"]);
  });

  it("keeps focus, the choice and the opened card", async () => {
    const resize = resizable();
    await openToday((s) => {
      const [a] = four(s);
      s.updateTask(a!.id, { checklist: ["One", "Two"].map((title) => ({ id: title, order: title, title, done: false })) });
    });
    resize("phone");
    expect(card().queryByRole("checkbox", { name: "Two" })).toBeNull();
    click(card().getByRole("button", { name: "Expand" }));
    const complete = card().getByRole("button", { name: "Complete" });
    complete.focus();
    resize("wide");
    expect(complete).toHaveFocus();
    resize("phone");
    expect(complete).toHaveFocus();
    expect(card().getByRole("checkbox", { name: "Two" })).toBeVisible();
    click(row("C"));
    row("C").focus();
    resize("wide");
    expect(row("C")).toHaveFocus();
    expect(shown()).toBe("C");
    // A control that is not drawn at the new width hands focus to its task's row.
    card().getByRole("button", { name: "Open task" }).focus();
    resize("phone");
    expect(row("C")).toHaveFocus();
  });

  it("a phone's card starts closed, with its next step ready to check off", async () => {
    resizable()("phone");
    await openToday((s) => void active(s, "Pack", { due: "2026-11-06", checklist: ["One", "Two"].map((title) => ({ id: title, order: title, title, done: false })) }));
    expect(card().getByText("1 day late")).toBeVisible();
    const one = card().getByRole("checkbox", { name: "One" });
    one.focus();
    click(one);
    expect(card().getByRole("checkbox", { name: "Two" })).toHaveFocus();
    expect(card().getByRole("button", { name: "Complete" })).toBeVisible();
    click(card().getByRole("checkbox", { name: "Two" }));
    expect(card().queryByRole("checkbox")).toBeNull();
    expect(row("Pack")).toHaveFocus();
  });
});
