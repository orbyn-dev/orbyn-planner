// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { hasPlannerData } from "./deviceData";
import { LocalStore } from "./LocalStore";
import { MemoryPersistence } from "./persistence";

const make = async () => {
  const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  await store.ready;
  return store;
};

describe("taking in another planner", () => {
  it("an empty planner holds no data: the Inbox and Personal don't count", async () => {
    expect(hasPlannerData((await make()).getState())).toBe(false);
  });

  it("anything the person made counts", async () => {
    const s = await make();
    s.addList("Trip", "c3");
    expect(hasPlannerData(s.getState())).toBe(true);
    const t = await make();
    t.addTask({ title: "x" });
    expect(hasPlannerData(t.getState())).toBe(true);
  });

  it("adds its records as new local edits that wait in the outbox, and leaves the source untouched", async () => {
    const device = await make();
    const list = device.addList("Trip", "c3");
    const task = device.addTask({ title: "Passport", listId: list.id });
    const event = device.addEvent({ title: "Flight", start: "2026-12-01T09:00", end: "2026-12-01T11:00" });
    await device.flush();
    const before = JSON.stringify(device.getState());
    const account = await make();
    await account.flush();
    const waiting = account.getState().outbox.length;
    expect(await account.adopt(device.getState())).toBe(3);
    await account.flush();
    expect(account.getState().tasks.map((t) => t.id)).toEqual([task.id]);
    expect(account.getState().lists.map((l) => l.id)).toContain(list.id);
    expect(account.getState().events.map((e) => e.id)).toEqual([event.id]);
    const entries = account.getState().outbox.filter((o) => [task.id, list.id, event.id].includes(o.id));
    expect(entries.map((o) => o.op)).toEqual(["create", "create", "create"]);
    expect(account.getState().outbox.length).toBe(waiting + 3);
    expect(JSON.stringify(device.getState())).toBe(before);
  });

  it("taking in the same planner twice adds nothing the second time", async () => {
    const device = await make();
    device.addTask({ title: "Once" });
    const account = await make();
    expect(await account.adopt(device.getState())).toBe(1);
    expect(await account.adopt(device.getState())).toBe(0);
    expect(account.getState().tasks).toHaveLength(1);
  });

  it("refuses a destination that cannot keep the records", async () => {
    const device = await make();
    device.addTask({ title: "Local" });
    const account = new LocalStore({ persistence: new MemoryPersistence({ volatile: true }), broadcast: false });
    await account.ready;
    await expect(account.adopt(device.getState())).rejects.toThrow();
    expect(account.getState().tasks).toEqual([]);
  });

  it("never treats an unsaved account edit as an adopted record or clears its failure", async () => {
    const device = await make();
    const task = device.addTask({ title: "Local" });
    const persistence = new MemoryPersistence();
    const account = new LocalStore({ persistence, broadcast: false, newId: () => task.id });
    await account.ready;
    await account.flush();
    vi.spyOn(persistence, "apply").mockRejectedValueOnce(new DOMException("full", "QuotaExceededError"));
    account.addTask({ title: "Unsaved" });
    await expect(account.adopt(device.getState())).rejects.toThrow("out of storage");
    account.clearAdoptionFailure();
    expect(account.getState().persistence.status).toBe("failed");
    expect((await persistence.load()).tasks).toEqual([]);
  });
});
