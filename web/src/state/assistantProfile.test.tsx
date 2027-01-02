import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { browserStorage } from "../lib/browserStorage";
import { forgetAssistantProfile, moveAssistantProfileToAccount, useAssistantProfile } from "./assistantProfile";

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

it("storage that refuses a write keeps the value for the visit", () => {
  const { result, unmount } = renderHook(useAssistantProfile);
  vi.spyOn(browserStorage, "set").mockImplementation(() => { throw new Error("Full"); });
  act(() => result.current.change({ name: "Ada" }));
  unmount();
  expect(localStorage.getItem(key)).toBeNull();
  expect(renderHook(useAssistantProfile).result.current.profile?.name).toBe("Ada");
});
