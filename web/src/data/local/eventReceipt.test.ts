import "fake-indexeddb/auto";
import { expect, it, vi } from "vitest";
import { editOccurrence } from "../../core/planner/eventScope";
import { expandEvents } from "../../core/planner/occurrences";
import { repeatEvery } from "../../core/planner/repeat";
import { LocalStore } from "./LocalStore";
import { IdbPersistence } from "./persistence";

it.each([true, false])("settles a move hidden by optimistic notes (failure %s)", async fail => {
  const dbName = crypto.randomUUID();
  const persistence = new IdbPersistence(dbName);
  const store = new LocalStore({ persistence, broadcast: false });
  await store.ready;
  const event = store.addEvent({ title: "Daily", start: "2026-11-01T09:00", end: "2026-11-01T09:30", repeat: repeatEvery("daily") });
  await store.flush();
  const occ = expandEvents([event], "2026-11-02", "2026-11-02")[0]!;
  const apply = persistence.apply.bind(persistence);
  const spy = vi.spyOn(persistence, "apply").mockImplementationOnce((...args) => {
    store.updateEvent(event.id, { notes: "Later" });
    return apply(...args);
  });
  if (fail) spy.mockRejectedValueOnce(new Error("Full"));
  await store.saveEvents(events => editOccurrence(events, occ, "this", { start: "2026-11-02T10:00", end: "2026-11-02T10:30" }));
  await store.flush();
  const reopened = new LocalStore({ dbName, broadcast: false });
  await reopened.ready;
  const master = (s: LocalStore) => s.getState().events.find(e => e.id === event.id);
  expect(master(reopened)?.notes).toBe(fail ? "" : "Later");
  expect(master(store)).toEqual(master(reopened));
  expect(store.getState().outbox.find(o => o.id === event.id)).toEqual(reopened.getState().outbox.find(o => o.id === event.id));
  store.close();
  reopened.close();
});
