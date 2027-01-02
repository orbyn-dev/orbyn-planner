import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { LocalStore } from "../data/local/LocalStore";
import { MemoryPersistence } from "../data/local/persistence";
import { usePlannerAccountId } from "./account";
import { dayPlanKey, forgetDayPlan, useRecordDay } from "./dayPlan";
import { StoreProvider } from "./store";

const A = "0b0f0b53-6a0f-4b57-9a93-0c1f6f6c0a01";
const device = JSON.stringify([{ day: "2026-12-28", items: [], closed: { planned: 0, done: 0 } }]);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 29, 16, 40) });
  localStorage.setItem(dayPlanKey(null), device);
});
afterEach(() => {
  cleanup();
  for (const id of [null, A]) forgetDayPlan(id);
  vi.useRealTimers();
});

async function editor(profileId: string, title: string) {
  const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  await store.ready;
  store.addTask({ title, due: "2026-12-29" });
  Object.defineProperty(store, "ownerClient", { value: true });
  Object.defineProperty(store.commands, "profileId", { value: profileId });
  return store;
}

it("records an account's day under that account in an editor window, never under the device", async () => {
  const store = await editor(A, "Account task");
  const wrapper = ({ children }: { children: ReactNode }) => <StoreProvider store={store}>{children}</StoreProvider>;
  const { result } = renderHook(() => { useRecordDay(); return usePlannerAccountId(); }, { wrapper });
  expect(result.current).toBe(A);
  expect(localStorage.getItem(dayPlanKey(A))).toContain("Account task");
  expect(localStorage.getItem(dayPlanKey(null))).toBe(device);
});

it("keeps the device planner's editor window on the device", async () => {
  const store = await editor("device", "Device task");
  const wrapper = ({ children }: { children: ReactNode }) => <StoreProvider store={store}>{children}</StoreProvider>;
  expect(renderHook(usePlannerAccountId, { wrapper }).result.current).toBeNull();
});
