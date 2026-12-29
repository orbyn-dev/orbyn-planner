import "fake-indexeddb/auto";
import { act, fireEvent, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalStore } from "../data/local/LocalStore";
import { MemoryPersistence } from "../data/local/persistence";
import { openToday, showToday } from "../testing/openToday";
import { StoreProvider } from "./store";
import { dayPlanKey } from "./dayPlan";
import { holdMemoryOnly } from "../lib/browserStorage";
import { decode, engineeringKey, forgetEngineering, load, moveEngineeringToAccount } from "./engineeringStorage";
import { useEngineering } from "./engineeringLink";

const now = new Date(2026, 11, 29, 16, 5);
const at = now.toISOString();
const code = "orbyn_planner_" + "a".repeat(64);
const raw = { version: 1, generated_at: at, truncated: true, projects: [{ id: "p", name: "orbyn-planner" }],
  items: [{ key: "pull:a/b#251", project_id: "p", kind: "pull", state: "merged", number: 251,
    title: "<b>Title</b>", url: "https://example.org/", updated_at: at, merged_at: at }] };
const invoke = vi.fn();
async function setup() {
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  invoke.mockResolvedValue(raw);
  const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  await store.ready;
  const task = store.addTask({ title: "Test" });
  const project = store.addProject({ name: "Orbyn Planner", colour: "c1" });
  const hook = renderHook(useEngineering, { wrapper: ({ children }) => <StoreProvider store={store}>{children}</StoreProvider> });
  await act(() => hook.result.current.connect(code));
  act(() => hook.result.current.project("p", project.id));
  return { ...hook, store, task };
}
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  invoke.mockReset();
  localStorage.clear();
});

