import { describe, expect, it, vi } from "vitest";
import { createMemoryKeyStore, emptySyncState } from "../../data/account/keyStore";
import { FakeAuthCrypto, fakeFreed } from "../../testing/FakeAuthCrypto";
import { createMockEngine } from "../../testing/MockEngine";
import { KeysForAnotherAccount, readProtection, scheduleDeletion, signIn, signOut, signUp } from "./flows";
import { resendKeysAfterApproval } from "./resendKeys";
import { createAuthServices } from "./auth";
import { concat, decodeBytes, encodeBytes, utf8, uuidBytes } from "../../lib/bytes";
import { fakeSignature } from "../../testing/fakeCrypto";
import { signedUp } from "../../testing/signedUp";

const crypto = new FakeAuthCrypto();
const SAM = { name: "Sam", email: "sam@example.com", password: "correct horse battery" };

describe("account entry waits for the shared crypto loader", () => {
  it.each([signIn, signUp])("does not use crypto or send requests until the module is ready", async (enter) => {
    const engine = createMockEngine();
    const keys = createMemoryKeyStore();
    let release!: () => void;
    let ready = false;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const services = createAuthServices({ keys, fetch: engine.fetch, baseUrl: "http://e.test", ensureCrypto: () => gate, crypto: () => { if (!ready) throw new Error("too early"); return crypto; }, wrapSecret: async () => new Uint8Array(32).fill(4) });
    const pending = enter(services, SAM).catch((error: unknown) => error);
    expect(engine.calls).toHaveLength(0);
    ready = true;
    release();
    const result = await pending;
    expect(engine.calls.length).toBeGreaterThan(0);
    if (typeof result === "object" && result && "cancel" in result && typeof result.cancel === "function") result.cancel();
  });

  it("does not start a stale sign-in after a sign-out during module loading", async () => {
    const engine = createMockEngine();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const services = createAuthServices({ keys: createMemoryKeyStore(), fetch: engine.fetch, baseUrl: "http://e.test", ensureCrypto: () => gate, crypto: () => crypto });
    const pending = signIn(services, SAM);
    await services.tokens.clear();
    release();
    await expect(pending).rejects.toMatchObject({ code: "session_changed" });
    expect(engine.calls).toHaveLength(0);
  });

  it.each([signIn, signUp])("does not send an account entry after its screen leaves during module loading", async (enter) => {
    const engine = createMockEngine();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const services = createAuthServices({ keys: createMemoryKeyStore(), fetch: engine.fetch, baseUrl: "http://e.test", ensureCrypto: () => gate, crypto: () => crypto });
    const controller = new AbortController();
    const pending = enter(services, SAM, controller.signal);
    controller.abort();
    release();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(engine.calls).toHaveLength(0);
  });
});

async function signedUpAndOut() {
  const engine = createMockEngine();
  const keys = createMemoryKeyStore();
  const wrap = new Uint8Array(32).fill(4);
  const services = createAuthServices({ fetch: engine.fetch, baseUrl: "http://e.test", keys, crypto: () => crypto, wrapSecret: async () => wrap.slice() });
  const first = await signedUp(engine, services, SAM);
  await keys.saveSnapshot(new Uint8Array([1, 2, 3])); // the engine's state, as an action would have left it
  await keys.clearSession();
  await services.tokens.clear();
  return { engine, keys, services, first };
}

