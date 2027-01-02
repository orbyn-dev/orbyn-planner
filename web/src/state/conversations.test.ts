import { expect, it } from "vitest";
import type { ThreadMessage } from "./assistantThread";
import { conversationsOf } from "./conversations";

const day = "2026-12-30";
function message(id: string, time: string, date = day): ThreadMessage {
  return { id, at: new Date(date + "T" + time).toISOString(), ask: id, answer: null, chatId: "chat", day: date };
}

it("splits at a gap", () => {
  const a = message("a", "10:00");
  const b = message("b", "10:59");
  const c = message("c", "12:00");
  expect(conversationsOf([a, b, c])).toEqual([
    { id: "a", day, start: a.at, messages: [a, b] },
    { id: "c", day, start: c.at, messages: [c] },
  ]);
  expect(conversationsOf([a, message("d", "11:00")])).toHaveLength(2);
  expect(conversationsOf([message("e", "23:50"), message("f", "00:05", "2026-12-31")])).toHaveLength(2);
});

it("keeps its place as the chat grows", () => {
  const thread = [message("a", "10:00"), message("b", "12:00")];
  expect(conversationsOf(thread).map(c => c.id)).toEqual(["a", "b"]);
  expect(conversationsOf([...thread, message("c", "12:10")]).map(c => c.id)).toEqual(["a", "b"]);
});
