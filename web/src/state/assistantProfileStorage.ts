import { browserStorage } from "../lib/browserStorage";

const prefix = "orbyn-planner.assistant.";
export const profileKey = (accountId: string | null) => prefix + (accountId ?? "local");
const unsaved = new Map<string, string>();
const listeners = new Set<() => void>();

export function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(prefix)) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function load(key: string): string | null {
  try {
    return unsaved.get(key) ?? browserStorage.get(key);
  } catch {
    return null;
  }
}

export function save(key: string, raw: string, fallback = true) {
  try {
    browserStorage.set(key, raw);
    unsaved.delete(key);
  } catch {
    if (!fallback) return false;
    unsaved.set(key, raw);
  }
  listeners.forEach(listener => listener());
  return !unsaved.has(key);
}

export function forgetAssistantProfile(accountId: string | null): void {
  const key = profileKey(accountId);
  unsaved.delete(key);
  try {
    browserStorage.remove(key);
  } catch {
    // Storage is unavailable.
  }
  listeners.forEach(listener => listener());
}
