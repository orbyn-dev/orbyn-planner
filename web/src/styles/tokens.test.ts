import { describe, expect, it } from "vitest";
import { DANGER_FILL, EASING, HOUR_PX, MOTION_MS, PHONE_MAX_PX, REDUCED_MOTION, SLOW_FACTOR, SPRING } from "./tokens";

// The stylesheets as text. The web project has no Node types, so the file system comes in by a dynamic import.
const nodeFs = "node:fs";
const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(path: string, encoding: "utf8"): string };
const here = `${(globalThis as { process?: { cwd(): string } }).process!.cwd()}/src/styles`;
const css = fs.readFileSync(`${here}/tokens.css`, "utf8").replace(/\r\n/g, "\n");
const app = fs.readFileSync(`${here}/app.css`, "utf8").replace(/\r\n/g, "\n");
const declared = (name: string): string => {
  const m = new RegExp(`${name.replace(/[-]/g, "\\-")}:\\s*([^;]+);`).exec(css);
  if (!m) throw new Error(`${name} is not in tokens.css`);
  return m[1]!.trim();
};
/** One theme's block, and one token's value in it. */
const themed = (theme: "light" | "dark" | "dim", name: string): string => {
  const start = theme === "light" ? css.indexOf(":root,\n:root[data-theme=\"light\"]") : css.indexOf(`:root[data-theme="${theme}"]`);
  const m = new RegExp(`--${name}:\\s*([^;]+);`).exec(css.slice(start, css.indexOf("\n}", start)));
  if (!m) throw new Error(`--${name} is not in ${theme}`);
  return m[1]!.trim();
};

