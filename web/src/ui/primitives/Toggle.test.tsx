import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Toggle } from "./Toggle";

describe("Toggle", () => {
  it("is a labelled switch: click flips it, `on` draws it on and `checked` is what it announces", () => {
    const onChange = vi.fn();
    const { rerender } = render(<Toggle label="Show completed tasks" on={false} onChange={onChange} />);
    const sw = screen.getByRole("switch", { name: "Show completed tasks" });
    expect(sw).toHaveAttribute("aria-checked", "false");
    expect(sw).not.toHaveClass("on");
    fireEvent.click(sw);
    expect(onChange).toHaveBeenLastCalledWith(true);

    // A blocked switch looks on but tells a screen reader it is off.
    rerender(<Toggle label="Show completed tasks" on checked={false} onChange={onChange} />);
    expect(sw).toHaveClass("on");
    expect(sw).toHaveAttribute("aria-checked", "false");
    fireEvent.click(sw);
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it("does nothing while disabled", () => {
    const onChange = vi.fn();
    render(<Toggle label="Reminders" on={false} onChange={onChange} disabled />);
    const sw = screen.getByRole("switch", { name: "Reminders" });
    expect(sw).toBeDisabled();
    fireEvent.click(sw);
    expect(onChange).not.toHaveBeenCalled();
  });
});

