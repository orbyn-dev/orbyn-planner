import { describe, expect, it } from "vitest";
import { buildLedger, recordDay } from "../../core/planner/dayLedger";
import { LocalStore } from "../../data/local/LocalStore";
import { MemoryPersistence } from "../../data/local/persistence";
import { applyProposal } from "./applyProposal";
import { proposeAdd, proposePlan } from "./proposal";

const today = "2026-12-29";
const day = "2026-12-30";

async function setup() {
  const now = new Date(2026, 11, 29, 10);
  const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => now, broadcast: false });
  await store.ready;
  const first = store.addTask({ title: "Read", due: today, reminder: 30 });
  store.addTask({ title: "Write", due: today });
  const last = store.addTask({ title: "Call", due: day + "T14:00" });
  const { tasks } = store.getState();
  const ledger = buildLedger(recordDay(null, tasks, now), tasks, now);
  const proposal = proposePlan(day, ledger, tasks, [], now);
  const get = (id: string) => store.getState().tasks.find((task) => task.id === id);
  return { store, now, proposal, first, last, get };
}

describe("applying a proposal", () => {
  it("undo puts everything back", async () => {
    const { store, now, proposal, first, get } = await setup();
    const before = store.getState().tasks.map(({ id, due, reminder }) => ({ id, due, reminder }));
    const applied = applyProposal(store, proposal);
    expect(get(first.id)).toMatchObject({ due: day + "T09:00", reminder: 15 });
    const home = store.addList("Home", "c1");
    const add = proposeAdd("Remind me to pay rent every month at 3pm #Home !high", true, now, [home], "mon");
    const created = applyProposal(store, add);
    const id = created.taskIds[0]!;
    expect(get(id)).toMatchObject({
      title: "Pay rent", due: today + "T15:00", reminder: 0, listId: home.id,
      priority: "high", repeat: { start: today, skipped: [], repeat: add.rows[0]!.create!.repeat },
    });
    expect(created.undo()).toEqual({ restored: 1, kept: 0 });
    expect(get(id)?.deletedAt).toBeTruthy();
    expect(applied.undo()).toEqual({ restored: 3, kept: 0 });
    for (const task of before) expect(get(task.id)).toMatchObject(task);
  });

  it("undo keeps a task edited since", async () => {
    const { store, now, proposal, first, get } = await setup();
    now.setMinutes(1);
    const applied = applyProposal(store, proposal);
    now.setMinutes(2);
    store.updateTask(first.id, { title: "Edited" });
    expect(applied.undo()).toEqual({ restored: 2, kept: 1 });
    expect(get(first.id)).toMatchObject({ title: "Edited", due: day + "T09:00", reminder: 15 });
  });

  it("keeps a new task edited after Apply", async () => {
    const { store, now, get } = await setup();
    const applied = applyProposal(store, proposeAdd("add Read", false, now, [], "mon"));
    const id = applied.taskIds[0]!;
    expect(get(id)?.title).toBe("Read");
    now.setMinutes(1);
    store.updateTask(id, { title: "Read more" });
    expect(applied.undo()).toEqual({ restored: 0, kept: 1 });
    expect(get(id)).toMatchObject({ title: "Read more", deletedAt: null });
  });

  it("leaves a task finished since the proposal", async () => {
    const { store, proposal, first, get } = await setup();
    store.setDone(first.id, true);
    expect(applyProposal(store, proposal).taskIds).not.toContain(first.id);
    expect(get(first.id)).toMatchObject({ done: true, due: today, reminder: 30 });
  });

  it("skips a task deleted since the proposal", async () => {
    const { store, proposal, last, get } = await setup();
    expect(proposal.rows).toHaveLength(3);
    store.deleteTask(last.id);
    const applied = applyProposal(store, proposal);
    expect(applied.taskIds).toHaveLength(2);
    expect(applied.taskIds).not.toContain(last.id);
    expect(get(last.id)?.deletedAt).toBeTruthy();
  });
});
