// @vitest-environment node
import "fake-indexeddb/auto";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LocalStore } from "./LocalStore";
import { IdbPersistence } from "./persistence";

const stores: LocalStore[] = [];
beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });
afterEach(() => { vi.restoreAllMocks(); for (const s of stores.splice(0)) s.close(); });
async function open(dbName?: string) {
  const s = new LocalStore({ broadcast: false, dbName });
  stores.push(s);
  await s.ready;
  await s.flush();
  return s;
}
type Args = Record<string, unknown>;
type Reply = { revision: string; preview_id: string; expires: number; project_id: string; event_id: string; task_ids: string[]; event_ids: string[] };
const call = (s: LocalStore, action: string, args: Args = {}, grant = "g") =>
  s.commands.dispatch({ version: 1, grant, profile: "device", action, args }, new AbortController().signal) as Promise<Reply>;
const pair = (s: LocalStore, fields: Args = {}, grant = "g") => call(s, "pair", {
  lists: ["inbox"], calendars: ["personal"], calendar_access: true, create: true, write: true, expires: Date.now() + 3600000, ...fields,
}, grant);
const args = async (s: LocalStore, fields: Args) => ({
  revision: (await call(s, "organization.get")).revision, operation_id: crypto.randomUUID(), ...fields,
});
const event = { title: "Review", calendar_id: "personal", start: "2028-03-11T09:00", end: "2028-03-11T10:00", zone: "America/New_York" };
const rule = { frequency: "daily", interval: 1, weekdays: [], end: { type: "count", value: 8 } };
const create = async (s: LocalStore, fields: Args = {}) => call(s, "event.create", await args(s, { event: { ...event, ...fields } }));
const plan = { project: { name: "Launch", colour: "c1" },
  tasks: [{ title: "B", list_id: "inbox", checklist: [{ title: "One" }, { title: "Two" }] }, { title: "A", list_id: "inbox" }],
  blocks: [event] };
function apply(p: Reply, content: Args = plan) {
  return { operation_id: crypto.randomUUID(), revision: p.revision, preview_id: p.preview_id, plan: content, approved: true };
}
const denied = { code: "scope_denied" };

it("rejects oversized UTF-8 previews without replacing the last complete approval candidate", async () => {
  const s = await open();
  await pair(s);
  const approved = await call(s, "plan.preview", { plan });
  const large = { ...plan, tasks: [{ ...plan.tasks[0], notes: "\u20ac".repeat(90_000) }] };
  await expect(call(s, "plan.preview", { plan: large })).rejects.toMatchObject({ code: "message_too_large" });
  const receipt = await call(await open(), "plan.apply", apply(approved));
  expect(receipt.task_ids).toHaveLength(plan.tasks.length);
});

it("checks DST in the written zone, accepts inclusive all-day and floating events and rejects invalid exclusions", async () => {
  const s = await open();
  await pair(s);
  const gap = { start: "2028-03-12T02:30", end: "2028-03-12T03:45" };
  for (const fields of [gap, { zone: "Mars/City" }, { start: "2028-02-30T09:00" }, { end: event.start }])
    await expect(create(s, fields)).rejects.toMatchObject({ code: "invalid_date" });
  await create(s, { ...gap, zone: "UTC" });
  const floating = { ...event, start: "2028-01-01T10:00", end: "2028-01-01T11:00" };
  const { zone, ...local } = floating;
  expect(zone).toBe("America/New_York");
  await call(s, "event.create", await args(s, { event: local }));
  const day = { ...local, start: "2028-02-29", end: "2028-02-29" };
  await call(s, "event.create", await args(s, { event: day }));
  await expect(create(s, { rule, exclusions: ["2029-01-01"] })).rejects.toMatchObject({ code: "invalid_input" });
  expect((await open()).getState().events).toHaveLength(3);
});

