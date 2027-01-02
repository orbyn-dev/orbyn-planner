import { expect, it } from "vitest";
import { PREFS_KEY, readPrefs, readSidebarPages } from "./prefs";

it.each([
  ["missing", undefined, ["/assistant", "/projects"]],
  ["null", null, ["/assistant", "/projects"]],
  ["a string", "/tasks", ["/assistant", "/projects"]],
  ["unknown pages", ["/lists", "/tasks", "/other"], ["/tasks"]],
  ["duplicates", ["/projects", "/projects"], ["/projects"]],
  ["wrong order", ["/progress", "/tasks", "/today"], ["/today", "/tasks", "/progress"]],
  ["an empty array", [], []],
])("readSidebarPages handles %s", (_, raw, expected) => {
  expect(readSidebarPages(raw)).toEqual(expected);
});

it("keeps older preferences and adds the default placement", () => {
  const saved = { weekStart: "sat", weekDays: 5, reminders: true, quiet: { enabled: false, from: "21:00", to: "06:00" } };
  localStorage.setItem(PREFS_KEY, JSON.stringify(saved));
  expect(readPrefs()).toEqual({ ...saved, sidebarPages: ["/assistant", "/projects"] });
});
