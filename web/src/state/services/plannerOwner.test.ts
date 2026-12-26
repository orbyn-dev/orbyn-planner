// @vitest-environment node
import "fake-indexeddb/auto";
import { forceCloseDatabase, IDBDatabase, IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bootOwner } from "../../app/ownerRuntime";
import { createIdbKeyStore, KEY_DB_NAME } from "../../data/account/keyStore";
import { LocalStore } from "../../data/local/LocalStore";
import { accountDb } from "../../data/local/planners";
import { DEVICE_DB, PLANNER_DB_VERSION } from "../../data/local/persistence";
import { createSyncRig } from "../../testing/syncRig";
import { loginProof } from "./bridgeSession";
import { runCycle } from "./syncCycle";
import { startOwner, type Owner, type LeaseProvider } from "./plannerOwner";
import { connectEditor } from "./ownerClient";

let profile = "device";
const held = new Set<string>();
const locks: LeaseProvider = {
  async request(name, options, run) {
    expect(options).toEqual({ mode: "exclusive", ifAvailable: true });
    if (held.has(name)) return run(null);
    held.add(name);
    try { await run({ name }); }
    finally { held.delete(name); }
  },
};
const owners: Owner[] = [];
const clients: ReturnType<typeof connectEditor>[] = [];
function editor(owner: Owner) {
  const { port1, port2 } = new MessageChannel();
  owner.attach(port1);
  const client = connectEditor(port2, owner.binding);
  clients.push(client);
  return client;
}
async function launch(id = profile, loginBinding?: string) {
  const owner = await startOwner({ profile: id, identity: async () => profile, locks, loginBinding });
  owners.push(owner);
  return owner;
}
async function seed(id = profile) {
  const s = new LocalStore({ dbName: id === "device" ? DEVICE_DB : accountDb(id), broadcast: false });
  await s.ready;
  await s.flush();
  s.close();
}
beforeEach(() => { globalThis.indexedDB = new IDBFactory(); profile = "device"; });
afterEach(async () => {
  vi.restoreAllMocks();
  clients.splice(0).forEach(c => c.close());
  await Promise.all(owners.splice(0).map(o => o.stop()));
  expect(held.size).toBe(0);
});

const call = (action: string, args: Record<string, unknown> = {}) => ({
  action, args, version: 1 as const, grant: "fixture", profile,
});
const pair = (o: Owner) => o.dispatch(call("pair", {
  lists: ["inbox"], calendars: [], write: true, expires: Date.now() + 60_000,
}));
const create = () => call("task.create", { operation_id: crypto.randomUUID(), title: "While closed",
  list_id: "inbox", checklist: [{ title: "Check" }], due: "2028-02-29", reminder: 15 });

it("detaches the editor, creates and reads while closed and replays after losing the response and restarting", async () => {
  await seed();
  const host = await launch();
  await pair(host);
  const first = editor(host);
  await expect(launch()).rejects.toMatchObject({ code: "unavailable" });
  first.close();
  const request = create();
  const receipt = await host.dispatch(request) as { task_id: string };
  expect(await host.dispatch(call("task.get", { task_id: receipt.task_id }))).toMatchObject({ task: { title: "While closed" } });
  const second = editor(host);
  const { task } = await second.get(receipt.task_id);
  expect(task.reminder).toBe(15);
  await second.execute({ version: 1, profile_id: profile, operation_id: crypto.randomUUID(), command: "checklist.complete",
    args: { task_id: task.id, entry_id: task.checklist[0]!.id, done: true } });
  expect(await host.dispatch(request)).toEqual(receipt);
  await host.stop();
  await expect(host.dispatch(request)).rejects.toMatchObject({ code: "unavailable" });
  const restarted = await launch();
  expect(restarted.binding.epoch).not.toBe(host.binding.epoch);
  expect(await restarted.dispatch(request)).toEqual(receipt);
  expect(await restarted.dispatch(call("task.search"))).toMatchObject({ tasks: [{ task_id: task.id }] });
  expect((await editor(restarted).get(task.id)).task.checklist[0]?.done).toBe(true);
  for (const binding of [host.binding, { ...restarted.binding, generation: "other" }, { ...restarted.binding, version: 2 }]) {
    const { port1, port2 } = new MessageChannel();
    restarted.attach(port1);
    const stale = connectEditor(port2, binding);
    clients.push(stale);
    await expect(stale.get(task.id)).rejects.toMatchObject({ code: "unavailable" });
  }
});