it("moves an occurrence, shifts a series and reattaches later overrides on split, preserving rich fields and exclusions", async () => {
  const s = await open();
  await pair(s);
  const { event_id } = await create(s, { rule, exclusions: ["2028-03-16"], notes: "Keep" });
  await s.applyRemote([{ type: "event", id: event_id, fields: { future: { x: 2 }, profile: "Sam", colour: "c3",
    repeat: { start: "2028-03-11", repeat: rule, extension: { opaque: 1 } }, people: [{ name: "Guest", extra: true }] } }]);
  const move = async (scope: string, occurrence: string, date: string) => call(s, "event.reschedule", await args(s, {
    scope, event_id, occurrence, calendar_id: "personal", start: date + "T12:00", end: date + "T13:00",
  }));
  await expect(move("occurrence", "2028-03-16", "2028-03-18")).rejects.toMatchObject({ code: "invalid_input" });
  const one = await move("occurrence", "2028-03-15", "2028-03-20");
  await s.applyRemote([{ type: "event", id: one.event_id, fields: {
    overrideOf: { id: event_id, date: "2028-03-15", extension: "keep" },
  } }]);
  await move("series", "2028-03-12", "2028-03-13");
  const next = await move("following", "2028-03-14", "2028-03-15");
  const b = await open();
  const rows = b.getState().events;
  expect(rows).toHaveLength(3);
  for (const row of rows) expect(row).toMatchObject({ zone: event.zone, future: { x: 2 }, notes: "Keep", people: [{ extra: true }], profile: "Sam", colour: "c3" });
  for (const id of [event_id, next.event_id]) {
    expect(rows.find(e => e.id === id)?.repeat).toMatchObject({ extension: { opaque: 1 } });
  }
  expect(rows.find(e => e.id === one.event_id)).toMatchObject({ overrideOf: { id: next.event_id, date: "2028-03-17", extension: "keep" }, start: "2028-03-22T12:00" });
  expect(rows.find(e => e.id === next.event_id)?.repeat?.skipped).toEqual(["2028-03-17", "2028-03-18"]);
  expect(await call(b, "event.get", { event_id: next.event_id })).toMatchObject({ event: { zone: event.zone, start: "2028-03-15T12:00" } });
  await pair(b, { calendar_access: false });
  for (const row of rows) await expect(call(b, "event.get", { event_id: row.id })).rejects.toMatchObject(denied);
  await expect(move("series", "2028-03-12", "2028-03-13")).rejects.toMatchObject(denied);
});

it("rejects missing or read-only calendars, older grants, unauthorized moves, narrowed replay and concurrent ownership changes", async () => {
  const s = await open();
  const target = s.addCalendar("Other", "c2").id;
  const feed = s.addSubscription("Feed", "c1", "https://example.com/calendar").id;
  await pair(s, { calendar_access: false });
  await expect(create(s)).rejects.toMatchObject(denied);
  await pair(s);
  for (const calendar_id of ["missing", target, feed]) await expect(create(s, { calendar_id })).rejects.toMatchObject(denied);
  const { event_id } = await create(s);
  const get = { event_id };
  const op = await args(s, { event_id, calendar_id: target, scope: "series", start: event.start, end: event.end });
  await expect(call(s, "event.reschedule", op)).rejects.toMatchObject(denied);
  await pair(s, { calendars: ["personal", target] });
  const receipt = await call(s, "event.reschedule", op);
  expect(await call(await open(), "event.reschedule", op)).toEqual(receipt);
  await pair(s, { calendars: [target] });
  await expect(call(s, "event.reschedule", op)).rejects.toMatchObject(denied);
  const b = await open();
  await b.applyRemote([{ type: "calendar", id: target, fields: { kind: { type: "subscribed" } } }]);
  await expect(call(s, "event.get", get)).rejects.toMatchObject(denied);
  await expect(call(s, "event.reschedule", await args(s, { event_id, calendar_id: target, scope: "series", start: event.start, end: event.end }))).rejects.toMatchObject(denied);
  await expect(call(await open("orbyn-planner-account-other"), "event.get", get)).rejects.toMatchObject({ code: "wrong_profile" });
});

it("does not mutate a hidden override or disclose a read-only event", async () => {
  const s = await open();
  const other = s.addCalendar("Other", "c2").id;
  await pair(s, { calendars: ["personal", other] });
  const { event_id } = await create(s, { rule });
  const moved = await call(s, "event.reschedule", await args(s, {
    event_id, calendar_id: other, scope: "occurrence", occurrence: "2028-03-14",
    start: "2028-03-14T11:00", end: "2028-03-14T12:00",
  }));
  await pair(s);
  const fields = { event_id, calendar_id: "personal", scope: "series", occurrence: "2028-03-11",
    start: "2028-03-12T09:00", end: "2028-03-12T10:00" };
  await expect(call(s, "event.reschedule", await args(s, fields))).rejects.toMatchObject(denied);
  expect((await open()).getState().events.find(e => e.id === event_id)?.start).toBe(event.start);
  await expect(call(s, "event.get", { event_id: moved.event_id })).rejects.toMatchObject(denied);
  await s.applyRemote([{ type: "event", id: event_id, fields: { readOnly: true } }]);
  await expect(call(s, "event.get", { event_id })).rejects.toMatchObject(denied);
  await expect(call(s, "event.reschedule", await args(s, fields))).rejects.toMatchObject(denied);
});

