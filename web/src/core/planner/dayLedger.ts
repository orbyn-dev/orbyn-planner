import { addDays, dateKey, dueDayKey } from "./dates";
import { byTies } from "./taskOrder";
import { statusOf } from "./taskStatus";
import type { Task } from "./types";

export interface DayRecord {
  day: string;
  /** `listId` is where the task was when it was recorded, so its title is shared only with readers of that list. Older records lack it. */
  items: { taskId: string; title: string; projectId: string | null; listId?: string; addedAt: string }[];
  /** Preserve earlier ticks when Engineering first reports a merge after midnight. */
  counted?: string[];
  closed: { planned: number; done: number } | null;
}

export type LedgerState = "done" | "open" | "moved" | "dropped";

export interface LedgerRow {
  taskId: string;
  title: string;
  projectId: string | null;
  state: LedgerState;
  blocked?: boolean;
  doneAt: string | null;
  due: string | null;
}

export interface DayLedger {
  day: string;
  planned: number;
  done: number;
  left: number;
  rows: LedgerRow[];
  unplannedDone: LedgerRow[];
}

export interface WeekDay {
  day: string;
  planned: number | null;
  done: number | null;
}

const localDay = (instant: string) => dateKey(new Date(instant));

export function recordDay(prev: DayRecord | null, tasks: readonly Task[], now: Date): DayRecord {
  const day = dateKey(now);
  const items = new Map((prev?.day === day ? prev.items : []).map((item) => [item.taskId, item]));
  const addedAt = now.toISOString();
  for (const task of tasks) {
    if (task.deletedAt) {
      if (items.has(task.id) && localDay(task.createdAt) === day && localDay(task.deletedAt) === day) items.delete(task.id);
      continue;
    }
    if (!task.due || dueDayKey(task.due) !== day || items.has(task.id)) continue;
    if (task.completedAt && localDay(task.completedAt) < day) continue;
    items.set(task.id, { taskId: task.id, title: task.title, projectId: task.projectId, listId: task.listId, addedAt });
  }
  return { day, items: [...items.values()], closed: null };
}

function completion(task: Task, day: string): string | null {
  if (task.repeat) {
    if (!task.done && (!task.due || dueDayKey(task.due) <= day)) return null;
    return task.completions.findLast((at) => localDay(at) === day) ?? null;
  }
  return task.done && task.completedAt && localDay(task.completedAt) === day ? task.completedAt : null;
}

const byCompletion = (a: LedgerRow, b: LedgerRow) => Date.parse(a.doneAt!) - Date.parse(b.doneAt!);

/** The record's local date remains authoritative even when read after midnight. */
export const buildLedger: (record: DayRecord, tasks: readonly Task[], now: Date) => DayLedger = (record, tasks) => {
  const { day, items } = record;
  const remaining = new Map(items.map((item) => [item.taskId, item]));
  const left: Task[] = [];
  const finished: LedgerRow[] = [];
  const unplannedDone: LedgerRow[] = [];
  for (const task of tasks) {
    if (task.deletedAt) continue;
    const planned = remaining.delete(task.id);
    const doneAt = completion(task, day);
    if (doneAt) {
      const rows = planned ? finished : unplannedDone;
      rows.push({ taskId: task.id, title: task.title, projectId: task.projectId, due: task.due, state: "done", doneAt });
    } else if (planned) left.push(task);
  }

  const rows: LedgerRow[] = left.sort(byTies).map(({ id, title, projectId, due, status }) => ({
    blocked: statusOf({ status }) === "blocked",
    taskId: id, title, projectId, due, doneAt: null, state: due && dueDayKey(due) === day ? "open" : "moved",
  }));
  for (const { taskId, title, projectId } of remaining.values()) {
    rows.push({ taskId, title, projectId, due: null, doneAt: null, state: "dropped" });
  }
  const planned = items.length;
  const done = finished.length;
  return { day, planned, done, left: planned - done, rows: rows.concat(finished.sort(byCompletion)), unplannedDone: unplannedDone.sort(byCompletion) };
};

export function closeDay(record: DayRecord, tasks: readonly Task[], merges?: ReadonlyMap<string, string>): DayRecord {
  if (record.closed && !merges?.size) return record;
  const planned = new Set(record.items.map((item) => item.taskId));
  const counted = new Set(Array.isArray(record.counted) ? record.counted : []);
  let late = false;
  for (const task of tasks) {
    if (task.deletedAt || !planned.has(task.id) || !completion(task, record.day)) continue;
    const merged = !!task.completedAt && merges?.get(task.id) === task.completedAt;
    if (merged && !counted.has(task.id)) late = true;
    if (!record.closed || !record.counted || merged) counted.add(task.id);
  }
  if (record.closed && !late) return record;
  const done = Math.max(record.closed?.done ?? 0, counted.size);
  return { ...record, counted: [...counted], closed: { planned: planned.size, done } };
}

export function weekOf(records: readonly DayRecord[], today: DayLedger, now: Date): WeekDay[] {
  return Array.from({ length: 7 }, (_, i) => {
    const day = dateKey(addDays(now, -i));
    const counts = i === 0 ? today : records.find((record) => record.day === day)?.closed;
    return { day, planned: counts?.planned ?? null, done: counts?.done ?? null };
  });
}
