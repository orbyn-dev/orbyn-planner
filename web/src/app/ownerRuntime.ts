import { CommandError } from "../core/planner/commands";
import { configuredEngine } from "../lib/engine";
import { ensureRealAuthCrypto, cryptoLoad } from "../state/crypto";
import { createAuthServices, type AuthServices } from "../state/services/auth";
import { startAccountOwner } from "../state/services/ownerSession";
import type { SyncOptions } from "../state/services/syncController";
import type { Owner } from "../state/services/plannerOwner";
import { createIdbKeyStore, KEY_DB_NAME, KEY_DB_VERSION } from "../data/account/keyStore";
import { DEVICE_DB } from "../data/local/persistence";
import { startOwner, type LeaseProvider } from "../state/services/plannerOwner";
import { serveReminders } from "./nativeReminders";
import { serveEditor } from "./editorTransport";
import { mountPlannerBridge, type Invoke } from "./plannerBridge";

// A normal signed-out launch can leave an empty key database. Inspect only
// counts in the known schema, never credentials. A race with deletion aborts
// the attempted creation. Unknown schemas and nonempty stores fail closed.
async function emptyKeyDatabase(): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(KEY_DB_NAME);
    request.onupgradeneeded = () => request.transaction!.abort();
    request.onerror = request.onblocked = () => resolve(false);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const stores = ["device", "session", "snapshot", "wrap", "identity", "quarantine", "sync"];
        if (db.version !== KEY_DB_VERSION || db.objectStoreNames.length !== stores.length) return resolve(false);
        const tx = db.transaction(stores, "readonly");
        const counts = stores.map(name => tx.objectStore(name).count());
        tx.oncomplete = () => resolve(counts.every(count => count.result === 0));
        tx.onabort = () => resolve(false);
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}

// The desktop owner may attach only to a device-only installation. Do not infer that
// an unreadable, signed-out or locked account should fall back to the device.
async function deviceOnly() {
  const databases = await indexedDB.databases();
  if (databases.some(db => db.name?.startsWith("orbyn-planner-account-"))) return null;
  if (databases.some(db => db.name === KEY_DB_NAME) && !await emptyKeyDatabase()) return null;
  return databases.some(db => db.name === DEVICE_DB) ? "device" : null;
}

interface RuntimeOptions {
  auth?: AuthServices;
  sync?: SyncOptions;
  prompt?: (auth: AuthServices, signal: AbortSignal, invoke: Invoke) => Promise<boolean>;
}

function accountServices(signal: AbortSignal) {
  if (!configuredEngine()) throw new CommandError("unavailable");
  return createAuthServices({
    keys: createIdbKeyStore(indexedDB, true),
    ensureCrypto: async () => {
      await ensureRealAuthCrypto();
      if (cryptoLoad.get() !== "ready") throw new CommandError("unavailable");
    },
    fetch: (url, init) => {
      const signals = [signal, AbortSignal.timeout(10000)];
      if (init?.signal) signals.push(init.signal);
      return fetch(url, { ...init, signal: AbortSignal.any(signals) });
    },
  });
}

export async function bootOwner(invoke: Invoke, locks: LeaseProvider, signal: AbortSignal, options: RuntimeOptions = {}) {
  const send = (message: Record<string, unknown>) => invoke("planner_bridge", { message });
  const welcome = await send({ kind: "begin", version: 1 }) as { version?: number; reminders?: boolean; account?: boolean; login?: boolean } | null;
  if (welcome?.version !== 1) throw new Error("Owner protocol unavailable");
  const process = new AbortController();
  const lifetime = AbortSignal.any([signal, process.signal]);
  let current: Owner | undefined;
  let detach: (() => void) | undefined;
  function listen() {
    detach ??= mountPlannerBridge({
      dispatch(call, cancel) {
        if (!current) throw new CommandError("unavailable");
        return current.dispatch(call, cancel);
      },
    }, { invoke }, () => process.abort());
  }
  let manage = welcome.account === true;
  try {
    while (!lifetime.aborted) {
      const attempt = new AbortController();
      const active = AbortSignal.any([lifetime, attempt.signal]);
      if (!manage && await deviceOnly()) {
        current = await startOwner({ profile: "device", identity: deviceOnly, locks, signal: active });
      } else {
        const db = (await indexedDB.databases()).find(d => d.name === KEY_DB_NAME);
        if (db?.version !== KEY_DB_VERSION) throw new CommandError("unavailable");
        const auth = options.auth ?? accountServices(active);
        active.addEventListener("abort", () => auth.tokens.release(), { once: true });
        await auth.ready;
        const session = await auth.tokens.load(auth.now());
        if (manage || !session || session.deviceState === "pending") {
          if (welcome.login && !manage) return;
          listen();
          const prompt = options.prompt ?? (await import("./ownerAccounts")).promptAccount;
          if (!await prompt(auth, active, invoke)) return;
        }
        if (active.aborted) return;
        current = await startAccountOwner(auth, locks, active, options.sync);
      }
      manage = false;
      const owner = current;
      listen();
      const reminders = welcome.reminders ? serveReminders(owner, invoke).catch(() => process.abort()) : undefined;
      void serveEditor(owner, invoke, () => {
        manage = true;
        attempt.abort();
      }).catch(() => process.abort());
      try {
        if (!owner.signal.aborted) await new Promise<void>(done => owner.signal.addEventListener("abort", () => done(), { once: true }));
      } finally {
        current = undefined;
        attempt.abort();
        await owner.stop();
        await reminders;
      }
      if (!manage) break;
    }
  } finally {
    process.abort();
    detach?.();
    await current?.stop();
    await send({ kind: "stop" });
  }
}
