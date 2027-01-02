import type { DayRecord } from "../core/planner/dayLedger";
import { addDays, dateKey } from "../core/planner/dates";
import { dayPlanKey, parse } from "../data/local/dayRecords";
import { browserStorage } from "../lib/browserStorage";

export { dayPlanKey, parse };
export const KEEP_DAYS = 35;

const unsaved = new Map<string, string>();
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

export function load(key: string): string | null {
  try {
    return unsaved.get(key) ?? browserStorage.get(key);
  } catch {
    return null;
  }
}

export function recent(records: DayRecord[], now: Date): DayRecord[] {
  const oldest = dateKey(addDays(now, 1 - KEEP_DAYS));
  return records.filter((record) => record.day >= oldest).sort((a, b) => b.day.localeCompare(a.day)).slice(0, KEEP_DAYS);
}

export function save(key: string, records: DayRecord[], previous: string | null): void {
  const value = JSON.stringify(records);
  if (value === previous) return;
  try {
    browserStorage.set(key, value);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, value);
  }
  listeners.forEach((listener) => listener());
}

export function forgetDayPlan(accountId: string | null): void {
  const key = dayPlanKey(accountId);
  unsaved.delete(key);
  try {
    browserStorage.remove(key);
  } catch {
    // Storage is unavailable.
  }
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
