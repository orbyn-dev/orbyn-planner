import { describe, expect, it } from "vitest";

const nodeFs = "node:fs";
const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(path: string, encoding: "utf8"): string };
const css = fs.readFileSync(`${(globalThis as { process?: { cwd(): string } }).process!.cwd()}/src/styles/app.css`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** How many classes a selector has: enough to compare the rules here, which have no ids or elements. */
const classes = (selector: string) => selector.match(/\.[\w-]+/g)?.length ?? 0;

describe("the menus of a row on a phone", () => {
  const phone = ".card.popover.row-pop";
  const rule = /@media \(max-width: 767px\) \{\s*\.card\.popover\.row-pop \{([^}]*)\}/.exec(css);

  it("open at the bottom of the screen, never measured from the row, and scroll when the screen is short", () => {
    expect(rule).not.toBeNull();
    expect(rule![1]).toMatch(/position: fixed; top: auto; bottom: calc\(/);
    expect(rule![1]).toMatch(/max-height: calc\(100dvh /);
    expect(rule![1]).toMatch(/overflow-y: auto/);
    expect(css).toMatch(/\.card\.popover\.row-pop > \* \{ flex-shrink: 0; \}/); // or a long menu squashes its search box
  });

  it("no other rule that places a row menu can win over it", () => {
    const others = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)]
      .filter(([, , body]) => /(?:^|[;\s])(?:top|bottom|left|right|inset|width|position|max-height):/.test(body!))
      .flatMap(([, selectors]) => selectors!.split(",").map((s) => s.trim()))
      .filter((s) => /\.(?:row-pop|when-pop|tags-pop|popover)(?:\.[\w-]+)*$/.test(s) && s !== phone);
    expect(others).toContain(".task-panel .row-pop"); // the one that pushed them off the screen
    for (const selector of others) expect(classes(selector), selector).toBeLessThan(classes(phone));
  });
});
