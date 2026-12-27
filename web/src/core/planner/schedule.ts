import { CommandError, creationInput, due, validateCreation } from "./commands";
import { check, object, permit, permitCalendar, rule, text, type Inputs, type Proof, type Rights } from "./domain";
import { repeatFields } from "./eventRecord";
import { editOccurrence } from "./eventScope";
import { shiftTo } from "./occurrences";
import type { Patch } from "./outbox";
import { storedOf } from "./records";
import { firstOccurrence, isOccurrence, newSeries, validate, type Series } from "./repeat";
import { LIST_COLOURS, type BridgeCall, type CalendarEvent, type ListColour, type PlannerMutation, type Project, type Task } from "./types";
import { addWall } from "./wall";
import { instantToWall, zonedInstant } from "./zones";

type Catalog = Pick<Inputs, "calendars" | "lists" | "projects">;
type Fields = Record<string, unknown>;

function validDate(ok: unknown): asserts ok {
  if (!ok) throw new CommandError("invalid_date");
}

function wall(value: unknown, allDay: boolean, zone: string | null) {
  validDate(typeof value === "string" && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(value)
    && (value.length === 10) === allDay && value.slice(0, 4) !== "0000" && addWall(value, 0) === value);
  if (allDay) validDate(zone === null);
  else if (zone !== null) {
    validDate(/^(UTC|[A-Za-z_]+(?:\/[A-Za-z_0-9+-]+)+)$/.test(zone));
    const instant = zonedInstant(zone, +value.slice(0, 4), +value.slice(5, 7), +value.slice(8, 10), +value.slice(11, 13), +value.slice(14));
    validDate(instant && instantToWall(zone, instant) === value);
  } else {
    try { due(value); } catch { throw new CommandError("invalid_date"); }
  }
  return value;
}

function times(start: unknown, end: unknown, allDay: boolean, zone: string | null) {
  const first = wall(start, allDay, zone);
  const last = wall(end, allDay, zone);
  validDate(allDay ? last >= first : last > first);
  return { start: first, end: last };
}

function occurrence(event: CalendarEvent, value: unknown) {
  const date = wall(value, true, null);
  check(event.repeat ? isOccurrence(event.repeat, date) : date === event.start.slice(0, 10));
  return { event, date, allDay: event.allDay, ...shiftTo(event, date) };
}

export function inspectEvent(event: CalendarEvent, args: Fields) {
  object(args, ["event_id", "occurrence"]);
  const series = event.repeat;
  const r = series?.repeat;
  const hit = "occurrence" in args ? occurrence(event, args.occurrence) : null;
  return {
    event_id: event.id, title: event.title, calendar_id: event.calendarId, all_day: event.allDay,
    start: hit?.start ?? event.start, end: hit?.end ?? event.end, zone: event.zone,
    notes: event.notes, place: event.place, reminder: event.reminder,
    recurrence: series && r ? { start: series.start, exclusions: series.skipped,
      rule: { frequency: r.frequency, interval: r.interval, weekdays: r.weekdays,
        end: r.end.type === "never" ? { type: "never" } : { type: r.end.type, value: r.end.value } } } : null,
  };
}

function validateSeries(series: Series | null, start: string) {
  if (!series) return;
  try { validate(series); } catch { throw new CommandError("invalid_input"); }
  check(firstOccurrence(series) === start.slice(0, 10));
}

function makeEvent(input: unknown, at: string, id: string): CalendarEvent {
  object(input, ["title", "calendar_id", "start", "end", "place", "notes", "zone", "rule", "exclusions", "reminder"]);
  const allDay = typeof input.start === "string" && input.start.length === 10;
  const zone = input.zone === undefined ? null : text(input.zone);
  const { start, end } = times(input.start, input.end, allDay, zone);
  const { notes = "", place = "", reminder = null } = input;
  check(typeof notes === "string" && typeof place === "string");
  check(reminder === null || typeof reminder === "number" && Number.isInteger(reminder) && reminder >= 0 && reminder <= 40320);
  let repeat: Series | null = null;
  if ("rule" in input) {
    try { repeat = newSeries(start.slice(0, 10), rule(input.rule)); }
    catch (error) { throw error instanceof CommandError ? error : new CommandError("invalid_input"); }
    validateSeries(repeat, start);
  }
  if ("exclusions" in input) {
    const dates = input.exclusions;
    check(repeat && Array.isArray(dates) && dates.length <= 64 && new Set(dates).size === dates.length);
    for (const d of dates) check(isOccurrence(repeat, wall(d, true, null)));
    repeat.skipped = [...dates].sort();
  }
  return { id, title: text(input.title).trim(), calendarId: text(input.calendar_id), allDay, start, end, place, notes,
    people: [], reminder, repeat, zone, overrideOf: null, readOnly: false, deletedAt: null, createdAt: at, updatedAt: at };
}

type ScheduleProof = Proof & { events: string[]; calendars: string[] };
function proofFor(grant: string): ScheduleProof {
  return { grant, lists: [], projects: [], tasks: [], tags: [], calendars: [], events: [], create: false };
}

function authorize(id: string, rights: Rights, data: Catalog, proof: ScheduleProof) {
  permitCalendar(id, rights, data.calendars);
  if (!proof.calendars.includes(id)) proof.calendars.push(id);
}

