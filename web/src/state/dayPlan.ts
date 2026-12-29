import { useEffect, useMemo, useSyncExternalStore } from "react";
import { dateKey } from "../core/planner/dates";
import { buildLedger, closeDay, recordDay, weekOf, type DayLedger, type WeekDay } from "../core/planner/dayLedger";
import { usePlannerAccountId } from "./account";
import { useMinute } from "./clock";
import { dayPlanKey, load, parse, recent, save, subscribe } from "./dayPlanStorage";
import { decode, engineeringKey, load as loadEngineering } from "./engineeringStorage";
import { usePlannerSelector } from "./store";

export { dayPlanKey, KEEP_DAYS, forgetDayPlan, moveDayPlanToAccount } from "./dayPlanStorage";

/** Only PlannerEffects records the day. Read again in the effect so another tab's additions survive. */
export function useRecordDay(): void {
  const account = usePlannerAccountId();
  const key = dayPlanKey(account);
  const tasks = usePlannerSelector((state) => state.ready ? state.tasks : null);
  const now = useMinute();
  useEffect(() => {
    if (!tasks) return;
    const raw = load(key);
    const records = parse(raw);
    const day = dateKey(now);
    const today = recordDay(records.find((record) => record.day === day) ?? null, tasks, now);
    const kept = recent([today, ...records.filter((record) => record.day !== day)], now);
    const connection = decode(loadEngineering(engineeringKey(account)));
    const merges = new Map<string, string>();
    for (const item of connection?.snapshot.items ?? []) {
      const id = connection?.links.items[item.key];
      if (id && item.state === "merged" && item.mergedAt) merges.set(id, item.mergedAt);
    }
    save(key, kept.map(record => record.day < day ? closeDay(record, tasks, merges) : record), raw);
  }, [account, key, tasks, now]);
}

export function useDayPlan(): { ledger: DayLedger | null; week: WeekDay[] } {
  const key = dayPlanKey(usePlannerAccountId());
  const tasks = usePlannerSelector((state) => state.ready ? state.tasks : null);
  const now = useMinute();
  const raw = useSyncExternalStore(subscribe, () => load(key));
  return useMemo(() => {
    if (!tasks) return { ledger: null, week: [] };
    const records = parse(raw);
    const today = records.find((record) => record.day === dateKey(now));
    const ledger = buildLedger(recordDay(today ?? null, tasks, now), tasks, now);
    return { ledger, week: weekOf(records, ledger, now) };
  }, [raw, tasks, now]);
}
