import { addWall, daysBetween, wallMinutes } from "./wall";
import type { Occurrence } from "./occurrences";
import { DAYS, firstOccurrence, isOccurrence, newSeries, sameCalendarSpacing, skip, splitAt, type Day, type Repeat, type Series } from "./repeat";
import type { CalendarEvent, EventPatch, EventWriter, PlannerStore } from "./types";

/** Which events an edit or delete reaches: "This event", "This and following", "All events". */
export type Scope = "this" | "following" | "all";

/** What a person changed on one occurrence. `repeat` is the new rule (null to stop repeating). */
export type OccurrenceEdit = Omit<EventPatch, "repeat"> & { repeat?: Repeat | null };

/** "This and following" on the first occurrence is the same as "All events". */
const startsSeries = (e: CalendarEvent, date: string) => !e.repeat || firstOccurrence(e.repeat) === date;

const sameRule = (a: Repeat, b: Repeat) => JSON.stringify(a) === JSON.stringify(b);

/** Moves weekdays by whole days: Monday moved one day on is Tuesday. */
export function shiftWeekdays(days: readonly Day[], by: number): Day[] {
  return days.map((d) => DAYS[(((DAYS.indexOf(d) + by) % 7) + 7) % 7]!);
}

const shiftDate = (date: string, by: number) => addWall(date, by);

/** Raised when a move cannot be written as a repeat the engine understands. */
export class CannotMoveSeries extends Error {
  constructor(reason = "some of its days would fall in a different week of the cycle") {
    super(`This repeat can’t be moved like that, because ${reason}. Move this event only, or change the repeat.`);
    this.name = "CannotMoveSeries";
  }
}

/**
 * Weeks run Monday to Sunday and an every-N-weeks cycle counts them from the series' first week. Moving
 * every chosen weekday by `by` days keeps the cycle only if they all stay in the same week as each
 * other; if the move carries some past Sunday into the next week and not the others, the days would
 * sit in different weeks of the cycle, which a single rule cannot say.
 */
export function breaksCycle(series: Series, by: number): boolean {
  const r = series.repeat;
  if (r.frequency !== "weekly" || r.interval < 2 || r.weekdays.length < 2) return false;
  const weeks = new Set(r.weekdays.map((d) => Math.floor((DAYS.indexOf(d) + by) / 7)));
  return weeks.size > 1;
}

/**
 * The event's own first start and end after the occurrence on `occ` moved to `start` and `end`. It
 * moves by whole calendar days and by the change in the time of day, so a daylight-saving change
 * cannot shift it by an hour. A switch between all day and timed takes the form's dates or times as they
 * are: the old ones are written the other way.
 */
function moveBase(event: CalendarEvent, occ: Occurrence, start: string, end: string, allDay: boolean): { start: string; end: string } {
  const days = daysBetween(occ.start, start);
  if (allDay !== event.allDay) {
    const day = addWall(event.start.slice(0, 10), days);
    if (allDay) return { start: day, end: addWall(day, daysBetween(start, end)) };
    const first = `${day}${start.slice(10)}`;
    return { start: first, end: addWall(first, 0, wallMinutes(end) - wallMinutes(start)) };
  }
  const minutes = event.allDay ? 0 : wallMinutes(start) - wallMinutes(start.slice(0, 10)) - (wallMinutes(occ.start) - wallMinutes(occ.start.slice(0, 10)));
  const first = addWall(event.start, days, minutes);
  const last = event.allDay ? addWall(first, daysBetween(start, end)) : addWall(first, 0, wallMinutes(end) - wallMinutes(start));
  return { start: first, end: last };
}

type OccurrenceWriter = Pick<EventWriter, "updateEvent" | "addEvent"> & { getState(): { events: readonly CalendarEvent[] } };

/** The events that replace one date of this event ("This event" edits). */
const overridesOf = (store: OccurrenceWriter, event: CalendarEvent) =>
  store.getState().events.filter((e) => e.overrideOf?.id === event.id && e.deletedAt === null);

export class EventChanged extends Error {
  constructor() { super("This event changed. Open it again before editing it."); }
}

export function sameEventVersion(a: CalendarEvent, b: CalendarEvent): boolean {
  return a === b || (a.updatedAt === b.updatedAt && a.zone === b.zone && a.readOnly === b.readOnly &&
    EVENT_FIELDS.every(key => same(a[key], b[key])));
}

function checkOccurrence(store: OccurrenceWriter, { event, date }: Occurrence) {
  const current = store.getState().events.find(e => e.id === event.id);
  if (!current || current.deletedAt || current.readOnly || !sameEventVersion(current, event) ||
    (current.repeat ? !isOccurrence(current.repeat, date) || overridesOf(store, current).some(o => o.overrideOf!.date === date)
      : current.start.slice(0, 10) !== date)) throw new EventChanged();
}

