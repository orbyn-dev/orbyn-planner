import { StrictMode } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { App } from "../../app/App";
import { LocalStore } from "../../data/local/LocalStore";
import { MemoryPersistence } from "../../data/local/persistence";
import { consumeSettingsTarget, peekSettingsTarget, setSettingsTarget, takeSettingsTarget } from "../../state/settingsTarget";

it("opens the requested settings category when React retries a StrictMode mount", async () => {
  window.history.replaceState(null, "", "/settings");
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
  const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  await store.ready;
  setSettingsTarget("Account");
  render(<StrictMode><App store={store} /></StrictMode>);
  expect(await screen.findByRole("heading", { name: "Account", level: 2 })).toBeInTheDocument();
});

it("does not consume a newer request for the same category", () => {
  setSettingsTarget("Account");
  const earlier = peekSettingsTarget();
  setSettingsTarget("Account");
  consumeSettingsTarget(earlier);
  expect(takeSettingsTarget()).toBe("Account");
});

it("shows the eight settings categories with their icons and opens each category", async () => {
  window.history.replaceState(null, "", "/settings");
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
  const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  await store.ready;
  render(<App store={store} />);
  expect(await screen.findByRole("heading", { name: "Planning", level: 2 })).toBeInTheDocument();
  for (const name of ["Account", "Planning", "Assistant", "Notifications", "Connected apps", "Calendars", "Tags", "Privacy"]) {
    const item = screen.getByRole("button", { name });
    expect(item.querySelector("svg")).not.toBeNull(); // the native category icons
  }
  await userEvent.click(screen.getByRole("button", { name: "Tags" }));
  expect(await screen.findByRole("heading", { name: "Tags", level: 2 })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Tags" })).toHaveAttribute("aria-current", "true");
  await userEvent.click(screen.getByRole("button", { name: "Privacy" }));
  expect(await screen.findByRole("heading", { name: "Privacy", level: 2 })).toBeInTheDocument();
});

it("on a phone opens the category list first and returns to it from the Category row", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  try {
    window.history.replaceState(null, "", "/settings");
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
    const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
    await store.ready;
    render(<App store={store} />);
    expect(await screen.findByRole("heading", { name: "Settings", level: 1 })).toBeInTheDocument();
    const list = screen.getByRole("region", { name: "Settings" });
    expect(within(list).getByRole("button", { name: "Planning" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Category" })).toBeNull();
    await userEvent.click(within(list).getByRole("button", { name: "Planning" }));
    expect(await screen.findByRole("heading", { name: "Settings", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Category/ })).toHaveTextContent("Planning");
    expect(screen.getByText("Week starts on")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Category/ }));
    expect(await screen.findByRole("heading", { name: "Settings", level: 1 })).toBeInTheDocument();
  } finally {
    vi.unstubAllGlobals();
  }
});
