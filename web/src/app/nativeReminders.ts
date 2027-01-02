import { operationId } from "../core/planner/commands";
import { loadShown, rememberShown, shownPrefix } from "../data/local/remindersShown";
import { readPrefs } from "../state/prefs";
import type { Owner } from "../state/services/plannerOwner";
import { reminderWorker, type Action, type Delivery } from "../state/services/reminderWorker";
import type { Invoke } from "./plannerBridge";

/** Native long polls wake the detached owner even when web timers are throttled.
 * No listener, editor session, active grant or sync connection is required. */
export async function serveReminders(owner: Owner, invoke: Invoke) {
  const send = (op: string, ticket?: string, healthy?: boolean) =>
    invoke("planner_bridge", { message: { kind: "reminders", request: { op, ticket, healthy, ...(op === "show" ? { epoch: owner.binding.epoch } : {}) } } });
  const worker = reminderWorker(owner, {
    now: Date.now,
    prefs: readPrefs,
    async handoff(key) {
      key = shownPrefix(owner.binding.profile) + key;
      if ((await loadShown()).has(key)) return false;
      if (await send("prepare") === "full") return "full";
      await rememberShown(key);
      return true;
    },
    show: ticket => send("show", ticket) as Promise<Delivery>,
    cancel: async ticket => { await send("cancel", ticket); },
  });
  try {
    await send("reset");
    let action: Action | undefined;
    while (!owner.signal.aborted) {
      // Yield to the other owner clients after each submission.
      let more = await worker.tick(action).catch(() => null);
      if (owner.signal.aborted) break;
      // Pull peeks the durable head. A failed tick leaves it pending. If an
      // acknowledgement is lost, the committed occurrence has already rotated.
      if (action && more !== null) {
        try { await send("ack", action.ticket); }
        catch { more = null; } // Back off and re-read the native head.
      }
      if (owner.signal.aborted) break;
      action = more ? undefined : (await send("pull", undefined, more !== null) as Action | null) ?? undefined;
      if (action && (!operationId(action.ticket) || !operationId(action.epoch) ||
          !["dismiss", "snooze", "failed"].includes(action.action))) throw new Error("Invalid reminder action");
    }
  } finally {
    await send("reset");
  }
}
