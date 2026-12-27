// @vitest-environment node
import "fake-indexeddb/auto";
import { forceCloseDatabase, IDBDatabase, IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, it, vi } from "vitest";
import { createSyncRig, type SyncRig } from "../testing/syncRig";
import { LocalStore } from "../data/local/LocalStore";
import { accountDb } from "../data/local/planners";
import { createIdbKeyStore } from "../data/account/keyStore";
import { signedInBridge } from "../state/services/bridgeSession";
import { signOut } from "../state/services/flows";
import { createAuthServices, type AuthServices } from "../state/services/auth";
import { runCycle } from "../state/services/syncCycle";
import type { Binding } from "../state/services/ownerClient";
import { setCryptoLoader, resetCryptoLoad } from "../state/crypto";
import { registerAuthCrypto } from "../core/account/authCrypto";
import { loadRealAuthCrypto } from "../data/account/realCrypto";
import { bootOwner } from "./ownerRuntime";
import type { Invoke } from "./plannerBridge";

beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });

async function setup() {
  const rig = await createSyncRig({ durableFirst: true });
  const seed = new LocalStore({ dbName: accountDb(rig.a.session.accountId), broadcast: false });
  await seed.ready;
  seed.addTask({ title: "Unsent" });
  await seed.flush();
  seed.close();
  rig.a.store.close();
  return rig;
}

// Emulate only the label-routed native queues. Restart creates fresh services and
// reopens the actual key, mirror, receipt and planner stores.
function launch(r: SyncRig, prompt: (auth: AuthServices) => Promise<boolean> = async () => false, production = false, reminders?: (op: string, ticket?: string) => Promise<unknown>, login = false) {
  const auth = createAuthServices({ keys: createIdbKeyStore(), fetch: r.fetch, crypto: r.a.services.crypto,
    now: () => r.clock.now, baseUrl: "http://engine.test" });
  const lifetime = new AbortController();
  let binding: Binding | undefined;
  let receive: ((job: unknown) => void) | undefined;
  let answer: ((value: unknown) => void) | undefined;
  let editor: ((job: unknown) => void) | undefined;
  let frame: ((value: unknown) => void) | undefined;
  const invoke: Invoke = async (_, { message }) => {
    if (message.kind === "begin") return { version: 1, reminders: !!reminders, login };
    if (message.kind === "reminders") {
      const { op, ticket } = message.request as { op: string; ticket?: string };
      return reminders?.(op, ticket);
    }
    if (message.kind === "live") return true;
    if (message.kind === "next") return new Promise(resolve => { receive = resolve; });
    if (message.kind === "finish") { answer?.(message.result); return; }
    if (message.kind === "editor") {
      const req = message.request as { op: string; binding: Binding; result: { chunk: string } };
      if (req.op === "ready") binding = req.binding;
      if (req.op === "live") return true;
      if (req.op === "next") return new Promise(resolve => { editor = resolve; });
      if (req.op === "finish") frame?.(JSON.parse(req.result.chunk));
    }
  };
  const done = bootOwner(invoke, { request: (name, _, run) => run({ name }) }, lifetime.signal, production ? {} : {
    auth, prompt,
    sync: { delays: { debounceMs: 10, pollMs: 150, retryMs: [30, 80], socketMs: [100, 200] },
      socket: () => { throw new Error("No live socket in fixture"); } },
  });
  void done.catch(() => undefined);
  const ready = async () => {
    await vi.waitFor(() => expect(binding).toBeDefined(), { timeout: 2500 });
    return binding!;
  };
  return { auth, ready, done, prompt,
    async manage() {
      await vi.waitFor(() => expect(editor).toBeDefined());
      binding = undefined;
      const send = editor!;
      editor = undefined;
      send({ account: true });
    },
    async shutdown() {
      await vi.waitFor(() => expect(receive).toBeDefined());
      receive!({ shutdown: true });
      await done;
    },
    async stop() { lifetime.abort(); await done; },
    async call(action: string, args = {}, profile = r.a.session.accountId) {
      await vi.waitFor(() => expect(receive).toBeDefined());
      return new Promise<unknown>(resolve => {
        answer = resolve;
        const send = receive!;
        receive = undefined;
        send({ id: 1, call: { version: 1, action, args, grant: "fixture", profile } });
      });
    },
    async snapshot() {
      await vi.waitFor(() => expect(editor).toBeDefined());
      return new Promise<unknown>(resolve => {
        frame = resolve;
        const send = editor!;
        editor = undefined;
        send({ id: 1, binding, session: "fresh", body: { method: "snapshot" } });
      });
    },
  };
}

