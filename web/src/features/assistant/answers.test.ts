import { describe, expect, it } from "vitest";
import { buildLedger, recordDay } from "../../core/planner/dayLedger";
import type { Occurrence } from "../../core/planner/occurrences";
import type { Task } from "../../core/planner/types";
import { answerFocus, answerProgress, readIntent, UNKNOWN_ANSWER } from "./index";

const day = "2026-12-29";
const now = new Date(2026, 11, 29, 16, 40);
const stamp = now.toISOString();
const task = (id: string, over: Partial<Task> = {}): Task => ({
  id, title: id, notes: "", listId: "l", due: day, priority: "none", done: false, completedAt: null,
  deletedAt: null, checklist: [], tags: [], projectId: null, sectionId: null, repeat: null, reminder: null,
  completions: [], overrideOf: null, createdAt: stamp, updatedAt: stamp, ...over,
});
const ledger = (tasks: Task[]) => buildLedger(recordDay(null, tasks, now), tasks, now);
const done = { done: true, completedAt: stamp };

function event(start: string, end: string, allDay = false): Occurrence {
  const times = { start, end, allDay };
  return {
    date: day, ...times,
    event: {
      ...times, id: start, title: "Meeting", calendarId: "c", place: "", notes: "", people: [], reminder: null,
      repeat: null, zone: null, overrideOf: null, readOnly: false, deletedAt: null, createdAt: stamp, updatedAt: stamp,
    },
  };
}

describe("answers", () => {
  it("offers four answerable starter prompts for an unknown request", () => {
    expect(UNKNOWN_ANSWER.text).toBe("I can’t answer that yet. Try one of these.");
    expect(UNKNOWN_ANSWER.prompts.map((prompt) => readIntent(prompt, now, "mon").kind))
      .toEqual(["focus", "plan", "progress", "review"]);
  });

  it("takes events out of the free time", () => {
    const events = [event("2026-12-29T17:30", "2026-12-29T18:00")];
    expect(answerFocus(ledger([]), events, "18:00", now).minutesFree).toBe(50);
    expect(answerFocus(ledger([]), events, null, now).minutesFree).toBeNull();
  });

  it("counts overlapping events once", () => {
    const events = [
      event("2026-12-29T17:20", "2026-12-29T18:00"),
      event("2026-12-29T17:00", "2026-12-29T17:40"),
      event(day, "2026-12-30", true),
    ];
    expect(answerFocus(ledger([]), events, "18:00", now).minutesFree).toBe(20);
  });

  it("clips events to the overnight window", () => {
    const events = [event("2026-12-29T18:00", "2026-12-30T06:30")];
    const evening = new Date(2026, 11, 29, 19);
    expect(answerFocus(ledger([]), [], "06:00", evening).minutesFree).toBe(660);
    expect(answerFocus(ledger([]), events, "06:00", evening).minutesFree).toBe(0);
  });

  it("splits open work strictly before the limit and puts blocked tasks last", () => {
    const today = ledger([
      task("blocked", { due: day + "T17:00", status: "blocked" }),
      task("ready", { due: day + "T17:30" }),
      task("later", { due: day + "T18:00" }),
      task("untimed"),
      task("finished", done),
    ]);
    const result = answerFocus(today, [], "18:00", now);
    expect(result.first.map((row) => row.taskId)).toEqual(["ready", "blocked"]);
    expect(result.canWait.map((row) => row.taskId)).toEqual(["later", "untimed"]);
  });

  it("the project split adds up to the day", () => {
    const today = ledger([
      task("1", { projectId: "a" }), task("2", { projectId: "a", ...done }),
      task("3", { projectId: "a", ...done }), task("4", { projectId: "a", ...done }),
      task("5", { projectId: "b" }), task("6", { projectId: "b", ...done }),
      task("7", { projectId: "c" }), task("8", done),
      task("extra", { due: null, ...done }),
    ]);
    expect(answerProgress(today)).toEqual({
      planned: 8, done: 5, left: 3,
      byProject: [
        { projectId: "a", planned: 4, done: 3 },
        { projectId: "b", planned: 2, done: 1 },
        { projectId: "c", planned: 1, done: 0 },
        { projectId: null, planned: 1, done: 1 },
      ],
    });
  });
});
