import type { SyncStatus, WaitingChange } from "../features/sync";
import type { PageAction } from "../ui/product/PageAction";

/** What the shell publishes for the Windows title row, which lives outside the planner providers. */
export interface ShellChromeSync {
  status: SyncStatus;
  retry: () => void;
  waiting: WaitingChange[];
}

export interface ShellChromeSnapshot {
  sync: ShellChromeSync | null;
  action: PageAction | null;
}

function sameSync(a: ShellChromeSync | null, b: ShellChromeSync | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.retry !== b.retry || a.waiting !== b.waiting) return false;
  const x = a.status;
  const y = b.status;
  if (x.kind !== y.kind) return false;
  switch (x.kind) {
    case "synced": return y.kind === "synced" && x.devices === y.devices;
    case "offline": return y.kind === "offline" && x.waiting === y.waiting && x.lastSynced === y.lastSynced;
    case "unsaved": return y.kind === "unsaved" && x.reason === y.reason;
    default: return true;
  }
}

let owner: symbol | null = null;
let snapshot: ShellChromeSnapshot | null = null;
const listeners = new Set<() => void>();
const notify = () => { listeners.forEach((listener) => listener()); };

export function getShellChrome(): ShellChromeSnapshot | null {
  return snapshot;
}

export function subscribeShellChrome(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Latest mounted shell owns the published chrome; an older cleanup cannot remove it. */
export function registerShellChrome(initial: ShellChromeSnapshot): { update: (next: ShellChromeSnapshot) => void; unregister: () => void } {
  const token = Symbol("shell chrome");
  owner = token;
  snapshot = initial;
  notify();
  return {
    update(next) {
      if (owner !== token) return;
      if (snapshot && sameSync(snapshot.sync, next.sync) && snapshot.action === next.action) return;
      snapshot = next;
      notify();
    },
    unregister() {
      if (owner !== token) return;
      owner = null;
      snapshot = null;
      notify();
    },
  };
}