it("fails closed on identity change, cancellation and stale protocol", async () => {
  await seed();
  const host = await launch();
  await pair(host);
  await expect(host.dispatch({ ...create(), version: 2 } as never)).rejects.toMatchObject({ code: "invalid_input" });
  await expect(host.dispatch(create(), AbortSignal.abort())).rejects.toMatchObject({ code: "cancelled" });
  profile = crypto.randomUUID();
  await expect(host.dispatch(create())).rejects.toMatchObject({ code: "wrong_profile" });
  profile = "device";
  await expect(host.dispatch(create())).rejects.toMatchObject({ code: "unavailable" });
  await host.stop();
  expect(await (await launch()).dispatch(call("task.search"))).toMatchObject({ tasks: [] });
});

it("refuses missing storage, version mismatches and unavailable locks without bootstrap or upgrade", async () => {
  await expect(launch()).rejects.toThrow();
  expect(await indexedDB.databases()).toEqual([]);
  const version = PLANNER_DB_VERSION - 1;
  await new Promise<void>(resolve => {
    const req = indexedDB.open(DEVICE_DB, version);
    req.onsuccess = () => { req.result.close(); resolve(); };
  });
  await expect(launch()).rejects.toThrow();
  expect(await indexedDB.databases()).toEqual([{ name: DEVICE_DB, version }]);
  await expect(startOwner({ profile, identity: async () => profile, locks: undefined })).rejects.toThrow();
});

it("recovers a committed command after an unexpected database close", async () => {
  await seed();
  const tx = vi.spyOn(IDBDatabase.prototype, "transaction");
  const host = await launch();
  await pair(host);
  const createOnce = create();
  const saved = await host.dispatch(createOnce);
  const db = tx.mock.contexts.at(-1)!;
  // fake-indexeddb declares its constructor here, but the helper closes an instance.
  forceCloseDatabase(db as unknown as typeof IDBDatabase);
  await vi.waitFor(() => expect(host.signal.aborted).toBe(true));
  await host.stop();
  const reopened = await launch();
  expect(await reopened.dispatch(createOnce)).toEqual(saved);
  expect(await reopened.dispatch(call("task.search"))).toMatchObject({ tasks: [{ title: "While closed" }] });
});

it("rejects a generation change inside the transaction before an editor can commit", async () => {
  await seed();
  const owner = await launch();
  const client = editor(owner);
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.open(DEVICE_DB);
    req.onsuccess = () => {
      const tx = req.result.transaction("meta", "readwrite");
      const meta = tx.objectStore("meta");
      const stamp = meta.get("stamp");
      stamp.onsuccess = () => meta.put({ ...stamp.result, generation: crypto.randomUUID() }, "stamp");
      tx.oncomplete = () => { req.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  });
  await expect(client.execute({ version: 1, profile_id: profile, operation_id: crypto.randomUUID(),
    command: "task.create", args: { title: "Stale", list_id: "inbox" } })).rejects.toThrow();
  expect(owner.signal.aborted).toBe(true);
  await owner.stop();
  const next = await launch();
  await pair(next);
  expect(await next.dispatch(call("task.search"))).toMatchObject({ tasks: [] });
});

it("boots the separate native mailbox without an editor and releases its lease on transport failure", async () => {
  await seed();
  // Signed-out foreground boot creates an empty, current key database.
  expect(await createIdbKeyStore().loadSession()).toBeNull();
  const request = create();
  const jobs = [call("pair", { lists: ["inbox"], calendars: [], write: true, expires: Date.now() + 60_000 }),
    request, request, call("task.search")];
  const replies: unknown[] = [];
  const kinds: unknown[] = [];
  await bootOwner(async (name, { message }) => {
    expect(name).toBe("planner_bridge");
    kinds.push(message.kind);
    if (message.kind === "begin") return { version: 1 };
    if (message.kind === "editor") return new Promise(() => undefined);
    if (message.kind === "live") return true;
    if (message.kind === "next") {
      const job = jobs.shift();
      if (!job) throw new Error("Mailbox gone");
      return { id: replies.length + 1, call: job };
    }
    if (message.kind === "finish") replies.push(message.result);
  }, locks, new AbortController().signal);
  expect(kinds.at(-1)).toBe("stop");
  expect(replies).toMatchObject([{ paired: true }, { local: "saved" }, { local: "saved" }, { tasks: [{ title: "While closed" }] }]);
  expect(replies[1]).toEqual(replies[2]);
  const reopened = new LocalStore({ broadcast: false });
  await reopened.ready;
  expect(reopened.getState().tasks).toMatchObject([{ title: "While closed" }]);
  reopened.close();
});