function shiftedSeries(series: Series, by: number): Series {
  if (breaksCycle(series, by)) throw new CannotMoveSeries();
  const rule = series.repeat;
  const next = {
    ...series,
    start: shiftDate(series.start, by),
    repeat: {
      ...rule,
      weekdays: shiftWeekdays(rule.weekdays, by),
      end: rule.end.type === "until" ? { ...rule.end, value: shiftDate(rule.end.value, by) } : rule.end,
    },
    skipped: series.skipped.map(d => shiftDate(d, by)),
  };
  if (by && (rule.frequency === "monthly" || rule.frequency === "yearly") && !sameCalendarSpacing(series, next)) {
    throw new CannotMoveSeries("the dates would shift by different numbers of days");
  }
  return next;
}

/**
 * Saves a change to one occurrence of an event. "This event" takes the date out of the series and
 * adds a one-off copy with the change, linked to the date it replaces; "This and following" splits
 * the series there; "All events" changes the whole series. Dates taken out of the series, and the
 * one-off copies, stay as they were. Moving the occurrence to another weekday moves the series'
 * weekdays with it. Returns the new event when one was made.
 */
export function editOccurrence(store: OccurrenceWriter, occ: Occurrence, scope: Scope, edit: OccurrenceEdit): CalendarEvent | null {
  checkOccurrence(store, occ);
  const event = occ.event;
  const { repeat: asked, ...fields } = edit;
  const start = fields.start ?? occ.start;
  const end = fields.end ?? occ.end;
  const series = event.repeat;
  // A rule that is the one it already has is not a change, and must not reset anything.
  const rule = asked !== undefined && asked !== null && series && sameRule(series.repeat, asked) ? undefined : asked;

  if (!series) {
    store.updateEvent(event.id, { ...fields, repeat: rule === undefined || rule === null ? null : newSeries(start.slice(0, 10), rule) });
    return null;
  }

  if (scope === "all" || (scope === "following" && startsSeries(event, occ.date))) {
    const moved = moveBase(event, occ, start, end, fields.allDay ?? event.allDay);
    const day = moved.start.slice(0, 10);
    const by = daysBetween(series.start, day);
    let next: Series | null;
    if (rule === null) next = null;
    else if (rule) next = { ...series, ...newSeries(day, rule), skipped: series.skipped.map((d) => shiftDate(d, by)) };
    else next = shiftedSeries(series, by);
    store.updateEvent(event.id, { ...fields, ...moved, repeat: next });
    // The moved copies of single dates travel with the series by the same number of days.
    if (by !== 0) {
      for (const o of overridesOf(store, event)) {
        store.updateEvent(o.id, { start: addWall(o.start, by), end: addWall(o.end, by), overrideOf: { ...o.overrideOf!, date: shiftDate(o.overrideOf!.date, by) } });
      }
    }
    return null;
  }

  if (scope === "this") {
    store.updateEvent(event.id, { repeat: skip(series, occ.date) });
    return store.addEvent({ ...copyOf(event), zone: event.zone, ...fields, start, end, repeat: null, series: null, overrideOf: { id: event.id, date: occ.date } });
  }

  // "following": end the series before this date and start a new one here, keeping what was skipped later on.
  const [first, following] = splitAt(series, occ.date);
  const day = start.slice(0, 10);
  const by = daysBetween(occ.date, day);
  const next = rule === null ? null : rule
    ? { ...following, ...newSeries(day, rule), skipped: following.skipped.map(d => shiftDate(d, by)) }
    : shiftedSeries(following, by);
  store.updateEvent(event.id, { repeat: first });
  const created = store.addEvent({ ...copyOf(event), zone: event.zone, ...fields, start, end, repeat: null, series: next });
  // One-off copies of later dates now belong to the new series.
  for (const o of overridesOf(store, event)) {
    if (o.overrideOf!.date >= occ.date) {
      store.updateEvent(o.id, { start: addWall(o.start, by), end: addWall(o.end, by), overrideOf: { ...o.overrideOf, id: created.id, date: shiftDate(o.overrideOf!.date, by) } });
    }
  }
  return created;
}

/** The parts of an event a copy keeps. */
function copyOf(event: CalendarEvent) {
  return {
    title: event.title,
    calendarId: event.calendarId,
    allDay: event.allDay,
    place: event.place,
    notes: event.notes,
    profile: event.profile ?? "",
    colour: event.colour ?? null,
    people: event.people.map((p) => ({ ...p })),
    reminder: event.reminder,
  };
}