it("delivers a peer reminder while detached and retracts it after encrypted completion", async () => {
  const r = await setup();
  const sent: string[] = [];
  const cancelled: string[] = [];
  const task = r.b.store.addTask({ title: "Private peer", due: "2028-03-12", reminder: 0 });
  await runCycle(r.b.services, r.b.session, r.b.store);
  const clock = vi.spyOn(Date, "now").mockReturnValue(new Date(2028, 2, 12, 9, 2).getTime());
  vi.stubGlobal("localStorage", { getItem: () => JSON.stringify({ reminders: true }) });
  vi.stubGlobal("BroadcastChannel", undefined);
  const runtime = launch(r, undefined, false, async (op, ticket) => {
    if (op === "show") { sent.push(ticket!); return "accepted"; }
    if (op === "cancel") cancelled.push(ticket!);
    if (op === "pull") await new Promise(resolve => setTimeout(resolve, 40));
    return null;
  });
  try {
    await runtime.ready();
    await vi.waitFor(() => expect(sent).toHaveLength(1), { timeout: 4000 });
    r.b.store.setDone(task.id, true);
    await runCycle(r.b.services, r.b.session, r.b.store);
    await vi.waitFor(() => expect(cancelled).toEqual(sent), { timeout: 4000 });
    expect(sent).toHaveLength(1);
  } finally {
    await runtime.stop();
    clock.mockRestore();
    vi.unstubAllGlobals();
    r.b.store.close();
  }
}, 12000);

const scope = () => ({ lists: ["inbox"], calendars: [], expires: Date.now() + 60000, write: true });

it("drains a native disable request and keeps the offline receipt and queued edits", async () => {
  const r = await setup();
  r.network.down = true;
  let runtime = launch(r);
  try {
    await runtime.ready();
    await runtime.call("pair", scope());
    const request = { title: "Keep queued", list_id: "inbox", operation_id: crypto.randomUUID() };
    const receipt = await runtime.call("task.create", request);
    expect(receipt).toMatchObject({ sync: "queued", local: "saved" });
    await runtime.shutdown();
    runtime = launch(r);
    await runtime.ready();
    expect(await runtime.call("task.create", request)).toEqual(receipt);
    const snapshot = await runtime.snapshot() as { outbox: unknown[] };
    expect(snapshot.outbox.length).toBeGreaterThan(0);
  } finally { await runtime.stop(); r.b.store.close(); }
});

it("boots offline, retries a detached write across restart, reconnects and decrypts on the peer", async () => {
  const r = await setup();
  r.network.down = true;
  const transactions = vi.spyOn(IDBDatabase.prototype, "transaction");
  let runtime = launch(r);
  try {
    const first = await runtime.ready();
    expect(first.profile).toBe(r.a.session.accountId);
    expect(await runtime.call("pair", scope())).toMatchObject({ paired: true });
    const request = { title: "Detached", list_id: "inbox", operation_id: crypto.randomUUID() };
    const receipt = await runtime.call("task.create", request);
    expect(receipt).toMatchObject({ sync: "queued", local: "saved" });
    const planner = transactions.mock.contexts.find(db => db instanceof IDBDatabase && db.name === accountDb(first.profile));
    expect(planner).toBeDefined();
    forceCloseDatabase(planner as unknown as typeof IDBDatabase);
    await runtime.done;
    expect(runtime.auth.tokens.getSession()).toBeNull();
    expect(await r.a.keys.loadSession()).toMatchObject({ accountId: first.profile });
    runtime = launch(r);
    const second = await runtime.ready();
    expect(second.epoch).not.toBe(first.epoch);
    expect(second.generation).toBe(first.generation);
    expect(await runtime.call("task.create", request)).toEqual(receipt);
    r.network.loseAnswer = true;
    r.network.down = false;
    await vi.waitFor(async () => expect(await runtime.snapshot()).toMatchObject({ outbox: [] }), { timeout: 6000 });
    const snapshot = await runtime.snapshot();
    expect(JSON.stringify([second, receipt, snapshot])).not.toContain(r.a.session.token);
    await runCycle(r.b.services, r.b.session, r.b.store);
    expect(r.b.store.getState().tasks.map(t => t.title).sort()).toEqual(["Detached", "Unsent"]);
    r.engine.sessions.delete(r.a.session.token);
    await vi.waitFor(() => expect(runtime.auth.tokens.getSession()).toBeNull(), { timeout: 3000 });
    await runtime.done;
    expect(await r.a.keys.loadKeys()).toBeTruthy();
  } finally { transactions.mockRestore(); await runtime.stop(); r.b.store.close(); }
}, 15000);

