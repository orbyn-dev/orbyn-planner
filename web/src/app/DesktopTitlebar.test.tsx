import { DEFAULT_ASSISTANT } from "../state/assistantProfile";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopTitlebar } from "./DesktopTitlebar";
import { registerShellNavigation, runShellNavigation } from "./desktopShell";
import { registerShellChrome, type ShellChromeSnapshot } from "./shellChrome";
import type { SyncStatus } from "../features/sync";
import { registerSidebarControls } from "./sidebarControls";
import { Modal } from "../ui/primitives/Modal";

let invoke: ReturnType<typeof vi.fn>;
const cleanups: Array<() => void> = [];
beforeEach(() => {
  let maximized = false;
  invoke = vi.fn((_command: string, args: { action: string }) => {
    if (args.action === "toggle_maximize") maximized = !maximized;
    return Promise.resolve(maximized);
  });
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke };
});
afterEach(() => {
  act(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });
  vi.restoreAllMocks();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});
function registerApp() {
  const back = vi.fn();
  const forward = vi.fn();
  const toggle = vi.fn();
  const initial = { canGoBack: true, canGoForward: false, back, forward };
  const navigation = registerShellNavigation(initial);
  const sidebar = registerSidebarControls({ pinned: true, expanded: true, toggle });
  cleanups.push(navigation.unregister, sidebar.unregister);
  return { back, forward, toggle, initial, navigation, sidebar };
}

/** What a running shell publishes; a test changes the parts it is about. */
function publish(over: Partial<ShellChromeSnapshot> = {}) {
  const snapshot: ShellChromeSnapshot = {
    sync: { status: { kind: "local" }, retry: vi.fn(), waiting: [] }, action: null, path: "/today", navigate: vi.fn(), due: 0, unread: 0,
    openSearch: vi.fn(), account: null, signIn: vi.fn(), sidebarPages: [], assistant: DEFAULT_ASSISTANT, ...over,
  };
  const entry = registerShellChrome(snapshot);
  cleanups.push(entry.unregister);
  return { ...snapshot, update: entry.update };
}

