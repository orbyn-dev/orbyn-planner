import { expect, it } from "vitest";
import type { ThreadMessage } from "./assistantThread";
import { validChat } from "./chatRecords";
import { conversationsOf, findIn } from "./conversations";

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

it("finds words in questions, answers and plan titles", () => {
  const first = message("Budget", "10:00");
  const second = message("receipts", "10:10");
  second.answer = { kind: "text", text: "Paid", steps: [], end: "done", proposal: null };
  const weekend = message("Weekend", "12:00");
  weekend.answer = { kind: "proposal", state: "open", value: { day, skippedRepeating: 0, rows: [
    { id: "r", title: "release check", taskId: "t", create: null, projectId: null, due: day, wasDue: day, reminder: null },
  ] } };
  const list = conversationsOf([first, second, weekend]);
  for (const query of ["bud", "RECEIPTS", "paid"]) expect(findIn(list, query)).toEqual([list[0]]);
  expect(findIn(list, "RELEASE")).toEqual([list[1]]);
  expect(findIn(list, "zzz")).toEqual([]);
  expect(findIn(list, " ")).toEqual([list[1], list[0]]);
});

it("keeps old chats and drops damaged refs", () => {
  const m = message("a", "10:00");
  for (const refs of [undefined, ["b"], "b", ["b", 2], ["a", "b", "c", "d"]]) {
    const chat = { id: "c", name: "", createdAt: m.at, updatedAt: m.at, messages: [{ ...m, refs }] };
    expect(validChat(chat)).toBe(true);
    expect(chat.messages[0]?.refs).toEqual(Array.isArray(refs) && refs.length === 1 ? ["b"] : undefined);
  }
});
