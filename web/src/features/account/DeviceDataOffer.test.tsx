import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetDeviceDataAnswers, deviceDataAnswer } from "../../data/local/deviceData";
import { IdbPersistence } from "../../data/local/persistence";
import { closeAllPlanners, plannerFor } from "../../data/local/planners";
import { readFollowed, writeFollowed } from "../../state/followedChoice";
import { profileKey } from "../../state/assistantProfileStorage";
import { DeviceDataOffer } from "./DeviceDataOffer";

const showToast = vi.hoisted(() => vi.fn());
vi.mock("../../ui/product/UiProvider", () => ({ useUi: () => ({ showToast }) }));

const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b1";
const QUESTION = "Add this device’s planner to your account?";

beforeEach(() => {
  closeAllPlanners();
  globalThis.indexedDB = new IDBFactory();
  forgetDeviceDataAnswers();
  localStorage.clear();
  showToast.mockClear();
});
afterEach(cleanup);

async function deviceHas(title: string) {
  const device = plannerFor(null);
  await device.ready;
  device.addTask({ title });
  await device.flush();
  closeAllPlanners();
}

const titlesOf = async (id: string | null) => {
  const s = plannerFor(id);
  await s.ready;
  const titles = s.getState().tasks.map((t) => t.title);
  closeAllPlanners();
  return titles;
};

