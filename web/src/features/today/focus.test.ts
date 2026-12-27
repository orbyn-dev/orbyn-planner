// daysLate counts calendar days, so it must hold across a clock change. The time zone is set for this whole file.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = "America/New_York";

import { describe, expect, it } from "vitest";
import type { Project, Task } from "../../core/planner/types";
import { OLD_AFTER_DAYS, daysLate, focusTasks } from "./focus";

// Saturday 7 November 2026, 10:00.
const NOW = new Date(2026, 10, 7, 10, 0);
const project = (id: string, name: string): Project => ({ id, name, colour: "c1", goal: null, sections: [], archived: false });
const orbyn = project("o", "Orbyn");
const garden = project("g", "Garden");

const task = (id: string, over: Partial<Task> = {}): Task => ({
  id, title: id, notes: "", listId: "l", due: null, priority: "none", done: false, completedAt: null,
  deletedAt: null, checklist: [], tags: [], projectId: null, sectionId: null, repeat: null, reminder: null,
  completions: [], overrideOf: null, createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z", ...over,
});
const inOrbyn = (id: string, over: Partial<Task> = {}) => task(id, { projectId: "o", ...over });
const doing = { status: "in_progress" };

const run = (tasks: Task[], followed: Project[] = [orbyn], now = NOW) => focusTasks(tasks, followed, now).map((f) => `${f.task.id}: ${f.label}`);

