// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { navigatePage } from "./navigation.mjs";

afterEach(() => vi.useRealTimers());

const destination = { frameId: "main", loaderId: "destination" };
function fastLoad(handlers) {
  for (const handler of handlers) handler({ sessionId: "test", method: "Page.lifecycleEvent", params: { name: "load", ...destination } });
}

it("registers before navigation and removes listeners after a fast load", async () => {
  const handlers = new Set();
  const socket = new EventTarget();
  const remove = vi.spyOn(socket, "removeEventListener");
  await navigatePage(async (method) => {
    if (method === "Page.navigate") fastLoad(handlers);
    return destination;
  }, handlers, socket, "test", "http://localhost/today");
  expect(handlers.size).toBe(0);
  expect(remove).toHaveBeenCalledWith("close", expect.any(Function));
});

it("rejects and cleans up when the socket closes before a load", async () => {
  const handlers = new Set();
  const socket = new EventTarget();
  const result = navigatePage(async () => destination, handlers, socket, "test", "http://localhost/today");
  socket.dispatchEvent(new Event("close"));
  await expect(result).rejects.toThrow("disconnected");
  expect(handlers.size).toBe(0);
});

it.each(["deadline", "disconnect"])("bounds an unanswered command even when a fast load has already fired: %s", async (reason) => {
  vi.useFakeTimers();
  const handlers = new Set();
  const socket = new EventTarget();
  const result = navigatePage((method) => {
    if (method !== "Page.navigate") return Promise.resolve({});
    fastLoad(handlers);
    return new Promise(() => {});
  }, handlers, socket, "test", "http://localhost/today", 10);
  const rejected = expect(result).rejects.toThrow(reason === "deadline" ? "timed out" : "disconnected");
  await vi.advanceTimersByTimeAsync(0);
  if (reason === "deadline") await vi.advanceTimersByTimeAsync(10);
  else socket.dispatchEvent(new Event("close"));
  await rejected;
  expect(handlers.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("bounds a missing load event and cleans up after a command failure", async () => {
  vi.useFakeTimers();
  const handlers = new Set();
  const socket = new EventTarget();
  const result = navigatePage(async () => destination, handlers, socket, "test", "http://localhost/today", 10);
  const rejected = expect(result).rejects.toThrow("timed out");
  await vi.advanceTimersByTimeAsync(10);
  await rejected;
  expect(handlers.size).toBe(0);
  await expect(navigatePage(async (method) => {
    if (method === "Page.navigate") throw new Error("command failed");
    return {};
  }, handlers, socket, "test", "http://localhost/today")).rejects.toThrow("command failed");
  expect(handlers.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["today", "__public"])("ignores a late about:blank load while navigating to /%s", async (path) => {
  vi.useFakeTimers();
  const handlers = new Set();
  const emit = (message) => {
    for (const handler of handlers) handler(message);
  };
  const load = (loaderId, frameId = "main", sessionId = "test") =>
    emit({ sessionId, method: "Page.lifecycleEvent", params: { name: "load", frameId, loaderId } });
  let enabled = false;
  const send = async (method, params, sessionId) => {
    if (method === "Page.setLifecycleEventsEnabled") enabled = params.enabled && sessionId === "test";
    if (method === "Page.navigate") {
      emit({ sessionId: "test", method: "Page.loadEventFired" });
      load("blank");
      load("destination", "child");
      load("destination", "main", "other");
      return destination;
    }
    return {};
  };
  const done = vi.fn();
  const result = navigatePage(send, handlers, new EventTarget(), "test", `http://localhost/${path}`).then(done);
  await vi.advanceTimersByTimeAsync(0);
  expect(done).not.toHaveBeenCalled();
  expect(enabled).toBe(true);
  load("destination");
  await result;
  expect(handlers.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});
