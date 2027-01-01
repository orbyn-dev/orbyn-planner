import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { threadOf } from "./assistantThread";
import { setMemoryOnly } from "../lib/browserStorage";
import { changeChat, deleteAllChats, deleteChat, forgetChats, moveChatsToAccount, saveChat, useChats, type Chat } from "./assistantChats";

const at = "2026-12-29T05:40:00.000Z";
const message = (id: string) => ({ id, at, ask: id, answer: null });
const chat: Chat = { id: "c", name: "Plan", createdAt: at, updatedAt: at, messages: [message("first")] };

beforeEach(() => vi.stubGlobal("indexedDB", new IDBFactory()));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setMemoryOnly(false);
});

async function read(owner: string | null) {
  const view = renderHook(() => useChats(owner));
  await waitFor(() => expect(view.result.current.ready).toBe(true));
  view.unmount();
  return view.result.current;
}

it("keeps chats after a restart", async () => {
  await saveChat(null, chat);
  await saveChat(null, { ...chat, id: "empty", messages: [] });
  expect(await read(null)).toEqual({ ready: true, saved: true, chats: [chat] });
  expect(await indexedDB.databases()).toContainEqual({ name: "orbyn-planner-chats", version: 1 });
});

it("keeps each account's chats apart", async () => {
  await saveChat("A", chat);
  await saveChat("B", { ...chat, name: "B" });
  const view = renderHook((owner: string | null) => useChats(owner), { initialProps: "A" as string | null });
  await waitFor(() => expect(view.result.current.chats).toEqual([chat]));
  view.rerender(null);
  expect(view.result.current.chats).toEqual([]);
  view.rerender("B");
  await waitFor(() => expect(view.result.current.chats).toEqual([{ ...chat, name: "B" }]));
  view.rerender("A");
  await waitFor(() => expect(view.result.current.chats).toEqual([chat]));
});

it("removes an account's chats with its planner", async () => {
  await saveChat("A", chat);
  await saveChat(null, chat);
  await forgetChats("A");
  expect((await read("A")).chats).toEqual([]);
  expect((await read(null)).chats).toEqual([chat]);
});

it("moves device chats once and keeps the destination history", async () => {
  await saveChat("A", { ...chat, id: "other" });
  await saveChat(null, chat);
  await moveChatsToAccount("A");
  await moveChatsToAccount("B");
  expect((await read("A")).chats).toHaveLength(2);
  expect((await read("B")).chats).toEqual([]);
  expect((await read(null)).chats).toEqual([]);
});

it("moves a day that both planners have without losing or repeating a message", async () => {
  const day = (own: string, minute: string): Chat => ({ id: "day:2026-12-29", name: own, createdAt: at, updatedAt: `2026-12-29T05:${minute}:00.000Z`,
    messages: [{ ...message("morning:2026-12-29"), from: "assistant", ask: "", answer: { kind: "text", text: own, steps: [], end: "done", proposal: null } },
      { ...message(own), at: `2026-12-29T05:${minute}:00.000Z` }] });
  await saveChat("A", day("account", "50"));
  await saveChat(null, { ...chat, id: "older", messages: [message("older")] });
  await saveChat(null, { ...day("device", "45"), messages: [...day("device", "45").messages, { ...message("linked"), refs: ["device"], at: "2026-12-29T05:55:00.000Z" }] });
  await moveChatsToAccount("A");
  const { chats } = await read("A");
  expect(chats.map(c => c.id).sort()).toEqual(["day:2026-12-29", "older"]);
  const shared = chats.find(c => c.id === "day:2026-12-29")!;
  expect(shared.messages.map(m => m.id)).toEqual(["morning:2026-12-29", "device", "account", "linked"]);
  expect(shared.messages[0]!.answer).toMatchObject({ text: "account" });
  expect(shared.updatedAt).toBe("2026-12-29T05:50:00.000Z");
  const thread = threadOf(chats);
  expect(thread.filter(m => m.id === "morning:2026-12-29")).toHaveLength(1);
  expect(thread.find(m => m.id === "linked")?.refs).toEqual(["device"]);
  expect((await read(null)).chats).toEqual([]);
});

it("writes nothing while storage is memory only", async () => {
  const open = vi.spyOn(indexedDB, "open");
  setMemoryOnly(true);
  await saveChat("A", chat);
  expect(await read("A")).toEqual({ chats: [chat], ready: true, saved: false });
  await deleteAllChats("A");
  await moveChatsToAccount("A");
  expect(open).not.toHaveBeenCalled();
  setMemoryOnly(false);
  expect((await read("A")).chats).toEqual([]);
});

it("keeps both tabs' messages", async () => {
  await saveChat(null, chat);
  const stale = (await read(null)).chats[0]!;
  await saveChat(null, { ...chat, messages: [...chat.messages, message("other tab")] });
  await saveChat(null, { ...stale, messages: [...stale.messages, message("here")] });
  expect((await read(null)).chats[0]!.messages.map(m => m.ask)).toEqual(["first", "other tab", "here"]);
});

it("drops damaged records including malformed answer rows", async () => {
  await saveChat(null, chat);
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.open("orbyn-planner-chats");
    req.onsuccess = () => {
      const tx = req.result.transaction("chats", "readwrite");
      const store = tx.objectStore("chats");
      store.put(null, ["device", "bad"]);
      store.put({ ...chat, id: "x", messages: [{ ...message("x"), answer: {
        kind: "focus", value: { minutesFree: null, first: [null], canWait: [] },
      } }] }, ["device", "x"]);
      tx.oncomplete = () => { req.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  });
  expect((await read(null)).chats).toEqual([chat]);
});

