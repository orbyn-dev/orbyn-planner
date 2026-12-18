import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { ListColour } from "../../core/planner/types";
import { EventColourPicker } from "./EventAppearance";

it("uses one Tab stop and arrow-key selection for event colours", async () => {
  function Example() {
    const [colour, setColour] = useState<ListColour | null>(null);
    return <><EventColourPicker value={colour} onChange={setColour} /><button>After colours</button></>;
  }
  render(<Example />);
  await userEvent.tab();
  expect(screen.getByRole("radio", { name: "Calendar" })).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}");
  expect(screen.getByRole("radio", { name: "Blue" })).toHaveFocus();
  expect(screen.getByRole("radio", { name: "Blue" })).toHaveAttribute("aria-checked", "true");
  await userEvent.keyboard("{ArrowLeft}");
  await userEvent.keyboard("{ArrowUp}");
  expect(screen.getByRole("radio", { name: "Orange" })).toHaveFocus();
  expect(screen.getByRole("radio", { name: "Orange" })).toHaveAttribute("aria-checked", "true");
  await userEvent.tab();
  expect(screen.getByRole("button", { name: "After colours" })).toHaveFocus();
});

it("keeps all disabled colour choices out of the tab order", async () => {
  const change = vi.fn();
  render(<><EventColourPicker value="c2" onChange={change} disabled /><button>After colours</button></>);
  for (const choice of screen.getAllByRole("radio")) expect(choice).toBeDisabled();
  await userEvent.tab();
  expect(screen.getByRole("button", { name: "After colours" })).toHaveFocus();
  expect(change).not.toHaveBeenCalled();
});
