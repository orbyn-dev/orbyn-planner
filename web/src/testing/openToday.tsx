import { render } from "@testing-library/react";
import { vi } from "vitest";
import { App } from "../app/App";
import { LocalStore } from "../data/local/LocalStore";
import { MemoryPersistence } from "../data/local/persistence";
import { ClockProvider } from "../state/clock";

/** Saturday 7 November 2026, 10:00. */
export const NOW = new Date(2026, 10, 7, 10, 0);

/** The app on Today over this store. Pass a function to move the clock. */
export function showToday(store: LocalStore, now: Date | (() => Date) = NOW) {
  window.history.replaceState(null, "", "/today");
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
  return render(<ClockProvider value={typeof now === "function" ? now : () => now}><App store={store} /></ClockProvider>);
}

/** Today over a new planner kept in memory, seeded before it is shown. */
export async function openToday(seed?: (store: LocalStore) => void, now: Date | (() => Date) = NOW) {
  const store = new LocalStore({ persistence: new MemoryPersistence(), now: typeof now === "function" ? now : () => now, broadcast: false });
  await store.ready;
  seed?.(store);
  showToday(store, now);
  return store;
}
