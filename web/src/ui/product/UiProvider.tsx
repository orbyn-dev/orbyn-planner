import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motionMs } from "../../styles/tokens";
import type { NewEvent } from "../../core/planner/types";

export interface EventBlock {
  start: string;
  end: string;
  allDay?: boolean;
}

export interface NewEventDraft {
  blocks: EventBlock[];
  template?: NewEvent;
}

/** How long a toast stays: four seconds, five when it has Undo; the pointer or focus on it pauses the clock (Planner Designs v54 p-toast-states). */
export const TOAST_MS = 4_000;
export const TOAST_UNDO_MS = 5_000;
/** At most this many toasts show at once; the oldest goes when another comes. */
export const MAX_TOASTS = 3;

export interface ToastState {
  id: number;
  message: string;
  undo?: () => void;
  /** Move focus to Undo when it appears, for a change that took the focused thing away. */
  focusUndo?: boolean;
  /** After Undo, move focus to the row with this id (see lib/focus.ts). */
  focusRowOnUndo?: string;
  /** A second action beside Undo. */
  secondary?: { label: string; run: () => void };
  /** How long it stays, when not the usual four seconds (five with Undo). */
  ms?: number;
  /** What a screen reader hears when it differs from what is shown ("Moved “Title” to Blocked" for "Moved to Blocked"). */
  spoken?: string;
  /** It is on its way out: the exit animation is playing. */
  leaving?: boolean;
}

export interface ToastOptions {
  focusUndo?: boolean;
  focusRowOnUndo?: string;
  secondary?: { label: string; run: () => void };
  /** How long the toast stays, when not the usual four seconds (five with Undo). */
  ms?: number;  /** What a screen reader hears when it differs from what is shown ("Moved “Title” to Blocked" for "Moved to Blocked"). */
  spoken?: string;
}

export interface EventKey {
  id: string;
  /** The viewer date for navigation, and the source date if opened from a known occurrence. */
  date: string;
  sourceDate?: string;
}

interface NewTaskDefaults {
  projectId?: string | null;
  sectionId?: string | null;
  listId?: string;
  due?: string;
}

interface Ui {
  todaySelection: string | null;
  selectToday: (id: string | null) => void;
  taskId: string | null;
  openTask: (id: string) => void;
  closeTask: () => void;
  /** The day whose agenda the narrow month shows in the panel, or null (Planner Designs v70 p-narrow-month-agenda-480). */
  dayKey: string | null;
  openDay: (day: string) => void;
  closeDay: () => void;
  eventKey: EventKey | null;
  eventError: string | null;
  setEventError: (message: string | null) => void;
  openEvent: (id: string, date: string, sourceDate?: string) => void;
  closeEvent: () => void;
  finishEvent: (opened: EventKey | null, next: EventKey | null) => void;
  /** The day a new event starts on, while the New event dialog is open. */
  newEventDate: string | null;
  /** The hour a new event starts at (`HH:00`), when it was started from a time slot. */
  newEventTime: string | null;
  /** The title the New event dialog starts with, when it was opened from Search or add. */
  newEventTitle: string;
  newEventDraft: NewEventDraft | null;
  openNewEvent: (date?: string, time?: string, title?: string) => void;
  openNewEvents: (blocks: EventBlock[], template?: NewEvent) => void;
  closeNewEvent: () => void;
  listId: string | null;
  selectList: (id: string) => void;
  newTaskOpen: boolean;
  /** Where a new task starts out, when opened from a project, list or day. */
  newTaskDefaults: NewTaskDefaults;
  openNewTask: (defaults?: NewTaskDefaults) => void;
  closeNewTask: () => void;
  /** The phone menu sheet (the round button in the Today header). */
  menuOpen: boolean;
  openMenu: () => void;
  closeMenu: () => void;
  searchOpen: boolean;
  searchSaving: boolean;
  setSearch: (status: "open" | "saving" | null) => void;
  openSearch: () => void;
  closeSearch: () => void;
  showToast: (message: string, undo?: () => void, options?: ToastOptions) => void;
  dismissToast: (id: number) => void;
}

const UiContext = createContext<Ui | null>(null);
const ToastContext = createContext<{ toasts: ToastState[]; dismissToast: (id: number) => void } | null>(null);
let toastCounter = 0;

