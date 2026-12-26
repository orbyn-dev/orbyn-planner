import { describe, expect, it } from "vitest";
import type { Project } from "../../core/planner/types";
import { followedProjects, goalDetail, goalLabel } from "./followed";

// Saturday 7 November 2026, 10:00.
const NOW = new Date(2026, 10, 7, 10, 0);
const project = (id: string, goal: string | null = null): Project => ({ id, name: id, colour: "c1", goal, sections: [], archived: false });
const [a, b, c, d] = [project("a"), project("b"), project("c"), project("d")] as const;
const ids = (projects: Project[]) => projects.map((p) => p.id);

describe("followedProjects", () => {
  it("without a choice, takes three goals in the next 30 days, nearest first", () => {
    const projects = [
      project("Too far", "2027-03-01"),
      project("Later", "2026-12-05"),
      project("Taxes", "2026-12-01"),
      project("Garden", "2026-11-20"),
      project("Spring launch", "2026-11-07"),
      project("Past", "2026-11-06"),
      project("No goal"),
      { ...project("Archived", "2026-11-08"), archived: true },
    ];
    expect(ids(followedProjects(projects, null, NOW))).toEqual(["Spring launch", "Garden", "Taxes"]);
  });

  it("without a choice, reads only the day of a goal at the 30-day edge", () => {
    const projects = [project("edge", "2026-12-07T18:00"), project("over", "2026-12-08")];
    expect(ids(followedProjects(projects, null, NOW))).toEqual(["edge"]);
  });

  it("keeps the chosen order", () => expect(ids(followedProjects([a, b, c], ["c", "a"], NOW))).toEqual(["c", "a"]));

  it("an empty choice stays empty", () => expect(followedProjects([a], [], NOW)).toEqual([]));

  it("hides archived and missing projects without falling back", () =>
    expect(followedProjects([{ ...a, archived: true }, project("b", "2026-11-08")], ["a", "gone"], NOW)).toEqual([]));

  it("returns each chosen project once, at most three", () =>
    expect(ids(followedProjects([a, b, c, d], ["gone", "b", "b", "a", "d", "c"], NOW))).toEqual(["b", "a", "d"]));
});

describe("goal dates and years", () => {
  it("adds the year to a date in another year, coming or past", () => {
    for (const label of [goalLabel, goalDetail]) {
      expect(label("2027-11-07", NOW)).toBe("goal 7 Nov 2027");
      expect(label("2025-11-07", NOW)).toBe("goal 7 Nov 2025");
      expect(label("2026-12-31", NOW)).toBe("goal 31 Dec");
    }
  });

  it("keeps the near words across New Year, and dates the year once a goal there is a date", () => {
    const eve = new Date(2026, 11, 31, 10, 0); // Thursday
    const newYear = new Date(2027, 0, 1, 10, 0);
    for (const label of [goalLabel, goalDetail]) {
      expect(label("2027-01-01", eve)).toBe("goal tomorrow");
      expect(label("2027-01-06", eve)).toBe("goal Wednesday");
      expect(label("2027-01-07", eve)).toBe("goal 7 Jan 2027");
    }
    expect(goalLabel("2026-12-31", newYear)).toBe("goal yesterday");
    expect(goalDetail("2026-12-31", newYear)).toBe("goal 31 Dec 2026");
  });
});
