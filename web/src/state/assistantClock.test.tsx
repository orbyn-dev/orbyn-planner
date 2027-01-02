import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { proposeAdd } from "../features/assistant/proposal";
import type { LocalStore } from "../data/local/LocalStore";
import * as app from "../testing/openToday";
import { AssistantClock } from "./assistantClock";
import { deleteAllChats, saveChat, useChats } from "./assistantChats";
import { profileKey } from "./assistantProfileStorage";
import { engineeringKey } from "./engineeringStorage";
import { ClockProvider } from "./clock";
import { PREFS_KEY, PrefsProvider } from "./prefs";
import { StoreProvider } from "./store";

const day = "2026-12-29";
const key = profileKey(null);
const profile = () => JSON.parse(localStorage.getItem(key)!);
const set = (settings: object) => localStorage.setItem(key, JSON.stringify(settings));
const at = (time: string) => new Date(day + "T" + time);
const look = () => fireEvent(document, new Event("visibilitychange"));
const evening = "evening:" + day;

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  set({ schedule: { evening: true }, ran: { old: "2026-12-28" } });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The app does not start the clock yet, so it runs beside the app here. */
function startClock(store: LocalStore, now: Date | (() => Date)) {
  render(<ClockProvider value={typeof now === "function" ? now : () => now}>
    <StoreProvider store={store}><PrefsProvider><AssistantClock /></PrefsProvider></StoreProvider>
  </ClockProvider>);
}

function showToday(store: LocalStore, now: Date | (() => Date)) {
  app.showToday(store, now);
  startClock(store, now);
}

async function openToday(seed: (store: LocalStore) => void, now: Date | (() => Date)) {
  const store = await app.openToday(seed, now);
  startClock(store, now);
  return store;
}

async function history() {
  const view = renderHook(() => useChats(null));
  await waitFor(() => expect(view.result.current.ready).toBe(true));
  return () => view.result.current.chats.flatMap(c => c.messages);
}

it("posts the evening review once", async () => {
  let now = at("18:30");
  const store = await openToday(s => s.addTask({ title: "Write", due: day }), () => now);
  const messages = await history();
  await waitFor(() => expect(messages()).toMatchObject([{ id: evening, ask: "", from: "assistant", answer: { kind: "review", day } }]));
  expect(profile().ran).toEqual({ [evening]: day });
  now = at("18:31");
  look();
  cleanup();
  showToday(store, now);
  expect((await history())()).toHaveLength(1);
});

it("posts while another page is open", async () => {
  let now = at("18:29");
  await openToday(s => s.addTask({ title: "Write", due: day }), () => now);
  const messages = await history();
  const link = screen.getAllByRole("link", { name: "Orb, assistant" })[0]!;
  link.focus();
  now = at("18:30");
  look();
  await waitFor(() => expect(messages()).toHaveLength(1));
  expect(link).toHaveFocus();
  expect(window.location.pathname).toBe("/today");
});

it("deleting history does not post it again", async () => {
  await openToday(s => s.addTask({ title: "Write", due: day }), at("18:30"));
  const messages = await history();
  await waitFor(() => expect(messages()).toHaveLength(1));
  await act(() => deleteAllChats(null));
  look();
  expect((await history())()).toEqual([]);
  expect(profile().ran[evening]).toBe(day);
});

it("records the run before a failed write and never retries", async () => {
  let now = at("18:29");
  await openToday(s => s.addTask({ title: "Write", due: day }), () => now);
  const messages = await history();
  const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
    throw new Error("Full");
  });
  now = at("18:30");
  look();
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  expect(profile().ran[evening]).toBe(day);
  look();
  expect((await history())()).toEqual([]);
  expect(messages()).toEqual([]);
  expect(put).toHaveBeenCalledTimes(1);
});

it("does not catch up after the window or repeat after a clock jump", async () => {
  set({ schedule: { morning: true } });
  let now = at("13:00");
  await openToday(s => {
    s.addTask({ title: "Write", due: day });
    s.addTask({ title: "Read", due: "2026-12-30" });
  }, () => now);
  const messages = await history();
  expect(messages()).toEqual([]);
  now = at("08:30");
  look();
  await waitFor(() => expect(messages()).toMatchObject([{ id: "morning:" + day, answer: { kind: "proposal", state: "open" } }]));
  now = new Date("2026-12-30T08:30");
  look();
  await waitFor(() => expect(messages()).toHaveLength(2));
  now = at("09:00");
  look();
  expect((await history())()).toHaveLength(2);
  expect(profile().ran).toEqual({ "morning:2026-12-30": "2026-12-30" });
});

