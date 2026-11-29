import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RouterProvider, useRouter } from "../../state/router";
import { TitleRow } from "./TitleRow";

function Harness({ hidden = false, onToggle = () => {} }: { hidden?: boolean; onToggle?: () => void }) {
  const { navigate, path, back, forward, canGoBack: canBack, canGoForward: canForward } = useRouter();
  return (
    <>
      <TitleRow sideHidden={hidden} onToggle={onToggle} canBack={canBack} canForward={canForward} onBack={back} onForward={forward} />
      <button onClick={() => navigate("/tasks")}>go tasks</button>
      <button onClick={() => navigate("/calendar")}>go calendar</button>
      <output>{path}</output>
    </>
  );
}

afterEach(() => window.history.replaceState(null, "", "/"));

describe("the window title row", () => {
  it("has the toggle, Back and Forward, with both arrows dimmed on the first screen", () => {
    render(<RouterProvider><Harness /></RouterProvider>);
    expect(screen.getByRole("button", { name: "Hide sidebar" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("button", { name: "Forward" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("button", { name: "Back" }).className).toContain("dim");
  });

  it("reads Show sidebar when the sidebar is hidden, and the toggle calls back", () => {
    const toggle = vi.fn();
    render(<RouterProvider><Harness hidden onToggle={toggle} /></RouterProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Show sidebar" }));
    expect(toggle).toHaveBeenCalledOnce();
  });

  it("Back and Forward move through the screens opened in this window", async () => {
    render(<RouterProvider><Harness /></RouterProvider>);
    fireEvent.click(screen.getByText("go tasks"));
    fireEvent.click(screen.getByText("go calendar"));
    expect(screen.getByRole("button", { name: "Back" }).getAttribute("aria-disabled")).toBe("false");
    expect(screen.getByRole("button", { name: "Forward" }).getAttribute("aria-disabled")).toBe("true");
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(screen.getByText("/tasks")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Forward" }).getAttribute("aria-disabled")).toBe("false");
    await userEvent.click(screen.getByRole("button", { name: "Forward" }));
    await waitFor(() => expect(screen.getByText("/calendar")).toBeInTheDocument());
  });

  it("a dimmed arrow does nothing", () => {
    const back = vi.spyOn(window.history, "go").mockImplementation(() => {});
    render(<RouterProvider><Harness /></RouterProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(back).not.toHaveBeenCalled();
    back.mockRestore();
  });
});