it("rejects superseded previews and separate concurrent operation IDs, and rechecks ownership on retry", async () => {
  const s = await open();
  const hidden = s.addCalendar("Hidden", "c3").id;
  await pair(s, { write: false, create: false });
  await expect(call(s, "plan.preview", { plan })).rejects.toMatchObject(denied);
  await pair(s);
  const old = apply(await call(s, "plan.preview", { plan }));
  const current = await call(s, "plan.preview", { plan });
  await expect(call(s, "plan.apply", old)).rejects.toMatchObject({ code: "invalid_preview" });
  const b = await open();
  const requests = [apply(current), apply(current)];
  const results = await Promise.allSettled([call(s, "plan.apply", requests[0]), call(b, "plan.apply", requests[1])]);
  const index = results.findIndex(r => r.status === "fulfilled");
  expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
  expect(results[1 - index]).toMatchObject({ status: "rejected", reason: { code: "stale_revision" } });
  const c = await open();
  const events = c.getState().events;
  expect(events).toHaveLength(1);
  c.updateEvent(events[0]!.id, { calendarId: hidden });
  await c.flush();
  await expect(call(s, "plan.apply", requests[index])).rejects.toMatchObject(denied);
});

it("requires exact approval, content, grant, expiry and current revision", async () => {
  const s = await open();
  await pair(s);
  const preview = () => call(s, "plan.preview", { plan });
  await expect(call(s, "plan.preview", { plan: { ...plan, script: "run" } })).rejects.toMatchObject({ code: "invalid_input" });
  const p = await preview();
  const op = apply(p);
  expect(s.getState().tasks).toHaveLength(0);
  await expect(call(s, "plan.apply", { ...op, approved: false })).rejects.toMatchObject({ code: "approval_required" });
  await expect(call(s, "plan.apply", { ...op, plan: { ...plan, tasks: [...plan.tasks].reverse() } })).rejects.toMatchObject({ code: "invalid_preview" });
  const clock = vi.spyOn(Date, "now").mockReturnValue(p.expires + 1);
  await expect(call(s, "plan.apply", op)).rejects.toMatchObject({ code: "preview_expired" });
  clock.mockRestore();
  const stale = apply(await preview());
  const b = await open();
  b.addTask({ title: "Concurrent" });
  await b.flush();
  await expect(call(s, "plan.apply", stale)).rejects.toMatchObject({ code: "stale_revision" });
  const revoked = apply(await preview());
  await pair(s, {}, "new");
  await expect(call(s, "plan.apply", revoked, "new")).rejects.toMatchObject({ code: "invalid_preview" });
  expect((await open()).getState().projects).toHaveLength(0);
});

it("rolls back a late abort, commits exactly once under concurrent apply, and replays after reopen", async () => {
  const s = await open();
  await pair(s);
  const op = apply(await call(s, "plan.preview", { plan }));
  const db = new IdbPersistence();
  const before = await db.load();
  const add = IDBObjectStore.prototype.add;
  const spy = vi.spyOn(IDBObjectStore.prototype, "add").mockImplementation(function (this: IDBObjectStore, value, key) {
    const request = add.call(this, value, key);
    if (this.name === "commands") this.transaction.abort();
    return request;
  });
  await expect(call(s, "plan.apply", op)).rejects.toMatchObject({ code: "persistence_failed" });
  spy.mockRestore();
  expect(await db.load()).toEqual(before);
  const b = await open();
  const [one, two] = await Promise.all([call(s, "plan.apply", op), call(b, "plan.apply", op)]);
  expect(one).toEqual(two);
  const c = await open();
  expect(await call(c, "plan.apply", op)).toEqual(one);
  await expect(call(c, "plan.apply", { ...op, operation_id: crypto.randomUUID() })).rejects.toMatchObject({ code: "stale_revision" });
  expect(c.getState().projects).toHaveLength(1);
  expect(c.getState().events).toHaveLength(1);
  const ordered = [...c.getState().tasks].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  expect(ordered.map(t => t.id)).toEqual(one.task_ids);
  expect(ordered[0]?.checklist.map(i => i.title)).toEqual(["One", "Two"]);
  for (const id of [one.project_id, ...one.task_ids, ...one.event_ids]) expect(c.getState().outbox.some(e => e.id === id)).toBe(true);
  await pair(c, { calendars: [], projects: [one.project_id] });
  await expect(call(c, "plan.apply", op)).rejects.toMatchObject(denied);
  db.close();
});

it("supports existing granted projects, sections and lists without creation or calendar rights", async () => {
  const s = await open();
  const project_id = s.addProject({ name: "Existing", colour: "c2" }).id;
  const section_id = s.addSection(project_id, "Phase").id;
  const list_id = s.addList("Work", "c3").id;
  const content = { project: { project_id }, tasks: [{ list_id, section_id, title: "Check" }] };
  await pair(s, { create: false, calendars: [] });
  await expect(call(s, "plan.preview", { plan: content })).rejects.toMatchObject(denied);
  await pair(s, { create: false, calendars: [], lists: [list_id], projects: [project_id] });
  const p = await call(s, "plan.preview", { plan: content });
  await call(s, "plan.apply", apply(p, content));
  expect(s.getState().projects).toHaveLength(1);
  expect(s.getState().tasks[0]).toMatchObject({ projectId: project_id, sectionId: section_id, listId: list_id });
});
