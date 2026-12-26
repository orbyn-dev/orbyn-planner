import { expect, it } from "vitest";
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS } from "./actions";
import { bindingOf, checkShortcut, formatBinding } from "./binding";

it.each([
  ["Dead", "KeyN", "alt+meta+n"],
  ["˜", "KeyN", "alt+meta+n"],
  ["!", "Digit1", "shift+meta+1"],
  ["{", "BracketLeft", "shift+meta+["],
  ["}", "BracketRight", "shift+meta+]"],
  ["&", "Digit1", "meta+1"],
  ["é", "Digit2", "meta+2"],
  ["т", "KeyN", "meta+n"],
  ["N", "KeyN", "meta+n"],
  ["a", "KeyQ", "meta+a"],
  ["b", "KeyN", "meta+b"],
  ["F12", "F12", "meta+f12"],
])("reads %s on %s", (key, code, binding) => {
  expect(bindingOf({ key, code, metaKey: true, ctrlKey: false, altKey: binding.includes("alt"), shiftKey: binding.includes("shift") })).toBe(binding);
});

it("ignores modifiers and unknown keys", () => {
  for (const key of ["Meta", "Control", "Alt", "Shift", "AltGraph", "CapsLock", "Fn", "F99", "Unidentified"]) {
    expect(bindingOf({ key, code: key, metaKey: true, ctrlKey: true, altKey: true, shiftKey: true })).toBeNull();
  }
});

it("keeps every default unique, assignable and named", () => {
  expect(Object.keys(DEFAULT_SHORTCUTS)).toHaveLength(SHORTCUT_ACTIONS.length);
  for (const { id, binding } of SHORTCUT_ACTIONS) {
    expect(checkShortcut(id, binding, DEFAULT_SHORTCUTS)).toEqual({ kind: "ok" });
  }
  expect(formatBinding("ctrl+alt+shift+meta+f12")).toBe("⌃⌥⇧⌘F12");
});

it("accepts only recordable Command chords except for the two focused controls", () => {
  for (const binding of ["enter", "space", "n", "meta+", "meta+meta+n", "meta+shift+n", "meta+N", "meta+f25", "meta+garbage", "meta++", "constructor"]) {
    expect(checkShortcut("today", binding, DEFAULT_SHORTCUTS)).toEqual({ kind: "invalid" });
  }
  expect(checkShortcut("today", "meta+3", DEFAULT_SHORTCUTS)).toEqual({ kind: "used", by: "calendar" });
});

it("protects macOS commands and text editing", () => {
  for (const binding of ["meta+q", "alt+shift+meta+q", "alt+meta+w", "ctrl+shift+meta+4", "meta+backspace", "shift+meta+left", "meta+c", "meta+f"]) {
    expect(checkShortcut("tasks", binding, DEFAULT_SHORTCUTS).kind).toBe("reserved");
  }
});
