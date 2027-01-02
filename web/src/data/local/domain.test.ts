// @vitest-environment node
import "fake-indexeddb/auto";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LocalStore } from "./LocalStore";

const stores: LocalStore[] = [];
beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });
afterEach(() => { vi.restoreAllMocks(); for (const store of stores.splice(0)) store.close(); });
async function open() {
  const s = new LocalStore({ broadcast: false });
  stores.push(s);
  await s.ready;
  await s.flush();
  return s;
}
type Args = Record<string, unknown>;
function call(store: LocalStore, action: string, args: Args = {}) {
  return store.commands.dispatch({ version: 1, action, args, grant: "test", profile: "device" }, new AbortController().signal) as
    Promise<{ revision: string; task_id: string; entry_id: string; project_id: string; list_id: string; section_id: string; copy_id: string; tasks: Args[] }>;
}
const pair = (s: LocalStore, scope: Args = {}) => call(s, "pair", {
  lists: ["inbox"], calendars: [], write: true, expires: Date.now() + 60_000, ...scope,
});
async function args(s: LocalStore, fields: Args) {
  return { revision: (await call(s, "task.search")).revision, operation_id: crypto.randomUUID(), ...fields };
}
const edit = async (s: LocalStore, action: string, fields: Args) => call(s, action, await args(s, fields));
const denied = { code: "scope_denied" };

it("checks source, destination, current owner and both original lists on replay", async () => {
  const s = await open();
  const list = s.addList("B", "c2").id;
  const task_id = s.addTask({ title: "First" }).id;
  await pair(s);
  const move = await args(s, { task_id, changes: { list_id: list } });
  await expect(call(s, "task.edit", move)).rejects.toMatchObject(denied);
  await pair(s, { lists: ["inbox", list] });
  const receipt = await call(s, "task.edit", move);
  expect(await call(await open(), "task.edit", move)).toEqual(receipt);
  await pair(s, { lists: [list] });
  await expect(call(s, "task.edit", move)).rejects.toMatchObject(denied);
  const copy = await args(s, { task_id, list_id: list });
  await call(s, "task.duplicate", copy);
  const other = await open();
  other.updateTask(task_id, { listId: "inbox" });
  await other.flush();
  await expect(call(s, "task.duplicate", copy)).rejects.toMatchObject(denied);
  await expect(edit(s, "task.trash", { task_id })).rejects.toMatchObject(denied);
});

it("manages organization and filters by day, completion, list, project, tag and priority", async () => {
  const s = await open();
  const tag_id = s.addTag("Red", "c2").id;
  const task_id = s.addTask({ title: "First" }).id;
  await pair(s);
  await expect(edit(s, "project.save", { name: "Test", colour: "c2" })).rejects.toMatchObject(denied);
  await pair(s, { create: true, tags: [tag_id] });
  const { project_id } = await edit(s, "project.save", { name: "Test", colour: "c2" });
  const { list_id } = await edit(s, "list.save", { name: "Next", colour: "c3" });
  const { section_id } = await edit(s, "section.edit", { project_id, change: { kind: "add", name: "Now" } });
  const filter = { date: "2028-02-29", done: false, list_id, project_id, tag_id, priority: "high" };
  await edit(s, "task.edit", { task_id, changes: { title: "Renamed", list_id, notes: "Rich", priority: "high",
    due: "2028-02-29T10:00", placement: { project_id, section_id }, tags: [tag_id] } });
  expect((await call(s, "task.search", filter)).tasks).toMatchObject([{ task_id }]);
  for (const change of [{ date: "2028-02-28" }, { done: true }, { list_id: "inbox" }, { priority: "low" }])
    expect((await call(s, "task.search", { ...filter, ...change })).tasks).toEqual([]);
  expect((await open()).getState().tasks[0]).toMatchObject({ notes: "Rich", tags: [tag_id], sectionId: section_id });
  const remove = { project_id, change: { kind: "remove", section_id } };
  await pair(s, { projects: [project_id] });
  await expect(edit(s, "section.edit", remove)).rejects.toMatchObject(denied);
  expect((await open()).getState().projects[0]?.sections).toHaveLength(1);
  await pair(s, { projects: [project_id], lists: [list_id] });
  await edit(s, "section.edit", remove);
  expect((await open()).getState().tasks[0]?.sectionId).toBeNull();
  await expect(call(s, "task.search", filter)).rejects.toMatchObject(denied);
});

