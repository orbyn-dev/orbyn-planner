import { vi } from "vitest";

export function assistantShell(connected = true) {
  const callbacks: ((packet: unknown) => void)[] = [];
  const invoke = vi.fn(async (command: string, args?: Record<string, unknown>): Promise<unknown> => {
    if (command === "assistant_status") return { provider: "anthropic", model: connected ? "private-model" : null, connected };
    if (command === "assistant_send" && args) return new Promise(() => {});
    return null;
  });
  const unregisterCallback = vi.fn();
  vi.stubGlobal("__TAURI_INTERNALS__", {
    invoke, unregisterCallback,
    transformCallback: (fn: typeof callbacks[number]) => callbacks.push(fn),
  });
  const calls = (command: string) => invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args!);
  const emit = (index: number, message: unknown, turn = callbacks.length - 1) => callbacks[turn]!({ index, message });
  return { callbacks, invoke, unregisterCallback, calls, emit };
}
