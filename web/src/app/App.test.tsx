import { StrictMode } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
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
    render(<App />);
    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getAllByRole("link").map((l) => l.textContent)).toEqual([
      "Today", "Assistant", "Tasks", "Calendar", "Projects", "Progress",
    ]);
    expect(nav.closest(".topbar")).not.toBeNull();
    const side = within(screen.getByRole("complementary"));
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
      "Account", "Planning", "Assistant", "Notifications", "Connected apps", "Calendars", "Tags", "Privacy",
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

describe("phone tab bar and menu", () => {
  it("has no More tab: Today, Tasks, Calendar, Lists and Search", () => {
    render(<App />);
    const tabs = screen.getByRole("navigation", { name: "Tabs" });
    expect(within(tabs).getAllByRole("link").map((l) => l.textContent)).toEqual(["Today", "Tasks", "Calendar", "Lists"]);
    expect(within(tabs).getByRole("button", { name: "Search" })).toBeInTheDocument();
    expect(within(tabs).queryByRole("button", { name: "More" })).toBeNull();
  });

  it("reaches Notifications, Assistant, Projects, Progress and Settings from the round button in the Today header", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width"), media: q, addEventListener: () => undefined, removeEventListener: () => undefined }));
    try {
      render(<App />);
      const button = await screen.findByRole("button", { name: "Menu" });
      expect(button).toHaveTextContent("SA");
      await userEvent.click(button);
      const sheet = screen.getByRole("dialog", { name: "Menu" });
      expect(within(sheet).getAllByRole("link").map((l) => l.textContent)).toEqual(["Notifications", "Assistant", "Projects", "Progress", "Settings"]);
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
