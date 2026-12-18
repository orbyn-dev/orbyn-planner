import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { addWall, wallMinutes } from "../../core/planner/wall";
import { parseDue } from "../../core/planner/dates";
import { instantToWall, wallToLocal } from "../../core/planner/zones";
import { CannotMoveSeries, editOccurrence, undoableEvents, type Scope } from "../../core/planner/eventScope";
import type { Occurrence } from "../../core/planner/occurrences";
import type { NewEvent, PlannerStore } from "../../core/planner/types";
import { useStore } from "../../state/store";
import { HOUR_PX } from "../../styles/tokens";
import { useUi, type EventBlock } from "../../ui/product/UiProvider";
import { dialogBackgroundLocked } from "../../ui/primitives/useDialog";
import { EventScopeDialog } from "./EventScopeDialog";
import { CalendarContextMenu, type BookingAction } from "./CalendarContextMenu";
import { paintCells, pasteBlock, selectedBlocks, shortcutAllowed, slotKey, slotTime, snapMinute, snapshotOccurrence, type BookingSlot } from "./bookingGestures";
import "./booking.css";

type Gesture = {
  pointer: number; anchor: BookingSlot; x: number; y: number;
} & ({ kind: "select"; base: Set<string>; add: boolean } | { kind: "move"; occ: Occurrence; offset: number; moved: boolean; block: EventBlock });
interface Menu { x: number; y: number; source: NewEvent | null; target: BookingSlot; anchor: HTMLElement; store: PlannerStore }
interface Move { occ: Occurrence; block: EventBlock; store: PlannerStore; keyboard: boolean }

