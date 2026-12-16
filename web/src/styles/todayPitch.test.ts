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
  it("desktop rows are 40 px apart with no rules between them, and the week list rows are 32 px", () => {
    expect(rule(".today-list .row {")).toContain("min-height: var(--sp-40)");
    expect(rule(".today-list .row {")).toContain("border: 0");
    expect(css).toContain(".today-list { gap: 0; }");
    expect(css).toContain(".kv.wk { height: var(--sp-32); }");
    // The base rules stay for the phone Today.
    expect(rule(".row {")).toContain("min-height: var(--sp-38)");
    expect(rule(".kv.wk {")).toContain("height: var(--sp-26)");
  });

  it("the week column is 300 px beside the day, with a 48 px gap and 24 px sides", () => {
    expect(css).toContain(".today-cols { grid-template-columns: minmax(0, 1fr) calc(var(--sp-280) + var(--sp-20)); gap: var(--sp-48); padding: 0 var(--sp-24) var(--sp-24); }");
    expect(rule(".today-cols .bh {")).toContain("padding: 0 0 var(--sp-8)");
  });

  it("All day and Until 06:00 widen the time column to 76 px for the whole day", () => {
    expect(rule(".today-cols.wide-time .row {")).toContain("var(--sp-76) var(--sp-16) minmax(0, 1fr) auto");
  });

  it("a long day scrolls inside the day column, with a 30 px bottom fade and no scrollbar", () => {
    expect(rule(".today-cols.scrolly {")).toContain("overflow: hidden");
    const blk = rule(".today-cols.scrolly > .blk:first-child {");
    expect(blk).toContain("overflow: auto");
    expect(blk).toContain("mask-image: linear-gradient(to bottom, var(--btn) calc(100% - var(--sp-30)), transparent)");
    expect(blk).toContain("scrollbar-width: none");
  });

  it("the empty state sits under its header with the Add a task button 6 px below", () => {
    expect(rule(".today-cols .blk .empty {")).toContain("padding: var(--sp-20) var(--sp-2) var(--sp-6)");
    expect(rule(".today-cols .blk .empty .ghost {")).toContain("margin-top: var(--sp-6)");
  });
});
