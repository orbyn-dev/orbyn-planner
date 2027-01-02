// @vitest-environment node
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { expect, it, vi } from "vitest";
import { LocalStore } from "../data/local/LocalStore";
import { bootOwner } from "./ownerRuntime";
import type { Invoke } from "./plannerBridge";

it.each([false, true])("boots the real owner with both clients absent and hands off once across a restart (queue full: %s)", async (initiallyFull) => {
  globalThis.indexedDB = new IDBFactory();
  const seed = new LocalStore({ broadcast: false });
  await seed.ready;
  const task = seed.addTask({ title: "Invisible to the OS", due: "2028-03-12", reminder: 0 });
  await seed.flush();
  seed.close();
  const clock = vi.spyOn(Date, "now").mockReturnValue(new Date(2028, 2, 12, 9, 1).getTime());
  vi.stubGlobal("localStorage", { getItem: () => JSON.stringify({ reminders: true }) });
  vi.stubGlobal("BroadcastChannel", undefined);
  const messages: Record<string, unknown>[] = [];
  let full = initiallyFull;
  try {
    for (let restart = 0; restart < 2; restart++) {
      const lifetime = new AbortController();
      const invoke: Invoke = async (_, { message }) => {
        if (message.kind === "begin") return { version: 1, reminders: true };
        if (message.kind === "editor" || message.kind === "next") return new Promise(() => {});
        if (message.kind === "reminders") {
          const request = message.request as Record<string, unknown>;
          messages.push(request);
          if (request.op === "prepare" && full) return "full";
          if (request.op === "show") return "accepted";
          if (request.op === "pull") {
            if (full) { full = false; return null; }
            lifetime.abort();
          }
        }
        return null;
      };
      await bootOwner(invoke, { request: (name, _, run) => run({ name }) }, lifetime.signal);
    }
    expect(messages.filter(m => m.op === "show")).toHaveLength(1);
    expect(messages.findIndex(m => m.op === "show") > messages.findIndex(m => m.op === "pull")).toBe(initiallyFull);
    expect(messages.filter(m => m.op === "reset")).toHaveLength(4);
    expect(JSON.stringify(messages)).not.toContain(task.title);
    expect(JSON.stringify(messages)).not.toContain(task.id);
  } finally {
    clock.mockRestore();
    vi.unstubAllGlobals();
  }
});