describe("focusTasks", () => {
  it("puts a task late in a followed project first, however old", () => {
    expect(run([task("other", { ...doing }), inOrbyn("old", { due: "2026-09-27" })])).toEqual(["old: Late in Orbyn", "other: In progress"]);
  });

  it("gives a task that is late and in progress once, under the first rule", () => {
    expect(run([inOrbyn("a", { due: "2026-11-01", ...doing })])).toEqual(["a: Late in Orbyn"]);
  });

  it("suggests an undated task in progress", () => expect(run([task("a", doing)])).toEqual(["a: In progress"]));

  it("counts an earlier time today as late, but not a later one", () => {
    expect(run([task("later", { due: "2026-11-07T18:00" }), task("earlier", { due: "2026-11-07T08:00" })])).toEqual(["earlier: Late", "later: Due today"]);
    expect(run([inOrbyn("p", { due: "2026-11-07T08:00" })])).toEqual(["p: Late in Orbyn"]);
  });

  it("leaves out a task more than 30 days late outside the followed projects", () => {
    expect(OLD_AFTER_DAYS).toBe(30);
    expect(run([task("thirty", { due: "2026-10-08" }), task("thirtyone", { due: "2026-10-07" })])).toEqual(["thirty: Late"]);
    expect(run([task("old", { due: "2026-10-07", ...doing })])).toEqual(["old: In progress"]);
  });

  it("counts whole local days late, never below 0", () => {
    expect(daysLate("2026-10-08", NOW)).toBe(30);
    expect(daysLate("2026-11-07T08:00", NOW)).toBe(0);
    expect(daysLate("2026-11-09", NOW)).toBe(0);
  });

  it("counts days late across the clocks going forward, when one day has 23 hours", () => {
    expect(new Date(2026, 2, 7).getTimezoneOffset()).not.toBe(new Date(2026, 2, 9).getTimezoneOffset());
    expect(daysLate("2026-03-07", new Date(2026, 2, 9, 0, 0))).toBe(2);
  });

  it("takes the next 6 days in a followed project, ahead of any project's later task", () => {
    const sixth = inOrbyn("sixth", { due: "2026-11-13" });
    const seventh = task("seventh", { projectId: "g", due: "2026-11-14" });
    expect(run([seventh, sixth], [garden, orbyn])).toEqual(["sixth: Next in Orbyn", "seventh: Next in Garden"]);
    expect(focusTasks([seventh], [garden], NOW)).toEqual([{ task: seventh, reason: "next_project", label: "Next in Garden" }]);
    // The 6th day is rule 5 and the 7th is rule 6, whatever order the followed projects are in.
    expect(run([inOrbyn("x", { due: "2026-11-14" }), task("y", { projectId: "g", due: "2026-11-13" })], [orbyn, garden])).toEqual(["y: Next in Garden", "x: Next in Orbyn"]);
    expect(run([task("y", { due: "2026-11-08" })])).toEqual([]);
  });

  it("suggests every task due in the next 6 days, and then nothing more for that project", () => {
    expect(run([inOrbyn("a", { due: "2026-11-09" }), inOrbyn("b", { due: "2026-11-10" }), inOrbyn("c", { due: "2026-11-20" }), inOrbyn("u")])).toEqual(["a: Next in Orbyn", "b: Next in Orbyn"]);
  });

  it("ends the next 6 days at today + 6: all of that day's tasks, but only one of the 7th day's", () => {
    const due = (day: string) => run([inOrbyn("a", { due: day }), inOrbyn("b", { due: day })]);
    expect(due("2026-11-13")).toEqual(["a: Next in Orbyn", "b: Next in Orbyn"]);
    expect(due("2026-11-14")).toEqual(["a: Next in Orbyn"]);
  });

  it("under rule 6 gives one task per followed project: the next by due, undated last", () => {
    expect(run([inOrbyn("u"), inOrbyn("far", { due: "2026-12-20" })])).toEqual(["far: Next in Orbyn"]);
    expect(run([inOrbyn("b"), inOrbyn("a"), task("c", { projectId: "g" }), task("d", { projectId: "g" })], [orbyn, garden])).toEqual(["a: Next in Orbyn", "c: Next in Garden"]);
    expect(run([inOrbyn("a")], [orbyn, orbyn])).toEqual(["a: Next in Orbyn"]);
  });

  it("passes over a blocked task for the project's next one", () => {
    expect(run([inOrbyn("stuck", { due: "2026-11-01", status: "blocked" }), inOrbyn("free", { due: "2026-12-01" })])).toEqual(["free: Next in Orbyn"]);
  });

  it("never suggests a blocked, done or deleted task", () => {
    const due = "2026-11-07";
    expect(run([inOrbyn("blocked", { due, status: "blocked" }), inOrbyn("done", { due, done: true }), inOrbyn("deleted", { due, deletedAt: "2026-11-01T00:00:00.000Z", ...doing })])).toEqual([]);
  });

  it("treats a task of a project that is not followed as any other task", () => {
    expect(run([inOrbyn("late", { due: "2026-11-01" }), inOrbyn("soon", { due: "2026-11-08" }), inOrbyn("undated")], [])).toEqual(["late: Late"]);
  });

  it("orders by rule before due date and returns at most 3", () => {
    const tasks = [
      inOrbyn("soon", { due: "2026-11-08" }),
      task("today", { due: "2026-11-07" }),
      task("late", { due: "2026-10-20" }),
      task("doing", { due: "2026-12-01", ...doing }),
      inOrbyn("lateHere", { due: "2026-11-06" }),
    ];
    expect(run(tasks)).toEqual(["lateHere: Late in Orbyn", "doing: In progress", "late: Late"]);
    expect(run(tasks.filter((t) => t.id !== "lateHere" && t.id !== "doing"))).toEqual(["late: Late", "today: Due today", "soon: Next in Orbyn"]);
  });

  it("breaks ties by due date, then priority, title and id, with undated last", () => {
    const ids = (tasks: Task[]) => focusTasks(tasks, [], NOW).map((f) => f.task.id);
    const t = (id: string, over: Partial<Task>) => task(id, { ...doing, ...over });
    expect(ids([t("undated", { priority: "high" }), t("later", { due: "2026-11-09", priority: "high" }), t("sooner", { due: "2026-11-08" })])).toEqual(["sooner", "later", "undated"]);
    expect(ids([t("low", { priority: "low" }), t("high", { priority: "high" }), t("medium", { priority: "medium" })])).toEqual(["high", "medium", "low"]);
    expect(ids([t("1", { title: "b" }), t("3", { title: "a" }), t("2", { title: "a" })])).toEqual(["2", "3", "1"]);
  });

  it("orders an all-day task before a timed one on the same day, as the cards do", () => {
    const tasks = [task("timed", { due: "2026-11-07T18:00", priority: "high" }), task("allDay", { due: "2026-11-07" })];
    expect(run(tasks)).toEqual(["allDay: Due today", "timed: Due today"]);
  });

  it("reads a repeating task by its current occurrence, whatever it has completed", () => {
    const repeat: Task["repeat"] = { start: "2026-09-05", skipped: [], repeat: { frequency: "weekly", interval: 1, weekdays: [], end: { type: "never" } } };
    expect(run([task("weekly", { due: "2026-11-07", repeat, completions: ["2026-10-31T09:00:00.000Z"] })])).toEqual(["weekly: Due today"]);
  });

  it("says Due today, not Next, for a followed project's task due today", () => {
    expect(run([inOrbyn("a", { due: "2026-11-07" })])).toEqual(["a: Due today"]);
  });

  it("treats a missing or unknown status as to do", () => {
    const due = "2026-11-07";
    expect(run([task("none", { due }), task("null", { due, status: null }), task("odd", { due, status: "waiting" })])).toEqual(["none: Due today", "null: Due today", "odd: Due today"]);
  });

  it("chooses a project's next task by priority when the due dates are equal", () => {
    expect(run([inOrbyn("a", { priority: "low" }), inOrbyn("b", { priority: "high" })])).toEqual(["b: Next in Orbyn"]);
  });

  it("turns Due today into Late at midnight", () => {
    const tasks = [task("a", { due: "2026-11-07" })];
    expect(run(tasks, [], new Date(2026, 10, 7, 23, 59))).toEqual(["a: Due today"]);
    expect(run(tasks, [], new Date(2026, 10, 8, 0, 0))).toEqual(["a: Late"]);
  });
});
