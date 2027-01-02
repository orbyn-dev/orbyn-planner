import { CommandError, due, operationId, validText } from "./commands";
import { repeatFields } from "./eventRecord";
import { inOrder, keyBetween } from "./order";
import type { Patch } from "./outbox";
import { MAX_TAGS_PER_TASK, sectionFields, storedOf, TAG_PREFIX } from "./records";
import { DAYS, isOccurrence, validate, type Repeat } from "./repeat";
import { completeRepeating, editTaskRepeat } from "./taskRepeat";
import { LIST_COLOURS, PRIORITIES, type BridgeCall, type CalendarEvent, type PlannerCalendar, type ListColour, type Project, type Task, type TaskList } from "./types";

type Fields = Record<string, unknown>;
export interface Rights { calendars: string[]; calendarAccess?: boolean; lists: string[]; projects?: string[]; tags?: string[]; create?: boolean }
export interface Proof {
  grant: string;
  events?: string[];
  calendars?: string[];
  lists: string[];
  projects: string[];
  tags: string[];
  tasks: { id: string; deleted: boolean }[];
  create: boolean;
}
export interface Inputs {
  calendars: PlannerCalendar[];
  events: CalendarEvent[];
  tasks: Task[];
  lists: TaskList[];
  projects: Project[];
  tags: string[];
  purged: string[];
}
export const actions = ["event.create", "event.reschedule", "plan.apply", "task.edit", "task.complete", "task.duplicate", "task.trash", "task.restore",
  "task.repeat", "checklist.change", "section.edit", "list.save", "project.save"];

export function check(ok: unknown): asserts ok {
  if (!ok) throw new CommandError("invalid_input");
}
export function permit(ok: unknown): asserts ok {
  if (!ok) throw new CommandError("scope_denied");
}
export function object(value: unknown, keys: string[]): asserts value is Fields {
  check(value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every(k => keys.includes(k)));
}
export function text(value: unknown) {
  check(validText(value));
  return value;
}
function date(value: unknown, day = false) {
  try {
    check(typeof value === "string" && (!day || value.length === 10));
    due(value);
    return value;
  } catch { throw new CommandError("invalid_date"); }
}

function order(rows: { id: string; order: string }[], id: string, before: unknown) {
  const rest = inOrder(rows.filter(r => r.id !== id));
  const i = before === undefined ? rest.length : rest.findIndex(r => r.id === before);
  check(i >= 0);
  const key = keyBetween(rest[i - 1]?.order ?? null, rest[i]?.order ?? null);
  check(key);
  return key;
}

export function rule(input: unknown): Repeat {
  object(input, ["frequency", "weekdays", "interval", "end"]);
  const { frequency, weekdays, end } = input;
  check(["daily", "weekly", "monthly", "yearly"].includes(text(frequency)));
  check(Array.isArray(weekdays) && weekdays.every(d => DAYS.includes(d)) && new Set(weekdays).size === weekdays.length);
  object(end, ["type", "value"]);
  if (end.type === "until") date(end.value, true);
  else if (end.type === "count") check(Number.isInteger(end.value));
  else check(end.type === "never" && !("value" in end));
  return input as unknown as Repeat; // validate(series) also checks the rule against its actual start.
}

export function permitCalendar(id: string, rights: Rights, calendars: PlannerCalendar[]) {
  permit(rights.calendarAccess && rights.calendars.includes(id) && calendars.some(c => c.id === id && c.kind.type === "local"));
}

export function authorizeReplay(proof: Proof, rights: Rights, data: Inputs) {
  permit(!proof.create || rights.create);
  for (const id of proof.calendars ?? []) permitCalendar(id, rights, data.calendars);
  for (const id of proof.events ?? []) {
    const event = data.events.find(e => e.id === id);
    permit(event && !event.deletedAt && !event.readOnly);
    permitCalendar(event.calendarId, rights, data.calendars);
  }
  permit(proof.lists.every(id => rights.lists.includes(id) && data.lists.some(l => l.id === id)));
  permit(proof.projects.every(id => rights.projects?.includes(id) && data.projects.some(p => p.id === id)));
  permit(proof.tags.every(id => rights.tags?.includes(id) && data.tags.includes(id)));
  for (const { id, deleted } of proof.tasks) {
    const current = data.tasks.find(t => t.id === id);
    permit(current && !!current.deletedAt === deleted && rights.lists.includes(current.listId));
    permit(!current.projectId || rights.projects?.includes(current.projectId));
  }
}

