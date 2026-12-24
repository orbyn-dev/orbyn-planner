import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { PREFS_KEY, PrefsProvider, usePrefs } from "./prefs";

const open = () => renderHook(usePrefs, { wrapper: PrefsProvider });

beforeEach(() => localStorage.clear());

describe("followed projects preference", () => {
  it.each([
    [undefined, null],
    ["a", null],
    [{}, null],
    [[], []],
    [["a", 4, "a", "b", "c", "d"], ["a", "b", "c"]],
  ])("reads stored %j as %j", (focusProjects, expected) => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ focusProjects }));
    expect(open().result.current.prefs.focusProjects).toEqual(expected);
  });

  it("keeps a saved choice across a remount", () => {
    const first = open();
    act(() => first.result.current.setPrefs({ focusProjects: ["b", "a"] }));
    first.unmount();
    expect(open().result.current.prefs.focusProjects).toEqual(["b", "a"]);
  });
});
