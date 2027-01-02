import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadSettingsPage } from "../features/settings";
import { App } from "./App";
import { holdMemoryOnly } from "../lib/browserStorage";
import { getSidebarSnapshot } from "./sidebarControls";
import * as titlebar from "./titlebar";

let setDesktop: (desktop: boolean) => void;

beforeEach(() => {
  window.history.replaceState(null, "", "/today");
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
  const queries: Array<{ query: string; handlers: Set<(event: MediaQueryListEvent) => void> }> = [];
  let desktop = true;
  const matches = (query: string) => query.includes("max-width") ? !desktop : query.includes("min-width") ? desktop : false;
  vi.stubGlobal("matchMedia", (query: string) => {
    const handlers = new Set<(event: MediaQueryListEvent) => void>();
    queries.push({ query, handlers });
    return { get matches() { return matches(query); }, media: query,
      addEventListener: (_: string, handler: (event: MediaQueryListEvent) => void) => handlers.add(handler),
      removeEventListener: (_: string, handler: (event: MediaQueryListEvent) => void) => handlers.delete(handler) };
  });
  setDesktop = (value) => {
    desktop = value;
    for (const { query, handlers } of queries) for (const handler of handlers) handler({ matches: matches(query), media: query } as MediaQueryListEvent);
  };
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** The one sidebar toggle in the top row; its label follows the pinned state. */
const toggle = () => screen.getByRole("button", { name: /^(Collapse|Expand) sidebar$/ });
async function collapse() {
  await userEvent.click(toggle());
  return screen.getByRole("complementary");
}

describe("desktop shell: top-row toggle and 48 px rail", () => {
  it("hides Navigation on phones and keeps the phone tabs and menu independent", async () => {
    await loadSettingsPage();
    window.history.replaceState(null, "", "/settings");
    render(<App />);
    await userEvent.click(within(await screen.findByRole("radiogroup", { name: "Where Today appears" })).getByRole("radio", { name: "Sidebar" }));
    act(() => setDesktop(false));
    expect(screen.queryByText("Navigation")).toBeNull();
    expect(screen.getByText("Appearance")).toBeInTheDocument();
    const tabs = within(screen.getByRole("navigation", { name: "Tabs" }));
    expect(tabs.getAllByRole("link").map((link) => link.textContent)).toEqual(["Today", "Tasks", "Calendar", "Lists"]);
    expect(tabs.getByRole("button", { name: "Search" })).toBeInTheDocument();
    await userEvent.click(tabs.getByRole("link", { name: "Today" }));
    await userEvent.click(await screen.findByRole("button", { name: "Menu" }));
    const menu = within(screen.getByRole("dialog", { name: "Menu" }));
    expect(menu.getAllByRole("link").map((link) => link.textContent)).toEqual(["Notifications", "Assistant", "Projects", "Progress", "Settings"]);
  });

  it("moves the sidebar toggle out of the sidebar into the top row and collapses persistently", async () => {
    render(<App />);
    const header = screen.getByRole("banner", { name: "Window" });
    expect(within(header).getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute("aria-pressed", "true");
    const side = screen.getByRole("complementary");
    expect(within(side).queryByRole("button", { name: /sidebar/i })).toBeNull();
    await userEvent.click(toggle());
    expect(side).toHaveAttribute("data-pinned", "false");
    expect(side).toHaveAttribute("data-expanded", "false");
    expect(toggle()).toHaveAccessibleName("Expand sidebar");
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("separator", { name: "Resize sidebar" })).toBeNull();
    // Hovering the collapsed rail does not expand it: it is a 48 px rail, not a peek overlay.
    fireEvent.pointerEnter(side, { pointerType: "mouse" });
    expect(side).toHaveAttribute("data-expanded", "false");
    await userEvent.click(toggle());
    expect(side).toHaveAttribute("data-pinned", "true");
    expect(toggle()).toHaveAccessibleName("Collapse sidebar");
  });

  it("keeps the saved expanded resize width across collapse and expand", async () => {
    localStorage.setItem("orbyn-planner.sidebar-width", "320");
    render(<App />);
    const rail = screen.getByRole("separator", { name: "Resize sidebar" });
    expect(rail).toHaveAttribute("aria-valuenow", "320");
    fireEvent.keyDown(rail, { key: "ArrowRight" });
    expect(rail).toHaveAttribute("aria-valuenow", "336");
    expect(localStorage.getItem("orbyn-planner.sidebar-width")).toBe("336");
    expect(screen.getByRole("main").closest(".app")?.getAttribute("style")).toContain("--side-w: 336px");
    await collapse();
    expect(screen.queryByRole("separator", { name: "Resize sidebar" })).toBeNull();
    await userEvent.click(toggle());
    expect(screen.getByRole("separator", { name: "Resize sidebar" })).toHaveAttribute("aria-valuenow", "336");
  });

  it("keeps resize capture cleanup attached when the sidebar is collapsed mid-drag", () => {
    render(<App />);
    const rail = screen.getByRole("separator", { name: "Resize sidebar" });
    Object.defineProperty(rail, "setPointerCapture", { value: vi.fn() });
    fireEvent.pointerDown(rail, { pointerId: 1 });
    expect(document.documentElement).toHaveClass("resizing");
    fireEvent.click(toggle());
    expect(rail).toBeInTheDocument();
    expect(rail).toHaveAttribute("hidden");
    fireEvent.lostPointerCapture(rail, { pointerId: 1 });
    expect(document.documentElement).not.toHaveClass("resizing");
  });

  it("uses one pin state for the top-row toggle and external controls", async () => {
    render(<App />);
    expect(getSidebarSnapshot()).toMatchObject({ pinned: true, expanded: true });
    act(() => getSidebarSnapshot()?.toggle());
    expect(getSidebarSnapshot()).toMatchObject({ pinned: false, expanded: false });
    expect(toggle()).toHaveAccessibleName("Expand sidebar");
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(toggle());
    expect(getSidebarSnapshot()).toMatchObject({ pinned: true, expanded: true });
    act(() => getSidebarSnapshot()?.toggle());
    expect(getSidebarSnapshot()).toMatchObject({ pinned: false, expanded: false });
  });

  it("applies rapid external toggles against the latest pinned state", () => {
    render(<App />);
    const flip = getSidebarSnapshot()!.toggle;
    act(() => { flip(); flip(); });
    expect(getSidebarSnapshot()).toMatchObject({ pinned: true, expanded: true });
  });

  it("reserves the 64 px traffic-light lane in the macOS shell without moving the toggle out of the row", () => {
    vi.spyOn(titlebar, "isMacShell").mockReturnValue(true);
    render(<App />);
    const header = screen.getByRole("banner", { name: "Window" });
    expect(header.querySelector(".bar-lights")).not.toBeNull();
    expect(within(header).getByRole("button", { name: "Collapse sidebar" })).toBeInTheDocument();
    expect(within(header).getByText("Orbyn Planner")).toBeInTheDocument();
  });

  it("retains the former title-row hidden preference until a pin choice replaces it", async () => {
    localStorage.setItem("orbyn-planner.sidebar-hidden", "1");
    const app = render(<App />);
    expect(toggle()).toHaveAccessibleName("Expand sidebar");
    await userEvent.click(toggle());
    app.unmount();
    render(<App />);
    expect(toggle()).toHaveAccessibleName("Collapse sidebar");
    expect(getSidebarSnapshot()).toMatchObject({ pinned: true });
  });

  it("defaults to pinned for malformed saved preferences", () => {
    localStorage.setItem("orbyn-planner.sidebar", "unexpected");
    render(<App />);
    expect(toggle()).toHaveAccessibleName("Collapse sidebar");
    expect(getSidebarSnapshot()).toMatchObject({ pinned: true });
  });

  it("restores explicit collapse after remount", async () => {
    const app = render(<App />);
    await collapse();
    app.unmount();
    render(<App />);
    expect(toggle()).toHaveAccessibleName("Expand sidebar");
    expect(screen.getByRole("complementary")).toHaveAttribute("data-expanded", "false");
  });

  it("starts pinned with the month, lists and calendars; collapsed, it keeps New task, Lists and Settings", async () => {
    render(<App />);
    const side = screen.getByRole("complementary");
    expect(within(side).getByRole("navigation", { name: "Lists" })).toBeInTheDocument();
    expect(within(side).getByRole("grid", { name: "Open a day in Calendar" })).toBeInTheDocument();
    expect(within(side).getByRole("link", { name: "Settings" })).toBeInTheDocument();
    expect(await within(side).findByRole("button", { name: "New task" })).toBeInTheDocument();
    await collapse();
    expect(within(side).queryByRole("grid")).toBeNull();
    expect(within(side).getByRole("button", { name: "New task" })).toHaveAttribute("title", "New task");
    expect(within(side).getByRole("link", { name: "Lists" })).toHaveAttribute("title", "Lists");
    expect(within(side).getByRole("link", { name: "Settings" })).toHaveAttribute("title", "Settings");
  });

  it("withdraws the top-row controls on phone widths and restores the pinned choice at desktop width", async () => {
    render(<App />);
    await collapse();
    expect(getSidebarSnapshot()).toMatchObject({ pinned: false });
    act(() => setDesktop(false));
    expect(screen.queryByRole("button", { name: /Collapse sidebar|Expand sidebar/ })).toBeNull();
    expect(screen.queryByRole("banner", { name: "Window" })).toBeNull();
    expect(screen.getByRole("navigation", { name: "Tabs" })).toBeInTheDocument();
    act(() => setDesktop(true));
    expect(toggle()).toHaveAccessibleName("Expand sidebar");
    await userEvent.click(toggle());
    expect(getSidebarSnapshot()).toMatchObject({ pinned: true });
  });

  it("keeps the in-memory preference functional when storage is refused", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    render(<App />);
    await collapse();
    expect(toggle()).toHaveAccessibleName("Expand sidebar");
    await userEvent.click(toggle());
    expect(toggle()).toHaveAccessibleName("Collapse sidebar");
  });

  it("does not write a sidebar preference to disk in memory-only mode", async () => {
    const release = holdMemoryOnly();
    try {
      render(<App />);
      const writes = vi.spyOn(Storage.prototype, "setItem");
      await collapse();
      expect(writes).not.toHaveBeenCalled();
    } finally { release(); }
  });
});
