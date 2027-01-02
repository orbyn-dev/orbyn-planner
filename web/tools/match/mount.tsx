// DEVELOPMENT AND TESTS ONLY (see fixture.ts).
import { StrictMode } from "react";
import type { Root } from "react-dom/client";
import { App } from "../../src/app/App";
import { ClockProvider } from "../../src/state/clock";
import { applyChoice, type Theme } from "../../src/ui/theme";
import { LocalStore } from "../../src/data/local/LocalStore";
import { MemoryPersistence } from "../../src/data/local/persistence";
import type { AuthServices } from "../../src/state/services/auth";
import { pretendAccount, signedOutAccount } from "./account";
import { changedKey, readKey } from "../../src/state/protectionNotice";
import { reminderTime } from "../../src/core/planner/reminderSchedule";
import { ACCOUNT, PINNED_NOW, seed, type Scenario } from "./fixture";
import { deletedAccount } from "../../src/data/account/deletedAccount";
import { plannerFor } from "../../src/data/local/planners";
import { AuthProvider } from "../../src/state/account";
import { PROGRESS_NOW, progressData } from "./progress";
import { dayPlanKey } from "../../src/state/dayPlanStorage";
import { engineeringKey } from "../../src/state/engineeringStorage";
import { StartOver } from "../../src/features/account";

export interface MatchOptions {
  scenario: Scenario;
  route: string;
  theme: Theme;
  /** An ISO time to pin instead of the fixture's, for a frame drawn at another time of day. */
  now?: string;
  /** Draw the planner signed in to the pretend account (the default); false is the planner of this device alone. */
  account?: boolean | "out";
  /** Draw the planner while it is still opening (a store that is not ready), for the loading frames. */
  loading?: boolean;
  /** Open this task's panel at first paint: a task title in the scenario, or "missing" for the task-panel error state. */
  task?: string;
  /** Make storage fail to open, for the Today persistence-error state. */
  persist?: string;
  /** Seed a pending account-protection change (Notifications frames). */
  protection?: boolean;
  /** Mark this task's due reminder read before the page opens (Notifications frames). */
  readReminder?: string;
  /** Browser notification permission for the Notifications settings frames. */
  permission?: "granted" | "denied" | "default";
  /** Show the deleted-account screen for the signed-in account (nf-auth-deleted-account). */
  deleted?: boolean;
  /** False keeps the protection setting verified without marking it as a pending change (Privacy frames). */
  pendingProtection?: boolean;
  /** Seed the device-only planner before paint, for the device-data offer (nf-auth-device-data-offer). */
  deviceData?: Scenario;
  /** Render a shipped auth component that needs an auth state the app cannot reach in one page load (nf-auth-start-over). */
  preview?: "start-over";
  /** Progress only: "closed" answers as if Engineering is not running, "none" leaves it unconnected. */
  engineering?: string;
}

const pinnedFor = (scenario: Scenario) => scenario === "progress" ? PROGRESS_NOW : PINNED_NOW;

/** An in-memory planner with one scenario seeded and every change acknowledged, so the screen shows a settled planner. Nothing is stored or sent. */
export async function seededStore(scenario: Scenario, pinned: string = pinnedFor(scenario), persistFail = false): Promise<LocalStore> {
  let n = 0;
  const memory = new MemoryPersistence();
  const store = new LocalStore({
    persistence: persistFail
      ? { durable: true, setHandlers: () => undefined, load: () => Promise.reject(new Error("The planner could not be opened on this device.")), read: (r) => memory.read(r), acknowledge: (s) => memory.acknowledge(s), apply: (b) => memory.apply(b) }
      : memory,
    broadcast: false,
    now: () => new Date(pinned),
    // UUID-shaped, because tags are only kept for ids of that form.
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    onReload: () => undefined,
  });
  await store.ready;
  if (persistFail) return store;
  seed(store, scenario);
  await store.acknowledge(store.getState().outbox.map((e) => ({ type: e.type, id: e.id, idempotencyKey: e.idempotencyKey })));
  return store;
}

