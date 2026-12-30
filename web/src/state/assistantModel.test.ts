import { afterEach, expect, it, vi } from "vitest";
import { assistantShell } from "../testing/assistantShell";
import { channel, status } from "./assistantModel";

afterEach(() => vi.unstubAllGlobals());

it("sends nothing until a model is connected", async () => {
  const shell = assistantShell(false);
  expect((await status()).connected).toBe(false);
  expect(shell.invoke.mock.calls).toEqual([["assistant_status"]]);
});

it("orders channel packets across an early end and unregisters once", () => {
  const shell = assistantShell();
  const receive = vi.fn();
  const events = channel(receive);
  expect(JSON.stringify(events)).toBe('"__CHANNEL__:1"');
  expect(events.__TAURI_TO_IPC_KEY__()).toBe("__CHANNEL__:1");
  shell.emit(1, { type: "done" });
  shell.callbacks[0]!({ index: 2, end: true });
  expect(receive).not.toHaveBeenCalled();
  expect(shell.unregisterCallback).not.toHaveBeenCalled();
  shell.emit(0, { type: "text", delta: "Hello" });
  shell.emit(2, { type: "text", delta: "late" });
  expect(receive.mock.calls).toEqual([[{ type: "text", delta: "Hello" }], [{ type: "done" }]]);
  expect(shell.unregisterCallback.mock.calls).toEqual([[1]]);
});
