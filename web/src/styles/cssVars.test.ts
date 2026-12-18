import { describe, expect, it } from "vitest";

const nodeFs = "node:fs";
const nodePath = "node:path";
const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(path: string, encoding: "utf8"): string; readdirSync(path: string): string[] };
const path = (await import(/* @vite-ignore */ nodePath)) as { resolve(...parts: string[]): string };
const cwd = (globalThis as { process?: { cwd(): string } }).process!.cwd();
const dir = path.resolve(cwd, "src/styles") + "/";
const read = (name: string) => fs.readFileSync(dir + name, "utf8");
/** Vars set inline by React rather than declared in a stylesheet (App sets --side-w from the sidebar width). */
const INLINE_LOCALS = new Set(["--side-w"]);

describe("CSS variables", () => {
  it("every var(--…) used in the stylesheets resolves to a token, a local declaration or a known inline local", () => {
    const sheets = fs.readdirSync(dir).filter((f) => f.endsWith(".css"));
    expect(sheets).toContain("app.css");
    expect(sheets).toContain("tokens.css");
    const defined = new Set(INLINE_LOCALS);
    const used = new Map<string, string[]>();
    for (const name of sheets) {
      const css = read(name);
      for (const m of css.matchAll(/(--[a-z0-9-]+)\s*:/gi)) defined.add(m[1]!);
      for (const m of css.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)) {
        const token = m[1]!;
        if (!used.has(token)) used.set(token, []);
        used.get(token)!.push(name);
      }
    }
    const missing = [...used.entries()].filter(([token]) => !defined.has(token)).map(([token, where]) => `${token} (${[...new Set(where)].join(", ")})`);
    expect(missing).toEqual([]);
  });

  it("uses the real spacing and type tokens instead of retired or undefined aliases", () => {
    const app = read("app.css");
    expect(app).not.toMatch(/var\(--(?:hover|sidebar|sp-0)\b/);
    expect(read("tokens.css")).toMatch(/--sp-17:\s*17px/);
    expect(read("tokens.css")).toMatch(/--sp-n3:\s*-3px/);
    expect(read("tokens.css")).toMatch(/--fs-17:\s*17px/);
  });
});
