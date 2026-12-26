import "@fontsource-variable/geist/wght.css";
import "../styles/tokens.css";
import "../styles/app.css";
import { createRoot } from "react-dom/client";
import { useEffect } from "react";
import { AuthProvider, useAuth } from "../state/account";
import { PrefsProvider } from "../state/prefs";
import type { AuthServices } from "../state/services/auth";
import { AccountSettings, AuthGate } from "../features/account";
import { UiProvider } from "../ui/product/UiProvider";
import { applyChoice, readStoredChoice } from "../ui/theme";
import type { Invoke } from "./plannerBridge";

// The existing account gate owns sign-in, approval and explicit sign-out
// choices. It runs in the owner only, after releasing the previous profile.
function Settings({ eligible }: { eligible: (value: boolean) => void }) {
  const auth = useAuth();
  const trusted = auth?.status === "signedIn" && !auth.keysInMemory && !auth.overlay;
  useEffect(() => {
    eligible(trusted);
    return () => eligible(false);
  }, [eligible, trusted]);
  return <div className="split"><div className="r">
    <div className="ph"><h2>Account</h2></div>
    <div className="pad"><AccountSettings /></div>
  </div></div>;
}

export async function promptAccount(auth: AuthServices, signal: AbortSignal, invoke: Invoke) {
  const windowState = (visible?: boolean) => invoke("planner_bridge", { message: { kind: "account", visible } });
  applyChoice(readStoredChoice());
  const container = document.createElement("div");
  container.id = "root";
  document.body.appendChild(container);
  const root = createRoot(container);
  let trusted = false;
  try {
    root.render(<UiProvider><PrefsProvider><AuthProvider services={auth}>
      <AuthGate><Settings eligible={value => { trusted = value; }} /></AuthGate>
    </AuthProvider></PrefsProvider></UiProvider>);
    await windowState(true);
    while (!signal.aborted && await windowState() === true) {
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    return trusted && !signal.aborted;
  } finally {
    root.unmount();
    container.remove();
    await windowState(false);
  }
}
