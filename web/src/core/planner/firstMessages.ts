import { dateKey, dueDayKey, formatTime, parseDue } from "./dates";
import type { DayLedger } from "./dayLedger";
import { occurrenceKey, type Occurrence } from "./occurrences";
import { inQuietHours, type QuietHours } from "./reminderSchedule";

export type FirstMessage =
  | { id: string; kind: "morning" | "evening" }
  | { id: string; kind: "before"; event: { title: string; start: string }; taskIds: string[] };

interface FirstMessageProfile {
  paused: boolean;
  speak: "need" | "never";
  schedule: { morning: boolean; evening: boolean };
  ran: Record<string, string>;
}

export function firstMessages(input: {
  now: Date;
  profile: FirstMessageProfile;
  quiet: QuietHours;
  ledger: DayLedger;
  // The caller supplies occurrences from visible calendars only.
  events: readonly Occurrence[];
  waiting: ReadonlySet<string>;
}): FirstMessage[] {
  const { now, profile, quiet, ledger, events, waiting } = input;
  const { paused, speak, schedule, ran } = profile;
  if (paused || inQuietHours(now, quiet)) return [];

  const messages: FirstMessage[] = [];
  const day = dateKey(now);
  const time = formatTime(now);
  const weekday = now.getDay() >= 1 && now.getDay() <= 5;
  if (schedule.morning && weekday && time >= "08:30" && time < "12:00") {
    const id = `morning:${day}`;
    if (ran[id] !== day) messages.push({ id, kind: "morning" });
  }
  if (schedule.evening && time >= "18:30") {
    const id = `evening:${day}`;
    if (ran[id] !== day) messages.push({ id, kind: "evening" });
  }
  if (speak === "never") return messages;

  const before = new Set(Object.keys(ran).filter(id => id.startsWith("before:") && ran[id] === day));
  const minute = Math.floor(now.getTime() / 60_000);
  for (const occ of events) {
    if (before.size >= 2) break;
    if (occ.allDay) continue;
    const id = `before:${occurrenceKey(occ)}`;
    if (before.has(id)) continue;
    const minutes = parseDue(occ.start).date.getTime() / 60_000 - minute;
    if (minutes < 30 || minutes > 60) continue;

    const taskIds = ledger.rows.filter(({ state, taskId, due }) =>
      state === "open" && (waiting.has(taskId) ||
        (due && due.includes("T") && dueDayKey(due) === day && due <= occ.end))
    ).map(row => row.taskId);
    if (!taskIds.length) continue;
    messages.push({ id, kind: "before", event: { title: occ.event.title, start: occ.start }, taskIds });
    before.add(id);
  }
  return messages;
}
