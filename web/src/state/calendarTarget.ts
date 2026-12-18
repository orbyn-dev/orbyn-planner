/** The day Calendar shows next: the sidebar's month asks for it here, whether or not Calendar is already open. */
export interface CalendarDayRequest { day: string }

let request: CalendarDayRequest | null = null;
const listeners = new Set<() => void>();
const notify = () => { listeners.forEach((listener) => listener()); };

export function requestCalendarDay(day: string): void {
  request = { day };
  notify();
}

export const peekCalendarDay = (): CalendarDayRequest | null => request;

/** Only the request that was acted on is cleared, so a newer one is not lost. */
export function consumeCalendarDay(expected: CalendarDayRequest): void {
  if (request !== expected) return;
  request = null;
  notify();
}

export function subscribeCalendarDay(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
