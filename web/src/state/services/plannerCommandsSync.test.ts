// @vitest-environment node
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { expect, it } from "vitest";
import { createEngineHost } from "../../data/account/engineHost";
import { accountDb } from "../../data/local/planners";
import { LocalStore } from "../../data/local/LocalStore";
import { createSyncRig } from "../../testing/syncRig";
import { loginProof } from "./bridgeSession";
import { runCycle } from "./syncCycle";

it("replays offline command receipts across reopen and acknowledges encrypted uploads exactly once", async () => {
  globalThis.indexedDB = new IDBFactory();
  const r = await createSyncRig();
  const profile = r.a.session.accountId;
  const binding = await loginProof(r.a.session);
  const open = async () => {
    const store = new LocalStore({ dbName: accountDb(profile), broadcast: false, now: () => new Date(r.clock.now) });
    await store.ready;
    await store.flush();
    return store;
  };
  let a = await open();
  const sync = () => runCycle(r.a.services, r.a.session, a);
  const call = (action: string, args: Record<string, unknown> = {}) =>
    a.commands.dispatch({ version: 1, grant: "fixture", profile, action, args }, new AbortController().signal, binding) as
      Promise<{ revision: string; task_id: string; event_id: string }>;
  try {
    r.network.down = true;
    const pending = a.addTask({ title: "Unsent UI record" });
    const project = a.addProject({ name: "Synthetic", colour: "c1" });
    const section = a.addSection(project.id, "Next");
    const calendar = a.addCalendar("Destination", "c1");
    const tag = a.addTag("Review", "c2");
    await a.flush();
    await call("pair", { lists: ["inbox"], calendars: ["personal", calendar.id], calendar_access: true, projects: [project.id],
      tags: [tag.id], write: true, expires: Date.now() + 60_000 });
    const create = { operation_id: crypto.randomUUID(), title: "Private fixture", list_id: "inbox",
      due: "2028-02-29", reminder: 15, checklist: [{ title: "Check" }, { title: "Ship" }] };
    const receipt = await call("task.create", create);
    expect(receipt).toMatchObject({ sync: "queued" });
    const { task_id } = receipt;
    const entry_id = a.getState().tasks.find(t => t.id === task_id)!.checklist[1]!.id;
    const edit = { operation_id: crypto.randomUUID(), task_id, revision: receipt.revision,
      changes: { notes: "Field merge", priority: "high", tags: [tag.id], placement: { project_id: project.id, section_id: section.id } } };
    const edited = await call("task.edit", edit);
    const done = await call("checklist.complete", { operation_id: crypto.randomUUID(), task_id, entry_id, done: true });
    const event = { calendar_id: "personal", title: "Across DST", zone: "America/New_York",
      start: "2028-03-11T09:00", end: "2028-03-11T10:00", exclusions: ["2028-03-13"],
      rule: { frequency: "daily", interval: 1, weekdays: [], end: { type: "count", value: 6 } } };
    const { event_id } = await call("event.create", { operation_id: crypto.randomUUID(), revision: done.revision, event });
    await expect(sync()).rejects.toThrow();
    const keys = () => a.getState().outbox.map(e => e.idempotencyKey).sort();
    const queued = keys();
    expect(a.getState().outbox.map(e => e.id)).toEqual(expect.arrayContaining([pending.id, task_id, project.id, tag.id, event_id]));
    a.close();
    const { keys: keyStore, crypto: engineCrypto, wrapSecret, now } = r.a.services;
    r.a.services.engine = createEngineHost({ keys: keyStore, crypto: engineCrypto, wrapSecret, now, wrapKeyPresent: async () => true });
    a = await open();
    expect(await call("task.create", create)).toEqual(receipt);
    expect(await call("task.edit", edit)).toEqual(edited);
    expect(keys()).toEqual(queued);
    r.network.down = false;
    r.network.loseAnswer = true;
    await expect(sync()).rejects.toThrow();
    expect(keys().length).toBeGreaterThan(0);
    await sync();
    expect(keys()).toEqual([]);
    expect(await call("task.create", create)).toEqual(receipt);
    expect(keys()).toEqual([]);
    await sync();
    await runCycle(r.b.services, r.b.session, r.b.store);
    const b = r.b.store.getState();
    expect(b.tasks.map(t => t.id).sort()).toEqual([pending.id, task_id].sort());
    expect(b.tasks.find(t => t.id === task_id)).toMatchObject({
      notes: "Field merge", due: create.due, reminder: 15, priority: "high", tags: [tag.id], projectId: project.id,
      sectionId: section.id, checklist: [{ title: "Check" }, { id: entry_id, title: "Ship", done: true }],
    });
    expect(b.projects).toMatchObject([{ id: project.id, sections: [section] }]);
    expect(b.events).toMatchObject([{ id: event_id, zone: event.zone, start: event.start, repeat: { skipped: event.exclusions } }]);
    const zones = [...r.engine.accounts.values()][0]!.records!.zones;
    const tasks = [...zones.get("list:inbox")!.records.values()].filter(x => x.record_type === "task");
    expect(tasks.map(t => t.version)).toEqual([1, 1]);
    expect(JSON.stringify(tasks)).not.toContain(create.title);

    // A move stages the full record in the destination zone. Simulate an extension
    // received from a newer client before moving the series with the command API.
    r.clock.now += 1000;
    await a.applyRemote([{ type: "event", id: event_id, fields: {
      repeat: { start: "2028-03-11", repeat: event.rule, extension: { value: 7 } },
      future: ["opaque"],
    } }]);
    const read = await call("event.get", { event_id });
    expect(JSON.stringify(read)).not.toContain("extension");
    await call("event.reschedule", { operation_id: crypto.randomUUID(), revision: read.revision,
      event_id, scope: "series", occurrence: "2028-03-11", calendar_id: calendar.id, start: event.start, end: event.end });
    await sync();
    await runCycle(r.b.services, r.b.session, r.b.store);
    expect(r.b.store.getState().events).toMatchObject([{ id: event_id, calendarId: calendar.id, future: ["opaque"],
      repeat: { extension: { value: 7 }, skipped: event.exclusions } }]);
  } finally {
    a.close();
    r.a.store.close();
    r.b.store.close();
  }
});
