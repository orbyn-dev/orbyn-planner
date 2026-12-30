import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { mergesToApply, parseSnapshot, type EngineeringLinks } from "../core/planner/engineeringWork";
import { isDesktop } from "../lib/platform";
import { isMemoryOnly } from "../lib/browserStorage";
import { usePlannerAccountId } from "./account";
import { decode, engineeringKey, invoke, load, removeCode, save, subscribe, type Connection } from "./engineeringStorage";
import { useStore } from "./store";

export type LinkStatus = "unsupported" | "unlinked" | "live" | "offline";
const empty: EngineeringLinks = { projects: {}, items: {}, applied: [] };
export const unsupported = "Open Planner on your computer to link Engineering";
function message(error: unknown) {
  if (error === "refused") return "The connection code was replaced or removed. Connect again.";
  if (error === "update") return "Update Orbyn Planner";
  if (error === "store") return "Couldn’t save on this device";
  if (error === "invalid") return "Couldn’t read Engineering progress.";
  return "Engineering is closed.";
}

export function useEngineering() {
  const store = useStore();
  const key = engineeringKey(usePlannerAccountId());
  const memory = isMemoryOnly();
  const raw = useSyncExternalStore(subscribe, () => isDesktop() ? load(key) : null);
  const current = useMemo(() => decode(raw), [raw]);
  const scope = current?.scope;
  const generation = useRef(0);
  const pending = useRef(false);
  const [result, setResult] = useState<{ key: string; scope?: string; error?: string; live?: string }>();
  const [busy, setBusy] = useState(false);
  const response = result?.key === key && result.scope === scope ? result : undefined;
  const status: LinkStatus = !isDesktop() ? "unsupported" : !current ? "unlinked"
    : response?.live === current.snapshot.generatedAt ? "live" : "offline";

  const apply = useCallback(async (connection: Connection, epoch: number) => {
    const { links, snapshot, scope } = connection;
    const tasks = store.getState().tasks;
    const merges = mergesToApply(links, snapshot, tasks);
    for (const item of snapshot.items) {
      const taskId = links.items[item.key];
      if (!taskId || item.state !== "merged" || links.applied.includes(item.key)) continue;
      const fresh = decode(load(key));
      if (generation.current !== epoch || fresh?.scope !== scope || fresh.links.items[item.key] !== taskId) return;
      if (merges.some(m => m.key === item.key)) {
        if (!store.applyMerge) continue;
        // Keep only an opaque id in the planner database after Disconnect.
        if (!fresh.receipts[item.key]) {
          fresh.receipts[item.key] = crypto.randomUUID();
          save(key, fresh);
        }
        await store.applyMerge(taskId, fresh.receipts[item.key]!, item.mergedAt ?? store.nowIso());
      } else if (!tasks.some(t => t.id === taskId && t.done)) continue;
      const next = decode(load(key));
      if (generation.current !== epoch || next?.scope !== scope || next.links.items[item.key] !== taskId) return;
      if (!next.links.applied.includes(item.key)) {
        next.links.applied.push(item.key);
        save(key, next);
      }
    }
  }, [key, store]);

  const request = useCallback(async (token?: string) => {
    if (!isDesktop() || pending.current || (!scope && !token)) return;
    const epoch = generation.current;
    const active = () => generation.current === epoch && memory === isMemoryOnly() && decode(load(key))?.scope === scope;
    if (!active()) return;
    pending.current = true;
    setBusy(true);
    const id = token ? crypto.randomUUID() : scope!;
    let saved = false;
    try {
      if (token && !/^orbyn_planner_[0-9a-f]{64}$/.test(token)) throw "refused";
      const wire = token ? await invoke("engineering_connect", { token, scope: id })
        : await invoke("engineering_snapshot", { since: null, scope: id });
      saved = !!token;
      if (!active()) return;
      const snapshot = parseSnapshot(wire);
      if (!snapshot) throw wire && typeof wire === "object" && "version" in wire && wire.version !== 1 ? "update" : "invalid";
      const previous = decode(load(key));
      const connection = { scope: id, snapshot, links: previous?.links ?? empty, owners: previous?.owners ?? {}, receipts: previous?.receipts ?? {} };
      try { save(key, connection); } catch { throw "store"; }
      saved = false;
      if (scope && token) void removeCode(scope).catch(() => undefined);
      setResult({ key, scope: id, live: snapshot.generatedAt });
      try { await apply(connection, epoch); }
      catch {
        if (generation.current === epoch) setResult({ key, scope: id, error: message("store") });
      }
    } catch (error) {
      if (active()) setResult({ key, scope, error: message(error) });
    } finally {
      if (saved) void removeCode(id).catch(() => undefined);
      if (generation.current === epoch) {
        pending.current = false;
        setBusy(false);
      }
    }
  }, [apply, key, memory, scope]);

  useLayoutEffect(() => {
    const visible = () => document.visibilityState === "visible";
    const refresh = () => { if (visible()) void request(); };
    if (scope) {
      if (!pending.current) refresh();
      document.addEventListener("visibilitychange", refresh);
    }
    const timer = scope ? window.setInterval(refresh, 60_000) : undefined;
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.clearInterval(timer);
    };
  }, [request, scope]);

  useLayoutEffect(() => () => {
    generation.current++;
    pending.current = false;
  }, [key, store, memory]);

  function change(edit: (connection: Connection) => void) {
    const next = decode(load(key));
    if (!next || next.scope !== scope) return;
    edit(next);
    try {
      save(key, next);
      void apply(next, generation.current).catch(() => setResult({ key, scope, error: message("store") }));
    } catch { setResult({ key, scope, error: message("store") }); }
  }

  return {
    status, snapshot: current?.snapshot ?? null, links: current?.links ?? empty, busy, error: response?.error,
    refresh: () => request(),
    connect: (code: string) => request(code.trim()),
    async disconnect() {
      if (!scope) return;
      generation.current++;
      pending.current = true;
      setBusy(true);
      try {
        await removeCode(scope);
        if (memory === isMemoryOnly() && decode(load(key))?.scope === scope) save(key, null);
      } catch { setResult({ key, scope, error: message("store") }); }
      finally { pending.current = false; setBusy(false); }
    },
    project(id: string, planner: string | null) {
      change(({ links, owners }) => {
        if (planner) links.projects[id] = planner;
        else {
          delete links.projects[id];
          for (const [item, owner] of Object.entries(owners)) {
            if (owner !== id) continue;
            delete links.items[item];
            delete owners[item];
          }
        }
      });
    },
    link(item: string, task: string) {
      change(({ links, owners, receipts, snapshot }) => {
        const row = snapshot.items.find(i => i.key === item);
        if (!row || !links.projects[row.projectId]) return;
        links.items[item] = task;
        owners[item] = row.projectId;
        receipts[item] ??= crypto.randomUUID();
      });
    },
  };
}

export type Engineering = ReturnType<typeof useEngineering>;
