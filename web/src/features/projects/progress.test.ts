import { describe, expect, it, vi } from "vitest";
import * as wall from "../../core/planner/wall";
import { newSeries, repeatEvery } from "../../core/planner/repeat";
import type { Project, Task } from "../../core/planner/types";
import { projectProgress, projectStatus } from "./progress";
import { projectStats } from "./stats";

const task = (patch: Partial<Task>): Task => ({
  id: "t", title: "T", notes: "", listId: "l", due: null, priority: "none", done: false, completedAt: null,
  deletedAt: null, checklist: [], tags: [], projectId: "p", sectionId: null, repeat: null, reminder: null,
  completions: [], overrideOf: null, createdAt: at(1), updatedAt: at(1), ...patch,
});

const NOW = new Date(2026, 10, 7, 10, 0);
const at = (day: number, hour = 9) => new Date(2026, 10, day, hour).toISOString();
const project = (goal: string | null): Project => ({ id: "p", name: "P", colour: "c1", goal, sections: [], archived: false });
/** `done` of `total` tasks made on 1 November and finished on the 5th. */
const some = (done: number, total: number, createdAt = at(1)) => Array.from({ length: total }, (_, i) =>
  task({ id: `${i}`, createdAt, done: i < done, completedAt: i < done ? at(5) : null }));
const SERIES = newSeries("2026-11-01", repeatEvery("daily"));

describe("projectProgress", () => {
  it("has no progress without tasks", () => expect(projectProgress([], project(null), NOW)).toBeNull());

  it("runs daily from the first task to today and ends on the Projects percentage", () => {
    const tasks = some(1, 3);
    const p = projectProgress(tasks, project("2026-11-11"), NOW)!;
    expect(p).toMatchObject({ start: "2026-11-01", end: "2026-11-11", goal: "2026-11-11", total: 3, pace: 60 });
    expect(p.points.map((x) => x.done)).toEqual([0, 0, 0, 0, 1, 1, 1]);
    expect(p.points.at(-1)!.percent).toBe(projectStats(tasks, "p").percent);
  });

  it("ignores deleted tasks and other projects", () => {
    const tasks = [task({ id: "a" }), task({ id: "b", deletedAt: at(2) }), task({ id: "c", projectId: "q" })];
    expect(projectProgress(tasks, project(null), NOW)!.total).toBe(1);
  });

  it("counts a late-night finish on the local day", () => {
    const p = projectProgress([task({ createdAt: at(1), done: true, completedAt: at(5, 23) })], project(null), NOW)!;
    expect(p.points.find((x) => x.day === "2026-11-04")!.done).toBe(0);
    expect(p.points.find((x) => x.day === "2026-11-05")!.done).toBe(1);
  });

  it("uses updatedAt when completedAt is missing, and today for a future date", () => {
    const p = projectProgress([
      task({ id: "a", createdAt: at(1), done: true, completedAt: null, updatedAt: at(3) }),
      task({ id: "b", createdAt: at(1), done: true, completedAt: at(20) }),
    ], project(null), NOW)!;
    expect(p.points.map((x) => x.done)).toEqual([0, 0, 1, 1, 1, 1, 2]);
  });

  it("ends on the Projects count for done dates before the start or unreadable", () => {
    const tasks = [
      task({ id: "a", done: true, completedAt: new Date(2026, 9, 1).toISOString() }),
      task({ id: "b", done: true, completedAt: "" }),
      task({ id: "c" }),
    ];
    const p = projectProgress(tasks, project(null), NOW)!;
    expect(p.points[0]!.done).toBe(1);
    expect(p.points.at(-1)).toMatchObject({ done: 2, percent: projectStats(tasks, "p").percent });
  });

  it("starts today when the only task was made in the future", () => {
    const p = projectProgress([task({ createdAt: at(20) })], project(null), NOW)!;
    expect(p).toMatchObject({ start: "2026-11-07", end: "2026-11-07" });
    expect(p.points).toEqual([{ day: "2026-11-07", done: 0, percent: 0 }]);
  });

  it("keeps the pace line of a passed goal, ending today at 100", () => {
    expect(projectProgress(some(1, 2), project("2026-11-04"), NOW)).toMatchObject({ goal: "2026-11-04", end: "2026-11-07", pace: 100 });
  });

  it("reads only the day of a goal", () => {
    expect(projectProgress(some(1, 2), project("2026-11-11T18:00"), NOW)).toMatchObject({ goal: "2026-11-11", end: "2026-11-11", pace: 60 });
  });

  it("draws no pace without a goal, or when the goal is on or before the start", () => {
    for (const goal of [null, "2026-11-01", "2026-10-20"]) {
      expect(projectProgress(some(1, 2), project(goal), NOW)).toMatchObject({ pace: null, goal: null, end: "2026-11-07" });
    }
  });

  it("counts an open repeating task as one open task", () => {
    const repeating = task({ createdAt: at(1), repeat: SERIES, completions: [at(2), at(3)] });
    expect(projectProgress([repeating], project(null), NOW)!.points.at(-1)).toMatchObject({ done: 0, percent: 0 });
  });
});

