import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { consumeShellRequest, peekShellRequest, requestShell } from "../../state/shellRequests";
import * as shortcuts from "../../state/shortcuts";
import { App } from "../../app/App";
import { ClockProvider } from "../../state/clock";
import { LocalStore } from "../../data/local/LocalStore";
import { MemoryPersistence } from "../../data/local/persistence";
import { groupBySection, projectStats } from "./stats";

// Saturday 7 November 2026, 10:00.
const NOW = new Date(2026, 10, 7, 10, 0);

/** A realistic matchMedia for a 390 px phone (max-width: 767px matches, min-width: 768px does not). */
function matchMediaAt(width: number) {
  return (query: string) => {
    const min = /\(min-width:\s*(\d+)px\)/.exec(query);
    const max = /\(max-width:\s*(\d+)px\)/.exec(query);
    const matches = min ? width >= Number(min[1]) : max ? width <= Number(max[1]) : false;
    return { matches, media: query, addEventListener: () => undefined, removeEventListener: () => undefined };
  };
}

async function open(path = "/projects", seed?: (s: LocalStore) => { projectId: string } | void) {
  window.history.replaceState(null, "", path);
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
  const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => NOW, broadcast: false });
  await store.ready;
  const made = seed?.(store);
  if (made && path === "/projects/__") window.history.replaceState(null, "", `/projects/${made.projectId}`);
  const root = document.createElement("div");
  root.id = "root";
  document.body.appendChild(root);
  render(
    <ClockProvider value={() => NOW}>
      <App store={store} />
    </ClockProvider>,
    { container: root },
  );
  if (path === "/projects") await screen.findByRole("heading", { name: "Projects", level: 1 });
  else if (path === "/projects/missing") await screen.findByRole("heading", { name: "Project not found" });
  else await screen.findByRole("heading", { name: /Home renovation/, level: 1 });
  return store;
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => {
  document.getElementById("root")?.remove();
});

function seedHome(s: LocalStore) {
  const p = s.addProject({ name: "Home renovation", colour: "c3", goal: "2027-01-30" });
  const kitchen = s.addSection(p.id, "Kitchen");
  const bath = s.addSection(p.id, "Bathroom");
  s.addTask({ title: "Choose kitchen tiles", projectId: p.id, sectionId: kitchen.id, due: "2026-11-09" });
  s.addTask({ title: "Send the deposit", projectId: p.id, sectionId: kitchen.id, due: "2026-11-11" });
  const measured = s.addTask({ title: "Measure the cabinets", projectId: p.id, sectionId: kitchen.id });
  s.setDone(measured.id, true);
  s.addTask({ title: "Get plumbing quotes", projectId: p.id, sectionId: bath.id, due: "2026-11-20" });
  s.addTask({ title: "Order a skip", projectId: p.id });
  return { projectId: p.id, kitchen, bath };
}

describe("stats", () => {
  it("counts progress and finds the next task", async () => {
    const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => NOW, broadcast: false });
    await store.ready;
    const { projectId } = seedHome(store);
    expect(projectStats(store.getState().tasks, projectId)).toMatchObject({ total: 5, done: 1, percent: 20, next: { title: "Choose kitchen tiles" } });
    expect(projectStats(store.getState().tasks, "nothing")).toMatchObject({ total: 0, percent: 0, next: null });
  });

  it("groups by section in order with the loose tasks last, and treats a missing section as none", async () => {
    const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => NOW, broadcast: false });
    await store.ready;
    const { projectId, kitchen } = seedHome(store);
    store.updateTask(store.getState().tasks.find((t) => t.title === "Order a skip")!.id, { sectionId: "gone" });
    const lanes = groupBySection(store.getState().projects[0]!, store.getState().tasks);
    expect(lanes.map((l) => [l.name, l.tasks.length])).toEqual([["Kitchen", 3], ["Bathroom", 1], ["No section", 1]]);
    expect(lanes[0]!.sectionId).toBe(kitchen.id);
    expect(projectId).toBeTruthy();
  });
});

