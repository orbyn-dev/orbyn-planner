import { dateKey, dueDayKey, makeDue, type WeekStart } from "../../core/planner/dates";
import type { DayLedger } from "../../core/planner/dayLedger";
import type { Occurrence } from "../../core/planner/occurrences";
import type { Repeat } from "../../core/planner/repeat";
import type { Priority, Task, TaskList } from "../../core/planner/types";
import { addWall } from "../../core/planner/wall";
import { parseQuickAdd } from "../tasks";

export const PLAN_REMINDER = 15;

export interface ProposalRow {
  id: string;
  taskId: string | null;
  title: string;
  projectId: string | null;
  due: string | null;
  reminder: number | null;
  wasDue: string | null;
  create: { listId: string | null; priority: Priority; repeat: Repeat | null } | null;
}

export interface Proposal {
  day: string;
  rows: ProposalRow[];
  skippedRepeating: number;
}

export function proposePlan(
  day: string, ledger: DayLedger, tasks: readonly Task[], events: readonly Occurrence[], now: Date,
): Proposal {
  const ids = new Set<string>();
  if (ledger.day === dateKey(now)) {
    for (const row of ledger.rows) if (row.state === "open") ids.add(row.taskId);
  }
  const live = new Map<string, Task>();
  for (const task of tasks) {
    if (task.deletedAt || task.done) continue;
    live.set(task.id, task);
    if (task.due && dueDayKey(task.due) === day) ids.add(task.id);
  }

  const busy = events.filter((event) => !event.allDay).map(({ start, end }) => ({ start, end }));
  const rows: ProposalRow[] = [];
  let skippedRepeating = 0;
  for (const id of ids) {
    const task = live.get(id);
    if (!task) continue;
    if (task.repeat) {
      skippedRepeating++;
      continue;
    }
    const due = task.due?.startsWith(day + "T") ? task.due : day;
    if (due !== day) busy.push({ start: due, end: addWall(due, 0, 60) });
    rows.push({
      id, taskId: id, title: task.title, projectId: task.projectId, due,
      reminder: PLAN_REMINDER, wasDue: task.due, create: null,
    });
  }

  // Reserve fixed times before assigning any flexible row.
  let slot = day + "T09:00";
  const soon = makeDue(now, true);
  if (slot < soon) slot = soon.endsWith(":00") ? soon : addWall(soon.slice(0, -2) + "00", 0, 60);
  for (const row of rows) {
    if (row.due !== day) continue;
    while (slot <= day + "T17:00") {
      const start = slot;
      slot = addWall(start, 0, 60);
      if (busy.some((event) => event.start < slot && event.end > start)) continue;
      row.due = start;
      break;
    }
    if (row.due === day) row.reminder = null;
  }
  return { day, rows, skippedRepeating };
}

export function proposeAdd(
  text: string, remind: boolean, now: Date, lists: readonly TaskList[], weekStart: WeekStart,
): Proposal {
  const input = text.replace(/^\s*(?:remind\s+me(?:\s+to)?|add)\b\s*/i, "");
  const { title, due, ...create } = parseQuickAdd(input, now, lists, weekStart);
  return {
    day: due ? dueDayKey(due) : dateKey(now),
    rows: [{
      id: "new", taskId: null, title, projectId: null, due, wasDue: null, create,
      reminder: remind && due?.includes("T") ? 0 : null,
    }],
    skippedRepeating: 0,
  };
}
