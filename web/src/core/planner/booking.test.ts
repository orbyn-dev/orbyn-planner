import { expect, it, vi } from "vitest";
import { LocalStore } from "../../data/local/LocalStore";
import { MemoryPersistence } from "../../data/local/persistence";
import { CannotMoveSeries, deleteOccurrence, editOccurrence, undoableEvents } from "./eventScope";
import { expandEvents, sourceEdit } from "./occurrences";
import { repeatEvery } from "./repeat";

async function daily(until?: string) {
  const persistence = new MemoryPersistence();
  const store = new LocalStore({ persistence, broadcast: false });
  await store.ready;
  const repeat = repeatEvery("daily");
  if (until) repeat.end = { type: "until", value: until };
  store.addEvent({ title: "Daily", start: "2026-11-01T09:00", end: "2026-11-01T09:30", repeat });
  await store.flush();
  const on = (day: string) => expandEvents(store.getState().events, day, day);
  const move = (occ = on("2026-11-02")[0]!, hour = 10) => undoableEvents(store, events =>
    editOccurrence(events, occ, "this", { start: occ.date + "T" + hour + ":00", end: occ.date + "T" + hour + ":30" }));
  return { store, persistence, on, move };
}

it("rejects overlapping moves of the same occurrence", async () => {
  const { move, on } = await daily();
  const occ = on("2026-11-02")[0]!;
  const first = move(occ);
  await expect(move(occ, 11)).rejects.toThrow("This event changed");
  await first;
  expect(on(occ.date).map(o => o.start)).toEqual(["2026-11-02T10:00"]);
});

it("checks pending replacement edits before Undo", async () => {
  const { store, move } = await daily();
  const { result, undo } = await move();
  const edit = store.saveEvents(events => events.updateEvent(result!.id, { notes: "Later" }));
  expect(await undo()).toBe(false);
  await edit;
  expect(store.getState().events.find(e => e.id === result!.id)).toMatchObject({ notes: "Later", deletedAt: null });
});

it("keeps the first receipt visible after a queued failure", async () => {
  const { store, persistence, move } = await daily();
  const apply = persistence.apply.bind(persistence);
  vi.spyOn(persistence, "apply").mockImplementationOnce(apply).mockRejectedValueOnce(new Error("Full"));
  const first = move();
  const next = store.saveEvents(events => events.updateEvent(store.getState().events[0]!.id, { notes: "Later" }));
  await first;
  await expect(next).rejects.toThrow("Full");
  const reopened = new LocalStore({ persistence, broadcast: false });
  await reopened.ready;
  expect(store.getState().events).toEqual(reopened.getState().events);
  reopened.close();
});

it.each(["all", "following"] as const)("deletes %s and restores overrides in single transactions", async scope => {
  const { store, move, persistence, on } = await daily();
  await move(on("2026-11-03")[0]!);
  const apply = vi.spyOn(persistence, "apply");
  const undo = await deleteOccurrence(store, on("2026-11-02")[0]!, scope);
  await store.flush();
  expect(apply.mock.calls.map(([batch]) => batch.patches.length)).toEqual([2]);
  apply.mockRejectedValueOnce(new Error("Full"));
  await expect(undo()).rejects.toThrow("Full");
  expect(on("2026-11-03")).toEqual([]);
  await undo();
  expect(on("2026-11-03").map(o => o.start)).toEqual(["2026-11-03T10:00"]);
});

it("keeps the source date and time in a viewer fold", async () => {
  vi.stubEnv("TZ", "America/New_York");
  try {
    const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
    await store.ready;
    store.addEvent({ title: "Daily", zone: "America/Belize", start: "2026-10-31T00:10", end: "2026-10-31T00:40", repeat: repeatEvery("daily") });
    await store.flush();
    const occ = expandEvents(store.getState().events, "2026-11-01", "2026-11-01")[0]!;
    expect(occ.start).toBe("2026-11-01T01:10");
    const { occurrence, start, end } = sourceEdit(occ, occ.start, occ.end);
    const copy = await store.saveEvents(events => editOccurrence(events, occurrence, "this", { title: "Edited", start, end }));
    expect(copy).toMatchObject({ overrideOf: { date: "2026-11-01" }, start: "2026-11-01T00:10", end: "2026-11-01T00:40" });
  } finally { vi.unstubAllEnvs(); }
});

it("undoes one deletion without removing a later skip", async () => {
  const { store, on, move } = await daily();
  const undo = await deleteOccurrence(store, on("2026-11-02")[0]!, "this");
  await move(on("2026-11-03")[0]!);
  await undo();
  expect(on("2026-11-02")).toHaveLength(1);
  expect(on("2026-11-03").map(o => o.start)).toEqual(["2026-11-03T10:00"]);
});

it.each(["all", "following"] as const)("moves the inclusive end for %s", async scope => {
  const { store, on } = await daily("2026-11-02");
  await store.saveEvents(events => editOccurrence(events, on("2026-11-02")[0]!, scope, { start: "2026-11-03T09:00", end: "2026-11-03T09:30" }));
  expect(on("2026-11-03")).toHaveLength(1);
  expect(on("2026-11-04")).toHaveLength(0);
});