/** Stage the master and its linked exceptions together, including on Undo. */
export async function deleteOccurrence(store: PlannerStore, occ: Occurrence, scope: Scope) {
  const { event, date } = occ;
  const original = event.repeat;
  const { gone, shortened } = await store.saveEvents(events => {
    checkOccurrence(events, occ);
    const all = !original || scope === "all" || (scope === "following" && startsSeries(event, date));
    const shortened = all ? null : scope === "this" ? skip(original, date) : splitAt(original, date)[0];
    if (shortened) events.updateEvent(event.id, { repeat: shortened });
    const overrides = original ? overridesOf(events, event) : [];
    const gone = all ? [event, ...overrides] : scope === "this" ? [] : overrides.filter(o => o.overrideOf!.date >= date);
    for (const row of gone) events.deleteEvent(row.id);
    return { gone, shortened };
  });
  const ids = new Set(gone.map(row => row.id));
  const deleted = store.getState().events.filter(row => ids.has(row.id));
  return () => store.saveEvents(events => {
    const current = new Map(events.getState().events.map(row => [row.id, row]));
    if (deleted.length !== gone.length || deleted.some(row => !row.deletedAt || !same(row, current.get(row.id)))) return false;
    if (shortened) {
      const master = current.get(event.id);
      if (!master?.repeat || master.deletedAt || master.readOnly || master.zone !== event.zone) return false;
      if (scope === "this") {
        // The date only names the same day while the series starts where it did, on the same rule.
        if (master.repeat.start !== shortened.start || !sameRule(master.repeat.repeat, shortened.repeat)) return false;
        const repeat = { ...master.repeat, skipped: master.repeat.skipped.filter(d => d !== date) };
        if (!master.repeat.skipped.includes(date) || !isOccurrence(repeat, date) ||
          overridesOf(events, master).some(o => o.overrideOf!.date === date)) return false;
        events.updateEvent(event.id, { repeat });
      } else {
        if (!same(master.repeat, shortened)) return false;
        events.updateEvent(event.id, { repeat: original });
      }
    }
    for (const row of deleted) events.restoreEvent(row.id);
    return true;
  });
}

/**
 * A standalone copy of one occurrence. A copy of an event from a subscribed calendar goes into the
 * first calendar of your own, never into the subscription.
 */
export function duplicateOccurrence(store: PlannerStore, occ: Occurrence): CalendarEvent {
  const event = occ.event;
  const own = store.getState().calendars.find((c) => c.kind.type === "local");
  const calendarId = event.readOnly ? (own?.id ?? event.calendarId) : event.calendarId;
  return store.addEvent({ ...copyOf(event), calendarId, title: event.title, start: occ.start, end: occ.end, repeat: null, series: null });
}

/** The fields an undo puts back on an event. */
const EVENT_FIELDS = ["title", "calendarId", "allDay", "start", "end", "place", "notes", "profile", "colour", "people", "reminder", "repeat", "overrideOf"] as const;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Save a whole edit together. A stale Undo must never delete an edited replacement or
 * rewind someone else's changes. Check every linked record before staging any inverse. */
export async function undoableEvents<T>(store: PlannerStore, run: (events: EventWriter) => T) {
  const { result, before, after } = await store.saveEvents((events) => {
    const before = new Map(events.getState().events.map((event) => [event.id, event]));
    const result = run(events);
    return { result, before, after: events.getState().events.filter((event) => before.get(event.id) !== event) };
  });
  const changes = after.map((event) => {
    const was = before.get(event.id);
    const fields = EVENT_FIELDS.filter((key) => !was || !same(was[key], event[key]));
    return { event, was, fields };
  });
  const undo = () => store.saveEvents((events) => {
    const current = new Map(events.getState().events.map((event) => [event.id, event]));
    for (const { event, was, fields } of changes) {
      const now = current.get(event.id);
      if (!now || now.deletedAt !== null || now.readOnly || now.zone !== event.zone) return false;
      if (fields.some((key) => !same(now[key], event[key]))) return false;
      if (!was && events.getState().events.some((item) => item.deletedAt === null && item.overrideOf?.id === event.id && !after.some((saved) => saved.id === item.id))) return false;
    }
    for (const { event, was, fields } of changes) {
      if (!was) events.deleteEvent(event.id);
      else if (fields.length) events.updateEvent(event.id, Object.fromEntries(fields.map((key) => [key, key === "profile" ? was.profile ?? "" : key === "colour" ? was.colour ?? null : was[key]])));
    }
    return true;
  });
  return { result, undo };
}