it("uses the production owner auth factory with an existing sealed device and no injected sync controller", async () => {
  const r = await setup();
  // The production factory uses wall time. Keep the peer inside the engine's future-stamp window.
  r.clock.now = Date.now();
  vi.stubEnv("VITE_ENGINE_URL", "http://engine.test");
  vi.stubGlobal("fetch", r.fetch);
  vi.stubGlobal("WebSocket", class { constructor() { throw new Error("fixture"); } });
  setCryptoLoader(async () => r.a.services.crypto());
  const runtime = launch(r, undefined, true);
  try {
    expect((await runtime.ready()).profile).toBe(r.a.session.accountId);
    await vi.waitFor(async () => expect(await runtime.snapshot()).toMatchObject({ outbox: [] }), { timeout: 4000 });
    await runCycle(r.b.services, r.b.session, r.b.store);
    expect(r.b.store.getState().tasks).toMatchObject([{ title: "Unsent" }]);
  } finally {
    await runtime.stop();
    r.b.store.close();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    setCryptoLoader(loadRealAuthCrypto);
    resetCryptoLoad();
    registerAuthCrypto(null);
  }
}, 10000);

it("drains for account management, signs out and rebinds a different profile without adopting unsent rows", async () => {
  const r = await setup();
  r.network.down = true;
  const id = crypto.randomUUID();
  const next = new LocalStore({ dbName: accountDb(id), broadcast: false });
  await next.ready;
  await next.flush();
  next.close();
  let resume!: () => void;
  const proceed = new Promise<void>(resolve => { resume = resolve; });
  let signedOut = false;
  const runtime = launch(r, async auth => {
    await signOut(auth);
    signedOut = true;
    await proceed;
    const other = await createSyncRig({ durableFirst: true, accountId: id });
    other.a.store.close();
    other.b.store.close();
    await auth.tokens.load(auth.now());
    return true;
  });
  try {
    const first = await runtime.ready();
    await runtime.call("pair", scope());
    await runtime.manage();
    await vi.waitFor(() => expect(signedOut).toBe(true));
    expect(await runtime.call("task.search")).toEqual({ error: "unavailable" });
    resume();
    const second = await runtime.ready();
    expect(second.profile).toBe(id);
    expect(second.epoch).not.toBe(first.epoch);
    expect(await runtime.call("task.search")).toEqual({ error: "wrong_profile" });
    expect(await runtime.call("task.search", {}, id)).toEqual({ error: "grant_revoked" });
    expect(await runtime.snapshot()).toMatchObject({ tasks: [] });
    const previous = new LocalStore({ dbName: accountDb(first.profile), broadcast: false });
    await previous.ready;
    expect(previous.getState().tasks).toMatchObject([{ title: "Unsent" }]);
    expect(previous.pendingChanges()).toBeGreaterThan(0);
    previous.close();
  } finally { resume(); await runtime.stop(); r.b.store.close(); }
});

it("exits silently at login when the saved device needs approval", async () => {
  const r = await setup();
  await r.a.services.tokens.update({ deviceState: "pending" });
  const prompt = vi.fn(async () => false);
  const runtime = launch(r, prompt, false, undefined, true);
  try {
    await runtime.done;
    expect(prompt).not.toHaveBeenCalled();
    expect(await r.a.keys.loadSession()).toMatchObject({ deviceState: "pending" });
  } finally { await runtime.stop(); r.b.store.close(); }
});

