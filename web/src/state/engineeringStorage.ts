import { parseSnapshot, type EngineeringLinks, type EngineeringSnapshot } from "../core/planner/engineeringWork";
import { browserStorage, isMemoryOnly } from "../lib/browserStorage";
import { isDesktop } from "../lib/platform";

type Invoke = (command: string, args: Record<string, unknown>) => Promise<unknown>;
export function invoke(command: string, args: Record<string, unknown>) {
  return (window as unknown as { __TAURI_INTERNALS__: { invoke: Invoke } }).__TAURI_INTERNALS__.invoke(command, args);
}

export interface Connection {
  scope: string;
  snapshot: EngineeringSnapshot;
  links: EngineeringLinks;
  owners: Record<string, string>;
  receipts: Record<string, string>;
}

export const engineeringKey = (id: string | null) => "orbyn-planner.engineering." + (id ?? "local");
const listeners = new Set<() => void>();
export function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function load(key: string) {
  try { return browserStorage.get(key); } catch { return null; }
}

function strings(value: unknown): value is Record<string, string> {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && Object.values(value).every(v => typeof v === "string");
}

export function decode(raw: string | null): Connection | null {
  if (!raw) return null;
  try {
    const { scope, links, owners, receipts = {}, snapshot: wire } = JSON.parse(raw);
    const snapshot = parseSnapshot(wire);
    return snapshot && typeof scope === "string" && strings(owners) && strings(receipts) && strings(links.projects)
      && strings(links.items) && Array.isArray(links.applied) && links.applied.every((v: unknown) => typeof v === "string")
      ? { scope, links, owners, receipts, snapshot } : null;
  } catch { return null; }
}

export function save(key: string, connection: Connection | null) {
  if (connection) {
    const { projects, generatedAt, items, truncated } = connection.snapshot;
    const snapshot = { version: 1, generated_at: generatedAt, projects, truncated,
      items: items.map(({ projectId, updatedAt, mergedAt, ...rest }) =>
        ({ ...rest, project_id: projectId, updated_at: updatedAt, merged_at: mergedAt })) };
    browserStorage.set(key, JSON.stringify({ ...connection, snapshot }));
  } else if (isMemoryOnly()) browserStorage.set(key, "");
  else browserStorage.remove(key);
  listeners.forEach(listener => listener());
}

export async function removeCode(scope: string) {
  if (isDesktop()) await invoke("engineering_disconnect", { scope });
}

export function forgetEngineering(id: string | null) {
  const key = engineeringKey(id);
  const old = decode(load(key));
  if (old) void removeCode(old.scope).catch(() => undefined);
  try { save(key, null); } catch { /* Storage is unavailable. */ }
}

export function moveEngineeringToAccount(id: string) {
  const device = decode(load(engineeringKey(null)));
  if (!device) return;
  const key = engineeringKey(id);
  const existing = decode(load(key));
  if (existing) {
    const links = { projects: { ...device.links.projects, ...existing.links.projects },
      items: { ...device.links.items, ...existing.links.items },
      applied: [...new Set([...device.links.applied, ...existing.links.applied])] };
    save(key, { ...existing, links, receipts: { ...device.receipts, ...existing.receipts }, owners: { ...device.owners, ...existing.owners } });
    forgetEngineering(null);
  } else {
    save(key, device);
    save(engineeringKey(null), null);
  }
}
