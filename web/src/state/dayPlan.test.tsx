import { act, cleanup, renderHook } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, dateKey } from "../core/planner/dates";
import { recordDay, type DayRecord } from "../core/planner/dayLedger";
import type { Task } from "../core/planner/types";
import { browserStorage } from "../lib/browserStorage";
import { dayPlanKey, forgetDayPlan, moveDayPlanToAccount, useDayPlan, useRecordDay } from "./dayPlan";

let accountId: string | null;
let ready: boolean;
let tasks: Task[];
vi.mock("./account", () => ({ usePlannerAccountId: () => accountId }));
vi.mock("./store", () => ({
  usePlannerSelector: (select: (state: { ready: boolean; tasks: Task[] }) => unknown) => select({ ready, tasks }),
}));

const now = new Date(2026, 11, 29, 23, 59);
const day = dateKey(now);
const task = (id: string): Task => ({
  id, title: id, notes: "", listId: "l", due: day, priority: "none", done: false, completedAt: null,
  deletedAt: null, checklist: [], tags: [], projectId: null, sectionId: null, repeat: null, reminder: null,
  completions: [], overrideOf: null, createdAt: now.toISOString(), updatedAt: now.toISOString(),
});
const saved = (id: string | null = null): DayRecord[] => JSON.parse(localStorage.getItem(dayPlanKey(id)) ?? "[]");
const usePlan = () => {
  useRecordDay();
  return useDayPlan();
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  accountId = null;
  ready = true;
  tasks = [task("one")];
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const id of [null, "a", "b"]) forgetDayPlan(id);
});

describe("day plan storage", () => {
  it("starts a new day at midnight", () => {
    const { result } = renderHook(usePlan);
    act(() => vi.advanceTimersByTime(60_000));
    expect(saved().find((r) => r.day === day)?.closed).toEqual({ planned: 1, done: 0 });
    expect(saved().find((r) => r.day === "2026-12-30")).toMatchObject({ items: [], closed: null });
    expect(result.current.week[1]).toEqual({ day, planned: 1, done: 0 });
  });

  it("keeps each account's record apart", () => {
    accountId = "a";
    const { rerender, result } = renderHook(usePlan);
    accountId = "b";
    tasks = [task("two")];
    rerender();
    expect(saved("a")[0]?.items).toMatchObject([{ taskId: "one" }]);
    expect(result.current.ledger?.rows).toMatchObject([{ taskId: "two" }]);
    expect(saved()).toEqual([]);
  });

  it("forgets the record with the account", () => {
    accountId = "a";
    renderHook(useRecordDay).unmount();
    expect(saved("a")).toHaveLength(1);
    forgetDayPlan("a");
    expect(localStorage.getItem(dayPlanKey("a"))).toBeNull();
  });

  it("keeps the last 35 days", () => {
    const history = Array.from({ length: 36 }, (_, i) => recordDay(null, [], addDays(now, -i - 1)));
    localStorage.setItem(dayPlanKey(null), JSON.stringify(history));
    renderHook(useRecordDay);
    expect(saved()).toHaveLength(35);
    expect(saved().map((r) => r.day).sort()[0]).toBe(dateKey(addDays(now, -34)));
    expect(saved().filter((r) => r.closed)).toHaveLength(34);
  });

  it("keeps both tabs' tasks", () => {
    const other = recordDay(null, [task("two")], now);
    renderHook(() => {
      useRecordDay();
      useLayoutEffect(() => localStorage.setItem(dayPlanKey(null), JSON.stringify([other])), []);
    });
    expect(saved()[0]?.items.map((item) => item.taskId).sort()).toEqual(["one", "two"]);
  });

  it("ignores a damaged record", () => {
    localStorage.setItem(dayPlanKey(null), "{");
    const { result } = renderHook(usePlan);
    expect(result.current.ledger?.planned).toBe(1);
    expect(saved()[0]?.day).toBe(day);
  });

  it("records nothing until every task is loaded", () => {
    ready = false;
    const { result, rerender } = renderHook(usePlan);
    expect(result.current.ledger).toBeNull();
    expect(localStorage.getItem(dayPlanKey(null))).toBeNull();
    ready = true;
    rerender();
    expect(result.current.ledger?.planned).toBe(1);
    expect(saved()).toHaveLength(1);
  });

  it("reads another tab's changes without writing", () => {
    const write = vi.spyOn(browserStorage, "set");
    const { result } = renderHook(useDayPlan);
    act(() => {
      const key = dayPlanKey(null);
      localStorage.setItem(key, JSON.stringify([recordDay(null, [task("two")], now)]));
      window.dispatchEvent(new StorageEvent("storage", { key }));
    });
    expect(result.current.ledger?.rows.map((row) => row.taskId)).toContain("two");
    expect(write).not.toHaveBeenCalled();
  });

  it("keeps a refused write in memory and skips unchanged writes", () => {
    const write = vi.spyOn(browserStorage, "set").mockImplementation(() => { throw new Error("full"); });
    const { result, rerender } = renderHook(usePlan);
    tasks = [];
    rerender();
    expect(result.current.ledger?.rows[0]?.state).toBe("dropped");
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("takes device history along without replacing an account day", () => {
    const prior = recordDay(null, [], addDays(now, -1));
    localStorage.setItem(dayPlanKey(null), JSON.stringify([prior, recordDay(null, tasks, now)]));
    localStorage.setItem(dayPlanKey("a"), JSON.stringify([recordDay(null, [task("two")], now)]));
    moveDayPlanToAccount("a");
    expect(saved("a").find((r) => r.day === day)?.items).toMatchObject([{ taskId: "two" }]);
    expect(saved("a").find((r) => r.day === prior.day)).toEqual(prior);
    expect(saved()).toEqual([]);
  });
});
