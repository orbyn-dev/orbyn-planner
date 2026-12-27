import { createIdbKeyStore, createMemoryKeyStore, emptySyncState, type KeyStore, type StoredSession } from "../data/account/keyStore";
import { realAuthCrypto } from "./realModule";
import { createMockEngine, type MockEngine } from "./MockEngine";
import type { Device } from "../generated/Device";
import { createAuthServices, type AuthServices } from "../state/services/auth";
import { LocalStore } from "../data/local/LocalStore";
import { MemoryPersistence } from "../data/local/persistence";

const ACCOUNT = "00000000-0000-4000-8000-0000000000a1";

export interface TestDevice {
  id: string;
  services: AuthServices;
  session: StoredSession;
  keys: KeyStore;
  persistence: MemoryPersistence;
  store: LocalStore;
  device: Device;
}

export interface SyncRig {
  fetch: typeof fetch;
  engine: MockEngine;
  a: TestDevice;
  b: TestDevice;
  /** A third trusted device, only with `{ third: true }`. */
  c: TestDevice;
  /** Moves the clock every device and the server share. */
  clock: { now: number };
  /** Another store over the same stored data: what a reload of the device shows. */
  reload(d: TestDevice): Promise<LocalStore>;
  /** Makes the network refuse (a thrown fetch) while `down` is true. */
  network: {
    down: boolean;
    /** The next upload reaches the server but its answer is lost. */
    loseAnswer: boolean;
    /** The key envelopes the server takes are refused (400) while true. */
    refuseKeys: boolean;
    /** The next request to make a zone fails as if the connection dropped, after the server got it. */
    dropZoneMake: boolean;
    /** The next device removal reaches the server but the answer is lost, as a dropped connection after it was applied. */
    dropRemove: boolean;
    /** Uploads to these zones are refused with this status. */
    refuseUploads: Map<string, { status: number; code: string }>;
    /** Milliseconds every request waits, to make a pass long enough to stop. */
    delayMs: number;
    /** Paths whose requests wait for ever (a "Checking…" frame). */
    hold: Set<string>;
    /** Runs when an upload reaches the server, before it answers: an edit made while the upload is out. */
    onUpload?: () => void;
  };
}

