import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { browserStorage } from "../lib/browserStorage";
import { forgetAssistantProfile, moveAssistantProfileToAccount, readAssistantProfile, useAssistantProfile } from "./assistantProfile";

let accountId: string | null = null;
vi.mock("./account", () => ({ usePlannerAccountId: () => accountId }));

const key = "orbyn-planner.assistant.local";
const defaults = {
  name: "Orb", shape: "round", color: "ink", rules: { remind: "ask", move: "ask" },
  speak: "need", paused: false, schedule: { morning: false, evening: false }, ran: {}, notes: [],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  accountId = null;
  for (const id of [null, "a", "b"]) forgetAssistantProfile(id);
});

it("returns null until First open saves even the defaults", () => {
  const { result, unmount } = renderHook(useAssistantProfile);
  expect(result.current.profile).toBeNull();
  expect(localStorage.getItem(key)).toBeNull();
  act(() => result.current.change({}));
  expect(result.current.profile).toEqual(defaults);
  unmount();
  expect(renderHook(useAssistantProfile).result.current.profile).toEqual(defaults);
});

it.each(["", "   "])("an empty or spaces-only name becomes Orb (%j)", (name) => {
  const { result } = renderHook(useAssistantProfile);
  act(() => result.current.change({ name }));
  expect(result.current.profile?.name).toBe("Orb");
});

it("trims a name and keeps 16 characters without splitting a surrogate pair", () => {
  const { result } = renderHook(useAssistantProfile);
  act(() => result.current.change({ name: "  123456789012345🌙x  " }));
  expect(result.current.profile?.name).toBe("123456789012345🌙");
});

it("a damaged field falls back alone", () => {
  const note = { id: "1", text: "Tea", at: "2026-12-01T12:00:00Z" };
  localStorage.setItem(key, JSON.stringify({
    name: "Ada", shape: "drop", color: "pink", rules: { remind: "free", move: "bad" },
    speak: "bad", paused: true, schedule: { morning: true, evening: 1 },
    ran: { morning: "2026-12-01", evening: false }, notes: [null, note],
  }));
  expect(renderHook(useAssistantProfile).result.current.profile).toEqual({
    ...defaults, name: "Ada", shape: "drop", rules: { remind: "free", move: "ask" },
    speak: "never", paused: true, schedule: { morning: true, evening: false },
    ran: { morning: "2026-12-01" }, notes: [note],
  });
});

it("two tabs keep both changes", () => {
  const { result } = renderHook(useAssistantProfile);
  localStorage.setItem(key, JSON.stringify({ ...defaults, name: "Ada" }));
  act(() => result.current.change({ color: "blue" }));
  expect(JSON.parse(localStorage.getItem(key) ?? "null")).toMatchObject({ name: "Ada", color: "blue" });
  localStorage.setItem(key, JSON.stringify({ ...defaults, name: "Sky" }));
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key })); });
  expect(result.current.profile?.name).toBe("Sky");
});

it("keeps each account's assistant apart", () => {
  const { result, rerender } = renderHook(useAssistantProfile);
  act(() => result.current.change({ name: "Local" }));
  accountId = "a";
  rerender();
  expect(result.current.profile).toBeNull();
  act(() => result.current.change({ name: "Ada" }));
  accountId = "b";
  rerender();
  expect(result.current.profile).toBeNull();
  accountId = "a";
  rerender();
  expect(result.current.profile?.name).toBe("Ada");
  accountId = null;
  rerender();
  expect(result.current.profile?.name).toBe("Local");
});

it("removes it with the account", () => {
  accountId = "a";
  const { result } = renderHook(useAssistantProfile);
  act(() => result.current.change({ name: "Ada" }));
  expect(localStorage.getItem("orbyn-planner.assistant.a")).toBeTruthy();
  act(() => forgetAssistantProfile("a"));
  expect(localStorage.getItem("orbyn-planner.assistant.a")).toBeNull();
  expect(result.current.profile).toBeNull();
});

it.each([true, false])("adding the device planner keeps the account's own assistant if present (%s)", (exists) => {
  const { result, rerender } = renderHook(useAssistantProfile);
  act(() => result.current.change({ name: "Local" }));
  accountId = "a";
  rerender();
  if (exists) act(() => result.current.change({}));
  act(() => moveAssistantProfileToAccount("a"));
  expect(result.current.profile?.name).toBe(exists ? "Orb" : "Local");
  expect(localStorage.getItem(key)).toBeNull();
});

const note = (text: string, minute = 0) => ({ id: text, text, at: new Date(Date.UTC(2026, 11, 29, 5, minute)).toISOString() });
const store = (key: string, name: string, notes: object[]) => localStorage.setItem(key, JSON.stringify({ name, notes }));
const texts = (id: string | null) => readAssistantProfile(id)?.notes.map(n => n.text);

it("adds the device's notes that the account does not have", () => {
  store("orbyn-planner.assistant.a", "Ada", [note("Tea", 1)]);
  store(key, "Local", [note("No calls", 0), note("tea", 2)]);
  expect(moveAssistantProfileToAccount("a")).toBe(0);
  expect(readAssistantProfile("a")?.name).toBe("Ada");
  expect(texts("a")).toEqual(["No calls", "Tea"]);
  expect(localStorage.getItem(key)).toBeNull();
});

it.each([49, 50])("keeps notes that do not fit on the device (%s in the account)", (count) => {
  store("orbyn-planner.assistant.a", "Ada", Array.from({ length: count }, (_, i) => note("A" + i, i)));
  store(key, "Local", [note("old", 0), note("new", 59)]);
  const left = count === 49 ? ["old"] : ["old", "new"];
  expect(moveAssistantProfileToAccount("a")).toBe(left.length);
  expect(texts("a")).toHaveLength(50);
  expect(texts("a")?.includes("new")).toBe(count === 49);
  expect(texts("a")).toContain("A0");
  expect(texts(null)).toEqual(left);
  expect(readAssistantProfile(null)?.name).toBe("Local");
});

it("keeps the device's notes when the account cannot be saved", () => {
  store(key, "Local", [note("No calls")]);
  vi.spyOn(browserStorage, "set").mockImplementation(() => { throw new Error("Full"); });
  expect(moveAssistantProfileToAccount("a")).toBe(1);
  expect(texts(null)).toEqual(["No calls"]);
});

it("storage that refuses a write keeps the value for the visit", () => {
  const { result, unmount } = renderHook(useAssistantProfile);
  vi.spyOn(browserStorage, "set").mockImplementation(() => { throw new Error("Full"); });
  act(() => result.current.change({ name: "Ada" }));
  unmount();
  expect(localStorage.getItem(key)).toBeNull();
  expect(renderHook(useAssistantProfile).result.current.profile?.name).toBe("Ada");
});
