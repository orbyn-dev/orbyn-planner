import { beforeEach, expect, it } from "vitest";
import { LocalStore } from "../../data/local/LocalStore";
import { MemoryPersistence } from "../../data/local/persistence";
import { applyProposal } from "./applyProposal";
import { plannerView, proposalFromModel, runTool } from "./modelTools";

const day = "2026-12-29";
const now = new Date(2026, 11, 29, 10);
const due = day + "T16:00";
let store: LocalStore;
let taskId: string;
const view = () => plannerView(store.getState(), []);
const row = () => ({ taskId, due, reminder: 15 });

beforeEach(async () => {
  store = new LocalStore({ persistence: new MemoryPersistence(), now: () => now, broadcast: false });
  await store.ready;
  taskId = store.addTask({ title: "Call", due: day }).id;
});

it("a proposal from the model saves nothing before Apply", () => {
  const before = structuredClone(store.getState().tasks);
  const { proposal } = runTool("propose_plan", { day, rows: [{ ...row(), taskId: "missing" }, row()] }, view(), now);
  expect(proposal?.rows).toEqual([{ ...row(), id: taskId, title: "Call", projectId: null, create: null, wasDue: day }]);
  expect(store.getState().tasks).toEqual(before);
  applyProposal(store, proposal!);
  expect(store.getState().tasks[0]).toMatchObject({ due, reminder: 15 });
});

it("ignores a proposal with an unknown task id", () => {
  expect(proposalFromModel({ day, rows: [{ ...row(), taskId: "missing" }] }, view(), now)).toBeNull();
});

it("ignores a proposal with a repeating task", () => {
  const repeat = store.addTask({ title: "Run", due: day,
    repeat: { frequency: "daily", interval: 1, weekdays: [], end: { type: "never" } } });
  expect(proposalFromModel({ day, rows: [{ ...row(), taskId: repeat.id }] }, view(), now)).toBeNull();
});

it("ignores a proposal with a reminder of 10", () => {
  expect(proposalFromModel({ day, rows: [{ ...row(), reminder: 10 }] }, view(), now)).toBeNull();
});

it("ignores a proposal with text in place of a list", () => {
  expect(proposalFromModel({ day, rows: "Call" }, view(), now)).toBeNull();
});

it("rejects malformed rows, invalid dates and extra fields", () => {
  for (const item of [null, {}, { ...row(), due: "2026-02-30" }, { ...row(), due: day + "T24:00" },
    { ...row(), title: "untrusted" }, { ...row(), due: null }]) {
    expect(proposalFromModel({ day, rows: [item] }, view(), now)).toBeNull();
  }
});

it("rejects a hidden date change or reminder the plan card cannot show", () => {
  for (const date of ["2026-12-30T15:00", day]) {
    expect(proposalFromModel({ day, rows: [{ ...row(), due: date }] }, view(), now)).toBeNull();
  }
});

it("reads only the requested day and limits matches to 30", () => {
  for (let i = 0; i < 32; i++) store.addTask({ title: "Call later" });
  const planner = view();
  expect(JSON.parse(runTool("read_day", { day }, planner, now).content).tasks).toHaveLength(1);
  expect(JSON.parse(runTool("find_tasks", { query: "call" }, planner, now).content).tasks).toHaveLength(30);
});

it("includes the saved day totals and the moved task without disclosing deleted titles", () => {
  const record = { day, closed: { planned: 2, done: 1 },
    items: [{ taskId, title: "old", projectId: null, addedAt: now.toISOString() },
      { taskId: "deleted", title: "deleted-marker", projectId: null, addedAt: now.toISOString() }] };
  store.updateTask(taskId, { due: "2026-12-30" });
  const { content } = runTool("read_day", { day }, plannerView(store.getState(), [record]), now);
  expect(content).not.toContain("deleted-marker");
  expect(JSON.parse(content)).toMatchObject({ closed: { planned: 2, done: 1 }, tasks: [{ id: taskId, due: "2026-12-30" }] });
});

it("trims whole tool items under 128 KiB", () => {
  store.addTask({ title: "界".repeat(50000), due: day });
  const { content } = runTool("read_day", { day }, view(), now);
  expect(new TextEncoder().encode(content).length).toBeLessThan(128 * 1024);
  expect(JSON.parse(content)).toMatchObject({ trimmed: true, tasks: [{ title: "Call" }] });
});
