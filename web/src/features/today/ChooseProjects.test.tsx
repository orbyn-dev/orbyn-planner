import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Project } from "../../core/planner/types";
import { ChooseProjects } from "./ChooseProjects";

const now = new Date(2026, 10, 7, 10, 0); // Saturday 7 November
const project = (id: string, name: string, over: Partial<Project> = {}): Project => ({ id, name, colour: "c1", goal: null, sections: [], archived: false, ...over });
const all = [
  project("k", "Kitchen repaint", { colour: "c3", goal: "2026-11-28" }),
  project("s", "Spring launch", { goal: "2026-11-13" }),
  project("g", "Garden", { colour: "c2", goal: "2026-12-05" }),
  project("t", "Taxes", { colour: "c4", goal: "2026-11-06" }),
  project("r", "Reading list"),
  project("x", "Old move", { archived: true }),
];

function open(selected: string[] = ["s", "g"], projects: Project[] = all) {
  const onSave = vi.fn();
  const onClose = vi.fn();
  const view = (list: Project[]) => <ChooseProjects projects={list} selected={selected} now={now} onSave={onSave} onClose={onClose} />;
  const { rerender } = render(view(projects));
  return { onSave, onClose, update: (list: Project[]) => rerender(view(list)) };
}

const box = (name: string) => screen.getByRole<HTMLInputElement>("checkbox", { name });
const names = () => screen.getAllByRole("checkbox").map((b) => b.getAttribute("aria-label"));
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));

