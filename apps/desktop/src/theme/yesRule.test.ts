// The colour that means yes is that of the one button on an approval card that sends, posts or pays, its act or Save and send in its
// editor, and nothing else's (item 380c; the owner, 25 Dec 2026): it says that a press reaches someone else, so a second use anywhere
// would teach people to read past it. This walks every stylesheet and every source file of the three apps and the shared packages, and
// fails on any other rule or line that names its two tokens.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCss } from "./cssRules";

const ROOT = join(__dirname, "..", "..", "..", "..");
const YES = /--aui-(?:on-)?yes\b/;

/** Every file a screen is made of, by its path from the repository: the apps' sources, and each package's own files and its `src`. */
function sources(): string[] {
  const under = (dir: string) => (readdirSync(join(ROOT, dir), { recursive: true }) as string[]).map((f) => `${dir}/${f.split("\\").join("/")}`);
  const packages = readdirSync(join(ROOT, "packages")).flatMap((name) => {
    const at = `packages/${name}`;
    if (!statSync(join(ROOT, at)).isDirectory()) return [];
    const own = readdirSync(join(ROOT, at));
    return [...own.map((f) => `${at}/${f}`), ...(own.includes("src") ? under(`${at}/src`) : [])];
  });
  return [...["desktop", "phone", "web"].flatMap((app) => under(`apps/${app}/src`)), ...packages].filter((f) => /\.(css|tsx?|mjs|html|json)$/.test(f) && !/\.test\.tsx?$/.test(f)).sort();
}
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
const files = sources();
const named = files.filter((f) => YES.test(read(f)));

describe("the colour that means yes", () => {
  it("reads the files it holds to the rule", () => {
    expect(files.filter((f) => f.endsWith(".css")).length).toBeGreaterThan(100);
    for (const f of ["apps/web/src/app.css", "apps/phone/src/phone.css", "packages/ui-kit/controls.css", "packages/mobile-ui/src/asks/command.css"]) expect(files, f).toContain(f);
  });

  it("is named only where it is defined, where a theme works it out, and by the approval card", () => {
    expect(named).toEqual([
      "apps/desktop/src/chat/cards/cards.css",
      "apps/desktop/src/theme/themes.ts",
      "apps/desktop/src/theme/tokens.css",
      "packages/ui-kit/app.css",
      "packages/ui-kit/tokens.json",
    ]);
  });

  it("is drawn by one rule: the button of an approval card that sends, posts or pays, at rest and under the pointer", () => {
    const uses = named
      .filter((f) => f.endsWith(".css"))
      .flatMap((f) => parseCss(read(f)).rules.filter((r) => r.decls.some((d) => YES.test(d.value))).map((r) => ({ f, selectors: r.selector.split(/,\s*/), props: r.decls.filter((d) => YES.test(d.value)).map((d) => `${d.prop}: ${d.value}`) })));
    expect(uses).toEqual([
      {
        f: "apps/desktop/src/chat/cards/cards.css",
        selectors: [".card-btn.yes", '.card-btn.yes:not(:disabled):not([aria-disabled="true"]):hover'],
        props: ["border-color: var(--aui-yes)", "background: var(--aui-yes)", "color: var(--aui-on-yes)"],
      },
    ]);
  });

  it("would catch another: a rule, a second name for it, and a style in a component", () => {
    const sheet = parseCss(".a { color: var(--aui-yes); } .b { --mine: var(--aui-on-yes, #fff); } .c { color: var(--aui-ink); }");
    expect(sheet.rules.filter((r) => r.decls.some((d) => YES.test(d.value))).map((r) => r.selector)).toEqual([".a", ".b"]);
    expect(YES.test('style={{ background: "var(--aui-yes)" }}')).toBe(true);
    expect(YES.test("var(--aui-yesterday)")).toBe(false);
  });
});
