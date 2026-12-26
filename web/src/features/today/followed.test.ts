import { describe, expect, it } from "vitest";
import type { Project } from "../../core/planner/types";
import { followedProjects } from "./followed";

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
