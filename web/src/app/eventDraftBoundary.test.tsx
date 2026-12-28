import type { ReactNode } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { LocalStore } from "../data/local/LocalStore";
import { MemoryPersistence } from "../data/local/persistence";
import { ClockProvider } from "../state/clock";
import { App } from "./App";

const identity = vi.hoisted(() => ({ status: "signedIn" as "signedIn" | "landing", accountId: "account-a" }));
vi.mock("../state/account", () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  usePlannerAccountId: () => identity.status === "signedIn" ? identity.accountId : null,
  useAuth: () => ({ status: identity.status, session: identity.status === "signedIn" ? { accountId: identity.accountId, email: identity.accountId + "@example.com", deviceId: "test-device", deviceState: "trusted" } : null, overlay: null, services: null }),
}));
// Control only the auth gate's visibility. App's real ReadyPlannerStores, keyed
// providers, Shell and event dialog retain their actual mounting lifecycle.
vi.mock("../features/account", async (original) => ({
  ...await original<typeof import("../features/account")>(),
  AuthGate: ({ children }: { children: ReactNode }) => identity.status === "signedIn" ? children : <p>Signed out test gate</p>,
  DeviceDataOffer: () => null,
  MemoryOnlyGuard: () => null,
  DeletionBanner: () => null,
}));
vi.mock("../features/firstRun", () => ({ FirstRun: () => null, useFirstRun: () => ({ active: false, finish: () => undefined }) }));
vi.mock("../features/today", async () => {
  const { useUi } = await import("../ui/product/UiProvider");
  return { TodayPage: function DraftLauncher() {
    const ui = useUi();
    return <button onClick={() => ui.openNewEvents([{ start: "2026-11-16T09:00", end: "2026-11-16T10:00" }], {
      title: `Draft for ${identity.accountId}`, start: "2026-11-16T09:00", end: "2026-11-16T10:00", notes: `Description for ${identity.accountId}`, profile: `Profile for ${identity.accountId}`, people: [{ email: `${identity.accountId}@example.com`, response: "none" }], place: `Place for ${identity.accountId}`, reminder: 15,
    })}>Open account draft</button>;
  } };
});

it.each(["signed-out", "direct"])("discards a draft across a %s account transition", async (transition) => {
  const first = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  const second = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  await Promise.all([first.ready, second.ready]);
  window.history.replaceState(null, "", "/today");
  const view = (store: LocalStore) => <ClockProvider value={() => new Date(2026, 10, 16, 9)}><App store={store} /></ClockProvider>;
  identity.status = "signedIn";
  identity.accountId = "account-a";
  const rendered = render(view(first));
  try {
    await userEvent.click(await screen.findByRole("button", { name: "Open account draft" }));
    expect(screen.getByLabelText("Title")).toHaveValue("Draft for account-a");
    expect(screen.getByLabelText(/^Description/)).toHaveValue("Description for account-a");
    if (transition === "signed-out") {
      identity.status = "landing";
      rendered.rerender(view(first));
      expect(screen.getByText("Signed out test gate")).toBeInTheDocument();
      expect(screen.queryByRole("dialog", { name: "New event" })).not.toBeInTheDocument();
    }
    identity.status = "signedIn";
    identity.accountId = "account-b";
    rendered.rerender(view(second));
    expect(await screen.findByRole("button", { name: "Open account draft" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "New event" })).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue(/account-a/)).not.toBeInTheDocument();
    expect(first.getState().events).toHaveLength(0);
    expect(second.getState().events).toHaveLength(0);
    // Legitimate control: B can open and save its own draft after the boundary.
    await userEvent.click(screen.getByRole("button", { name: "Open account draft" }));
    const dialog = screen.getByRole("dialog", { name: "New event" });
    expect(within(dialog).getByLabelText("Title")).toHaveValue("Draft for account-b");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add event" }));
    expect(second.getState().events).toEqual([expect.objectContaining({ title: "Draft for account-b", notes: "Description for account-b", profile: "Profile for account-b", people: [{ email: "account-b@example.com", response: "none" }], place: "Place for account-b", reminder: 15 })]);
    expect(first.getState().events).toHaveLength(0);
  } finally {
    rendered.unmount();
    first.close(); second.close();
  }
});
