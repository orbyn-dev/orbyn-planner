import { bootOwner } from "./ownerRuntime";
import type { Invoke } from "./plannerBridge";

// No React root or editor bootstrap. A browser cannot start this service.
const invoke = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: Invoke } }).__TAURI_INTERNALS__?.invoke;
if (invoke) {
  const lifetime = new AbortController();
  window.addEventListener("pagehide", () => lifetime.abort(), { once: true });
  void bootOwner(invoke, navigator.locks, lifetime.signal).catch(() => undefined);
}
