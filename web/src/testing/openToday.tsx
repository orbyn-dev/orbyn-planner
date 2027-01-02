import { act, render } from "@testing-library/react";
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

/** A window that can be made phone-sized and wide again. */
export function resizable() {
  let phone = false;
  const listeners = new Set<(e: { matches: boolean }) => void>();
  vi.stubGlobal("matchMedia", (media: string) => ({
    get matches() { return phone; },
    media,
    addEventListener: (_: string, f: () => void) => listeners.add(f),
    removeEventListener: (_: string, f: () => void) => listeners.delete(f),
  }));
  return (to: "phone" | "wide") => act(() => {
    phone = to === "phone";
    listeners.forEach((f) => f({ matches: phone }));
  });
}

/** Today over a planner that is still loading: `load` moves it on. */
export async function openLoading(seed: (s: LocalStore) => void) {
  const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => NOW, broadcast: false });
  await store.ready;
  seed(store);
  const full = store.getState();
  const steps = {
    nothing: { ...full, ready: false, projects: [], tasks: [], coverage: { ...full.coverage!, phase: "loading" as const, metadata: false, openTasks: false } },
    day: { ...full, ready: false, coverage: { ...full.coverage!, phase: "partial" as const, metadata: true, today: { start: "2026-11-07", end: "2026-11-13" } } },
    all: full,
  };
  let state: typeof full = steps.nothing;
  const listeners = new Set<() => void>();
  showToday(Object.assign(Object.create(store) as LocalStore, {
    getState: () => state,
    subscribe: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); },
  }));
  return (step: keyof typeof steps) => act(() => {
    state = steps[step];
    listeners.forEach((f) => f());
  });
}
