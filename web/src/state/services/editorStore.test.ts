import { expect, it } from "vitest";
import { LocalStore } from "../../data/local/LocalStore";
import { MemoryPersistence } from "../../data/local/persistence";
import { replayEditor } from "./editorStore";

it("reserves purged IDs while deletion is pending", async () => {
  let now = new Date("2026-01-01T12:00Z");
  let ids: string[] = [];
  const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false, now: () => now, newId: () => ids.shift() ?? crypto.randomUUID() });
  await store.ready;
  const input = { title: "Booking", start: "2026-01-02T09:00", end: "2026-01-02T10:00" };
  const { id } = store.addEvent(input);
  await store.flush();
  await store.acknowledge([...store.getState().outbox]);
  store.deleteEvent(id);
  now = new Date("2026-03-01T12:00Z");
  store.addTask({ title: "Recent" });
  now = new Date("2026-03-01T12:05Z");
  expect(store.purgeDeleted()).toBe(1);
  await store.flush();
  const deletion = store.getState().outbox.find(o => o.id === id);
  expect(deletion?.op).toBe("delete");
  const replay = async () => replayEditor(store, { name: "saveEvents", args: [["addEvent", input]], ids: [id] }, allocated => { ids = allocated; });
  await expect(replay()).rejects.toMatchObject({ code: "operation_conflict" });
  expect(store.getState().events).toHaveLength(0);
  expect(store.getState().outbox).toContainEqual(deletion);
});