it("edits stable checklist IDs, rejects stale mutations and restores trash after restart", async () => {
  const s = await open();
  const task_id = s.addTask({ title: "Next" }).id;
  await pair(s);
  const change = (change: Args) => edit(s, "checklist.change", { task_id, change });
  const first = await change({ kind: "add", title: "A" });
  const second = await change({ kind: "add", title: "B" });
  const stale = await args(s, { task_id });
  await change({ kind: "move", entry_id: second.entry_id, before_id: first.entry_id });
  await expect(call(s, "task.trash", stale)).rejects.toMatchObject({ code: "stale_revision" });
  expect((await call(s, "task.get", { task_id }))).toMatchObject({ task: { checklist: [{ title: "B" }, { title: "A" }] } });
  await change({ kind: "remove", entry_id: first.entry_id });
  for (const done of [true, false]) {
    await edit(s, "task.complete", { task_id, done });
    expect(s.getState().tasks[0]?.done).toBe(done);
  }
  const trash = await args(s, { task_id });
  const receipt = await call(s, "task.trash", trash);
  expect(await call(await open(), "task.trash", trash)).toEqual(receipt);
  await expect(call(s, "task.get", { task_id })).rejects.toMatchObject(denied);
  await edit(s, "task.restore", { task_id });
  expect((await open()).getState().tasks[0]?.checklist).toMatchObject([{ id: second.entry_id }]);
});

it("rolls back the master, occurrence, outbox and receipt on a late abort and preserves unknown fields", async () => {
  const s = await open();
  const task_id = s.addTask({ title: "Series", due: "2028-01-31", checklist: [{ id: "step", title: "Keep", order: "V", done: true }],
    repeat: { frequency: "monthly", weekdays: [], interval: 1, end: { type: "never" } } }).id;
  await s.flush();
  await s.applyRemote([{ type: "task", id: task_id, fields: { future: { nested: 7 }, "repeat.skip.2028-03-31": true,
    repeat: { start: "2028-01-31", repeat: s.getState().tasks[0]!.repeat!.repeat, extension: "keep" },
    checklist: [{ id: "step", title: "Keep", order: "V", done: true, future: 3 }] } }]);
  await pair(s);
  const before = await s.prepareSync();
  const op = await args(s, { task_id, scope: "occurrence", due: "2028-02-01" });
  const add = IDBObjectStore.prototype.add;
  const spy = vi.spyOn(IDBObjectStore.prototype, "add").mockImplementation(function (this: IDBObjectStore, value, key) {
    const result = add.call(this, value, key);
    if (this.name === "commands") this.transaction.abort();
    return result;
  });
  await expect(call(s, "task.repeat", op)).rejects.toMatchObject({ code: "persistence_failed" });
  spy.mockRestore();
  const b = await open();
  expect(b.getState().tasks).toEqual(before.tasks);
  expect(b.getState().outbox).toEqual(before.outbox);
  const receipt = await call(b, "task.repeat", op);
  const c = await open();
  expect(await call(c, "task.repeat", op)).toEqual(receipt);
  expect(c.getState().tasks).toHaveLength(2);
  expect(c.getState().tasks.find(t => t.id === task_id)).toMatchObject({ due: "2028-05-31", future: { nested: 7 },
    repeat: { extension: "keep", skipped: ["2028-01-31", "2028-03-31"] }, checklist: [{ future: 3 }] });
  expect(c.getState().outbox.find(o => o.id === task_id)?.changedFields).toMatchObject({ "repeat.skip.2028-01-31": true });
  await expect(call(c, "task.repeat", { ...op, due: "2028-02-02" })).rejects.toMatchObject({ code: "operation_conflict" });
});

it("keeps the original list fence for reminder retries and denies out-of-scope series cascades", async () => {
  const s = await open();
  const list = s.addList("Second", "c3").id;
  const task_id = s.addTask({ title: "Parent", due: "2028-01-01", repeat: { frequency: "daily", interval: 1, weekdays: [], end: { type: "never" } } }).id;
  await pair(s);
  const reminder = await args(s, { task_id, reminder: 10 });
  await call(s, "reminder.set", reminder);
  const copy = await edit(s, "task.repeat", { task_id, scope: "occurrence", due: "2028-01-03" });
  const b = await open();
  b.updateTask(copy.copy_id, { listId: list });
  await b.flush();
  await expect(edit(s, "task.repeat", { task_id, scope: "series", due: "2028-01-05" })).rejects.toMatchObject(denied);
  await expect(edit(s, "task.trash", { task_id })).rejects.toMatchObject(denied);
  expect((await s.commands.get("device", task_id)).task.due).toBe("2028-01-02");
  b.updateTask(task_id, { listId: list });
  await b.flush();
  await pair(s, { lists: [list] });
  await expect(call(s, "reminder.set", reminder)).rejects.toMatchObject(denied);
});

