import { describe, expect, it } from "vitest";
import { buildLedger, closeDay, recordDay, weekOf } from "./dayLedger";
import { newSeries } from "./repeat";
import type { Task } from "./types";

const now = new Date(2026, 11, 29, 16, 40);
const day = "2026-12-29";
const yesterday = "2026-12-28";
const tomorrow = "2026-12-30";
const finished = new Date(2026, 11, 29, 0, 15).toISOString();
const earlier = new Date(2026, 11, 28, 23, 45).toISOString();
const repeat = newSeries(yesterday, { frequency: "daily", interval: 1, weekdays: [], end: { type: "never" } });
const task = (id: string, over: Partial<Task> = {}): Task => ({
  id, title: id, notes: "", listId: "l", due: day, priority: "none", done: false, completedAt: null,
  deletedAt: null, checklist: [], tags: [], projectId: null, sectionId: null, repeat: null, reminder: null,
  completions: [], overrideOf: null, createdAt: earlier, updatedAt: earlier, ...over,
});
const tasks = Array.from({ length: 8 }, (_, i) => task(String(i), i < 5 ? { done: true, completedAt: finished } : {}));
const counts = { planned: 8, done: 5, left: 3 };
const ledger = (current: Task[]) => buildLedger(recordDay(null, current, now), current, now);
const change = (over: Partial<Task>) => {
  const current = [...tasks.slice(0, 7), task("7", over)];
  return buildLedger(recordDay(recordDay(null, tasks, now), current, now), current, now);
};

describe("day ledger", () => {
  it("keeps the list of the original title after a move", () => {
    const first = recordDay(null, [task("one")], now);
    const moved = recordDay(first, [task("one", { listId: "other", title: "New" })], now);
    expect(moved.items).toMatchObject([{ listId: "l", title: "one" }]);
  });

  it("counts planned, done and left", () => {
    const result = ledger(tasks);
    expect(result).toMatchObject(counts);
    expect(result.rows.map((row) => row.taskId)).toEqual(["5", "6", "7", "0", "1", "2", "3", "4"]);
  });

  it("keeps a moved task in the day it was planned for", () => {
    const result = change({ due: tomorrow });
    expect(result).toMatchObject(counts);
    expect(result.rows.find((row) => row.taskId === "7")).toMatchObject({ state: "moved", due: tomorrow });
  });

  it("counts a dropped task as left", () => {
    const result = change({ deletedAt: finished });
    expect(result).toMatchObject(counts);
    expect(result.rows.find((row) => row.taskId === "7")).toMatchObject({ state: "dropped", title: "7" });
  });

  it("forgets a task created and deleted the same day", () => {
    const extra = task("extra", { createdAt: finished });
    const record = recordDay(null, [...tasks, extra], now);
    expect(record.items).toHaveLength(9);
    const current = [...tasks, { ...extra, deletedAt: now.toISOString() }];
    expect(buildLedger(recordDay(record, current, now), current, now)).toMatchObject(counts);
  });

  it("counts a repeating task done today", () => {
    const before = recordDay(null, [task("daily", { repeat })], now);
    const current = [task("daily", { repeat, due: tomorrow, completions: [finished] })];
    expect(buildLedger(before, current, now).rows[0]).toMatchObject({ state: "done", doneAt: finished });
  });

  it("does not call a late repeating task done for today", () => {
    const result = ledger([task("daily", { repeat, completions: [finished] })]);
    expect(result.rows[0]).toMatchObject({ state: "open", doneAt: null });
  });

  it("leaves out a task finished on an earlier day", () => {
    expect(ledger([...tasks, task("early", { done: true, completedAt: earlier })])).toMatchObject(counts);
  });

  it("lists finished work that was not planned separately", () => {
    const result = ledger([...tasks, task("extra", { due: null, done: true, completedAt: finished })]);
    expect(result).toMatchObject(counts);
    expect(result.unplannedDone).toMatchObject([{ taskId: "extra", state: "done" }]);
  });

  it("lists a late task finished today as not planned", () => {
    const result = ledger([...tasks, task("late", { due: yesterday, done: true, completedAt: finished })]);
    expect(result).toMatchObject(counts);
    expect(result.unplannedDone).toMatchObject([{ taskId: "late" }]);
  });

  it("does not count work finished a day late", () => {
    const monday = tasks.map((t) => ({ ...t, due: yesterday, completedAt: t.done ? earlier : null }));
    const record = recordDay(null, monday, new Date(earlier));
    const current = monday.map((t) => t.id === "7" ? { ...t, done: true, completedAt: finished } : t);
    const closed = closeDay(record, current);
    expect(closed.closed).toEqual({ planned: 8, done: 5 });
    expect(closeDay(closed, [])).toEqual(closed);
  });

  it("says nothing was recorded on a day the app was closed", () => {
    const empty = closeDay(recordDay(null, [], new Date(earlier)), []);
    const week = weekOf([empty], ledger(tasks), now);
    expect(week).toHaveLength(7);
    expect(week.slice(0, 3)).toEqual([
      { day, planned: 8, done: 5 },
      { day: yesterday, planned: 0, done: 0 },
      { day: "2026-12-27", planned: null, done: null },
    ]);
  });
});
