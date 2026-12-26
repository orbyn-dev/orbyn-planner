import { describe, expect, it } from "vitest";

const nodeFs = "node:fs";
const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(path: string, encoding: "utf8"): string };
const css = fs.readFileSync(`${(globalThis as { process?: { cwd(): string } }).process!.cwd()}/src/styles/app.css`, "utf8");

describe("Choose projects dialog (tf-choose)", () => {
  it("keeps 14 px above its buttons: the rule must outrank .authcard .dialog-actions:has(.btn) and come after it", () => {
    const mine = css.indexOf(".modal-back .cp-dialog .dialog-actions {");
    expect(mine).toBeGreaterThan(css.indexOf(".authcard .dialog-actions:has(.btn) {"));
    expect(css.slice(mine, css.indexOf("}", mine))).toContain("margin-top: var(--sp-14)");
  });
});
