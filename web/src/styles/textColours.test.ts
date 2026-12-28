import { describe, expect, it } from "vitest";

const nodeFs = "node:fs";
const nodePath = "node:path";
const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(p: string, e: "utf8"): string; readdirSync(p: string, o: { recursive: true }): string[] };
/** The file with \n line endings: a Windows checkout may have \r\n, which the patterns below do not expect. */
const read = (file: string) => fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const path = (await import(/* @vite-ignore */ nodePath)) as { join(...p: string[]): string };
const SRC = path.join((globalThis as unknown as { process: { cwd(): string } }).process.cwd(), "src");

describe("text uses t1 to t3; t4 is for icons, borders and dividers", () => {
  const files = fs.readdirSync(SRC, { recursive: true }).filter((f) => /\.(tsx|css)$/.test(f) && !/\.test\./.test(f));

  it("no component puts t4 on text: no t4 class and no inline color of --t4", () => {
    for (const f of files.filter((f) => f.endsWith(".tsx"))) {
      const text = read(path.join(SRC, f));
      expect(text, f).not.toMatch(/className="[^"]*\bt4\b/);
      expect(text, f).not.toMatch(/color:\s*["']?var\(--t4\)/);
    }
  });

  it("a done row is struck through in its own text colour, not a paler line", () => {
    const css = read(path.join(SRC, "styles/app.css"));
    const rule = css.slice(css.indexOf(".tr .tt::after"), css.indexOf("}", css.indexOf(".tr .tt::after")));
    expect(rule).toContain("background: currentColor"); // the line is drawn in the text colour
    expect(rule).not.toMatch(/background:\s*var\(--t4\)/);
  });

  it("a notes textarea uses the page font, not the browser's monospace", () => {
    const css = read(path.join(SRC, "styles/app.css"));
    expect(css).toMatch(/textarea\.field\s*\{[^}]*font:\s*inherit/);
  });

  it("no rule sets the text colour to --t4", () => {
    const css = read(path.join(SRC, "styles/app.css"));
    expect(css).not.toMatch(/(^|[^-a-z])color:\s*var\(--t4\)/m);
  });
});

/** WCAG contrast of the text colour t3 on each surface, per theme, read from tokens.css. */
describe("t3 text is readable in light, dark and Dim", () => {
  const appCss = read(path.join(SRC, "styles/app.css"));
  const css = read(path.join(SRC, "styles/tokens.css"));
  const lin = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const lum = (c: number[]) => 0.2126 * lin(c[0]!) + 0.7152 * lin(c[1]!) + 0.0722 * lin(c[2]!);
  const blend = (ink: number[], a: number, under: number[]) => ink.map((v, i) => v * a + under[i]! * (1 - a));
  const ratio = (a: number[], b: number[]) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const hex = (h: string) => {
    const full = h.length === 4 ? `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}` : h; // #fff or #f9f9fa
    return [1, 3, 5].map((i) => parseInt(full.slice(i, i + 2), 16));
  };
  const rgba = (v: string) => v.match(/rgba\((\d+),(\d+),(\d+),([.\d]+)\)/)!.slice(1).map(Number) as [number, number, number, number];

  for (const theme of ["light", "dark", "dim"]) {
    const block = css.slice(css.indexOf(`:root[data-theme="${theme}"]`));
    const get = (name: string) => block.match(new RegExp(`--${name}:\\s*([^;]+);`))![1]!.trim();

    it.each(["desktop", "phone"])(`${theme}: the text of finished tasks keeps 4.5:1 on %s`, (layout) => {
      // jsdom evaluates screen media queries but has no viewport layout.
      const style = document.createElement("style");
      style.textContent = layout === "phone" ? appCss.replaceAll("@media (max-width: 767px)", "@media screen") : appCss;
      const rows = document.createElement("div");
      rows.innerHTML = `
        <div class="cp-wrap"><ul class="tbl"><li class="tr completed done">
          <span></span><span class="tcell"><span class="ttwrap"><button class="tt link-btn">Completed</button></span></span>
          <span><span class="tag">List</span></span><span>Yesterday</span>
        </li></ul></div>
        <ul class="tbl"><li class="tr compact active done">
          <span></span><span class="tcell"><span class="ttwrap"><button class="tt link-btn">Tasks</button><span class="tagchips"><span class="tagchip">Tag</span></span></span><span class="listline">List</span></span>
          <span><span class="due">Fri</span></span><span class="pri">High</span>
        </li></ul>
        <ul class="today-list"><li class="row done"><span class="time">09:00</span><button class="what link-btn">Today</button><span class="meta">Done</span></li></ul>
        <ul class="cards"><li class="tcard done" data-done="true"><button class="tt tc-title link-btn">Card</button><span class="tc-meta">Work</span></li></ul>`;
      document.head.append(style);
      document.body.append(rows);
      try {
        const base = hex(get(layout === "phone" ? "bg" : "main"));
        const texts = [...rows.querySelectorAll<HTMLElement>("*")].filter((el) => el.childElementCount === 0 && el.textContent!.trim() !== "");
        expect(texts).toHaveLength(13);
        for (const title of texts) {
          const token = getComputedStyle(title).color.match(/^var\(--(t[123])\)$/)![1]!;
          const [r, g, b, alpha] = rgba(get(token));
          let opacity = alpha;
          for (let el: HTMLElement | null = title; el; el = el.parentElement) opacity *= Number(getComputedStyle(el).opacity);
          for (const fill of ["none", "raise", "sel"]) {
            const overlay = fill === "none" ? null : rgba(get(fill));
            const surface = overlay ? blend(overlay.slice(0, 3), overlay[3], base) : base;
            expect.soft(ratio(blend([r, g, b], opacity, surface), surface), `${title.textContent} on ${fill}`).toBeGreaterThanOrEqual(4.5);
          }
        }
      } finally {
        rows.remove();
        style.remove();
      }
    });

    it(`${theme}: at least 4.5:1 on the page, the main surface and a raised one`, () => {
      const bg = hex(get("bg"));
      const main = hex(get("main"));
      const [r, g, b, a3] = rgba(get("t3"));
      const [, , , aRaise] = rgba(get("raise"));
      const ink = [r, g, b];
      const raised = blend(ink, aRaise, main);
      for (const surface of [bg, main, raised]) expect(ratio(blend(ink, a3, surface), surface)).toBeGreaterThanOrEqual(4.5);
    });
  }
});

/** The native StatusPill's soft fills: neutral on --raise, amber on --amber-bg, red on --red-bg, over the sheet (--main). */
describe("StatusPill text is readable on its soft fill in light, dark and Dim", () => {
  const css = read(path.join(SRC, "styles/tokens.css"));
  const lin = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const lum = (c: number[]) => 0.2126 * lin(c[0]!) + 0.7152 * lin(c[1]!) + 0.0722 * lin(c[2]!);
  const blend = (ink: number[], a: number, under: number[]) => ink.map((v, i) => v * a + under[i]! * (1 - a));
  const ratio = (a: number[], b: number[]) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const colour = (value: string): [number, number, number, number] => {
    const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
    if (h) {
      const full = value.length === 4 ? `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}` : value;
      return [...[1, 3, 5].map((i) => parseInt(full.slice(i, i + 2), 16)), 1] as [number, number, number, number];
    }
    const rgb = /^rgba?\((\d+),(\d+),(\d+)(?:,([.\d]+))?\)$/.exec(value);
    if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
    const hsl = /^hsl\(([\d.]+) ([\d.]+)% ([\d.]+)%(?: \/ ([.\d]+))?\)$/.exec(value);
    if (hsl) {
      const hue = Number(hsl[1]); const sat = Number(hsl[2]) / 100; const light = Number(hsl[3]) / 100;
      const a = sat * Math.min(light, 1 - light);
      const channel = (n: number) => 255 * (light - a * Math.max(-1, Math.min(((n + hue / 30) % 12) - 3, 9 - ((n + hue / 30) % 12), 1)));
      return [channel(0), channel(8), channel(4), hsl[4] === undefined ? 1 : Number(hsl[4])];
    }
    throw new Error(`unsupported colour ${value}`);
  };
  for (const theme of ["light", "dark", "dim"]) {
    it(`${theme}: neutral, amber and red pill text are at least 4.5:1 on the sheet`, () => {
      const start = theme === "light" ? css.indexOf(":root,\n:root[data-theme=\"light\"]") : css.indexOf(`:root[data-theme="${theme}"]`);
      const block = css.slice(start, css.indexOf("\n}", start)).replace(/\/\*[\s\S]*?\*\//g, "");
      const get = (name: string) => block.match(new RegExp(`--${name}:\\s*([^;]+);`))![1]!.trim();
      const sheet = colour(get("main"));
      const overlay = (fg: string, base: number[]) => { const c = colour(fg); return blend(c.slice(0, 3), c[3], base); };
      const cases = [
        { name: "neutral", text: "t2", fill: "raise" },
        { name: "amber", text: "amber-text", fill: "amber-bg" },
        { name: "red", text: "red", fill: "red-bg" },
      ];
      for (const c of cases) {
        const surface = overlay(get(c.fill), sheet);
        expect(ratio(overlay(get(c.text), surface), surface), `${theme} ${c.name} on ${c.fill}`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});
