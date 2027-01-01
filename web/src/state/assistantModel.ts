import { useEffect, useRef, useState } from "react";

export const providers = { anthropic: "Anthropic", openai: "OpenAI", deepseek: "DeepSeek", local: "A server on this computer" };
export type Provider = keyof typeof providers;
export interface Status { provider: Provider | null; model: string | null; connected: boolean }
export type Event =
  | { type: "tool"; name: string; arguments: unknown; callId: string }
  | { type: "text"; delta: string }
  | { type: "done" | "stopped" }
  | { type: "failed"; reason: string };
type Packet = { index: number } & ({ message: Event } | { end: true });
interface Internals {
  invoke<T>(command: string, args?: object): Promise<T>;
  transformCallback(fn: (packet: Packet) => void): number;
  unregisterCallback(id: number): void;
}
const shell = () => (window as Window & { __TAURI_INTERNALS__?: Internals }).__TAURI_INTERNALS__;
export const desktop = () => !!shell()?.invoke;
export const status = () => shell()!.invoke<Status>("assistant_status");
export const models = () => shell()!.invoke<string[]>("assistant_models");
export const connect = (provider: Provider, secret: string) => shell()!.invoke<string[]>("assistant_connect", { provider, secret });
export const choose = (model: string) => shell()!.invoke("assistant_choose_model", { model });
export const disconnect = () => shell()!.invoke("assistant_disconnect");
export const stop = (turn: string) => shell()!.invoke("assistant_stop", { turn });
export const reply = (turn: string, callId: string, content: string) =>
  shell()!.invoke("assistant_tool_result", { turn, callId, content });
export const send = (turn: string, context: string, message: string, events: ReturnType<typeof channel>) =>
  shell()!.invoke("assistant_send", { turn, context, message, events });

/** `connection` is undefined until the shell answers. A failed check means no model. */
export function useConnection() {
  const [connection, setConnection] = useState<Status | null | undefined>(() => desktop() ? undefined : null);
  const check = useRef<Promise<Status | null>>(Promise.resolve(null));
  useEffect(() => {
    if (!desktop()) return;
    let live = true;
    check.current = status().catch(() => null);
    void check.current.then(value => { if (live) setConnection(value); });
    return () => { live = false; };
  }, []);
  return { connection, check };
}

// Tauri 2 can deliver larger packets after smaller, later ones, even after the end index.
export function channel(receive: (event: Event) => void) {
  const api = shell()!;
  const pending = new Map<number, Event>();
  let next = 0;
  let end: number | undefined;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    pending.clear();
    api.unregisterCallback(id);
  }
  const id = api.transformCallback(packet => {
    if (closed || packet.index < next) return;
    if ("end" in packet) end = packet.index;
    else pending.set(packet.index, packet.message);
    while (pending.has(next) && next !== end) {
      const event = pending.get(next)!;
      pending.delete(next++);
      receive(event);
    }
    if (next === end) close();
  });
  const serialize = () => `__CHANNEL__:${id}`;
  return { close, toJSON: serialize, __TAURI_TO_IPC_KEY__: serialize };
}

export function failure(provider: Provider, reason: unknown) {
  const name = provider === "local" ? "The server on this computer" : providers[provider];
  switch (reason) {
    case "Key": return `${name} refused the key. Check the key, then try again.`;
    case "Limit": return `${name} says you have reached a limit. Try again later.`;
    case "Offline": return `Couldn’t reach ${provider === "local" ? "the server on this computer" : name}.`;
    case "Model": return "This model is not available. Choose another in Settings.";
    case "Store": return "Couldn’t read the key on this computer.";
    default: return `${name} couldn’t answer.`;
  }
}