describe("Windows title row with tabs", () => {
  it("draws every icon but the mark and assistant face with Lucide, at the sizes Orbyn Notes uses for the window buttons", async () => {
    registerApp();
    publish();
    render(<DesktopTitlebar />);
    const glyph = (name: string) => screen.getByRole("button", { name }).querySelector("svg")!;
    for (const [name, lucide, size] of [["Minimize window", "lucide-minus", 12], ["Maximize window", "lucide-square", 10], ["Close window", "lucide-x", 13]] as const) {
      expect(glyph(name)).toHaveClass(lucide);
      expect(glyph(name)).toHaveStyle({ width: `${size}px`, height: `${size}px` });
    }
    await userEvent.click(screen.getByRole("button", { name: "Maximize window" }));
    await screen.findByRole("button", { name: "Restore window" });
    expect(glyph("Restore window")).toHaveClass("lucide-copy");
    expect(glyph("Restore window")).toHaveStyle({ width: "11px", height: "11px" });
    const brand = screen.getByText("Orbyn Planner").parentElement!;
    const drawn = [...screen.getByRole("banner", { name: "Window" }).querySelectorAll("svg")].filter((svg) => !brand.contains(svg));
    expect(drawn.length).toBeGreaterThanOrEqual(8);
    const face = screen.getByRole("link", { name: "Orb, assistant" }).querySelector(".ap-face");
    expect(face).toBeTruthy();
    for (const svg of drawn) if (svg !== face) expect(svg).toHaveClass("lucide");
  });

  it("shows the mark and name, and no tabs or profile before the planner is open", async () => {
    render(<DesktopTitlebar />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("desktop_shell", { action: "ready" }));
    const brand = screen.getByText("Orbyn Planner").parentElement!;
    expect(brand.querySelectorAll("svg")).toHaveLength(1);
    expect(brand.querySelectorAll("svg g rect")).toHaveLength(4); // timeline spine and three entries
    expect(brand.querySelector("circle[fill='var(--blue-solid)']")).not.toBeNull();
    expect(screen.queryByRole("navigation", { name: "Primary" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Profile/ })).toBeNull();
  });

  it("keeps captions usable through auth while app navigation is unavailable", async () => {
    render(<DesktopTitlebar />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("desktop_shell", { action: "ready" }));
    const header = screen.getByRole("banner", { name: "Window" });
    expect(within(header).queryByRole("button", { name: "Search or add" })).toBeNull();
    for (const name of ["Collapse sidebar", "Back", "Forward"]) expect(within(header).getByRole("button", { name })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Minimize window" }));
    expect(invoke).toHaveBeenCalledWith("desktop_shell", { action: "minimize" });
    await userEvent.click(screen.getByRole("button", { name: "Maximize window" }));
    await userEvent.click(await screen.findByRole("button", { name: "Restore window" }));
    expect(await screen.findByRole("button", { name: "Maximize window" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Close window" }));
    expect(invoke).toHaveBeenCalledWith("desktop_shell", { action: "close" });
  });

  it("uses the shared sidebar action and real navigation availability", async () => {
    const app = registerApp();
    render(<DesktopTitlebar />);
    expect(screen.getByRole("button", { name: "Forward" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(app.back).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(app.toggle).toHaveBeenCalledOnce();
    act(() => {
      app.navigation.update({ ...app.initial, canGoBack: false, canGoForward: true });
      app.sidebar.update({ pinned: false, expanded: false, toggle: app.toggle });
    });
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Forward" }));
    expect(app.forward).toHaveBeenCalledOnce();
    act(() => app.navigation.unregister());
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeDisabled();
  });

  it("draws the tabs, and opens pages, search and notifications through the shell", async () => {
    registerApp();
    const app = publish({ path: "/projects/garden", due: 5, unread: 2 });
    render(<DesktopTitlebar />);
    const tabs = within(screen.getByRole("navigation", { name: "Primary" }));
    expect(tabs.getAllByRole("link").map((l) => l.getAttribute("aria-label"))).toEqual(["Today", "Orb, assistant", "Tasks, 5 due", "Calendar", "Projects", "Progress"]);
    expect(tabs.getByRole("link", { name: "Projects" })).toHaveAttribute("aria-current", "page");
    await userEvent.click(tabs.getByRole("link", { name: "Calendar" }));
    expect(app.navigate).toHaveBeenLastCalledWith("/calendar");
    await userEvent.click(screen.getByRole("link", { name: "Notifications, 2 unread" }));
    expect(app.navigate).toHaveBeenLastCalledWith("/notifications");
    await userEvent.click(screen.getByRole("button", { name: "Search or add" }));
    expect(app.openSearch).toHaveBeenCalledOnce();
    act(() => app.update({ ...app, due: 0, unread: 0 }));
    expect(tabs.getByRole("link", { name: "Tasks" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Notifications" })).toBeInTheDocument();
  });

  it("keeps healthy sync out of the row and shows only what needs attention", () => {
    registerApp();
    const app = publish();
    render(<DesktopTitlebar />);
    const header = screen.getByRole("banner", { name: "Window" });
    const show = (status: SyncStatus) => act(() => app.update({ ...app, sync: { ...app.sync, status } }));
    for (const quiet of [{ kind: "local" }, { kind: "synced", devices: 3 }, { kind: "syncing" }] satisfies SyncStatus[]) {
      show(quiet);
      expect(within(header).queryByRole("status")).toBeNull();
    }
    for (const [loud, words] of [[{ kind: "offline", waiting: 0 }, "Offline"], [{ kind: "unsaved", reason: "The disk is full" }, "save on this device"], [{ kind: "error" }, "sync"], [{ kind: "memory" }, "Not saved on this device"]] satisfies [SyncStatus, string][]) {
      show({ kind: "local" }); // a shown state is held for a second, so each starts from a quiet row
      show(loud);
      expect(within(header).getByRole("status")).toHaveTextContent(words);
    }
  });

  it("opens the profile menu: who, sync, sign in, theme, Settings and Quit", async () => {
    registerApp();
    const app = publish();
    render(<DesktopTitlebar />);
    const button = screen.getByRole("button", { name: "Profile, Local workspace" });
    await userEvent.click(button);
    const menu = within(screen.getByRole("dialog", { name: "Profile" }));
    expect(menu.getByText("On this device only")).toBeInTheDocument();
    await userEvent.click(menu.getByRole("radio", { name: "Dim" }));
    expect(document.documentElement.dataset.theme).toBe("dim");
    expect(localStorage.getItem("orbyn-planner.dark-theme")).toBe("dim");
    expect(menu.getByRole("radio", { name: "Dim" })).toBeChecked();
    await userEvent.keyboard("{ArrowRight}");
    expect(menu.getByRole("radio", { name: "System" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button).toHaveFocus();
    await userEvent.click(button);
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(app.signIn).toHaveBeenCalledOnce();
    await userEvent.click(button);
    await userEvent.click(screen.getByRole("button", { name: /^Settings/ }));
    expect(app.navigate).toHaveBeenLastCalledWith("/settings");
    await userEvent.click(button);
    await userEvent.click(screen.getByRole("button", { name: "Quit Planner" }));
    expect(invoke).toHaveBeenLastCalledWith("desktop_shell", { action: "close" });
  });

  it("names the signed-in person and offers Account instead of Sign in", async () => {
    registerApp();
    const app = publish({ account: { name: "Sam Arden", email: "sam@example.test" }, sync: { status: { kind: "synced", devices: 3 }, retry: vi.fn(), waiting: [] } });
    render(<DesktopTitlebar />);
    await userEvent.click(screen.getByRole("button", { name: "Profile, Sam Arden" }));
    expect(screen.getByText("Synced · 3 devices")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Account" }));
    expect(app.navigate).toHaveBeenLastCalledWith("/settings");
  });

  it("blocks app navigation and sidebar actions behind a modal but preserves native controls", async () => {
    const app = registerApp();
    function Example() {
      const [open, setOpen] = useState(true);
      return <><div id="root">Planner content</div><DesktopTitlebar />
        {open && <Modal label="Existing dialog" onClose={() => setOpen(false)}>
          <input aria-label="Task title" /><button onClick={() => setOpen(false)}>Done</button>
        </Modal>}</>;
    }
    render(<Example />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Back" })).toBeDisabled());
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Minimize window" })).toBeEnabled();
    runShellNavigation("back");
    expect(app.back).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(app.toggle).not.toHaveBeenCalled();
    const editor = screen.getByRole("textbox", { name: "Task title" });
    await userEvent.click(editor);
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Back" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(app.back).toHaveBeenCalledOnce();
  });

  it("gates the published sync controls and page action behind a modal, keeping native controls usable", async () => {
    registerApp();
    const retry = vi.fn();
    const action = vi.fn();
    const app = publish({
      sync: { status: { kind: "error" }, retry, waiting: [] },
      action: { label: "Add task", icon: "plus", onClick: action },
    });
    function Example() {
      const [open, setOpen] = useState(true);
      return <><DesktopTitlebar />
        {open && <Modal label="Existing dialog" onClose={() => setOpen(false)}><button onClick={() => setOpen(false)}>Done</button></Modal>}</>;
    }
    render(<Example />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toBeDisabled());
    expect(screen.getByRole("button", { name: "Add task" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await userEvent.click(screen.getByRole("button", { name: "Add task" }));
    await userEvent.click(screen.getByText("Calendar"));
    expect(app.navigate).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^Profile/ })).toBeDisabled();
    expect(retry).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Minimize window" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await userEvent.click(screen.getByRole("button", { name: "Add task" }));
    expect(retry).toHaveBeenCalledOnce();
    expect(action).toHaveBeenCalledOnce();
  });

  it("drags only empty header space and double-clicks it to maximize", async () => {
    render(<DesktopTitlebar />);
    const header = screen.getByRole("banner", { name: "Window" });
    invoke.mockClear();
    fireEvent.mouseDown(screen.getByRole("button", { name: "Minimize window" }), { button: 0, detail: 1 });
    fireEvent.mouseDown(header, { button: 2, detail: 1 });
    expect(invoke).not.toHaveBeenCalled();
    fireEvent.mouseDown(header, { button: 0, detail: 1 });
    expect(invoke).toHaveBeenCalledWith("desktop_shell", { action: "drag" });
    fireEvent.mouseDown(header, { button: 0, detail: 2 });
    expect(invoke).toHaveBeenCalledWith("desktop_shell", { action: "toggle_maximize" });
    await screen.findByRole("button", { name: "Restore window" });
  });

  it("restores the native frame if readiness or a later control fails", async () => {
    invoke.mockRejectedValueOnce(new Error("frame setup failed"));
    render(<DesktopTitlebar />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Window controls unavailable.");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("desktop_shell", { action: "fallback" }));
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    invoke.mockRejectedValueOnce(new Error("close failed"));
    await userEvent.click(screen.getByRole("button", { name: "Close window" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(invoke).toHaveBeenLastCalledWith("desktop_shell", { action: "fallback" });
  });
});

it("the Windows title bar follows too", () => {
  registerApp();
  const chrome = publish();
  render(<DesktopTitlebar />);
  const link = screen.getByRole("link", { name: "Orb, assistant" });
  expect(link.querySelector(".ap-face circle")).toHaveAttribute("r", "17");
  const assistant = { name: "Ada", shape: "wide", color: "blue", status: "Needs you" } as const;
  act(() => chrome.update({ ...chrome, assistant }));
  expect(link).toHaveAccessibleName("Ada, assistant, needs you");
  expect(link.querySelector("rect")).toHaveAttribute("width", "40");
  act(() => chrome.update({ ...chrome, assistant: { ...assistant, status: "Paused" } }));
  expect(link).toHaveAccessibleName("Ada, assistant, paused");
});
