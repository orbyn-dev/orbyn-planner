import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_SHORTCUTS } from "../core/shortcuts/actions";
import { browserStorage, holdMemoryOnly } from "../lib/browserStorage";
import {
  getShortcuts, isRecordingShortcut, matchShortcut, reloadShortcuts, resetShortcuts,
  setRecordingShortcut, setShortcut, shortcutText, subscribeShortcuts,
} from "./shortcuts";

const key = "orbyn-planner-shortcuts";

beforeEach(() => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem(key);
  reloadShortcuts();
});

it("ignores damaged data, unknown actions and reserved or malformed keys", () => {
  localStorage.setItem(key, "{");
  expect(getShortcuts()).toEqual(DEFAULT_SHORTCUTS);
  localStorage.setItem(key, JSON.stringify({ unknown: "meta+j", today: "meta+q", tasks: "meta+bad", search: false, calendar: null }));
  reloadShortcuts();
  expect(getShortcuts()).toEqual({ ...DEFAULT_SHORTCUTS, calendar: null });
});

it("keeps unchanged defaults even when rejecting one override invalidates another", () => {
  localStorage.setItem(key, JSON.stringify({ today: "meta+2", tasks: "meta+3", projects: "meta+0", search: "meta+0" }));
  expect(getShortcuts()).toEqual({ ...DEFAULT_SHORTCUTS, search: "meta+0" });
});

it("keeps Progress on Command-9 when a saved override claims it", () => {
  localStorage.setItem(key, JSON.stringify({ projects: "meta+9", search: "meta+9" }));
  expect(getShortcuts()).toEqual({ ...DEFAULT_SHORTCUTS, progress: "meta+9" });
});

it("persists transfers, swaps and removals and drops storage after reset", () => {
  expect(setShortcut("today", "meta+3")).toBe(true);
  expect(shortcutText("calendar")).toBeNull();
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ today: "meta+3", calendar: null });
  reloadShortcuts();
  expect(getShortcuts().calendar).toBeNull();
  setShortcut("calendar", "meta+1");
  setShortcut("search", null);
  reloadShortcuts();
  expect(getShortcuts()).toEqual({ ...DEFAULT_SHORTCUTS, today: "meta+3", calendar: "meta+1", search: null });
  expect(setShortcut("search", "meta+q")).toBe(false);
  expect(setShortcut("search", "meta+bad")).toBe(false);
  resetShortcuts();
  expect(getShortcuts()).toEqual(DEFAULT_SHORTCUTS);
  expect(localStorage.getItem(key)).toBeNull();
  setShortcut("today", null);
  setShortcut("today", "meta+1");
  expect(localStorage.getItem(key)).toBeNull();
});

it("keeps changes in memory if storage is blocked", () => {
  for (const method of ["get", "set", "remove"] as const) {
    vi.spyOn(browserStorage, method).mockImplementation(() => { throw new Error("blocked"); });
  }
  expect(getShortcuts()).toEqual(DEFAULT_SHORTCUTS);
  setShortcut("today", "meta+9");
  expect(shortcutText("today")).toBe("⌘9");
  resetShortcuts();
  expect(getShortcuts()).toEqual(DEFAULT_SHORTCUTS);
});

it("updates subscribers from another window without ending recording", () => {
  const listener = vi.fn();
  const unsubscribe = subscribeShortcuts(listener);
  try {
    getShortcuts();
    setRecordingShortcut(true);
    localStorage.setItem(key, JSON.stringify({ today: null }));
    window.dispatchEvent(new StorageEvent("storage", { key: "other" }));
    expect(listener).not.toHaveBeenCalled();
    window.dispatchEvent(new StorageEvent("storage", { key }));
    expect(listener).toHaveBeenCalledOnce();
    expect(getShortcuts().today).toBeNull();
    expect(isRecordingShortcut()).toBe(true);
    localStorage.clear();
    window.dispatchEvent(new StorageEvent("storage"));
    expect(getShortcuts()).toEqual(DEFAULT_SHORTCUTS);
  } finally {
    unsubscribe();
  }
});

it("ignores storage events while this window keeps changes in memory only", () => {
  const release = holdMemoryOnly();
  try {
    setShortcut("today", "meta+9");
    const snapshot = getShortcuts();
    window.dispatchEvent(new StorageEvent("storage", { key }));
    expect(getShortcuts()).toBe(snapshot);
    expect(localStorage.getItem(key)).toBeNull();
  } finally {
    release();
  }
});

it("matches only on Mac desktop and suspends matches during recording", () => {
  const event = new KeyboardEvent("keydown", { key: "1", metaKey: true });
  expect(matchShortcut(event, ["today"])).toBe("today");
  setRecordingShortcut(true);
  expect(matchShortcut(event, ["today"])).toBeNull();
  setRecordingShortcut(false);
  for (const platform of ["Win32", "Linux x86_64"]) {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    expect(matchShortcut(event, ["today"])).toBeNull();
  }
  vi.unstubAllGlobals();
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  expect(matchShortcut(event, ["today"])).toBeNull();
});

it.each(["Enter", " ", "Tab", "Backspace", "Delete", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"])(
  "leaves modified %j to editable fields while allowing Command letters and digits", (key) => {
    const named = key === " " ? "space" : key.replace("Arrow", "").toLowerCase();
    expect(setShortcut("search", "ctrl+alt+meta+" + named)).toBe(true);
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    const child = editor.appendChild(document.createElement("span"));
    for (const field of [document.createElement("input"), document.createElement("textarea"), child]) {
      const press = (key: string, altKey = false) => {
        const event = new KeyboardEvent("keydown", { key, metaKey: true, altKey, ctrlKey: altKey });
        field.dispatchEvent(event);
        return matchShortcut(event, ["search", "new-task", "tasks"]);
      };
      expect(press(key, true)).toBeNull();
      expect(press("n")).toBe("new-task");
      expect(press("2")).toBe("tasks");
    }
  },
);
