import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, type ShortcutId, type ShortcutMap } from "./actions";

/** The parts of a KeyboardEvent a binding is read from. */
export interface KeyPress { key: string; code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }

const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta", "CapsLock", "Fn"]);
const NAMED: Readonly<Record<string, string>> = { " ": "space", Enter: "enter", Escape: "escape", Tab: "tab", Backspace: "backspace", Delete: "delete", ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
const CODES: Readonly<Record<string, string>> = { Comma: ",", Period: ".", Slash: "/", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Minus: "-", Equal: "=", Backquote: "`" };
const SYMBOLS: Readonly<Record<string, string>> = { ctrl: "⌃", alt: "⌥", shift: "⇧", meta: "⌘", enter: "↩", space: "Space", escape: "⎋", tab: "⇥", backspace: "⌫", delete: "⌦", up: "↑", down: "↓", left: "←", right: "→" };

const KEYS = new Set([...Object.values(NAMED), ...Object.values(CODES)]);
const isKey = (key: string): boolean => KEYS.has(key) || /^(?:[a-z0-9]|f(?:[1-9]|1[0-9]|2[0-4]))$/.test(key);

/** Follow typed letters across layouts. Dead keys, shifted symbols and non-Latin keys need the physical fallback. */
function keyName({ key, code }: KeyPress): string | null {
  if (MODIFIER_KEYS.has(key)) return null;
  if (Object.hasOwn(NAMED, key)) return NAMED[key]!;
  if (/^[a-z0-9]$/i.test(key)) return key.toLowerCase();
  if (/^F[0-9]+$/.test(key)) return isKey(key.toLowerCase()) ? key.toLowerCase() : null;
  if (/^Key[A-Z]$/.test(code) || /^Digit[0-9]$/.test(code)) return code.slice(-1).toLowerCase();
  if (Object.hasOwn(CODES, code)) return CODES[code]!;
  return key.length === 1 && KEYS.has(key) ? key : null;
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
  "alt+shift+meta+q": "log out immediately", "alt+meta+w": "close all windows", "shift+meta+`": "switch windows",
  "ctrl+shift+meta+3": "copy a screenshot", "ctrl+shift+meta+4": "copy a screenshot",
  "shift+meta+6": "capture the Touch Bar", "ctrl+shift+meta+6": "copy a Touch Bar screenshot",
  "alt+meta+8": "toggle zoom", "alt+meta+=": "zoom in", "alt+meta+-": "zoom out",
  "meta+.": "cancel", "meta+f": "find", "meta+g": "find next", "shift+meta+g": "find previous",
  "shift+meta+v": "paste without formatting", "meta+e": "use the selection for Find", "meta+;": "check spelling",
  "meta+b": "toggle bold", "meta+i": "toggle italics", "meta+u": "toggle underline",
  "meta+backspace": "delete to the start of the line", "meta+delete": "delete to the end of the line",
  "meta+left": "move to the start of the line", "meta+right": "move to the end of the line",
  "meta+up": "move to the start of the document", "meta+down": "move to the end of the document",
  "shift+meta+left": "select to the start of the line", "shift+meta+right": "select to the end of the line",
  "shift+meta+up": "select to the start of the document", "shift+meta+down": "select to the end of the document",
};

export type ShortcutCheck =
  | { kind: "ok" }
  | { kind: "used"; by: ShortcutId }
  | { kind: "reserved"; use: string }
  /** Needs Command: a plain key would get in the way of typing. */
  | { kind: "invalid" };

/** Whether `binding` may be given to `id`. An action's own default is always a valid shape, so Return and Space can be restored. */
export function checkShortcut(id: ShortcutId, binding: string, shortcuts: ShortcutMap): ShortcutCheck {
  if (Object.hasOwn(RESERVED, binding)) return { kind: "reserved", use: RESERVED[binding]! };
  const key = /^(?:ctrl\+)?(?:alt\+)?(?:shift\+)?meta\+(.+)$/.exec(binding)?.[1];
  if (DEFAULT_SHORTCUTS[id] !== binding && (!key || !isKey(key))) return { kind: "invalid" };
  const by = SHORTCUT_ACTIONS.find((a) => a.id !== id && shortcuts[a.id] === binding);
  return by ? { kind: "used", by: by.id } : { kind: "ok" };
}