describe("adding this device's planner to the account", () => {
  it("asks nothing when the device holds nothing", async () => {
    render(<DeviceDataOffer accountId={A} />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(deviceDataAnswer(A)).toBeNull(); // not answered, so it can ask later if something is made
  });

  it("Add to account moves the records into the account's planner and empties the device's", async () => {
    await deviceHas("Made before signing in");
    const view = render(<DeviceDataOffer accountId={A} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add to account" }));
    await waitFor(() => expect(screen.queryByText(QUESTION)).toBeNull());
    const account = plannerFor(A);
    await account.ready;
    expect(account.getState().tasks.map((t) => t.title)).toEqual(["Made before signing in"]);
    expect(account.getState().outbox.some((o) => o.type === "task" && o.op === "create")).toBe(true); // it uploads the normal way
    closeAllPlanners();
    expect(await titlesOf(null)).toEqual([]);
    expect(deviceDataAnswer(A)).toBe("added");
    view.unmount();
    render(<DeviceDataOffer accountId={A} />); // the question doesn't come back
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(QUESTION)).toBeNull();
  });

  it.each([
    { failure: "quota", reopen: false },
    { failure: "quota", reopen: true },
    { failure: "incomplete receipt", reopen: false },
  ])("keeps the device planner on $failure and retries without duplicates (reopen=$reopen)", async ({ failure, reopen }) => {
    const device = plannerFor(null);
    await device.ready;
    const list = device.addList("Trip", "c3");
    const task = device.addTask({ title: "Passport", listId: list.id });
    await device.flush();
    closeAllPlanners();
    writeFollowed(null, ["p1"]);

    const account = plannerFor(A);
    await account.ready;
    const view = render(<DeviceDataOffer accountId={A} />);
    const add = await screen.findByRole("button", { name: "Add to account" });
    const apply = IdbPersistence.prototype.apply;
    const write = vi.spyOn(IdbPersistence.prototype, "apply");
    if (failure === "quota") write.mockRejectedValueOnce(new DOMException("full", "QuotaExceededError"));
    else write.mockImplementationOnce(function (this: IdbPersistence, batch, ...args) {
      return apply.call(this, { ...batch, patches: batch.patches.filter(p => p.id !== task.id) }, ...args);
    });
    await userEvent.click(add);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t add it. Nothing was lost; try again.");
    expect(write.mock.calls[0]![0].patches.map(p => p.id)).toContain(task.id);
    write.mockRestore();
    expect(account.getState().persistence.status).toBe("failed");

    if (reopen) closeAllPlanners();
    const source = plannerFor(null);
    const destination = plannerFor(A);
    await Promise.all([source.ready, destination.ready]);
    expect(source.getState().tasks).toEqual([task]);
    expect(source.getState().lists).toContainEqual(list);
    expect(destination.getState().tasks).toEqual([]);
    if (failure === "quota") expect(destination.getState().lists).not.toContainEqual(list);
    expect(deviceDataAnswer(A)).toBeNull();
    expect(readFollowed(null)).toEqual(["p1"]);
    expect(readFollowed(A)).toBeNull();

    if (reopen) {
      view.unmount();
      render(<DeviceDataOffer accountId={A} />);
    }
    await userEvent.click(await screen.findByRole("button", { name: "Add to account" }));
    await waitFor(() => expect(deviceDataAnswer(A)).toBe("added"));
    expect(destination.getState().persistence.status).toBe("ok");
    closeAllPlanners();
    const saved = plannerFor(A);
    await saved.ready;
    expect(saved.getState().tasks).toEqual([task]);
    expect(saved.getState().lists.filter(l => l.id === list.id)).toEqual([list]);
    expect(saved.getState().outbox.filter(o => o.id === task.id || o.id === list.id).map(o => o.op)).toEqual(["create", "create"]);
    expect(await titlesOf(null)).toEqual([]);
  });

  it.each([
    ["none", null, ["p1"]],
    ["its own", ["mine"], ["mine"]],
  ])("Add to account brings the followed projects along when the account has %s", async (_, own, expected) => {
    await deviceHas("Made before signing in");
    writeFollowed(null, ["p1"]);
    if (own) writeFollowed(A, own);
    render(<DeviceDataOffer accountId={A} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add to account" }));
    await waitFor(() => expect(screen.queryByText(QUESTION)).toBeNull());
    expect(readFollowed(A)).toEqual(expected);
    expect(readFollowed(null)).toBeNull(); // the device's planner starts again empty
  });

  it.each([48, 50])("says when notes for the assistant stay on the device (%s in the account)", async (count) => {
    const notes = (name: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: name + i, text: name + i, at: "2026-12-29T05:40:00.000Z" }));
    localStorage.setItem(profileKey(A), JSON.stringify({ notes: notes("account", count) }));
    localStorage.setItem(profileKey(null), JSON.stringify({ notes: notes("device", 2) }));
    await deviceHas("Task");
    render(<DeviceDataOffer accountId={A} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add to account" }));
    await waitFor(() => expect(screen.queryByText(QUESTION)).toBeNull());
    expect(showToast.mock.calls).toEqual(count === 48 ? [] : [["2 of the assistant’s notes stayed on this device. You can see them after you sign out."]]);
  });

  it("Keep separate leaves both followed choices alone", async () => {
    await deviceHas("Stays on the device");
    writeFollowed(null, ["p1"]);
    render(<DeviceDataOffer accountId={A} />);
    await userEvent.click(await screen.findByRole("button", { name: "Keep separate" }));
    await waitFor(() => expect(screen.queryByText(QUESTION)).toBeNull());
    expect(readFollowed(null)).toEqual(["p1"]);
    expect(readFollowed(A)).toBeNull();
  });

  it("Keep separate after a failed copy leaves the account able to sync", async () => {
    await deviceHas("Stays on the device");
    const account = plannerFor(A);
    await account.ready;
    render(<DeviceDataOffer accountId={A} />);
    const add = await screen.findByRole("button", { name: "Add to account" });
    const write = vi.spyOn(IdbPersistence.prototype, "apply").mockRejectedValueOnce(new DOMException("full", "QuotaExceededError"));
    await userEvent.click(add);
    await screen.findByRole("alert");
    write.mockRestore();
    await userEvent.click(screen.getByRole("button", { name: "Keep separate" }));
    expect(deviceDataAnswer(A)).toBe("separate");
    expect((await account.prepareSync()).tasks).toEqual([]);
    expect(await titlesOf(null)).toEqual(["Stays on the device"]);
  });

  it("Keep separate leaves both planners as they are, and the question doesn't come back", async () => {
    await deviceHas("Stays on the device");
    const view = render(<DeviceDataOffer accountId={A} />);
    expect(screen.queryByText(QUESTION)).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Keep separate" }));
    await waitFor(() => expect(screen.queryByText(QUESTION)).toBeNull());
    expect(deviceDataAnswer(A)).toBe("separate");
    closeAllPlanners();
    expect(await titlesOf(null)).toEqual(["Stays on the device"]);
    expect(await titlesOf(A)).toEqual([]);
    view.unmount();
    render(<DeviceDataOffer accountId={A} />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(QUESTION)).toBeNull();
  });

  it("is asked once per account: a different account on the same browser is asked too", async () => {
    await deviceHas("Shared choice");
    const first = render(<DeviceDataOffer accountId={A} />);
    await userEvent.click(await screen.findByRole("button", { name: "Keep separate" }));
    await waitFor(() => expect(screen.queryByText(QUESTION)).toBeNull());
    first.unmount();
    render(<DeviceDataOffer accountId={B} />);
    expect(await screen.findByText(QUESTION)).toBeTruthy();
  });

  it("a failure after the copy and before the delete loses nothing: both have it, nothing is remembered, and trying again adds no duplicate", async () => {
    await deviceHas("Survives a crash");
    render(<DeviceDataOffer accountId={A} />);
    const real = indexedDB.deleteDatabase.bind(indexedDB);
    const spy = vi.spyOn(indexedDB, "deleteDatabase").mockImplementationOnce(() => {
      throw new Error("the page went away");
    });
    await userEvent.click(await screen.findByRole("button", { name: "Add to account" }));
    await screen.findByText("Couldn’t add it. Nothing was lost; try again.");
    spy.mockRestore();
    expect(deviceDataAnswer(A)).toBeNull();
    // What a reload shows: the account has the copy, and the device still has the original.
    const account = plannerFor(A);
    await account.ready;
    await account.flush();
    expect(account.getState().tasks.map((t) => t.title)).toEqual(["Survives a crash"]);
    expect(await titlesOf(null)).toEqual(["Survives a crash"]);
    // The question comes back, and adding again does not duplicate.
    cleanup();
    closeAllPlanners();
    render(<DeviceDataOffer accountId={A} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add to account" }));
    await waitFor(() => expect(deviceDataAnswer(A)).toBe("added"));
    const again = plannerFor(A);
    await again.ready;
    expect(again.getState().tasks.map((t) => t.title)).toEqual(["Survives a crash"]);
    expect(real).toBeDefined();
    closeAllPlanners();
    expect(await titlesOf(null)).toEqual([]);
  });
});