describe("sign-in cancellation after crypto is ready", () => {
  it.each(["identity", "replacement"] as const)("finishes a consistent session when cancellation arrives after the %s binding commits", async (phase) => {
    const { engine, services, keys } = await signedUpAndOut();
    const input = phase === "replacement" ? { name: "Other", email: "other@example.com", password: SAM.password, replaceKeys: true } : SAM;
    if (phase === "replacement") {
      const other = createAuthServices({ keys: createMemoryKeyStore(), fetch: engine.fetch, baseUrl: "http://e.test", crypto: () => crypto, wrapSecret: async () => new Uint8Array(32).fill(4) });
      await signedUp(engine, other, input);
    }
    let entered!: () => void;
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    if (phase === "replacement") {
      const original = keys.replaceDevice;
      vi.spyOn(keys, "replaceDevice").mockImplementationOnce(async (device) => {
        await original(device); entered(); await gate;
      });
    } else {
      const original = keys.saveIdentity;
      vi.spyOn(keys, "saveIdentity").mockImplementationOnce(async (identity) => {
        await original(identity); entered(); await gate;
      });
    }
    const controller = new AbortController();
    const result = signIn(services, input, controller.signal);
    const settled = result.catch((error: unknown) => error);
    await waiting;
    controller.abort();
    release();
    await settled;
    const session = await result;
    expect(session).toMatchObject({ email: input.email });
    expect(services.tokens.getSession()).toEqual(session);
    expect(await services.keys.loadSession()).toEqual(session);
    expect(await services.keys.loadIdentity()).toMatchObject({ accountId: session.accountId, deviceId: session.deviceId, email: input.email });
  });

  it("rechecks cancellation after waiting for the engine lock before binding keys", async () => {
    const { services, keys } = await signedUpAndOut();
    const before = await keys.loadIdentity();
    const exclusive = services.engine.exclusive;
    let entered!: () => void;
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(services.engine, "exclusive").mockImplementationOnce(async (action) => {
      entered(); await gate; return exclusive(action);
    });
    const controller = new AbortController();
    const result = signIn(services, SAM, controller.signal).catch((error: unknown) => error);
    await waiting;
    controller.abort();
    release();
    expect(await result).toMatchObject({ name: "AbortError" });
    expect(services.tokens.getSession()).toBeNull();
    expect(await keys.loadIdentity()).toEqual(before);
  });

  it.each(["start", "finish"] as const)("does not bind keys or publish a session after cancellation during login %s", async (phase) => {
    const { services, keys } = await signedUpAndOut();
    const before = await keys.loadKeys();
    const beforeIdentity = await keys.loadIdentity();
    const beforeSnapshot = await keys.loadSnapshot();
    const releasedBefore = fakeFreed.keys;
    let entered!: () => void;
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    if (phase === "start") {
      const original = services.api.loginStart;
      vi.spyOn(services.api, "loginStart").mockImplementationOnce(async (input) => {
        const result = await original(input); entered(); await gate; return result;
      });
    } else {
      const original = services.api.loginFinish;
      vi.spyOn(services.api, "loginFinish").mockImplementationOnce(async (input) => {
        const result = await original(input); entered(); await gate; return result;
      });
    }
    const controller = new AbortController();
    const result = signIn(services, SAM, controller.signal).catch((error: unknown) => error);
    await waiting;
    controller.abort();
    release();
    expect(await result).toMatchObject({ name: "AbortError" });
    expect(services.tokens.getSession()).toBeNull();
    expect(await keys.loadSession()).toBeNull();
    expect(await keys.loadKeys()).toEqual(before);
    expect(await keys.loadIdentity()).toEqual(beforeIdentity);
    expect(await keys.loadSnapshot()).toEqual(beforeSnapshot);
    expect(fakeFreed.keys).toBe(releasedBefore + 1);
  });
});

