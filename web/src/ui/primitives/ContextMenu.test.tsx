import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useContextMenu, type ContextItem } from "./ContextMenu";

const select = vi.fn();
const activate = vi.fn();
const choices: readonly ContextItem[] = [
  { label: "Open", shortcut: "↩", onSelect: select },
  "-",
  { label: "Unavailable", disabled: true, onSelect: select },
  { label: "Rename", shortcut: null },
  { label: "Remove" },
  { label: "Colour", items: [
    { label: "Blue", checked: false, swatch: "c1" },
    { label: "Green", checked: true, swatch: "c2", onSelect: select },
  ] },
];

function Demo({ name = "Work", items = () => choices }: { name?: string; items?: () => readonly ContextItem[] }) {
  const { menu, ...handlers } = useContextMenu(name, items);
  return <button {...handlers} onClick={activate}>{name}{menu}</button>;
}

const work = () => screen.getByText("Work");
const colour = () => screen.getByRole("menuitem", { name: "Colour" });
const key = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

beforeEach(() => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Mac context menu", () => {
  it("reads current items on demand and leaves empty menus alone", () => {
    const items = vi.fn<() => readonly ContextItem[]>().mockReturnValue([]);
    render(<Demo items={items} />);
    expect(items).not.toHaveBeenCalled();
    expect(fireEvent.contextMenu(work())).toBe(true);
    expect(fireEvent.keyDown(work(), { key: "ContextMenu" })).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
    items.mockReturnValue([{ label: "Shown", checked: true }]);
    expect(fireEvent.contextMenu(work())).toBe(false);
    expect(screen.getByRole("menuitemcheckbox")).toHaveAttribute("aria-checked", "true");
  });

  it.each(["browser", "Windows", "Linux"])("leaves %s controls alone", (platform) => {
    if (platform === "browser") vi.unstubAllGlobals();
    else vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    const items = vi.fn(() => choices);
    render(<Demo items={items} />);
    expect(fireEvent.contextMenu(work())).toBe(true);
    expect(fireEvent.keyDown(work(), { key: "F10", shiftKey: true })).toBe(true);
    fireEvent.click(work(), { ctrlKey: true });
    expect(activate).toHaveBeenCalledOnce();
    expect(items).not.toHaveBeenCalled();
  });

  it("portals at the pointer and consumes Control-click and the menu choice", () => {
    const { container } = render(<Demo />);
    fireEvent.contextMenu(work(), { ctrlKey: true, clientX: 43, clientY: 55 });
    fireEvent.click(work(), { ctrlKey: true });
    const menu = screen.getByRole("menu");
    expect(container).not.toContainElement(menu);
    expect(menu).toHaveStyle({ left: "43px", top: "55px" });
    expect(screen.getByRole("separator")).toBeInTheDocument();
    expect(screen.getByText("↩")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Unavailable"));
    expect(select).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Open"));
    expect(select).toHaveBeenCalledOnce();
    expect(activate).not.toHaveBeenCalled();
    expect(work()).toHaveFocus();
  });

  it("wraps, skips disabled rows, searches by prefix and restores focus on Tab", async () => {
    render(<Demo />);
    work().focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    expect(screen.getByRole("menuitem", { name: "Open" })).toHaveFocus();
    key("ArrowUp");
    expect(colour()).toHaveFocus();
    key("ArrowDown");
    key("ArrowDown");
    expect(screen.getByRole("menuitem", { name: "Rename" })).toHaveFocus();
    key("End");
    expect(colour()).toHaveFocus();
    key("Home");
    await userEvent.keyboard("rem");
    expect(screen.getByRole("menuitem", { name: "Remove" })).toHaveFocus();
    key("Tab");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(work()).toHaveFocus();
  });

  it.each(["ArrowRight", "Enter", " "])("opens with %j and closes one level at a time", (open) => {
    render(<Demo />);
    work().focus();
    key("ContextMenu");
    key("End");
    expect(colour()).toHaveAttribute("aria-haspopup", "menu");
    key(open);
    expect(colour()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("menuitemradio", { checked: false })).toHaveFocus();
    key("ArrowLeft");
    expect(colour()).toHaveFocus();
    key(open);
    key("Escape");
    expect(colour()).toHaveAttribute("aria-expanded", "false");
    key(open);
    key("ArrowDown");
    expect(screen.getByRole("menuitemradio", { checked: true })).toHaveFocus();
    key(open === " " ? " " : "Enter");
    expect(select).toHaveBeenCalledOnce();
    expect(activate).not.toHaveBeenCalled();
    expect(work()).toHaveFocus();
  });

  it("flips at the window edges and clamps a hovered submenu", async () => {
    vi.stubGlobal("innerWidth", 900);
    vi.stubGlobal("innerHeight", 600);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.tagName === "BUTTON" ? new DOMRect(692, 550, 188, 26) : new DOMRect(0, 0, 200, 150);
    });
    render(<Demo />);
    fireEvent.contextMenu(work(), { clientX: 886, clientY: 594 });
    expect(screen.getByRole("menu")).toHaveStyle({ left: "686px", top: "442px" });
    fireEvent.mouseEnter(colour());
    expect(screen.getByRole("menu", { name: "Colour" })).toHaveStyle({ left: "484px", top: "442px" });
    fireEvent.mouseEnter(screen.getByText("Rename"));
    await waitFor(() => expect(screen.getAllByRole("menu")).toHaveLength(1));
  });

  it("replaces another menu and keeps the original focus until an action moves it", () => {
    render(<><input /><Demo /><Demo name="Home" items={() => [{ label: "Edit", onSelect: () => screen.getByText("Home").focus() }]} /></>);
    const field = screen.getByRole("textbox");
    field.focus();
    fireEvent.contextMenu(work());
    fireEvent.contextMenu(screen.getByText("Home"));
    expect(screen.getByRole("menu")).toHaveAccessibleName("Home");
    key("Escape");
    expect(field).toHaveFocus();
    fireEvent.contextMenu(screen.getByText("Home"));
    fireEvent.click(screen.getByText("Edit"));
    expect(screen.getByText("Home")).toHaveFocus();
  });

  it("anchors to the focused control and lets the chosen dialog take focus", () => {
    function WithDialog() {
      const [show, setShow] = useState(false);
      return (
        <>
          <Demo items={() => [{ label: "Edit", onSelect: () => setShow(true) }]} />
          {show && <div role="dialog"><input autoFocus /></div>}
        </>
      );
    }
    render(<WithDialog />);
    vi.spyOn(work(), "getBoundingClientRect").mockReturnValue(new DOMRect(33, 40, 100, 26));
    work().focus();
    key("ContextMenu");
    expect(screen.getByRole("menu")).toHaveStyle({ left: "33px", top: "66px" });
    key("Enter");
    expect(screen.getByRole("textbox")).toHaveFocus();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("dismisses on outside presses, scroll, resize and window blur", () => {
    render(<><Demo /><div className="topbar-drag" data-tauri-drag-region>Drag</div></>);
    for (const dismiss of [
      () => fireEvent.pointerDown(screen.getByText("Drag")),
      () => fireEvent.mouseDown(document.body),
      () => fireEvent.scroll(document.body),
      () => fireEvent.resize(window),
      () => fireEvent.blur(window),
    ]) {
      fireEvent.contextMenu(work());
      fireEvent.pointerDown(screen.getByRole("menu"));
      expect(screen.getByRole("menu")).toBeInTheDocument();
      dismiss();
      expect(screen.queryByRole("menu")).toBeNull();
    }
  });
});

