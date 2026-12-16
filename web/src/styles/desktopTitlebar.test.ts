import { describe, expect, it } from "vitest";

const nodeFs = "node:fs";
const fs = await import(/* @vite-ignore */ nodeFs) as { readFileSync(path: string, encoding: "utf8"): string };
const cwd = (globalThis as { process?: { cwd(): string } }).process!.cwd();
const css = fs.readFileSync(`${cwd}/src/styles/app.css`, "utf8");

describe("the native Windows title row geometry", () => {
  it("uses the 44 px top row, compact navigation and Menu on the right", () => {
    expect(css).toContain(':root[data-titlebar="windows"] { --titlebar: var(--sp-44); }');
    expect(css).toMatch(/\.desktop-navigation \{[^}]*display: flex;[^}]*gap: var\(--sp-2\)/);
    expect(css).toMatch(/\.desktop-main \{[^}]*margin-left: auto;[^}]*gap: var\(--sp-8\)/);
    expect(css).toMatch(/\.desktop-titlebar \.desktop-chrome \{[^}]*height: var\(--sp-28\);[^}]*min-width: var\(--sp-29\)/);
    expect(css).toMatch(/\.desktop-caption button \{[^}]*width: var\(--sp-46\)/);
  });

  it("keeps the macOS drag strip above the modal scrim without raising the top row's controls", () => {
    expect(css).toContain("body:has(.modal-back) .titlebar { z-index: 41; }");
    expect(css).toMatch(/\.modal-back \{[^}]*z-index: 40;/);
    expect(css).toMatch(/\.titlebar \{[^}]*z-index: 5;/);
  });

  it("removes the old centred app name and breadcrumb rules", () => {
    expect(css).not.toContain(".desktop-app-name");
    expect(css).not.toContain(".desktop-breadcrumb");
  });
});
