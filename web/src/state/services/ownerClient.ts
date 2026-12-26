import { CommandError } from "../../core/planner/commands";
import type { CommandReceipt, PlannerMutation, Task } from "../../core/planner/types";

export interface Binding {
  version: number;
  profile: string;
  generation: string;
  epoch: string;
}

export type EditorRequest =
  | { method: "get"; taskId: string }
  | { method: "execute"; request: PlannerMutation };

/** Only an editor endpoint provisioned by the supervisor may use this port.
 * It carries no bridge grants, sync credentials, raw patches or storage handles. */
export function connectEditor(port: MessagePort, binding: Binding) {
  let seq = 0;
  let closed = false;
  const pending = new Map<number, (value: unknown, error?: CommandError["code"]) => void>();
  function close() {
    if (closed) return;
    closed = true;
    for (const finish of pending.values()) finish(null, "unavailable");
    port.postMessage({ detach: true });
    port.close();
  }
  port.onmessage = ({ data }) => {
    if (data?.closed) return close();
    pending.get(data?.id)?.(data.value, data.error);
  };
  port.onmessageerror = close;
  port.addEventListener("close", close);
  function send<T>(body: EditorRequest): Promise<T> {
    if (closed || pending.size >= 16) return Promise.reject(new CommandError("unavailable"));
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => close(), 20_000);
      pending.set(id, (value, error) => {
        clearTimeout(timer);
        pending.delete(id);
        if (error) reject(new CommandError(error));
        else resolve(value as T);
      });
      try { port.postMessage({ id, binding, body }); }
      catch { close(); }
    });
  }
  return {
    get: (taskId: string) => send<{ task: Task; revision: string }>({ method: "get", taskId }),
    execute: (request: PlannerMutation) => send<CommandReceipt>({ method: "execute", request }),
    close,
  };
}
