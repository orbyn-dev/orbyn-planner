import { dateKey, makeDue, parseDue } from "./dates";
import { keyBetween } from "./order";
import { PRIORITIES, type NewTask, type PlannerMutation, type Task } from "./types";

type Failure = "invalid_input" | "wrong_profile" | "not_found" | "operation_conflict" | "stale_revision" | "unavailable" | "persistence_failed"
  | "scope_denied" | "grant_revoked" | "grant_expired" | "cancelled" | "invalid_date" | "approval_required" | "invalid_preview" | "preview_expired" | "message_too_large";

export class CommandError extends Error {
  readonly local = "failed";
  constructor(readonly code: Failure) {
    super(code);
  }
}

function requireInput(ok: boolean): asserts ok {
  if (!ok) throw new CommandError("invalid_input");
}

function shape(value: unknown, allowed: string[]) {
  requireInput(typeof value === "object" && value !== null && !Array.isArray(value)
    && Object.keys(value).every(k => allowed.includes(k)));
}

export function validText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function offset(value: unknown) {
  requireInput(value === null || (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 40320));
}

/** parseDue alone normalizes impossible calendar dates and local clock gaps. */
export function due(value: string | null) {
  if (value === null) return;
  requireInput(typeof value === "string" && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(value));
  const { date, hasTime } = parseDue(value);
  requireInput((hasTime ? makeDue(date, true) : dateKey(date)) === value);
}

export function validateCreation(a: Extract<PlannerMutation, { command: "task.create" }>["args"]) {
  shape(a, ["title", "list_id", "notes", "priority", "due", "reminder", "checklist"]);
  requireInput(validText(a.title) && validText(a.list_id));
  if ("notes" in a) requireInput(typeof a.notes === "string");
  if ("priority" in a) requireInput(a.priority !== undefined && PRIORITIES.includes(a.priority));
  if ("due" in a) { requireInput(a.due !== undefined); due(a.due); }
  if ("reminder" in a) offset(a.reminder);
  if ("checklist" in a) {
    requireInput(Array.isArray(a.checklist));
    for (const item of a.checklist) {
      shape(item, ["title"]);
      requireInput(validText(item.title));
    }
  }
}

export function operationId(value: unknown): value is string {
  return validText(value) && /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(value);
}

export function validateMutation(request: PlannerMutation) {
  const base = ["version", "command", "operation_id", "profile_id", "args"];
  shape(request, [...base, "revision"]);
  requireInput(request.version === 1 && validText(request.profile_id) && operationId(request.operation_id));
  if (request.command === "task.create") {
    shape(request, base);
    validateCreation(request.args);
    return;
  }
  requireInput(request.command === "reminder.set" || request.command === "checklist.complete" || request.command === "checklist.rename");
  if (request.command !== "checklist.complete" || "revision" in request) requireInput(validText(request.revision));
  if (request.command === "reminder.set") {
    shape(request.args, ["task_id", "reminder"]);
    offset(request.args.reminder);
  } else if (request.command === "checklist.rename") {
    shape(request.args, ["task_id", "entry_id", "title"]);
    requireInput(validText(request.args.entry_id) && validText(request.args.title));
  } else {
    shape(request.args, ["task_id", "entry_id", "done"]);
    requireInput(validText(request.args.entry_id) && typeof request.args.done === "boolean");
  }
  requireInput(validText(request.args.task_id));
}

export function creationInput(args: Extract<PlannerMutation, { command: "task.create" }>["args"], newId: () => string): NewTask {
  const { list_id, checklist, ...fields } = args;
  let previous: string | null = null;
  return {
    ...fields, listId: list_id,
    checklist: checklist?.map(({ title }) => {
      const order = keyBetween(previous, null);
      requireInput(order !== null);
      previous = order;
      return { title: title.trim(), id: newId(), done: false, order };
    }),
  };
}

export type ChecklistChange = { entry_id: string; done: boolean } | { entry_id: string; title: string };

/** Always apply to the current array, including any fields added by a newer client. */
export function editEntry(task: Task, change: ChecklistChange) {
  if (!task.checklist.some(c => c.id === change.entry_id)) throw new CommandError("not_found");
  const patch = "done" in change ? { done: change.done } : { title: change.title.trim() };
  return task.checklist.map(c => c.id === change.entry_id ? { ...c, ...patch } : c);
}
