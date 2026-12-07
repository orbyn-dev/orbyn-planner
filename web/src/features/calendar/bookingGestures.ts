import { addWall, daysBetween, wallMinutes } from "../../core/planner/wall";
import type { Occurrence } from "../../core/planner/occurrences";
import type { NewEvent } from "../../core/planner/types";
import type { EventBlock } from "../../ui/product/UiProvider";

export interface BookingSlot { day: string; minute: number }
export const slotKey = (slot: BookingSlot): string => `${slot.day}|${slot.minute}`;
export const slotTime = ({ day, minute }: BookingSlot): string => addWall(`${day}T00:00`, 0, minute);
export const snapMinute = (minute: number): number => Math.max(0, Math.min(1410, Math.floor(minute / 30) * 30));

/** A rectangular gesture adds/removes half-hour cells; separate gestures may leave gaps. */
export function paintCells(base: ReadonlySet<string>, from: BookingSlot, to: BookingSlot, days: readonly string[], add: boolean): Set<string> {
  const cells = new Set(base);
  const first = Math.min(days.indexOf(from.day), days.indexOf(to.day));
  const last = Math.max(days.indexOf(from.day), days.indexOf(to.day));
  for (let d = first; d <= last; d++) {
    if (!days[d]) continue;
    for (let minute = Math.min(from.minute, to.minute); minute <= Math.max(from.minute, to.minute); minute += 30) {
      const key = slotKey({ day: days[d]!, minute });
      if (add) cells.add(key); else cells.delete(key);
    }
  }
  return cells;
}

export function selectedBlocks(cells: ReadonlySet<string>): EventBlock[] {
  const sorted = Array.from(cells, (key) => {
    const [day, minute] = key.split("|");
    return { day: day!, minute: Number(minute) };
  }).sort((a, b) => a.day.localeCompare(b.day) || a.minute - b.minute);
  const blocks: EventBlock[] = [];
  for (const cell of sorted) {
    const start = slotTime(cell);
    const end = addWall(start, 0, 30);
    const previous = blocks.at(-1);
    if (previous?.end === start && previous.start.slice(0, 10) === cell.day) previous.end = end;
    else blocks.push({ start, end });
  }
  return blocks;
}

/** Copy only occurrence content, never identity, recurrence ownership, read-only status or source time zone. */
export function snapshotOccurrence(occ: Occurrence): NewEvent {
  const event = occ.event;
  return {
    title: event.title, calendarId: event.calendarId, start: occ.start, end: occ.end, allDay: occ.allDay,
    place: event.place, notes: event.notes, people: event.people.map((person) => ({ ...person })), reminder: event.reminder,
    profile: event.profile ?? "", colour: event.colour ?? null,
  };
}

export function pasteBlock(template: NewEvent, slot: BookingSlot): EventBlock {
  if (template.allDay) return { start: slot.day, end: addWall(slot.day, daysBetween(template.start, template.end)), allDay: true };
  const start = slotTime(slot);
  return { start, end: addWall(start, 0, Math.max(0, wallMinutes(template.end) - wallMinutes(template.start))), allDay: false };
}

export function shortcutAllowed(event: Pick<KeyboardEvent, "target" | "isComposing" | "altKey">): boolean {
  if (event.isComposing || event.altKey) return false;
  const target = event.target instanceof Element ? event.target : null;
  return !target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="dialog"], [inert]');
}
