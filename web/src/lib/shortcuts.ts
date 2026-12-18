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