describe("Projects page", () => {
  it("starts empty with a New project action", async () => {
    await open();
    expect(screen.getByRole("heading", { name: "No projects" })).toBeInTheDocument();
    expect(screen.queryByText(/groups tasks/i)).toBeNull();
  });

  it("lists projects with their next task, due date and progress, and filters Active and Done", async () => {
    await open("/projects", (s) => {
      seedHome(s);
      const trip = s.addProject({ name: "Summer trip", colour: "c2" });
      s.updateProject(trip.id, { archived: true });
    });
    expect(screen.getByText("1 active")).toBeInTheDocument();
    const row = screen.getByRole("button", { name: "Home renovation" }).closest("li")!;
    expect(within(row).getByText("Choose kitchen tiles")).toBeInTheDocument();
    expect(within(row).getByText("30 Jan 2027")).toBeInTheDocument();
    expect(within(row).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "20");
    expect(screen.queryByRole("button", { name: "Summer trip" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Done" }));
    expect(screen.getByRole("button", { name: "Summer trip" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Home renovation" })).not.toBeInTheDocument();
  });

  it("finds a project by name", async () => {
    await open("/projects", (s) => {
      seedHome(s);
      s.addProject({ name: "Spring launch", colour: "c1" });
    });
    await userEvent.type(screen.getByRole("textbox", { name: "Find a project" }), "spring");
    expect(screen.getByRole("button", { name: "Spring launch" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Home renovation" })).not.toBeInTheDocument();
  });

  it("makes a project and opens it", async () => {
    const store = await open();
    await userEvent.click(screen.getAllByRole("button", { name: "New project" })[0]!);
    const dialog = screen.getByRole("dialog", { name: "New project" });
    await userEvent.type(within(dialog).getByLabelText("Name"), "Garden");
    await userEvent.click(within(dialog).getByRole("radio", { name: "Orange" }));
    await userEvent.type(within(dialog).getByLabelText("Done by"), "2027-05-01");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add project" }));
    expect(store.getState().projects[0]).toMatchObject({ name: "Garden", colour: "c4", goal: "2027-05-01" });
    expect(window.location.pathname).toBe(`/projects/${store.getState().projects[0]!.id}`);
    expect(await screen.findByRole("heading", { level: 1, name: /Garden/ })).toBeInTheDocument();
  });
});

describe("Project page", () => {
  async function openHome() {
    let ids!: ReturnType<typeof seedHome>;
    const store = await open("/projects/__", (s) => (ids = seedHome(s)));
    return { store, ...ids };
  }

  it("shows sections with their own counts, the tasks, and progress as N of M tasks", async () => {
    await openHome();
    expect(screen.getByRole("heading", { level: 1, name: /Home renovation/ })).toBeInTheDocument();
    expect(screen.getByText(/Due 30 Jan 2027 · 20%/)).toBeInTheDocument();
    const kitchen = screen.getByRole("region", { name: "Kitchen" });
    expect(within(kitchen).getByText("1 of 3")).toBeInTheDocument();
    expect(within(kitchen).getByRole("button", { name: "Choose kitchen tiles" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "No section" })).getByRole("button", { name: "Order a skip" })).toBeInTheDocument();
    expect(screen.getByText("1 of 5 tasks")).toBeInTheDocument();
    expect(screen.getAllByText("Choose kitchen tiles").length).toBeGreaterThan(1); // also as Next
  });

  it("adds, renames, reorders and deletes sections", async () => {
    const { store, kitchen } = await openHome();
    const names = () => screen.getAllByRole("region").map((r) => r.getAttribute("aria-label")).filter((n) => ["Kitchen", "Bathroom", "Garden", "Pantry"].includes(n!));
    await userEvent.type(screen.getByRole("textbox", { name: "New section name" }), "Garden{Enter}");
    expect(names()).toEqual(["Kitchen", "Bathroom", "Garden"]);

    await userEvent.click(screen.getByRole("button", { name: "Move Garden up" }));
    expect(names()).toEqual(["Kitchen", "Garden", "Bathroom"]);
    expect(screen.getByRole("button", { name: "Move Kitchen up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Bathroom down" })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "Rename Garden" }));
    const field = screen.getByRole("textbox", { name: "Section name" });
    await userEvent.clear(field);
    await userEvent.type(field, "Pantry{Enter}");
    expect(names()).toEqual(["Kitchen", "Pantry", "Bathroom"]);

    await userEvent.click(screen.getByRole("button", { name: "Delete Kitchen" }));
    expect(names()).toEqual(["Pantry", "Bathroom"]);
    const loose = screen.getByRole("region", { name: "No section" });
    expect(within(loose).getByRole("button", { name: "Choose kitchen tiles" })).toBeInTheDocument();
    expect(store.getState().tasks.find((t) => t.title === "Choose kitchen tiles")!.sectionId).toBeNull();
    expect(store.getState().projects[0]!.sections.some((s) => s.id === kitchen.id)).toBe(false);
  });

  const lane = (name: string) => screen.getByRole("region", { name });
  const card = () => screen.getByRole("listitem", { name: /^Choose kitchen tiles,/ });
  function startDrag() {
    const data = new Map<string, string>();
    const dataTransfer = { setData: data.set.bind(data), getData: data.get.bind(data) };
    fireEvent.dragStart(card(), { dataTransfer });
    return { dataTransfer };
  }

  it("drags between sections and through Done, with Undo restoring the completed task", async () => {
    const { store, kitchen, bath } = await openHome();
    await userEvent.click(screen.getByRole("tab", { name: "Board" }));
    const task = () => store.getState().tasks.find((t) => t.title === "Choose kitchen tiles")!;
    const dragTo = (name: string) => {
      const drag = startDrag();
      fireEvent.dragOver(lane(name), drag);
      fireEvent.drop(lane(name), drag);
    };
    dragTo("Bathroom");
    expect(task()).toMatchObject({ sectionId: bath.id, done: false });
    expect(card().draggable).toBe(true);
    expect(lane("Bathroom")).not.toHaveClass("drop");
    expect(screen.queryByText(/Drop to move/)).toBeNull();
    dragTo("Done");
    expect(task()).toMatchObject({ sectionId: bath.id, done: true });
    const completed = task();
    dragTo("Kitchen");
    expect(task()).toMatchObject({ sectionId: kitchen.id, done: false, completedAt: null });
    await userEvent.click(screen.getAllByRole("button", { name: "Undo" }).at(-1)!);
    expect(task()).toEqual({ ...completed, status: completed.status ?? null });
  });

  it("clears drag feedback on cancel and ignores external and same-lane drops", async () => {
    const { store, bath } = await openHome();
    await userEvent.click(screen.getByRole("tab", { name: "Board" }));
    const update = vi.spyOn(store, "updateTask");
    const complete = vi.spyOn(store, "setDone");
    const drag = startDrag();
    fireEvent.dragOver(lane("Bathroom"), drag);
    expect(lane("Bathroom")).toHaveClass("drop");
    expect(screen.getByText("Drop to move to Bathroom")).toBeInTheDocument();
    fireEvent.dragEnd(card(), drag);
    expect(lane("Bathroom")).not.toHaveClass("drop");
    expect(screen.queryByText(/Drop to move/)).toBeNull();
    // Even a payload containing a real task id needs an active board drag.
    fireEvent.drop(lane("Done"), drag);
    const unrelated = startDrag();
    unrelated.dataTransfer.setData("text/plain", "unrelated");
    fireEvent.drop(lane("Done"), unrelated);
    fireEvent.drop(lane("Kitchen"), startDrag());
    expect(update).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();

    card().focus();
    await userEvent.keyboard("{Alt>}{ArrowRight}{/Alt}");
    expect(update).toHaveBeenCalledWith(expect.any(String), { sectionId: bath.id });
    expect(card()).toHaveFocus();
  });

  it("Board lanes are the sections, with a Done lane, and the … menu moves a card", async () => {
    const { store, bath } = await openHome();
    await userEvent.click(screen.getByRole("tab", { name: "Board" }));
    expect(screen.getAllByRole("region").map((r) => r.getAttribute("aria-label")).filter((n) => ["Kitchen", "Bathroom", "No section", "Done"].includes(n!))).toEqual(["Kitchen", "Bathroom", "No section", "Done"]);
    expect(within(screen.getByRole("region", { name: "Done" })).getByRole("button", { name: "Measure the cabinets" })).toBeInTheDocument();

    const moveVia = async (title: string, lane: string) => {
      await userEvent.click(screen.getByRole("button", { name: `More for ${title}` }));
      await userEvent.click(screen.getByRole("menuitem", { name: /Move to/ }));
      await userEvent.click(screen.getByRole("menuitemradio", { name: lane }));
    };
    await userEvent.click(screen.getByRole("button", { name: "More for Choose kitchen tiles" }));
    await userEvent.click(screen.getByRole("menuitem", { name: /Move to/ }));
    expect(screen.getAllByRole("menuitemradio").map((m) => m.textContent)).toEqual(["KitchenCurrent", "Bathroom", "No section", "Done"]);
    expect(screen.getByRole("menuitemradio", { name: /^Kitchen/ })).toBeDisabled(); // the current lane, checked
    expect(screen.getByRole("menuitemradio", { name: /^Kitchen/ })).toBeChecked();
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Bathroom" }));
    expect(store.getState().tasks.find((t) => t.title === "Choose kitchen tiles")!.sectionId).toBe(bath.id);
    expect(within(screen.getByRole("region", { name: "Bathroom" })).getByRole("button", { name: "Choose kitchen tiles" })).toBeInTheDocument();

    // To Done completes it; from Done into a section reopens it.
    await moveVia("Send the deposit", "Done");
    expect(store.getState().tasks.find((t) => t.title === "Send the deposit")!.done).toBe(true);
    await moveVia("Measure the cabinets", "No section");
    expect(store.getState().tasks.find((t) => t.title === "Measure the cabinets")).toMatchObject({ done: false, sectionId: null });
  });

  it("Calendar shows the project's tasks on the month grid", async () => {
    await openHome();
    await userEvent.click(screen.getByRole("tab", { name: "Calendar" }));
    const cell = document.querySelector('[data-day="2026-11-09"]') as HTMLElement;
    expect(within(cell).getByRole("button", { name: "Choose kitchen tiles" })).toBeInTheDocument();
    expect(screen.getByText("1 task has no date")).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("main")).getByRole("button", { name: "Next month" }));
    expect(screen.getByText("December 2026")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose kitchen tiles" })).not.toBeInTheDocument();
  });

  it("marks a project done and reopens it, and Add task starts in the project", async () => {
    const { store } = await openHome();
    await userEvent.click(screen.getByRole("button", { name: "Mark done" }));
    expect(store.getState().projects[0]!.archived).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Reopen" }));
    expect(store.getState().projects[0]!.archived).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Add task" }));
    const dialog = screen.getByRole("dialog", { name: "New task" });
    expect(within(dialog).getByLabelText("Project")).toHaveValue(store.getState().projects[0]!.id);
    await userEvent.type(within(dialog).getByLabelText("Title"), "Call the electrician");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add task" }));
    await waitFor(() => expect(store.getState().tasks.find((t) => t.title === "Call the electrician")!.projectId).toBe(store.getState().projects[0]!.id));
  });

  it("keeps Add task on the project page at 390 px, where the shell top row is not drawn", async () => {
    vi.stubGlobal("matchMedia", matchMediaAt(390));
    const { store } = await openHome();
    expect(document.querySelector(".topbar")).toBeNull();
    const add = within(document.querySelector(".pp-head") as HTMLElement).getByRole("button", { name: "Add task" });
    await userEvent.click(add);
    const dialog = await screen.findByRole("dialog", { name: "New task" });
    expect(within(dialog).getByLabelText("Project")).toHaveValue(store.getState().projects[0]!.id);
  });

  it("owns New project in the shell top row and keeps Add task there on a project page", async () => {
    await open("/projects", (s) => seedHome(s));
    const topbar = document.querySelector(".topbar")!;
    expect(within(topbar as HTMLElement).getByRole("button", { name: "New project" })).toBeInTheDocument();
    expect(document.querySelector(".pg-head")!.querySelector("button")).toBeNull(); // the page heading carries no action
    expect(screen.queryByRole("button", { name: "Add task" })).toBeNull(); // not on Projects
    await userEvent.click(screen.getByRole("button", { name: "Home renovation" }));
    expect(await screen.findByRole("heading", { level: 1, name: /Home renovation/ })).toBeInTheDocument();
    expect(within(document.querySelector(".topbar") as HTMLElement).getByRole("button", { name: "Add task" })).toBeInTheDocument();
    expect(within(document.querySelector(".pp-head") as HTMLElement).queryByRole("button", { name: "Add task" })).toBeNull();
  });

  it("keeps an archived project editable: Reopen, Edit and the task controls stay, with no read-only banner", async () => {
    const { store } = await openHome();
    await userEvent.click(screen.getByRole("button", { name: "Mark done" }));
    expect(store.getState().projects[0]!.archived).toBe(true);
    expect(screen.getByRole("button", { name: "Reopen" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.getByText(/· Done/)).toBeInTheDocument();
    expect(screen.queryByText(/read only/i)).toBeNull();
    expect(screen.queryByRole("button", { name: "Restore project" })).toBeNull();
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes.every((b) => !(b as HTMLInputElement).disabled)).toBe(true);
    expect(screen.getByRole("button", { name: "Add task" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Choose kitchen tiles" }));
    expect(await screen.findByRole("complementary", { name: "Task" })).toBeInTheDocument();
  });

  it("says when the project is not there", async () => {
    await open("/projects/missing");
    expect(await screen.findByRole("heading", { name: "Project not found" })).toBeInTheDocument();
  });

  it("keeps Projects selected in the sidebar on a project page", async () => {
    await openHome();
    expect(within(screen.getByRole("navigation", { name: "Primary" })).getByRole("link", { name: "Projects" })).toHaveAttribute("aria-current", "page");
  });
});


it("keeps a project board unavailable until the full planner is ready", async () => {
  const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => NOW, broadcast: false });
  await store.ready;
  const { projectId } = seedHome(store);
  const partial = { ...store.getState(), ready: false };
  const loading = Object.assign(Object.create(store) as LocalStore, { getState: () => partial });
  window.history.replaceState(null, "", `/projects/${projectId}`);
  render(<ClockProvider value={() => NOW}><App store={loading} /></ClockProvider>);
  expect(await screen.findByText("Loading page…")).toHaveAttribute("role", "status");
  expect(screen.queryByRole("tab", { name: "Board" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Home renovation" })).not.toBeInTheDocument();
});


describe("Mac shell requests", () => {
  beforeEach(() => {
    vi.spyOn(shortcuts, "hasMacShortcuts").mockReturnValue(true);
  });
  afterEach(() => {
    const request = peekShellRequest();
    if (request) consumeShellRequest(request);
    vi.restoreAllMocks();
  });

  const radio = (name: string) => screen.getByRole("radio", { name });

  it("opens Done projects and can switch back to Active", async () => {
    requestShell({ kind: "projects-show", show: "done" });
    await open();
    expect(radio("Done")).toBeChecked();
    expect(peekShellRequest()).toBeNull();
    act(() => requestShell({ kind: "projects-show", show: "active" }));
    expect(radio("Active")).toBeChecked();
    expect(peekShellRequest()).toBeNull();
  });

  it("opens New project on arrival and again after dismissal", async () => {
    requestShell({ kind: "new-project" });
    await open();
    const dialog = () => screen.queryByRole("dialog", { name: "New project" });
    expect(dialog()).toBeInTheDocument();
    expect(peekShellRequest()).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(dialog()).toBeNull();
    act(() => requestShell({ kind: "new-project" }));
    expect(dialog()).toBeInTheDocument();
    expect(peekShellRequest()).toBeNull();
  });
});