describe("tokens.ts and tokens.css say the same", () => {
  it("every motion duration is the CSS duration at --k 1", () => {
    const names: Record<keyof typeof MOTION_MS, string> = {
      fast: "--m-fast", base: "--m-base", slow: "--m-slow", page: "--m-page", fastOut: "--m-fast-out", baseOut: "--m-base-out",
      slowOut: "--m-slow-out", pageOut: "--m-page-out", wait: "--m-wait", hover: "--m-hover", stag: "--m-stag",
    };
    for (const [key, name] of Object.entries(names)) {
      expect(declared(name), name).toBe(`calc(${MOTION_MS[key as keyof typeof MOTION_MS]}ms * var(--k))`);
    }
  });

  it("the easings, springs, Slow multiplier and reduced-motion form are the designs'", () => {
    expect(declared("--m-out")).toBe(EASING.out);
    expect(declared("--m-io")).toBe(EASING.io);
    expect(declared("--spring-snappy")).toBe(SPRING.snappy);
    expect(declared("--spring-drawer")).toBe(SPRING.drawer);
    expect(declared("--spring-handoff")).toBe(SPRING.handoff);
    expect(declared("--m-reduce")).toBe(`${REDUCED_MOTION.ms}ms ${REDUCED_MOTION.timing}`);
    expect(declared("--k")).toBe("1");
    expect(css).toContain(`html.slow { --k: ${SLOW_FACTOR}; }`);
    // Reduced motion: only colour and opacity change, at the 120 ms linear form; nothing transforms.
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toContain("transition: opacity var(--m-reduce), color var(--m-reduce), background-color var(--m-reduce), border-color var(--m-reduce), box-shadow var(--m-reduce), fill var(--m-reduce), stroke var(--m-reduce) !important;");
    expect(reduced).toContain("transition-delay: 0s !important;");
    expect(reduced).not.toContain("transform");
  });

  it("the hour height and the phone breakpoint match the stylesheets", () => {
    expect(declared("--hour")).toBe(`${HOUR_PX}px`);
    expect(app).toContain(`@media (max-width: ${PHONE_MAX_PX}px)`);
  });

  it("the red button's three fills, per theme, are the designs' (white text on each is at least 4.5:1)", () => {
    const block = (theme: string) => {
      const start = theme === "light" ? css.indexOf(":root,\n:root[data-theme=\"light\"]") : css.indexOf(`:root[data-theme="${theme}"]`);
      return css.slice(start, css.indexOf("\n}", start));
    };
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    for (const [theme, fill] of Object.entries(DANGER_FILL)) {
      const b = block(theme);
      expect(b, theme).toContain(`--danger-bg: ${fill.bg}; --danger-bg-hover: ${fill.hover}; --danger-bg-press: ${fill.press};`);
      for (const hex of [fill.bg, fill.hover, fill.press]) expect(1.05 / (luminance(hex) + 0.05), `${theme} ${hex}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(app).toMatch(/\.danger \{[^}]*background: var\(--danger-bg\)/);
    expect(app).toContain(".danger:hover:not(:disabled) { background: var(--danger-bg-hover); }");
    expect(app).toContain(".danger:active:not(:disabled) { background: var(--danger-bg-press); }");
  });

  it("under reduced motion the spinner stops, and that rule comes after the rule that spins it (so it wins)", () => {
    const spins = app.indexOf(".spin {");
    const stops = app.search(/@media \(prefers-reduced-motion: reduce\) \{ \.spin \{ animation: none; \} \}/);
    expect(spins).toBeGreaterThan(-1);
    expect(app.slice(spins, app.indexOf("}", spins))).toContain("animation: sp var(--spin) linear infinite");
    expect(stops).toBeGreaterThan(spins);
    // tokens.css is loaded first, so a stop written there would lose to the app's own rule.
    expect(css).not.toMatch(/\.spin\s*\{/);
  });

  it("the colour sets are the designs': light, dark and dim keep their values", () => {
    const block = (theme: string) => {
      const start = theme === "light" ? css.indexOf(":root,\n:root[data-theme=\"light\"]") : css.indexOf(`:root[data-theme="${theme}"]`);
      return css.slice(start, css.indexOf("\n}", start));
    };
    const expected: Record<string, string[]> = {
      light: ["--bg: #f9f9fa;", "--main: #fff;", "--t1: rgba(0,0,0,.92);", "--red: #c22020;", "--amber: #c2710a;", "--amber-text: #8f5004;", "--btn: #111;"],
      dark: ["--bg: #0a0a0a;", "--main: #000;", "--t1: rgba(255,255,255,.94);", "--red: #f05252;", "--amber: #fbbf24;", "--amber-text: #fbbf24;", "--btn: #fff;"],
      dim: ["--bg: #101010;", "--main: #161616;", "--t1: rgba(255,255,255,.92);", "--red: hsl(4 82% 67%);", "--amber: hsl(40 78% 63%);", "--amber-text: hsl(40 78% 63%);", "--btn: #f2f2f2;"],
    };
    for (const [theme, values] of Object.entries(expected)) for (const v of values) expect(block(theme), `${theme} ${v}`).toContain(v);
  });

  it("small amber text has its own token, darker than --amber in light and equal to it in dark and dim", () => {
    expect(css).toMatch(/--amber: #c2710a; --amber-text: #8f5004;/);
    expect(css).toMatch(/:root\[data-theme="dark"\][\s\S]*--amber: #fbbf24; --amber-text: #fbbf24;/);
    expect(css).toMatch(/:root\[data-theme="dim"\][\s\S]*--amber: hsl\(40 78% 63%\); --amber-text: hsl\(40 78% 63%\);/);
    // No text uses the fill colour: every `color: var(--amber…)` is --amber-text.
    expect(app).not.toMatch(/[^-]color:\s*var\(--amber\)/);
  });

  it("the native-feel surfaces, text steps, hairlines and selections are the agreed set", () => {
    const expected: Record<"light" | "dark" | "dim", Record<string, string>> = {
      light: {
        bg: "#f9f9fa", main: "#fff", raise: "rgba(0,0,0,.035)", sel: "rgba(0,0,0,.065)",
        line: "rgba(0,0,0,.065)", line2: "rgba(0,0,0,.12)", "line-btn": "rgba(0,0,0,.08)",
        t1: "rgba(0,0,0,.92)", t2: "rgba(0,0,0,.74)", t3: "rgba(0,0,0,.60)", t4: "rgba(0,0,0,.44)",
      },
      dark: {
        bg: "#0a0a0a", main: "#000", raise: "rgba(255,255,255,.05)", sel: "rgba(255,255,255,.085)",
        line: "rgba(255,255,255,.075)", line2: "rgba(255,255,255,.14)", "line-btn": "rgba(255,255,255,.1)",
        t1: "rgba(255,255,255,.94)", t2: "rgba(255,255,255,.74)", t3: "rgba(255,255,255,.58)", t4: "rgba(255,255,255,.42)",
      },
      dim: {
        bg: "#101010", main: "#161616", raise: "rgba(255,255,255,.04)", sel: "rgba(255,255,255,.08)",
        line: "rgba(255,255,255,.08)", line2: "rgba(255,255,255,.14)", "line-btn": "rgba(255,255,255,.11)",
        t1: "rgba(255,255,255,.92)", t2: "rgba(255,255,255,.78)", t3: "rgba(255,255,255,.64)", t4: "rgba(255,255,255,.48)",
      },
    };
    for (const theme of ["light", "dark", "dim"] as const) {
      for (const [name, value] of Object.entries(expected[theme])) expect(themed(theme, name), `${theme} --${name}`).toBe(value);
    }
    // The rail and the sheet are distinct surfaces in Light and Dark; Dim keeps its pair.
    expect(themed("light", "bg")).not.toBe(themed("light", "main"));
    expect(themed("dark", "bg")).not.toBe(themed("dark", "main"));
  });

  it("adds only the surfaces, elevation, motion and weight tokens the native kit needs, keeping the old aliases", () => {
    expect(declared("--surface-pop")).toBe("rgb(255 255 255 / 96%)");
    expect(themed("dark", "surface-pop")).toBe("rgba(18,18,20,.92)");
    expect(themed("dim", "surface-pop")).toBe("rgba(26,26,28,.94)");
    expect(declared("--surface-sheet")).toBe("var(--main)");
    expect(themed("light", "sh-pop")).toBe("0 10px 28px rgba(0,0,0,.1), 0 1px 3px rgba(0,0,0,.06)");
    expect(themed("dark", "sh-pop")).toBe("0 12px 32px rgba(0,0,0,.62), 0 0 0 1px rgba(255,255,255,.06)");
    expect(themed("dim", "sh-pop")).toBe("0 12px 30px rgba(0,0,0,.48), 0 0 0 1px rgba(255,255,255,.06)");
    expect(themed("light", "sh-sheet")).toBe("0 18px 44px rgba(0,0,0,.13), 0 2px 6px rgba(0,0,0,.06)");
    expect(themed("dark", "sh-sheet")).toBe("0 22px 48px rgba(0,0,0,.72), 0 0 0 1px rgba(255,255,255,.07)");
    expect(themed("dim", "sh-sheet")).toBe("0 20px 44px rgba(0,0,0,.56), 0 0 0 1px rgba(255,255,255,.07)");
    // Old names stay as aliases, so existing components keep working.
    expect(declared("--sh-dialog")).toBe("var(--sh-sheet)");
    expect(declared("--blur-pop")).toBe("18px");
    expect(declared("--icon-stroke")).toBe("1.4px");
    expect(declared("--fw-semibold")).toBe("600");
  });
});