it("binds both projects on replay, protects the inbox and edits ordered sections", async () => {
  const s = await open();
  const a = s.addProject({ name: "A", colour: "c1" }).id;
  const b = s.addProject({ name: "B", colour: "c2" }).id;
  const task_id = s.addTask({ title: "X", projectId: a }).id;
  await pair(s, { projects: [a] });
  await expect(edit(s, "list.save", { list_id: "inbox", name: "No" })).rejects.toMatchObject(denied);
  const op = await args(s, { task_id, changes: { placement: { project_id: b } } });
  await expect(call(s, "task.edit", op)).rejects.toMatchObject(denied);
  await pair(s, { projects: [a, b] });
  await call(s, "task.edit", op);
  await pair(s, { projects: [b] });
  await expect(call(s, "task.edit", op)).rejects.toMatchObject(denied);
  const section = (change: Args) => edit(s, "section.edit", { project_id: b, change });
  const first = await section({ kind: "add", name: "First" });
  const second = await section({ kind: "add", name: "Second" });
  await section({ kind: "rename", section_id: first.section_id, name: "Later" });
  await section({ kind: "move", section_id: second.section_id, before_id: first.section_id });
  await edit(s, "project.save", { project_id: b, archived: true, goal: "2029-01-01" });
  expect(await call(s, "organization.get")).toMatchObject({ projects: [{ archived: true, sections: [{ name: "Second" }, { name: "Later" }] }] });
});

it("uses current occurrence, following and series rules, with atomic override movement", async () => {
  const s = await open();
  const task_id = s.addTask({ title: "Daily", due: "2028-02-27" }).id;
  await pair(s);
  const repeat = (scope: string, change: Args) => edit(s, "task.repeat", { task_id, scope, ...change });
  const rule = { frequency: "daily", weekdays: [], interval: 1, end: { type: "count", value: 5 } };
  await repeat("series", { rule });
  await expect(repeat("occurrence", { rule })).rejects.toMatchObject({ code: "invalid_input" });
  const { copy_id } = await repeat("occurrence", { due: "2028-03-10" });
  expect(s.getState().tasks.find(t => t.id === task_id)?.due).toBe("2028-02-28");
  await repeat("series", { due: "2028-02-29" });
  expect(s.getState().tasks.find(t => t.id === copy_id)?.due).toBe("2028-03-11");
  await repeat("following", { due: "2028-03-01" });
  expect(s.getState().tasks.find(t => t.id === task_id)?.repeat?.repeat.end).toEqual({ type: "count", value: 4 });
  await edit(s, "task.complete", { task_id, done: true });
  expect(s.getState().tasks.find(t => t.id === task_id)?.due).toBe("2028-03-02");
  await repeat("series", { stop: true });
  expect((await open()).getState().tasks.find(t => t.id === task_id)?.repeat).toBeNull();
});

it("refuses a repeat rule that skips the task's own due date", async () => {
  const s = await open();
  const task_id = s.addTask({ title: "Monday", due: "2028-01-03" }).id;
  await pair(s);
  const weekly = (day: string) => ({ frequency: "weekly", interval: 1, weekdays: [day], end: { type: "never" } });
  const repeat = (scope: string, change: Args) => edit(s, "task.repeat", { task_id, scope, ...change });
  await expect(repeat("series", { rule: weekly("tue") })).rejects.toMatchObject({ code: "invalid_input" });
  expect(s.getState().tasks.find(t => t.id === task_id)).toMatchObject({ due: "2028-01-03", repeat: null });
  await repeat("series", { rule: weekly("mon") });
  await expect(repeat("following", { rule: weekly("tue") })).rejects.toMatchObject({ code: "invalid_input" });
  await repeat("following", { due: "2028-01-04", rule: weekly("tue") });
  await repeat("occurrence", { due: "2028-01-05" });
  expect(s.getState().tasks.find(t => t.id === task_id)?.due).toBe("2028-01-11");
});

it("rejects moving an advanced series past its end without replacing the rule", async () => {
  const s = await open();
  const task_id = s.addTask({ title: "Two days", due: "2028-01-03" }).id;
  await pair(s);
  const rule = { frequency: "daily", interval: 1, weekdays: [], end: { type: "until", value: "2028-01-04" } };
  await edit(s, "task.repeat", { task_id, scope: "series", rule });
  await edit(s, "task.complete", { task_id, done: true });
  await expect(edit(s, "task.repeat", { task_id, scope: "series", due: "2028-01-05" }))
    .rejects.toMatchObject({ code: "invalid_input" });
  expect(s.getState().tasks.find(t => t.id === task_id)?.due).toBe("2028-01-04");
  await edit(s, "task.repeat", { task_id, scope: "occurrence", due: "2028-01-05" });
});
