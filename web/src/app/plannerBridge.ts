import { CommandError } from "../core/planner/commands";
import type { BridgeCall, PlannerCommands } from "../core/planner/types";

export type Invoke = (name: string, args: { message: Record<string, unknown> }) => Promise<unknown>;
interface Job { id: number; call: BridgeCall }

/** Only mounted after account and store readiness. An identity change cancels outstanding work. */
export function mountPlannerBridge(
  commands: Pick<PlannerCommands, "dispatch">,
  native = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: Invoke } }).__TAURI_INTERNALS__,
  onFailure?: () => void,
) {
  const invoke = native?.invoke;
  if (!invoke) return;
  const send = (message: Record<string, unknown>) => invoke("planner_bridge", { message });
  let stopped = false;
  let active: AbortController | undefined;
  const process = async ({ id, call }: Job) => {
    const controller = new AbortController();
    active = controller;
    const live = async () => {
      if (stopped || await send({ kind: "live", id }).catch(() => false) !== true) controller.abort();
    };
    const timer = setInterval(() => { void live(); }, 100);
    try {
      await live();
      if (controller.signal.aborted) return { error: "cancelled" };
      const result = await commands.dispatch(call, controller.signal);
      return controller.signal.aborted ? { error: "cancelled" } : result;
    } catch (error) {
      return { error: error instanceof CommandError ? error.code : "persistence_failed" };
    } finally {
      clearInterval(timer);
      active = undefined;
    }
  };
  const poll = async () => {
    while (!stopped) {
      const job = await send({ kind: "next" }) as Job | { shutdown: true } | null | false | undefined;
      if (job === null) {
        // The shell holds an empty poll open. One that answers at once must not starve the page.
        await new Promise(resolve => setTimeout(resolve));
        continue;
      }
      // Shutdown, no mailbox, or an answer that is not a job.
      if (!job || !("call" in job)) { onFailure?.(); return; }
      const result = stopped ? { error: "planner_unavailable" } : await process(job);
      await send({ kind: "finish", id: job.id, result });
    }
  };
  // An older shell or a closed window has no mailbox. Never fall back to a network endpoint.
  void poll().catch(() => { if (!stopped) onFailure?.(); });
  return () => { stopped = true; active?.abort(); };
}