/** Renders the planner (no accounts, no engine) on a seeded store at the pinned time. */
export async function mountMatch(root: Root, { scenario, route, theme, now = pinnedFor(scenario), account = true, loading = false, task, persist, protection = false, readReminder, permission, deleted = false, deviceData, pendingProtection, preview, engineering }: MatchOptions): Promise<void> {
  // A device sample is written to this address's real device planner, so the made-up day may not be one or sit beside one.
  if (deviceData === "progress" || (scenario === "progress" && (deviceData || account !== true))) {
    throw new Error("The progress scenario runs only in memory, with the pretend account");
  }
  const seeded = await seededStore(scenario, now, persist === "fail");
  const openTaskId = task === undefined ? null : task === "missing" ? "missing-task" : (seeded.getState().tasks.find((t) => t.title === task)?.id ?? "missing-task");
  // A loading frame shows the planner before its data is here: the same store, reporting that it is not ready (one object, so React sees a stable snapshot).
  const notReady = { ...seeded.getState(), ready: false, events: [], tasks: [] };
  const store = loading ? Object.assign(Object.create(seeded) as LocalStore, { getState: () => notReady }) : seeded;
  // The match runner's steps can change the store (a task deleted on "another device") through this.
  (window as unknown as { __match: unknown }).__match = store;
  let auth: AuthServices | undefined;
  if (account === "out") {
    const out = signedOutAccount();
    auth = out.services;
    // A frame's steps set the pretend engine up through this (an invite code, a refused call, a held request).
    (window as unknown as { __matchEngine: unknown }).__matchEngine = out.controls;
  } else if (account) auth = await pretendAccount({ protection });
  let accountId: string | undefined;
  const session = auth && account !== "out" ? auth.tokens.getSession() : undefined;
  let fixed: LocalStore | undefined = store;
  if (deviceData && session) {
    // The device-only planner the offer offers to bring along, and the account's own planner with the frame's sample behind it.
    const device = plannerFor(null);
    await device.ready;
    seed(device, deviceData);
    await device.flush();
    const accountStore = plannerFor(session.accountId);
    await accountStore.ready;
    seed(accountStore, scenario);
    await accountStore.flush();
    fixed = undefined;
  }
  if (auth && account !== "out") {
    accountId = session?.accountId;
    if (accountId && protection && pendingProtection !== false) {
      // The match account holds one verified protection setting; mark it changed so the Notifications sample draws the Account row.
      localStorage.setItem(changedKey(accountId), JSON.stringify({ seq: 1 }));
    }
    if (accountId && readReminder) {
      const found = seeded.getState().tasks.find((t) => t.title === readReminder);
      const at = found ? reminderTime(found) : null;
      if (found && at) localStorage.setItem(readKey(accountId), JSON.stringify([`reminder:${found.id}|${at.getTime()}`]));
    }
  }
  if (scenario === "progress") {
    if (!accountId) throw new Error("The pretend account is not signed in");
    const data = progressData(seeded);
    localStorage.setItem(dayPlanKey(accountId), JSON.stringify(data.days));
    if (engineering === "none") localStorage.removeItem(engineeringKey(accountId));
    else localStorage.setItem(engineeringKey(accountId), JSON.stringify(data.engineering));
    // Progress reads Engineering only in the desktop app. This stands in for its shell and answers from the sample.
    Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      transformCallback: () => 0,
      invoke: async (command: string) => {
        if (command === "planner_bridge") return false; // no connector mailbox
        if (command !== "engineering_snapshot") return null;
        if (engineering === "closed") throw "closed";
        return data.engineering.snapshot;
      },
    } });
  }
  if (deleted) {
    deletedAccount.set({ accountId: session?.accountId ?? "00000000-0000-4000-8000-0000000000a1", email: ACCOUNT.email, deletedAt: "2026-11-14T00:00:00.000Z", phase: "choose", hadCopy: true, file: null });
  }
  if (permission) {
    // A browser permission for the Notifications settings frames: the page reads Notification.permission only.
    Object.defineProperty(Notification, "permission", { configurable: true, get: () => permission });
  }
  applyChoice(theme);
  window.history.replaceState(null, "", route);
  if (preview === "start-over" && auth) {
    // The keys-lost branch of sign-up: shown with its own public page, since the app cannot be made to lose keys in one load.
    root.render(
      <StrictMode>
        <ClockProvider value={() => new Date(now)}>
          <AuthProvider services={auth}>
            <main className="public-page" id="content" tabIndex={-1}>
              <StartOver email="sam@example.test" onBackToSignIn={() => undefined} />
            </main>
          </AuthProvider>
        </ClockProvider>
      </StrictMode>,
    );
    return;
  }
  root.render(
    <StrictMode>
      <ClockProvider value={() => new Date(now)}>
        <App store={fixed} auth={auth} initialTaskId={openTaskId} />
      </ClockProvider>
    </StrictMode>,
  );
}