it.each(["blocked", "failed"])("keeps a visible unsaved chat if opening is %s", async (failure) => {
  vi.spyOn(indexedDB, "open").mockImplementation(() => {
    if (failure === "failed") throw new Error("unavailable");
    const request = new EventTarget() as IDBOpenDBRequest;
    queueMicrotask(() => request.onblocked?.call(request, new Event("blocked") as IDBVersionChangeEvent));
    return request;
  });
  const view = renderHook(() => useChats("offline"));
  await act(() => saveChat("offline", chat));
  await waitFor(() => expect(view.result.current).toEqual({ ready: true, saved: false, chats: [chat] }));
  await expect(deleteAllChats("offline")).rejects.toBeDefined();
});

it("hides disk chats immediately when the same account enters memory-only mode", async () => {
  await saveChat("A", chat);
  const view = renderHook(() => useChats("A"));
  await waitFor(() => expect(view.result.current.chats).toEqual([chat]));
  setMemoryOnly(true);
  view.rerender();
  expect(view.result.current.chats).toEqual([]);
  await act(() => saveChat("A", { ...chat, name: "Temporary" }));
  await waitFor(() => expect(view.result.current.chats[0]?.name).toBe("Temporary"));
  setMemoryOnly(false);
  view.rerender();
  await waitFor(() => expect(view.result.current.chats).toEqual([chat]));
});

it("retains a failed write in this tab without publishing it", async () => {
  await saveChat("A", chat);
  const post = vi.fn();
  vi.stubGlobal("BroadcastChannel", class { postMessage = post; close() {} });
  const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(function (this: IDBObjectStore) {
    this.transaction.abort();
    return {} as IDBRequest<IDBValidKey>;
  });
  await saveChat("A", { ...chat, name: "Unsaved" });
  expect(put).toHaveBeenCalled();
  const view = await read("A");
  expect(view.saved).toBe(false);
  expect(view.chats[0]?.name).toBe("Unsaved");
  expect(post).not.toHaveBeenCalled();
  await deleteAllChats("A");
});

it.each(["deleted", "cleared"])("keeps no text on disk of a chat %s after a failed write", async (how) => {
  await saveChat("A", chat);
  vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(function (this: IDBObjectStore) {
    this.transaction.abort();
    return {} as IDBRequest<IDBValidKey>;
  });
  await saveChat("A", { ...chat, name: "Unsaved" });
  await (how === "deleted" ? deleteChat("A", "c") : changeChat("A", "c", c => c && { ...c, messages: [] }));
  const disk = await new Promise<Chat[]>(resolve => {
    const request = indexedDB.open("orbyn-planner-chats");
    request.onsuccess = () => {
      const rows = request.result.transaction("chats").objectStore("chats").getAll();
      rows.onsuccess = () => { request.result.close(); resolve(rows.result); };
    };
  });
  expect(disk.flatMap(c => c.messages)).toEqual([]);
  await deleteAllChats("A");
});

it("removes an account's saved chats even while storage is memory only", async () => {
  await saveChat("A", chat);
  await saveChat("B", chat);
  setMemoryOnly(true);
  await saveChat("A", { ...chat, name: "Temporary" });
  await forgetChats("A");
  expect((await read("A")).chats).toEqual([]);
  setMemoryOnly(false);
  expect((await read("A")).chats).toEqual([]);
  expect((await read("B")).chats).toEqual([chat]);
});

it("creates no database just to remove an account's chats", async () => {
  await forgetChats("A");
  expect(await indexedDB.databases()).toEqual([]);
});

it("reloads on a second tab’s change without broadcasting private text", async () => {
  const post = vi.fn();
  const channels: { onmessage?: () => void }[] = [];
  vi.stubGlobal("BroadcastChannel", class {
    onmessage?: () => void;
    constructor() { channels.push(this); }
    postMessage = post;
    close() {}
  });
  await saveChat("A", chat);
  expect(post.mock.calls).toEqual([["changed"]]);
  const view = renderHook(() => useChats("A"));
  await waitFor(() => expect(view.result.current.chats).toEqual([chat]));
  await new Promise<void>(resolve => {
    const request = indexedDB.open("orbyn-planner-chats");
    request.onsuccess = () => {
      const tx = request.result.transaction("chats", "readwrite");
      tx.objectStore("chats").delete(["account/A", "c"]);
      tx.oncomplete = () => { request.result.close(); resolve(); };
    };
  });
  channels.find(c => c.onmessage)?.onmessage?.();
  await waitFor(() => expect(view.result.current.chats).toEqual([]));
});

it("two tabs show one message", async () => {
  const first = { id: "evening:2026-12-29", at, ask: "", from: "assistant" as const,
    answer: { kind: "review" as const, day: "2026-12-29" } };
  await saveChat(null, chat);
  const post = () => changeChat(null, chat.id, c => c && { ...c, messages: [...c.messages, first] });
  await Promise.all([post(), post()]);
  await saveChat(null, { ...chat, id: "second", messages: [first] });
  const { chats } = await read(null);
  expect(threadOf(chats).filter(m => m.from)).toHaveLength(1);
  expect(chats.find(c => c.id === chat.id)?.messages).toEqual([...chat.messages, first]);
});

it("keeps the rest of a day with damaged first messages", async () => {
  const event = { title: "Release", start: "2026-12-29T17:30" };
  const rows = [{ taskId: "a", title: "Review", projectId: null, state: "open" as const, due: null, doneAt: null }];
  const first = { id: "before:a", at, ask: "", from: "assistant" as const,
    answer: { kind: "before" as const, event, rows, closed: false } };
  await saveChat(null, { ...chat, messages: [...chat.messages, first,
    { ...first, id: "before:b", answer: { ...first.answer, event: { ...event, start: "bad" } } }] });
  expect((await read(null)).chats[0]?.messages).toEqual([...chat.messages, first]);
});
