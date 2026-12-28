// @vitest-environment node
import "fake-indexeddb/auto";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LocalStore } from "./LocalStore";
import { IdbPersistence, MemoryPersistence } from "./persistence";

const stores: LocalStore[] = [];
beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const store of stores.splice(0)) store.close();
});

async function open(dbName?: string) {
  const store = new LocalStore({ dbName, broadcast: false });
  stores.push(store);
  await store.ready;
  await store.flush();
  return store;
}

const envelope = () => ({ version: 1 as const, profile_id: "device", operation_id: crypto.randomUUID() });
const create = () => ({
  ...envelope(), command: "task.create" as const,
  args: { title: "Prepare", list_id: "inbox", due: "2028-02-29", reminder: 0, checklist: [{ title: "A" }, { title: "B" }] },
});

async function rows(name: string) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("orbyn-planner");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<unknown[]>((resolve, reject) => {
      const request = db.transaction(name).objectStore(name).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

it("replays the original receipt after reopening and rejects changed arguments without a second write", async () => {
  const a = await open();
  const request = create();
  const result = await a.commands.execute(request);
  expect(result).toMatchObject({ local: "saved", sync: "unavailable", reminder: "pending_worker" });
  expect(a.getState().tasks[0]?.id).toBe(result.task_id);
  a.close();
  const b = await open();
  const db = new IdbPersistence();
  const before = await db.load();
  const { title, ...other } = request.args;
  expect(await b.commands.execute({ ...request, args: { ...other, title } })).toEqual(result);
  await expect(b.commands.execute({ ...request, args: { ...request.args, title: "Changed" } })).rejects.toMatchObject({ code: "operation_conflict" });
  expect(await db.load()).toEqual(before);
  db.close();
  expect(before.tasks).toHaveLength(1);
  expect(before.outbox.filter(e => e.type === "task")).toHaveLength(1);
  expect(await rows("commands")).toEqual([{ digest: expect.stringMatching(/^[a-f0-9]{64}$/), receipt: result }]);
  expect(await rows("taskIndex")).toMatchObject([{ id: result.task_id, due: "2028-02-29" }]);
  await b.acknowledge(before.outbox);
  expect(await b.commands.execute(request)).toEqual(result);
  expect(b.getState().outbox).toEqual([]);
});

it("fences confirmed bookings against other writers and keeps the original command receipt", async () => {
  const a = await open();
  const request = create();
  const receipt = await a.commands.execute(request);
  const b = await open();
  const block = { title: "Slot", start: "2028-03-03T10:00", end: "2028-03-03T11:00" };
  b.addTask({ title: "Concurrent" });
  await b.flush();
  const save = () => a.saveEvents(events => events.addEvent(block));
  await expect(save()).rejects.toThrow("changed");
  expect(a.getState().events).toEqual([]);
  expect(a.getState().outbox.some(entry => entry.type === "event")).toBe(false);

  a.addTask({ title: "Local" });
  const pending = save();
  expect(a.getState().events).toEqual([]);
  const saved = await pending;
  const reopened = await open();
  expect(reopened.getState().events).toMatchObject([{ id: saved.id, ...block }]);
  expect(await reopened.commands.execute(request)).toEqual(receipt);
  expect(await rows("commands")).toEqual([{ digest: expect.any(String), receipt }]);
});

it("serializes simultaneous duplicate creates and isolates account profiles", async () => {
  const a = await open();
  const b = await open();
  const request = create();
  const [first, second] = await Promise.all([a.commands.execute(request), b.commands.execute(request)]);
  expect(second).toEqual(first);
  const db = new IdbPersistence();
  expect((await db.load()).tasks).toHaveLength(1);
  db.close();
  const account = await open("orbyn-planner-account-alice");
  await expect(account.commands.execute(request)).rejects.toMatchObject({ code: "wrong_profile" });
  const own = await account.commands.execute({ ...request, profile_id: "alice" });
  expect(own.task_id).not.toBe(first.task_id);
  expect(own.sync).toBe("queued");
  await expect(account.commands.get("device", first.task_id)).rejects.toMatchObject({ code: "wrong_profile" });
});

it("does not report saved or leave any command effects if the final journal write aborts", async () => {
  const a = await open();
  const db = new IdbPersistence();
  const before = await db.load();
  const journal = await rows("journal");
  const request = create();
  const add = IDBObjectStore.prototype.add;
  const spy = vi.spyOn(IDBObjectStore.prototype, "add").mockImplementation(function (this: IDBObjectStore, value, key) {
    const result = add.call(this, value, key);
    if (this.name === "commands") this.transaction.abort();
    return result;
  });
  await expect(a.commands.execute(request)).rejects.toMatchObject({ code: "persistence_failed", local: "failed" });
  spy.mockRestore();
  expect(await db.load()).toEqual(before);
  expect(await rows("journal")).toEqual(journal);
  expect(await rows("commands")).toEqual([]);
  expect(await rows("taskIndex")).toEqual([]);
  expect(a.getState().tasks).toHaveLength(0);
  a.close();
  const b = await open();
  await expect(b.commands.execute(request)).resolves.toMatchObject({ local: "saved" });
  expect((await db.load()).tasks).toHaveLength(1);
  db.close();
});

it("merges stale UI and command completions by step id and rejects stale reminder revisions", async () => {
  const a = await open();
  const { task_id } = await a.commands.execute(create());
  const b = await open();
  const { task, revision } = await b.commands.get("device", task_id);
  const [left, right] = task.checklist;
  a.commands.ui.complete(task_id, left!.id, true);
  await a.flush();
  await b.commands.execute({ ...envelope(), command: "checklist.complete", args: { task_id, entry_id: right!.id, done: true } });
  const read = await a.commands.get("device", task_id);
  expect(read.task.checklist.map(step => step.done)).toEqual([true, true]);
  const update = { ...envelope(), command: "reminder.set" as const, revision, args: { task_id, reminder: 15 } };
  await expect(b.commands.execute(update)).rejects.toMatchObject({ code: "stale_revision" });
  const fresh = { ...update, revision: read.revision };
  const receipt = await b.commands.execute(fresh);
  expect(await b.commands.execute(fresh)).toEqual(receipt);
  expect((await a.commands.get("device", task_id)).task.reminder).toBe(15);
  // Now the UI is stale. Its edit must use the authoritative array too.
  a.commands.ui.complete(task_id, left!.id, false);
  await a.flush();
  const reopened = await b.commands.get("device", task_id);
  expect(reopened.task.checklist.map(step => step.done)).toEqual([false, true]);
  expect(reopened.task.reminder).toBe(15);
});

it("refuses volatile writes and invalid dates, offsets, step shapes and destinations", async () => {
  const memory = new LocalStore({ persistence: new MemoryPersistence({ volatile: true }), broadcast: false });
  stores.push(memory);
  await memory.ready;
  await expect(memory.commands.execute(create())).rejects.toMatchObject({ code: "unavailable" });
  const a = await open();
  for (const patch of [{ title: " " }, { due: "2026-02-30" }, { due: "2026-01-01T02:30Z" }, { due: "2026-01-01T24:00" },
    { reminder: -1 }, { reminder: 1.5 }, { reminder: 40321 }, { checklist: [{ title: "a", extra: true }] }, { list_id: "missing" }]) {
    await expect(a.commands.execute({ ...create(), args: { ...create().args, ...patch } })).rejects.toMatchObject({ code: "invalid_input" });
  }
  expect(a.getState().tasks).toEqual([]);
});

it("preserves opaque fields and recurrence data through entry and reminder edits, reopen and sync preparation", async () => {
  const a = await open();
  const tag = crypto.randomUUID();
  const seed = a.addTask({
    title: "Rich", projectId: "project", sectionId: "section", tags: [tag], due: "2028-02-29T18:00",
    repeat: { frequency: "daily", interval: 1, weekdays: [], end: { type: "never" } },
    checklist: [{ id: "one", order: "V", title: "A", done: false }],
  });
  await a.flush();
  await a.applyRemote([{ type: "task", id: seed.id, fields: {
    future: { nested: 7 }, "repeat.skip.2028-03-01": true, status: "future-status",
    checklist: [{ ...seed.checklist[0], extra: "keep" }],
  } }]);
  const { task: before } = await a.commands.get("device", seed.id);
  const completion = { ...envelope(), command: "checklist.complete" as const, args: { task_id: seed.id, entry_id: "one", done: true } };
  const saved = await a.commands.execute(completion);
  vi.stubGlobal("Notification", { permission: "denied" });
  const reminder = await a.commands.execute({ ...envelope(), command: "reminder.set", revision: saved.revision, args: { task_id: seed.id, reminder: 1440 } });
  expect(reminder.reminder).toBe("permission_blocked");
  a.close();
  const b = await open();
  expect(await b.commands.execute(completion)).toEqual(saved);
  const state = await b.prepareSync();
  const checklist = [{ ...before.checklist[0], done: true, extra: "keep" }];
  expect(state.tasks[0]).toEqual({ ...before, future: { nested: 7 }, checklist, reminder: 1440, updatedAt: expect.any(String) });
  expect(state.tasks[0]?.repeat?.skipped).toEqual(["2028-03-01"]);
  expect(state.outbox.find(e => e.id === seed.id)?.changedFields).toMatchObject({ checklist, reminder: 1440 });
});

it("rejects deleted tasks and missing entries without manufacturing a receipt", async () => {
  const a = await open();
  const { task_id } = await a.commands.execute(create());
  const b = await open();
  await expect(b.commands.execute({ ...envelope(), command: "checklist.complete", args: { task_id, entry_id: "missing", done: true } }))
    .rejects.toMatchObject({ code: "not_found" });
  const { task } = await b.commands.get("device", task_id);
  a.deleteTask(task_id);
  await a.flush();
  await expect(b.commands.execute({ ...envelope(), command: "checklist.complete", args: { task_id, entry_id: task.checklist[0]!.id, done: true } }))
    .rejects.toMatchObject({ code: "not_found" });
  await expect(b.commands.get("device", task_id)).rejects.toMatchObject({ code: "not_found" });
});

it("does not misreport an already committed command when a broadcast fails", async () => {
  const a = new LocalStore();
  stores.push(a);
  await a.ready;
  await a.flush();
  vi.spyOn(BroadcastChannel.prototype, "postMessage").mockImplementation(() => { throw new Error("offline"); });
  const request = create();
  const receipt = await a.commands.execute(request);
  expect(receipt.local).toBe("saved");
  expect(await a.commands.execute(request)).toEqual(receipt);
});
