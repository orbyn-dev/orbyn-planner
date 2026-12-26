// @vitest-environment node
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, it, vi } from "vitest";
import { LocalStore } from "../../data/local/LocalStore";
import { startOwner, type Owner } from "./plannerOwner";
import { reminderWorker, type Delivery } from "./reminderWorker";

beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });
const start = () => startOwner({ profile: "device", identity: async () => "device",
  locks: { request: (name, _, run) => run({ name }) } });
const call = (owner: Owner, action: string, args: Record<string, unknown> = {}) =>
  owner.dispatch({ version: 1, profile: "device", grant: "fixture", action, args }) as Promise<Record<string, unknown>>;

async function fixture() {
  const seed = new LocalStore({ broadcast: false });
  await seed.ready;
  const task = seed.addTask({ title: "Private reminder", due: "2028-03-12", reminder: 1440 });
  await seed.flush();
  seed.close();
  const clock = { now: new Date(2028, 2, 11, 8, 55).getTime() };
  const prefs = { reminders: true, quiet: { enabled: false, from: "22:00", to: "07:00" } };
  const show = vi.fn<(ticket: string) => Promise<Delivery>>().mockResolvedValue("accepted");
  const cancel = vi.fn<(ticket: string) => Promise<void>>().mockResolvedValue(undefined);
  const worker = (owner: Owner) => reminderWorker(owner, { now: () => clock.now, prefs: () => prefs, show, cancel });
  const owner = await start();
  await call(owner, "pair", { lists: ["inbox"], calendars: [], write: true, expires: Date.now() + 60000 });
  return { owner, task, worker, clock, prefs, show, cancel };
}

it("retries failed withdrawal without losing or repeating a different due reminder", async () => {
  const f = await fixture();
  try {
    const worker = f.worker(f.owner);
    f.clock.now += 5 * 60000;
    await worker.tick();
    const [old] = f.show.mock.calls[0]!;
    await f.owner.sync(async store => {
      store.setDone(f.task.id, true);
      store.addTask({ title: "Another", due: "2028-03-11T09:00", reminder: 0 });
    });
    f.cancel.mockRejectedValueOnce(new Error("withdrawal unavailable"));
    await worker.tick();
    expect(f.show).toHaveBeenCalledTimes(2);
    expect(f.show.mock.calls[1]![0]).not.toBe(old);
    await worker.tick();
    expect(f.cancel.mock.calls).toEqual([[old], [old]]);
    expect(f.show).toHaveBeenCalledTimes(2);
  } finally { await f.owner.stop(); }
});

it("runs without a window or MCP connection, catches wake once, snoozes, dismisses and fences old actions", async () => {
  const f = await fixture();
  let host = f.owner;
  try {
    const worker = f.worker(host);
    await worker.tick();
    expect(f.show).not.toHaveBeenCalled();
    f.clock.now += 6 * 60000;
    await Promise.all([worker.tick(), worker.tick()]);
    expect(f.show).toHaveBeenCalledTimes(1);
    const [ticket] = f.show.mock.calls[0]!;
    expect(ticket).not.toContain(f.task.id);
    await worker.tick({ ticket, action: "snooze" });
    await worker.tick({ ticket, action: "dismiss" });
    await host.stop();
    host = await start();
    const resumed = f.worker(host);
    f.clock.now += 10 * 60000;
    await resumed.tick();
    expect(f.show).toHaveBeenCalledTimes(2);
    await resumed.tick({ ticket, action: "dismiss" });
    const second = f.show.mock.calls[1]![0];
    await resumed.tick({ ticket: second, action: "dismiss" });
    f.clock.now -= 10 * 60000;
    await resumed.tick();
    expect(f.show).toHaveBeenCalledTimes(2);
    expect(await call(host, "reminder.status", { task_id: f.task.id })).toMatchObject({ delivery: "dismissed" });
  } finally { await host.stop(); }
});

it("reconciles changed times, completion, deletion and the next repeating due date", async () => {
  const { owner, task, clock, show, cancel, worker } = await fixture();
  try {
    const w = worker(owner);
    await w.tick();
    await owner.sync(async s => { s.updateTask(task.id, { due: "2028-03-11T09:30", reminder: 0 }); });
    clock.now += 5 * 60000;
    await w.tick();
    expect(show).not.toHaveBeenCalled();
    clock.now += 30 * 60000;
    await w.tick();
    expect(show).toHaveBeenCalledTimes(1);
    await owner.sync(async s => {
      s.setDone(task.id, true);
      const deleted = s.addTask({ title: "Delete", due: "2028-03-11T09:31", reminder: 0 });
      s.deleteTask(deleted.id);
      const series = s.addTask({ title: "Repeat", due: "2028-03-11", reminder: 0,
        repeat: { frequency: "daily", weekdays: [], interval: 1, end: { type: "never" } } });
      s.setDone(series.id, true);
    });
    clock.now += 60000;
    await w.tick();
    expect(cancel).toHaveBeenCalledWith(show.mock.calls[0]![0]);
    expect(show).toHaveBeenCalledTimes(1);
    clock.now = new Date(2028, 2, 12, 9).getTime();
    await w.tick();
    expect(show).toHaveBeenCalledTimes(2);
  } finally { await owner.stop(); }
});

