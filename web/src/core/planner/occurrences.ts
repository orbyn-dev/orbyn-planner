import { addWall, daysBetween, lastDayOf, wallMinutes } from "./wall";
import { instantToWall, wallToLocal } from "./zones";
import { parseDue } from "./dates";
import { occurrences as seriesOccurrences, type Repeat } from "./repeat";
import type { CalendarEvent } from "./types";

/** One appearance of an event on the calendar: a single event, or one date of a series. */
export interface Occurrence {
  event: CalendarEvent;
  /** The date of this occurrence's start, `YYYY-MM-DD`. */
  date: string;
  /** Original wall times, retained even when the viewer sees a repeated hour. */
  source?: { start: string; end: string };
  /** `YYYY-MM-DDTHH:mm`, or `YYYY-MM-DD` for an all-day event. */
  start: string;
  end: string;
  allDay: boolean;
}

/** Two source dates can fall on the same viewer day when the clocks go back. */
export const sourceDate = (occ: Occurrence) => occ.source?.start.slice(0, 10) ?? occ.date;
export const occurrenceKey = (occ: Occurrence) => `event:${occ.event.id}:${sourceDate(occ)}`;

export function matchesOccurrence(occ: Occurrence, key: { id: string; date: string; sourceDate?: string } | null) {
  return key?.id === occ.event.id && (key.sourceDate ? sourceDate(occ) === key.sourceDate : occ.date === key.date);
}

export class UnrepresentableTime extends Error {}

export function sourceOccurrence(occ: Occurrence): Occurrence {
  if (!occ.source) return occ;
  return { ...occ, ...occ.source, date: sourceDate(occ) };
}

/** Only changed endpoints need conversion. A repeated viewer hour can name two instants. */
export function sourceEdit(occ: Occurrence, start: string, end: string, allDay = occ.allDay) {
  const occurrence = sourceOccurrence(occ);
  const zone = occ.event.zone;
  if (!zone || allDay) return { occurrence, start, end };
  const convert = (value: string, key: "start" | "end") => {
    if (value === occ[key]) return occurrence[key];
    const wall = instantToWall(zone, parseDue(value).date);
    return wall && wallToLocal(zone, wall) === value ? wall : null;
  };
  const from = convert(start, "start");
  const to = convert(end, "end");
  if (!from || !to || to <= from) throw new UnrepresentableTime("This time range can’t be represented in the event’s time zone.");
  return { occurrence, start: from, end: to };
}

/** Moves an event's start and end to start on `date`, keeping its length and its times of day. */
export function shiftTo(event: Pick<CalendarEvent, "start" | "end" | "allDay">, date: string): { start: string; end: string } {
  const days = daysBetween(event.start, date);
  if (days === 0) return { start: event.start, end: event.end };
  return { start: addWall(event.start, days), end: addWall(event.end, days) };
}

/**
 * How many ranges are remembered per event. A calendar view asks for one or two ranges at a time and
 * moves on, so a few are plenty; a larger cap only kept stale ones alive for every event.
 */
const MAX_RANGES = 8;

const cache = new WeakMap<CalendarEvent, Map<string, Occurrence[]>>();

/** The occurrences of one repeating event in a range, remembered per event and range. */
function repeating(event: CalendarEvent, from: string, to: string): Occurrence[] {
  let ranges = cache.get(event);
  if (!ranges) cache.set(event, (ranges = new Map()));
  const key = `${from}|${to}`;
  const hit = ranges.get(key);
  if (hit) return hit;
  const length = Math.max(daysBetween(event.start, lastDayOf(event.start, event.end, event.allDay)), 0);
  const early = addWall(from, -length);
  const out: Occurrence[] = [];
  for (const date of seriesOccurrences(event.repeat!, early, to)) {
    const { start, end } = shiftTo(event, date);
    if (lastDayOf(start, end, event.allDay) >= from) out.push({ event, date, start, end, allDay: event.allDay });
  }
  if (ranges.size >= MAX_RANGES) ranges.clear();
  ranges.set(key, out);
  return out;
}

