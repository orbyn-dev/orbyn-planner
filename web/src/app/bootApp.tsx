import { StrictMode } from "react";
import type { Root } from "react-dom/client";

import type { Invoke } from "./plannerBridge";
import { App } from "./App";
import { cryptoLoad, ensureRealAuthCrypto } from "../state/crypto";
import { SignInUnavailable } from "../core/account/authCrypto";
import { createAuthServices } from "../state/services/auth";

/** Starts the planner with accounts. Loaded only for the planner's own pages, never for the page behind the deletion email's link. */
export async function bootApp(root: Root): Promise<void> {
  const invoke = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: Invoke } }).__TAURI_INTERNALS__?.invoke;
  const hosted = "__PLANNER_HOSTED__" in window;
  if (invoke) {
    const { openEditor } = await import("./editorTransport");
    const editor = await openEditor(invoke);
    if (editor) {
      window.addEventListener("pagehide", editor.close, { once: true });
      root.render(<StrictMode><App store={editor.store} /></StrictMode>);
      void editor.poll().catch(editor.close);
      return;
    }
  }
  if (hosted) throw new Error("The desktop planner owner is unavailable");
  // Saved accounts and account-entry flows request crypto; a confirmed signed-out launch never imports it.
  const auth = createAuthServices({ ensureCrypto: async () => {
    await ensureRealAuthCrypto();
    if (cryptoLoad.get() === "failed") throw new SignInUnavailable();
  } });
  root.render(
    <StrictMode>
      <App auth={auth} />
    </StrictMode>,
  );
}
