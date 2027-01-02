import "fake-indexeddb/auto";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LocalStore } from "../data/local/LocalStore";
import { startOwner, type Owner } from "../state/services/plannerOwner";
import { App } from "./App";
import { openEditor, serveEditor } from "./editorTransport";
import type { Invoke } from "./plannerBridge";

// Stand in only for the native label-routed queue. Both JS endpoints and IDB are real.
async function fixture() {
  const seed = new LocalStore({ broadcast: false });
  await seed.ready;
  await seed.flush();
  seed.close();
  let identity = "device";
  let invalidate = false;
  const host = await startOwner({ profile: "device", identity: async () => identity,
    locks: { request: (name, _, run) => run({ name }) } });
  let id = 0, session = "", closing = false, released = false;
  let binding: Owner["binding"] | undefined;
  let receive: ((value: unknown) => void) | undefined;
  let reply: ((value: unknown) => void) | undefined;
  let queued: unknown;
  let chunks = 0;
  let releases = 0, refuseReleases = 0;
  const invoke: Invoke = async (_, { message }) => {
    const req = JSON.parse(JSON.stringify(message.request));
    switch (req.op) {
      case "ready": binding = req.binding; return;
      case "next":
        if (queued) { const job = queued; queued = undefined; return job; }
        return new Promise(resolve => { receive = resolve; });
      case "open":
        session = crypto.randomUUID();
        released = closing = false;
        return { session, binding };
      case "live": return !released && req.id === id;
      case "closing": return closing;
      case "release":
        releases++;
        if (refuseReleases > 0) { refuseReleases--; throw new Error("lost"); }
        released = true;
        return;
      case "abort_open": released = true; return;
      case "call": {
        if (req.session !== session || released || reply) throw new Error("Invalid call");
        if (invalidate && req.body.method === "more") identity = "changed";
        return new Promise(resolve => {
          const job = { id: ++id, binding, session, body: req.body };
          reply = resolve;
          if (receive) { receive(job); receive = undefined; }
          else queued = job;
        });
      }
      case "finish": {
        if (!reply || req.id !== id) throw new Error("Unexpected response");
        if (req.result.more) chunks++;
        reply(req.result);
        reply = undefined;
        return;
      }
      default: throw new Error("Invalid request");
    }
  };
  const serving = serveEditor(host, invoke);
  const call = (action: string, args: Record<string, unknown>) => host.dispatch({
    action, args, version: 1, grant: "fixture", profile: "device",
  });
  await call("pair", { lists: ["inbox"], calendars: [], write: true, expires: Date.now() + 60_000 });
  const open = async () => (await openEditor(invoke))!;
  return { host, call, open, chunks: () => chunks, releases: () => releases, released: () => released,
    loseRelease: () => { refuseReleases = 1; closing = true; }, invalidateNextChunk: () => { invalidate = true; },
    async close(editor: Awaited<ReturnType<typeof open>>) {
      closing = true;
      await editor.poll();
      expect(released).toBe(true);
    },
    async stop() { await host.stop(); receive?.(null); await serving; },
  };
}

beforeEach(async () => {
  const builtin = "node:crypto";
  vi.stubGlobal("crypto", (await import(/* @vite-ignore */ builtin)).webcrypto);
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
  window.history.replaceState(null, "", "/tasks");
});
afterEach(() => vi.unstubAllGlobals());

it("edits in React, releases the main window, accepts MCP while detached and recreates the same editor", async () => {
  const f = await fixture();
  try {
    const first = await f.open();
    const view = render(<App store={first.store} />);
    const field = await screen.findByRole("textbox", { name: "Add a task" });
    await waitFor(() => expect(field).toBeEnabled());
    await userEvent.type(field, "Editor item{Enter}");
    await act(async () => first.store.flush());
    expect(await f.call("task.search", {})).toMatchObject({ tasks: [{ title: "Editor item" }] });
    await act(async () => f.close(first));
    view.unmount();
    const request = { operation_id: crypto.randomUUID(), list_id: "inbox", title: "While closed" };
    const receipt = await f.call("task.create", request) as { task_id: string };
    expect(await f.call("task.get", { task_id: receipt.task_id })).toMatchObject({ task: { title: "While closed" } });
    expect(await f.call("task.create", request)).toEqual(receipt);
    const second = await f.open();
    const reopened = render(<App store={second.store} />);
    expect(await screen.findAllByText("While closed")).toHaveLength(1);
    expect(screen.getAllByText("Editor item")).toHaveLength(1);
    await act(async () => {
      await f.call("task.create", { ...request, operation_id: crypto.randomUUID(), title: "Remote delta" });
      await second.store.refreshEditor();
    });
    expect(await screen.findAllByText("Remote delta")).toHaveLength(1);
    reopened.unmount();
    await f.close(second);
  } finally { await f.stop(); }
});