it("scopes status and replay, rejects stale occurrence IDs and commits actions locally", async () => {
  const f = await fixture();
  const { owner, task } = f;
  try {
    await f.worker(owner).tick();
    const status = await call(owner, "reminder.status", { task_id: task.id });
    const args = { task_id: task.id, occurrence_id: status.occurrence_id, operation_id: crypto.randomUUID(), minutes: 20 };
    await expect(call(owner, "reminder.snooze", { ...args, minutes: 0 })).rejects.toMatchObject({ code: "invalid_input" });
    const first = await call(owner, "reminder.snooze", args);
    expect(first).toMatchObject({ delivery: "snoozed", local: "saved", sync: "not_applicable" });
    expect(await call(owner, "reminder.snooze", args)).toEqual(first);
    await expect(call(owner, "reminder.snooze", { ...args, minutes: 1 })).rejects.toMatchObject({ code: "operation_conflict" });
    await expect(call(owner, "reminder.snooze", { ...args, operation_id: crypto.randomUUID() })).rejects.toMatchObject({ code: "stale_revision" });
    await owner.sync(async s => { s.updateTask(task.id, { due: "2028-03-17" }); });
    await expect(call(owner, "reminder.dismiss", { task_id: task.id, occurrence_id: first.occurrence_id,
      operation_id: crypto.randomUUID() })).rejects.toMatchObject({ code: "stale_revision" });
    await call(owner, "pair", { lists: ["inbox"], calendars: [], write: false, expires: Date.now() + 60000 });
    await expect(call(owner, "reminder.snooze", args)).rejects.toMatchObject({ code: "scope_denied" });
    await call(owner, "revoke");
    await expect(call(owner, "reminder.status", { task_id: task.id })).rejects.toMatchObject({ code: "grant_revoked" });
  } finally { await owner.stop(); }
});

it("disables pending delivery, retracts an accepted ticket and ignores late clicks", async () => {
  const f = await fixture();
  try {
    const worker = f.worker(f.owner);
    f.clock.now += 5 * 60000;
    f.prefs.reminders = false;
    await worker.tick();
    expect(f.show).not.toHaveBeenCalled();
    f.prefs.reminders = true;
    await worker.tick();
    const ticket = f.show.mock.calls[0]![0];
    f.prefs.reminders = false;
    await worker.tick();
    expect(f.cancel).toHaveBeenCalledWith(ticket);
    f.prefs.reminders = true;
    await worker.tick({ ticket, action: "snooze" });
    expect(await call(f.owner, "reminder.status", { task_id: f.task.id })).toMatchObject({ delivery: "dismissed" });
  } finally { await f.owner.stop(); }
});

it("recovers an interrupted claim without replaying or accepting an old ticket", async () => {
  const f = await fixture();
  let owner = f.owner;
  try {
    await f.worker(owner).tick();
    const ticket = crypto.randomUUID();
    await owner.workReminders(db => db.reminderJobs(jobs => {
      Object.assign(jobs.get(f.task.id)!, { state: "claimed", epoch: owner.binding.epoch, ticket });
    }));
    await owner.stop();
    owner = await start();
    f.clock.now += 5 * 60000;
    await f.worker(owner).tick({ ticket, action: "snooze" });
    expect(f.show).not.toHaveBeenCalled();
    expect(await call(owner, "reminder.status", { task_id: f.task.id })).toMatchObject({ delivery: "uncertain" });
  } finally { await owner.stop(); }
});

it.each(["blocked", "quiet", "missed", "uncertain"] as const)("reports %s independently of durable saves", async state => {
  const { owner, task, clock, prefs, show, worker } = await fixture();
  try {
    const w = worker(owner);
    if (state === "blocked") show.mockResolvedValue("blocked");
    if (state === "uncertain") show.mockRejectedValue(new Error("lost acknowledgement"));
    if (state === "quiet") prefs.quiet = { enabled: true, from: "21:00", to: "09:30" };
    clock.now += (state === "missed" ? 21 : 5) * 60000;
    await w.tick();
    await w.tick();
    expect(show).toHaveBeenCalledTimes(state === "quiet" || state === "missed" ? 0 : 1);
    expect(await call(owner, "reminder.status", { task_id: task.id })).toMatchObject({ delivery: state });
    expect(await call(owner, "task.get", { task_id: task.id })).toMatchObject({ task: { reminder: 1440 } });
  } finally { await owner.stop(); }
});

