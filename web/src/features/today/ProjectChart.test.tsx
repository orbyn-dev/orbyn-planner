import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Project, Task } from "../../core/planner/types";
import { projectProgress } from "../projects";
import { ProjectChart } from "./ProjectChart";

afterEach(cleanup);

const at = (month: number, day: number) => new Date(2026, month, day, 9).toISOString();
const task = (patch: Partial<Task>): Task => ({
  id: "t", title: "T", notes: "", listId: "l", due: null, priority: "none", done: false, completedAt: null,
  deletedAt: null, checklist: [], tags: [], projectId: "p", sectionId: null, repeat: null, reminder: null,
  completions: [], overrideOf: null, createdAt: at(10, 1), updatedAt: at(10, 1), ...patch,
});
const project = (goal: string | null): Project => ({ id: "p", name: "Garden", colour: "c1", goal, sections: [], archived: false });
const garden = [task({ id: "a", done: true, completedAt: at(10, 4) }), task({ id: "b" })];
const progressOf = (tasks: Task[], goal: string | null, now = new Date(2026, 10, 7, 10)) => projectProgress(tasks, project(goal), now)!;

function mount(progress = progressOf(garden, "2026-11-11"), detail = "goal Wednesday") {
  const view = render(<ProjectChart name="Garden" progress={progress} detail={detail} />);
  const slider = screen.getByRole("slider", { name: "Garden progress by day" });
  return {
    ...view, slider,
    value: () => slider.getAttribute("aria-valuetext"),
    sum: () => view.container.querySelector(".pc-row")!.textContent,
    press: (key: string, extra: object = {}) => fireEvent.keyDown(slider, { key, ...extra }),
  };
}

