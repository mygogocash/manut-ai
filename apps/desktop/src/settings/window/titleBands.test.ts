// The window's title bar says the page's name (item 326), so a page whose first band only says it again marks that band `st-gh-title`
// and the window draws none (window.css): the page starts with its first row under its name, as the drawing's pages do. Reads every
// source that draws a first band (`st-gh0`) and the window's stylesheet, so a page added or moved later that repeats its name is caught
// here, where the fix is one class, and a band that names only a part of its page (Terminal's "Theme") is not hidden by mistake.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { setLang, t } from "../../i18n";
import { parseCss } from "../../theme/cssRules";
import { APP_PAGES, HOOD_PAGES } from "../pages";

const SRC = join(__dirname, "..", "..");

/** The first bands a source draws (`st-gh0`): the classes it gives them and the dictionary key of their words. A band's words may stand
 *  on the next line (ShortcutsPage), so the tag is read across lines. */
function firstBands(): { file: string; classes: string; key: string }[] {
  const out: { file: string; classes: string; key: string }[] = [];
  const files = (readdirSync(SRC, { recursive: true }) as string[]).map((f) => f.split("\\").join("/")).filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"));
  for (const file of files) {
    const text = readFileSync(join(SRC, file), "utf8");
    for (const m of text.matchAll(/className=\{?"(st-gh st-gh0[^"]*)"[^>]*>\s*\{t\("([^"]+)"\)\}/g)) out.push({ file, classes: m[1]!, key: m[2]! });
  }
  return out;
}

describe("the window's title bar and the pages' first bands", () => {
  beforeAll(() => setLang("en"));

  /** The names the window gives pages: what its list calls them, and Permission's own (consent.nav, the list entry is drawn by the slot). */
  const names = () => new Set([...APP_PAGES, ...HOOD_PAGES].map((p) => t(p.label)).concat(t("consent.nav"), t("people.sec.nav")));

  it("finds the first bands it is meant to read, so a changed pattern fails here and not silently", () => {
    const bands = firstBands();
    expect(bands.length).toBeGreaterThanOrEqual(15);
    expect(bands.some((b) => b.file === "settings/ShortcutsPage.tsx")).toBe(true);
  });

  it("marks every first band that only says its page's name, so the window draws it once, in the title bar", () => {
    const unmarked = firstBands().filter((b) => names().has(t(b.key as never)) && !b.classes.split(" ").includes("st-gh-title"));
    expect(unmarked.map((b) => `${b.file}: ${b.key}`)).toEqual([]);
  });

  it("marks no band that says something else, which the window would hide with nothing to replace it", () => {
    const wrong = firstBands().filter((b) => b.classes.split(" ").includes("st-gh-title") && !names().has(t(b.key as never)));
    expect(wrong.map((b) => `${b.file}: ${b.key}`)).toEqual([]);
  });

  it("hides a marked band in the window, and only in the window's page", () => {
    const rules = parseCss(readFileSync(join(SRC, "settings/window/window.css"), "utf8")).rules;
    expect(rules.find((r) => r.selector === ".st-main .st-gh-title")?.decls.find((d) => d.prop === "display")?.value).toBe("none");
  });
});

describe("the ✕ and what stands at the window's corner", () => {
  const window = parseCss(readFileSync(join(SRC, "settings/window/window.css"), "utf8")).rules;
  const settings = parseCss(readFileSync(join(SRC, "settings/settings.css"), "utf8")).rules;
  const wide = ["@container settings (min-width: 756px)"];
  const narrow = ["@container settings (max-width: 755px)"];

  it("keeps the first row of a page that heads itself clear of the ✕ while the list is beside the page", () => {
    // the stylesheet groups the two selectors in one rule, which the reader keeps as one comma-joined selector
    const names = (selector: string) => selector.split(",").map((s) => s.trim());
    for (const selector of [".bots-h", ".people .phead"]) {
      const rule = window.find((r) => r.at.join() === wide.join() && names(r.selector).includes(selector));
      expect(rule?.decls.find((d) => d.prop === "padding-inline-end")?.value, selector).toBe("32px");
    }
  });

  it("stops the search field short of the ✕ when the list is stacked above the page, where the ✕ is over its row", () => {
    const field = settings.find((r) => r.selector === ".st-find" && r.at.join() === narrow.join());
    expect(field?.decls.find((d) => d.prop === "margin-inline-end")?.value).toBe("32px");
  });

  it("leaves room for the ✕ that is as wide as the ✕ and its gap from the window's edge", () => {
    // the ✕ is 12px from the edge and the kit's icon button is 28px, so what is cleared must be at least 40px from the edge less the
    // page's own 20px margin; 32px keeps 12px of air
    const x = window.find((r) => r.selector === ".sw-x");
    expect(x?.decls.find((d) => d.prop === "right")?.value).toBe("12px");
  });
});