describe("signing in binds the stored state to the account and device", () => {
  it("an engine action keeps the email, so signing in again to the same account asks nothing", async () => {
    const { keys, services } = await signedUpAndOut();
    const session = await signIn(services, SAM);
    await services.engine.run(session, () => 1);
    expect((await keys.loadIdentity())?.email).toBe(SAM.email);
    await keys.clearSession();
    await services.tokens.clear();
    await expect(signIn(services, SAM)).resolves.toMatchObject({ accountId: session.accountId });
  });

  it("the same account and device keep the saved state", async () => {
    const { keys, services, first } = await signedUpAndOut();
    await signIn(services, SAM);
    expect(await keys.loadSnapshot()).toEqual(new Uint8Array([1, 2, 3]));
    expect(await keys.loadIdentity()).toEqual({ accountId: first.accountId, deviceId: first.deviceId, email: SAM.email });
  });

  it("a different device id means the old row was removed: the saved trust state is wiped, the keys stay", async () => {
    const { keys, services, first } = await signedUpAndOut();
    await keys.saveIdentity({ accountId: first.accountId, deviceId: "00000000-0000-4000-8000-0000000000ee", email: SAM.email });
    // An edit was staged in the engine that is about to be dropped: it must be staged again, not cleared as sent.
    await keys.saveSyncState({ ...emptySyncState(), zones: ["list:inbox"], staged: { "task:t1": "k1" }, stagedZone: { "task:t1": "list:inbox" }, keysSent: { "list:inbox": "a" }, made: { "list:inbox": true } });
    const next = await signIn(services, SAM);
    expect(await keys.loadSnapshot()).toBeNull();
    const state = (await keys.loadSyncState())!;
    expect([state.staged, state.stagedZone, state.keysSent, state.made]).toEqual([{}, {}, {}, {}]);
    expect(await keys.loadKeys()).not.toBeNull();
    expect(await keys.loadIdentity()).toEqual({ accountId: next.accountId, deviceId: next.deviceId, email: SAM.email });
  });

  it("keys made for another account are replaced and the old state wiped", async () => {
    const { keys, services, first } = await signedUpAndOut();
    await keys.saveIdentity({ accountId: "00000000-0000-4000-8000-0000000000ff", deviceId: first.deviceId, email: SAM.email });
    const next = await signIn(services, SAM);
    expect(await keys.loadSnapshot()).toBeNull();
    expect(await keys.loadKeys()).not.toBeNull();
    expect(await keys.loadIdentity()).toEqual({ accountId: next.accountId, deviceId: next.deviceId, email: SAM.email });
  });

  it("a browser with no keys starts clean, whatever snapshot was left", async () => {
    const { keys, services } = await signedUpAndOut();
    await keys.clearKeys();
    await signIn(services, SAM);
    expect(await keys.loadSnapshot()).toBeNull();
    expect(await keys.loadKeys()).not.toBeNull();
  });

  /** Another account exists on the server, made from another browser. */
  async function otherAccount(engine: ReturnType<typeof createMockEngine>) {
    await signedUp(engine, createAuthServices({ fetch: engine.fetch, baseUrl: "http://e.test", keys: createMemoryKeyStore(), crypto: () => crypto, wrapSecret: async () => new Uint8Array(32).fill(8) }), {
      name: "Alex", email: "alex@example.com", password: "another long password",
    });
  }
  const OTHER = { email: "alex@example.com", password: "another long password" };
  const wrap = new Uint8Array(32).fill(4);

  it("another email asks first, naming the other account with most of it hidden, and sends nothing", async () => {
    const { engine, keys, services } = await signedUpAndOut();
    await otherAccount(engine);
    const calls = engine.calls.length;
    const error = await signIn(services, OTHER).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KeysForAnotherAccount);
    expect((error as KeysForAnotherAccount).message).toBe(
      "This browser holds the keys for another Orbyn account (s•••@e•••.com). Signing in to a different account removes them from this browser.",
    );
    expect(engine.calls.length).toBe(calls); // not even a login start
    expect(await keys.loadKeys()).not.toBeNull();
  });

  it("after agreeing, a successful sign-in replaces the keys, sends no proof, and never registers the old key", async () => {
    const { engine, keys, services, first } = await signedUpAndOut();
    await otherAccount(engine);
    const signingKey = async () => crypto.deviceKeys.import((await keys.loadKeys())!, wrap).signingKey();
    const before = await signingKey();
    await keys.saveSnapshot(new Uint8Array([1, 2, 3]));
    await keys.quarantineSnapshot(new Uint8Array([5]));

    const next = await signIn(services, { ...OTHER, replaceKeys: true });

    expect(await signingKey()).not.toBe(before);
    const start = engine.calls.filter((c) => c.path === "/v1/sessions/login/start").at(-1)!.body as { trusted_device?: unknown };
    expect(start.trusted_device).toBeUndefined();
    expect(engine.state.trustedProofs).toBe(0);
    const finish = engine.calls.filter((c) => c.path === "/v1/sessions/login/finish").at(-1)!.body as { device: { signing_key: string } };
    expect(finish.device.signing_key).not.toBe(before);
    expect(await keys.loadSnapshot()).toBeNull();
    expect(await keys.loadQuarantine()).toEqual([]);
    expect(await keys.loadIdentity()).toEqual({ accountId: next.accountId, deviceId: next.deviceId, email: "alex@example.com" });
    expect(next.accountId).not.toBe(first.accountId);
  });

  it("a failed attempt leaves the old device exactly as it was", async () => {
    const { engine, keys, services } = await signedUpAndOut();
    await otherAccount(engine);
    const wrapKey = await globalThis.crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    await keys.saveWrapKey(wrapKey);
    await keys.saveSnapshot(new Uint8Array([1, 2, 3]));
    await keys.quarantineSnapshot(new Uint8Array([5]));
    const sealedKeys = await keys.loadKeys();
    const identity = await keys.loadIdentity();
    const unchanged = async () => {
      expect(await keys.loadKeys()).toEqual(sealedKeys);
      expect(await keys.loadSnapshot()).toEqual(new Uint8Array([1, 2, 3]));
      expect(await keys.loadWrapKey()).toBe(wrapKey);
      expect(await keys.loadIdentity()).toEqual(identity);
      expect(await keys.loadQuarantine()).toEqual([new Uint8Array([5])]);
    };

    // A wrong password fails on the device after the login start.
    await expect(signIn(services, { ...OTHER, password: "wrong wrong wrong", replaceKeys: true })).rejects.toThrow();
    await unchanged();
    // The server refuses the start.
    engine.refuseNext("/v1/sessions/login/start", 429, "too_many_attempts");
    await expect(signIn(services, { ...OTHER, replaceKeys: true })).rejects.toThrow();
    await unchanged();
    // The server refuses the finish.
    engine.refuseNext("/v1/sessions/login/finish", 500, "internal");
    await expect(signIn(services, { ...OTHER, replaceKeys: true })).rejects.toThrow();
    await unchanged();
    // An email that doesn't exist at all.
    await expect(signIn(services, { email: "nobody@example.com", password: "whatever whatever", replaceKeys: true })).rejects.toThrow();
    await unchanged();
  });

  it("keys with no email recorded are treated as another account's, and asked about", async () => {
    const { keys, services, first } = await signedUpAndOut();
    await keys.saveIdentity({ accountId: first.accountId, deviceId: first.deviceId });
    const error = await signIn(services, SAM).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KeysForAnotherAccount);
    expect((error as KeysForAnotherAccount).maskedEmail).toBeNull();
  });

  it("replacing the keys runs under the engine's lock: an action in progress finishes and saves first", async () => {
    const { engine, keys, services, first } = await signedUpAndOut();
    await otherAccount(engine);
    await keys.saveSnapshot(new Uint8Array([1, 2, 3]));
    const old = await keys.loadKeys();
    let release!: () => void;
    // An action in another tab, still running, saves its state when it ends.
    const otherTab = createAuthServices({ fetch: engine.fetch, baseUrl: "http://e.test", keys, crypto: () => crypto, wrapSecret: async () => new Uint8Array(32).fill(4) });
    await otherTab.tokens.set(first);
    const action = otherTab.engine.run(first, () => new Promise<void>((r) => (release = r)));
    const signingIn = signIn(services, { ...OTHER, replaceKeys: true });
    await new Promise((r) => setTimeout(r, 40));
    expect(await keys.loadKeys()).toEqual(old); // not replaced while the action runs
    release();
    await action;
    await signingIn;
    expect(await keys.loadKeys()).not.toEqual(old);
    // The action's save came first and was then wiped; had the wipe run first, it would have been written back.
    expect(await keys.loadSnapshot()).toBeNull();
  });
});

