// @vitest-environment node
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mutation } from "./bridge";
import { LocalStore } from "./LocalStore";
import { mountPlannerBridge } from "../../app/plannerBridge";
import type { BridgeCall } from "../../core/planner/types";

const stores: LocalStore[] = [];
beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });
afterEach(() => {
  vi.restoreAllMocks();
  for (const store of stores.splice(0)) store.close();
});
async function open(dbName?: string) {
  const a = new LocalStore({ dbName, broadcast: false });
  stores.push(a);
  await a.ready;
  await a.flush();
  return a;
}
const envelope = (action: string, args: Record<string, unknown> = {}): BridgeCall => ({
  version: 1, profile: "device", grant: "disposable", action, args,
});
const pair = (write = true) => envelope("pair", { lists: ["inbox"], calendars: ["personal"], expires: Date.now() + 60_000, write });
const create = () => envelope("task.create", { operation_id: crypto.randomUUID(), title: "Release", list_id: "inbox",
  checklist: [{ title: "Review" }], reminder: 15, due: "2028-01-20" });
const run = (s: LocalStore, call: BridgeCall) => s.commands.dispatch(call, new AbortController().signal);

it.each(["task.create", "task.edit"])("binds %s retries to the original pairing after reopen", async action => {
  const s = await open();
  await run(s, pair());
  let op = create();
  if (action === "task.edit") {
    const { task_id, revision } = await run(s, op) as { task_id: string; revision: string };
    op = envelope(action, { task_id, revision, operation_id: crypto.randomUUID(), changes: { title: "Edited" } });
  }
  const receipt = await run(s, op);
  expect(await run(await open(), op)).toEqual(receipt);
  await run(s, envelope("revoke"));
  const replacement = { ...pair(), grant: "replacement" };
  await run(s, replacement);
  await expect(run(await open(), { ...op, grant: replacement.grant })).rejects.toMatchObject({ code: "scope_denied" });
});

it("isolates account grants across ordinary editor logins to the same profile", async () => {
  const profile = crypto.randomUUID();
  const db = "orbyn-planner-account-" + profile;
  const first = await open(db);
  const dispatch = (store: LocalStore, login: string, op: BridgeCall) =>
    store.commands.dispatch({ ...op, profile }, new AbortController().signal, login);
  await dispatch(first, "first-login", pair());
  const op = create();
  const receipt = await dispatch(first, "first-login", op);
  const reopened = await open(db);
  expect(await dispatch(reopened, "first-login", op)).toEqual(receipt);
  for (const request of [envelope("task.search"), op, create()]) {
    await expect(dispatch(reopened, "second-login", request)).rejects.toMatchObject({ code: "grant_revoked" });
  }
  await expect(run(reopened, { ...op, profile })).rejects.toMatchObject({ code: "grant_revoked" });
  expect((await dispatch(reopened, "first-login", envelope("task.search")) as { tasks: unknown[] }).tasks).toHaveLength(1);
});

it("does not expose local editor receipts to a paired caller", async () => {
  const s = await open();
  const op = create();
  await s.commands.execute(mutation(op));
  await run(s, pair());
  await expect(run(s, op)).rejects.toMatchObject({ code: "scope_denied" });
});

it("rejects unknown task inspection fields at execution", async () => {
  const s = await open();
  await run(s, pair());
  const { task_id } = await run(s, create()) as { task_id: string };
  await expect(run(s, envelope("task.get", { task_id, extra: true }))).rejects.toMatchObject({ code: "invalid_input" });
});

it("rechecks list ownership after a move in a different editor, including create replay", async () => {
  const s = await open();
  const hidden = s.addList("Private", "c1");
  await run(s, pair());
  const request = create();
  await expect(run(s, envelope("task.create", { ...request.args, due: "2025-02-29" }))).rejects.toMatchObject({ code: "invalid_date" });
  const receipt = await run(s, request) as { task_id: string };
  const task_id = receipt.task_id;
  const step = s.getState().tasks[0]!.checklist[0]!.id;
  const complete = envelope("checklist.complete", { task_id, entry_id: step, done: true, operation_id: crypto.randomUUID() });
  expect(await run(s, request)).toEqual(receipt);
  expect(await run(s, envelope("task.search", { query: "lease" }))).toMatchObject({ tasks: [{ task_id }] });
  const other = await open();
  other.updateTask(task_id, { listId: hidden.id });
  await other.flush();
  expect(s.getState().tasks[0]?.listId).toBe("inbox");
  for (const op of [request, complete, envelope("task.get", { task_id }), envelope("task.search", { list_id: hidden.id }),
    envelope("task.create", { ...create().args, list_id: hidden.id })])
    await expect(run(s, op)).rejects.toMatchObject({ code: "scope_denied" });
  expect(await run(s, envelope("task.search"))).toMatchObject({ tasks: [] });
  expect((await other.commands.get("device", task_id)).task.checklist[0]?.done).toBe(false);
});