it.each(["accepted", "claimed"] as const)("recovers a queued click across restart with a %s delivery", async state => {
  const f = await fixture();
  let owner = f.owner;
  try {
    f.clock.now += 5 * 60000;
    await f.worker(owner).tick();
    const [ticket] = f.show.mock.calls[0]!;
    const epoch = owner.binding.epoch;
    if (state === "claimed") {
      // The OS callback reached the native queue before the delivery write completed.
      await owner.workReminders(db => db.reminderJobs(rows => { rows.get(f.task.id)!.state = "claimed"; }));
    }
    await owner.stop();
    owner = await start();
    const worker = f.worker(owner);
    const status = () => call(owner, "reminder.status", { task_id: f.task.id });
    const action = { ticket, action: "dismiss" as const, epoch };
    await worker.tick({ ...action, epoch: crypto.randomUUID() });
    await worker.tick({ ...action, ticket: crypto.randomUUID() });
    expect(await status()).toMatchObject({ delivery: state === "claimed" ? "uncertain" : "accepted" });
    await worker.tick(action);
    const done = await status();
    expect(done).toMatchObject({ delivery: "dismissed" });
    await worker.tick({ ...action, action: "snooze" });
    expect(await status()).toEqual(done);
  } finally { await owner.stop(); }
});

it("retries failed ticks and lost acknowledgements without applying snooze twice", async () => {
  const f = await fixture();
  const { serveReminders } = await import("../../app/nativeReminders");
  const { IdbPersistence } = await import("../../data/local/persistence");
  f.clock.now += 5 * 60000;
  vi.spyOn(Date, "now").mockReturnValue(f.clock.now);
  vi.stubGlobal("localStorage", { getItem: () => JSON.stringify({ reminders: true }) });
  let pending: Record<string, unknown> | undefined;
  let pulls = 0;
  const receipts: { pull: number; matches: boolean }[] = [];
  let shows = 0;
  const jobs = vi.spyOn(IdbPersistence.prototype, "reminderJobs");
  let owner = f.owner;
  try {
    for (let restart = 0; restart < 2; restart++) {
      if (restart) owner = await start();
      await serveReminders(owner, async (_, { message }) => {
        const req = message.request as Record<string, unknown>;
        if (req.op === "show") {
          shows++;
          pending = { ticket: req.ticket, epoch: req.epoch, action: "snooze" };
          return "accepted";
        }
        if (req.op === "pull") {
          if (++pulls > 4 || !pending) { await owner.stop(); return null; }
          if (pulls === 1) jobs.mockRejectedValueOnce(new Error("storage failure"));
          return pending;
        }
        if (req.op === "ack") {
          receipts.push({ pull: pulls, matches: req.ticket === pending?.ticket });
          if (receipts.length === 1) throw new Error("transient acknowledgement failure");
          if (receipts.length === 2) await owner.stop();
          else pending = undefined;
        }
        return null;
      });
      vi.mocked(Date.now).mockReturnValue(f.clock.now + 60000);
    }
    expect(receipts).toEqual([2, 3, 4].map(pull => ({ pull, matches: true })));
    expect(shows).toBe(1);
    expect(pending).toBeUndefined();
    owner = await start();
    expect(await owner.workReminders(db => db.reminderJobs(rows => rows.get(f.task.id))))
      .toMatchObject({ state: "snoozed", at: f.clock.now + 600000 });
  } finally {
    await owner.stop();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it.each(["profile", "generation", "login"])("rejects a queued action after a change of %s", async field => {
  const f = await fixture();
  let owner = f.owner;
  try {
    f.clock.now += 5 * 60000;
    await f.worker(owner).tick();
    const [ticket] = f.show.mock.calls[0]!;
    const { epoch, generation, profile } = owner.binding;
    // Even an exact ticket and epoch cannot authorize an occurrence belonging
    // to another identity. Simulate the stale job in this disposable database.
    const { digestOf } = await import("../../data/local/bridge");
    const scope = await digestOf(["reminders-v1", field === "profile" ? crypto.randomUUID() : profile,
      field === "generation" ? crypto.randomUUID() : generation, field === "login" ? "old-login" : null]);
    expect(scope).not.toBe(owner.reminderScope);
    await owner.workReminders(db => db.reminderJobs(rows => { rows.get(f.task.id)!.scope = scope; }));
    await owner.stop();
    owner = await start();
    await f.worker(owner).tick({ ticket, epoch, action: "snooze" });
    const row = await owner.workReminders(db => db.reminderJobs(rows => rows.get(f.task.id)));
    expect(row).toMatchObject({ state: "dismissed", at: f.clock.now });
    expect(row?.ticket).toBeUndefined();
    expect(f.show).toHaveBeenCalledTimes(1);
  } finally { await owner.stop(); }
});
