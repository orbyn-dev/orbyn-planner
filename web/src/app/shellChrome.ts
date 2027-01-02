import type { AssistantIdentity } from "../state/assistantIdentity";
import type { MovablePage } from "../core/navigation";
import type { SyncStatus, WaitingChange } from "../features/sync";
import type { PageAction } from "../ui/product/PageAction";

/** What the shell publishes for the Windows title row, which lives outside the planner providers. */
export interface ShellChromeSync {
  status: SyncStatus;
  retry: () => void;
  waiting: WaitingChange[];
}

/** Everything the top row draws, on every desktop platform. */
export interface ShellChromeSnapshot {
  sync: ShellChromeSync;
  action: PageAction | null;
  sidebarPages: readonly MovablePage[];
  path: string;
  navigate: (to: string) => void;
  /** Tasks due today or earlier, beside the Tasks tab. */
  due: number;
  unread: number;
  assistant: AssistantIdentity | null;
  openSearch: () => void;
  /** Who is signed in, or null for the planner of this device alone. */
  account: { name?: string; email: string } | null;
  /** Null where accounts are off. */
  signIn: (() => void) | null;
}

function sameSync(a: ShellChromeSync, b: ShellChromeSync): boolean {
  if (a === b) return true;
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

const same = (a: ShellChromeSnapshot, b: ShellChromeSnapshot): boolean =>
  a.sidebarPages.length === b.sidebarPages.length && a.sidebarPages.every((page, i) => page === b.sidebarPages[i])
  && a.assistant?.name === b.assistant?.name && a.assistant?.shape === b.assistant?.shape
  && a.assistant?.color === b.assistant?.color && a.assistant?.status === b.assistant?.status
  && sameSync(a.sync, b.sync) && a.action === b.action && a.path === b.path && a.navigate === b.navigate && a.due === b.due && a.unread === b.unread
  && a.openSearch === b.openSearch && a.signIn === b.signIn && a.account?.name === b.account?.name && a.account?.email === b.account?.email;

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
      if (snapshot && same(snapshot, next)) return;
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

