import { describe, expect, it } from "vitest";
import { buildLedger, recordDay } from "../../core/planner/dayLedger";
import { expandEvents } from "../../core/planner/occurrences";
import { LocalStore } from "../../data/local/LocalStore";
import { MemoryPersistence } from "../../data/local/persistence";
import { proposeAdd, proposePlan } from "./proposal";

const today = "2026-12-29";
const day = "2026-12-30";
const now = new Date(2026, 11, 29, 10);

async function make() {
  const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => now, broadcast: false });
  await store.ready;
  return store;
}

function plan(store: LocalStore) {
  const { tasks, events } = store.getState();
  return proposePlan(day, buildLedger(recordDay(null, tasks, now), tasks, now), tasks, expandEvents(events, day, day), now);
}

describe("plan proposal", () => {
  it("writes nothing until applied", async () => {
    const store = await make();
    const task = store.addTask({ title: "Call", due: today });
    const before = structuredClone(store.getState().tasks);
    expect(plan(store).rows).toMatchObject([
      { taskId: task.id, wasDue: today, due: day + "T09:00", reminder: 15, create: null },
    ]);
    expect(store.getState().tasks).toEqual(before);
  });

  it("plans around events", async () => {
    const store = await make();
    store.addEvent({ title: "Meeting", start: day + "T10:00", end: day + "T11:00" });
    for (const title of ["A", "B", "C"]) store.addTask({ title, due: today });
    expect(plan(store).rows.map((row) => row.due)).toEqual([day + "T09:00", day + "T11:00", day + "T12:00"]);
  });

  it("leaves repeating tasks alone", async () => {
    const store = await make();
    store.addTask({
      title: "Run", due: today,
      repeat: { frequency: "daily", interval: 1, weekdays: [], end: { type: "never" } },
    });
    expect(plan(store)).toEqual({ day, rows: [], skippedRepeating: 1 });
  });

  it("keeps a time on the target day and includes each open task once", async () => {
    const store = await make();
    const fixed = store.addTask({ title: "Call", due: day + "T09:00" });
    const other = store.addTask({ title: "Read", due: day });
    store.setDone(store.addTask({ title: "Done", due: day }).id, true);
    store.deleteTask(store.addTask({ title: "Gone", due: day }).id);
    expect(plan(store).rows).toMatchObject([
      { taskId: fixed.id, due: fixed.due }, { taskId: other.id, due: day + "T10:00" },
    ]);
  });

  it("gives date-only rows after the last slot", async () => {
    const store = await make();
    for (let i = 0; i < 10; i++) store.addTask({ title: String(i), due: today });
    const { rows } = plan(store);
    expect(rows.map((row) => row.due)).toEqual([
      ...["09", "10", "11", "12", "13", "14", "15", "16", "17"].map((h) => day + "T" + h + ":00"), day,
    ]);
    expect(rows[9]!.reminder).toBeNull();
  });

  it("plans today from the next hour, never in the past", async () => {
    const store = await make();
    for (const title of ["A", "B"]) store.addTask({ title, due: today });
    const { tasks } = store.getState();
    const at = (hour: number, minute: number) => {
      const when = new Date(2026, 11, 29, hour, minute);
      return proposePlan(today, buildLedger(recordDay(null, tasks, when), tasks, when), tasks, [], when).rows.map((row) => row.due);
    };
    expect(at(8, 0)).toEqual([today + "T09:00", today + "T10:00"]);
    expect(at(14, 0)).toEqual([today + "T14:00", today + "T15:00"]);
    expect(at(16, 40)).toEqual([today + "T17:00", today]);
    expect(at(23, 30)).toEqual([today, today]);
  });

  it("sets a reminder from plain words", () => {
    expect(proposeAdd("Remind me to call Sam at 3pm", true, now, [], "mon").rows).toMatchObject([
      { title: "call Sam", due: today + "T15:00", reminder: 0 },
    ]);
  });

  it("keeps the list, priority and repeat that were typed", async () => {
    const home = (await make()).addList("Home", "c1");
    const proposal = proposeAdd("add pay rent every month #Home !high", false, now, [home], "mon");
    expect(proposal.rows).toMatchObject([{
      title: "pay rent", create: {
        listId: home.id, priority: "high",
        repeat: { frequency: "monthly", interval: 1, weekdays: [], end: { type: "never" } },
      },
    }]);
  });

  it("asks for a time when there is none", () => {
    expect(proposeAdd("Remind me to call Sam", true, now, [], "mon").rows).toMatchObject([
      { title: "call Sam", due: null, reminder: null },
    ]);
  });
});