describe("signing out and in again on one browser", () => {
  async function signedUpHere() {
    const engine = createMockEngine();
    const keys = createMemoryKeyStore();
    const services = createAuthServices({ fetch: engine.fetch, baseUrl: "http://e.test", keys, crypto: () => crypto, wrapSecret: async () => new Uint8Array(32).fill(4) });
    const first = await signedUp(engine, services, SAM);
    return { engine, keys, services, first };
  }

  it("Keep on this browser keeps the device's keys, so signing in again is the same trusted device with no approval", async () => {
    const { engine, keys, services, first } = await signedUpHere();
    await signOut(services, { keepDevice: true });
    expect(services.tokens.getSession()).toBeNull();
    expect(await keys.loadKeys()).not.toBeNull();
    const devicesBefore = engine.accounts.get(SAM.email)!.devices?.length;
    const again = await signIn(services, SAM);
    expect(again.deviceId).toBe(first.deviceId);
    expect(again.deviceState).toBe("trusted");
    expect(engine.accounts.get(SAM.email)!.devices?.length).toBe(devicesBefore);
  });

  it("Remove from this browser drops the keys, so signing in again is a new device that needs approving", async () => {
    const { keys, services, first } = await signedUpHere();
    await signOut(services);
    expect(await keys.loadKeys()).toBeNull();
    const again = await signIn(services, SAM);
    expect(again.deviceId).not.toBe(first.deviceId);
    expect(again.deviceState).not.toBe("trusted");
  });
});

