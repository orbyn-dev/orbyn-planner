import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setMemoryOnly } from "../lib/browserStorage";
import { followedKey, forgetFollowed, moveFollowedToAccount, readFollowed, useFollowedChoice, writeFollowed } from "./followedChoice";

const open = (accountId: string | null) => renderHook(({ id }) => useFollowedChoice(id), { initialProps: { id: accountId } });

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  setMemoryOnly(false);
  for (const id of [null, "a", "b"]) forgetFollowed(id);
});

describe("followed projects choice", () => {
  it.each([
    [undefined, null],
    ["a", null],
    [{}, null],
    [[], []],
    [["a", 4, "a", "b", "c", "d"], ["a", "b", "c"]],
  ])("reads stored %j as %j", (stored, expected) => {
    if (stored !== undefined) localStorage.setItem(followedKey("a"), JSON.stringify(stored));
    expect(open("a").result.current[0]).toEqual(expected);
  });

  it("reads broken storage as no choice", () => {
    localStorage.setItem(followedKey("a"), "{");
    expect(open("a").result.current[0]).toBeNull();
  });

  it("keeps a saved choice, in order, across a remount", () => {
    const first = open("a");
    act(() => first.result.current[1](["y", "x"]));
    expect(first.result.current[0]).toEqual(["y", "x"]);
    first.unmount();
    expect(open("a").result.current[0]).toEqual(["y", "x"]);
  });

  it("keeps each account's choice, and the device's own, apart", () => {
    const view = open("a");
    act(() => view.result.current[1](["a1"]));
    view.rerender({ id: "b" });
    expect(view.result.current[0]).toBeNull();
    act(() => view.result.current[1](["b1"]));
    view.rerender({ id: null });
    expect(view.result.current[0]).toBeNull();
    act(() => view.result.current[1]([]));
    view.rerender({ id: "a" });
    expect(view.result.current[0]).toEqual(["a1"]);
    expect([readFollowed("b"), readFollowed(null)]).toEqual([["b1"], []]);
  });

  it("shows a choice moved from the device at once", () => {
    writeFollowed(null, ["p"]);
    const view = open("a");
    act(() => moveFollowedToAccount("a"));
    expect(view.result.current[0]).toEqual(["p"]);
    expect(readFollowed(null)).toBeNull();
  });

  it("keeps an account's empty choice when the device's is moved", () => {
    writeFollowed(null, ["p"]);
    writeFollowed("a", []);
    moveFollowedToAccount("a");
    expect(readFollowed("a")).toEqual([]);
  });

  it("holds the choice for this visit when storage refuses it", () => {
    const refuse = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const view = open("a");
    act(() => view.result.current[1](["p"]));
    expect(refuse).toHaveBeenCalled();
    expect(view.result.current[0]).toEqual(["p"]);
    act(() => forgetFollowed("a"));
    expect(view.result.current[0]).toBeNull();
  });

  it("writes nothing to storage while the account is held in memory only", () => {
    setMemoryOnly(true);
    const view = open("a");
    act(() => view.result.current[1](["p"]));
    expect(view.result.current[0]).toEqual(["p"]);
    expect(localStorage.length).toBe(0);
  });
});
