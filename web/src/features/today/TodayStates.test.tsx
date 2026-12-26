import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../app/App";
import { ClockProvider } from "../../state/clock";
import { LocalStore } from "../../data/local/LocalStore";
import { MemoryPersistence } from "../../data/local/persistence";

// The remaining Today states (Planner Designs Pass 619: nf-today-all-day, nf-today-overnight, nf-today-long, nf-today-error).
const NOW = new Date(2026, 10, 7, 10, 0);

async function openToday(seed?: (s: LocalStore) => void) {
  window.history.replaceState(null, "", "/today");
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
  const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => NOW, broadcast: false });
  await store.ready;
  seed?.(store);
  render(<ClockProvider value={() => NOW}><App store={store} /></ClockProvider>);
  await screen.findByRole("heading", { name: "Good morning" });
  return store;
}

afterEach(() => vi.unstubAllGlobals());

describe("Today’s All day and overnight groups", () => {
  it("an All day group or an event that started yesterday widens the time column to 76 px", async () => {
    await openToday((s) => {
      const home = s.addCalendar("Home", "c3");
      s.addEvent({ title: "Tiling", calendarId: home.id, allDay: true, start: "2026-11-07", end: "2026-11-07" });
    });
    expect(document.querySelector(".today-cols")).toHaveClass("wide-time");
    expect(document.querySelector(".today-cols")).not.toHaveClass("scrolly");
    expect(screen.getByText("All day", { selector: ".time" })).toBeInTheDocument();
    expect(screen.getByText("All day", { selector: "b" })).toBeInTheDocument();
  });

  it("an overnight event says Until 06:00 and Started yesterday 22:00", async () => {
    await openToday((s) => {
      const night = s.addCalendar("Home", "c4");
      s.addEvent({ title: "Night shift: ward 4", calendarId: night.id, start: "2026-11-06T22:00", end: "2026-11-07T06:00" });
    });
    expect(document.querySelector(".today-cols")).toHaveClass("wide-time");
    const row = screen.getByRole("button", { name: "Night shift: ward 4" }).closest("li")!;
    expect(row.querySelector(".time")).toHaveTextContent("Until 06:00");
    expect(row.querySelector(".meta")).toHaveTextContent("Started yesterday 22:00");
  });
});

describe("A long Today", () => {
  it("keeps the plan, current task and week on the same scroller for long days", async () => {
    await openToday((s) => {
      for (let i = 0; i < 9; i++) s.addTask({ title: `Task ${i + 1}`, due: "2026-11-07" });
    });
    expect(document.querySelector(".today-cols")).not.toHaveClass("scrolly");
    expect(document.querySelector(".today-cols > .today-card")).not.toBeNull();
    expect(document.querySelector(".today-cols > .aside")).not.toBeNull();
    expect(document.querySelector(".today-cols > .blk:first-child")).not.toBeNull();
  });

  it("does not scroll a short day", async () => {
    await openToday((s) => {
      s.addTask({ title: "One task", due: "2026-11-07" });
    });
    expect(document.querySelector(".today-cols")).not.toHaveClass("scrolly");
  });
});

describe("Today when storage cannot be opened", () => {
  it("shows the notice alone, the red save pill and a disabled New task", async () => {
    window.history.replaceState(null, "", "/today");
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
    const memory = new MemoryPersistence();
    const store = new LocalStore({
      persistence: { durable: true, setHandlers: () => undefined, load: () => Promise.reject(new Error("disk")), read: (r) => memory.read(r), acknowledge: (s) => memory.acknowledge(s), apply: (b) => memory.apply(b) },
      now: () => NOW,
      broadcast: false,
    });
    await store.ready;
    render(<ClockProvider value={() => NOW}><App store={store} /></ClockProvider>);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveClass("error-card", "today-error");
    expect(alert.querySelector(".error-icon")).not.toBeNull();
    expect(screen.getByText("Couldn’t open your planner on this device.")).toBeInTheDocument();
    const pill = screen.getByText("Couldn’t save on this device");
    expect(pill.closest("p")).toHaveClass("pillx", "red");
    expect(pill.closest("p")!.querySelector(".ic")).not.toBeNull();
    expect(screen.getByRole("button", { name: "New task" })).toBeDisabled();
    expect(screen.queryByRole("heading", { name: "Good morning" })).toBeNull();
  });
});

describe("Today’s loading skeleton", () => {
  it("draws six sk-row skeleton rows and compact stat skeletons", async () => {
    await act(async () => undefined);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      window.history.replaceState(null, "", "/today");
      vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
      const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => NOW });
      await store.ready;
      const notReady = { ...store.getState(), ready: false };
      const loading = Object.assign(Object.create(store) as LocalStore, { getState: () => notReady });
      render(<ClockProvider value={() => NOW}><App store={loading} /></ClockProvider>);
      await act(async () => void (await vi.advanceTimersByTimeAsync(450)));
      expect(document.querySelectorAll(".sk-row")).toHaveLength(6);
      expect(document.querySelectorAll(".sk-row .skel.dot")).toHaveLength(6);
      expect(document.querySelector(".today-stats .skel")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

it("turns to the new day by itself when left open past midnight", async () => {
  vi.useFakeTimers({ now: new Date(2026, 10, 7, 23, 59, 30), shouldAdvanceTime: true });
  try {
    window.history.replaceState(null, "", "/today");
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
    const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => new Date(), broadcast: false });
    await store.ready;
    render(<ClockProvider value={() => new Date()}><App store={store} /></ClockProvider>);
    expect(await screen.findByText(/^Saturday 7 November/)).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.getByText(/^Sunday 8 November/)).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});
