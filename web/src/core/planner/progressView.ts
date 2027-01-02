import { buildLedger, recordDay, weekOf, type DayRecord, type LedgerRow, type WeekDay } from "./dayLedger";
import { dateKey } from "./dates";
import type { Task } from "./types";

/**
 * The Progress page's counts for a reader that may see only some lists. `tasks` holds every task in those lists, deleted ones
 * included, so a dropped task still counts. A recorded task outside them is left out of every count, because its number alone
 * would say something about a list that was not shared.
 */
export function progressFor(records: readonly DayRecord[], tasks: readonly Task[], now: Date) {
  const allowed = new Set(tasks.map((task) => task.id));
  const shared = records.map((record) => {
    const items = record.items.filter((item) => allowed.has(item.taskId));
    if (!record.closed || items.length === record.items.length) return { ...record, items };
    const planned = new Set(items.map((item) => item.taskId));
    // A day closed before the finished tasks were kept has one total for all lists. It cannot be split.
    const closed = Array.isArray(record.counted) ? { planned: items.length, done: record.counted.filter((id) => planned.has(id)).length } : null;
    return { ...record, items, closed };
  });
  const today = shared.find((record) => record.day === dateKey(now)) ?? null;
  const ledger = buildLedger(recordDay(today, tasks, now), tasks, now);
  return { ledger, week: weekOf(shared, ledger, now) };
}

const row = (projects: readonly string[]) => ({ taskId, title, projectId, state, blocked, due, doneAt }: LedgerRow) => ({
  task_id: taskId, title, state, due, done_at: doneAt, ...(blocked ? { blocked } : {}),
  ...(projectId && projects.includes(projectId) ? { project_id: projectId } : {}),
});

/** Plain fields for the local connector. Null counts mean Planner kept no record of that day. */
export function progressReply({ ledger, week }: ReturnType<typeof progressFor>, projects: readonly string[]) {
  return {
    today: { day: ledger.day, planned: ledger.planned, done: ledger.done, left: ledger.left,
      tasks: ledger.rows.map(row(projects)), done_outside_plan: ledger.unplannedDone.map(row(projects)) },
    week: week.map(({ day, planned, done }: WeekDay) => ({ day, planned, done, left: planned === null || done === null ? null : planned - done })),
  };
}