it("enforces read-only access, calendar validation, profile, expiry, revocation and cancellation", async () => {
  const s = await open();
  const op = create();
  const subscription = s.addSubscription("Feed", "c1", "https://example.com/feed.ics");
  await expect(run(s, envelope("pair", { ...pair().args, calendars: [subscription.id] }))).rejects.toMatchObject({ code: "scope_denied" });
  await run(s, pair(false));
  await expect(run(s, op)).rejects.toMatchObject({ code: "scope_denied" });
  await expect(run(await open("orbyn-planner-account-other"), op)).rejects.toMatchObject({ code: "wrong_profile" });
  await run(s, pair());
  const controller = new AbortController();
  const pending = s.commands.dispatch(op, controller.signal);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ code: "cancelled" });
  expect(s.getState().tasks).toHaveLength(0);
  await run(s, op);
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 90_000);
  await expect(run(s, op)).rejects.toMatchObject({ code: "grant_expired" });
  clock.mockRestore();
  await run(await open(), envelope("revoke"));
  await expect(run(s, op)).rejects.toMatchObject({ code: "grant_revoked" });
  await expect(run(s, envelope("task.search"))).rejects.toMatchObject({ code: "grant_revoked" });
});

it("does not release search results when the grant expires during the cursor scan", async () => {
  const s = await open();
  await run(s, pair());
  await run(s, create());
  const advance = IDBCursor.prototype.continue;
  vi.spyOn(IDBCursor.prototype, "continue").mockImplementationOnce(function (this: IDBCursor, key) {
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 90_000);
    advance.call(this, key);
  });
  await expect(run(s, envelope("task.search"))).rejects.toMatchObject({ code: "grant_expired" });
});

it("fails closed when a grant belongs to an earlier database generation", async () => {
  const s = await open();
  await run(s, pair());
  const db = await new Promise<IDBDatabase>(resolve => {
    const req = indexedDB.open("orbyn-planner");
    req.onsuccess = () => resolve(req.result);
  });
  const tx = db.transaction("meta", "readwrite");
  tx.objectStore("meta").put({ generation: crypto.randomUUID(), revision: 100 }, "stamp");
  await new Promise<void>(resolve => { tx.oncomplete = () => resolve(); });
  db.close();
  for (const call of [create(), envelope("task.search")]) await expect(run(s, call)).rejects.toMatchObject({ code: "grant_revoked" });
});

it("routes the mounted mailbox through durable commands and stops on teardown", async () => {
  const s = await open();
  const jobs = [pair(), create(), envelope("task.search")];
  const responses: unknown[] = [];
  const stop = mountPlannerBridge(s.commands, { invoke: async (name, { message }) => {
    expect(name).toBe("planner_bridge");
    if (message.kind === "live") return true;
    if (message.kind === "next") {
      const call = jobs.shift();
      return call ? { id: responses.length + 1, call } : new Promise(() => undefined);
    }
    responses.push(message.result);
  } });
  await vi.waitFor(() => expect(responses).toHaveLength(3));
  stop?.();
  expect(responses).toMatchObject([{ paired: true }, { local: "saved" }, { tasks: [{ title: "Release" }] }]);
  expect((await open()).getState().tasks).toHaveLength(1);
});

it("continues after an idle poll but stops when the desktop mailbox is unavailable", async () => {
  const invoke = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(false)
    .mockRejectedValue(new Error("unexpected extra poll"));
  const dispatch = vi.fn();
  const failed = vi.fn();
  const stop = mountPlannerBridge({ dispatch }, { invoke }, failed);
  await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
  stop?.();
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(dispatch).not.toHaveBeenCalled();
});
