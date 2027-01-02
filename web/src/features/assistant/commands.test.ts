import { expect, it } from "vitest";
import { COMMANDS, matchCommands } from "./index";

it("lists the commands that match", () => {
  expect(matchCommands("/")).toEqual(["plan", "review"]);
  expect(matchCommands("/c")).toEqual([]);
  expect(matchCommands("/REVIEW")).toEqual(["review"]);
  expect(matchCommands("/zzz")).toEqual([]);
  for (const text of ["1/2 cup", "/new task", "", " /new", "/new ", "/1", "/new\n"]) {
    expect(matchCommands(text)).toBeNull();
  }
  expect(COMMANDS).toEqual([
    { name: "plan", help: "Plan tomorrow from what is left" },
    { name: "review", help: "Review today" },
  ]);
});