describe("password setup rotation", () => {
  it("signs a replacement only after authenticating on the saved device", async () => {
    const { services } = await signedUpAndOut();
    const start = services.api.loginStart;
    const offer = vi.spyOn(services.api, "loginStart").mockImplementation(async body => ({
      ...await start(body),
      rotation: { version: 0x01020304, registration_response: encodeBytes(utf8("fake-registration-response")) },
    }));
    const finish = vi.spyOn(services.api, "loginFinish");
    await expect(signIn(services, { ...SAM, password: "wrong" })).rejects.toBeDefined();
    expect(finish).not.toHaveBeenCalled();
    await signIn(services, SAM);
    expect(offer.mock.calls[1]![0].rotation_request).toBe(encodeBytes(utf8("fake-registration-request")));
    const body = finish.mock.calls[0]![0];
    expect(body.rotation?.version).toBe(0x01020304);
    const upload = decodeBytes(body.rotation!.registration_upload);
    const bytes = concat(uuidBytes(body.login_id), Uint8Array.of(1, 2, 3, 4), upload);
    expect(body.rotation?.signature).toBe(encodeBytes(fakeSignature(decodeBytes(body.device.signing_key), "orbyn/opaque-rotation/v1", bytes)));
  });

  it("keeps legacy sign-in and new devices free of replacement uploads", async () => {
    const { services, engine } = await signedUpAndOut();
    const finish = vi.spyOn(services.api, "loginFinish");
    await signIn(services, SAM);
    expect(finish.mock.calls[0]![0].rotation).toBeUndefined();
    const fresh = createAuthServices({ keys: createMemoryKeyStore(), fetch: engine.fetch, baseUrl: "http://e.test", crypto: () => crypto, wrapSecret: async () => new Uint8Array(32).fill(4) });
    const start = vi.spyOn(fresh.api, "loginStart");
    await signIn(fresh, SAM);
    expect(start.mock.calls[0]![0].rotation_request).toBeUndefined();
  });

  it.each([undefined, 2])("echoes registration version %s only when supplied", async (version) => {
    const engine = createMockEngine();
    const services = createAuthServices({ keys: createMemoryKeyStore(), fetch: engine.fetch, baseUrl: "http://e.test", crypto: () => crypto, wrapSecret: async () => new Uint8Array(32).fill(4) });
    const start = services.api.registerStart;
    vi.spyOn(services.api, "registerStart").mockImplementation(async body => ({ ...await start(body), setup_version: version }));
    const finish = vi.spyOn(services.api, "registerFinish");
    await signedUp(engine, services, SAM);
    expect(finish.mock.calls[0]![0].setup_version).toBe(version);
  });
});

