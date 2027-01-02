import { useAssistantProfile } from "../state/assistantProfile";
import { StrictMode } from "react";
import { act, render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ShellTabs } from "./ShellBar";
import { useShellAssistant } from "../state/assistantIdentity";
import { App } from "./App";
import { PREFS_KEY } from "../state/prefs";
import { LocalStore } from "../data/local/LocalStore";
import { MemoryPersistence } from "../data/local/persistence";
import { initialsOf } from "../lib/initials";
import { setSettingsTarget } from "../state/settingsTarget";

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
});

describe("navigation", () => {
  it("shows the Today empty state first", async () => {
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Nothing planned today" })).toBeInTheDocument(); // after the store has loaded
    expect(screen.getByRole("button", { name: "New task" })).toBeEnabled();
  });

  it("changes page and URL from the sidebar and follows history", async () => {
    render(<App />);
    const nav = screen.getByRole("navigation", { name: "Primary" });
    await userEvent.click(within(nav).getByRole("link", { name: "Calendar" }));
    expect(window.location.pathname).toBe("/calendar");
    expect(await screen.findByRole("radio", { name: "Week", checked: true })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Calendar" })).toHaveAttribute("aria-current", "page");

    window.history.pushState(null, "", "/lists");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(await screen.findByRole("navigation", { name: "Your lists" })).toBeInTheDocument();
  });

  it("keeps the main pages as tabs in the top row, Lists in the sidebar and Settings at its foot", () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ sidebarPages: [] }));
    render(<App />);
    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getAllByRole("link").map((l) => l.textContent)).toEqual([
      "Today", "Orb", "Tasks", "Calendar", "Projects", "Progress",
    ]);
    expect(nav.closest(".topbar")).not.toBeNull();
    const side = within(screen.getByRole("complementary"));
    expect(side.queryByRole("navigation", { name: "Pages" })).toBeNull();
    expect(side.getByRole("navigation", { name: "Lists" })).toBeInTheDocument();
    expect(side.getByRole("link", { name: "Settings" })).toBeInTheDocument();
  });

  it("replaces sidebar navigation in Settings and returns to the previous planner page", async () => {
    window.history.replaceState(null, "", "/calendar");
    render(<App />);
    await userEvent.click(screen.getByRole("link", { name: "Settings" }));
    expect(window.location.pathname).toBe("/settings");
    expect(screen.getByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Lists" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New task" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Settings" })).not.toBeInTheDocument();
    const sidebar = screen.getByRole("navigation", { name: "Settings" });
    expect(within(sidebar).getAllByRole("button").filter((button) => button.getAttribute("aria-label") !== "Back to the main navigation").map((button) => button.textContent)).toEqual([
      "Account", "Planning", "Orb", "Notifications", "Connected apps", "Calendars", "Tags", "Privacy",
    ]);
    expect(within(sidebar).getByRole("button", { name: "Planning" })).toHaveAttribute("aria-current", "true");
    await userEvent.click(screen.getByRole("button", { name: "Back to the main navigation" }));
    expect(window.location.pathname).toBe("/calendar");
    expect(within(screen.getByRole("navigation", { name: "Primary" })).getByRole("link", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
  });

  it("opens a requested Settings category and returns to its originating page", async () => {
    window.history.replaceState(null, "", "/calendar");
    render(<App />);
    setSettingsTarget("Calendars");
    await userEvent.click(screen.getByRole("link", { name: "Settings" }));
    expect(await screen.findByRole("heading", { name: "Calendars" })).toBeInTheDocument();
    const sidebar = screen.getByRole("navigation", { name: "Settings" });
    expect(within(sidebar).getByRole("button", { name: "Calendars" })).toHaveAttribute("aria-current", "true");
    await userEvent.click(screen.getByRole("button", { name: "Back to the main navigation" }));
    expect(window.location.pathname).toBe("/calendar");
  });

  it("retains a requested category when Settings mounts in StrictMode", async () => {
    window.history.replaceState(null, "", "/settings");
    setSettingsTarget("Calendars");
    render(<StrictMode><App /></StrictMode>);
    expect(await screen.findByRole("heading", { name: "Calendars" })).toBeInTheDocument();
  });

  it("offers a way back to planner navigation when Settings is opened directly", async () => {
    window.history.replaceState(null, "", "/settings");
    render(<App />);
    expect(screen.getByRole("navigation", { name: "Settings" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Back to the main navigation" }));
    expect(window.location.pathname).not.toBe("/settings");
    expect(screen.getByRole("navigation", { name: "Primary" })).toBeInTheDocument();
  });

  it("shows every Settings category while the sidebar is collapsed, whatever was typed to find one", async () => {
    window.history.replaceState(null, "", "/settings");
    render(<App />);
    const sidebar = within(screen.getByRole("navigation", { name: "Settings" }));
    await userEvent.type(sidebar.getByRole("textbox", { name: "Find a setting" }), "xyz");
    expect(sidebar.queryByRole("button", { name: "Tags" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(sidebar.getByRole("button", { name: "Tags" })).toBeInTheDocument();
    expect(sidebar.getByRole("button", { name: "Orb" })).toHaveAttribute("aria-label", "Orb");
    const { result } = renderHook(useAssistantProfile);
    act(() => result.current.change({ name: "Ada" }));
    expect(sidebar.getByRole("button", { name: "Ada" })).toHaveAttribute("aria-label", "Ada");
  });

  it("starts with a skip link that moves focus to the content", async () => {
    render(<App />);
    await userEvent.tab();
    const skip = screen.getByRole("link", { name: "Skip to content" });
    expect(skip).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("main")).toHaveFocus();
  });
});

describe("desktop page placement", () => {
  const names = ["Today", "Orb, assistant", "Tasks", "Calendar", "Projects", "Progress"];
  const pages = () => screen.getByRole("navigation", { name: "Pages" });
  const top = () => screen.getByRole("navigation", { name: "Primary" });
  const labels = (nav: HTMLElement) => within(nav).getAllByRole("link").map((link) => link.getAttribute("aria-label"));
  const tasks = () => within(screen.getByRole("radiogroup", { name: "Where Tasks appears" }));

  const pathOf = (name: string) => name === "Orb, assistant" ? "/assistant" : "/" + name.toLowerCase();

  it("puts Orb and Projects under New task by default", () => {
    render(<App />);
    expect(labels(top())).toEqual(["Today", "Tasks", "Calendar", "Progress"]);
    expect(labels(pages())).toEqual(["Orb, assistant", "Projects"]);
    expect(pages().previousElementSibling).toHaveAccessibleName("New task");
    expect(pages().nextElementSibling).toHaveClass("side-scroll");
  });

  it("moves Tasks with its due count and keeps it after reload", async () => {
    const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
    await store.ready;
    for (const title of ["One", "Two", "Three"]) store.addTask({ title, due: "2020-01-01" });
    const app = render(<App store={store} />);
    expect(labels(top())).toContain("Tasks, 3 due");
    await userEvent.click(screen.getByRole("link", { name: "Settings" }));
    await screen.findByRole("heading", { name: "Planning" });
    await userEvent.click(tasks().getByRole("radio", { name: "Sidebar" }));
    expect(labels(top())).toEqual(["Today", "Calendar", "Progress"]);
    expect(screen.queryByRole("navigation", { name: "Pages" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Back to the main navigation" }));
    expect(labels(pages())).toEqual(["Orb, assistant", "Tasks, 3 due", "Projects"]);
    app.unmount();
    render(<App store={store} />);
    expect(labels(top())).toEqual(["Today", "Calendar", "Progress"]);
    expect(within(pages()).getByRole("link", { name: "Tasks, 3 due" })).toHaveTextContent("3");
  });

  it("opens every page from the sidebar without an empty Primary landmark", async () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ sidebarPages: names.map(pathOf) }));
    render(<App />);
    expect(screen.queryByRole("navigation", { name: "Primary" })).toBeNull();
    expect(labels(pages())).toEqual(names);
    for (const name of names) {
      const link = within(pages()).getByRole("link", { name });
      await userEvent.click(link);
      expect(location.pathname).toBe(pathOf(name));
      expect(link).toHaveAttribute("aria-current", "page");
    }
  });

  it("removes the Pages landmark when every page moves to the top bar", async () => {
    render(<App />);
    expect(labels(pages())).toEqual(["Orb, assistant", "Projects"]);
    await userEvent.click(screen.getByRole("link", { name: "Settings" }));
    await screen.findByRole("heading", { name: "Planning" });
    expect(screen.getByRole("radiogroup", { name: "Where Orb appears" }).previousElementSibling?.querySelector(".ap-face circle")).toBeTruthy();
    for (const name of ["Orb", "Projects"]) {
      const group = within(screen.getByRole("radiogroup", { name: "Where " + name + " appears" }));
      await userEvent.click(group.getByRole("radio", { name: "Top bar" }));
    }
    await userEvent.click(screen.getByRole("button", { name: "Back to the main navigation" }));
    expect(labels(top())).toEqual(names);
    expect(screen.queryByRole("navigation", { name: "Pages" })).toBeNull();
  });

  it("keeps moved pages reachable by name on the collapsed rail", async () => {
    render(<App />);
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    for (const name of ["Orb, assistant", "Projects"]) {
      const link = within(pages()).getByRole("link", { name });
      expect(link.title).toContain(name);
      await userEvent.click(link);
      expect(link).toHaveAttribute("aria-current", "page");
    }
  });

  it("disables Reset at the default and restores all six choices", async () => {
    window.history.replaceState(null, "", "/settings");
    render(<App />);
    const reset = await screen.findByRole("button", { name: "Reset to default" });
    expect(reset).toHaveAttribute("aria-disabled", "true");
    for (const group of screen.getAllByRole("radiogroup", { name: /^Where / })) {
      await userEvent.click(within(group).getByRole("radio", { checked: false }));
    }
    expect(labels(top())).toEqual(["Orb, assistant", "Projects"]);
    await userEvent.click(reset);
    expect(reset).toHaveFocus();
    expect(reset).toHaveAttribute("aria-disabled", "true");
    expect(labels(top())).toEqual(["Today", "Tasks", "Calendar", "Progress"]);
  });

  it("moves the radio selection and focus with arrows", async () => {
    window.history.replaceState(null, "", "/settings");
    render(<App />);
    await screen.findByRole("heading", { name: "Planning" });
    tasks().getByRole("radio", { name: "Top bar", checked: true }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(tasks().getByRole("radio", { name: "Sidebar", checked: true })).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    expect(tasks().getByRole("radio", { name: "Top bar", checked: true })).toHaveFocus();
  });
});

describe("phone tab bar and menu", () => {
  it("has no More tab: Today, Assistant, Tasks, Calendar and Search", () => {
    render(<App />);
    const tabs = screen.getByRole("navigation", { name: "Tabs" });
    expect(within(tabs).getAllByRole("link").map((l) => l.textContent)).toEqual(["Today", "Orb", "Tasks", "Calendar"]);
    expect(within(tabs).getByRole("button", { name: "Search" })).toBeInTheDocument();
    expect(within(tabs).queryByRole("button", { name: "More" })).toBeNull();
  });

  it("reaches Notifications, Lists, Projects, Progress and Settings from the round button in the Today header", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width"), media: q, addEventListener: () => undefined, removeEventListener: () => undefined }));
    try {
      render(<App />);
      const button = await screen.findByRole("button", { name: "Menu" });
      expect(button).toHaveTextContent("SA");
      await userEvent.click(button);
      const sheet = screen.getByRole("dialog", { name: "Menu" });
      expect(within(sheet).getAllByRole("link").map((l) => l.textContent)).toEqual(["Notifications", "Lists", "Projects", "Progress", "Settings"]);
      await userEvent.click(within(sheet).getByRole("link", { name: "Settings" }));
      expect(window.location.pathname).toBe("/settings");
      expect(screen.queryByRole("dialog", { name: "Menu" })).not.toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("closes with Escape and returns focus to the round button", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width"), media: q, addEventListener: () => undefined, removeEventListener: () => undefined }));
    try {
      window.history.replaceState(null, "", "/today");
      render(<App />);
      const button = await screen.findByRole("button", { name: "Menu" });
      await userEvent.click(button);
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("dialog", { name: "Menu" })).not.toBeInTheDocument();
      expect(button).toHaveFocus();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("initialsOf", () => {
  it("takes first and last initial, the first two letters of one word, then the email, then SA", () => {
    expect(initialsOf("Sam Arden", undefined)).toBe("SA");
    expect(initialsOf("Sam van Arden", undefined)).toBe("SA");
    expect(initialsOf("sam", undefined)).toBe("SA");
    expect(initialsOf("", "jo@example.com")).toBe("JO");
    expect(initialsOf(undefined, undefined)).toBe("SA");
  });
});

it("renders the default top tab without writing to storage", () => {
  const before = { ...localStorage };
  const { result } = renderHook(useShellAssistant);
  expect(result.current).toEqual({ name: "Orb", shape: "round", color: "ink", status: "Here" });
  render(<ShellTabs chrome={{ assistant: result.current, path: "/today", navigate: vi.fn(), sidebarPages: [], due: 0 }} />);
  const tab = screen.getByRole("link", { name: "Orb, assistant" });
  expect(tab.querySelector(".ap-face circle")).toHaveAttribute("r", "17");
  expect({ ...localStorage }).toEqual(before);
});

it("the tab has the assistant's name and face", async () => {
  render(<App />);
  const link = within(screen.getByRole("navigation", { name: "Pages" })).getByRole("link", { name: "Orb, assistant" });
  expect(link.querySelector(".ap-face g")).toHaveAttribute("fill", "var(--btn)");
  expect(link.querySelector(".ap-face circle")).toHaveAttribute("r", "17");
  const { result } = renderHook(useAssistantProfile);
  expect(result.current.profile).toBeNull();
  expect(link).toHaveAccessibleName("Orb, assistant");
  expect(link.querySelector(".ap-face")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
  act(() => result.current.change({ name: "Ada", shape: "wide" }));
  expect(link).toHaveAccessibleName("Ada, assistant");
  expect(link.querySelector(".ap-face rect")).toHaveAttribute("width", "40");
  await userEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
  expect(link).toHaveAccessibleName("Ada, assistant");
  await userEvent.click(screen.getByRole("link", { name: "Settings" }));
  const choice = await screen.findByRole("radiogroup", { name: "Where Ada appears" });
  expect(choice.previousElementSibling?.querySelector(".ap-face rect")).toHaveAttribute("width", "40");
  await userEvent.click(within(choice).getByRole("radio", { name: "Top bar" }));
  await userEvent.click(screen.getByRole("button", { name: "Back to the main navigation" }));
  const tab = within(screen.getByRole("navigation", { name: "Primary" })).getByRole("link", { name: "Ada, assistant" });
  expect(tab).toHaveTextContent("Ada");
  expect(tab.querySelector(".ap-face rect")).toHaveAttribute("width", "40");
});

it("a 16-character name does not push out the other tabs", () => {
  localStorage.setItem(PREFS_KEY, JSON.stringify({ sidebarPages: [] }));
  const { result } = renderHook(useAssistantProfile);
  act(() => result.current.change({ name: "abcdefghijklmnop" }));
  render(<App />);
  const tabs = within(screen.getByRole("navigation", { name: "Primary" }));
  expect(tabs.getAllByRole("link")).toHaveLength(6);
  expect(tabs.getByText("abcdefghijklmnop")).toHaveClass("ap-name");
});

it("the phone bar has Orb, and the menu has Lists", async () => {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width"), media: q, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const { result } = renderHook(useAssistantProfile);
  render(<App />);
  const tabs = within(screen.getByRole("navigation", { name: "Tabs" }));
  expect(tabs.getByText("Orb").closest("a")).toHaveAccessibleName("Orb, assistant");
  expect(tabs.getByText("Orb").closest("a")?.querySelector(".ap-face circle")).toBeTruthy();
  act(() => result.current.change({ name: "Ada", shape: "wide" }));
  expect(tabs.getByText("Ada").closest("a")?.querySelector(".ap-face rect")).toHaveAttribute("width", "40");
  await userEvent.click(await screen.findByRole("button", { name: "Menu" }));
  expect(within(screen.getByRole("dialog", { name: "Menu" })).getByRole("link", { name: "Lists" })).toHaveAttribute("href", "/lists");
  vi.unstubAllGlobals();
});
