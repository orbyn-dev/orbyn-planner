import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  DisclosureRow,
  IconButton,
  NativeButton,
  SearchPill,
  StatusPill,
  ToggleSwitch,
} from "./index";

// The native stylesheet and its import order, as text (the web project has no Node types).
const nodeFs = "node:fs";
const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(path: string, encoding: "utf8"): string };
const root = `${(globalThis as { process?: { cwd(): string } }).process!.cwd()}/src`;
const nativeCss = fs.readFileSync(`${root}/ui/native/native.css`, "utf8");
const mainSource = fs.readFileSync(`${root}/main.tsx`, "utf8");

describe("NativeButton", () => {
  it("renders variants and sizes, runs onClick, and hides its icon from the accessible name", async () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <NativeButton variant="primary" size="lg" icon={<span data-testid="btn-icon">+</span>} onClick={onClick}>Create</NativeButton>,
    );
    const btn = screen.getByRole("button", { name: "Create" });
    expect(btn).toHaveAttribute("data-variant", "primary");
    expect(btn).toHaveAttribute("data-size", "lg");
    expect(screen.getByTestId("btn-icon").parentElement).toHaveAttribute("aria-hidden", "true");
    await userEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(<NativeButton variant="danger" size="sm">Delete</NativeButton>);
    expect(screen.getByRole("button", { name: "Delete" })).toHaveAttribute("data-variant", "danger");
  });

  it("is disabled while busy, announces aria-busy and ignores clicks", async () => {
    const onClick = vi.fn();
    render(<NativeButton busy onClick={onClick}>Save</NativeButton>);
    const btn = screen.getByRole("button", { name: "Save" });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("aria-busy", "true");
    await userEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("is reached with Tab and activated with Enter", async () => {
    const onClick = vi.fn();
    render(<NativeButton onClick={onClick}>Send</NativeButton>);
    await userEvent.tab();
    const btn = screen.getByRole("button", { name: "Send" });
    expect(btn).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("IconButton", () => {
  it("takes its name from label, runs onClick, and shows aria-pressed and disabled", async () => {
    const onClick = vi.fn();
    const { rerender } = render(<IconButton label="More actions" icon={<span aria-hidden="true">…</span>} onClick={onClick} />);
    const btn = screen.getByRole("button", { name: "More actions" });
    expect(btn).not.toHaveAttribute("aria-pressed");
    await userEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(<IconButton label="More actions" icon={<span aria-hidden="true">…</span>} aria-pressed onClick={onClick} />);
    expect(btn).toHaveAttribute("aria-pressed", "true");

    rerender(<IconButton label="More actions" icon={<span aria-hidden="true">…</span>} disabled onClick={onClick} />);
    expect(btn).toBeDisabled();
    await userEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("a small icon button stays at least the 24 px minimum target in CSS", () => {
    render(<IconButton size="sm" label="Previous" icon={<span aria-hidden="true">‹</span>} />);
    expect(screen.getByRole("button", { name: "Previous" })).toHaveClass("native-icon-btn-sm");
  });
});

describe("StatusPill", () => {
  it.each<["neutral" | "amber" | "red", boolean]>([["neutral", false], ["amber", true], ["red", false]])(
    "renders the %s tone with its data-tone, optional dot and label",
    (tone, dot) => {
      const { container } = render(<StatusPill tone={tone} dot={dot}>Status {tone}</StatusPill>);
      const pill = container.querySelector<HTMLElement>(".native-status-pill")!;
      expect(pill).toHaveAttribute("data-tone", tone);
      expect(pill.querySelector(".native-status-pill-dot") !== null).toBe(dot);
      expect(screen.getByText(`Status ${tone}`)).toBeInTheDocument();
      expect(screen.queryByRole("button")).toBeNull();
    },
  );

  it("renders an optional icon instead of a dot and keeps custom classes", () => {
    const { container } = render(<StatusPill tone="amber" icon={<span data-testid="pill-icon" />} className="mine">Overdue</StatusPill>);
    expect(container.querySelector(".native-status-pill")).toHaveClass("native-status-pill", "mine");
    expect(screen.getByTestId("pill-icon").parentElement).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector(".native-status-pill-dot")).toBeNull();
  });
});

describe("SearchPill", () => {
  it("is a labelled searchbox: typing swaps the shortcut for Clear, which empties it and returns focus", async () => {
    const onClear = vi.fn();
    function Harness() {
      const [query, setQuery] = useState("");
      return <SearchPill value={query} onChange={setQuery} placeholder="Filter tasks" shortcut="⌘K" onClear={onClear} />;
    }
    render(<Harness />);
    const input = screen.getByRole("searchbox", { name: "Filter tasks" });
    expect(screen.getByText("⌘K")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();

    await userEvent.type(input, "native");
    expect(input).toHaveValue("native");
    expect(screen.queryByText("⌘K")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(input).toHaveValue("");
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(input).toHaveFocus();
    expect(screen.getByText("⌘K")).toBeInTheDocument();
  });

  it("is disabled when disabled", () => {
    render(<SearchPill value="" onChange={() => undefined} placeholder="Search" disabled />);
    expect(screen.getByRole("searchbox", { name: "Search" })).toBeDisabled();
  });
});

describe("ToggleSwitch", () => {
  it("is a switch: click, label and Space toggle it; disabled does not", async () => {
    const onChange = vi.fn();
    function Harness() {
      const [on, setOn] = useState(false);
      return (
        <ToggleSwitch
          checked={on}
          onChange={(next) => { setOn(next); onChange(next); }}
          label="Reminders"
          description="Notify while the app is open"
        />
      );
    }
    const { rerender } = render(<Harness />);
    const sw = screen.getByRole("switch", { name: "Reminders" });
    expect(sw).toHaveAttribute("aria-checked", "false");
    expect(sw).toHaveAccessibleDescription("Notify while the app is open");

    await userEvent.click(sw);
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(sw).toHaveAttribute("aria-checked", "true");

    fireEvent.click(screen.getByText("Reminders"));
    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(sw).toHaveAttribute("aria-checked", "false");

    sw.focus();
    await userEvent.keyboard(" ");
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(sw).toHaveAttribute("aria-checked", "true");

    onChange.mockClear();
    rerender(<ToggleSwitch checked={false} onChange={onChange} label="Reminders" disabled />);
    const disabled = screen.getByRole("switch", { name: "Reminders" });
    expect(disabled).toBeDisabled();
    await userEvent.click(disabled);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("DisclosureRow", () => {
  it("toggles with click and keyboard, wires aria-expanded and aria-controls, and keeps the action separate", async () => {
    const onOpenChange = vi.fn();
    const onAction = vi.fn();
    render(
      <DisclosureRow
        title="Deleted tasks"
        count={2}
        meta="30 days"
        action={<button type="button" onClick={onAction}>Empty</button>}
        onOpenChange={onOpenChange}
      >
        <p>Hidden body</p>
      </DisclosureRow>,
    );
    const trigger = screen.getByRole("button", { name: /Deleted tasks/ });
    const panelId = trigger.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    const panel = document.getElementById(panelId!);
    expect(panel).not.toBeNull();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(panel).toHaveAttribute("hidden");
    expect(panel).toHaveAttribute("role", "region");
    expect(panel).toHaveAttribute("aria-labelledby", trigger.id);
    expect(screen.getByText("Hidden body")).not.toBeVisible();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("30 days")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Empty" }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(onOpenChange).not.toHaveBeenCalled();

    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(panel).not.toHaveAttribute("hidden");
    expect(screen.getByText("Hidden body")).toBeVisible();
    expect(onOpenChange).toHaveBeenLastCalledWith(true);

    trigger.focus();
    await userEvent.keyboard("{Enter}");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(panel).toHaveAttribute("hidden");
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("supports controlled state and defaultOpen, and opens initially with defaultOpen", () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <DisclosureRow title="Controlled" open={false} onOpenChange={onOpenChange}>
        <span>Body</span>
      </DisclosureRow>,
    );
    const trigger = screen.getByRole("button", { name: "Controlled" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    rerender(
      <DisclosureRow title="Controlled" open onOpenChange={onOpenChange}>
        <span>Body</span>
      </DisclosureRow>,
    );
    expect(trigger).toHaveAttribute("aria-expanded", "true");
  });

  it("renders expanded initially when defaultOpen is true", () => {
    render(
      <DisclosureRow title="Initially open" defaultOpen>
        <span>Expanded body</span>
      </DisclosureRow>,
    );
    const openTrigger = screen.getByRole("button", { name: "Initially open" });
    expect(openTrigger).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(openTrigger.getAttribute("aria-controls")!)).not.toHaveAttribute("hidden");
  });
});

describe("native kit styles", () => {
  it("is imported after app.css, so tokens and base controls are in place first", () => {
    const tokens = mainSource.indexOf("./styles/tokens.css");
    const app = mainSource.indexOf("./styles/app.css");
    const native = mainSource.indexOf("./ui/native/native.css");
    expect(tokens).toBeGreaterThan(-1);
    expect(app).toBeGreaterThan(tokens);
    expect(native).toBeGreaterThan(app);
  });

  it("uses only Planner tokens: no literal colours, lengths or durations", () => {
    expect(nativeCss).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(nativeCss).not.toMatch(/\brgba?\(/i);
    expect(nativeCss).not.toMatch(/\bhsla?\(/i);
    expect(nativeCss).not.toMatch(/\b\d+(?:\.\d+)?px\b/);
    expect(nativeCss).not.toMatch(/\b\d+(?:\.\d+)?(?:ms|s)\b/);
  });

  it("status pills are borderless soft fills at the 600 badge weight, and buttons and search pills are 32 px", () => {
    expect(nativeCss).toMatch(/\.native-status-pill \{[^}]*border: 0/);
    expect(nativeCss).not.toMatch(/\.native-status-pill \{[^}]*box-shadow/);
    expect(nativeCss).toContain("font-weight: var(--fw-semibold)");
    expect(nativeCss).toContain(".native-btn-md { height: var(--sp-32)");
    expect(nativeCss).toContain(".native-search-pill {");
    expect(nativeCss).toMatch(/\.native-search-pill \{[^}]*height: var\(--sp-32\)/);
  });

  it("defines every primitive class and keeps focus, touch and reduced-motion forms", () => {
    for (const cls of ["native-btn", "native-icon-btn", "native-status-pill", "native-search-pill", "native-toggle-track", "native-disclosure-trigger", "native-popover-surface"]) {
      expect(nativeCss, cls).toContain(`.${cls}`);
    }
    expect(nativeCss).toContain(":focus-visible");
    expect(nativeCss).toContain("@media (pointer: coarse)");
    expect(nativeCss).toContain("min-height: var(--sp-44)");
    expect(nativeCss).toContain("@media (prefers-reduced-motion: reduce)");
    expect(nativeCss).toContain("var(--m-reduce)");
  });
});

