import { expect, it } from "vitest";
import { activityOf } from "./activity";
import type { WorkItem } from "./engineeringWork";

it("groups linked work", () => {
  const review: WorkItem = { key: "pull:1", projectId: "p", kind: "pull", number: 1, title: "Review changes",
    url: null, mergedAt: null, state: "needs_you", updatedAt: "2026-12-29T16:00:00+11:00" };
  const failed: WorkItem = { ...review, key: "pull:2", projectId: "other", state: "failed", updatedAt: "2026-12-29T06:00:00Z" };
  const running: WorkItem = { ...review, key: "pull:3", state: "running" };
  const links = { projects: { p: "project" }, items: { "pull:2": "task" }, applied: [] };
  expect(activityOf([review, failed, running, { ...review, key: "pull:4", state: "merged" },
    { ...failed, key: "pull:5" }], links)).toEqual({ needsYou: [failed, review], running: [running] });
});
