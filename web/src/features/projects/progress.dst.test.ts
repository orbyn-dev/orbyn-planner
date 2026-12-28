// Progress has one point per local day, so the 25-hour day when New York's clocks go back
// (1 November 2026) must not repeat or drop one. The time zone is set for this whole file.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = "America/New_York";

import { describe, expect, it } from "vitest";
import type { Project, Task } from "../../core/planner/types";
import { projectProgress } from "./progress";

describe("project progress across a clock change (America/New_York)", () => {
  it("the zone is really New York in this file", () => {
    expect(new Date(2026, 9, 31, 12).getTimezoneOffset()).toBe(240);
    expect(new Date(2026, 10, 2, 12).getTimezoneOffset()).toBe(300);
  });

  it("has one point for each day from 30 October to 3 November", () => {
    const made = new Date(2026, 9, 30, 9).toISOString();
    const task: Task = {
      id: "t", title: "T", notes: "", listId: "l", due: null, priority: "none", done: false, completedAt: null,
      deletedAt: null, checklist: [], tags: [], projectId: "p", sectionId: null, repeat: null, reminder: null,
      completions: [], overrideOf: null, createdAt: made, updatedAt: made,
    };
    const project: Project = { id: "p", name: "P", colour: "c1", goal: null, sections: [], archived: false };
    const days = projectProgress([task], project, new Date(2026, 10, 3, 10))!.points.map((x) => x.day);
    expect(days).toEqual(["2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03"]);
  });
});
