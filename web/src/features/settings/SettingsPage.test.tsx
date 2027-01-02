import { useAssistantProfile } from "../../state/assistantProfile";
import { StrictMode } from "react";
import { act, fireEvent, renderHook, render, screen, within } from "@testing-library/react";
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
  for (const name of ["Account", "Planning", "Orb", "Notifications", "Connected apps", "Calendars", "Tags", "Privacy"]) {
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

it("opens the Assistant target under the default name and face", async () => {
  window.history.replaceState(null, "", "/settings");
  setSettingsTarget("Assistant");
  render(<App />);
  const heading = await screen.findByRole("heading", { name: "Orb", level: 2 });
  expect(heading.querySelector(".ap-face circle")).toHaveAttribute("r", "17");
  expect(screen.getByRole("button", { name: "Orb" })).toHaveAttribute("aria-current", "true");
});

it.each([false, true])("finds the assistant by category and current name (phone %s)", async phone => {
  window.history.replaceState(null, "", "/settings");
  if (phone) vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width"), media: q, addEventListener() {}, removeEventListener() {} }));
  const { result } = renderHook(useAssistantProfile);
  const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  await store.ready;
  render(<App store={store} />);
  const search = await screen.findByLabelText("Find a setting");
  const name = "abcdefghijklmnop";
  for (const [query, label] of [["orb", "Orb"], ["assistant", "Orb"], [name, name], ["assistant", name]] as const) {
    if (query === name) act(() => result.current.change({ name, shape: "wide" }));
    fireEvent.change(search, { target: { value: query } });
    const item = screen.getByRole("button", { name: label });
    expect(item.querySelector(label === "Orb" ? ".ap-face circle" : ".ap-face rect")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Planning" })).toBeNull();
  }
  fireEvent.click(screen.getByRole("button", { name }));
  const heading = phone ? await screen.findByRole("button", { name: /Category/ }) : await screen.findByRole("heading", { name });
  expect(heading).toHaveTextContent(name);
  expect(heading.querySelector(".ap-name")).toHaveTextContent(name);
  expect(heading.querySelector(".ap-face rect")).toHaveAttribute("width", "40");
  await screen.findByText("Chat history");
  vi.unstubAllGlobals();
});
