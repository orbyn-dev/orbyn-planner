import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    for (const { query, handlers } of queries) {
      for (const handler of handlers) handler({ matches: matches(query), media: query } as MediaQueryListEvent);
    }
  };
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const pin = () => screen.getByRole("button", { name: "Pin sidebar open" });
async function collapse() {
  await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
  const side = screen.getByRole("complementary");
  act(() => screen.getByRole("main").focus());
  fireEvent.pointerLeave(side);
  return side;
}

describe("desktop sidebar rail", () => {
  it("reveals on fresh pointer entry after a collapse click leaves focus on the toggle", async () => {
    render(<App />);
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(pin()).toHaveFocus();
    expect(pin()).toHaveAttribute("aria-expanded", "false");
    const side = screen.getByRole("complementary");
    fireEvent.pointerLeave(side, { pointerType: "mouse" });
    expect(pin()).toHaveAttribute("aria-expanded", "false");
    fireEvent.pointerEnter(side, { pointerType: "mouse" });
    expect(pin()).toHaveAttribute("aria-expanded", "true");
  });

  it("reveals when keyboard moves from a just-collapsed toggle to another sidebar control", async () => {
    render(<App />);
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(pin()).toHaveAttribute("aria-expanded", "false");
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Search or add" })).toHaveFocus();
    expect(pin()).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps Escape suppression through pointer re-entry until pointer and focus both leave", async () => {
    render(<App />);
    const side = await collapse();
    fireEvent.pointerEnter(side, { pointerType: "mouse" });
    await userEvent.keyboard("{Escape}");
    expect(pin()).toHaveFocus();
    fireEvent.pointerLeave(side, { pointerType: "mouse" });
    fireEvent.pointerEnter(side, { pointerType: "mouse" });
    expect(pin()).toHaveAttribute("aria-expanded", "false");
    act(() => screen.getByRole("main").focus());
    fireEvent.pointerLeave(side, { pointerType: "mouse" });
    fireEvent.pointerEnter(side, { pointerType: "mouse" });
    expect(pin()).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps resize capture cleanup attached when the sidebar is collapsed mid-drag", () => {
    render(<App />);
    const rail = screen.getByRole("separator", { name: "Resize sidebar" });
    Object.defineProperty(rail, "setPointerCapture", { value: vi.fn() });
    fireEvent.pointerDown(rail, { pointerId: 1 });
    expect(document.documentElement).toHaveClass("resizing");
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(rail).toBeInTheDocument();
    expect(rail).toHaveAttribute("hidden");
    fireEvent.lostPointerCapture(rail, { pointerId: 1 });
    expect(document.documentElement).not.toHaveClass("resizing");
  });

  it("keeps the saved expanded resize width across collapse, peek and pin", async () => {
    localStorage.setItem("orbyn-planner.sidebar-width", "320");
    render(<App />);
    const rail = screen.getByRole("separator", { name: "Resize sidebar" });
    expect(rail).toHaveAttribute("aria-valuenow", "320");
    fireEvent.keyDown(rail, { key: "ArrowRight" });
    expect(rail).toHaveAttribute("aria-valuenow", "336");
    expect(localStorage.getItem("orbyn-planner.sidebar-width")).toBe("336");
    expect(screen.getByRole("main").closest(".app")?.getAttribute("style")).toContain("--side-w: 336px");
    const side = await collapse();
    expect(screen.queryByRole("separator", { name: "Resize sidebar" })).toBeNull();
    fireEvent.pointerEnter(side, { pointerType: "mouse" });
    expect(pin()).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(pin());
    expect(screen.getByRole("separator", { name: "Resize sidebar" })).toHaveAttribute("aria-valuenow", "336");
  });

  it("uses one pin state for the macOS title row and the sidebar toggle", async () => {
    vi.spyOn(titlebar, "isMacShell").mockReturnValue(true);
    render(<App />);
    await userEvent.click(screen.getByRole("button", { name: "Hide sidebar" }));
    expect(pin()).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    await userEvent.click(pin());
    expect(screen.getByRole("button", { name: "Hide sidebar" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute("aria-pressed", "true");
  });

  it("retains the former title-row hidden preference until a pin choice replaces it", async () => {
    localStorage.setItem("orbyn-planner.sidebar-hidden", "1");
    const app = render(<App />);
    expect(pin()).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(pin());
    app.unmount();
    render(<App />);
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute("aria-pressed", "true");
  });

  it("shares pin state with external header controls and permits a fresh rail entry", () => {
    const app = render(<App />);
    expect(getSidebarSnapshot()).toMatchObject({ pinned: true, expanded: true });
    act(() => screen.getByRole("main").focus());
    act(() => getSidebarSnapshot()?.toggle());
    expect(getSidebarSnapshot()).toMatchObject({ pinned: false, expanded: false });
    fireEvent.pointerEnter(screen.getByRole("complementary"), { pointerType: "mouse" });
    expect(getSidebarSnapshot()).toMatchObject({ pinned: false, expanded: true });
    act(() => getSidebarSnapshot()?.toggle());
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute("aria-pressed", "true");
    app.unmount();
    expect(getSidebarSnapshot()).toBeNull();
  });

  it("applies rapid external toggles against the latest pinned state", () => {
    render(<App />);
    const toggle = getSidebarSnapshot()!.toggle;
    act(() => { toggle(); toggle(); });
    expect(getSidebarSnapshot()).toMatchObject({ pinned: true, expanded: true });
  });

  it("withdraws external controls on phone widths and restores them at desktop width", () => {
    render(<App />);
    expect(getSidebarSnapshot()).not.toBeNull();
    act(() => setDesktop(false));
    expect(getSidebarSnapshot()).toBeNull();
    act(() => setDesktop(true));
    expect(getSidebarSnapshot()).toMatchObject({ pinned: true, expanded: true });
  });

  it("starts pinned and retains every named destination when collapsed", async () => {
    render(<App />);
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute("aria-pressed", "true");
    await collapse();
    expect(pin()).toHaveAttribute("aria-expanded", "false");
    expect(pin()).toHaveAttribute("aria-pressed", "false");
    const nav = screen.getByRole("navigation", { name: "Primary" });
    for (const name of ["Today", "Tasks", "Calendar", "Lists", "Projects", "Notifications", "Settings"]) {
      expect(within(nav).getByRole("link", { name })).toBeInTheDocument();
    }
    expect(within(nav).getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: /Search or add/ })).toBeEnabled();
  });

  it("peeks without persisting, and retains labels while focus remains inside", async () => {
    render(<App />);
    const side = await collapse();
    const writes = vi.spyOn(Storage.prototype, "setItem");
    fireEvent.pointerEnter(side, { pointerType: "mouse" });
    expect(pin()).toHaveAttribute("aria-expanded", "true");
    act(() => within(screen.getByRole("navigation", { name: "Primary" })).getByRole("link", { name: "Calendar" }).focus());
    fireEvent.pointerLeave(side, { pointerType: "mouse" });
    expect(pin()).toHaveAttribute("aria-expanded", "true");
    act(() => screen.getByRole("main").focus());
    expect(pin()).toHaveAttribute("aria-expanded", "false");
    expect(writes).not.toHaveBeenCalled();
  });

  it("Escape dismisses a peek and restores toggle focus without immediately reopening", async () => {
    render(<App />);
    const side = await collapse();
    fireEvent.pointerEnter(side, { pointerType: "mouse" });
    act(() => within(screen.getByRole("navigation", { name: "Primary" })).getByRole("link", { name: "Calendar" }).focus());
    await userEvent.keyboard("{Escape}");
    expect(pin()).toHaveFocus();
    expect(pin()).toHaveAttribute("aria-expanded", "false");
    fireEvent.pointerMove(side, { pointerType: "mouse" });
    expect(pin()).toHaveAttribute("aria-expanded", "false");
    fireEvent.pointerLeave(side, { pointerType: "mouse" });
    act(() => screen.getByRole("main").focus());
    fireEvent.pointerEnter(side, { pointerType: "mouse" });
    expect(pin()).toHaveAttribute("aria-expanded", "true");
  });

  it("Escape dismisses a pointer-only peek even while focus stays in the content", async () => {
    render(<App />);
    const side = await collapse();
    expect(screen.getByRole("main")).toHaveFocus();
    fireEvent.pointerEnter(side, { pointerType: "mouse" });
    expect(pin()).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{Escape}");
    expect(pin()).toHaveAttribute("aria-expanded", "false");
    expect(pin()).toHaveFocus();
  });

  it("keyboard focus alone reveals labels without requiring a pointer", async () => {
    render(<App />);
    await collapse();
    act(() => within(screen.getByRole("navigation", { name: "Primary" })).getByRole("link", { name: "Calendar" }).focus());
    expect(pin()).toHaveAttribute("aria-expanded", "true");
    expect(pin()).toHaveAttribute("aria-pressed", "false");
  });

  it("defaults to pinned for malformed saved preferences", () => {
    localStorage.setItem("orbyn-planner.sidebar", "unexpected");
    render(<App />);
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute("aria-pressed", "true");
  });

  it("restores explicit collapse after remount and can pin from a peek", async () => {
    const app = render(<App />);
    await collapse();
    app.unmount();
    render(<App />);
    expect(pin()).toHaveAttribute("aria-expanded", "false");
    fireEvent.pointerEnter(screen.getByRole("complementary"), { pointerType: "mouse" });
    await userEvent.click(pin());
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps the in-memory preference functional when storage is refused", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    render(<App />);
    await collapse();
    expect(pin()).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(pin());
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute("aria-pressed", "true");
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

  it("drops transient expansion on phone widths and restores only the pinned choice", async () => {
    render(<App />);
    const side = await collapse();
    fireEvent.pointerEnter(side, { pointerType: "mouse" });
    expect(pin()).toHaveAttribute("aria-expanded", "true");
    act(() => setDesktop(false));
    expect(screen.queryByRole("button", { name: /Collapse sidebar|Pin sidebar open/ })).toBeNull();
    expect(screen.getByRole("navigation", { name: "Tabs" })).toBeInTheDocument();
    act(() => setDesktop(true));
    expect(pin()).toHaveAttribute("aria-expanded", "false");
    fireEvent.pointerEnter(side, { pointerType: "mouse" });
    expect(pin()).toHaveAttribute("aria-expanded", "true");
    fireEvent.pointerLeave(side, { pointerType: "mouse" });
    act(() => setDesktop(false));
    act(() => setDesktop(true));
    act(() => within(screen.getByRole("navigation", { name: "Primary" })).getByRole("link", { name: "Calendar" }).focus());
    expect(pin()).toHaveAttribute("aria-expanded", "true");
  });
});
