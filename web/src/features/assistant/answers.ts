import { dateKey, makeDue } from "../../core/planner/dates";
import type { DayLedger, LedgerRow } from "../../core/planner/dayLedger";
import type { Occurrence } from "../../core/planner/occurrences";
import { addWall, wallMinutes } from "../../core/planner/wall";

export const UNKNOWN_ANSWER = {
  text: "I can’t answer that yet. Try one of these.",
  prompts: ["What should I finish before 6?", "Plan tomorrow and remind me", "How am I doing?", "Review my day"],
} as const;

export interface FocusAnswer {
  minutesFree: number | null;
  first: LedgerRow[];
  canWait: LedgerRow[];
}

export interface ProgressAnswer {
  planned: number;
  done: number;
  left: number;
  byProject: { projectId: string | null; planned: number; done: number }[];
}

function freeMinutes(events: readonly Occurrence[], start: string, limit: string): number {
  const timed = events.filter((event) => !event.allDay && event.end > start && event.start < limit);
  let cursor = wallMinutes(start);
  let free = 0;
  for (const event of timed.sort((a, b) => a.start.localeCompare(b.start))) {
    free += Math.max(0, wallMinutes(event.start) - cursor);
    cursor = Math.max(cursor, wallMinutes(event.end));
  }
  return free + Math.max(0, wallMinutes(limit) - cursor);
}

export function answerFocus(ledger: DayLedger, events: readonly Occurrence[], before: string | null, now: Date): FocusAnswer {
  const start = makeDue(now, true);
  let limit = before && dateKey(now) + "T" + before;
  if (limit && limit < start) limit = addWall(limit, 1);

  const first: LedgerRow[] = [];
  const canWait: LedgerRow[] = [];
  for (const row of ledger.rows) {
    if (row.state !== "open") continue;
    if (!limit || (row.due && row.due.includes("T") && row.due < limit)) first.push(row);
    else canWait.push(row);
  }
  const rank = (row: LedgerRow) => (row.blocked ? 2 : 0) + (row.due?.includes("T") ? 0 : 1);
  const byRank = (a: LedgerRow, b: LedgerRow) => rank(a) - rank(b);
  return { minutesFree: limit ? freeMinutes(events, start, limit) : null, first: first.sort(byRank), canWait: canWait.sort(byRank) };
}

export function answerProgress({ planned, done, left, rows }: DayLedger): ProgressAnswer {
  const projects = new Map<string | null, ProgressAnswer["byProject"][number]>();
  for (const { projectId, state } of rows) {
    const counts = projects.get(projectId) ?? { projectId, planned: 0, done: 0 };
    counts.planned++;
    if (state === "done") counts.done++;
    projects.set(projectId, counts);
  }
  return { planned, done, left, byProject: [...projects.values()] };
}
