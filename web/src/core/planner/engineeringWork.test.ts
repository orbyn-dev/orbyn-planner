import { describe, expect, it } from "vitest";
import { buildLedger, closeDay, recordDay, weekOf } from "./dayLedger";
import { newSeries } from "./repeat";
import { mergesToApply, parseSnapshot, unplannedWork } from "./engineeringWork";
import type { Task } from "./types";

const day = "2026-12-29";
const now = new Date(2026, 11, 29, 16, 40);
const at = now.toISOString();
const item = { key: "pull:a/b#251", project_id: "p1", kind: "pull", title: "Today project cards",
  state: "merged", number: 251, url: "https://github.com/a/b/pull/251", updated_at: at, merged_at: at };
const raw = { version: 1, generated_at: at, truncated: false, projects: [{ id: "p1", name: "Planner" }], items: [item] };
const links = { projects: { p1: "p" }, items: { [item.key]: "5" }, applied: [] };
const tasks: Task[] = Array.from({ length: 8 }, (_, i) => ({
  id: String(i), title: String(i), notes: "", listId: "l", due: day, priority: "none", done: i < 5, completedAt: i < 5 ? at : null,
  deletedAt: null, checklist: [], tags: [], projectId: "p", sectionId: null, repeat: null, reminder: null,
  completions: [], overrideOf: null, createdAt: at, updatedAt: at,
}));

describe("Engineering work", () => {
  it("ticks a task when its pull request merges", () => {
    expect(mergesToApply(links, parseSnapshot(raw)!, tasks)).toEqual([{ taskId: "5", key: item.key }]);
  });
  it("does not tick it again after it is reopened", () => {
    expect(mergesToApply({ ...links, applied: [item.key] }, parseSnapshot(raw)!, tasks)).toEqual([]);
  });
  it("does not count a closed pull request as done", () => {
    const snapshot = parseSnapshot({ ...raw, items: [{ ...item, state: "closed", merged_at: null }] })!;
    expect(mergesToApply(links, snapshot, tasks)).toEqual([]);
  });
  it("does not tick a repeating task when a pull request merges", () => {
    const repeat = newSeries(day, { frequency: "daily", interval: 1, weekdays: [], end: { type: "never" } });
    expect(mergesToApply(links, parseSnapshot(raw)!, tasks.map(t => ({ ...t, repeat })))).toEqual([]);
  });
  it("keeps finished unplanned work out of the counts", () => {
    const record = recordDay(null, tasks, now);
    const tomorrow = new Date(2026, 11, 30);
    for (const truncated of [false, true]) {
      const snapshot = parseSnapshot({ ...raw, truncated, items: [item, ...[252, 253].map(number =>
        ({ ...item, number, key: "pull:a/b#" + number, updated_at: tomorrow.toISOString() }))] })!;
      expect(snapshot.truncated).toBe(truncated);
      expect(unplannedWork(links, snapshot, day)).toHaveLength(2);
      expect(unplannedWork(links, snapshot, "2026-12-30")).toHaveLength(0);
      expect(buildLedger(record, tasks, now)).toMatchObject({ planned: 8, done: 5, left: 3 });
      const next = buildLedger(recordDay(null, tasks, tomorrow), tasks, tomorrow);
      const [, yesterday] = weekOf([closeDay(record, tasks)], next, tomorrow);
      expect(yesterday).toMatchObject({ planned: 8, done: 5 });
      expect(yesterday!.planned! - yesterday!.done!).toBe(3);
    }
  });
  it("refuses an unknown version", () => {
    expect(parseSnapshot({ ...raw, version: 2 })).toBeNull();
  });
  it("rejects malformed snapshots", () => {
    for (const items of [[item, item], Array(201).fill(item), ...[{ state: "other" }, { title: "x".repeat(4097) },
      { updated_at: "2026-02-30T10:00:00Z" }, { project_id: "missing" }].map(fields => [{ ...item, ...fields }])])
      expect(parseSnapshot({ ...raw, items })).toBeNull();
  });
  it("opens only https links", () => {
    expect(parseSnapshot(raw)!.items[0]!.url).toBe(item.url);
    for (const url of ["http://example.com", "javascript:alert(1)", "https://a:b@x.com"])
      expect(parseSnapshot({ ...raw, items: [{ ...item, url }] })!.items[0]!.url).toBeNull();
  });
});
