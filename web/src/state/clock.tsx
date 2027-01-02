import { createContext, useContext, useEffect, useMemo, useReducer, useRef } from "react";
import { addDays, startOfDay } from "../core/planner/dates";

const ClockContext = createContext<() => Date>(() => new Date());

/** Lets tests and previews pin "now". */
export const ClockProvider = ClockContext.Provider;

export const useClock = () => useContext(ClockContext);

export function useNow(): Date {
  return useClock()();
}

const minuteOf = (at: Date) => Math.floor(at.getTime() / 60_000);

/**
 * "Now" to the minute, the same Date until the minute changes. It is read on every render, and also at local midnight and when the
 * page is looked at again, because timers do not run while a computer sleeps. Neither draws anything while the minute is the same.
 */
export function useMinute(): Date {
  const clock = useClock();
  const minute = minuteOf(clock());
  const drawn = useRef(minute);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    drawn.current = minute;
  });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Every look sets the next midnight again, so a timer that fires a moment early only waits a moment more.
    const look = () => {
      clearTimeout(timer);
      const at = clock();
      if (minuteOf(at) !== drawn.current) redraw();
      // The outer startOfDay is for days that begin at 01:00, where the clocks change at midnight.
      timer = setTimeout(look, startOfDay(addDays(startOfDay(at), 1)).getTime() - at.getTime());
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") look();
    };
    look();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", look);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", look);
    };
  }, [clock]);
  return useMemo(() => new Date(minute * 60_000), [minute]);
}
