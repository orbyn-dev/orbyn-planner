import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Status } from "../../core/planner/taskStatus";
import { LocalStore } from "../../data/local/LocalStore";
import { MemoryPersistence } from "../../data/local/persistence";
import { followedKey, readFollowed, writeFollowed } from "../../state/followedChoice";
import { NOW, openToday, showToday } from "../../testing/openToday";
import { projectProgress } from "../projects";
import { goalDetail } from "./followed";

vi.mock("../projects", async (load) => {
  const real = await load<typeof import("../projects")>();
  return { ...real, projectProgress: vi.fn(real.projectProgress) };
});
const account = vi.hoisted(() => ({ id: null as string | null }));
vi.mock("../../state/account", async (load) => ({ ...(await load<typeof import("../../state/account")>()), usePlannerAccountId: () => account.id }));

beforeEach(() => {
  vi.unstubAllGlobals();
  account.id = null;
  for (const id of [null, "acc"]) localStorage.removeItem(followedKey(id));
});
afterEach(() => vi.useRealTimers());

const section = () => screen.getByRole("region", { name: "Projects in focus" });
const cards = () => within(section()).queryAllByRole("article").map((el) => el.getAttribute("aria-label"));
const card = (name: string) => within(within(section()).getByRole("article", { name }));
const rows = (name: string) => [...card(name).getByText("Now").parentElement!.children].map((el) => el.textContent);
const click = (el: HTMLElement) => act(() => el.click());
const button = (name: string) => within(section()).getByRole("button", { name });
const dialog = () => within(screen.getByRole("dialog", { name: "Projects in focus" }));
const tick = (name: string) => fireEvent.click(dialog().getByRole("checkbox", { name }));
const project = (s: LocalStore, name: string, goal: string | null = "2026-11-13") => s.addProject({ name, colour: "c1", goal });
function task(s: LocalStore, projectId: string, title: string, due: string | null = null, status: Status = "todo") {
  const added = s.addTask({ title, projectId, due });
  s.updateTask(added.id, { status });
  return added;
}

/** A window that can be made phone-sized and wide again. */
function resizable() {
  let phone = false;
  const listeners = new Set<(e: { matches: boolean }) => void>();
  vi.stubGlobal("matchMedia", (media: string) => ({
    get matches() { return phone; },
    media,
    addEventListener: (_: string, f: () => void) => listeners.add(f),
    removeEventListener: (_: string, f: () => void) => listeners.delete(f),
  }));
  return (to: "phone" | "wide") => act(() => {
    phone = to === "phone";
    listeners.forEach((f) => f({ matches: phone }));
  });
}

/** Today over a planner that is still loading: `load` moves it on. */
async function openLoading(seed: (s: LocalStore) => void) {
  const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => NOW, broadcast: false });
  await store.ready;
  seed(store);
  const full = store.getState();
  const steps = {
    nothing: { ...full, ready: false, projects: [], tasks: [], coverage: { ...full.coverage!, phase: "loading" as const, metadata: false, openTasks: false } },
    day: { ...full, ready: false, coverage: { ...full.coverage!, phase: "partial" as const, metadata: true, today: { start: "2026-11-07", end: "2026-11-13" } } },
    all: full,
  };
  let state: typeof full = steps.nothing;
  const listeners = new Set<() => void>();
  showToday(Object.assign(Object.create(store) as LocalStore, {
    getState: () => state,
    subscribe: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); },
  }));
  return (step: keyof typeof steps) => act(() => {
    state = steps[step];
    listeners.forEach((f) => f());
  });
}