describe("ProjectChart", () => {
  it("reads today, then a day back and the first day, and describes the pace", () => {
    const { slider, value, press } = mount();
    expect(value()).toBe("Sat 7 Nov: 50%, 1 of 2 tasks");
    expect(slider).toHaveAccessibleDescription("50% done. Pace needed today: 60%.");
    expect(slider).toHaveAttribute("aria-valuemax", "6");
    expect(slider).toHaveAttribute("aria-valuenow", "6");
    expect(slider).toHaveAttribute("tabindex", "0");
    press("ArrowLeft");
    expect(value()).toBe("Fri 6 Nov: 50%, 1 of 2 tasks");
    press("Home");
    expect(value()).toBe("Sun 1 Nov: 0%, 0 of 2 tasks");
    expect(slider).toHaveAttribute("aria-valuenow", "0");
    expect(slider).toHaveAccessibleDescription("50% done. Pace needed today: 60%.");
  });

  it("shows today on the number line, and the day being read", () => {
    const { sum, press, container } = mount();
    expect(sum()).toBe("50%1 of 2 tasks · goal Wednesday");
    press("Home");
    expect(sum()).toBe("0%0 of 2 tasks · Sun 1 Nov");
    expect(container.querySelector(".pc-cross")).not.toBeNull();
    expect(container.querySelector("[aria-live]")).toBeNull();
    press("Escape");
    expect(sum()).toBe("50%1 of 2 tasks · goal Wednesday");
    expect(container.querySelector(".pc-cross")).toBeNull();
  });

  it("steps by day and week and stops at both ends", () => {
    const { value, press } = mount();
    press("ArrowRight");
    expect(value()).toBe("Sat 7 Nov: 50%, 1 of 2 tasks");
    press("PageDown");
    expect(value()).toBe("Sun 1 Nov: 0%, 0 of 2 tasks");
    press("ArrowDown");
    expect(value()).toBe("Sun 1 Nov: 0%, 0 of 2 tasks");
    press("ArrowUp");
    expect(value()).toBe("Mon 2 Nov: 0%, 0 of 2 tasks");
    press("PageUp");
    expect(value()).toBe("Sat 7 Nov: 50%, 1 of 2 tasks");
    press("Home");
    press("End");
    expect(value()).toBe("Sat 7 Nov: 50%, 1 of 2 tasks");
  });

  it("leaves other keys and browser shortcuts alone, and blur returns to today", () => {
    const { slider, value, press } = mount();
    expect(press("Tab")).toBe(true);
    for (const modifier of ["ctrlKey", "metaKey", "altKey", "shiftKey"]) expect(press("Home", { [modifier]: true })).toBe(true);
    expect(value()).toBe("Sat 7 Nov: 50%, 1 of 2 tasks");
    expect(press("Home")).toBe(false);
    fireEvent.blur(slider);
    expect(value()).toBe("Sat 7 Nov: 50%, 1 of 2 tasks");
  });

  it("draws no pace line and says nothing about pace without a goal", () => {
    const { slider, container } = mount(progressOf(garden, null), "no goal");
    expect(slider).toHaveAccessibleDescription("50% done.");
    expect(container.querySelector(".pc-pace")).toBeNull();
    expect(container.querySelector(".pc-xl")!.textContent).toBe("1 NovToday");
  });

  it("labels the goal at the end and Today only where it has room", () => {
    const axis = (goal: string) => {
      const text = mount(progressOf(garden, goal)).container.querySelector(".pc-xl")!.textContent;
      cleanup();
      return text;
    };
    expect(axis("2026-11-11")).toBe("1 NovToday11 Nov");
    expect(axis("2026-11-30")).toBe("1 Nov30 Nov");
    expect(axis("2026-11-05")).toBe("1 NovToday");
  });

  it("ends a passed goal's pace line at the goal", () => {
    const { container } = mount(progressOf(garden, "2026-11-04"));
    expect(container.querySelector(".pc-pace")).toHaveAttribute("d", "M0 100L50.00 0");
  });

  it("draws the history, today's dot and the read day where they belong", () => {
    const { container, press } = mount();
    const line = "0.00,100.00 30.00,100.00 30.00,50.00 60.00,50.00";
    expect(container.querySelector(".pc-line")).toHaveAttribute("points", line);
    expect(container.querySelector(".pc-area")).toHaveAttribute("points", `${line} 60.00,100 0,100`);
    const dots = () => [...container.querySelectorAll(".pc-pt")].map((dot) => dot.getAttribute("style"));
    const cross = () => container.querySelector(".pc-cross")?.getAttribute("style");
    expect(dots()).toEqual(["left: 60%; bottom: 50%;"]);
    press("Home");
    expect(cross()).toBe("left: 0%;");
    expect(dots()).toEqual(["left: 0%; bottom: 0%;", "left: 60%; bottom: 50%;"]);
    press("ArrowRight");
    press("ArrowRight");
    press("ArrowRight");
    expect(cross()).toBe("left: 30%;");
    expect(dots()).toEqual(["left: 30%; bottom: 50%;", "left: 60%; bottom: 50%;"]);
  });

  it("keeps the number line's size in hidden copies with no text of their own", () => {
    const old = new Date(2025, 0, 1, 9).toISOString();
    const { container } = mount(progressOf(garden.map((t) => ({ ...t, createdAt: old })), null), "no goal");
    const [today, widest] = [...container.querySelectorAll(".pc-size")];
    for (const sizer of [today!, widest!]) {
      expect(sizer).toHaveAttribute("aria-hidden", "true");
      expect(sizer.textContent!.trim()).toBe("");
    }
    const words = (sizer: Element) => [...sizer.querySelectorAll("[data-w]")].map((el) => el.getAttribute("data-w"));
    expect(words(today!)).toEqual(["50%", "1 of 2 tasks · no goal"]);
    expect(words(widest!)).toEqual(expect.arrayContaining(["100%", "2 of 2 tasks ·", "Wed", "00", "May", "0000"]));
  });

  it("stays on the read day when an earlier task moves the start and when midnight passes", () => {
    const { rerender, value, press } = mount();
    const show = (now: Date, tasks = garden) =>
      rerender(<ProjectChart name="Garden" progress={progressOf(tasks, "2026-11-11", now)} detail="goal Wednesday" />);
    press("ArrowLeft");
    expect(value()).toBe("Fri 6 Nov: 50%, 1 of 2 tasks");
    show(new Date(2026, 10, 7, 10), [...garden, task({ id: "c", createdAt: at(9, 28) })]);
    expect(value()).toBe("Fri 6 Nov: 33%, 1 of 3 tasks");
    show(new Date(2026, 10, 8, 10));
    expect(value()).toBe("Fri 6 Nov: 50%, 1 of 2 tasks");
  });

  it("draws a one-day project as a point", () => {
    const only = [task({ createdAt: at(10, 7) })];
    const { container, value, press } = mount(progressOf(only, null), "no goal");
    press("Home");
    expect(value()).toBe("Sat 7 Nov: 0%, 0 of 1 task");
    expect(container.querySelector(".pc-pt")).toHaveAttribute("style", "left: 0%; bottom: 0%;");
    expect(container.innerHTML).not.toMatch(/NaN|Infinity/);
  });

  it("reads the nearest day under the pointer, never past today, and returns on leave or cancel", () => {
    const { container, value } = mount();
    const plot = container.querySelector(".pc-plot")!;
    plot.getBoundingClientRect = () => ({ left: 100, width: 200 }) as DOMRect;
    fireEvent.pointerMove(plot, { clientX: 148 }); // 24% of 1 to 11 Nov
    expect(value()).toBe("Tue 3 Nov: 0%, 0 of 2 tasks");
    fireEvent.pointerMove(plot, { clientX: 152 }); // 2.6 days in: the nearest is the third
    expect(value()).toBe("Wed 4 Nov: 50%, 1 of 2 tasks");
    fireEvent.pointerMove(plot, { clientX: 290 });
    expect(value()).toBe("Sat 7 Nov: 50%, 1 of 2 tasks");
    fireEvent.pointerMove(plot, { clientX: 20 });
    expect(value()).toBe("Sun 1 Nov: 0%, 0 of 2 tasks");
    fireEvent.pointerLeave(plot);
    expect(value()).toBe("Sat 7 Nov: 50%, 1 of 2 tasks");
    fireEvent.pointerDown(plot, { clientX: 148 });
    expect(value()).toBe("Tue 3 Nov: 0%, 0 of 2 tasks");
    fireEvent.pointerCancel(plot);
    expect(value()).toBe("Sat 7 Nov: 50%, 1 of 2 tasks");
  });

  it("stays in range when the history changes under a read day, and follows today otherwise", () => {
    const { rerender, value, press } = mount();
    const show = (now: Date, tasks = garden) =>
      rerender(<ProjectChart name="Garden" progress={progressOf(tasks, null, now)} detail="no goal" />);
    show(new Date(2026, 10, 8, 10));
    expect(value()).toBe("Sun 8 Nov: 50%, 1 of 2 tasks");
    press("ArrowLeft");
    show(new Date(2026, 10, 8, 10), [task({ createdAt: at(10, 8) })]);
    expect(value()).toBe("Sun 8 Nov: 0%, 0 of 1 task");
  });

  it("only draws corners where the count changes, however long the history", () => {
    const old = new Date(2022, 0, 1, 9).toISOString();
    const { container, slider } = mount(progressOf(garden.map((t) => ({ ...t, createdAt: old })), null), "no goal");
    expect(Number(slider.getAttribute("aria-valuemax"))).toBeGreaterThan(1700);
    expect(container.querySelector(".pc-line")!.getAttribute("points")!.split(" ")).toHaveLength(4);
  });
});
