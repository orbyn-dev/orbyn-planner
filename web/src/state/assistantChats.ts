import { useEffect, useState } from "react";
import { browserStorage, isMemoryOnly } from "../lib/browserStorage";
import { validChat, type Chat } from "./chatRecords";

export type { Chat, ChatMessage, ChatAnswer, ProposalState } from "./chatRecords";

type Account = string | null;
type Change = (previous: Chat | undefined) => Chat | undefined;
const DB = "orbyn-planner-chats";
const owner = (id: Account) => id === null ? "device" : "account/" + id;
const range = (id: Account) => IDBKeyRange.bound([owner(id)], [owner(id), []]);
const listeners = new Set<() => void>();
const unsaved = new Map<Account, Chat[]>();
const newest = (a: Chat, b: Chat) => b.updatedAt.localeCompare(a.updatedAt);

function notify(broadcast = true) {
  listeners.forEach(refresh => refresh());
  if (!broadcast || isMemoryOnly()) return;
  try {
    const channel = new BroadcastChannel(DB);
    channel.postMessage("changed");
    channel.close();
  } catch {
    // Other tabs will read the latest record on their next write.
  }
}

function transaction<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, done: (result: T) => void) => void) {
  return new Promise<T>((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    let blocked = false;
    request.onblocked = () => { blocked = true; reject(new Error("Chat storage blocked")); };
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      if (blocked || isMemoryOnly()) request.transaction?.abort();
      else request.result.createObjectStore("chats");
    };
    request.onsuccess = () => {
      const db = request.result;
      try {
        if (blocked || isMemoryOnly()) return reject(new Error("Chat storage unavailable"));
        const tx = db.transaction("chats", mode);
        let result: T;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error);
        work(tx.objectStore("chats"), value => { result = value; });
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

function memory(id: Account): Chat[] {
  return JSON.parse(browserStorage.get(DB + owner(id)) ?? "[]");
}

async function load(id: Account) {
  if (isMemoryOnly()) return { chats: memory(id), saved: false };
  const held = unsaved.get(id);
  if (held) return { chats: held, saved: false };
  try {
    const chats = await transaction<Chat[]>("readonly", (store, done) => {
      const keys = store.getAllKeys(range(id));
      const rows = store.getAll(range(id));
      rows.onsuccess = () => done(rows.result.filter((row, i) => validChat(row) && row.id === (keys.result[i] as string[])[1]));
    });
    return { chats: chats.sort(newest), saved: true };
  } catch {
    return { chats: [], saved: false };
  }
}

const loading = { chats: [] as Chat[], saved: true, ready: false };
export function useChats(accountId: Account) {
  const memoryOnly = isMemoryOnly();
  const [state, setState] = useState({ accountId, memoryOnly, value: loading });
  useEffect(() => {
    let generation = 0;
    const refresh = () => {
      const current = ++generation;
      void load(accountId).then(result => {
        if (current === generation) setState({ accountId, memoryOnly, value: { ...result, ready: true } });
      });
    };
    let channel: BroadcastChannel | undefined;
    try {
      if (!isMemoryOnly()) {
        channel = new BroadcastChannel(DB);
        channel.onmessage = refresh;
      }
    } catch { /* Storage can still work without cross-tab notifications. */ }
    listeners.add(refresh);
    refresh();
    return () => {
      generation++;
      listeners.delete(refresh);
      channel?.close();
    };
  }, [accountId, memoryOnly]);
  return state.accountId === accountId && state.memoryOnly === memoryOnly ? state.value : loading;
}

// Re-read and change one record in a single transaction. UI edits operate on the latest
// version, so a rename or proposal edit never replaces another tab’s messages.
export async function changeChat(id: Account, key: string, change: Change, fallback?: Chat): Promise<void> {
  const local = isMemoryOnly();
  if (!local && !unsaved.has(id)) {
    try {
      await transaction<void>("readwrite", store => {
        const path = [owner(id), key];
        const req = store.get(path);
        req.onsuccess = () => {
          try {
            if (isMemoryOnly()) return store.transaction.abort();
            const current = validChat(req.result) && req.result.id === key ? req.result : undefined;
            const next = change(current);
            if (next) store.put(next, path);
            else store.delete(path);
          } catch {
            store.transaction.abort();
          }
        };
      });
      notify();
      return;
    } catch {
      if (isMemoryOnly()) return;
      // Keep the conversation available even when IndexedDB refused a write.
      const { chats } = await load(id);
      if (!unsaved.has(id)) unsaved.set(id, chats);
    }
  }
  const chats = local ? memory(id) : unsaved.get(id) ?? [];
  const next = change(chats.find(c => c.id === key) ?? fallback);
  const rest = chats.filter(c => c.id !== key);
  if (next) rest.push(next);
  rest.sort(newest);
  if (local) browserStorage.set(DB + owner(id), JSON.stringify(rest));
  else {
    unsaved.set(id, rest);
    // Storage refused an earlier write, but text the person removed must not come back after a restart.
    if (!next?.messages.length) {
      await transaction<void>("readwrite", store => store.delete([owner(id), key])).catch(() => undefined);
    }
  }
  notify(false);
}

export function saveChat(id: Account, chat: Chat): Promise<void> {
  if (!chat.messages.length) return Promise.resolve();
  return changeChat(id, chat.id, previous => {
    if (!previous) return chat;
    const messages = new Map(previous.messages.map(m => [m.id, m]));
    for (const message of chat.messages) messages.set(message.id, message);
    return { ...chat, messages: [...messages.values()] };
  });
}

export function deleteChat(id: Account, key: string) {
  return changeChat(id, key, () => undefined);
}

export async function deleteAllChats(id: Account): Promise<void> {
  if (isMemoryOnly()) browserStorage.remove(DB + owner(id));
  else {
    try {
      if (typeof indexedDB !== "undefined") await transaction<void>("readwrite", store => store.delete(range(id)));
    } catch (error) {
      unsaved.delete(id);
      notify(false);
      throw error;
    }
    unsaved.delete(id);
    notify(typeof indexedDB !== "undefined");
    return;
  }
  notify(false);
}

/** Removes an account's chats with its planner: from this tab, and from disk even while new ones are kept in memory only. */
export async function forgetChats(id: Account): Promise<void> {
  unsaved.delete(id);
  browserStorage.remove(DB + owner(id));
  try {
    if (typeof indexedDB !== "undefined") await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(DB, 1);
      let absent = false;
      request.onblocked = () => reject(new Error("Chat storage blocked"));
      request.onupgradeneeded = () => { // No chat was ever saved here, so do not leave an empty database.
        absent = true;
        request.transaction?.abort();
      };
      request.onerror = event => {
        event.preventDefault();
        if (absent) resolve();
        else reject(request.error);
      };
      request.onsuccess = () => {
        const db = request.result;
        try {
          const tx = db.transaction("chats", "readwrite");
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
          tx.objectStore("chats").delete(range(id));
        } catch (error) {
          reject(error);
        } finally {
          db.close();
        }
      };
    });
  } finally {
    notify();
  }
}

export async function moveChatsToAccount(id: string): Promise<void> {
  if (isMemoryOnly() || typeof indexedDB === "undefined") return;
  await transaction<void>("readwrite", store => {
    const request = store.openCursor(range(null));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (isMemoryOnly()) return store.transaction.abort();
      const chat = cursor.value;
      if (validChat(chat) && chat.id === (cursor.key as string[])[1]) {
        store.add(chat, [owner(id), chat.id]);
      }
      cursor.delete();
      cursor.continue();
    };
  });
  notify();
}