it("keeps the keyboard focus outline on the active item", async () => {
  const style = document.createElement("style");
  style.textContent = "button { outline: 2px solid black }" + (await import("../../styles/context-menu.css?raw")).default;
  try {
    render(<Demo />);
    work().focus();
    key("ContextMenu");
    key("ArrowDown");
    const rename = screen.getByRole("menuitem", { name: "Rename" });
    expect(rename).toHaveFocus();
    document.head.append(style);
    expect(getComputedStyle(rename).outline).toBe("2px solid black");
  } finally {
    style.remove();
  }
});

it("keeps Colour open when crossing a neighbouring row into its submenu", () => {
  vi.useFakeTimers();
  try {
    render(<Demo />);
    fireEvent.contextMenu(work());
    fireEvent.mouseEnter(colour());
    fireEvent.mouseEnter(screen.getByText("Remove"));
    fireEvent.mouseEnter(screen.getByRole("menu", { name: "Colour" }));
    act(() => vi.advanceTimersByTime(500));
    expect(colour()).toHaveAttribute("aria-expanded", "true");
  } finally {
    vi.useRealTimers();
  }
});

it("describes a shortcut even when only its visible hint is supplied", () => {
  render(<Demo />);
  fireEvent.contextMenu(work());
  expect(screen.getByRole("menuitem", { name: "Open" })).toHaveAccessibleDescription("↩");
  expect(screen.getByRole("menuitem", { name: "Rename" })).not.toHaveAccessibleDescription();
});
