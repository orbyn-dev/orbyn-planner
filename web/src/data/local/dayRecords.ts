import type { DayRecord } from "../../core/planner/dayLedger";
import { browserStorage } from "../../lib/browserStorage";

/** Day records stay on this device, apart from the planner database. The Progress page and the local connector read the same ones. */
export const dayPlanKey = (accountId: string | null) => `orbyn-planner.day-plan.${accountId ?? "local"}`;

function valid(record: DayRecord): boolean {
  return record && typeof record.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(record.day)
    && Array.isArray(record.items) && record.items.every((item) => item && typeof item.taskId === "string"
      && typeof item.title === "string" && typeof item.addedAt === "string" && (item.projectId === null || typeof item.projectId === "string")
      && (item.listId === undefined || typeof item.listId === "string"))
    && (record.closed === null || (Number.isInteger(record.closed?.planned) && Number.isInteger(record.closed?.done)));
}

export function parse(raw: string | null): DayRecord[] {
  try {
    const value: unknown = JSON.parse(raw ?? "null");
    return Array.isArray(value) ? value.filter(valid) : [];
  } catch {
    return [];
  }
}

/** Records this page could not save. Every reader in the page must see them, or the page and the connector disagree. */
const unsaved = new Map<string, string>();

/** An unreadable store means no history, never a failed read. */
export function load(key: string): string | null {
  try {
    return unsaved.get(key) ?? browserStorage.get(key);
  } catch {
    return null;
  }
}

export function write(key: string, value: string): void {
  try {
    browserStorage.set(key, value);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, value);
  }
}

export function remove(key: string): void {
  unsaved.delete(key);
  try {
    browserStorage.remove(key);
  } catch {
    // Storage is unavailable.
  }
}

export const storedDays = (accountId: string | null): DayRecord[] => parse(load(dayPlanKey(accountId)));
