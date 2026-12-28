import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalStore } from "../../data/local/LocalStore";
import { MemoryPersistence } from "../../data/local/persistence";
import { PrefsProvider } from "../../state/prefs";
import { StoreProvider, usePlanner } from "../../state/store";
import { UiProvider, useUi, useToasts } from "../../ui/product/UiProvider";
import { expandEvents } from "../../core/planner/occurrences";
import { HOUR_PX } from "../../styles/tokens";
import { Toast } from "../../ui/primitives/Toast";
import { TimeGrid } from "./TimeGrid";
import { EventPanel, EventErrorBanner } from "./EventPanel";
import { repeatEvery } from "../../core/planner/repeat";
import * as zones from "../../core/planner/zones";

const DAYS = ["2026-11-06", "2026-11-07"];
function Grid() {
  const { events } = usePlanner();
  return <TimeGrid days={DAYS} occurrences={expandEvents(events, DAYS[0]!, DAYS[1]!)} today={DAYS[0]!} now={new Date(2026, 10, 6, 10)} mode="week" />;
}
function Probe() {
  const ui = useUi();
  const { toasts } = useToasts();
  return <><EventErrorBanner /><output data-testid="draft">{JSON.stringify(ui.newEventDraft)}</output><output data-testid="new-event-date">{ui.newEventDate}</output><output data-testid="opened">{JSON.stringify(ui.eventKey)}</output>{toasts.map((toast) => <button key={toast.id} onClick={toast.undo}>{toast.message}</button>)}</>;
}

async function setup(seed?: (store: LocalStore) => void, persistence = new MemoryPersistence(), toast = false) {
  const store = new LocalStore({ persistence, broadcast: false });
  await store.ready;
  seed?.(store);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const index = DAYS.indexOf(this.dataset.day ?? "");
    return { left: Math.max(index, 0) * 100, right: (Math.max(index, 0) + 1) * 100, top: 0, bottom: 24 * HOUR_PX, width: 100, height: 24 * HOUR_PX, x: 0, y: 0, toJSON() {} };
  });
  const view = render(<StoreProvider store={store}><UiProvider><Grid />{toast ? <Toast /> : <Probe />}</UiProvider></StoreProvider>);
  const slot = (day = DAYS[0]!, hour = 9) => view.container.querySelector<HTMLElement>(`[data-slot="${day}T${hour}"]`)!;
  return { store, ...view, slot };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
const draft = () => JSON.parse(screen.getByTestId("draft").textContent!);
const seedEvent = (store: LocalStore) => store.addEvent({ title: "Planning", start: "2026-11-06T09:00", end: "2026-11-06T11:00", notes: "Agenda", profile: "Work", colour: "c3", people: [{ email: "a@example.test", response: "none" }] });

