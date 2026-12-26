// @vitest-environment node
//
// Notes keeps its workspaces in the same account. Planner passes their keys on, and touches nothing else.
import { describe, expect, it } from "vitest";
import { createSyncRig, type SyncRig, type TestDevice } from "../../testing/syncRig";
import { removeDevice } from "./flows";
import { runCycle } from "./syncCycle";

const ZONE = "notes-w:33333333-3333-4333-8333-333333333333";
const sync = (d: TestDevice) => runCycle(d.services, d.session, d.store);
const account = (r: SyncRig) => [...r.engine.accounts.values()][0]!;
const keyIds = (r: SyncRig, recipient: string) =>
  account(r).records!.envelopes.filter((e) => e.zone === ZONE && e.recipient_device_id === recipient).map((e) => e.key_id).sort();
const fetched = (r: SyncRig) => r.engine.calls.filter((c) => c.path.includes("notes-") && c.path.includes("/changes"));

/** What Notes does on A: makes a workspace zone and uploads one record. The key goes to nobody unless asked. */
async function notesWrites(r: SyncRig, shareWith: TestDevice[] = []): Promise<void> {
  const { api, engine, now } = r.a.services;
  const { upload, keys } = await engine.run(r.a.session, (e) => {
    const s = e.sync!;
    s.createZoneKey(ZONE);
    s.stage(ZONE, "item", "44444444-4444-4444-8444-444444444444", JSON.stringify({ body: { value: "Private note text", stamp: JSON.parse(s.tick(now())) } }));
    const list = { devices: shareWith.map((d) => d.device), removals: [] };
    return { upload: s.buildUpload(ZONE)!, keys: s.envelopesFor(ZONE, JSON.stringify(list)) };
  });
  await api.createZone(ZONE);
  if (shareWith.length > 0) await api.putKeyEnvelopes(JSON.parse(keys));
  const result = await api.upload(ZONE, JSON.parse(upload));
  await engine.run(r.a.session, (e) => e.sync!.uploadSucceeded(ZONE, JSON.stringify(result)));
  r.engine.calls.length = 0;
}

describe("Notes content in a normal build", () => {
  it.each([["with its key", true], ["without its key", false]])("is not fetched or reported, %s", async (_name, shared) => {
    const r = await createSyncRig();
    r.a.store.addTask({ title: "Planner task" });
    await notesWrites(r, shared ? [r.b] : []);
    await sync(r.a);
    const report = await sync(r.b);
    expect(fetched(r)).toEqual([]);
    expect(report).toMatchObject({ waitingForKeys: [], stranded: [], quarantined: 0, keysPending: [], dropped: [] });
    expect(r.b.store.getState().tasks.map((t) => t.title)).toContain("Planner task");
    await r.b.services.engine.run(r.b.session, (e) => expect(e.sync!.record(ZONE, "44444444-4444-4444-8444-444444444444")).toBeUndefined());
  });

  it("passes its keys on and replaces them after a removal", async () => {
    const r = await createSyncRig({ third: true });
    await notesWrites(r, [r.b]);
    await sync(r.b);
    const before = keyIds(r, r.c.id);
    expect(before).toHaveLength(1);
    await removeDevice(r.b.services, r.b.session, r.a.device);
    await sync(r.b);
    expect(keyIds(r, r.c.id).filter((id) => !before.includes(id))).toHaveLength(1);
    expect(keyIds(r, r.a.id).filter((id) => !before.includes(id))).toEqual([]);
    expect(fetched(r)).toEqual([]);
  });

  it("does not make an unused planner look used", async () => {
    const r = await createSyncRig();
    await notesWrites(r, [r.b]);
    await r.b.keys.saveSyncState({ ...(await r.b.keys.loadSyncState())!, opened: false });
    await sync(r.b);
    await sync(r.b);
    expect((await r.b.keys.loadSyncState())?.opened).toBeFalsy();
    expect([...account(r).records!.zones.keys()]).toEqual([ZONE]);
  });

  it("still signs the first protection setting when Notes used the account first", async () => {
    const r = await createSyncRig();
    const signed = () => r.engine.calls.filter((c) => c.method === "POST" && c.path === "/v1/keychain/protection").length;
    await notesWrites(r, [r.b]);
    await r.b.keys.saveSyncState({ ...(await r.b.keys.loadSyncState())!, opened: false });
    await sync(r.b);
    expect(signed()).toBe(0);
    r.b.store.addTask({ title: "First task" });
    await sync(r.b);
    expect(signed()).toBe(1);
  });

  it("clears Notes records an earlier version reported as unreadable", async () => {
    const r = await createSyncRig();
    await r.b.keys.saveSyncState({ ...(await r.b.keys.loadSyncState())!, zones: [ZONE], quarantined: { [ZONE]: ["old"] } });
    expect((await sync(r.b)).quarantined).toBe(0);
  });

  it("does not report Notes keys the server refuses, and sends them later", async () => {
    const r = await createSyncRig({ third: true });
    await notesWrites(r, [r.b]);
    r.network.refuseKeys = true;
    expect((await sync(r.b)).keysPending).not.toContain(ZONE);
    expect(keyIds(r, r.c.id)).toEqual([]);
    r.network.refuseKeys = false;
    await sync(r.b);
    expect(keyIds(r, r.c.id)).toHaveLength(1);
  });
});