/** Compiled synchronously from authoritative records inside the journal transaction. */
export function planMutation(call: BridgeCall, rights: Rights, data: Inputs, at: string, newId: () => string) {
  const { action } = call;
  const { operation_id, revision, ...args } = call.args;
  check(validText(revision) && operationId(operation_id));
  const patches: Patch[] = [];
  const ids: Record<string, string> = {};
  const proof: Proof = { grant: call.grant, lists: [], projects: [], tags: [], tasks: [], create: false };
  function list(id: string) {
    permit(rights.lists.includes(id) && data.lists.some(l => l.id === id));
    proof.lists.push(id);
  }
  function project(id: string) {
    const p = data.projects.find(p => p.id === id);
    permit(rights.projects?.includes(id) && p);
    proof.projects.push(id);
    return p;
  }
  function tag(id: string) {
    permit(rights.tags?.includes(id) && data.tags.includes(id));
    proof.tags.push(id);
  }
  function source(t: Task) {
    list(t.listId);
    if (t.projectId) project(t.projectId);
  }
  function change(t: Task, fields: Fields) {
    source(t);
    const deleted = !!fields.deletedAt;
    proof.tasks.push({ id: t.id, deleted });
    for (const id of t.tags) if (data.purged.includes(id)) fields[TAG_PREFIX + id] = false;
    patches.push({ type: "task", id: t.id, op: deleted ? "delete" : "update", key: newId(), fields: { ...fields, updatedAt: at } });
  }
  function copy(t: Task, fields: Partial<Task>): Task {
    for (const id of t.tags) tag(id);
    const next = { ...t, id: newId(), done: false, completedAt: null, completions: [], createdAt: at, updatedAt: at,
      overrideOf: null, checklist: t.checklist.map(c => ({ ...c, id: newId() })), ...fields };
    proof.tasks.push({ id: next.id, deleted: false });
    patches.push({ type: "task", id: next.id, op: "create", key: newId(), record: storedOf("task", next) });
    return next;
  }
  function save() {
    const isList = action === "list.save";
    const key = isList ? "list_id" : "project_id";
    object(args, isList ? [key, "colour", "name"] : [key, "colour", "name", "goal", "archived"]);
    const { name, colour, goal, archived } = args;
    const fields: Fields = {};
    if ("name" in args) fields.name = text(name).trim();
    if ("colour" in args) { check(LIST_COLOURS.some(c => c === colour)); fields.colour = colour; }
    if ("goal" in args) fields.goal = goal === null ? null : date(goal, true);
    if ("archived" in args) { check(typeof archived === "boolean"); fields.archived = archived; }
    check(Object.keys(fields).length);
    if (key in args) {
      const id = text(args[key]);
      if (isList) {
        list(id);
        permit(!data.lists.find(l => l.id === id)?.isInbox);
      } else project(id);
      ids[key] = id;
      patches.push({ type: isList ? "list" : "project", id, op: "update", fields, key: newId() });
    } else {
      permit(rights.create);
      const scope = isList ? rights.lists : (rights.projects ??= []);
      check(scope.length < 64 && colour !== undefined);
      const id = newId();
      proof.create = true;
      scope.push(id);
      (isList ? proof.lists : proof.projects).push(id);
      ids[key] = id;
      const base = { id, name: text(name).trim(), colour: colour as ListColour };
      const record = isList ? { ...base, isInbox: false } :
        storedOf("project", { ...base, goal: null, sections: [], archived: false, ...fields });
      patches.push({ type: isList ? "list" : "project", id, op: "create", record, key: newId() });
    }
  }
  function section() {
    object(args, ["project_id", "change"]);
    const p = project(text(args.project_id));
    const c = args.change;
    object(c, ["kind", "section_id", "name", "before_id"]);
    const id = c.kind === "add" ? newId() : text(c.section_id);
    check(c.kind === "add" || p.sections.some(s => s.id === id));
    ids.section_id = id;
    ids.project_id = p.id;
    let fields: Fields;
    if (c.kind === "add") {
      object(c, ["kind", "name", "before_id"]);
      fields = sectionFields.add({ id, name: text(c.name).trim(), order: order(p.sections, id, c.before_id) });
    } else if (c.kind === "rename") {
      object(c, ["kind", "name", "section_id"]);
      fields = sectionFields.rename(id, text(c.name).trim());
    } else if (c.kind === "move") {
      object(c, ["kind", "section_id", "before_id"]);
      fields = sectionFields.move(id, order(p.sections, id, c.before_id));
    } else {
      check(c.kind === "remove");
      object(c, ["kind", "section_id"]);
      fields = sectionFields.remove(id);
      for (const t of data.tasks) if (!t.deletedAt && t.projectId === p.id && t.sectionId === id) change(t, { sectionId: null });
    }
    patches.unshift({ type: "project", id: p.id, op: "update", fields, key: newId() });
  }
  function edit(t: Task) {
    object(args, ["task_id", "changes"]);
    const c = args.changes;
    object(c, ["title", "notes", "priority", "due", "list_id", "placement", "tags"]);
    check(Object.keys(c).length);
    const fields: Fields = {};
    if ("title" in c) fields.title = text(c.title).trim();
    if ("notes" in c) { check(typeof c.notes === "string"); fields.notes = c.notes; }
    if ("priority" in c) { check(PRIORITIES.some(p => p === c.priority)); fields.priority = c.priority; }
    if ("due" in c) { check(!t.repeat); fields.due = c.due === null ? null : date(c.due); }
    if ("list_id" in c) { list(text(c.list_id)); fields.listId = c.list_id; }
    if ("placement" in c) {
      const dest = c.placement;
      fields.projectId = fields.sectionId = null;
      if (dest !== null) {
        object(dest, ["project_id", "section_id"]);
        const p = project(text(dest.project_id));
        fields.projectId = p.id;
        if ("section_id" in dest) {
          check(p.sections.some(s => s.id === dest.section_id));
          fields.sectionId = dest.section_id;
        }
      }
    }
    if ("tags" in c) {
      const next = c.tags;
      check(Array.isArray(next) && next.length <= MAX_TAGS_PER_TASK && new Set(next).size === next.length);
      for (const id of new Set([...t.tags, ...next])) {
        tag(text(id));
        if (t.tags.includes(id) !== next.includes(id)) fields[TAG_PREFIX + id] = next.includes(id);
      }
    }
    change(t, fields);
  }

  function checklist(t: Task) {
    object(args, ["task_id", "change"]);
    const c = args.change;
    object(c, ["kind", "entry_id", "title", "before_id"]);
    const id = c.kind === "add" ? newId() : text(c.entry_id);
    ids.entry_id = id;
    const items = t.checklist.filter(i => i.id !== id);
    if (c.kind === "add") {
      object(c, ["kind", "title", "before_id"]);
      items.push({ id, title: text(c.title).trim(), done: false, order: order(items, id, c.before_id) });
    } else {
      const entry = t.checklist.find(i => i.id === id);
      if (!entry) throw new CommandError("not_found");
      if (c.kind === "move") {
        object(c, ["kind", "entry_id", "before_id"]);
        items.push({ ...entry, order: order(items, id, c.before_id) });
      } else {
        check(c.kind === "remove");
        object(c, ["kind", "entry_id"]);
      }
    }
    change(t, { checklist: inOrder(items) });
  }

  function recurrence(t: Task) {
    object(args, ["task_id", "scope", "due", "rule", "stop"]);
    const scope = args.scope;
    check(scope === "series" || scope === "following" || scope === "occurrence");
    check(!t.overrideOf && !t.done && (t.repeat || (scope === "series" && args.rule)));
    const nextDue = "due" in args ? date(args.due) : t.due;
    check(nextDue && (args.due || args.rule || args.stop));
    if ("stop" in args) check(args.stop === true && !args.rule && scope === "series");
    if (scope === "occurrence") check(!args.rule && args.due && args.due !== t.due);
    const repeat = "rule" in args ? rule(args.rule) : args.stop ? null : undefined;
    try {
      editTaskRepeat({
        nowIso: () => at, getState: () => data,
        updateTask(id, patch) {
          const row = data.tasks.find(r => r.id === id)!;
          const { repeat, ...fields } = patch;
          if (repeat) validate(repeat);
          if (fields.due) date(fields.due);
          // A task due on a day its own rule skips could not be moved or skipped afterwards.
          if (repeat && !fields.done) check(isOccurrence(repeat, String(fields.due ?? row.due).slice(0, 10)));
          if (repeat !== undefined) Object.assign(fields, repeatFields(row.repeat, repeat));
          change(row, fields);
        },
        addTask(input) {
          const result = copy(t, { due: nextDue, repeat: null, overrideOf: input.overrideOf ?? null });
          ids.copy_id = result.id;
          return result;
        },
      }, t, { due: nextDue, repeat }, scope === "occurrence" ? "this" : scope === "series" ? "all" : "following", nextDue.slice(0, 10));
    } catch (e) {
      if (e instanceof CommandError) throw e;
      throw new CommandError("invalid_input");
    }
  }

  if (action === "list.save" || action === "project.save") save();
  else if (action === "section.edit") section();
  else {
    const id = text(args.task_id);
    const t = data.tasks.find(r => r.id === id);
    permit(t && !!t.deletedAt === (action === "task.restore"));
    source(t);
    ids.task_id = id;
    switch (action) {
      case "task.edit": edit(t); break;
      case "task.repeat": recurrence(t); break;
      case "checklist.change": checklist(t); break;
      case "task.complete":
        object(args, ["task_id", "done"]);
        check(typeof args.done === "boolean" && t.done !== args.done);
        change(t, args.done && t.repeat ? completeRepeating(t, at) : { done: args.done, completedAt: args.done ? at : null });
        break;
      case "task.duplicate": {
        object(args, ["task_id", "list_id"]);
        const listId = text(args.list_id);
        list(listId);
        proof.tasks.push({ id, deleted: false });
        ids.task_id = copy(t, { listId }).id;
        break;
      }
      case "task.trash":
        object(args, ["task_id"]);
        change(t, { deletedAt: at });
        for (const row of data.tasks) if (!row.deletedAt && row.overrideOf?.id === id) change(row, { overrideOf: null });
        break;
      case "task.restore": {
        object(args, ["task_id"]);
        const lost = t.sectionId && !data.projects.find(p => p.id === t.projectId)?.sections.some(s => s.id === t.sectionId);
        change(t, { deletedAt: null, ...(lost ? { sectionId: null } : {}) });
        break;
      }
      default: throw new CommandError("invalid_input");
    }
  }
  check(patches.length);
  return { patches, proof, ids };
}