it("preserves optimistic IDs for immediate dependent non-MCP edits and chunks rich snapshots", async () => {
  const f = await fixture();
  try {
    const e = await f.open();
    const tag = e.store.addTag("Review", "c1");
    const project = e.store.addProject({ name: "Draft", colour: "c1" });
    const section = e.store.addSection(project.id, "Ideas");
    const notes = "??".repeat(53000);
    const task = e.store.addTask({ title: "Local draft", notes });
    e.store.setTaskTag(task.id, tag.id, true);
    await e.store.flush();
    expect(e.store.getState().persistence).toEqual({ status: "ok" });
    await f.close(e);
    const reopened = await f.open();
    const state = reopened.store.getState();
    expect(state.projects).toMatchObject([{ id: project.id, sections: [{ id: section.id }] }]);
    expect(state.tasks).toMatchObject([{ id: task.id, notes, tags: [tag.id] }]);
    expect(f.chunks()).toBeGreaterThan(0);
    await f.close(reopened);
  } finally { await f.stop(); }
});

it("sends a confirmed booking to the owner as one fenced edit and retries a stale edit", async () => {
  const f = await fixture();
  try {
    const e = await f.open();
    const s = e.store;
    const block = { title: "Slot", start: "2028-03-03T10:00", end: "2028-03-03T11:00" };
    const calendar = s.addCalendar("Schedule", "c3");
    const saving = s.saveEvents(events => [
      events.addEvent({ ...block, calendarId: calendar.id }),
      events.addEvent({ ...block, title: "Other" }),
    ]);
    expect(s.getState().events).toEqual([]);
    const [first, second] = await saving;
    expect(s.getState().events.map(event => event.id).sort()).toEqual([first!.id, second!.id].sort());

    await f.call("task.create", { operation_id: crypto.randomUUID(), list_id: "inbox", title: "Concurrent" });
    const edit = () => s.saveEvents(events => {
      events.updateEvent(first!.id, { profile: "Team", colour: "c2" });
      events.deleteEvent(second!.id);
    });
    await expect(edit()).rejects.toThrow("changed");
    expect(s.getState().events.every(event => !event.profile && !event.deletedAt)).toBe(true);
    await edit();
    await f.close(e);
    const reopened = await f.open();
    expect(reopened.store.getState().events).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: first!.id, calendarId: calendar.id, profile: "Team", colour: "c2" }),
      expect.objectContaining({ id: second!.id, deletedAt: expect.any(String) }),
    ]));
    await f.close(reopened);
  } finally { await f.stop(); }
});

it("reports a failure on the second block without saving either block or its outbox", async () => {
  const f = await fixture();
  try {
    const e = await f.open();
    const put = IDBObjectStore.prototype.put;
    let writes = 0;
    const fault = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value, key) {
      const result = put.call(this, value, key);
      if (this.name === "events" && ++writes === 2) this.transaction.abort();
      return result;
    });
    try {
      await expect(e.store.saveEvents(events => {
        events.addEvent({ title: "First", start: "2028-03-03T10:00", end: "2028-03-03T11:00" });
        events.addEvent({ title: "Second", start: "2028-03-03T12:00", end: "2028-03-03T13:00" });
      })).rejects.toMatchObject({ code: "persistence_failed" });
    } finally { fault.mockRestore(); }
    expect(writes).toBe(2);
    expect(e.store.getState().events).toEqual([]);
    await f.close(e);
    const reopened = await f.open();
    expect(reopened.store.getState().events).toEqual([]);
    expect(reopened.store.getState().outbox.some(entry => entry.type === "event")).toBe(false);
    await f.close(reopened);
  } finally { await f.stop(); }
});

it("routes calendars, local feeds, stable checklist edits and deletion through a single owner", async () => {
  const f = await fixture();
  try {
    const e = await f.open();
    const s = e.store;
    const list = s.addList("Later", "c2");
    const task = s.addTask({ title: "Review", listId: list.id,
      checklist: [{ id: "abc", title: "Verify", done: false, order: "a" }] });
    s.commands.ui.complete(task.id, "abc", true);
    s.commands.ui.setReminder(task.id, 10);
    s.deleteTask(task.id);
    s.restoreTask(task.id);
    const calendar = s.addCalendar("Schedule", "c3");
    const block = { title: "Slot", start: "2028-03-03T10:00", end: "2028-03-03T11:00" };
    const event = s.addEvent({ ...block, calendarId: calendar.id });
    s.updateEvent(event.id, { place: "Library" });
    s.deleteEvent(event.id);
    s.restoreEvent(event.id);
    const subscription = s.addSubscription("Fixtures", "c4", "https://example.invalid/feed.ics");
    s.replaceFeedEvents(subscription.id, [block]);
    await s.flush();
    expect(s.getState().persistence).toEqual({ status: "ok" });
    await f.close(e);
    const reopened = await f.open();
    const state = reopened.store.getState();
    expect(state.tasks).toMatchObject([{ id: task.id, listId: list.id, deletedAt: null,
      reminder: 10, checklist: [{ id: "abc", done: true }] }]);
    expect(state.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: event.id, calendarId: calendar.id, place: "Library", deletedAt: null }),
      expect.objectContaining({ calendarId: subscription.id, readOnly: true }),
    ]));
    expect(state.outbox.some(item => item.id === state.events.find(row => row.readOnly)?.id)).toBe(false);
    await f.close(reopened);
  } finally { await f.stop(); }
});

