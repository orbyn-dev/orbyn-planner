import { act } from "@testing-library/react";
import { vi } from "vitest";

/** A connection check the test answers itself. */
export function lateStatus() {
  let resolve!: (status: unknown) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<unknown>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

export function assistantShell(connected = true, late?: Promise<unknown>) {
  const callbacks: ((packet: unknown) => void)[] = [];
  const invoke = vi.fn(async (command: string, args?: Record<string, unknown>): Promise<unknown> => {
    if (command === "assistant_status") return late ?? { provider: "anthropic", model: connected ? "private-model" : null, connected };
    if (command === "assistant_send" && args) return new Promise(() => {});
    return null;
  });
  const unregisterCallback = vi.fn();
  vi.stubGlobal("__TAURI_INTERNALS__", {
    invoke, unregisterCallback,
    transformCallback: (fn: typeof callbacks[number]) => callbacks.push(fn),
  });
  const calls = (command: string) => invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args!);
  /** Nothing on the page shows that the connection is known, so a test waits for it here before it sends. */
  const connection = () => act(async () => {
    await Promise.all(invoke.mock.results.filter((_, i) => invoke.mock.calls[i]![0] === "assistant_status").map(r => r.value));
  });
  const emit = (index: number, message: unknown, turn = callbacks.length - 1) => callbacks[turn]!({ index, message });
  return { callbacks, invoke, unregisterCallback, calls, connection, emit };
}
