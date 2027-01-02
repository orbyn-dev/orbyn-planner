import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { PREFS_KEY } from "../state/prefs";
import { DesktopTitlebar } from "./DesktopTitlebar";
import { getShellNavigation } from "./desktopShell";
import { getSidebarSnapshot } from "./sidebarControls";

beforeEach(() => {
  window.history.replaceState(null, "", "/today");
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
  vi.stubGlobal("matchMedia", (media: string) => ({ matches: false, media, addEventListener: () => undefined, removeEventListener: () => undefined }));
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke: vi.fn().mockResolvedValue(false) };
  document.documentElement.setAttribute("data-titlebar", "windows");
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("data-titlebar");
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

it("uses the Windows header toggle as the one sidebar control and stays collapsed on hover", async () => {
  render(<><DesktopTitlebar /><div id="root"><App /></div></>);
  await screen.findByRole("heading", { name: "Nothing planned today" });
  const header = within(screen.getByRole("banner", { name: "Window" }));
  const sidebar = screen.getByRole("complementary");
  expect(within(sidebar).queryByRole("button", { name: /sidebar/i })).toBeNull();
  await userEvent.click(header.getByRole("button", { name: "Collapse sidebar" }));
  expect(sidebar).toHaveAttribute("data-pinned", "false");
  expect(sidebar).toHaveAttribute("data-expanded", "false");
  expect(header.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-pressed", "false");
  fireEvent.pointerEnter(sidebar, { pointerType: "mouse" });
  expect(sidebar).toHaveAttribute("data-expanded", "false");
  await userEvent.click(header.getByRole("button", { name: "Expand sidebar" }));
  expect(sidebar).toHaveAttribute("data-pinned", "true");
});

it("connects the Windows header to the actual sidebar, route history and workspace lifecycle", async () => {
  localStorage.setItem(PREFS_KEY, JSON.stringify({ sidebarPages: [] }));
  function Preview() {
    const [mounted, setMounted] = useState(true);
    return <><DesktopTitlebar /><div id="root">{mounted && <App />}</div>
      <button onClick={() => setMounted(false)}>Leave workspace</button></>;
  }
  render(<Preview />);
  await screen.findByRole("heading", { name: "Nothing planned today" });
  const header = within(screen.getByRole("banner", { name: "Window" }));
  const primary = within(screen.getByRole("navigation", { name: "Primary" }));
  await userEvent.click(primary.getByRole("link", { name: "Projects" }));
  await waitFor(() => expect(window.location.pathname).toBe("/projects"));
  await userEvent.click(header.getByRole("button", { name: "Back" }));
  await waitFor(() => expect(window.location.pathname).toBe("/today"));
  await userEvent.click(header.getByRole("button", { name: "Forward" }));
  await waitFor(() => expect(window.location.pathname).toBe("/projects"));
  await userEvent.click(header.getByRole("button", { name: "Collapse sidebar" }));
  expect(screen.getByRole("complementary")).toHaveAttribute("data-pinned", "false");
  expect(header.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Leave workspace" }));
  expect(getShellNavigation()).toBeNull();
  expect(getSidebarSnapshot()).toBeNull();
  expect(header.getByRole("button", { name: /sidebar$/ })).toBeDisabled();
  expect(header.getByRole("button", { name: "Back" })).toBeDisabled();
});

it("updates the Windows title row immediately when placement changes", async () => {
  window.history.replaceState(null, "", "/settings");
  render(<><DesktopTitlebar /><App /></>);
  const header = within(screen.getByRole("banner", { name: "Window" }));
  expect(header.getByRole("link", { name: "Tasks" })).toBeInTheDocument();
  const group = within(await screen.findByRole("radiogroup", { name: "Where Tasks appears" }));
  await userEvent.click(group.getByRole("radio", { name: "Sidebar" }));
  expect(header.queryByRole("link", { name: "Tasks" })).toBeNull();
  await userEvent.click(group.getByRole("radio", { name: "Top bar" }));
  expect(header.getByRole("link", { name: "Tasks" })).toBeInTheDocument();
});


it("keeps the Windows sidebar pin state when Settings replaces navigation", async () => {
  render(<><DesktopTitlebar /><App /></>);
  const header = within(screen.getByRole("banner", { name: "Window" }));
  const toggle = header.getByRole("button", { name: "Collapse sidebar" });
  await userEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(screen.getByRole("link", { name: "Settings" }));
  expect(screen.getByRole("navigation", { name: "Settings" })).toBeInTheDocument();
  expect(toggle).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(screen.getByRole("button", { name: "Back to the main navigation" }));
  expect(screen.getByRole("navigation", { name: "Primary" })).toBeInTheDocument();
  expect(toggle).toHaveAttribute("aria-pressed", "false");
});
