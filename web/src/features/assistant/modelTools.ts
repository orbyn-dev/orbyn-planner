import { TASK_REMINDERS } from "../tasks";
import type { Proposal } from "../../core/planner/assistant";
import { dateKey } from "../../core/planner/dates";
import type { DayRecord } from "../../core/planner/dayLedger";
import { expandEvents } from "../../core/planner/occurrences";
import type { PlannerState } from "../../core/planner/types";

export type ToolName = "read_day" | "find_tasks" | "propose_plan";
export type PlannerView = ReturnType<typeof plannerView>;

// Keep full event records private to the recurrence expander. Only projected occurrences leave it.
export function plannerView(state: PlannerState, records: readonly DayRecord[]) {
  const visible = new Set(state.calendars.filter(c => c.visible).map(c => c.id));
  const events = state.events.filter(e => !e.deletedAt && visible.has(e.calendarId));
  const lists = new Map(state.lists.map(l => [l.id, l.name]));
  const projects = new Map(state.projects.map(p => [p.id, p.name]));
  const tasks = state.tasks.filter(t => !t.deletedAt).map(t => ({
    id: t.id, title: t.title, due: t.due, done: t.done, completedAt: t.completedAt, repeating: !!t.repeat,
    list: lists.get(t.listId), projectId: t.projectId, project: t.projectId && projects.get(t.projectId),
  }));
  const live = new Set(tasks.map(t => t.id));
  return {
    tasks: tasks as readonly Readonly<typeof tasks[number]>[],
    day(day: string) {
      const record = records.find(r => r.day === day);
      const items = record?.items.filter(i => live.has(i.taskId)).map(({ taskId, addedAt }) => ({ taskId, addedAt })) ?? [];
      const planned = new Set(items.map(i => i.taskId));
      const closed = record?.closed;
      return {
        closed: closed ? { planned: closed.planned, done: closed.done } : null,
        record: items,
        tasks: tasks.filter(t => planned.has(t.id) || t.due?.slice(0, 10) === day
          || (t.completedAt && dateKey(new Date(t.completedAt)) === day)),
        events: expandEvents(events, day, day).map(({ event, start, end }) => ({ title: event.title, start, end })),
      };
    },
  } as const;
}

function fields(value: unknown, count: number): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === count;
}

function validDay(day: unknown): day is string {
  return typeof day === "string" && /^\d{4}-\d\d-\d\d$/.test(day) && dateKey(new Date(day + "T12:00")) === day;
}

export function proposalFromModel(args: unknown, planner: PlannerView, _now: Date): Proposal | null {
  // The card shows a single day. Never apply a different date or a hidden reminder.
  void _now;
  if (!fields(args, 2) || !validDay(args.day) || !Array.isArray(args.rows)) return null;
  const tasks = new Map(planner.tasks.map(t => [t.id, t]));
  const rows: Proposal["rows"] = [];
  let skippedRepeating = 0;
  for (const row of args.rows) {
    if (!fields(row, 3)) return null;
    const { taskId, due, reminder } = row;
    if (typeof taskId !== "string" || (due !== null && (typeof due !== "string"
      || due.slice(0, 10) !== args.day || !/^\d{4}-\d\d-\d\d(T([01]\d|2[0-3]):[0-5]\d)?$/.test(due)))) return null;
    if (reminder !== null && (!due?.includes("T") || typeof reminder !== "number" || !TASK_REMINDERS.some(r => r.value === reminder))) return null;
    const task = tasks.get(taskId);
    if (!task || task.done) continue;
    tasks.delete(taskId);
    if (task.repeating) {
      skippedRepeating++;
      continue;
    }
    rows.push({ id: taskId, taskId, title: task.title, projectId: task.projectId, wasDue: task.due, due, reminder, create: null });
  }
  return rows.length ? { day: args.day, rows, skippedRepeating } : null;
}

export const bytes = (text: string) => new TextEncoder().encode(text).length;

function result(groups: Record<string, unknown[]>, step: string, closed?: DayRecord["closed"]) {
  const data: Record<string, unknown[]> = {};
  // Reserve the envelope, including empty arrays and the trim flag, before admitting whole items.
  for (const key of Object.keys(groups)) data[key] = [];
  let remaining = 128 * 1024 - bytes(JSON.stringify({ ...data, closed, trimmed: true }));
  let trimmed = false;
  for (const [key, items] of Object.entries(groups)) {
    for (const item of items) {
      const size = bytes(JSON.stringify(item)) + 1;
      if (size >= remaining) trimmed = true;
      else {
        data[key]!.push(item);
        remaining -= size;
      }
    }
  }
  return { content: JSON.stringify({ ...data, closed, trimmed: trimmed || undefined }), step, proposal: null };
}

export function runTool(name: string, args: unknown, planner: PlannerView, now: Date) {
  if (name === "read_day" && fields(args, 1) && validDay(args.day)) {
    const { closed, ...groups } = planner.day(args.day);
    return result(groups, args.day === dateKey(now)
      ? "Read today’s tasks and calendar" : `Read tasks and calendar for ${args.day}`, closed);
  }
  if (name === "find_tasks" && fields(args, 1) && typeof args.query === "string") {
    const query = args.query.toLowerCase();
    return result({ tasks: planner.tasks.filter(t => t.title.toLowerCase().includes(query)).slice(0, 30) }, "Searched tasks");
  }
  const proposal = name === "propose_plan" ? proposalFromModel(args, planner, now) : null;
  return { content: proposal ? "Proposed. Nothing saved." : "Invalid tool request.", step: null, proposal };
}