it("refuses to hand out a buffered snapshot after identity changes between chunks", async () => {
  const f = await fixture();
  try {
    const first = await f.open();
    first.store.addTask({ title: "Draft", notes: "x".repeat(110000) });
    await f.close(first);
    f.invalidateNextChunk();
    await expect(f.open()).rejects.toMatchObject({ code: "unavailable" });
    expect(f.host.signal.aborted).toBe(true);
  } finally { await f.stop(); }
});

it("rejects stale edits, expired sessions and methods outside the editor surface", async () => {
  const f = await fixture();
  try {
    const e = await f.open();
    const expected = { generation: f.host.binding.generation, revision: (await f.host.editor(
      f.host.binding, { method: "snapshot" }, async () => true) as { stamp: { revision: number } }).stamp.revision };
    const edit = { method: "edit", expected, intent: { name: "adopt", args: [], ids: [] } } as never;
    await expect(f.host.editor(f.host.binding, edit, async () => true)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(f.host.editor(f.host.binding, edit, async () => false)).rejects.toMatchObject({ code: "unavailable" });
    const invalid = { method: "edit", expected, intent: { name: "updateCalendar", args: ["personal", { kind: { type: "local" } }], ids: [] } } as const;
    await expect(f.host.editor(f.host.binding, invalid as never, async () => true)).rejects.toMatchObject({ code: "invalid_input" });
    for (const entry of [["updateEvent", "missing", { readOnly: false }], ["addTask", { title: "Outside the batch" }]]) {
      const batch = { method: "edit" as const, expected, intent: { name: "saveEvents" as const, args: [entry], ids: [] } };
      await expect(f.host.editor(f.host.binding, batch, async () => true)).rejects.toMatchObject({ code: "invalid_input" });
    }
    await f.call("task.create", { operation_id: crypto.randomUUID(), list_id: "inbox", title: "Remote" });
    e.store.addTag("Stale", "c1");
    await e.store.flush();
    expect(e.store.getState().persistence.status).toBe("failed");
    expect(e.store.getState().tags).toEqual([]);
    expect(e.store.getState().tasks).toMatchObject([{ title: "Remote" }]);
    await f.close(e);
  } finally { await f.stop(); }
});

it("returns the committed booking even if the next delta read fails", async () => {
  const { IdbPersistence } = await import("../data/local/persistence");
  const f = await fixture();
  const changes = IdbPersistence.prototype.changes;
  try {
    const e = await f.open();
    const spy = vi.spyOn(IdbPersistence.prototype, "changes").mockImplementation(async function (this: InstanceType<typeof IdbPersistence>, stamp) {
      const result = await changes.call(this, stamp);
      if (result.records.some(r => r.type === "event")) throw new Error("Read failed");
      return result;
    });
    try {
      await expect(e.store.saveEvents(events => events.addEvent({ title: "Saved", start: "2026-11-01T09:00", end: "2026-11-01T09:30" }))).resolves.toMatchObject({ title: "Saved" });
    } finally { spy.mockRestore(); }
    expect(e.store.getState().events).toHaveLength(1);
    await f.close(e);
  } finally { await f.stop(); }
});

it("asks to be released again when the first request is lost, without reopening the editor", async () => {
  const f = await fixture();
  try {
    const e = await f.open();
    e.store.addTask({ title: "Saved before closing" });
    f.loseRelease();
    await e.poll();
    expect([f.releases(), f.released()]).toEqual([1, false]);
    await vi.waitFor(() => expect(f.released()).toBe(true), { timeout: 5000 });
    expect(f.releases()).toBe(2);
    expect(await f.call("task.search", {})).toMatchObject({ tasks: [{ title: "Saved before closing" }] });
    await new Promise(resolve => setTimeout(resolve, 700));
    expect(f.releases()).toBe(2);
  } finally { await f.stop(); }
});