/** Two trusted devices of one account on the mock server, with the real module and each pinning the other. Tests only. */
export async function createSyncRig(options: { third?: boolean; protectionChange?: boolean; durableFirst?: boolean; accountId?: string } = {}): Promise<SyncRig> {
  const account = options.accountId ?? ACCOUNT;
  const crypto = realAuthCrypto();
  const clock = { now: Date.UTC(2026, 10, 7, 10, 0, 0) };
  const network: SyncRig["network"] = { hold: new Set<string>(), down: false, loseAnswer: false, refuseKeys: false, dropZoneMake: false, dropRemove: false, refuseUploads: new Map<string, { status: number; code: string }>(), delayMs: 0 };
  const engine = createMockEngine(() => clock.now);
  const fetchFn = (async (url: string, init?: RequestInit) => {
    if (network.down) throw new TypeError("Failed to fetch");
    if (network.hold.size > 0 && network.hold.has(new URL(String(url), "http://engine.test").pathname)) return new Promise<Response>(() => undefined);
    if (network.delayMs) await new Promise((r) => setTimeout(r, network.delayMs));
    const method = init?.method ?? "GET";
    if (network.refuseKeys && method === "POST" && String(url).endsWith("/v1/keychain/envelopes")) {
      return new Response(JSON.stringify({ code: "recipient_not_trusted", message: "No." }), { status: 400, headers: { "content-type": "application/json" } });
    }
    if (network.dropZoneMake && method === "PUT" && /\/v1\/zones\//.test(String(url))) {
      network.dropZoneMake = false;
      throw new TypeError("Failed to fetch");
    }
    if (network.dropRemove && method === "DELETE" && /\/v1\/devices\/[^/]+$/.test(String(url))) {
      network.dropRemove = false;
      await engine.fetch(url, init);
      throw new TypeError("Failed to fetch");
    }
    if (method === "POST" && /\/v1\/zones\/[^/]+\/changes$/.test(String(url))) {
      const zone = decodeURIComponent(/\/v1\/zones\/([^/]+)\/changes$/.exec(String(url))![1]!);
      const refused = network.refuseUploads.get(zone);
      if (refused) return new Response(JSON.stringify({ code: refused.code, message: "Refused." }), { status: refused.status, headers: { "content-type": "application/json" } });
    }
    if (method === "POST" && /\/v1\/zones\/[^/]+\/changes$/.test(String(url))) network.onUpload?.();
    if (network.loseAnswer && init?.method === "POST" && String(url).endsWith("/changes")) {
      network.loseAnswer = false;
      await engine.fetch(url, init);
      throw new TypeError("Failed to fetch");
    }
    return engine.fetch(url, init);
  }) as typeof fetch;

  const make = async (n: number): Promise<TestDevice> => {
    const id = `00000000-0000-4000-8000-0000000000${n}${n}`;
    const durable = n === 1 && options.durableFirst;
    const keys = durable ? createIdbKeyStore() : createMemoryKeyStore();
    const wrap = Uint8Array.from({ length: 32 }, (_, i) => (i * 5 + n) % 256);
    const material = crypto.deviceKeys.create();

    const services = createAuthServices({ fetch: fetchFn, baseUrl: "http://engine.test", keys, crypto: () => crypto, now: () => clock.now, wrapSecret: durable ? undefined : async () => wrap.slice(), poll: { firstMs: 5, maxMs: 15, totalMs: 4000 } });
    await keys.saveKeys(material.export(await services.wrapSecret()));
    const device: Device = {
      id, name: ["", "A", "B", "C"][n]!, platform: "web", state: "trusted", signing_key: material.signingKey(), agreement_key: material.agreementKey(),
      created_at: new Date(clock.now).toISOString(), approved_by: null, approval_signature: null, current: false,
    };
    const session: StoredSession = { token: `tok-${n}`, accountId: account, deviceId: id, deviceState: "trusted", expiresAt: "2030-01-01T00:00:00Z", email: "s@example.com", name: "" };
    await services.tokens.set(session);
    await keys.saveIdentity({ accountId: account, deviceId: id, email: "s@example.com" });
    // An account that has been in use: its first real action is behind it, so the Inbox and the rest upload like any record.
    await keys.saveSyncState({ ...emptySyncState(), opened: true });
    const persistence = new MemoryPersistence();
    const store = new LocalStore({ persistence, now: () => new Date(clock.now), broadcast: false });
    await store.ready;
    material.free();
    return { id, services, session, keys, persistence, store, device };
  };

  const a = await make(1);
  const b = await make(2);
  const c = options.third ? await make(3) : (undefined as unknown as TestDevice);
  const all = options.third ? [a, b, c] : [a, b];
  engine.accounts.set("s@example.com", { id: account, email: "s@example.com", verifier: new Uint8Array(32), devices: all.map((d) => d.device) });
  for (const [i, d] of all.entries()) engine.sessions.set(`tok-${i + 1}`, { accountId: account, deviceId: d.id });
  // Each device trusts the others, as it would have after the two-way comparison.
  for (const me of all) {
    for (const other of all) {
      if (other !== me) await me.services.engine.run(me.session, (e) => e.sync?.pinDevice(other.id, other.device.signing_key, other.device.agreement_key));
    }
  }
  if (options.protectionChange) {
    // The Notifications sample's Account row: the mock server holds one device-signed protection link, so a verified read is at sequence 1.
    const account = engine.accounts.get("s@example.com")!;
    const at = Math.floor(clock.now / 1000) - 2 * 86_400; // signed on 5 Nov, so Privacy reads "Last change 5 Nov."
    const body = await a.services.engine.run(a.session, (e) => e.protection.sign("standard", at));
    const link = { level: body.level, seq: body.seq, prev: body.prev, signed_at: body.signed_at, signer_device_id: a.id, signature: body.device_signature };
    account.protection = [link] as unknown as NonNullable<typeof account.protection>;
  }
  return {
    engine,
    fetch: fetchFn,
    a,
    b,
    c,
    clock,
    network,
    reload: async (d) => {
      const store = new LocalStore({ persistence: d.persistence, now: () => new Date(clock.now), broadcast: false });
      await store.ready;
      return store;
    },
  };
}