export function eventMutation(call: BridgeCall, rights: Rights, data: Inputs, at: string, newId: () => string) {
  const proof = proofFor(call.grant);
  const patches: Patch[] = [];
  const args = call.args;
  function create(event: CalendarEvent) {
    authorize(event.calendarId, rights, data, proof);
    validateSeries(event.repeat, event.start);
    patches.push({ type: "event", id: event.id, key: newId(), op: "create", record: storedOf("event", event) });
    proof.events.push(event.id);
    return event;
  }
  if (call.action === "event.create") {
    object(args, ["operation_id", "revision", "event"]);
    return { ids: { event_id: create(makeEvent(args.event, at, newId())).id }, proof, patches };
  }
  object(args, ["operation_id", "revision", "event_id", "scope", "occurrence", "calendar_id", "start", "end"]);
  const event = data.events.find(e => e.id === args.event_id);
  permit(event && !event.deletedAt && !event.readOnly);
  const calendarId = text(args.calendar_id);
  authorize(event.calendarId, rights, data, proof);
  authorize(calendarId, rights, data, proof);
  const scope = args.scope;
  check(scope === "series" || scope === "occurrence" || scope === "following");
  check(event.repeat ? "occurrence" in args : scope === "series" && !("occurrence" in args));
  const selected = occurrence(event, event.repeat ? args.occurrence : event.start.slice(0, 10));
  const target = times(args.start, args.end, event.allDay, event.zone);
  try {
    const created = editOccurrence({
      getState: () => data,
      updateEvent(id, patch) {
        const row = data.events.find(e => e.id === id);
        permit(row && !row.readOnly && !row.deletedAt);
        authorize(row.calendarId, rights, data, proof);
        const { repeat, ...fields } = patch;
        const start = fields.start ?? row.start;
        if (fields.start || fields.end) times(start, fields.end ?? row.end, row.allDay, row.zone);
        if (repeat !== undefined) {
          validateSeries(repeat, start);
          Object.assign(fields, repeatFields(row.repeat, repeat));
        }
        patches.push({ type: "event", id, key: newId(), op: "update", fields: { ...fields, updatedAt: at } });
        proof.events.push(id);
      },
      addEvent(input) {
        // Scope copies keep opaque fields and the original wall-clock zone.
        return create({ ...event, id: newId(), calendarId, ...target, repeat: input.series ?? null,
          overrideOf: input.overrideOf ?? null, createdAt: at, updatedAt: at });
      },
    }, selected, scope === "occurrence" ? "this" : scope === "following" ? "following" : "all", { calendarId, ...target });
    return { ids: { event_id: created?.id ?? event.id }, proof, patches };
  } catch (error) {
    throw error instanceof CommandError ? error : new CommandError("invalid_input");
  }
}

/** Both preview and apply compile the same bounded data. Preview discards the patches. */
export function compilePlan(input: unknown, grant: string, rights: Rights, data: Catalog, at: string, newId: () => string) {
  object(input, ["project", "tasks", "blocks"]);
  const { project, tasks, blocks = [] } = input;
  check(Array.isArray(tasks) && tasks.length > 0 && tasks.length <= 100 && Array.isArray(blocks) && blocks.length <= 50);
  object(project, ["project_id", "name", "colour"]);
  const proof = proofFor(grant);
  const patches: Patch[] = [];
  let target: Project;
  if ("project_id" in project) {
    object(project, ["project_id"]);
    const existing = data.projects.find(p => p.id === project.project_id);
    permit(existing && rights.projects?.includes(existing.id));
    target = existing;
  } else {
    permit(rights.create && (rights.projects?.length ?? 0) < 64);
    check(LIST_COLOURS.some(c => c === project.colour));
    target = { id: newId(), name: text(project.name).trim(), colour: project.colour as ListColour, goal: null, sections: [], archived: false };
    proof.create = true;
    patches.push({ type: "project", id: target.id, key: newId(), op: "create", record: storedOf("project", target) });
  }
  proof.projects.push(target.id);
  const task_ids: string[] = [];
  for (const [index, row] of tasks.entries()) {
    object(row, ["list_id", "title", "notes", "priority", "due", "checklist", "section_id"]);
    const { section_id, ...fields } = row;
    if (section_id !== undefined) check(typeof section_id === "string" && target.sections.some(s => s.id === section_id));
    if (fields.checklist !== undefined) check(Array.isArray(fields.checklist) && fields.checklist.length <= 100);
    const taskArgs = fields as Extract<PlannerMutation, { command: "task.create" }>["args"];
    validateCreation(taskArgs);
    const spec = creationInput(taskArgs, newId);
    const listId = taskArgs.list_id;
    permit(rights.lists.includes(listId) && data.lists.some(l => l.id === listId));
    if (!proof.lists.includes(listId)) proof.lists.push(listId);
    // Project views break equal-due ties by createdAt. Preserve that ordering after reopen.
    const createdAt = new Date(Date.parse(at) - (tasks.length - 1 - index)).toISOString();
    const task: Task = { id: newId(), title: spec.title.trim(), listId, projectId: target.id, sectionId: section_id ?? null,
      due: spec.due ?? null, priority: spec.priority ?? "none", notes: spec.notes ?? "", checklist: spec.checklist ?? [],
      done: false, completedAt: null, deletedAt: null, reminder: null, tags: [], repeat: null, overrideOf: null,
      completions: [], createdAt, updatedAt: at };
    patches.push({ type: "task", id: task.id, op: "create", key: newId(), record: storedOf("task", task) });
    proof.tasks.push({ id: task.id, deleted: false });
    task_ids.push(task.id);
  }
  for (const block of blocks) {
    const event = makeEvent(block, at, newId());
    authorize(event.calendarId, rights, data, proof);
    patches.push({ type: "event", id: event.id, op: "create", key: newId(), record: storedOf("event", event) });
    proof.events.push(event.id);
  }
  return { patches, proof, ids: { project_id: target.id, task_ids, event_ids: proof.events } };
}
