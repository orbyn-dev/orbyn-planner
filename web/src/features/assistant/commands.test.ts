import { expect, it } from "vitest";
import { COMMANDS, matchCommands } from "./index";

it("lists the commands that match", () => {
  expect(matchCommands("/")).toEqual(["new", "clear", "chats", "plan", "review"]);
  expect(matchCommands("/c")).toEqual(["clear", "chats"]);
  expect(matchCommands("/REVIEW")).toEqual(["review"]);
  expect(matchCommands("/zzz")).toEqual([]);
  for (const text of ["1/2 cup", "/new task", "", " /new", "/new ", "/1", "/new\n"]) {
    expect(matchCommands(text)).toBeNull();
  }
  expect(COMMANDS).toEqual([
    { name: "new", help: "Start a new chat. This one stays in your chats" },
    { name: "clear", help: "Clear the messages in this chat" },
    { name: "chats", help: "Find an earlier chat" },
    { name: "plan", help: "Plan tomorrow from what is left" },
    { name: "review", help: "Review today" },
  ]);
});
