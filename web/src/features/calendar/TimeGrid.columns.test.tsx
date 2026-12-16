import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LocalStore } from "../../data/local/LocalStore";
import { MemoryPersistence } from "../../data/local/persistence";
import { expandEvents } from "../../core/planner/occurrences";
import { StoreProvider } from "../../state/store";
import { UiProvider } from "../../ui/product/UiProvider";
import { TimeGrid } from "./TimeGrid";

const NOW = new Date(2026, 10, 6, 10);
let store: LocalStore | null = null;

afterEach(() => { cleanup(); store?.close(); store = null; });

/** The week header, the all-day row and the grid body must all use the same day columns for 5-day and 3-day weeks. */
async function columnsFor(days: string[]) {
  store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false, now: () => NOW });
  await store.ready;
  for (const day of days) {
    store.addEvent({ title: `${day} Morning`, start: `${day}T09:00`, end: `${day}T10:00` });
    store.addEvent({ title: `All day ${day}`, allDay: true, start: day, end: day });
  }
  // A bar across the first three days, so the all-day row has a spanning bar and single-day chips.
  store.addEvent({ title: "Conference", allDay: true, start: days[0]!, end: days[Math.min(2, days.length - 1)]! });
  const occurrences = expandEvents(store.getState().events, days[0]!, days.at(-1)!);
  render(<StoreProvider store={store}><UiProvider><TimeGrid days={days} occurrences={occurrences} today="2026-11-06" now={NOW} mode="week" side={false} /></UiProvider></StoreProvider>);
  const head = document.querySelector<HTMLElement>(".cv-ghead")!;
  const allday = document.querySelector<HTMLElement>(".cv-allday")!;
  const body = document.querySelector<HTMLElement>(".cv-cols")!;
  return { head, allday, body };
}

describe("calendar week column template", () => {
  it.each([
    ["5-day", ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"]],
    ["3-day", ["2026-11-06", "2026-11-07", "2026-11-08"]],
  ])("gives the %s header, all-day row and body the same column template", async (_name, days) => {
    const { head, allday, body } = await columnsFor(days);
    const template = `var(--sp-38) repeat(${days.length}, minmax(0, 1fr))`;
    expect(head.style.gridTemplateColumns).toBe(template);
    expect(allday.style.gridTemplateColumns).toBe(template);
    expect(body.style.gridTemplateColumns).toBe(template);
    expect(document.querySelectorAll(".cv-dh")).toHaveLength(days.length);
    expect(document.querySelectorAll(".cv-adc")).toHaveLength(days.length);
    expect(document.querySelectorAll(".cv-dcol")).toHaveLength(days.length);
  });
});
