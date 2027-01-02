import { expect, it, vi } from "vitest";
import type { Chat, ChatMessage } from "./assistantChats";
import { threadOf, writeTarget } from "./assistantThread";

const day = "2026-12-30";
const time = (hour: number) => new Date(2026, 11, 30, hour).toISOString();
const message = (id: string, hour: number): ChatMessage => ({ id, at: time(hour), ask: id, answer: null });
const chat = (id: string, hour: number, ...messages: ChatMessage[]): Chat => ({
  id, name: id, createdAt: time(hour), updatedAt: time(hour), messages,
});

it("joins two chats by time", () => {
  const first = chat("first", 9, message("a", 9), message("b", 11));
  const second = chat("second", 10, message("c", 10));
  expect(threadOf([first, second]).map(m => m.at)).toEqual([time(9), time(10), time(11)]);
});

it("keeps one copy of a message id", () => {
  const older = chat("old", 9, message("a", 10));
  const newer = chat("new", 10, { ...message("a", 10), ask: "changed" });
  for (const chats of [[older, newer], [newer, older]]) {
    expect(threadOf(chats)).toEqual([{ ...newer.messages[0], chatId: "new", day }]);
  }
});

it("orders equal times the same way each time", () => {
  const first = chat("first", 9, message("b", 10));
  const second = chat("second", 10, message("a", 10));
  for (const chats of [[first, second], [second, first]]) {
    expect(threadOf(chats).map(m => m.id)).toEqual(["a", "b"]);
  }
});

it("uses the local day", () => {
  vi.stubEnv("TZ", "Australia/Sydney");
  try {
    const at = "2026-12-29T14:00:00.000Z";
    const chats = [{ ...chat("night", 1, { ...message("a", 1), at }), createdAt: at }];
    expect(threadOf(chats)[0]?.day).toBe(day);
    expect(writeTarget(chats, day)).toBe("night");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("starts a new stretch each day", () => {
  const yesterday = { ...chat("old", -1, message("a", 11)), updatedAt: time(11) };
  expect(writeTarget([yesterday], day)).toBeNull();
  expect(writeTarget([chat("first", 9), yesterday, chat("second", 10)], day)).toBe("second");
});

it("changes no stored chat", () => {
  const chats = [chat("first", 9, message("b", 11), message("a", 9)), chat("second", 10)];
  const before = structuredClone(chats);
  const thread = threadOf(chats);
  writeTarget(chats, day);
  expect(chats).toEqual(before);
  expect(thread[0]).toEqual({ ...before[0]!.messages[1], chatId: "first", day });
});