describe("Engineering link", () => {
  it("shows the last known time when Engineering is closed", async () => {
    const { unmount } = await setup();
    unmount();
    invoke.mockImplementation(async name => { if (name === "engineering_snapshot") throw "offline"; });
    await openToday(undefined, now);
    fireEvent.click(screen.getByRole("link", { name: "Progress" }));
    expect(await screen.findByText(/Engineering is closed. Last known 16:05/)).toBeVisible();
    expect(screen.getByText(/200/)).toBeVisible();
  });
  it("unlinking keeps the tasks", async () => {
    localStorage.clear();
    const { result, store, task } = await setup();
    act(() => result.current.project("p", null));
    expect(result.current.links.projects).toEqual({});
    await act(() => result.current.disconnect());
    expect(result.current.snapshot).toBeNull();
    expect(store.getState().tasks).toContainEqual(task);
    expect(JSON.stringify(localStorage)).not.toContain("orbyn-planner");
  });
  it("clears the code immediately and distinguishes refusal from an update", async () => {
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
    invoke.mockImplementation(async name => { if (name === "engineering_connect") throw "refused"; });
    await openToday(undefined, now);
    fireEvent.click(screen.getByRole("link", { name: "Progress" }));
    fireEvent.click(await screen.findByText("Links"));
    fireEvent.click(screen.getByText("Connect Engineering"));
    const input = await screen.findByLabelText("Connection code");
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("autocomplete", "off");
    const submit = () => {
      fireEvent.change(input, { target: { value: " " + code + " " } });
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
      expect(input).toHaveValue("");
    };
    submit();
    expect(await screen.findByText(/Connect again/)).toBeVisible();
    expect(invoke).toHaveBeenCalledWith("engineering_connect", expect.objectContaining({ token: code }));
    invoke.mockResolvedValue({ version: 2 });
    submit();
    expect(await screen.findByText(/Update Orbyn Planner/)).toBeVisible();
    expect(JSON.stringify(localStorage)).not.toContain(code);
  });
  it("ignores late answers and polls only when visible without overlap", async () => {
    vi.useFakeTimers();
    const { result } = await setup();
    let resolve!: (value: unknown) => void;
    const pending = new Promise<unknown>(done => { resolve = done; });
    invoke.mockClear().mockReturnValue(pending);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    await act(() => vi.advanceTimersByTimeAsync(60000));
    expect(invoke).not.toHaveBeenCalled();
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    await act(() => vi.advanceTimersByTimeAsync(120000));
    expect(invoke).toHaveBeenCalledTimes(1);
    invoke.mockResolvedValue(undefined);
    await act(() => result.current.disconnect());
    await act(async () => resolve(raw));
    expect(result.current.status).toBe("unlinked");
    expect(result.current.snapshot).toBeNull();
  });
  it("persists merge receipts across two windows and a reopen", async () => {
    const dbName = crypto.randomUUID();
    const a = new LocalStore({ dbName, broadcast: false });
    await a.ready;
    const task = a.addTask({ title: "Merge" });
    await a.flush();
    const b = new LocalStore({ dbName, broadcast: false });
    await b.ready;
    await a.applyMerge(task.id, "receipt", at);
    expect(a.getState().tasks[0]).toMatchObject({ done: true, completedAt: at });
    a.setDone(task.id, false);
    await a.flush();
    await b.applyMerge(task.id, "receipt", at);
    const c = new LocalStore({ dbName, broadcast: false });
    await c.ready;
    expect(c.getState().tasks[0]?.done).toBe(false);
    for (const store of [a, b, c]) store.close();
  });
  it("moves device links with adoption and isolates memory-only sessions", async () => {
    const { unmount } = await setup();
    unmount();
    moveEngineeringToAccount("a");
    expect(load(engineeringKey(null))).toBeNull();
    expect(decode(load(engineeringKey("a")))?.snapshot.items[0]?.title).toBe("<b>Title</b>");
    expect(load(engineeringKey("b"))).toBeNull();
    const release = holdMemoryOnly();
    try {
      expect(load(engineeringKey("a"))).toBeNull();
      const memory = await setup();
      memory.unmount();
      expect(localStorage.getItem(engineeringKey(null))).toBeNull();
    } finally { release(); }
    expect(load(engineeringKey(null))).toBeNull();
    forgetEngineering("a");
    expect(load(engineeringKey("a"))).toBeNull();
  });
  it("shows browser guidance without hiding Planner counts", async () => {
    await openToday(s => s.addTask({ title: "One", due: "2026-12-29" }), now);
    fireEvent.click(screen.getByRole("link", { name: "Progress" }));
    expect(await screen.findByRole("heading", { name: "1 Planned" })).toBeVisible();
    fireEvent.click(screen.getByText("Links"));
    expect(screen.getByText("Open Planner on your computer to link Engineering")).toBeVisible();
  });
  it("confirms a suggested project and opens a plain text title through the shell", async () => {
    const { result, unmount } = await setup();
    act(() => result.current.project("p", null));
    unmount();
    const store = await openToday(s => {
      const project = s.addProject({ name: "Orbyn Planner", colour: "c1" });
      for (let i = 0; i < 8; i++) {
        const task = s.addTask({ title: String(i), due: "2026-12-29", projectId: project.id });
        if (i < 5) s.setDone(task.id, true);
      }
    }, now);
    invoke.mockResolvedValue({ ...raw, items: [...raw.items, { ...raw.items[0], key: "pull:a/b#252", number: 252, title: "Second" }] });
    fireEvent.click(screen.getByRole("link", { name: "Progress" }));
    fireEvent.click(await screen.findByText("Links"));
    expect(screen.getByRole("combobox")).toHaveValue(store.getState().projects[0]!.id);
    fireEvent.click(screen.getByRole("button", { name: "Link to project" }));
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    fireEvent.click(await screen.findByText("<b>Title</b>"));
    expect(invoke).toHaveBeenCalledWith("open_link", { url: "https://example.org/" });
    expect(screen.queryByText("Add to plan")).toBeNull();
    for (const name of ["8 Planned", "5 Done", "3 Left", "Finished, not planned 2"])
      expect(screen.getByRole("heading", { name })).toBeVisible();
  });
  it("credits a merge first read after midnight to the recorded merge day", async () => {
    const { store, task, result, unmount } = await setup();
    const linked = decode(load(engineeringKey(null)))!;
    linked.links.items[raw.items[0]!.key] = task.id;
    expect(result.current.status).toBe("live");
    unmount();
    const key = engineeringKey(null);
    localStorage.setItem(key, JSON.stringify({ ...linked, snapshot: raw }));
    localStorage.setItem(dayPlanKey(null), JSON.stringify([{ day: "2026-12-29",
      items: [{ taskId: task.id, title: task.title, addedAt: at, projectId: null }], closed: { planned: 1, done: 0 } }]));
    showToday(store, new Date(2026, 11, 30, 0, 1));
    fireEvent.click(screen.getByRole("link", { name: "Progress" }));
    await waitFor(() => expect(store.getState().tasks[0]?.completedAt).toBe(at));
    await waitFor(() => expect(JSON.parse(localStorage.getItem(dayPlanKey(null))!)[1].closed).toEqual({ planned: 1, done: 1 }));
  });
  it("links an already merged pull once at its forge time", async () => {
    const { result, task, store } = await setup();
    act(() => result.current.link(raw.items[0]!.key, task.id));
    await waitFor(() => expect(store.getState().tasks[0]?.completedAt).toBe(at));
    act(() => store.setDone(task.id, false));
    await act(() => result.current.refresh());
    expect(store.getState().tasks[0]?.done).toBe(false);
  });
});