describe("projectStatus", () => {
  it.each([
    ["done", some(2, 2), "2026-11-01"],
    ["late", some(1, 2), "2026-11-06"],
    ["blocked", some(1, 2).map((t) => ({ ...t, status: "blocked" })), "2026-11-11"],
    ["behind", some(4, 10), "2026-11-11"],
    ["on_track", some(5, 10), "2026-11-11"], // exactly 10 points below 60
    [null, some(1, 2), null],
    [null, [], "2026-11-06"],
  ])("status %s", (status, tasks, goal) => expect(projectStatus(tasks as Task[], project(goal), NOW)).toBe(status));

  it("is not done when a rounded 100 percent still has an open task", () => {
    expect(projectStatus(some(199, 200), project(null), NOW)).toBeNull();
  });

  it("is not late on the goal day", () => {
    expect(projectStatus(some(2, 2).concat(task({ id: "open" })), project("2026-11-07"), NOW)).toBe("behind");
  });

  it("stays on track exactly 10 points below the pace when the percentages do not divide evenly", () => {
    // 39 of 100 days gone, 29 of 100 tasks done: 29 / 100 * 100 is 28.999999999999996.
    const tasks = some(29, 100, new Date(2026, 8, 29, 9).toISOString());
    expect(projectStatus(tasks, project("2027-01-07"), NOW)).toBe("on_track");
  });

  it("is not blocked while one open task is still unblocked", () => {
    const tasks = some(3, 5).map((t, i) => (i === 3 ? { ...t, status: "blocked" as const } : t));
    expect(projectStatus(tasks, project("2026-11-11"), NOW)).toBe("on_track");
  });

  it("is behind just over 10 points below the pace", () => {
    expect(projectStatus(some(49, 100), project("2026-11-11"), NOW)).toBe("behind"); // 11 points below 60
  });

  it("is blocked without a goal when every open task is blocked", () => {
    const tasks = some(1, 3).map((t) => ({ ...t, status: "blocked" as const }));
    expect(projectStatus(tasks, project(null), NOW)).toBe("blocked");
  });

  it.each(["2026-11-01", "2026-10-20"])("is late when the passed goal %s is on or before the start day", (goal) => {
    expect(projectStatus(some(1, 2), project(goal), NOW)).toBe("late");
  });
});

/**
 * Runs `work` and counts the items it walks in long lists, by array method or `for...of`.
 * Short lists are skipped, such as the parts of a date. A loop by index is not seen.
 */
function countVisits<T>(work: () => T): { result: T; visits: number } {
  const proto = Array.prototype as unknown as Record<PropertyKey, (...args: unknown[]) => unknown>;
  const names = ["filter", "map", "flatMap", "forEach", "reduce", "reduceRight", "some", "every", "find", "findIndex", "findLast", "findLastIndex", Symbol.iterator];
  const originals = names.map((name) => [name, proto[name]!] as const);
  let visits = 0;
  try {
    for (const [name, original] of originals) {
      proto[name] = function (this: unknown[]) {
        if (this.length >= 100) visits += this.length;
        // `arguments` rather than a rest parameter, so that counting never walks an array itself.
        // eslint-disable-next-line prefer-rest-params
        return Reflect.apply(original, this, arguments);
      };
    }
    return { result: work(), visits };
  } finally {
    for (let i = 0; i < originals.length; i += 1) proto[originals[i]![0]] = originals[i]![1];
  }
}

describe("project history work", () => {
  const longHistory = () => some(800, 1000, new Date(2025, 10, 1, 9).toISOString());

  it("does not rescan the full completion list once per day", () => {
    const tasks = longHistory();
    // Count visits rather than elapsed time: this must not depend on machine load.
    const { result: progress, visits } = countVisits(() => projectProgress(tasks, project(null), NOW));
    expect(progress!.points.at(-1)).toMatchObject({ done: 800, percent: 80 });
    expect(progress!.points.find((point) => point.day === "2026-11-04")?.done).toBe(0);
    expect(progress!.points.find((point) => point.day === "2026-11-05")?.done).toBe(800);
    // A few passes over the tasks are fine; one pass per day would be about 370.
    expect(visits).toBeGreaterThanOrEqual(tasks.length);
    expect(visits).toBeLessThanOrEqual(5 * tasks.length);
  });

  it("does not enumerate daily history to calculate today's status", () => {
    const advance = vi.spyOn(wall, "addWall");
    let status: ReturnType<typeof projectStatus>;
    let steps: number;
    try {
      status = projectStatus(longHistory(), project("2026-11-11"), NOW);
      steps = advance.mock.calls.length;
    } finally {
      advance.mockRestore();
    }
    expect(status).toBe("behind");
    expect(steps).toBe(0);
  });
});
