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

let request: ShellRequest | null = null;
const listeners = new Set<() => void>();
const notify = () => { listeners.forEach((listener) => listener()); };

/** Pass a fresh object: identity tells two equal requests apart. */
export function requestShell(next: ShellRequest): void {
  request = next;
  notify();
}

export const peekShellRequest = (): ShellRequest | null => request;

/** Only the request that was acted on is cleared, so a newer one is not lost. */
export function consumeShellRequest(expected: ShellRequest): void {
  if (request !== expected) return;
  request = null;
  notify();
}

export function subscribeShellRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
