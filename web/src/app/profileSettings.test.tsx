import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { createMemoryKeyStore } from "../data/account/keyStore";
import { LocalStore } from "../data/local/LocalStore";
import { MemoryPersistence } from "../data/local/persistence";
import { createAuthServices } from "../state/services/auth";
import { takeSettingsTarget } from "../state/settingsTarget";
import { App } from "./App";

afterEach(() => { takeSettingsTarget(); });

async function openSettings() {
  window.history.replaceState(null, "", "/settings");
  const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  await store.ready;
  const keys = createMemoryKeyStore();
  await keys.saveSession({
    token: "synthetic-token", accountId: "account-a", deviceId: "device-a", deviceState: "trusted",
    expiresAt: "2099-01-01T00:00:00Z", email: "sam@example.test", name: "Sam",
  });
  const auth = createAuthServices({ keys, ensureCrypto: async () => {}, fetch: async () => { throw new TypeError("offline"); } });
  render(<App store={store} auth={auth} />);
  await screen.findByRole("heading", { name: "Planning", level: 2 });
  await userEvent.click(screen.getByRole("button", { name: "Profile, Sam" }));
  return within(screen.getByRole("dialog", { name: "Profile" }));
}

it("opens Account from the profile while already in Settings and consumes the request once", async () => {
  const profile = await openSettings();
  await userEvent.click(profile.getByRole("button", { name: "Account" }));
  expect(screen.getByRole("heading", { name: "Account", level: 2 })).toBeInTheDocument();
  const tabs = within(screen.getByRole("navigation", { name: "Primary" }));
  await userEvent.click(tabs.getByRole("link", { name: "Today" }));
  await userEvent.click(screen.getByRole("link", { name: "Settings" }));
  expect(await screen.findByRole("heading", { name: "Planning", level: 2 })).toBeInTheDocument();
});

it("remembers the profile's Dim variant when switching back to Dark from Settings", async () => {
  const profile = await openSettings();
  await userEvent.click(profile.getByRole("radio", { name: "Dim" }));
  await userEvent.click(profile.getByRole("radio", { name: "Light" }));
  await userEvent.keyboard("{Escape}");
  await userEvent.click(screen.getByRole("button", { name: "Dark theme, Dark · Dim" }));
  expect(screen.getByRole("menuitemradio", { name: "Dim" })).toBeChecked();
  await userEvent.keyboard("{Escape}");
  await userEvent.click(screen.getByRole("button", { name: "Theme, Light" }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: "Dark" }));
  expect(document.documentElement.dataset.theme).toBe("dim");
});
