import { reminderTime } from "../../core/planner/reminderSchedule";
import type { Task } from "../../core/planner/types";

export type Delivery = "accepted" | "blocked" | "failed" | "uncertain";
export interface Job {
  id: string;
  due: string;
  offset: number;
  occurrence: string;
  at: number;
  state: Delivery | "scheduled" | "snoozed" | "claimed" | "missed" | "quiet" | "dismissed";
  ticket?: string;
  epoch?: string;
  scope?: string;
}

const prefix = "reminder-v1";
export const jobKey = (id: string) => [prefix, id];
export const jobRange = () => IDBKeyRange.bound([prefix], [prefix, []]);

/** The logical occurrence survives a zone change. A snooze is elapsed time. */
export function reconcile(task: Task | null, previous?: Job): Job | undefined {
  if (!task?.due || task.reminder == null) return;
  const at = reminderTime(task)?.getTime();
  if (at == null || !Number.isFinite(at)) return;
  if (previous && previous.due === task.due && previous.offset === task.reminder)
    return previous.state === "scheduled" ? { ...previous, at } : previous;
  return { id: task.id, due: task.due, offset: task.reminder, at, occurrence: crypto.randomUUID(), state: "scheduled" };
}

export function changeJob(job: Job, now: number, minutes?: number): Job {
  return { id: job.id, due: job.due, offset: job.offset, occurrence: crypto.randomUUID(),
    at: minutes ? Math.max(job.at, now) + minutes * 60000 : job.at,
    state: minutes ? "snoozed" : "dismissed" };
}

export function queueJob(meta: IDBObjectStore, id: string, task: Task | null) {
  const key = jobKey(id);
  const old = meta.get(key);
  old.onsuccess = () => {
    const next = reconcile(task, old.result);
    if (next) meta.put(next, key);
    else meta.delete(key);
  };
}