describe("calendar direct booking", () => {
  it("leaves selected page text to native Copy and does not replace the calendar clipboard", async () => {
    const { container } = await setup(seedEvent);
    const block = screen.getByRole("button", { name: /Planning/ });
    act(() => block.focus());
    act(() => block.blur());
    const text = document.createElement("p");
    text.textContent = "Ordinary text";
    container.append(text);
    const selection = window.getSelection()!;
    selection.selectAllChildren(text);
    try {
      expect(document.activeElement).toBe(document.body);
      expect(selection.toString()).toBe("Ordinary text");
      expect(fireEvent.keyDown(document.body, { key: "c", metaKey: true })).toBe(true);
      expect(fireEvent.copy(document.body)).toBe(true);
      expect(fireEvent.keyDown(text, { key: "c", ctrlKey: true })).toBe(true);
      expect(fireEvent.keyDown(text, { key: "c", metaKey: true })).toBe(true);
      expect(fireEvent.copy(text)).toBe(true);
      expect(screen.queryByText(/Copied/)).toBeNull();
    } finally { selection.removeAllRanges(); }
    expect(fireEvent.copy(block)).toBe(false);
  });

  it("refuses a fall-back move with reversed source times", async () => {
    vi.stubEnv("TZ", "UTC");
    const { store, rerender } = await setup((s) => s.addEvent({ title: "Fold", start: "2026-11-01T09:00", end: "2026-11-01T09:30", zone: "America/New_York" }));
    const date = "2026-11-01";
    const before = store.getState().events;
    rerender(<StoreProvider store={store}><UiProvider><TimeGrid days={[date]} occurrences={expandEvents(before, date, date)} today={date} now={new Date(2026, 10, 1, 10)} mode="day" /><Probe /></UiProvider></StoreProvider>);
    const event = screen.getByRole("button", { name: /Fold/ });
    fireEvent.pointerDown(event, { button: 0, pointerId: 1, clientX: 20, clientY: 14 * HOUR_PX });
    fireEvent.pointerMove(event, { pointerId: 1, clientX: 20, clientY: 5.5 * HOUR_PX });
    fireEvent.pointerUp(event, { pointerId: 1, clientX: 20, clientY: 5.5 * HOUR_PX });
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t move that event.");
    expect(screen.getByRole("alert")).toHaveTextContent(/time zone/i);
    expect(store.getState().events).toEqual(before);
  });

  it("keeps a failed Undo visible after leaving the grid until dismissed", async () => {
    const persistence = new MemoryPersistence();
    const { store, rerender } = await setup(seedEvent, persistence);
    fireEvent.keyDown(screen.getByRole("button", { name: /Planning/ }), { key: "ArrowDown" });
    await act(() => store.flush());
    rerender(<StoreProvider store={store}><UiProvider><Probe /></UiProvider></StoreProvider>);
    expect(screen.queryByRole("button", { name: /Planning/ })).toBeNull();
    vi.spyOn(persistence, "apply").mockRejectedValueOnce(new DOMException("Full", "QuotaExceededError"));
    fireEvent.click(screen.getByRole("button", { name: "Event moved" }));
    await act(() => store.flush());
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t undo that move.");
    expect(screen.queryByRole("button", { name: "Couldn’t undo that move." })).toBeNull();
    expect(store.getState().events[0]?.start).toBe("2026-11-06T09:30");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps later notes and colour when undoing a move", async () => {
    const { store } = await setup(seedEvent);
    fireEvent.keyDown(screen.getByRole("button", { name: /Planning/ }), { key: "ArrowDown" });
    const undo = await screen.findByRole("button", { name: "Event moved" });
    act(() => store.updateEvent(store.getState().events[0]!.id, { notes: "Later", colour: "c1" }));
    fireEvent.click(undo);
    await waitFor(() => expect(store.getState().events[0]).toMatchObject({ start: "2026-11-06T09:00", notes: "Later", colour: "c1" }));
  });

  it("keeps a recurring occurrence when its replacement cannot be persisted", async () => {
    const persistence = new MemoryPersistence();
    const { store } = await setup((s) => s.addEvent({ title: "Daily", start: "2026-11-06T09:00", end: "2026-11-06T10:00", repeat: repeatEvery("daily") }), persistence);
    await store.flush();
    const apply = persistence.apply.bind(persistence);
    vi.spyOn(persistence, "apply").mockImplementation(async (batch) => {
      if (batch.patches.some((p) => p.type === "event" && p.op === "create")) throw new DOMException("Full", "QuotaExceededError");
      return apply(batch);
    });
    fireEvent.keyDown(screen.getAllByRole("button", { name: /Daily/ })[1]!, { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await act(() => store.flush());
    const reopened = new LocalStore({ persistence, broadcast: false });
    await reopened.ready;
    expect(expandEvents(reopened.getState().events, DAYS[1]!, DAYS[1]!)).toEqual([expect.objectContaining({ start: "2026-11-07T09:00" })]);
    expect(screen.queryByText("Event moved")).toBeNull();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t move that event.");
    reopened.close();
  });

  it("stores a dragged zoned event in its own wall clock while preserving the viewer's destination", async () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    expect(new Date(2026, 10, 6, 6).getTimezoneOffset()).toBe(480);
    const { store } = await setup((s) => s.addEvent({ title: "New York", start: "2026-11-06T09:00", end: "2026-11-06T11:00", zone: "America/New_York" }));
    const event = screen.getByRole("button", { name: /New York.*6:00/ });
    fireEvent.pointerDown(event, { button: 0, pointerId: 1, clientX: 20, clientY: 6 * HOUR_PX });
    fireEvent.pointerMove(event, { pointerId: 1, clientX: 120, clientY: 7.5 * HOUR_PX });
    fireEvent.pointerUp(event, { pointerId: 1, clientX: 120, clientY: 7.5 * HOUR_PX });
    await act(() => store.flush());
    expect(store.getState().events[0]).toMatchObject({ start: "2026-11-07T10:30", end: "2026-11-07T12:30", zone: "America/New_York" });
    expect(screen.getByRole("button", { name: /New York.*7:30/ })).toBeInTheDocument();
  });

  it("refuses an unconvertible zoned move without writing any event", async () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const { store } = await setup((s) => s.addEvent({ title: "New York", start: "2026-11-06T09:00", end: "2026-11-06T11:00", zone: "America/New_York" }));
    vi.spyOn(zones, "instantToWall").mockReturnValue(null);
    const update = vi.spyOn(store, "updateEvent");
    const before = store.getState().events;
    fireEvent.keyDown(screen.getByRole("button", { name: /New York.*6:00/ }), { key: "ArrowDown" });
    expect(store.getState().events).toEqual(before);
    expect(update).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t move that event.");
  });

  it.each(["Only this event", "This and following events", "All events in the series"])("preserves the source zone and viewer destination for %s", async (scope) => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const { store } = await setup((s) => s.addEvent({ title: "New York", start: "2026-11-06T09:00", end: "2026-11-06T10:00", zone: "America/New_York", repeat: repeatEvery("daily") }));
    fireEvent.keyDown(screen.getAllByRole("button", { name: /New York.*6:00/ })[1]!, { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("radio", { name: new RegExp(`^${scope}`) }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await act(() => store.flush());
    const visible = expandEvents(store.getState().events, DAYS[1]!, DAYS[1]!);
    expect(visible).toHaveLength(1);
    expect(visible[0]).toMatchObject({ start: "2026-11-07T06:30", end: "2026-11-07T07:30" });
    expect(visible[0]!.event).toMatchObject({ zone: "America/New_York" });
    expect(visible[0]!.event.start.endsWith("T09:30")).toBe(true);
  });

  it("keeps local moves independent of time-zone conversion", async () => {
    const { store } = await setup(seedEvent);
    const conversion = vi.spyOn(zones, "instantToWall").mockReturnValue(null);
    fireEvent.keyDown(screen.getByRole("button", { name: /Planning.*9:00/ }), { key: "ArrowDown" });
    await act(() => store.flush());
    expect(store.getState().events[0]).toMatchObject({ start: "2026-11-06T09:30", end: "2026-11-06T11:30", zone: null });
    expect(conversion).not.toHaveBeenCalled();
  });

  it("keeps all-day moves as dates without time-zone conversion", async () => {
    const { store } = await setup((s) => s.addEvent({ title: "All day", allDay: true, start: "2026-11-06", end: "2026-11-06", zone: "America/New_York" }));
    const conversion = vi.spyOn(zones, "instantToWall").mockReturnValue(null);
    fireEvent.keyDown(screen.getByRole("button", { name: "All day" }), { key: "ArrowRight" });
    await act(() => store.flush());
    expect(store.getState().events[0]).toMatchObject({ start: "2026-11-07", end: "2026-11-07", allDay: true });
    expect(conversion).not.toHaveBeenCalled();
  });

  it("keeps focus on the moved occurrence for consecutive keyboard day changes", async () => {
    const { store } = await setup(seedEvent);
    act(() => screen.getByRole("button", { name: /Planning.*9:00/ }).focus());
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    await act(() => store.flush());
    await waitFor(() => expect(screen.getByRole("button", { name: /Planning.*9:00/ })).toHaveFocus());
    expect(store.getState().events[0]!.start).toBe("2026-11-07T09:00");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    await act(() => store.flush());
    expect(store.getState().events[0]!.start).toBe("2026-11-06T09:00");
    await waitFor(() => expect(screen.getByRole("button", { name: /Planning.*9:00/ })).toHaveFocus());
  });

  it("focuses a newly created recurrence override after a keyboard move", async () => {
    const { store } = await setup((s) => s.addEvent({ title: "Daily", start: "2026-11-06T09:00", end: "2026-11-06T10:00", repeat: repeatEvery("daily") }));
    const original = screen.getAllByRole("button", { name: /Daily.*9:00/ })[0]!;
    act(() => original.focus());
    fireEvent.keyDown(original, { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await act(() => store.flush());
    const override = store.getState().events.find((event) => event.overrideOf)!;
    expect(screen.getByRole("button", { name: /Daily.*9:30/ })).toHaveAttribute("data-row-id", override.id);
    await waitFor(() => expect(screen.getByRole("button", { name: /Daily.*9:30/ })).toHaveFocus());
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    await act(() => store.flush());
    expect(store.getState().events.find((event) => event.id === override.id)!.start).toBe("2026-11-06T10:00");
    await waitFor(() => expect(screen.getByRole("button", { name: /Daily.*10:00/ })).toHaveFocus());
  });

  it("leaves touch swipes over slots and events to native scrolling without capture or edits", async () => {
    const { store, slot, container } = await setup(seedEvent);
    const root = container.querySelector<HTMLElement>("[data-booking]")!;
    const capture = vi.fn();
    root.setPointerCapture = capture;
    const before = store.getState().events;
    for (const target of [slot(), screen.getByRole("button", { name: /Planning.*9:00/ })]) {
      expect(fireEvent.pointerDown(target, { button: 0, pointerType: "touch", pointerId: 4, clientX: 20, clientY: 9 * HOUR_PX })).toBe(true);
      fireEvent.pointerMove(target, { pointerType: "touch", pointerId: 4, clientX: 20, clientY: 10 * HOUR_PX });
      fireEvent.pointerCancel(target, { pointerType: "touch", pointerId: 4 });
    }
    expect(capture).not.toHaveBeenCalled();
    expect(draft()).toBeNull();
    expect(screen.getByTestId("new-event-date")).toBeEmptyDOMElement();
    expect(store.getState().events).toEqual(before);
    // Cancelling a native pan must not consume the next ordinary tap/click.
    fireEvent.click(slot());
    expect(screen.getByTestId("new-event-date")).toHaveTextContent(DAYS[0]!);
    expect(screen.getByTestId("opened")).toHaveTextContent("null");
  });

  it("allows native vertical panning and pinch zoom on the calendar columns and events", async () => {
    // Native panning is governed by CSS; jsdom cannot synthesize a browser pan.
    const nodeFs = "node:fs";
    const fs = await import(/* @vite-ignore */ nodeFs) as { readFileSync(path: string, encoding: "utf8"): string };
    const css = fs.readFileSync(`${(globalThis as { process?: { cwd(): string } }).process!.cwd()}/src/features/calendar/booking.css`, "utf8");
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    try {
      const rules = Array.from(style.sheet!.cssRules) as CSSStyleRule[];
      for (const selector of ["[data-booking] [data-day]", "[data-booking] [data-event-key]"]) {
        expect(rules.find((rule) => rule.selectorText === selector)?.style.getPropertyValue("touch-action")).toBe("pan-y pinch-zoom");
      }
    } finally { style.remove(); }
  });

  it("opens the selected half-hour range on pointer release without creating records", async () => {
    const { store, slot } = await setup();
    fireEvent.pointerDown(slot(), { button: 0, pointerId: 1, clientX: 20, clientY: 9 * HOUR_PX });
    fireEvent.pointerMove(slot(), { pointerId: 1, clientX: 20, clientY: 10 * HOUR_PX });
    fireEvent.pointerUp(slot(), { pointerId: 1, clientX: 20, clientY: 10 * HOUR_PX });
    expect(JSON.parse(screen.getByTestId("draft").textContent!)).toEqual({ blocks: [{ start: "2026-11-06T09:00", end: "2026-11-06T10:30" }] });
    expect(store.getState().events).toHaveLength(0);
  });

  it("collects disjoint ranges until the final modifier is released", async () => {
    const { slot } = await setup();
    for (const [x, y, day, hour] of [[20, 9 * HOUR_PX, DAYS[0], 9], [120, 12 * HOUR_PX, DAYS[1], 12]] as const) {
      fireEvent.pointerDown(slot(day, hour), { button: 0, pointerId: 1, clientX: x, clientY: y, ctrlKey: true });
      fireEvent.pointerUp(slot(day, hour), { pointerId: 1, clientX: x, clientY: y, ctrlKey: true });
    }
    expect(draft()).toBeNull();
    fireEvent.keyUp(document, { key: "Control", metaKey: true });
    expect(draft()).toBeNull();
    fireEvent.keyUp(document, { key: "Meta" });
    expect(draft().blocks).toEqual([{ start: "2026-11-06T09:00", end: "2026-11-06T09:30" }, { start: "2026-11-07T12:00", end: "2026-11-07T12:30" }]);
  });

  it("clears cancelled gestures and Escape collections without opening a draft", async () => {
    const { slot } = await setup();
    fireEvent.pointerDown(slot(), { button: 0, pointerId: 1, clientX: 20, clientY: 9 * HOUR_PX, ctrlKey: true });
    fireEvent.pointerCancel(slot(), { pointerId: 1 });
    fireEvent.keyUp(document, { key: "Control" });
    expect(draft()).toBeNull();
    fireEvent.pointerDown(slot(), { button: 0, pointerId: 2, clientX: 20, clientY: 9 * HOUR_PX, ctrlKey: true });
    fireEvent.pointerUp(slot(), { pointerId: 2, ctrlKey: true });
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.keyUp(document, { key: "Control" });
    expect(draft()).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear selection" })).not.toBeInTheDocument();
  });

  it("copies an invocation snapshot and pastes its duration and metadata at the slot", async () => {
    const { store, slot } = await setup(seedEvent);
    const event = screen.getByRole("button", { name: /Planning.*9:00/ });
    fireEvent.contextMenu(event, { clientX: 20, clientY: 9 * HOUR_PX });
    fireEvent.click(screen.getByRole("menuitem", { name: /^Copy/ }));
    act(() => store.updateEvent(store.getState().events[0]!.id, { title: "Later title", notes: "Changed" }));
    fireEvent.contextMenu(slot(DAYS[1], 12), { clientX: 120, clientY: 12 * HOUR_PX });
    fireEvent.click(screen.getByRole("menuitem", { name: /^Paste here/ }));
    expect(draft().blocks).toEqual([{ start: "2026-11-07T12:00", end: "2026-11-07T14:00", allDay: false }]);
    expect(draft().template).toMatchObject({ title: "Planning", notes: "Agenda", profile: "Work", colour: "c3" });
    for (const field of ["id", "repeat", "series", "overrideOf", "readOnly", "zone"]) expect(draft().template).not.toHaveProperty(field);
    expect(store.getState().events).toHaveLength(1);
  });

  it("duplicates the context invocation event even if another event gets focus", async () => {
    await setup((store) => { seedEvent(store); store.addEvent({ title: "Other", start: "2026-11-07T15:00", end: "2026-11-07T16:00" }); });
    fireEvent.contextMenu(screen.getByRole("button", { name: /Planning.*9:00/ }));
    act(() => screen.getByRole("button", { name: /Other.*15:00/ }).focus());
    fireEvent.click(screen.getByRole("menuitem", { name: /^Duplicate/ }));
    expect(draft().template.title).toBe("Planning");
    expect(draft().blocks[0]).toMatchObject({ start: "2026-11-06T09:00", end: "2026-11-06T11:00" });
  });

  it("supports keyboard context menus, roving menu focus and Escape focus return", async () => {
    await setup(seedEvent);
    const event = screen.getByRole("button", { name: /Planning.*9:00/ });
    act(() => event.focus());
    fireEvent.keyDown(event, { key: "F10", shiftKey: true });
    expect(screen.getByRole("menuitem", { name: /^Copy/ })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: /^Duplicate/ })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(event).toHaveFocus();
  });

  it("ignores editable, composing, Alt and dialog shortcuts and handles native Edit copy/paste locally", async () => {
    const { slot, container } = await setup(seedEvent);
    const event = screen.getByRole("button", { name: /Planning.*9:00/ });
    act(() => event.focus());
    const input = document.createElement("input");
    container.append(input);
    fireEvent.keyDown(input, { key: "d", ctrlKey: true });
    fireEvent.keyDown(event, { key: "d", ctrlKey: true, isComposing: true });
    fireEvent.keyDown(event, { key: "d", ctrlKey: true, altKey: true });
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    container.append(dialog);
    fireEvent.keyDown(dialog, { key: "d", ctrlKey: true });
    expect(draft()).toBeNull();
    dialog.remove();
    const read = vi.fn(), write = vi.fn();
    fireEvent.copy(event, { clipboardData: { getData: read, setData: write } });
    act(() => slot(DAYS[1], 14).focus());
    fireEvent.paste(slot(DAYS[1], 14), { clipboardData: { getData: read, setData: write } });
    expect(draft().blocks[0]).toMatchObject({ start: "2026-11-07T14:00", end: "2026-11-07T16:00" });
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("moves on captured pointer release and offers undo without opening the event panel", async () => {
    const { store } = await setup(seedEvent);
    const event = screen.getByRole("button", { name: /Planning.*9:00/ });
    fireEvent.pointerDown(event, { button: 0, pointerId: 1, clientX: 20, clientY: 9 * HOUR_PX });
    fireEvent.pointerMove(event, { pointerId: 1, clientX: 120, clientY: 10 * HOUR_PX });
    fireEvent.pointerUp(event, { pointerId: 1, clientX: 120, clientY: 10 * HOUR_PX });
    await act(() => store.flush());
    expect(store.getState().events[0]).toMatchObject({ start: "2026-11-07T10:00", end: "2026-11-07T12:00" });
    expect(screen.getByTestId("opened")).toHaveTextContent("null");
    fireEvent.click(screen.getByRole("button", { name: "Event moved" }));
    await act(() => store.flush());
    expect(store.getState().events[0]).toMatchObject({ start: "2026-11-06T09:00", end: "2026-11-06T11:00" });
  });

  it("asks the existing recurrence scope before keyboard movement and can undo a single-occurrence split", async () => {
    const { store } = await setup((store) => store.addEvent({ title: "Daily", start: "2026-11-06T09:00", end: "2026-11-06T10:00", repeat: repeatEvery("daily") }));
    const event = screen.getAllByRole("button", { name: /Daily.*9:00/ })[0]!;
    fireEvent.keyDown(event, { key: "ArrowDown" });
    expect(screen.getByRole("dialog", { name: "Change a repeating event" })).toBeInTheDocument();
    expect(store.getState().events).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await act(() => store.flush());
    expect(store.getState().events.filter((event) => event.deletedAt === null)).toHaveLength(2);
    expect(store.getState().events.find((event) => event.overrideOf)).toMatchObject({ start: "2026-11-06T09:30", end: "2026-11-06T10:30" });
    fireEvent.click(screen.getByRole("button", { name: "Event moved" }));
    await act(() => store.flush());
    expect(store.getState().events.filter((event) => event.deletedAt === null)).toHaveLength(1);
    expect(store.getState().events[0]!.repeat!.skipped).toEqual([]);
  });

  it("keeps subscribed events immovable while allowing standalone copied drafts", async () => {
    const { store } = await setup((store) => {
      const calendar = store.addSubscription("Feed", "c2", "https://example.test/feed.ics");
      store.replaceFeedEvents(calendar.id, [{ title: "Feed event", start: "2026-11-06T09:00", end: "2026-11-06T10:00" }]);
    });
    const event = screen.getByRole("button", { name: /Feed event.*9:00/ });
    const before = store.getState().events;
    fireEvent.pointerDown(event, { button: 0, pointerId: 1, clientX: 20, clientY: 9 * HOUR_PX });
    fireEvent.pointerMove(event, { pointerId: 1, clientX: 120, clientY: 10 * HOUR_PX });
    fireEvent.pointerUp(event, { pointerId: 1 });
    fireEvent.keyDown(event, { key: "ArrowDown" });
    expect(store.getState().events).toEqual(before);
    fireEvent.keyDown(event, { key: "d", ctrlKey: true });
    expect(draft().template.title).toBe("Feed event");
    expect(draft().template).not.toHaveProperty("readOnly");
    expect(store.getState().events).toHaveLength(1);
  });

  it("discards copied content, invocation menus and last-event shortcuts when the store changes", async () => {
    const { rerender, slot } = await setup(seedEvent);
    const event = screen.getByRole("button", { name: /Planning.*9:00/ });
    fireEvent.keyDown(event, { key: "c", ctrlKey: true });
    fireEvent.contextMenu(event);
    const next = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
    await next.ready;
    rerender(<StoreProvider store={next}><UiProvider><Grid /><Probe /></UiProvider></StoreProvider>);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: "d", ctrlKey: true });
    act(() => slot(DAYS[1], 12).focus());
    fireEvent.keyDown(slot(DAYS[1], 12), { key: "v", ctrlKey: true });
    fireEvent.paste(slot(DAYS[1], 12));
    expect(draft()).toBeNull();
    expect(next.getState().events).toHaveLength(0);
  });

  it("clears a pending series move on store change so the new account is not blocked", async () => {
    const { rerender, slot } = await setup((store) => store.addEvent({ title: "Daily", start: "2026-11-06T09:00", end: "2026-11-06T10:00", repeat: repeatEvery("daily") }));
    fireEvent.keyDown(screen.getAllByRole("button", { name: /Daily.*9:00/ })[0]!, { key: "ArrowDown" });
    expect(screen.getByRole("dialog", { name: "Change a repeating event" })).toBeInTheDocument();
    const next = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
    await next.ready;
    rerender(<StoreProvider store={next}><UiProvider><Grid /><Probe /></UiProvider></StoreProvider>);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.pointerDown(slot(), { button: 0, pointerId: 1, clientX: 20, clientY: 9 * HOUR_PX });
    fireEvent.pointerUp(slot(), { pointerId: 1 });
    expect(draft().blocks[0]).toEqual({ start: "2026-11-06T09:00", end: "2026-11-06T09:30" });
  });
});

it("does not duplicate a remembered event from a slot menu", async () => {
  const { slot } = await setup(seedEvent);
  screen.getByRole("button", { name: /Planning/ }).focus();
  fireEvent.keyDown(slot(), { key: "F10", shiftKey: true });
  expect(screen.getByRole("menuitem", { name: /Duplicate/ })).toBeDisabled();
  fireEvent.keyDown(screen.getByRole("menu"), { key: "d", metaKey: true });
  expect(draft()).toBeNull();
});

it("consumes Escape when cancelling selection before Undo", async () => {
  const { slot, store } = await setup(seedEvent, undefined, true);
  fireEvent.keyDown(screen.getByRole("button", { name: /Planning/ }), { key: "ArrowDown" });
  await act(() => store.flush());
  fireEvent.pointerDown(slot(), { button: 0, pointerId: 1, clientX: 20, clientY: 9 * HOUR_PX, ctrlKey: true });
  fireEvent.pointerUp(slot(), { pointerId: 1, ctrlKey: true });
  expect(screen.getByText("Clear selection")).toBeInTheDocument();
  expect(fireEvent.keyDown(document, { key: "Escape" })).toBe(false);
  expect(screen.queryByText("Clear selection")).toBeNull();
  expect(screen.getByRole("button", { name: /Undo/ })).toBeInTheDocument();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("button", { name: /Undo/ })).toBeNull();
});

async function foldedDay() {
  vi.stubEnv("TZ", "America/New_York");
  const date = "2026-11-01";
  const { store, rerender } = await setup(s => s.addEvent({
    title: "Fold", start: date + "T04:10", end: date + "T04:30", zone: "UTC", repeat: repeatEvery("daily"),
  }));
  await store.flush();
  const occurrences = expandEvents(store.getState().events, date, date);
  rerender(<StoreProvider store={store}><UiProvider>
    <TimeGrid days={[date]} occurrences={occurrences} today={date} now={new Date(2026, 10, 1)} mode="day" />
    <PrefsProvider><EventPanel /></PrefsProvider><Probe />
  </UiProvider></StoreProvider>);
  const blocks = screen.getAllByRole("button", { name: /Fold/ });
  expect(blocks).toHaveLength(2);
  return { store, first: blocks[0]!, late: blocks[1]! };
}

it("opens the later source occurrence on a shared viewer date", async () => {
  const { first, late } = await foldedDay();
  fireEvent.click(late);
  expect(screen.getByRole("button", { name: /When/ })).toHaveTextContent("23:10");
  expect(late).toHaveAttribute("aria-current", "true");
  expect(first).not.toHaveAttribute("aria-current");
});

it("drags the later source occurrence on a shared viewer date", async () => {
  const { store, late } = await foldedDay();
  fireEvent.pointerDown(late, { button: 0, pointerId: 1, clientX: 20, clientY: 23 * HOUR_PX });
  fireEvent.pointerMove(late, { pointerId: 1, clientX: 20, clientY: 23.5 * HOUR_PX });
  fireEvent.pointerUp(late, { pointerId: 1 });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await act(() => store.flush());
  expect(store.getState().events.find(e => e.overrideOf)?.start).toBe("2026-11-02T04:40");
});

it("does not ask about a second move while the first is still saving", async () => {
  const { store } = await setup(s => {
    seedEvent(s);
    s.addEvent({ title: "Weekly", start: "2026-11-06T13:00", end: "2026-11-06T14:00", repeat: repeatEvery("weekly") });
  });
  fireEvent.keyDown(screen.getByRole("button", { name: /Planning/ }), { key: "ArrowDown" });
  fireEvent.keyDown(screen.getByRole("button", { name: /Weekly/ }), { key: "ArrowDown" });
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(() => store.flush());
  fireEvent.keyDown(screen.getByRole("button", { name: /Weekly/ }), { key: "ArrowDown" });
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

it("leaves focus in a newer editor after a keyboard move", async () => {
  const { store, container } = await setup(seedEvent);
  const block = screen.getByRole("button", { name: /Planning/ });
  block.focus();
  fireEvent.keyDown(block, { key: "ArrowDown" });
  const input = container.appendChild(document.createElement("input"));
  input.focus();
  await act(() => store.flush());
  await act(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  expect(input).toHaveFocus();
});

it.each([true, false])("focuses a delayed deletion Undo unless focus moved (%s)", async moved => {
  const persistence = new MemoryPersistence();
  const { store, rerender, container } = await setup(seedEvent, persistence);
  rerender(<StoreProvider store={store}><UiProvider><Grid /><PrefsProvider><EventPanel /></PrefsProvider><Toast /></UiProvider></StoreProvider>);
  fireEvent.click(screen.getByRole("button", { name: /Planning/ }));
  fireEvent.click(screen.getByText("Delete"));
  await act(() => store.flush());
  const apply = persistence.apply.bind(persistence);
  let release!: () => void;
  const delay = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(persistence, "apply").mockImplementationOnce(async (...args) => { await delay; return apply(...args); });
  fireEvent.click(screen.getByText("Undo"));
  const input = container.appendChild(document.createElement("input"));
  if (moved) input.focus();
  await act(() => new Promise<void>(resolve => setTimeout(resolve, 180)));
  await act(async () => { release(); await store.flush(); });
  const block = screen.getByRole("button", { name: /Planning/ });
  await act(() => new Promise<void>(resolve => setTimeout(resolve, 0)));
  expect(moved ? input : block).toHaveFocus();
});

it("duplicates the later source occurrence by keyboard and menu", async () => {
  const { late } = await foldedDay();
  fireEvent.keyDown(late, { key: "ContextMenu" });
  fireEvent.keyDown(screen.getByRole("menu"), { key: "d", ctrlKey: true });
  expect(draft().blocks[0].start).toBe("2026-11-01T23:10");
});
