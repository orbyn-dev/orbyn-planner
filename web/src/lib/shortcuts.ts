import { isDesktop } from "./platform";

/** A Mac holds Command; every other system holds Control. */
export const isApple = (): boolean => /Mac/i.test(navigator.platform || navigator.userAgent);

/** "⌘N" on a Mac, "Ctrl+N" elsewhere. */
export const shortcutHint = (key: string): string => (isApple() ? `⌘${key}` : `Ctrl+${key}`);

/**
 * New task and Settings have shortcuts in the desktop app only: a browser keeps Ctrl+N and Ctrl+, for itself. Control is left alone on a
 * Mac, where Ctrl+N moves the caret down a line.
 */
export function isAppShortcut(event: KeyboardEvent, key: string): boolean {
  if (!isDesktop() || event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.shiftKey) return false;
  const held = isApple() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return held && event.key.toLowerCase() === key;
}

export const shortcutTitle = (label: string, hint: string | null): string => hint ? `${label} (${hint})` : label;

// aria-keyshortcuts takes KeyboardEvent key names, not the symbols shown on screen.
const ariaKeys: Record<string, string> = {
  ctrl: "Control", alt: "Alt", shift: "Shift", meta: "Meta", enter: "Enter", space: "Space",
  escape: "Escape", tab: "Tab", backspace: "Backspace", delete: "Delete",
  up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight",
};

export const ariaShortcut = (binding: string | null): string | undefined =>
  binding?.split("+").map((part) => ariaKeys[part] ?? part.toUpperCase()).join("+");
