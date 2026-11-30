import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { LocalStore } from "../../data/local/LocalStore";
import { MemoryPersistence } from "../../data/local/persistence";
import { StoreProvider } from "../../state/store";
import { ClockProvider } from "../../state/clock";
import { PrefsProvider } from "../../state/prefs";
import { UiProvider, useUi, type NewEventDraft } from "../../ui/product/UiProvider";
import { NewEventDialog } from "./NewEventDialog";

const NOW = new Date(2026, 10, 16, 9);
const twoBlocks: NewEventDraft = { blocks: [{ start: "2026-11-16T09:30", end: "2026-11-16T11:00" }, { start: "2026-11-18T14:00", end: "2026-11-18T15:00" }] };
function Harness({ draft }: { draft: NewEventDraft }) {
  const ui = useUi();
  return <><button onClick={() => ui.openNewEvents(draft.blocks, draft.template)}>Start draft</button>{ui.newEventDate !== null && <NewEventDialog />}</>;
}
async function setup(draft: NewEventDraft = twoBlocks) {
  const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => NOW, broadcast: false });
  await store.ready;
  const view = (selectedStore = store) => <StoreProvider store={selectedStore}><ClockProvider value={() => NOW}><PrefsProvider><UiProvider><Harness draft={draft} /></UiProvider></PrefsProvider></ClockProvider></StoreProvider>;
  const rendered = render(view());
  await userEvent.click(screen.getByRole("button", { name: "Start draft" }));
  return { store, ...rendered, view };
}

describe("calendar event drafts", () => {
  it("creates selected blocks with exact half-hours, shared description/profile and independent colours", async () => {
    const { store } = await setup();
    const dialog = screen.getByRole("dialog", { name: "New event" });
    expect(within(dialog).getByLabelText("When 1")).toHaveValue("Mon 16 Nov, 09:30 – 11:00");
    await userEvent.type(within(dialog).getByLabelText("Title"), "Study");
    await userEvent.type(within(dialog).getByLabelText(/^Description/), "Course outline");
    await userEvent.type(within(dialog).getByLabelText(/^Profile/), "Learning");
    await userEvent.click(within(within(dialog).getByRole("radiogroup", { name: "Event 2 color" })).getByRole("radio", { name: "Orange" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Add 2 events" }));
    expect(store.getState().events.map(({ start, end, notes, profile, colour }) => ({ start, end, notes, profile, colour }))).toEqual([
      { start: "2026-11-16T09:30", end: "2026-11-16T11:00", notes: "Course outline", profile: "Learning", colour: "c1" },
      { start: "2026-11-18T14:00", end: "2026-11-18T15:00", notes: "Course outline", profile: "Learning", colour: "c4" },
    ]);
  });
  it("prefills a standalone copy and falls back from a missing calendar to a writable one", async () => {
    const { store } = await setup({ blocks: [twoBlocks.blocks[0]!], template: { title: "Copied", start: "2026-11-15T11:00", end: "2026-11-15T12:30", notes: "Keep notes", profile: "Work", colour: "c3", place: "Desk", calendarId: "missing" } });
    const dialog = screen.getByRole("dialog", { name: "New event" });
    expect(within(dialog).getByLabelText("Title")).toHaveValue("Copied");
    expect(within(dialog).getByLabelText(/^Description/)).toHaveValue("Keep notes");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add event" }));
    expect(store.getState().events[0]).toMatchObject({ start: "2026-11-16T09:30", end: "2026-11-16T11:00", notes: "Keep notes", profile: "Work", colour: "c3", place: "Desk", repeat: null, overrideOf: null });
  });
  it("does not create any records when cancelled or when a range is invalid", async () => {
    const { store } = await setup({ blocks: [{ start: "2026-11-16T12:00", end: "2026-11-16T11:00" }] });
    const dialog = screen.getByRole("dialog", { name: "New event" });
    await userEvent.type(within(dialog).getByLabelText("Title"), "Invalid");
    expect(within(dialog).getByRole("button", { name: "Add event" })).toBeDisabled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(store.getState().events).toHaveLength(0);
  });
  it("keeps only unfinished blocks after a partial failure so retry does not duplicate successful events", async () => {
    const { store } = await setup();
    const add = store.addEvent.bind(store);
    let count = 0;
    const fail = vi.spyOn(store, "addEvent").mockImplementation((input) => { if (++count === 2) throw new Error("unavailable"); return add(input); });
    await userEvent.type(screen.getByLabelText("Title"), "Batch");
    await userEvent.click(screen.getByRole("button", { name: "Add 2 events" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Added 1 event");
    expect(store.getState().events).toHaveLength(1);
    fail.mockRestore();
    await userEvent.click(screen.getByRole("button", { name: "Add event" }));
    expect(store.getState().events).toHaveLength(2);
  });
  it("keeps a surviving block's time editor after removing an earlier block", async () => {
    const { store } = await setup();
    const first = screen.getByLabelText("When 1");
    await userEvent.clear(first);
    await userEvent.type(first, "unreadable first block");
    await userEvent.click(screen.getByRole("button", { name: "Remove block 1" }));
    expect(screen.getByLabelText("When")).toHaveValue("Wed 18 Nov, 14:00 – 15:00");
    await userEvent.type(screen.getByLabelText("Title"), "Survivor");
    await userEvent.click(screen.getByRole("button", { name: "Add event" }));
    expect(store.getState().events).toEqual([expect.objectContaining({ start: "2026-11-18T14:00", end: "2026-11-18T15:00" })]);
  });
  it("keeps the unfinished block's editor state after a partial-failure retry", async () => {
    const { store } = await setup();
    const add = store.addEvent.bind(store);
    let count = 0;
    vi.spyOn(store, "addEvent").mockImplementation((input) => { if (++count === 2) throw new Error("unavailable"); return add(input); });
    await userEvent.clear(screen.getByLabelText("When 2"));
    await userEvent.type(screen.getByLabelText("When 2"), "unfinished time edit");
    await userEvent.type(screen.getByLabelText("Title"), "Batch");
    await userEvent.click(screen.getByRole("button", { name: "Add 2 events" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Added 1 event");
    expect(screen.getByLabelText("When")).toHaveValue("unfinished time edit");
    expect(store.getState().events).toHaveLength(1);
  });
  it("rejects a draft after its planner store changes", async () => {
    const { store, rerender, view } = await setup();
    const other = new LocalStore({ persistence: new MemoryPersistence(), now: () => NOW, broadcast: false });
    await other.ready;
    rerender(view(other));
    expect(screen.getByRole("alert")).toHaveTextContent("open planner changed");
    expect(screen.getByRole("button", { name: "Add 2 events" })).toBeDisabled();
    expect(store.getState().events).toHaveLength(0);
    expect(other.getState().events).toHaveLength(0);
  });
});
