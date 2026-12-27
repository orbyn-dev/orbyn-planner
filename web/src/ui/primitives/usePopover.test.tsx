import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { describe, expect, it } from "vitest";
import { usePopover } from "./usePopover";

function Demo() {
  const [open, setOpen] = useState(true);
  const anchor = useRef<HTMLButtonElement>(null);
  const pop = usePopover(open, () => setOpen(false), anchor);
  return (
    <>
      <button ref={anchor} onClick={() => setOpen(!open)}>Anchor</button>
      <p>outside</p>
      {open && <div ref={pop} role="dialog"><input aria-label="field" /></div>}
    </>
  );
}

describe("usePopover", () => {
  it("Escape closes and returns focus to the anchor", async () => {
    render(<Demo />);
    await userEvent.click(screen.getByLabelText("field"));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Anchor" })).toHaveFocus();
  });

  it("closes on a Mac drag-region press even when Tauri consumes mousedown", () => {
    render(<><Demo /><div className="topbar-drag" data-tauri-drag-region>Window drag area</div></>);
    fireEvent.pointerDown(screen.getByText("outside"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByText("Window drag area"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a click outside closes; a click inside does not", async () => {
    render(<Demo />);
    await userEvent.click(screen.getByLabelText("field"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await userEvent.click(screen.getByText("outside"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
