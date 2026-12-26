import { describe, expect, it } from "vitest";

const nodeFs = "node:fs";
const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(path: string, encoding: "utf8"): string };
const css = fs.readFileSync(`${(globalThis as { process?: { cwd(): string } }).process!.cwd()}/src/styles/app.css`, "utf8");
const rule = (selector: string) => {
  const i = css.indexOf(selector);
  expect(i, selector).toBeGreaterThan(-1);
  return css.slice(i, css.indexOf("}", i));
};

/** Today pitch and geometry after Pass 619 (nf-today, nf-today-all-day, nf-today-long). The phone keeps the 38 px base row. */
describe("Today pitch (Planner Designs Pass 619)", () => {
  it("desktop rows are 44 px apart with no extra gap, and the week list rows are 32 px", () => {
    expect(rule(".today-list .row {")).toContain("min-height: var(--sp-44)");
    expect(rule(".today-list .row {")).toContain("padding: 0 var(--sp-2)");
    expect(css).toContain(".today-list { gap: 0; }");
    expect(css).toContain(".kv.wk { height: var(--sp-32); }");
    // The base rules stay for the phone Today.
    expect(rule(".row {")).toContain("min-height: var(--sp-38)");
    expect(rule(".kv.wk {")).toContain("height: var(--sp-26)");
  });

  it("the plan and current task have a 24 px gap and a separate wide week column", () => {
    expect(rule(".cols.today-cols {")).toContain("gap: var(--sp-24)");
    expect(rule(".cols.today-cols {")).toContain("minmax(0, 1.1fr)");
    expect(rule(".sheet-main[data-wide] .today-cols {")).toContain("minmax(var(--sp-380), var(--sp-520)) var(--sp-240)");
    expect(rule(".today-cols .bh {")).toContain("padding: 0 var(--sp-2) var(--sp-8)");
  });

  it("All day and Until 06:00 widen the time column to 76 px for the whole day", () => {
    expect(rule(".today-cols.wide-time .row {")).toContain("var(--sp-76) var(--sp-16) minmax(0, 1fr) auto");
  });

  it("a long day shares the sheet scroller with the current task and week", () => {
    expect(rule(".cols.today-cols {")).toContain("overflow: visible");
    expect(css).not.toContain(".today-cols.scrolly");
  });

  it("the empty state sits under its header with the Add a task button 6 px below", () => {
    expect(rule(".today-cols .blk .empty {")).toContain("padding: var(--sp-20) var(--sp-2) var(--sp-6)");
    expect(rule(".today-cols .blk .empty .ghost {")).toContain("margin-top: var(--sp-6)");
  });
});
