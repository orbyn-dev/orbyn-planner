/** What a shortcut asks a page to do, whether or not that page is already open. The page that owns the kind acts on it and consumes it. */
export type ShellRequest =
  | { readonly kind: "tasks-view"; readonly view: "list" | "board" }
  | { readonly kind: "calendar-view"; readonly view: "month" | "week" | "day" | "agenda" }
  | { readonly kind: "calendar-today" }
  | { readonly kind: "projects-show"; readonly show: "active" | "done" }
  | { readonly kind: "new-project" }
  | { readonly kind: "new-list" }
  | { readonly kind: "rename-list"; readonly id: string }
  | { readonly kind: "rename-calendar"; readonly id: string };

export interface CalendarDayRequest { day: string }

// A sidebar day and a shell action share one slot, even before the route mounts.
let request: ShellRequest | CalendarDayRequest | null = null;
const listeners = new Set<() => void>();
const notify = () => { listeners.forEach((listener) => listener()); };

/** Pass a fresh object: identity tells two equal requests apart. */
export function requestShell(next: ShellRequest): void {
  request = next;
  notify();
}

export const peekShellRequest = (): ShellRequest | null => request && "kind" in request ? request : null;

export function requestCalendarDay(day: string): void {
  request = { day };
  notify();
}

export const peekCalendarDay = (): CalendarDayRequest | null => request && "day" in request ? request : null;

/** Only the request that was acted on is cleared, so a newer one is not lost. */
function consume(expected: ShellRequest | CalendarDayRequest): void {
  if (request !== expected) return;
  request = null;
  notify();
}

export function subscribeShellRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const consumeShellRequest = (expected: ShellRequest) => consume(expected);
export const consumeCalendarDay = (expected: CalendarDayRequest) => consume(expected);

const destinations: Record<ShellRequest["kind"], string> = {
  "tasks-view": "/tasks",
  "calendar-view": "/calendar",
  "calendar-today": "/calendar",
  "projects-show": "/projects",
  "new-project": "/projects",
  "new-list": "/lists",
  "rename-list": "/lists",
  "rename-calendar": "/settings",
};

export function discardRequestsOutside(path: string): void {
  if (!request) return;
  const destination = "day" in request ? "/calendar" : destinations[request.kind];
  if (path !== destination) consume(request);
}
