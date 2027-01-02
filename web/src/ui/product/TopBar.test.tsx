import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TopBar } from "./TopBar";

function controls() {
  return {
    mac: true, sideHidden: false, canBack: true, canForward: true,
    onBack: vi.fn(), onForward: vi.fn(), onToggle: vi.fn(),
    backProps: { title: "Back ⌘[", onContextMenu: vi.fn() },
    forwardProps: { title: "Forward ⌘]", onContextMenu: vi.fn() },
    toggleProps: { title: "Collapse sidebar ⌃⌘S", onContextMenu: vi.fn() },
  };
}

it("adds Mac titles and menus while keeping each control's click action", () => {
  const props = controls();
  render(<TopBar {...props} />);
  for (const [name, menu, click] of [
    ["Back", props.backProps, props.onBack],
    ["Forward", props.forwardProps, props.onForward],
    ["Collapse sidebar", props.toggleProps, props.onToggle],
  ] as const) {
    const button = screen.getByRole("button", { name });
    expect(button).toHaveAttribute("title", menu.title);
    fireEvent.contextMenu(button);
    expect(menu.onContextMenu).toHaveBeenCalledOnce();
    fireEvent.click(button);
    expect(click).toHaveBeenCalledOnce();
  }
});

it("omits menus on disabled arrows and outside the Mac shell", () => {
  const props = controls();
  const { rerender } = render(<TopBar {...props} canBack={false} canForward={false} />);
  for (const name of ["Back", "Forward"]) {
    const button = screen.getByRole("button", { name });
    expect(button).toBeDisabled();
    fireEvent.contextMenu(button);
  }
  rerender(<TopBar {...props} mac={false} />);
  for (const button of screen.getAllByRole("button")) {
    expect(button).not.toHaveAttribute("title");
    fireEvent.contextMenu(button);
  }
  expect(props.backProps.onContextMenu).not.toHaveBeenCalled();
  expect(props.forwardProps.onContextMenu).not.toHaveBeenCalled();
  expect(props.toggleProps.onContextMenu).not.toHaveBeenCalled();
});
