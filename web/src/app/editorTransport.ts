import { configuredEngine } from "../lib/engine";
import { CommandError, operationId } from "../core/planner/commands";
import { JournalHistoryGap, StaleOperation } from "../data/local/persistence";
import { editorStore, type EditorCall, type StoreRequest } from "../state/services/editorStore";
import type { Owner } from "../state/services/plannerOwner";
import type { Binding, EditorRequest } from "../state/services/ownerClient";
import type { Invoke } from "./plannerBridge";

const rpc = (invoke: Invoke) => (request: Record<string, unknown>) =>
  invoke("planner_bridge", { message: { kind: "editor", request } });

type Job = { id: number; binding: Binding; session: string; body: StoreRequest | EditorRequest | { method: "more"; offset: number } };
type Frame = { chunk: string; more: boolean } | { error: CommandError["code"] | "history_gap" };
const LIMIT = 32 * 1024 * 1024;

// Only the owner page can pull jobs and answer them. One bounded response buffer
// per active editor, consumed in order. JSON chunks never split a surrogate pair.
export async function serveEditor(owner: Owner, invoke: Invoke, manage?: () => void) {
  const send = rpc(invoke);
  await send({ op: "ready", binding: owner.binding });
  let data = "", session = "", offset = 0;
  while (!owner.signal.aborted) {
    const job = await send({ op: "next" }) as Job | { account: true } | null;
    if (!job) continue;
    if ("account" in job) { manage?.(); return; }
    let result: Frame;
    try {
      const { body, id } = job;
      const live = async () => await send({ op: "live", id }) === true;
      if (body.method === "more") {
        if (!data || session !== job.session || body.offset !== offset) throw new CommandError("unavailable");
        await owner.editor(job.binding, { method: "guard" }, live);
      } else {
        data = "";
        session = job.session;
        offset = 0;
        const response = await owner.editor(job.binding, body, live);
        data = JSON.stringify(response);
        if (data.length > LIMIT) throw new CommandError("message_too_large");
      }
      let end = Math.min(offset + 96 * 1024, data.length);
      const last = data.charCodeAt(end - 1);
      if (last >= 0xd800 && last <= 0xdbff) end--;
      result = { chunk: data.slice(offset, end), more: end < data.length };
      offset = end;
      if (!result.more) data = "";
    } catch (error) {
      data = "";
      result = { error: error instanceof CommandError ? error.code : error instanceof JournalHistoryGap ? "history_gap"
        : error instanceof StaleOperation ? "stale_revision" : "persistence_failed" };
    }
    await send({ op: "finish", id: job.id, result });
  }
}

/** A null reply comes only from the normal desktop mode. A failed handshake
 * must never fall through to booting an independent planner. */
export async function openEditor(invoke: Invoke) {
  const send = rpc(invoke);
  const hello = await send({ op: "open", version: 1 }) as { session: string; binding: Binding } | null;
  if (hello === null) return null;
  const { session, binding } = hello;
  if (!session || binding.version !== 1 || (binding.profile !== "device" && !operationId(binding.profile)) || !binding.epoch || !binding.generation) throw new CommandError("unavailable");
  let tail = Promise.resolve();
  let pending = 0;
  let closed = false;
  const call: EditorCall = async <T>(message: EditorRequest | StoreRequest) => {
    if (closed || pending >= 16) throw new CommandError("unavailable");
    pending++;
    const run = tail.then(async () => {
      let data = "";
      do {
        const body = data ? { method: "more", offset: data.length } : message;
        const frame = await send({ op: "call", session, body }) as Frame;
        if ("error" in frame) {
          if (frame.error === "history_gap") throw new JournalHistoryGap();
          throw new CommandError(frame.error);
        }
        if (!frame.chunk || data.length + frame.chunk.length > LIMIT) throw new CommandError("message_too_large");
        data += frame.chunk;
        if (!frame.more) return JSON.parse(data) as T;
      } while (!closed);
      throw new CommandError("unavailable");
    });
    tail = run.then(() => { pending--; }, () => { pending--; });
    return run;
  };
  const store = editorStore(binding, call);
  Object.assign(store, {
    async reminderPermission(ask: boolean) {
      const unavailable = { permission: "unsupported", worker: false, connector: false };
      if (closed) return unavailable;
      const message = { kind: "reminders", request: { op: "permission", ask } };
      return invoke("planner_bridge", { message }).catch(() => unavailable);
    },
  });
  if (configuredEngine()) Object.assign(store, {
    openOwnerAccount() {
      if (!closed) void send({ op: "manage", session }).catch(() => undefined);
    },
  });
  await store.ready;
  if (!store.getState().ready) {
    store.close();
    await send({ op: "abort_open", session });
    throw new CommandError("unavailable");
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let drained = false;
  function close() {
    closed = true;
    clearTimeout(timer);
    store.close();
  }
  async function refresh() {
    if (drained) { await send({ op: "release", session }); drained = false; return; }
    if (await send({ op: "closing", session })) {
      const status = store.getState().persistence;
      // A rejected stale edit was rolled back, so it is safe to close once the
      // authoritative revision is verified. Never clear an actual failed save.
      if (status.status === "failed" && status.reason === new StaleOperation().message) await store.prepareSync();
      let boundary;
      do {
        boundary = store.flush();
        await boundary;
        await tail;
      } while (boundary !== store.flush());
      if (store.getState().persistence.status === "ok") {
        // Nothing is left to save, so only the release itself is retried.
        close();
        drained = true;
        await refresh();
        return;
      }
    } else {
      try { await store.refreshEditor(); }
      catch (error) {
        if (!(error instanceof JournalHistoryGap)) throw error;
        await store.prepareSync();
      }
    }
  }
  async function poll() {
    if (closed && !drained) return;
    // A busy mailbox may reject a refresh. Keep polling for a close request
    // and retry from the same revision, never open a local fallback.
    try { await refresh(); }
    catch { /* The supervisor fences a dead owner. The next tick can retry transient failures. */ }
    if (!closed || drained) timer = setTimeout(() => { void poll(); }, 500);
  }
  return { store, close, poll };
}
