import { DEFAULT_SIDEBAR_PAGES, MOVABLE_PAGES, type MovablePage } from "../core/navigation";
import type { WeekStart } from "../core/planner/dates";
import type { QuietHours } from "../core/planner/reminderSchedule";
export type { QuietHours } from "../core/planner/reminderSchedule";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

export function readSidebarPages(raw: unknown): readonly MovablePage[] {
  return Array.isArray(raw) ? MOVABLE_PAGES.filter((path) => raw.includes(path)) : DEFAULT_SIDEBAR_PAGES;
}

export interface Prefs {
  sidebarPages: readonly MovablePage[];
  /** The first day of the week in the month view and a 7-day week. */
  weekStart: WeekStart;
  /** Days in the Week view: the whole week, or Monday to Friday (which still shows 7 on a weekend of the current week). */
  weekDays: 5 | 7;
  /** Task reminders as browser notifications. Turned on in Settings · Notifications, never at load. */
  reminders: boolean;
  /** No notification is shown between `from` and `to` (local time, may cross midnight). */
  quiet: QuietHours;
}


export const DEFAULT_QUIET: QuietHours = { enabled: true, from: "22:00", to: "07:00" };
export const DEFAULT_PREFS: Prefs = { sidebarPages: DEFAULT_SIDEBAR_PAGES, weekStart: "mon", weekDays: 7, reminders: false, quiet: DEFAULT_QUIET };

const isTime = (v: unknown): v is string => typeof v === "string" && /^\d{2}:\d{2}$/.test(v);
export const PREFS_KEY = "orbyn-planner.prefs";

export function readPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<Prefs>;
    return {
      sidebarPages: readSidebarPages(raw.sidebarPages),
      weekStart: raw.weekStart === "sun" || raw.weekStart === "sat" ? raw.weekStart : "mon",
      weekDays: raw.weekDays === 5 ? 5 : 7,
      reminders: raw.reminders === true,
      quiet: {
        // Only a saved `false` turns skipping off: earlier versions saved it as the default whenever any setting changed, and those keep no quiet hours.
        enabled: raw.quiet?.enabled !== false,
        from: isTime(raw.quiet?.from) ? raw.quiet.from : DEFAULT_QUIET.from,
        to: isTime(raw.quiet?.to) ? raw.quiet.to : DEFAULT_QUIET.to,
      },
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

interface PrefsApi {
  prefs: Prefs;
  setPrefs: (patch: Partial<Prefs>) => void;
}

const PrefsContext = createContext<PrefsApi | null>(null);

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setState] = useState<Prefs>(readPrefs);
  const setPrefs = useCallback((patch: Partial<Prefs>) => {
    setState((current) => {
      const next = { ...current, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        // Storage can be blocked; the choice then lasts for this visit only.
      }
      return next;
    });
  }, []);
  const value = useMemo(() => ({ prefs, setPrefs }), [prefs, setPrefs]);
  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs(): PrefsApi {
  const api = useContext(PrefsContext);
  if (!api) throw new Error("usePrefs needs a PrefsProvider");
  return api;
}
