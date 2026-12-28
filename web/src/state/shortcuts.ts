import { useSyncExternalStore } from "react";
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, type ShortcutId, type ShortcutMap } from "../core/shortcuts/actions";
import { bindingOf, checkShortcut, formatBinding } from "../core/shortcuts/binding";
import { browserStorage, isMemoryOnly } from "../lib/browserStorage";
import { isDesktop } from "../lib/platform";
import { isApple } from "../lib/shortcuts";

const KEY = "orbyn-planner-shortcuts";
const listeners = new Set<() => void>();
let current: ShortcutMap | null = null;
let recording = false;

/** Changeable shortcuts are a feature of the Mac app only. */
export const hasMacShortcuts = (): boolean => isDesktop() && isApple();

/** Only the differences from the defaults are saved, so a new default reaches people who never changed that action. */
function load(): ShortcutMap {
  let saved: unknown;
  try {
    saved = JSON.parse(browserStorage.get(KEY) ?? "null");
  } catch { return DEFAULT_SHORTCUTS; }
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return DEFAULT_SHORTCUTS;

  const next: Record<ShortcutId, string | null> = { ...DEFAULT_SHORTCUTS };
  for (const { id } of SHORTCUT_ACTIONS) {
    const value = (saved as Record<string, unknown>)[id];
    if (value === null) next[id] = null;
    if (typeof value !== "string") continue;
    const { kind } = checkShortcut(id, value, DEFAULT_SHORTCUTS);
    if (kind === "ok" || kind === "used") next[id] = value;
  }

  // Resolve after applying all changes so swaps survive. Restoring a default can displace another override.
  let restored: boolean;
  do {
    restored = false;
    const taken = new Set<string>();
    for (const { id, binding } of SHORTCUT_ACTIONS) {
      if (next[id] === binding) taken.add(binding);
    }
    for (const { id, binding } of SHORTCUT_ACTIONS) {
      const value = next[id];
      if (value === null || value === binding) continue;
      if (taken.has(value)) {
        next[id] = binding;
        restored = true;
      } else taken.add(value);
    }
  } while (restored);
  return next;
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== KEY && event.key !== null) return;
    if (!hasMacShortcuts() || isMemoryOnly()) return;
    current = load();
    listeners.forEach((listener) => listener());
  });
}

export const getShortcuts = (): ShortcutMap => (current ??= load());

function save(next: ShortcutMap): void {
  current = next;
  try {
    const changed = Object.fromEntries(SHORTCUT_ACTIONS.filter((a) => next[a.id] !== a.binding).map((a) => [a.id, next[a.id]]));
    if (Object.keys(changed).length) browserStorage.set(KEY, JSON.stringify(changed));
    else browserStorage.remove(KEY);
  } catch { /* kept for this session */ }
  listeners.forEach((listener) => listener());
}

export function subscribeShortcuts(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const useShortcuts = (): ShortcutMap => useSyncExternalStore(subscribeShortcuts, getShortcuts);

/** Gives `id` this binding. Any other action that had it is left without one, so two never share. Returns false when it is not allowed. */
export function setShortcut(id: ShortcutId, binding: string | null): boolean {
  const now = getShortcuts();
  if (binding === null) { save({ ...now, [id]: null }); return true; }
  const check = checkShortcut(id, binding, now);
  if (check.kind === "reserved" || check.kind === "invalid") return false;
  save({ ...now, ...(check.kind === "used" ? { [check.by]: null } : {}), [id]: binding });
  return true;
}

export const resetShortcuts = (): void => save({ ...DEFAULT_SHORTCUTS });

/** While Settings records a new shortcut, no action may run. */
export const setRecordingShortcut = (on: boolean): void => { recording = on; };
export const isRecordingShortcut = (): boolean => recording;

const editingKeys = new Set(["Enter", " ", "Tab", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

function editing(event: KeyboardEvent): boolean {
  if (!editingKeys.has(event.key)) return false;
  const target = event.target instanceof Element ? event.target : document.activeElement;
  const field = target?.closest("input, textarea, select, [contenteditable]");
  return !!field && field.getAttribute("contenteditable") !== "false";
}

/** Which of `ids` this key press runs in the Mac app, if any. */
export function matchShortcut(event: KeyboardEvent, ids: readonly ShortcutId[]): ShortcutId | null {
  if (!hasMacShortcuts() || recording || event.defaultPrevented || event.repeat || event.isComposing || editing(event)) return null;
  const binding = bindingOf(event);
  if (!binding) return null;
  const shortcuts = getShortcuts();
  return ids.find((id) => shortcuts[id] === binding) ?? null;
}

/** "⌘N", or null when the person removed it or this is not the Mac app. */
export const shortcutText = (id: ShortcutId, shortcuts: ShortcutMap = getShortcuts()): string | null => {
  const binding = hasMacShortcuts() ? shortcuts[id] : null;
  return binding ? formatBinding(binding) : null;
};

/** For tests: forget what is in memory and read storage again. */
export function reloadShortcuts(): void {
  current = null;
  recording = false;
  listeners.forEach((listener) => listener());
}