describe("ChooseProjects", () => {
  it("shows the title, the count and one row per active project with its colour and goal", () => {
    open();
    const dialog = screen.getByRole("dialog", { name: "Projects in focus" });
    expect(dialog).toHaveTextContent("2 of 3");
    expect(dialog).toHaveTextContent("Choose up to 3");
    expect(screen.queryByRole("checkbox", { name: "Old move" })).toBeNull();
    expect(box("Spring launch")).toBeChecked();
    expect(box("Taxes")).not.toBeChecked();
    expect(box("Garden").parentElement!.querySelector<HTMLElement>(".sw")!.style.background).toBe("var(--c2)");
    expect(box("Kitchen repaint")).toHaveAccessibleDescription("goal 28 Nov");
    expect(box("Reading list")).toHaveAccessibleDescription("no goal");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveClass("ghost");
    expect(screen.getByRole("button", { name: "Save" })).toHaveClass("btn");
  });

  it("names the weekday of a goal within six days, but always dates a past one", () => {
    open([]);
    expect(box("Spring launch")).toHaveAccessibleDescription("goal Friday");
    expect(box("Taxes")).toHaveAccessibleDescription("goal 6 Nov");
    expect(box("Reading list")).toHaveAccessibleDescription("no goal");
  });

  it("lists the chosen first in their order, then the rest, and never moves a row", () => {
    open(["g", "s"]);
    const order = ["Garden", "Spring launch", "Kitchen repaint", "Taxes", "Reading list"];
    expect(names()).toEqual(order);
    fireEvent.click(box("Garden"));
    fireEvent.click(box("Reading list"));
    expect(names()).toEqual(order);
  });

  it("saves in tick order: kept ones stay, new ones are appended, a re-tick goes to the end", () => {
    const { onSave } = open(["g", "s"]);
    fireEvent.click(box("Taxes"));
    save();
    expect(onSave).toHaveBeenLastCalledWith(["g", "s", "t"]);
    fireEvent.click(box("Garden"));
    fireEvent.click(box("Garden"));
    save();
    expect(onSave).toHaveBeenLastCalledWith(["s", "t", "g"]);
  });

  it("blocks a fourth tick by click, label or Space, while the row stays focusable", async () => {
    const user = userEvent.setup();
    const { onSave } = open(["s", "g", "t"]);
    const fourth = box("Reading list");
    expect(fourth).toHaveAttribute("aria-disabled", "true");
    expect(fourth).toBeEnabled();
    expect(box("Taxes")).not.toHaveAttribute("aria-disabled");
    await user.click(fourth);
    await user.click(screen.getByText("Reading list"));
    fourth.focus();
    expect(fourth).toHaveFocus();
    await user.keyboard(" ");
    expect(fourth).not.toBeChecked();
    expect(screen.getByText("3 of 3")).toBeInTheDocument();
    save();
    expect(onSave).toHaveBeenLastCalledWith(["s", "g", "t"]);

    await user.click(box("Garden"));
    expect(fourth).not.toHaveAttribute("aria-disabled");
    fourth.focus();
    await user.keyboard(" ");
    expect(fourth).toBeChecked();
  });

  it("drops missing and archived ids, and saves an empty list", () => {
    const { onSave } = open(["x", "gone", "s"]);
    expect(screen.getByText("1 of 3")).toBeInTheDocument();
    save();
    expect(onSave).toHaveBeenLastCalledWith(["s"]);
    fireEvent.click(box("Spring launch"));
    save();
    expect(onSave).toHaveBeenLastCalledWith([]);
  });

  it("stops counting a ticked project that is archived or removed while open", () => {
    const { onSave, update } = open(["s", "g", "t"]);
    update(all.filter((p) => p.id !== "t").map((p) => (p.id === "g" ? { ...p, archived: true } : p)));
    expect(screen.getByText("1 of 3")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Garden" })).toBeNull();
    expect(box("Reading list")).not.toHaveAttribute("aria-disabled");
    fireEvent.click(box("Reading list"));
    save();
    expect(onSave).toHaveBeenLastCalledWith(["s", "r"]);
  });

  it("closes on Cancel, Escape and a press outside, never saving", async () => {
    const user = userEvent.setup();
    const { onSave, onClose } = open();
    await user.click(box("Taxes"));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.keyboard("{Escape}");
    fireEvent.mouseDown(screen.getByRole("dialog"));
    fireEvent.mouseDown(screen.getByRole("dialog").parentElement!);
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("keeps a long name whole for assistive technology, and the buttons outside the scrolling list", () => {
    const long = "A very long project name ".repeat(8).trim();
    open([], [project("l", long)]);
    expect(box(long)).toBeInTheDocument();
    expect(screen.getByText(long)).toHaveClass("cp-name");
    const list = box(long).closest(".cp-opts")!;
    expect(list).not.toContainElement(screen.getByRole("button", { name: "Save" }));
  });

  it("tells two projects with the same name apart", () => {
    const { onSave } = open([], [project("a", "Home"), project("b", "Home")]);
    fireEvent.click(screen.getAllByRole("checkbox", { name: "Home" })[1]!);
    save();
    expect(onSave).toHaveBeenLastCalledWith(["b"]);
  });

  it("keeps the keyboard inside when the focused row is archived elsewhere", async () => {
    const user = userEvent.setup();
    const { onClose, update } = open();
    box("Garden").focus();
    update(all.map((p) => (p.id === "g" ? { ...p, archived: true } : p)));
    expect(box("Spring launch")).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Save" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("leaves focus alone when other rows change", () => {
    const { update } = open();
    box("Garden").focus();
    update([...all, project("n", "New roof")]);
    expect(box("Garden")).toHaveFocus();
  });

  it("wraps Tab from Save to the first row", async () => {
    const user = userEvent.setup();
    open();
    screen.getByRole("button", { name: "Save" }).focus();
    await user.tab();
    expect(box("Spring launch")).toHaveFocus();
  });

  it("makes the app behind it inert while open", () => {
    const root = document.body.appendChild(document.createElement("div"));
    root.id = "root";
    const { unmount } = render(<ChooseProjects projects={all} selected={[]} now={now} onSave={vi.fn()} onClose={vi.fn()} />);
    expect(root).toHaveAttribute("inert");
    unmount();
    expect(root).not.toHaveAttribute("inert");
    root.remove();
  });

  it("lists a project created while open at the end", () => {
    const { update } = open();
    update([project("n", "New roof"), ...all]);
    expect(names().at(-1)).toBe("New roof");
  });

  it("does not remember a blocked tick once a place frees up", () => {
    const { update } = open(["s", "g", "t"]);
    fireEvent.click(box("Reading list"));
    update(all.map((p) => (p.id === "g" ? { ...p, archived: true } : p)));
    expect(screen.getByText("2 of 3")).toBeInTheDocument();
    expect(box("Reading list")).not.toBeChecked();
  });
});
