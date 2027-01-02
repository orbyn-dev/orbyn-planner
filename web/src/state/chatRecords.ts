import { DAYS } from "../core/planner/repeat";
import type { FocusAnswer, ProgressAnswer, Proposal } from "../core/planner/assistant";
import type { DayLedger, LedgerRow, WeekDay } from "../core/planner/dayLedger";

export type ProposalState = "open" | "saved" | "discarded";
export type ChatAnswer =
  | { kind: "note"; id: string; text: string }
  | { kind: "noteError"; text: string }
  | { kind: "before"; event: { title: string; start: string }; rows: LedgerRow[]; closed: boolean }
  | { kind: "focus"; value: FocusAnswer }
  | { kind: "progress"; value: ProgressAnswer; unplanned?: number }
  | { kind: "review"; day: string; ledger?: DayLedger; week?: WeekDay[] }
  | { kind: "proposal"; value: Proposal; state: ProposalState }
  | { kind: "unknown" }
  | { kind: "text"; changeRule?: boolean; error?: string; settings?: boolean; steps: string[]; text: string; end: "done" | "stopped" | "failed";
      proposal: { value: Proposal; state: ProposalState } | null };
export interface ChatMessage { id: string; at: string; from?: "assistant"; ask: string; refs?: string[]; answer: ChatAnswer | null }
export interface Chat { id: string; name: string; createdAt: string; updatedAt: string; messages: ChatMessage[] }

type Fields = Record<string, unknown>;
const object = (v: unknown): v is Fields => !!v && typeof v === "object" && !Array.isArray(v);
const string = (v: unknown): v is string => typeof v === "string";
const optional = (v: unknown) => v === null || string(v);
const timestamp = (v: unknown) => string(v) && Number.isFinite(Date.parse(v));
const date = (v: unknown) => string(v) && /^\d{4}-\d\d-\d\d$/.test(v) && timestamp(v);
const due = (v: unknown) => v === null || (string(v) && /^\d{4}-\d\d-\d\d(T\d\d:\d\d)?$/.test(v) && timestamp(v));
const count = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const list = (v: unknown, check: (item: unknown) => boolean) => Array.isArray(v) && Array.from(v).every(check);
const rows = (v: unknown) => list(v, r => object(r) && string(r.taskId) && string(r.title) && optional(r.projectId)
  && string(r.state) && ["open", "done", "moved", "dropped"].includes(r.state)
  && (r.blocked === undefined || typeof r.blocked === "boolean") && due(r.due) && (r.doneAt === null || timestamp(r.doneAt)));
const totals = (v: Fields) => count(v.planned) && count(v.done) && count(v.left);

function repeat(v: unknown) {
  return v === null || (object(v) && string(v.frequency) && ["daily", "weekly", "monthly", "yearly"].includes(v.frequency)
    && count(v.interval) && v.interval !== 0 && list(v.weekdays, d => DAYS.some(day => day === d)) && object(v.end)
    && (v.end.type === "never" || (v.end.type === "count" && count(v.end.value)) || (v.end.type === "until" && date(v.end.value))));
}

function proposal(v: unknown) {
  if (!object(v) || !object(v.value) || !date(v.value.day) || !count(v.value.skippedRepeating)) return false;
  return (v.value.wholeDay === undefined || typeof v.value.wholeDay === "boolean")
    && (v.state === "open" || v.state === "saved" || v.state === "discarded")
    && list(v.value.rows, r => object(r) && string(r.id) && string(r.title) && optional(r.projectId)
      && due(r.due) && due(r.wasDue) && (r.reminder === null || count(r.reminder))
      && (r.create === null ? string(r.taskId) : r.taskId === null && object(r.create) && optional(r.create.listId)
        && string(r.create.priority) && ["none", "low", "medium", "high"].includes(r.create.priority) && repeat(r.create.repeat)));
}

function answer(a: unknown) {
  if (a === null) return true;
  if (!object(a)) return false;
  const v = a.value;
  switch (a.kind) {
    case "note": return string(a.id) && string(a.text);
    case "noteError": return string(a.text);
    case "before": return object(a.event) && string(a.event.title) && string(a.event.start)
      && a.event.start.includes("T") && due(a.event.start) && Array.isArray(a.rows) && a.rows.length > 0
      && rows(a.rows) && typeof a.closed === "boolean";
    case "unknown": return true;
    case "focus": return object(v) && (v.minutesFree === null || count(v.minutesFree)) && rows(v.first) && rows(v.canWait);
    case "progress": return (a.unplanned === undefined || count(a.unplanned)) && object(v) && totals(v) && list(v.byProject, p => object(p) && optional(p.projectId)
      && count(p.planned) && count(p.done));
    case "review": return date(a.day) && (a.ledger === undefined || (object(a.ledger) && totals(a.ledger)
      && a.ledger.day === a.day && rows(a.ledger.rows) && rows(a.ledger.unplannedDone)))
      && (a.week === undefined || list(a.week, d => object(d) && date(d.day)
        && ((count(d.planned) && count(d.done)) || (d.planned === null && d.done === null))));
    case "proposal": return proposal(a);
    case "text": return (a.changeRule === undefined || typeof a.changeRule === "boolean")
      && (a.error === undefined || string(a.error)) && (a.settings === undefined || typeof a.settings === "boolean")
      && list(a.steps, string) && string(a.text) && (a.end === "done" || a.end === "stopped" || a.end === "failed")
      && (a.proposal === null || proposal(a.proposal));
    default: return false;
  }
}

export function validChat(v: unknown): v is Chat {
  if (!object(v) || !string(v.id) || !string(v.name) || !timestamp(v.createdAt) || !timestamp(v.updatedAt)
    || !Array.isArray(v.messages)) return false;
  const kept = [];
  for (const m of v.messages) {
    if (!object(m)) return false;
    const first = m.from === "assistant" || (object(m.answer) && m.answer.kind === "before");
    if (first && m.ask === "") m.from = "assistant";
    else if (m.from !== undefined) delete m.from;
    if (!string(m.id) || !timestamp(m.at) || !string(m.ask) || !answer(m.answer)) {
      if (first) continue;
      return false;
    }
    if (m.refs !== undefined && !(Array.isArray(m.refs) && m.refs.length <= 3 && list(m.refs, string))) delete m.refs;
    kept.push(m);
  }
  if (kept.length !== v.messages.length) v.messages = kept;
  return true;
}
