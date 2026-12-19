import { describe, expect, it } from "vitest";

const nodeFs = "node:fs";
const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(path: string, encoding: "utf8"): string };
const app = fs.readFileSync(`${(globalThis as { process?: { cwd(): string } }).process!.cwd()}/src/styles/app.css`, "utf8");
const block = (selector: string) => {
  const i = app.indexOf(`\n${selector} {`);
  expect(i, selector).toBeGreaterThan(-1);
  return app.slice(i, app.indexOf("}", i));
};

describe("native base controls (app.css)", () => {
  it("pill buttons: primary ink fill at 32 px, ghost secondary with the action hairline, danger filled red", () => {
    const btn = block(".btn");
    expect(btn).toContain("height: var(--sp-32)");
    expect(btn).toContain("border-radius: var(--r-pill)");
    expect(btn).toContain("background: var(--btn)");
    const ghost = block(".ghost");
    expect(ghost).toContain("height: var(--sp-32)");
    expect(ghost).toContain("border: var(--bw) solid var(--line-btn)");
    expect(ghost).toContain("border-radius: var(--r-pill)");
    expect(ghost).toContain("background: var(--main)");
    const danger = block(".danger");
    expect(danger).toContain("height: var(--sp-32)");
    expect(danger).toContain("border-radius: var(--r-pill)");
    expect(danger).toContain("background: var(--danger-bg)");
    // The small and large forms stay pills too; the deleted-account dialog's phone actions as well.
    expect(block(".btn.lg, .ghost.lg, .danger.lg")).toContain("border-radius: var(--r-pill)");
    expect(block(".ghost.sm, .btn.sm")).toContain("border-radius: var(--r-pill)");
    expect(app).toMatch(/\.deletion-banner \.end \.btn \{[^}]*border-radius: var\(--r-pill\)/);
    expect(app).toMatch(/\.delete-form \.dialog-actions \.ghost, \.delete-form \.dialog-actions \.danger \{[^}]*border-radius: var\(--r-pill\)/);
  });

  it("filter pills are borderless soft fills with a soft selected state, not the old ink fill", () => {
    const pill = block(".pill");
    expect(pill).toContain("border: 0");
    expect(pill).toContain("border-radius: var(--r-pill)");
    expect(pill).toContain("background: var(--raise)");
    expect(app).toContain(".pill.on, .pill[aria-checked=\"true\"] { background: var(--sel); color: var(--t1); font-weight: var(--fw-medium); }");
    expect(app).toContain(".pill[aria-pressed=\"true\"] { background: var(--sel); color: var(--t1); }");
    expect(app).not.toMatch(/\.pill\.on[^{]*\{[^}]*var\(--btn\)/);
  });

  it("popovers, menus, cards and dialogs use the 14 px native surface and elevation rules", () => {
    const popover = block(".popover");
    expect(popover).toContain("background: var(--surface-pop)");
    expect(popover).toContain("border: var(--bw) solid var(--line)");
    expect(popover).toContain("border-radius: var(--r-14)");
    expect(popover).toContain("box-shadow: var(--sh-pop)");
    expect(popover).toContain("backdrop-filter: blur(var(--blur-pop))");
    const menu = block(".menu");
    expect(menu).toContain("background: var(--surface-pop)");
    expect(menu).toContain("border-radius: var(--r-14)");
    expect(menu).toContain("box-shadow: var(--sh-pop)");
    const card = block(".card");
    expect(card).toContain("background: var(--surface-sheet)");
    expect(card).toContain("border: var(--bw) solid var(--line)");
    expect(card).toContain("border-radius: var(--r-14)");
    const authcard = block(".authcard");
    expect(authcard).toContain("background: var(--surface-sheet)");
    expect(authcard).toContain("border: var(--bw) solid var(--line)");
    expect(authcard).toContain("border-radius: var(--r-14)");
    expect(block(".modal-back .authcard")).toContain("box-shadow: var(--sh-sheet)");
  });

  it("icons use the shared Lucide stroke and native captions keep their thin lines, and mono text never ligates", () => {
    expect(block(".ic")).toContain("stroke-width: var(--icon-stroke)");
    expect(block(".desktop-chrome svg")).toContain("stroke-width: var(--icon-stroke)");
    expect(block(".desktop-caption svg")).toContain("stroke-width: var(--bw)");
    expect(block(".ic")).not.toContain("1.6");
    expect(app).toMatch(/code, kbd, samp, pre, \.mono[^{]*\{[^}]*font-variant-ligatures: none/);
    expect(app).toContain(".mono-input");
    expect(app).toContain(".fingerprint");
  });

  it("the shared toggle keeps its keyboard ring, disabled state and spring thumb; touch targets stay 44 px", () => {
    const tgl = block(".tgl");
    expect(tgl).toContain("width: var(--sp-30)");
    expect(tgl).toContain("height: var(--sp-18)");
    expect(tgl).toContain("border-radius: var(--r-pill)");
    expect(block(".tgl::after")).toContain("transition: transform var(--m-fast) var(--spring-snappy)");
    expect(app).toContain(".tgl.on::after { transform: translateX(var(--sp-12)); }");
    expect(app).toContain(".tgl:focus-visible { outline: var(--bw-2) solid var(--t1); outline-offset: var(--sp-2); }");
    expect(app).toContain(".tgl:disabled { opacity: .6; cursor: default; }");
    expect(app).toContain(":focus-visible { outline: var(--bw-2) solid var(--t1); outline-offset: var(--sp-2); }");
    expect(app).toContain(".btn, .danger, .ghost, .pill, .nav, .search { min-height: var(--sp-44); }");
  });
});