describe("a project card", () => {
  it("shows the name, status, tasks done, goal and chart, and opens the project", async () => {
    await openToday((s) => {
      const p = project(s, "Garden");
      s.setDone(task(s, p.id, "Dig").id, true);
      task(s, p.id, "Plant");
      task(s, p.id, "Water");
    });
    const garden = card("Garden");
    expect(garden.getByText("On track")).toBeVisible();
    expect(garden.getByText("33%")).toBeVisible();
    expect(garden.getByText("1 of 3 tasks · goal Friday")).toBeVisible();
    expect(garden.getByRole("slider", { name: "Garden progress by day" })).toBeVisible();
    expect(screen.queryByText("Progress")).toBeNull(); // the old list in the week column
    click(garden.getByRole("button", { name: "Garden" }));
    expect(window.location.pathname).toMatch(/^\/projects\/.+/);
  });

  it("says what is in progress, next and blocked, earliest due first", async () => {
    let tax = "";
    await openToday((s) => {
      const p = project(s, "Garden");
      task(s, p.id, "Blocked first", "2026-11-05", "blocked");
      task(s, p.id, "Later", "2026-11-09", "in_progress");
      task(s, p.id, "Sooner", "2026-11-08", "in_progress");
      task(s, p.id, "Undated");
      const q = project(s, "Taxes", "2026-11-14");
      tax = q.id;
      task(s, q.id, "One", null, "blocked");
      task(s, q.id, "Two", null, "blocked");
      task(s, q.id, "B", "2026-11-10");
      task(s, q.id, "A", "2026-11-10");
    });
    expect(rows("Garden")).toEqual(["Now", "Sooner", "Next", "Later", "Blocked", "Blocked first"]);
    expect(rows("Taxes")).toEqual(["Now", "Nothing in progress", "Next", "A", "Blocked", "2 tasks"]);
    click(card("Garden").getByRole("button", { name: "Sooner" }));
    expect(screen.getByLabelText("Task")).toBeInTheDocument();
    click(card("Taxes").getByRole("button", { name: "2 tasks" }));
    expect(window.location.pathname).toBe(`/projects/${tax}`);
  });

  it("says when nothing is open, and has no Blocked row without blocked tasks", async () => {
    await openToday((s) => {
      task(s, project(s, "Active").id, "Only", null, "in_progress");
      task(s, project(s, "Stuck", "2026-11-14").id, "Wait", null, "blocked");
    });
    expect(rows("Active")).toEqual(["Now", "Only", "Next", "Nothing open"]);
    expect(rows("Stuck")).toEqual(["Now", "Nothing in progress", "Next", "Nothing open", "Blocked", "Wait"]);
    expect(card("Stuck").getByText("Blocked", { selector: ".pf-status" })).toHaveClass("amber");
  });

  it("offers Add task, never 0%, for a project with no tasks", async () => {
    let id = "";
    await openToday((s) => void (id = project(s, "Winter trip").id));
    expect(card("Winter trip").getByText("No tasks yet")).toBeVisible();
    expect(section()).not.toHaveTextContent("%");
    click(card("Winter trip").getByRole("button", { name: "Add task" }));
    expect(screen.getByRole("combobox", { name: "Project" })).toHaveValue(id);
  });

  it("moves focus to the project's name when the first task takes Add task away, and nowhere if it is already elsewhere", async () => {
    await openToday((s) => void [project(s, "Garden"), project(s, "Taxes")]);
    const addFrom = (name: string, meanwhile = () => {}) => {
      const add = card(name).getByRole("button", { name: "Add task" });
      add.focus();
      click(add);
      const form = within(screen.getByRole("dialog", { name: "New task" }));
      fireEvent.change(form.getByLabelText("Title"), { target: { value: "Dig" } });
      meanwhile();
      click(form.getByRole("button", { name: "Add task" }));
      expect(card(name).getByText("0 of 1 task · goal Friday")).toBeVisible();
    };
    addFrom("Garden");
    expect(button("Garden")).toHaveFocus();
    addFrom("Taxes", () => button("Choose").focus());
    expect(button("Choose")).toHaveFocus();
  });

  it("returns focus to Add task when no task is added", async () => {
    await openToday((s) => void project(s, "Garden"));
    const add = card("Garden").getByRole("button", { name: "Add task" });
    add.focus();
    click(add);
    click(within(screen.getByRole("dialog", { name: "New task" })).getByRole("button", { name: "Cancel" }));
    expect(add).toHaveFocus();
  });

  it("leaves deleted tasks out of its rows and its count", async () => {
    await openToday((s) => {
      const p = project(s, "Garden");
      task(s, p.id, "Kept");
      for (const status of ["in_progress", "todo", "blocked"] as const) s.deleteTask(task(s, p.id, `Gone ${status}`, "2026-11-05", status).id);
    });
    expect(rows("Garden")).toEqual(["Now", "Nothing in progress", "Next", "Kept"]);
    expect(card("Garden").getByText("0 of 1 task · goal Friday")).toBeVisible();
  });

  it("reads Done and 100%, without rows, once the last task is finished", async () => {
    let last = "";
    const store = await openToday((s) => void (last = task(s, project(s, "Photo book").id, "Print").id));
    act(() => store.setDone(last, true));
    const done = card("Photo book");
    expect(done.getByText("Done", { selector: ".pf-status" })).not.toHaveClass("amber");
    expect(done.getByText("100%")).toBeVisible();
    expect(done.queryByText("Now")).toBeNull();
  });

  it("keeps the full name of a very long project and task", async () => {
    const name = "P".repeat(200);
    const title = "T".repeat(200);
    await openToday((s) => void task(s, project(s, name).id, title));
    expect(button(name)).toBeVisible();
    expect(button(title)).toBeVisible();
  });

  it("shows a chosen project with no goal, and a late one with its date", async () => {
    await openToday((s) => {
      const none = project(s, "Reading list", null);
      const late = project(s, "Website", "2026-11-04");
      task(s, none.id, "Read");
      task(s, late.id, "Move");
      writeFollowed(null, [none.id, late.id]);
    });
    expect(card("Reading list").getByText("0 of 1 task · no goal")).toBeVisible();
    expect(card("Reading list").queryByText("On track")).toBeNull();
    expect(card("Website").getByText("0 of 1 task · goal 4 Nov")).toBeVisible();
    expect(card("Website").getByText("Late")).toHaveClass("amber");
  });

  it("words the goal: today, tomorrow, a weekday, a date, and always a date once passed", () => {
    expect(["2026-11-07", "2026-11-08", "2026-11-13", "2026-11-14", "2026-11-06", null].map((g) => goalDetail(g, NOW)))
      .toEqual(["goal today", "goal tomorrow", "goal Friday", "goal 14 Nov", "goal 6 Nov", "no goal"]);
  });
});