it("drains confirmed stages before sync and refuses a queued stage after close", async () => {
  const { store, move, on } = await daily();
  const first = move();
  await Promise.all([store.flush(), store.prepareSync()]);
  expect(on("2026-11-02").map(o => o.start)).toEqual(["2026-11-02T10:00"]);
  await first;
  const stage = vi.fn();
  const queued = store.saveEvents(stage);
  store.close();
  await expect(queued).rejects.toThrow();
  await store.flush();
  expect(stage).not.toHaveBeenCalled();
});

it("refuses deletion Undo when the date is no longer in the rule", async () => {
  const { store, on } = await daily();
  const occ = on("2026-11-02")[0]!;
  const undo = await deleteOccurrence(store, occ, "this");
  store.updateEvent(occ.event.id, { repeat: null });
  expect(await undo()).toBe(false);
  expect(on(occ.date)).toEqual([]);
});

it("stages after adoption and rejects an older version even if the date still exists", async () => {
  const { store, move, on } = await daily();
  const other = await daily();
  const occ = on("2026-11-02")[0]!;
  store.adopt(other.store.getState());
  await store.saveEvents(events => {
    expect(events.getState().events).toHaveLength(2);
    events.updateEvent(occ.event.id, { notes: "Later" });
  });
  await expect(move(occ)).rejects.toThrow("This event changed");
  expect(on(occ.date)).toHaveLength(2);
});

it("keeps detached copies when deleting a former series", async () => {
  const { store, move, on, persistence } = await daily();
  await move();
  await store.saveEvents(events => editOccurrence(events, on("2026-11-01")[0]!, "all", { repeat: null }));
  await deleteOccurrence(store, on("2026-11-01")[0]!, "all");
  const reopened = new LocalStore({ persistence, broadcast: false });
  await reopened.ready;
  expect(expandEvents(reopened.getState().events, "2026-11-02", "2026-11-02").map(o => o.start)).toEqual(["2026-11-02T10:00"]);
  reopened.close();
});

it("undoes a deletion after the series only changed its length", async () => {
  const { store, on } = await daily();
  const undo = await deleteOccurrence(store, on("2026-11-02")[0]!, "this");
  await store.saveEvents(events => editOccurrence(events, on("2026-11-03")[0]!, "all", { start: "2026-11-03T09:00", end: "2026-11-03T10:00" }));
  expect(await undo()).toBe(true);
  expect(on("2026-11-02").map(o => o.end)).toEqual(["2026-11-02T10:00"]);
});

it("refuses to unskip a date after the series shifted", async () => {
  const { store, on } = await daily();
  await deleteOccurrence(store, on("2026-11-01")[0]!, "this");
  const undo = await deleteOccurrence(store, on("2026-11-02")[0]!, "this");
  await store.saveEvents(events => editOccurrence(events, on("2026-11-03")[0]!, "all", {
    start: "2026-11-04T09:00", end: "2026-11-04T09:30",
  }));
  expect(await undo()).toBe(false);
  expect(on("2026-11-02")).toHaveLength(0);
});

it.each([
  ["monthly", "2026-01-30", "2026-04-30", "2026-05-01", "all"],
  ["monthly", "2025-12-30", "2026-01-30", "2026-01-31", "following"],
  ["yearly", "2026-02-28", "2026-02-28", "2026-03-01", "all"],
] as const)("rejects uneven %s moves from %s", async (frequency, start, date, to, scope) => {
  const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  await store.ready;
  const repeat = repeatEvery(frequency);
  if (frequency === "monthly") repeat.end = { type: "until", value: "2026-04-30" };
  const event = store.addEvent({ title: "Series", allDay: true, start, end: start, repeat });
  await store.flush();
  const occ = expandEvents([event], date, date)[0]!;
  await expect(store.saveEvents(events => editOccurrence(events, occ, scope, { start: to, end: to }))).rejects.toThrow(CannotMoveSeries);
  expect(store.getState().events).toEqual([event]);
});

it("allows a move between unrelated queued task writes", async () => {
  const { store, move } = await daily();
  store.addTask({ title: "Before" });
  const moving = move();
  store.addTask({ title: "After" });
  await expect(moving).resolves.toMatchObject({ result: { start: "2026-11-02T10:00" } });
  await store.flush();
  expect(store.getState().tasks).toHaveLength(2);
});

it("refuses to unskip a date under a changed rule", async () => {
  const { store, on } = await daily();
  const occ = on("2026-11-02")[0]!;
  const undo = await deleteOccurrence(store, occ, "this");
  const series = store.getState().events[0]!.repeat!;
  store.updateEvent(occ.event.id, { repeat: { ...series, repeat: { ...series.repeat, end: { type: "count", value: 10 } } } });
  expect(await undo()).toBe(false);
  expect(on(occ.date)).toHaveLength(0);
});

it("moves an evenly spaced monthly series", async () => {
  const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  await store.ready;
  const event = store.addEvent({ title: "Monthly", start: "2026-01-15", end: "2026-01-15", allDay: true, repeat: repeatEvery("monthly") });
  const occ = expandEvents([event], "2026-02-15", "2026-02-15")[0]!;
  await store.saveEvents(events => editOccurrence(events, occ, "all", { start: "2026-02-16", end: "2026-02-16" }));
  expect(expandEvents(store.getState().events, "2026-01-01", "2026-03-31").map(o => o.date))
    .toEqual(["2026-01-16", "2026-02-16", "2026-03-16"]);
});
