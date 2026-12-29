import { addDays, dateKey, type WeekStart } from "../../core/planner/dates";
import { parseWhen, readTime } from "../../core/planner/whenParser";

export type Intent =
  | { kind: "focus"; before: string | null }
  | { kind: "plan"; day: string }
  | { kind: "add"; text: string; remind: boolean }
  | { kind: "progress" }
  | { kind: "review" }
  | { kind: "unknown" };

function limit(text: string, now: Date, weekStart: WeekStart): string | null {
  const time = /\bbefore\s+(noon|midnight|\d{1,2}(?::\d{2})?(?:\s*[ap]m)?)\b/i.exec(text)?.[1];
  if (!time) return null;
  if (!/^[\d:]+$/.test(time)) return parseWhen(time, now, "task", weekStart)?.startTime ?? null;

  // No am or pm: the next time a 12-hour clock shows it.
  const [hours, minutes = "00"] = time.split(":");
  let hour = Number(hours);
  if (hour >= 1 && hour <= 12) {
    hour %= 12;
    const since = now.getHours() * 60 + now.getMinutes() - (hour * 60 + Number(minutes));
    if (since >= 0 && since < 12 * 60) hour += 12;
  }
  return readTime(`${hour}:${minutes}`);
}

export function readIntent(text: string, now: Date, weekStart: WeekStart): Intent {
  const remind = /\bremind\s+me\b/i.test(text);
  if (/^\s*(?:remind\s+me|add)\b/i.test(text)) return { kind: "add", text, remind };
  if (/\breview\b/i.test(text)) return { kind: "review" };
  if (/\bplan\b/i.test(text)) {
    const day = /\b(today|tomorrow|next week|(?:next )?(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i.exec(text)?.[1];
    const when = day && parseWhen(day, now, "task", weekStart);
    return { kind: "plan", day: when ? when.startDay : dateKey(addDays(now, 1)) };
  }
  if (remind || /\badd\b/i.test(text)) return { kind: "add", text, remind };
  if (/\b(focus|finish)\b/i.test(text)) return { kind: "focus", before: limit(text, now, weekStart) };
  if (/\b(progress|how\s+am\s+i\s+doing)\b/i.test(text)) return { kind: "progress" };
  return { kind: "unknown" };
}
