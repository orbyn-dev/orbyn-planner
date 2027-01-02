import type { DayRecord } from "../core/planner/dayLedger";
import { addDays, dateKey } from "../core/planner/dates";
import { dayPlanKey, load, parse, remove, write } from "../data/local/dayRecords";

export { dayPlanKey, load, parse };
export const KEEP_DAYS = 35;

const listeners = new Set<() => void>();

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith("orbyn-planner.day-plan.")) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function recent(records: DayRecord[], now: Date): DayRecord[] {
  const oldest = dateKey(addDays(now, 1 - KEEP_DAYS));
  return records.filter((record) => record.day >= oldest).sort((a, b) => b.day.localeCompare(a.day)).slice(0, KEEP_DAYS);
}

export function save(key: string, records: DayRecord[], previous: string | null): void {
  const value = JSON.stringify(records);
  if (value === previous) return;
  write(key, value);
  listeners.forEach((listener) => listener());
}

export function forgetDayPlan(accountId: string | null): void {
  remove(dayPlanKey(accountId));
  listeners.forEach((listener) => listener());
}

export function moveDayPlanToAccount(accountId: string): void {
  const device = parse(load(dayPlanKey(null)));
  if (device.length) {
    const key = dayPlanKey(accountId);
    const raw = load(key);
    const days = new Map([...device, ...parse(raw)].map((record) => [record.day, record]));
    save(key, recent([...days.values()], new Date()), raw);
  }
  forgetDayPlan(null);
}