/**
 * An event written in another time zone repeats at the same wall time there. Its dates are found in
 * that zone with room for the event span and zone differences, then converted to the viewer's time so a
 * change of daylight saving in either place moves it correctly.
 */
function zoned(event: CalendarEvent, from: string, to: string, viewer: string): Occurrence[] {
  let ranges = zonedCache.get(event);
  if (!ranges) zonedCache.set(event, (ranges = new Map()));
  // Occurrences are in the viewer's time, so a change of the device's time zone must miss the cache.
  const key = `${from}|${to}|${viewer}`;
  const hit = ranges.get(key);
  if (hit) return hit;
  const out = zonedUncached(event, from, to);
  if (ranges.size >= MAX_RANGES) ranges.clear();
  ranges.set(key, out);
  return out;
}

const zonedCache = new WeakMap<CalendarEvent, Map<string, Occurrence[]>>();

const viewerZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The length of an event as written, in minutes of its own wall clock. */
const lengthMinutes = (start: string, end: string) => daysBetween(start, end) * 1440 + wallMinutes(end) - wallMinutes(start);

function zonedUncached(event: CalendarEvent, from: string, to: string): Occurrence[] {
  const zone = event.zone!;
  const out: Occurrence[] = [];
  const length = Math.max(lengthMinutes(event.start, event.end), 0);
  const span = Math.max(daysBetween(event.start, event.end), 0);
  const base = event.repeat
    ? seriesOccurrences(event.repeat, addWall(from, -span - 2), addWall(to, 2)).map((date) => shiftTo(event, date))
    : [{ start: event.start, end: event.end }];
  for (const w of base) {
    const start = wallToLocal(zone, w.start) ?? w.start;
    let end = wallToLocal(zone, w.end) ?? w.end;
    // A start inside a skipped hour moves forward by the gap; an end that then lands at or before it keeps the written length.
    if (end <= start) end = addWall(start, 0, length);
    if (start.slice(0, 10) <= to && lastDayOf(start, end, false) >= from) out.push({ event, date: start.slice(0, 10), start, end, source: w, allDay: false });
  }
  return out;
}

/** Every occurrence of the visible events that touches the days `from` to `to` (inclusive, `YYYY-MM-DD`), in start order. */
export function expandEvents(events: readonly CalendarEvent[], from: string, to: string): Occurrence[] {
  const out: Occurrence[] = [];
  // The device's time zone is read once for the whole expansion, not once per zoned event.
  const viewer = viewerZone();
  for (const event of events) {
    if (event.deletedAt !== null) continue;
    if (event.zone && !event.allDay) {
      out.push(...zoned(event, from, to, viewer));
    } else if (event.repeat) {
      out.push(...repeating(event, from, to));
    } else if (event.start.slice(0, 10) <= to && lastDayOf(event.start, event.end, event.allDay) >= from) {
      out.push({ event, date: event.start.slice(0, 10), start: event.start, end: event.end, allDay: event.allDay });
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start) || a.event.title.localeCompare(b.event.title));
}

const WEEKDAY_NAMES = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" } as const;

/** "Every day", "Every 2 weeks", "Every Tuesday", "Every Monday and Saturday". */
export function ruleLabel(repeat: Repeat): string {
  const { frequency, interval, weekdays } = repeat;
  const unit = { daily: "day", weekly: "week", monthly: "month", yearly: "year" }[frequency];
  if (frequency === "weekly" && weekdays.length > 0 && interval === 1) {
    const names = weekdays.map((d) => WEEKDAY_NAMES[d]);
    return `Every ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]}`;
  }
  return interval === 1 ? `Every ${unit}` : `Every ${interval} ${unit}s`;
}

/** "Never", or the rule in words. */
export function repeatLabel(series: CalendarEvent["repeat"]): string {
  return series ? ruleLabel(series.repeat) : "Never";
}
