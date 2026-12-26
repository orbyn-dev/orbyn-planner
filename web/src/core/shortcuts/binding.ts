import { SHORTCUT_ACTIONS, type ShortcutId, type ShortcutMap } from "./actions";

/** The parts of a KeyboardEvent a binding is read from. */
export interface KeyPress { key: string; code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }

const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta", "CapsLock", "Fn"]);
const NAMED: Readonly<Record<string, string>> = { " ": "space", Enter: "enter", Escape: "escape", Tab: "tab", Backspace: "backspace", Delete: "delete", ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
const CODES: Readonly<Record<string, string>> = { Comma: ",", Period: ".", Slash: "/", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Minus: "-", Equal: "=", Backquote: "`" };
const SYMBOLS: Readonly<Record<string, string>> = { ctrl: "⌃", alt: "⌥", shift: "⇧", meta: "⌘", enter: "↩", space: "Space", escape: "⎋", tab: "⇥", backspace: "⌫", delete: "⌦", up: "↑", down: "↓", left: "←", right: "→" };

/** Option and Shift change the character, and some layouts need Shift for digits, so those fall back to the physical key. */
function keyName({ key, code }: KeyPress): string | null {
  if (MODIFIER_KEYS.has(key)) return null;
  const named = NAMED[key];
  if (named) return named;
  if (/^[a-z0-9]$/i.test(key)) return key.toLowerCase();
  const physical = /^(?:Key|Digit)([A-Z0-9])$/.exec(code)?.[1]?.toLowerCase() ?? CODES[code];
  return physical ?? (key.length === 1 ? key.toLowerCase() : /^F\d+$/.test(key) ? key.toLowerCase() : null);
}

/** The binding a key press makes, or null while only modifiers are held. */
export function bindingOf(press: KeyPress): string | null {
  const key = keyName(press);
  if (!key) return null;
  return [press.ctrlKey && "ctrl", press.altKey && "alt", press.shiftKey && "shift", press.metaKey && "meta", key].filter(Boolean).join("+");
}

/** "shift+meta+e" reads "⇧⌘E". */
export const formatBinding = (binding: string): string => binding.split("+").map((part) => SYMBOLS[part] ?? part.toUpperCase()).join("");

/** What macOS does with these, worded to follow "macOS uses ⌘Q to". */
export const RESERVED: Readonly<Record<string, string>> = {
  "meta+q": "quit", "shift+meta+q": "log out", "ctrl+meta+q": "lock the screen", "meta+w": "close the window", "meta+m": "minimise the window", "alt+meta+m": "minimise all windows",
  "meta+h": "hide the app", "alt+meta+h": "hide other apps", "ctrl+meta+f": "enter full screen", "meta+tab": "switch apps", "shift+meta+tab": "switch apps", "meta+`": "switch windows",
  "meta+space": "open Spotlight", "alt+meta+space": "open Finder search", "ctrl+meta+space": "show emoji", "alt+meta+escape": "force quit", "alt+meta+d": "hide the Dock",
  "shift+meta+3": "take a screenshot", "shift+meta+4": "take a screenshot", "shift+meta+5": "take a screenshot",
  "meta+z": "undo", "shift+meta+z": "redo", "meta+x": "cut", "meta+c": "copy", "meta+v": "paste", "alt+shift+meta+v": "paste without formatting", "meta+a": "select all",
};

export type ShortcutCheck =
  | { kind: "ok" }
  | { kind: "used"; by: ShortcutId }
  | { kind: "reserved"; use: string }
  /** Needs Command: a plain key would get in the way of typing. */
  | { kind: "invalid" };

/** Whether `binding` may be given to `id`. An action's own default is always a valid shape, so Return and Space can be restored. */
export function checkShortcut(id: ShortcutId, binding: string, shortcuts: ShortcutMap): ShortcutCheck {
  const use = RESERVED[binding];
  if (use) return { kind: "reserved", use };
  const own = SHORTCUT_ACTIONS.find((a) => a.id === id)!.binding === binding;
  if (!own && !binding.split("+").slice(0, -1).includes("meta")) return { kind: "invalid" };
  const by = SHORTCUT_ACTIONS.find((a) => a.id !== id && shortcuts[a.id] === binding);
  return by ? { kind: "used", by: by.id } : { kind: "ok" };
}