describe("the projects followed without a choice", () => {
  it("are up to three with a goal in the next 30 days, nearest first", async () => {
    await openToday((s) => {
      project(s, "Taxes", "2026-12-01");
      const near = project(s, "Spring launch", "2026-11-07");
      project(s, "Garden", "2026-11-20");
      project(s, "Later", "2026-12-05");
      project(s, "Too far", "2027-03-01");
      project(s, "No goal", null);
      s.setDone(task(s, near.id, "a").id, true);
      task(s, near.id, "b");
    });
    expect(cards()).toEqual(["Spring launch", "Garden", "Taxes"]);
    expect(card("Spring launch").getByText("50%")).toBeVisible();
    expect(card("Spring launch").getByText("1 of 2 tasks · goal today")).toBeVisible();
  });

  it("leave out goals already past and more than 30 days away, even with room for more", async () => {
    await openToday((s) => {
      project(s, "Far", "2026-12-08"); // 31 days on
      project(s, "Late", "2026-11-06"); // yesterday
      project(s, "Edge", "2026-12-07"); // exactly 30 days on
      project(s, "Now", "2026-11-07");
    });
    expect(cards()).toEqual(["Now", "Edge"]);
  });
});

describe("choosing projects", () => {
  const four = (s: LocalStore) => ["A", "B", "C", "D"].forEach((name, i) => project(s, name, i < 3 ? `2026-11-1${i}` : null));

  it("ticks the current cards, stops at three, and saves in the order ticked", async () => {
    const store = await openToday(four);
    click(button("Choose"));
    expect(dialog().getAllByRole("checkbox", { checked: true }).map((b) => b.getAttribute("aria-label"))).toEqual(["A", "B", "C"]);
    expect(dialog().getByText("Choose up to 3")).toBeVisible();
    tick("D");
    expect(dialog().getByRole("checkbox", { name: "D" })).not.toBeChecked();
    tick("A");
    tick("B");
    tick("D");
    tick("A");
    click(dialog().getByRole("button", { name: "Save" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(cards()).toEqual(["C", "D", "A"]);
    expect(button("Choose")).toHaveFocus();
    cleanup();
    showToday(store);
    expect(cards()).toEqual(["C", "D", "A"]);
  });

  it("changes nothing on Escape or Cancel, and returns focus to Choose", async () => {
    await openToday(four);
    for (const leave of [
      () => fireEvent.keyDown(document.activeElement!, { key: "Escape" }),
      () => fireEvent.click(dialog().getByRole("button", { name: "Cancel" })),
    ]) {
      button("Choose").focus();
      click(button("Choose"));
      tick("A");
      leave();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(cards()).toEqual(["A", "B", "C"]);
      expect(readFollowed(null)).toBeNull();
      expect(button("Choose")).toHaveFocus();
    }
  });

  it("respects an empty choice and keeps Choose, focused", async () => {
    await openToday(four);
    click(button("Choose"));
    ["A", "B", "C"].forEach(tick);
    click(dialog().getByRole("button", { name: "Save" }));
    expect(cards()).toEqual([]);
    expect(within(section()).getByText("No projects chosen")).toBeVisible();
    expect(button("Choose")).toHaveFocus();
  });

  it("does not go back to automatic when every chosen project is archived, and brings one back when it is reopened", async () => {
    let id = "";
    const store = await openToday((s) => {
      four(s);
      id = s.getState().projects.find((p) => p.name === "D")!.id;
      writeFollowed(null, [id]);
    });
    act(() => store.updateProject(id, { archived: true }));
    expect(within(section()).getByText("No projects chosen")).toBeVisible();
    act(() => store.updateProject(id, { archived: false }));
    expect(cards()).toEqual(["D"]);
  });

  it("offers New project when none is active", async () => {
    await openToday();
    expect(within(section()).getByText("No projects")).toBeVisible();
    click(button("New project"));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Garden" } });
    click(screen.getByRole("button", { name: "Add project" }));
    expect(within(section()).getByText("No projects chosen")).toBeVisible(); // it has no goal, so it is not followed by itself
    expect(button("Choose")).toHaveFocus();
  });

  it("keeps the open dialog and its ticks when the window changes between wide and one column", async () => {
    const resize = resizable();
    await openToday(four);
    button("Choose").focus();
    click(button("Choose"));
    tick("A");
    tick("D");
    resize("phone");
    expect(dialog().getAllByRole("checkbox", { checked: true }).map((b) => b.getAttribute("aria-label"))).toEqual(["B", "C", "D"]);
    resize("wide");
    resize("phone");
    click(dialog().getByRole("button", { name: "Save" }));
    expect(cards()).toEqual(["B", "C", "D"]);
    expect(button("Choose")).toHaveFocus();
  });

  it("keeps a New project name being typed when the window changes, and focuses New project after", async () => {
    const resize = resizable();
    await openToday();
    click(button("New project"));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Gard" } });
    resize("phone");
    expect(screen.getByLabelText("Name")).toHaveValue("Gard");
    resize("wide");
    expect(screen.getByLabelText("Name")).toHaveValue("Gard");
    click(screen.getByRole("button", { name: "Cancel" }));
    expect(button("New project")).toHaveFocus();
  });

  it("reads and saves the choice of the account whose planner is open", async () => {
    account.id = "acc";
    let ids: string[] = [];
    await openToday((s) => {
      four(s);
      ids = s.getState().projects.map((p) => p.id);
      writeFollowed(null, [ids[0]!]);
      writeFollowed("acc", [ids[3]!]);
    });
    expect(cards()).toEqual(["D"]);
    click(button("Choose"));
    tick("B");
    click(dialog().getByRole("button", { name: "Save" }));
    expect(readFollowed("acc")).toEqual([ids[3], ids[1]]);
    expect(readFollowed(null)).toEqual([ids[0]]);
  });
});

describe("the section on the page", () => {
  const follows = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  it("sits above the day and the week when wide, and between them on a phone", async () => {
    await openToday((s) => void task(s, project(s, "Garden").id, "Dig", "2026-11-07"));
    expect(follows(section(), screen.getByRole("heading", { name: "Today" }))).toBe(true);
    cleanup();
    vi.stubGlobal("matchMedia", (media: string) => ({ matches: true, media, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    await openToday((s) => void task(s, project(s, "Garden").id, "Dig", "2026-11-07"));
    expect(follows(document.querySelector(".today-plan")!, section())).toBe(true);
    expect(follows(section(), screen.getByRole("button", { name: /^Next 7 days/ }))).toBe(true);
  });

  it("sits between the day and the week in a narrow desktop window", async () => {
    // jsdom measures every element as 0 px wide, so with an observer the page is narrow.
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    await openToday((s) => void project(s, "Garden"));
    expect(document.querySelector(".week-fold")).toBeNull(); // not the phone
    expect(follows(document.querySelector(".today-plan")!, section())).toBe(true);
    expect(follows(section(), document.querySelector(".aside")!)).toBe(true);
  });

  it("shows placeholders without numbers until every task is loaded, and never starts them over", async () => {
    const load = await openLoading((s) => void task(s, project(s, "Garden").id, "Dig"));
    const first = section();
    const waiting = () => first.querySelectorAll(".pf-wait").length;
    expect(first).toHaveAttribute("aria-busy", "true");
    expect(waiting()).toBe(3); // the projects are not known yet
    await waitFor(() => expect(first.querySelectorAll(".skel")).toHaveLength(15));
    load("day");
    expect(screen.getByRole("list", { name: "The week at a glance" })).toBeVisible();
    expect(section()).toBe(first);
    expect(waiting()).toBe(1);
    expect(first.querySelectorAll(".skel")).toHaveLength(5); // at once, not after another 400 ms
    expect(first).not.toHaveTextContent(/%|Garden/);
    expect(button("Choose")).toBeDisabled();
    load("all");
    expect(section()).toBe(first);
    expect(cards()).toEqual(["Garden"]);
  });

  it("rebuilds a card for its own tasks and a new day, not each minute or for other tasks", async () => {
    let now = NOW;
    let mine = "";
    const store = await openToday((s) => {
      const garden = project(s, "Garden");
      writeFollowed(null, [garden.id]);
      mine = task(s, garden.id, "Dig").id;
      task(s, project(s, "Reading", null).id, "Read");
    }, () => now);
    const built = vi.mocked(projectProgress);
    built.mockClear();
    now = new Date(2026, 10, 7, 10, 5);
    act(() => void store.addTask({ title: "Elsewhere", due: "2026-11-07" }));
    expect(screen.getByRole("button", { name: "Elsewhere" })).toBeVisible();
    expect(built).not.toHaveBeenCalled();
    act(() => store.setDone(mine, true));
    expect(built).toHaveBeenCalledTimes(1);
    act(() => store.setDone(mine, false));
    now = new Date(2027, 0, 2, 10, 0);
    act(() => void store.addTask({ title: "Next year", due: "2027-01-02" }));
    expect(card("Garden").getByText("Late")).toBeVisible();
  });
});