describe("an engine action whose session ended while it waited", () => {
  it("leaves the account stored on this browser alone after a tab-only account signs out", async () => {
    const engine = createMockEngine();
    const keys = createMemoryKeyStore();
    let hold: Promise<void> | null = null;
    let asked = false;
    const services = createAuthServices({
      baseUrl: "http://e.test", keys, crypto: () => crypto, wrapSecret: async () => new Uint8Array(32).fill(4),
      fetch: (async (url: string, init?: RequestInit) => {
        const response = await engine.fetch(url, init);
        if (hold && String(url).endsWith("/v1/devices")) {
          asked = true;
          await hold;
        }
        return response;
      }) as typeof fetch,
    });
    const stored = await signedUp(engine, services, SAM);
    await services.engine.run(stored, () => 1);
    await signOut(services, { keepDevice: true });
    const read = async () => ({ keys: await keys.loadKeys(), snapshot: await keys.loadSnapshot(), identity: await keys.loadIdentity(), quarantine: await keys.loadQuarantine() });
    const before = await read();
    expect(before.snapshot).not.toBeNull();
    expect(before.identity?.email).toBe(SAM.email);

    // The browser refuses to store the second account's keys, so this tab holds them in memory only.
    keys.replaceDevice = () => Promise.reject(new Error("quota"));
    const tabOnly = await signedUp(engine, services, { ...SAM, email: "other@example.com" });
    expect(services.keys.inMemory).toBe(true);

    let answer!: () => void;
    hold = new Promise<void>((resolve) => { answer = resolve; });
    const reading = readProtection(services, tabOnly).catch((error: unknown) => error);
    await vi.waitFor(() => expect(asked).toBe(true));
    await signOut(services);
    expect(services.keys.inMemory).toBe(false);
    answer();
    const outcome = await reading;

    expect(await read()).toEqual(before);
    expect(outcome).toMatchObject({ code: "unauthorized" });
  });

  it("leaves the state alone when the same account has signed in again as a new device", async () => {
    const { keys, services, first } = await signedUpAndOut();
    const again = { ...first, deviceId: "00000000-0000-4000-8000-0000000000ee" };
    await services.tokens.set(again);
    await keys.saveIdentity({ accountId: again.accountId, deviceId: again.deviceId, email: SAM.email });
    const snapshot = await keys.loadSnapshot();

    await expect(services.engine.run(first, () => 1)).rejects.toMatchObject({ code: "unauthorized" });
    expect(await keys.loadSnapshot()).toEqual(snapshot);
    expect(await keys.loadIdentity()).toEqual({ accountId: again.accountId, deviceId: again.deviceId, email: SAM.email });
    expect(await keys.loadQuarantine()).toEqual([]);
  });
});

