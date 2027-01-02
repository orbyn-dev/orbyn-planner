import { expect, it } from "vitest";
import { pageName } from "./pageNames";

it.each([
  ["/", "Today"], ["/today", "Today"], ["/tasks", "Tasks"], ["/calendar", "Calendar"],
  ["/lists", "Lists"], ["/projects", "Projects"], ["/notifications", "Notifications"],
  ["/completed", "Completed and deleted"], ["/settings", "Settings"],
])("names %s", (path, name) => {
  expect(pageName(path, { projects: [] }, "Orb")).toBe(name);
});

it("uses the current project name and falls back when the project is gone or invalid", () => {
  const path = "/projects/a%2Fb";
  expect(pageName(path, { projects: [{ id: "a/b", name: "Work" }] }, "Orb")).toBe("Work");
  expect(pageName(path, { projects: [] }, "Orb")).toBe("Project");
  expect(pageName("/projects/%zz", { projects: [] }, "Orb")).toBe("Project");
});