/** Calendar-only transient state. Clipboard content never reaches the system clipboard or survives a store change/unmount. */
export function useBookingGestures(days: string[], occurrences: Occurrence[]) {
  const ui = useUi();
  const store = useStore();
  const root = useRef<HTMLDivElement>(null);
  const attachRoot = useCallback((element: HTMLDivElement | null) => { root.current = element; }, []);
  const gesture = useRef<Gesture | null>(null);
  const cells = useRef(new Set<string>());
  const collecting = useRef(false);
  const pasteTarget = useRef<BookingSlot | null>(null);
  const [clipboard, setClipboard] = useState<{ store: PlannerStore; template: NewEvent } | null>(null);
  const lastSource = useRef<{ store: PlannerStore; template: NewEvent } | null>(null);
  const suppressClick = useRef(false);
  const [selection, setSelection] = useState<EventBlock[]>([]);
  const [preview, setPreview] = useState<EventBlock | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [move, setMove] = useState<Move | null>(null);
  const [keyboardFocus, setKeyboardFocus] = useState<{ store: PlannerStore; daysKey: string; id: string; date: string } | null>(null);
  const owner = useRef(store);
  const daysKey = days.join(",");
  const [lifetime, setLifetime] = useState({ store, daysKey });
  if (lifetime.store !== store || lifetime.daysKey !== daysKey) {
    setLifetime({ store, daysKey });
    setSelection([]);
    setPreview(null);
    setMenu(null);
    setMove(null);
    setKeyboardFocus(null);
    if (lifetime.store !== store) setClipboard(null);
  }
  useLayoutEffect(() => {
    const active = gesture.current;
    gesture.current = null;
    if (active && root.current?.hasPointerCapture?.(active.pointer)) root.current.releasePointerCapture(active.pointer);
    cells.current = new Set();
    collecting.current = false;
    pasteTarget.current = null;
    suppressClick.current = false;
    if (owner.current !== store) {
      lastSource.current = null;
      owner.current = store;
    }
  }, [store, daysKey]);

  useEffect(() => {
    if (!keyboardFocus || keyboardFocus.store !== store || keyboardFocus.daysKey !== daysKey) return;
    let focusFrame = 0;
    // Wait for the destination's occurrence list and dialog cleanup, then reveal virtualized rows before focusing.
    const revealFrame = requestAnimationFrame(() => {
      document.dispatchEvent(new CustomEvent("planner:reveal-row", { detail: keyboardFocus.id }));
      focusFrame = requestAnimationFrame(() => {
        const target = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-row-id][data-event-date]") ?? [])
          .find((element) => element.dataset.rowId === keyboardFocus.id && element.dataset.eventDate === keyboardFocus.date);
        target?.focus();
        setKeyboardFocus(null);
      });
    });
    return () => { cancelAnimationFrame(revealFrame); cancelAnimationFrame(focusFrame); };
  }, [keyboardFocus, store, daysKey]);

  const blocked = () => dialogBackgroundLocked() || ui.newEventDate !== null || !!move;
  const cancel = () => {
    gesture.current = null;
    cells.current = new Set();
    collecting.current = false;
    setSelection([]);
    setPreview(null);
  };
  const openSelection = () => {
    const blocks = selectedBlocks(cells.current);
    cancel();
    if (blocks.length && !blocked()) ui.openNewEvents(blocks);
  };
  const closeMenu = (restore: boolean) => {
    if (restore && menu?.anchor.isConnected) menu.anchor.focus();
    setMenu(null);
  };
  const copy = (template: NewEvent) => {
    setClipboard({ store, template: { ...template, people: template.people?.map((person) => ({ ...person })) } });
    ui.showToast(`Copied “${template.title}”`);
  };
  const paste = (target: BookingSlot | null) => {
    const copied = clipboard;
    if (!target || copied?.store !== store) return;
    ui.openNewEvents([pasteBlock(copied.template, target)], copied.template);
  };
  const duplicate = (template: NewEvent) => ui.openNewEvents([{ start: template.start, end: template.end, allDay: template.allDay }], template);
  const actOnMenu = (action: BookingAction) => {
    if (!menu || menu.store !== store) return;
    // Capture both the source and the destination before focus/menus change.
    const { source, target } = menu;
    closeMenu(true);
    if (action === "copy" && source) copy(source);
    if (action === "paste") paste(target);
    if (action === "duplicate" && source) duplicate(source);
  };

  const saving = useRef(false);
  const saveMove = async (pending: Move, scope: Scope) => {
    if (saving.current) return;
    const current = store.getState().events.find((event) => event.id === pending.occ.event.id);
    if (pending.store !== store || !current || current.deletedAt !== null || current.readOnly || current.start !== pending.occ.event.start || current.end !== pending.occ.event.end || current.zone !== pending.occ.event.zone || current.allDay !== pending.occ.event.allDay || JSON.stringify(current.repeat) !== JSON.stringify(pending.occ.event.repeat)) {
      setMove(null);
      ui.showToast("This event changed. Open it again before moving it.");
      return;
    }
    try {
      const ownWall = (wall: string) => current.zone && !current.allDay ? instantToWall(current.zone, parseDue(wall).date) : wall;
      const start = ownWall(pending.block.start), end = ownWall(pending.block.end);
      const beforeStart = ownWall(pending.occ.start), beforeEnd = ownWall(pending.occ.end);
      if (start === null || end === null || beforeStart === null || beforeEnd === null) throw new Error("Event time zone is unavailable");
      // A wall time cannot encode both sides of a repeated hour. Never persist a
      // reversed range or a different instant from the destination that was shown.
      if (current.zone && !current.allDay && (end <= start || wallToLocal(current.zone, start) !== pending.block.start || wallToLocal(current.zone, end) !== pending.block.end)) {
        throw new Error("Event time cannot be represented in this zone");
      }
      const occurrence = { ...pending.occ, event: current, start: beforeStart, end: beforeEnd, date: beforeStart.slice(0, 10) };
      saving.current = true;
      const { result, undo } = await undoableEvents(store, (events) => editOccurrence(events, occurrence, scope, { start, end }));
      setMove(null);
      if (pending.keyboard) setKeyboardFocus({ store, daysKey, id: result?.id ?? current.id, date: pending.block.start.slice(0, 10) });
      ui.showToast("Event moved", async () => {
        try { if (!await undo()) ui.showToast("This event changed. Open it again before moving it."); }
        catch { ui.showToast("Couldn’t undo that move."); }
      });
    } catch (error) {
      setMove(null);
      ui.showToast(error instanceof CannotMoveSeries ? error.message : "Couldn’t move that event.");
    } finally { saving.current = false; }
  };
  const requestMove = (occ: Occurrence, block: EventBlock, keyboard = false) => {
    if (occ.event.readOnly || (occ.start === block.start && occ.end === block.end)) return;
    const pending = { occ, block, store, keyboard };
    if (occ.event.repeat) setMove(pending); else saveMove(pending, "this");
  };

  const eventFrom = (target: Element): Occurrence | undefined => {
    const node = target.closest<HTMLElement>("[data-event-date][data-row-id]");
    return node ? occurrences.find((occ) => occ.event.id === node.dataset.rowId && occ.date === node.dataset.eventDate) : undefined;
  };
  const slotFrom = (target: Element): BookingSlot | null => {
    const node = target.closest<HTMLElement>("[data-slot]");
    if (!node?.dataset.slot) return null;
    const [day, hour] = node.dataset.slot.split("T");
    return { day: day!, minute: Number(hour) * 60 };
  };
  const hit = (x: number, y: number): BookingSlot | null => {
    const columns = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-day]") ?? []);
    const column = columns.find((el) => { const rect = el.getBoundingClientRect(); return rect.width > 0 && x >= rect.left && x < rect.right; });
    if (!column) return null;
    const rect = column.getBoundingClientRect();
    if (y < rect.top || y > rect.bottom) return null;
    return { day: column.dataset.day!, minute: snapMinute((y - rect.top) * 60 / HOUR_PX) };
  };
  const remember = (occ: Occurrence) => { lastSource.current = { store, template: snapshotOccurrence(occ) }; };
  const showMenu = (event: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>, occ?: Occurrence, slot?: BookingSlot) => {
    if (blocked() || !shortcutAllowed({ target: event.target, isComposing: false, altKey: event.altKey })) return;
    const anchor = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-event-date], [data-slot]") : null;
    if (!anchor) return;
    const pointer = "clientX" in event && (event.clientX !== 0 || event.clientY !== 0);
    const rect = anchor.getBoundingClientRect();
    const target = (pointer ? hit(event.clientX, event.clientY) : null) ?? slot ?? (occ ? { day: occ.start.slice(0, 10), minute: occ.allDay ? 0 : snapMinute(wallMinutes(occ.start) - wallMinutes(occ.start.slice(0, 10))) } : null);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
    if (occ) remember(occ);
    pasteTarget.current = target;
    setMenu({ x: pointer ? event.clientX : rect.left, y: pointer ? event.clientY : rect.top, source: occ ? snapshotOccurrence(occ) : null, target, anchor, store });
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    // Touch keeps the calendar's native vertical pan and ordinary tap behavior.
    if (event.pointerType === "touch" || event.button !== 0 || blocked() || event.altKey || !(event.target instanceof Element)) return;
    const occ = eventFrom(event.target);
    const slot = hit(event.clientX, event.clientY) ?? slotFrom(event.target);
    if (!slot || (!occ && !event.target.closest("[data-slot]"))) return;
    setMenu(null);
    suppressClick.current = false;
    const start = { pointer: event.pointerId, anchor: slot, x: event.clientX, y: event.clientY };
    if (occ) {
      remember(occ);
      if (occ.event.readOnly || occ.allDay) return;
      gesture.current = { ...start, kind: "move", occ, moved: false, offset: wallMinutes(slotTime(slot)) - wallMinutes(occ.start), block: { start: occ.start, end: occ.end } };
    } else {
      const multi = event.ctrlKey || event.metaKey;
      collecting.current = multi;
      const base = multi ? new Set(cells.current) : new Set<string>();
      const add = !base.has(slotKey(slot));
      gesture.current = { ...start, kind: "select", base, add };
      cells.current = paintCells(base, slot, slot, days, add);
      setSelection(selectedBlocks(cells.current));
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
    // Focus makes keyboard follow-up operate on this occurrence/slot, while preventing the browser's native text drag.
    event.target.closest<HTMLElement>("[data-event-date], [data-slot]")?.focus();
    event.preventDefault();
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const slot = hit(event.clientX, event.clientY);
    if (!slot) return;
    if (!gesture.current) { if (!blocked()) pasteTarget.current = slot; return; }
    const active = gesture.current;
    if (active.pointer !== event.pointerId) return;
    if (active.kind === "select") {
      cells.current = paintCells(active.base, active.anchor, slot, days, active.add);
      setSelection(selectedBlocks(cells.current));
    } else if (active.moved || Math.hypot(event.clientX - active.x, event.clientY - active.y) >= 5) {
      active.moved = true;
      const start = addWall(slotTime(slot), 0, -active.offset);
      active.block = { start, end: addWall(start, 0, wallMinutes(active.occ.end) - wallMinutes(active.occ.start)) };
      setPreview(active.block);
    }
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId) return;
    gesture.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setPreview(null);
    if (active.kind === "select") {
      suppressClick.current = true;
      collecting.current = event.ctrlKey || event.metaKey;
      if (!collecting.current) openSelection();
    } else if (active.moved) {
      suppressClick.current = true;
      requestMove(active.occ, active.block);
    } else {
      suppressClick.current = true;
      ui.openEvent(active.occ.event.id, active.occ.date);
    }
  };
  const onClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (suppressClick.current) { suppressClick.current = false; event.preventDefault(); event.stopPropagation(); }
  };

  useEffect(() => {
    const nativeClipboard = (event: ClipboardEvent) => {
      // Tauri's native Edit menu may dispatch DOM copy/paste instead of a browser keydown.
      // Handle our local snapshot only; never read or write clipboardData.
      if (event.defaultPrevented || !shortcutAllowed({ target: event.target, altKey: false, isComposing: false }) || blocked()) return;
      if (event.type === "copy" && document.getSelection()?.isCollapsed === false) return;
      const focused = document.activeElement instanceof Element ? eventFrom(document.activeElement) : undefined;
      const source = menu?.store === store ? menu.source : focused ? snapshotOccurrence(focused) : lastSource.current?.store === store ? lastSource.current.template : null;
      if (event.type === "copy" && source) { event.preventDefault(); closeMenu(true); copy(source); }
      if (event.type === "paste" && clipboard?.store === store && pasteTarget.current) { event.preventDefault(); closeMenu(true); paste(menu?.store === store ? menu.target : pasteTarget.current); }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !shortcutAllowed(event) || blocked()) return;
      if (event.key === "Escape") { cancel(); closeMenu(true); return; }
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.repeat) return;
      const key = event.key.toLowerCase();
      if (!["c", "v", "d"].includes(key) || (key === "c" && document.getSelection()?.isCollapsed === false)) return;
      const focused = event.target instanceof Element ? eventFrom(event.target) : undefined;
      const source = (menu?.store === store ? menu.source : null) ?? (focused ? snapshotOccurrence(focused) : lastSource.current?.store === store ? lastSource.current.template : null);
      if (key === "v" ? clipboard?.store !== store || !pasteTarget.current : !source) return;
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      if (key === "c" && source) copy(source);
      if (key === "d" && source) duplicate(source);
      if (key === "v") paste(menu?.store === store ? menu.target : pasteTarget.current);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if ((event.key !== "Control" && event.key !== "Meta") || event.ctrlKey || event.metaKey) return;
      if (collecting.current) {
        collecting.current = false;
        if (!gesture.current && shortcutAllowed(event) && !blocked()) openSelection();
      }
    };
    const onBlur = () => { cancel(); setMenu(null); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("keyup", onKeyUp);
    document.addEventListener("copy", nativeClipboard);
    document.addEventListener("paste", nativeClipboard);
    window.addEventListener("blur", onBlur);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("keyup", onKeyUp); document.removeEventListener("copy", nativeClipboard); document.removeEventListener("paste", nativeClipboard); window.removeEventListener("blur", onBlur); };
  });

  const onEventKey = (event: ReactKeyboardEvent<HTMLElement>, occ: Occurrence) => {
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) { showMenu(event, occ); return; }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing || blocked() || occ.event.readOnly) return;
    const delta = { ArrowUp: [0, -30], ArrowDown: [0, 30], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
    if (!delta) return;
    event.preventDefault();
    requestMove(occ, { start: addWall(occ.start, delta[0]!, occ.allDay ? 0 : delta[1]!), end: addWall(occ.end, delta[0]!, occ.allDay ? 0 : delta[1]!) }, true);
  };

  return {
    attachRoot, selection, preview, cancel,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => { if (gesture.current?.pointer === event.pointerId) { suppressClick.current = true; cancel(); } }, onLostPointerCapture: (event: ReactPointerEvent<HTMLDivElement>) => { if (gesture.current?.pointer === event.pointerId) cancel(); }, onClickCapture: onClick },
    focusSlot: (slot: BookingSlot) => { pasteTarget.current = slot; },
    focusEvent: remember,
    onEventKey,
    contextEvent: (event: ReactMouseEvent<HTMLElement>, occ: Occurrence) => showMenu(event, occ),
    contextSlot: (event: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>, slot: BookingSlot) => showMenu(event, undefined, slot),
    overlays: <>
      {menu?.store === store && <CalendarContextMenu x={menu.x} y={menu.y} label={menu.source?.title ?? slotTime(menu.target).replace("T", " · ")} event={!!menu.source} canPaste={clipboard?.store === store} onAction={actOnMenu} onClose={closeMenu} />}
      {move?.store === store && <EventScopeDialog mode="save" event={move.occ.event} date={move.occ.date} onCancel={() => setMove(null)} onChoose={(scope) => saveMove(move, scope)} />}
    </>,
  };
}