describe("two tabs of one browser, signed in to different accounts", () => {
  const OTHER = { ...SAM, email: "other@example.com" };

  async function tabs() {
    const engine = createMockEngine();
    const keys = createMemoryKeyStore();
    const tab = () => createAuthServices({ fetch: engine.fetch, baseUrl: "http://e.test", keys, crypto: () => crypto, wrapSecret: async () => new Uint8Array(32).fill(4) });
    const one = tab();
    const first = await signedUp(engine, one, SAM);
    await one.engine.run(first, () => 1);
    return { engine, keys, one, two: tab(), first };
  }

  it("the first tab's next action leaves the account the second tab signed in to alone", async () => {
    const { engine, keys, one, two, first } = await tabs();
    await signedUp(engine, createAuthServices({ fetch: engine.fetch, baseUrl: "http://e.test", keys: createMemoryKeyStore(), crypto: () => crypto, wrapSecret: async () => new Uint8Array(32).fill(4) }), OTHER);
    const second = await signIn(two, { ...OTHER, replaceKeys: true });
    await two.engine.run(second, () => 1);
    await keys.saveSyncState({ ...emptySyncState(), zones: ["list:inbox"], staged: { "task:t1": "k1" } });
    const read = async () => ({ keys: await keys.loadKeys(), snapshot: await keys.loadSnapshot(), identity: await keys.loadIdentity(), quarantine: await keys.loadQuarantine(), sync: await keys.loadSyncState() });
    const before = await read();
    expect(before.snapshot).not.toBeNull();
    expect(before.identity).toEqual({ accountId: second.accountId, deviceId: second.deviceId, email: OTHER.email });

    const act = vi.fn(() => 1);
    const outcome = await one.engine.run(first, act).catch((error: unknown) => error);

    expect(await read()).toEqual(before);
    expect(outcome).toMatchObject({ code: "unauthorized" });
    expect(act).not.toHaveBeenCalled();
  });

  it("a sign-up stores its keys only after an action in the other tab has saved", async () => {
    const { engine, keys, one, two, first } = await tabs();
    const old = await keys.loadKeys();
    let release!: () => void;
    const action = one.engine.run(first, () => new Promise<void>((r) => (release = r)));
    const signingUp = signedUp(engine, two, OTHER);
    await new Promise((r) => setTimeout(r, 40));
    expect(await keys.loadKeys()).toEqual(old); // not replaced while the action runs
    release();
    await action;
    const second = await signingUp;
    // Had the keys been replaced first, the action would have saved its own state and identity over them.
    expect(await keys.loadSnapshot()).toBeNull();
    expect(await keys.loadIdentity()).toEqual({ accountId: second.accountId, deviceId: second.deviceId, email: OTHER.email });
  });

  const browser = (engine: ReturnType<typeof createMockEngine>) => createAuthServices({ fetch: engine.fetch, baseUrl: "http://e.test", keys: createMemoryKeyStore(), crypto: () => crypto, wrapSecret: async () => new Uint8Array(32).fill(4) });

  /** Tab one is still signed in as Sam while the browser now holds the other account, its saved state and session included. */
  async function takenOver() {
    const t = await tabs();
    const { engine, keys, one, two } = t;
    await signedUp(engine, browser(engine), OTHER);
    const second = await signIn(two, { ...OTHER, replaceKeys: true });
    await two.engine.run(second, () => 1);
    await keys.saveSyncState({ ...emptySyncState(), zones: ["list:inbox"], keysSent: { "list:inbox": "d" } });
    const read = async () => ({ keys: await keys.loadKeys(), wrap: await keys.loadWrapKey(), snapshot: await keys.loadSnapshot(), identity: await keys.loadIdentity(), sync: await keys.loadSyncState(), session: await keys.loadSession() });
    const before = await read();
    expect(before.session?.accountId).toBe(second.accountId);
    expect(one.tokens.getSession()?.accountId).toBe(t.first.accountId);
    return { ...t, second, read, before };
  }

  it("signing out in the first tab removes nothing of the other account", async () => {
    const { one, read, before } = await takenOver();
    await signOut(one);
    expect(one.tokens.getSession()).toBeNull();
    expect(await read()).toEqual(before);
  });

  it("a 401 in the first tab does not sign the other account out", async () => {
    const { engine, one, read, before } = await takenOver();
    engine.expireAllSessions();
    await one.api.devices().catch(() => undefined);
    await vi.waitFor(() => expect(one.tokens.getSession()).toBeNull());
    expect(await read()).toEqual(before);
  });

  it("updating the first tab's session does not write it over the other account's", async () => {
    const { one, read, before } = await takenOver();
    await one.tokens.update({ deviceState: "trusted" });
    expect(await read()).toEqual(before);
  });

  it("the first tab does not change the other account's sync state", async () => {
    const { one, read, before } = await takenOver();
    await resendKeysAfterApproval(one);
    expect(await read()).toEqual(before);
  });

  it("the first tab does not sign for its account with the other account's keys", async () => {
    const { one, first, read, before } = await takenOver();
    const opened = vi.spyOn(crypto.deviceKeys, "import");
    try {
      await expect(scheduleDeletion(one, first)).rejects.toMatchObject({ code: "unauthorized" });
      expect(opened).not.toHaveBeenCalled();
    } finally {
      opened.mockRestore();
    }
    expect(await read()).toEqual(before);
  });

  it("an engine action in the first tab ends that tab's session, and only that", async () => {
    const { one, first, read, before } = await takenOver();
    await expect(one.engine.run(first, () => 1)).rejects.toMatchObject({ code: "unauthorized" });
    await vi.waitFor(() => expect(one.tokens.getSession()).toBeNull());
    expect(await read()).toEqual(before);
  });

  it("a tab whose session is already over leaves the other account alone on a late 401, a sign-out or an approval", async () => {
    const { one, two, read, before } = await takenOver();
    await one.tokens.clear();
    const heard = vi.fn();
    const stop = two.signedOut.listen(heard);
    try {
      await one.api.devices().catch(() => undefined); // sent without a token: a 401
      await resendKeysAfterApproval(one);
      await signOut(one);
      await new Promise((r) => setTimeout(r, 40));
      expect(await read()).toEqual(before);
      expect(heard).not.toHaveBeenCalled();
    } finally {
      stop();
    }
  });

  it.each(["its account signed out", "another account signed in"])("a tab still reading its saved session does not open with it when %s meanwhile", async (what) => {
    const { engine, keys, two, first } = await tabs();
    let answer!: (session: typeof first) => void;
    const slow = { ...keys, loadSession: () => new Promise<typeof first>((r) => (answer = r)) };
    const three = createAuthServices({ fetch: engine.fetch, baseUrl: "http://e.test", keys: slow, crypto: () => crypto });
    const stop = three.signedOut.listen(() => undefined);
    try {
      const loading = three.tokens.load();
      if (what === "its account signed out") two.signedOut.post(first.accountId);
      else two.signedOut.signedIn("another-account");
      await new Promise((r) => setTimeout(r, 40));
      answer(first);
      expect(await loading).toBeNull();
      expect(three.tokens.getSession()).toBeNull();
    } finally {
      stop();
    }
  });

  it("a stored identity with no email refuses the action but does not end the session: its keys may be the account's last", async () => {
    const { keys, one, first } = await tabs();
    await keys.saveIdentity({ accountId: "another-account", deviceId: "another-device" });
    await expect(one.engine.run(first, () => 1)).rejects.toMatchObject({ code: "unauthorized" });
    expect(one.tokens.getSession()?.accountId).toBe(first.accountId);
  });

  it("a tab is told when another account takes the browser over or its own signs out, and of nothing else", async () => {
    const { engine, one, two, first } = await tabs();
    await signedUp(engine, browser(engine), OTHER);
    const settle = () => new Promise((r) => setTimeout(r, 40));
    await settle();
    const heard = vi.fn();
    const stop = one.signedOut.listen(heard);
    try {
      await signIn(two, SAM); // the same account in a second tab
      two.signedOut.post("another-account");
      await settle();
      expect(heard).not.toHaveBeenCalled();
      await signIn(two, { ...OTHER, replaceKeys: true });
      await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
      two.signedOut.post(first.accountId);
      await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(2));
    } finally {
      stop();
    }
  });
});