it("stays quiet for a hidden calendar", async () => {
  set({ speak: "need" });
  const store = await openToday(s => {
    s.addTask({ title: "Contract", due: day + "T18:00" });
    const event = s.addEvent({ title: "Release", start: day + "T17:30", end: day + "T18:00" });
    s.updateCalendar(event.calendarId, { visible: false });
  }, at("16:40"));
  const messages = await history();
  expect(messages()).toEqual([]);
  expect(profile().ran).toBeUndefined();
  act(() => store.updateCalendar(store.getState().events[0]!.calendarId, { visible: true }));
  look();
  await waitFor(() => expect(messages()).toHaveLength(1));
});

it("reads an event in the next day near midnight and only linked work needing review", async () => {
  localStorage.setItem(PREFS_KEY, JSON.stringify({ quiet: { enabled: false } }));
  set({ speak: "need" });
  const now = at("23:40");
  await openToday(s => {
    const task = s.addTask({ title: "Dashboard", due: day });
    s.addTask({ title: "Other", due: day });
    s.addEvent({ title: "Release", start: "2026-12-30T00:30", end: "2026-12-30T01:00" });
    const item = { key: "pull:a/b#1", project_id: "p", kind: "pull", state: "needs_you", number: 1,
      title: "Review", url: null, updated_at: now.toISOString(), merged_at: null };
    localStorage.setItem(engineeringKey(null), JSON.stringify({
      scope: "local", owners: {}, links: { projects: {}, items: { [item.key]: task.id }, applied: [] },
      snapshot: { version: 1, generated_at: now.toISOString(), projects: [{ id: "p", name: "Work" }], items: [item], truncated: false },
    }));
  }, now);
  const messages = await history();
  await waitFor(() => expect(messages()).toMatchObject([{ answer: { kind: "before", rows: [{ title: "Dashboard" }] } }]));
});

it("speaks again after a clock that was far ahead is put right", async () => {
  let now = new Date("2027-03-01T18:30");
  await openToday(s => s.addTask({ title: "Write", due: day }), () => now);
  const messages = await history();
  act(() => set({ schedule: { evening: true }, ran: { "evening:2027-03-01": "2027-03-01" } }));
  now = at("18:30");
  look();
  await waitFor(() => expect(messages().some(m => m.id === evening)).toBe(true));
  expect(profile().ran).toEqual({ "evening:2027-03-01": "2027-03-01", [evening]: day });
});

it("posts the morning plan after a reminder was saved that day", async () => {
  set({ schedule: { morning: true } });
  const saved = proposeAdd("Remind me to call Sam at 3pm", true, at("08:10"), [], "mon");
  const time = at("08:10").toISOString();
  await saveChat(null, { id: "c", name: "Call", createdAt: time, updatedAt: time, messages: [
    { id: "a", at: time, ask: "Remind me to call Sam at 3pm", answer: { kind: "proposal", value: saved, state: "saved" } }] });
  await openToday(s => s.addTask({ title: "Write", due: day }), at("08:30"));
  const messages = await history();
  await waitFor(() => expect(messages().some(m => m.id === "morning:" + day)).toBe(true));
});

it("two tabs write one copy", async () => {
  let now = at("18:29");
  const store = await openToday(s => s.addTask({ title: "Write", due: day }), () => now);
  showToday(store, () => now);
  const view = renderHook(() => useChats(null));
  await waitFor(() => expect(view.result.current.ready).toBe(true));
  // Each tab reads the profile before the other has recorded the run.
  const raw = localStorage.getItem(key);
  const read = Storage.prototype.getItem;
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, name) {
    return name === key ? raw : read.call(this, name);
  });
  now = at("18:30");
  look();
  await waitFor(() => expect(view.result.current.chats.length).toBeGreaterThan(0));
  await new Promise(done => setTimeout(done, 100));
  expect(view.result.current.chats.map(c => c.messages.map(m => m.id))).toEqual([[evening]]);
});

it("checks after a minute without a visibility change", async () => {
  const intervals = vi.spyOn(globalThis, "setInterval");
  let now = at("18:29");
  await openToday(s => s.addTask({ title: "Write", due: day }), () => now);
  const timer = () => intervals.mock.calls.findLast(([, delay]) => delay === 60_000)?.[0];
  await waitFor(() => expect(timer()).toBeTypeOf("function"));
  now = at("18:30");
  act(() => {
    const tick = timer();
    if (typeof tick === "function") tick();
  });
  expect(profile().ran[evening]).toBe(day);
});

it("skips a refused morning plan without suppressing an event", async () => {
  set({ rules: { remind: "say" }, speak: "need", schedule: { morning: true } });
  await openToday(s => {
    s.addTask({ title: "Contract", due: day + "T09:00" });
    s.addEvent({ title: "Release", start: day + "T09:15", end: day + "T10:00" });
  }, at("08:30"));
  const messages = await history();
  await waitFor(() => expect(messages()).toMatchObject([{ answer: { kind: "before" } }]));
  expect(profile().ran["morning:" + day]).toBeUndefined();
});