it("refuses a current key database containing even one account record", async () => {
  await seed();
  await createIdbKeyStore().loadSession();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(KEY_DB_NAME);
    request.onsuccess = () => {
      const tx = request.result.transaction("identity", "readwrite");
      tx.objectStore("identity").put("fixture", "synthetic");
      tx.oncomplete = () => { request.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  });
  await expect(bootOwner(async () => ({ version: 1 }), locks, new AbortController().signal)).rejects.toThrow();
});

it("never opens a device fallback when account storage exists or native version disagrees", async () => {
  await seed();
  await expect(bootOwner(async () => ({ version: 2 }), locks, new AbortController().signal)).rejects.toThrow();
  await new Promise<void>(resolve => {
    const req = indexedDB.open(KEY_DB_NAME);
    req.onsuccess = () => { req.result.close(); resolve(); };
  });
  const invoke = vi.fn(async () => ({ version: 1 }));
  await expect(bootOwner(invoke, locks, new AbortController().signal)).rejects.toThrow();
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenLastCalledWith("planner_bridge", { message: { kind: "stop" } });
});

it("disables the host before draining sync and never runs queued work under a replacement lease", async () => {
  await seed();
  const host = await launch();
  await pair(host);
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const pass = host.sync(async (_, signal) => {
    entered();
    await blocked;
    expect(signal.aborted).toBe(true);
  });
  await started;
  const queued = host.dispatch(create());
  const stopped = host.stop();
  await expect(launch()).rejects.toMatchObject({ code: "unavailable" });
  const checks = Promise.all([expect(pass).rejects.toThrow(), expect(queued).rejects.toThrow()]);
  release();
  await checks;
  await stopped;
  const next = await launch();
  expect(await next.dispatch(call("task.search"))).toMatchObject({ tasks: [] });
});

it("keeps bridge scopes on the owner and accepts only profile-bound journal commands from the editor", async () => {
  await seed();
  const host = await launch();
  await pair(host);
  const client = editor(host);
  const request = create();
  await expect(client.execute({ ...request, profile_id: "device" } as never)).rejects.toMatchObject({ code: "invalid_input" });
  await expect(client.execute({ version: 1, command: "task.create", profile_id: crypto.randomUUID(),
    operation_id: crypto.randomUUID(), args: { list_id: "inbox", title: "Wrong" } })).rejects.toMatchObject({ code: "wrong_profile" });
  const saved = await host.dispatch(request) as { task_id: string };
  await host.dispatch(call("revoke"));
  await expect(host.dispatch(request)).rejects.toMatchObject({ code: "grant_revoked" });
  expect((await client.get(saved.task_id)).task.title).toBe("While closed");
});

it("syncs an account outbox with no editor attached, then reopens on the same generation", async () => {
  const r = await createSyncRig();
  profile = r.a.session.accountId;
  const binding = await loginProof(r.a.session);
  await seed();
  const host = await launch(profile, binding);
  await pair(host);
  const request = create();
  const receipt = await host.dispatch(request);
  r.network.down = true;
  const sync = () => host.sync((store, signal) => runCycle(r.a.services, r.a.session, store, undefined, signal));
  await expect(sync()).rejects.toThrow();
  r.network.down = false;
  await sync();
  await runCycle(r.b.services, r.b.session, r.b.store);
  expect(r.b.store.getState().tasks).toMatchObject([{ title: "While closed", reminder: 15 }]);
  await host.stop();
  const restarted = await launch(profile, binding);
  expect(restarted.binding.generation).toBe(host.binding.generation);
  expect(await restarted.dispatch(request)).toEqual(receipt);
  expect(await restarted.sync(async store => store.pendingChanges())).toBe(0);
  r.a.store.close();
  r.b.store.close();
});
