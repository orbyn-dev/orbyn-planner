import { CommandError, operationId } from "../../core/planner/commands";
import type { BridgeCall, PlannerStore } from "../../core/planner/types";
import { digestOf } from "../../data/local/bridge";
import { LocalStore } from "../../data/local/LocalStore";
import { DEVICE_DB, IdbPersistence } from "../../data/local/persistence";
import { accountDb } from "../../data/local/planners";
import { replayEditor, type StoreRequest } from "./editorStore";
import type { Binding, EditorRequest } from "./ownerClient";

export interface LeaseProvider {
  request(name: string, options: { mode: "exclusive"; ifAvailable: true }, run: (lock: { name: string } | null) => Promise<void>): Promise<void>;
}

interface Options {
  profile: string;
  /** Read from the trusted session service, never a profile supplied by a client. */
  identity(): Promise<string | null>;
  locks?: LeaseProvider;
  loginBinding?: string;
  signal?: AbortSignal;
}

export interface Owner {
  readonly binding: Readonly<Binding>;
  /** Local only. Never included in editor bindings or notification payloads. */
  readonly reminderScope: string;
  readonly signal: AbortSignal;
  dispatch(call: BridgeCall, signal?: AbortSignal): Promise<unknown>;
  attach(port: MessagePort): void;
  editor(binding: Binding, message: StoreRequest | EditorRequest, live: () => Promise<boolean>): Promise<unknown>;
  workReminders<T>(work: (db: IdbPersistence, store: LocalStore) => Promise<T>): Promise<T>;
  sync<T>(cycle: (store: PlannerStore, signal: AbortSignal) => Promise<T>): Promise<T>;
  stop(): Promise<void>;
}

const unavailable = () => new CommandError("unavailable");

/** Hold the Web Lock from before the first IDB open through cancellation, drain and close.
 * The native process lease is independent. Neither lock has an unlocked fallback. */
export async function startOwner(options: Options): Promise<Owner> {
  const { locks, profile } = options;
  if (!locks || options.signal?.aborted || (profile !== "device" && !operationId(profile))) throw unavailable();
  const db = profile === "device" ? DEVICE_DB : accountDb(profile);
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const abort = () => lifetime.abort();
  options.signal?.addEventListener("abort", abort, { once: true });
  const ended = new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
  return new Promise<Owner>((resolve, reject) => {
    const held = locks.request("planner-owner:" + db, { mode: "exclusive", ifAvailable: true }, async lock => {
      if (!lock || signal.aborted) throw unavailable();
      const persistence = new IdbPersistence(db, lifetime);
      const editors = new Set<() => void>();
      let store: LocalStore | undefined;
      let tail = Promise.resolve();
      let queued = 0;
      async function verify() {
        if (signal.aborted) throw unavailable();
        if (await options.identity().catch(() => null) !== profile) {
          abort();
          throw new CommandError("wrong_profile");
        }
        if (signal.aborted) throw unavailable();
      }
      // Identity and queue capacity apply to UI, sync and authenticated bridge work alike.
      function run<T>(work: (store: LocalStore) => Promise<T>): Promise<T> {
        if (signal.aborted || queued >= 16) return Promise.reject(unavailable());
        queued++;
        const result = tail.then(async () => {
          await verify();
          if (!store || store.getState().persistence.status !== "ok") throw unavailable();
          const value = await work(store);
          await verify();
          return value;
        });
        tail = result.then(() => { queued--; }, () => { queued--; });
        return result;
      }
      try {
        await verify();
        const generation = await persistence.bindGeneration();
        if (options.loginBinding) await persistence.bindLogin(options.loginBinding);
        let allocated: string[] = [];
        store = new LocalStore({ persistence, broadcast: false, onReload: abort, newId: () => allocated.shift() ?? crypto.randomUUID() });
        await store.ready;
        await verify();
        if (!store.getState().ready || store.getState().persistence.status !== "ok") throw unavailable();
        const binding = Object.freeze({ version: 1, generation, profile, epoch: crypto.randomUUID() });
        const reminderScope = await digestOf(["reminders-v1", profile, generation, options.loginBinding ?? null]);
        await verify();
        resolve({
          binding, signal, reminderScope,
          dispatch(input, caller) {
            const call = structuredClone(input);
            const cancel = caller ? AbortSignal.any([caller, signal]) : signal;
            return run(s => {
              if (cancel.aborted) throw new CommandError("cancelled");
              return s.commands.dispatch(call, cancel, options.loginBinding);
            });
          },
          workReminders: work => run(async s => {
            await s.flush();
            if (s.getState().persistence.status !== "ok") throw unavailable();
            return work(persistence, s);
          }),
          sync: cycle => run(s => cycle(s, signal)),
          editor(b, message, live) {
            return run(async s => {
              if (!b || b.version !== binding.version || b.profile !== profile || b.generation !== generation ||
                b.epoch !== binding.epoch || !await live()) throw unavailable();
              switch (message.method) {
                case "guard": return true; // revalidate identity and session before releasing another chunk
                case "snapshot": return persistence.load();
                case "changes": return persistence.changes(message.since);
                case "read": return persistence.read(message.refs);
                case "get": return s.commands.get(profile, message.taskId);
                case "execute": return s.commands.execute(message.request);
                case "edit": {
                  const { expected, intent } = message;
                  await s.prepareSync();
                  const current = (await persistence.read([])).stamp!;
                  if (expected.generation !== generation || expected.revision !== current.revision) throw new CommandError("stale_revision");
                  if (!await live() || signal.aborted) throw unavailable();
                  const value = await replayEditor(s, intent, ids => { allocated = ids; });
                  // The event receipt already contains the committed records and outbox.
                  if (intent.name === "saveEvents" && value) return value;
                  await s.flush();
                  if (value === null || s.getState().persistence.status !== "ok") throw new CommandError("persistence_failed");
                  const delta = await persistence.changes(current);
                  return { ...delta, before: current };
                }
                default: throw new CommandError("invalid_input");
              }
            });
          },
          attach(port) {
            if (signal.aborted || editors.size >= 4) { port.close(); throw unavailable(); }
            const close = () => {
              editors.delete(close);
              port.postMessage({ closed: true });
              port.close();
            };
            editors.add(close);
            port.addEventListener("close", () => editors.delete(close));
            port.onmessageerror = close;
            port.onmessage = ({ data }) => {
              if (data?.detach) return close();
              const { id, binding: b, body } = data ?? {};
              if (!Number.isSafeInteger(id) || !b || b.version !== binding.version || b.profile !== profile ||
                b.generation !== generation || b.epoch !== binding.epoch || !body) return close();
              void run(async s => {
                if (!editors.has(close)) throw unavailable();
                const message: EditorRequest = body;
                if (message.method === "get") return s.commands.get(profile, message.taskId);
                if (message.method === "execute") return s.commands.execute(message.request);
                throw new CommandError("invalid_input");
              }).then(value => port.postMessage({ id, value }), e =>
                port.postMessage({ id, error: e instanceof CommandError ? e.code : "unavailable" }));
            };
          },
          async stop() { abort(); await held; },
        });
        await ended;
      } finally {
        abort();
        for (const close of editors) close();
        await tail;
        await store?.flush();
        store?.close();
        persistence.close();
      }
    });
    void held.catch(() => { abort(); reject(unavailable()); })
      .finally(() => options.signal?.removeEventListener("abort", abort));
  });
}