it("requires approval before an owner or connector can open the saved pending device", async () => {
  const r = await setup();
  await r.a.services.tokens.update({ deviceState: "pending" });
  const prompt = vi.fn(async (auth: AuthServices) => {
    expect(auth.tokens.getSession()?.deviceState).toBe("pending");
    await auth.tokens.update({ deviceState: "trusted" });
    return true;
  });
  const runtime = launch(r, prompt);
  try {
    expect((await runtime.ready()).profile).toBe(r.a.session.accountId);
    expect(prompt).toHaveBeenCalledTimes(1);
  } finally { await runtime.stop(); r.b.store.close(); }
});

it("shares an ordinary desktop pairing with the first owner but fences a replacement login", async () => {
  const r = await setup();
  const profile = r.a.session.accountId;
  const open = async () => {
    const store = new LocalStore({ dbName: accountDb(profile), broadcast: false });
    await store.ready;
    return store;
  };
  let store = await open();
  const request = { version: 1 as const, profile, grant: "fixture", action: "task.search", args: {} };
  const signal = new AbortController().signal;
  try {
    const bridge = signedInBridge(store.commands, r.a.services);
    await bridge.dispatch({ ...request, action: "pair", args: scope() }, signal);
    expect(await bridge.dispatch(request, signal)).toMatchObject({ tasks: [{ title: "Unsent" }] });
    store.close();
    r.network.down = true;
    const runtime = launch(r);
    try {
      await runtime.ready();
      expect(await runtime.call("task.search")).toMatchObject({ tasks: [{ title: "Unsent" }] });
    } finally { await runtime.stop(); }
    store = await open();
    const stale = signedInBridge(store.commands, r.a.services);
    await r.a.services.tokens.set({ ...r.a.session, token: "replacement-fixture" });
    await expect(stale.dispatch(request, signal)).rejects.toMatchObject({ code: "grant_revoked" });
    const fresh = signedInBridge(store.commands, r.a.services);
    await expect(fresh.dispatch(request, signal)).rejects.toMatchObject({ code: "grant_revoked" });
    await fresh.dispatch({ ...request, grant: "new", action: "pair", args: scope() }, signal);
    expect(await fresh.dispatch({ ...request, grant: "new" }, signal)).toMatchObject({ tasks: [{ title: "Unsent" }] });
  } finally { store.close(); r.b.store.close(); }
});

it("expires offline access and requires fresh pairing after a new login to the same account", async () => {
  const r = await setup();
  r.network.down = true;
  await r.a.services.tokens.update({ expiresAt: new Date(r.clock.now + 60000).toISOString() });
  let runtime = launch(r);
  try {
    await runtime.ready();
    await runtime.call("pair", scope());
    r.clock.now += 90000;
    await runtime.done;
    expect(runtime.auth.tokens.getSession()).toBeNull();
    await vi.waitFor(async () => expect(await r.a.keys.loadSession()).toBeNull());
    await r.a.services.tokens.set({ ...r.a.session, token: "replacement-fixture" });
    runtime = launch(r);
    await runtime.ready();
    expect(await runtime.call("task.search")).toEqual({ error: "grant_revoked" });
  } finally { await runtime.stop(); r.b.store.close(); }
});

it("rejects swapped key identity, missing wrapping material and revoked devices before exposing any snapshot", async () => {
  const r = await setup();
  const identity = await r.a.keys.loadIdentity();
  await r.a.keys.saveIdentity({ ...identity!, deviceId: crypto.randomUUID() });
  await expect(launch(r).done).rejects.toMatchObject({ code: "unavailable" });
  await r.a.keys.saveIdentity(identity!);
  r.a.device.state = "pending";
  await expect(launch(r).done).rejects.toMatchObject({ code: "unavailable" });
  expect(await r.a.keys.loadSession()).toBeNull();
  await r.a.services.tokens.set(r.a.session);
  await r.a.keys.replaceDevice({ identity: identity!, keys: (await r.a.keys.loadKeys())!, wrapKey: null });
  await expect(launch(r).done).rejects.toMatchObject({ code: "unavailable" });
  expect(await r.a.keys.loadWrapKey()).toBeNull();
  r.b.store.close();
});