export function UiProvider({ children, initialTaskId = null }: { children: ReactNode; /** Open this task with the panel at first paint (the match kit's panel states). */ initialTaskId?: string | null }) {
  const [todaySelection, selectToday] = useState<string | null>(null);
  const [taskId, setTaskId] = useState<string | null>(initialTaskId);
  const [eventError, setEventError] = useState<string | null>(null);
  const [eventKey, setEventKey] = useState<EventKey | null>(null);
  const [dayKey, setDayKey] = useState<string | null>(null);
  const [newEventDate, setNewEventDate] = useState<string | null>(null);
  const [newEventTime, setNewEventTime] = useState<string | null>(null);
  const [newEventTitle, setNewEventTitle] = useState("");
  const [newEventDraft, setNewEventDraft] = useState<NewEventDraft | null>(null);
  const [listId, setListId] = useState<string | null>(null);
  const [search, setSearch] = useState<"open" | "saving" | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [newTaskDefaults, setNewTaskDefaults] = useState<NewTaskDefaults>({});
  const [toasts, setToasts] = useState<ToastState[]>([]);

  const showToast = useCallback((message: string, undo?: () => void, options?: ToastOptions) => {
    const next: ToastState = { id: ++toastCounter, message, undo, focusUndo: options?.focusUndo, focusRowOnUndo: options?.focusRowOnUndo, secondary: options?.secondary, ms: options?.ms, spoken: options?.spoken };
    setToasts((all) => [...all, next].slice(-MAX_TOASTS));
  }, []);
  // The timers that remove a toast once it has left: all cleared when the provider goes, so none fires after the page is gone.
  const leaving = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = leaving.current;
    return () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    };
  }, []);
  const dismissToast = useCallback((id: number) => {
    // It leaves in about 70 percent of the time it took to arrive, then goes.
    setToasts((all) => all.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    const timer = setTimeout(() => {
      leaving.current.delete(timer);
      setToasts((all) => all.filter((t) => t.id !== id));
    }, motionMs("fast") * 0.7);
    leaving.current.add(timer);
  }, []);

  const value = useMemo<Ui>(
    () => ({
      todaySelection, selectToday,
      taskId,
      // The side panel shows one thing at a time: a task or an event.
      openTask: (id: string) => {
        setEventKey(null);
        setTaskId(id);
      },
      closeTask: () => setTaskId(null),
      // The day agenda stays under a task or an event opened from it, so closing that returns to the agenda.
      dayKey,
      openDay: (day: string) => {
        setTaskId(null);
        setEventKey(null);
        setDayKey(day);
      },
      closeDay: () => setDayKey(null),
      eventKey,
      eventError,
      setEventError,
      openEvent: (id: string, date: string, sourceDate?: string) => {
        setTaskId(null);
        setEventKey(current => current?.id === id && (sourceDate ? current.sourceDate === sourceDate : current.date === date)
          ? current : { id, date, sourceDate });
      },
      closeEvent: () => setEventKey(null),
      finishEvent: (opened, next) => setEventKey(current => current === opened ? next : current),
      newEventDate,
      newEventTime,
      newEventTitle,
      newEventDraft,
      openNewEvent: (date?: string, time?: string, title?: string) => {
        setNewEventDraft(null);
        setNewEventTitle(title ?? "");
        setNewEventTime(time ?? null);
        setNewEventDate(date ?? "");
      },
      openNewEvents: (blocks, template) => {
        if (!blocks.length) return;
        setNewEventDraft({ blocks: blocks.map((block) => ({ ...block })), template: template ? structuredClone(template) : undefined });
        setNewEventTitle(template?.title ?? "");
        setNewEventTime(blocks[0]!.start.slice(11, 16) || null);
        setNewEventDate(blocks[0]!.start.slice(0, 10));
      },
      closeNewEvent: () => { setNewEventDate(null); setNewEventDraft(null); },
      listId,
      selectList: setListId,
      newTaskOpen,
      newTaskDefaults,
      openNewTask: (defaults) => {
        setNewTaskDefaults(defaults ?? {});
        setNewTaskOpen(true);
      },
      closeNewTask: () => setNewTaskOpen(false),
      menuOpen,
      openMenu: () => setMenuOpen(true),
      closeMenu: () => setMenuOpen(false),
      searchOpen: search !== null,
      searchSaving: search === "saving",
      setSearch,
      openSearch: () => setSearch(current => current ?? "open"),
      closeSearch: () => setSearch(current => current === "saving" ? current : null),
      showToast,
      dismissToast,
    }),
    [todaySelection, newTaskDefaults, taskId, eventKey, eventError, dayKey, newEventDate, newEventTime, newEventTitle, newEventDraft, listId, newTaskOpen, search, menuOpen, showToast, dismissToast],
  );
  const toastState = useMemo(() => ({ toasts, dismissToast }), [toasts, dismissToast]);
  return <UiContext.Provider value={value}><ToastContext.Provider value={toastState}>{children}</ToastContext.Provider></UiContext.Provider>;
}

export function useToasts() {
  const value = useContext(ToastContext);
  if (!value) throw new Error("useToasts needs a UiProvider");
  return value;
}

export function useUi(): Ui {
  const ui = useContext(UiContext);
  if (!ui) throw new Error("useUi needs a UiProvider");
  return ui;
}
