// Item 300b (the owner, 4 Dec 2026: "never say shop to a person"): the web app is for anyone who works with AI and for
// businesses of any kind, so no word a person reads here says "shop": not on the owner's pages, the invite and deletion
// pages, the phone web app or the operator console. The shell has one language (English, `locale: "en-GB"`); the join and
// deletion pages also have four more, which the last but one test reads for the word each used for a shop. Internal names (`shopId`,
// `shop_not_found`, `/v1/shops`, a type called `Shop`) stay, so a token with a slash or an underscore is not read, a
// text with no space in it is not a sentence, and comments are cut out first.
import { describe, expect, it } from "vitest";

/** "shop", "shops" or "shop's" as a whole word, any case. "Shopee" and "workshop" are other words. */
const SHOP = /\bshop(?:s|'s|’s)?\b/i;

/** A token with a slash or an underscore is a route, a path or a code, not a word. */
const INTERNAL = /\S*[/_]\S*/g;

/** Every source file of the web app, as text, but for the samples that are the console's pretend world (below), and the files
 *  it drew from its own folder until item rfd2 moved them to @manut/mobile-ui: the app's string table, the Your Mac tab, its
 *  panels and Practice mode. They are read still, so moving them took no word out of this rule's reach. */
const SOURCES = import.meta.glob(
  [
    "../src/**/*.ts",
    "../src/**/*.tsx",
    "../../../packages/mobile-ui/src/strings/app.ts",
    "../../../packages/mobile-ui/src/mac/{MacTab,Management,Preview,Terminal,Simulators,Files}.tsx",
    "../../../packages/mobile-ui/src/mac/{practice,scan}.ts",
  ],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;

/** The sentences in a source file: its string and template literals and its JSX text, with a space in them. */
// JSX text is read only from a .tsx file: in a .ts file a generic such as `call<T>(api, shop: string, ...): Promise<` sits between
// a `>` and a `<` and would be taken for words, though such a file can hold no JSX at all.
function prose(source: string, tsx = true): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
  const literals = code.match(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g) ?? [];
  const jsx = tsx ? [...code.matchAll(/>([^<>{}=;]*[A-Za-z][^<>{}=;]*)</g)].map((m) => m[1] ?? "") : [];
  // A template's `${...}` holds code, not words, so it is taken out before the words are read.
  // JSX text sits between a tag's `>` and the next `<`; a stretch of code that happens to sit between them is not words.
  const words = jsx.filter((text) => !/(\|\||&&|\?\s*\(|\)\s*:|=>)/.test(text));
  return [...literals.map((l) => l.slice(1, -1).replace(/\$\{[^}]*\}/g, "")), ...words].filter((text) => /\s/.test(text));
}

const says = (text: string) => SHOP.test(text.replace(INTERNAL, ""));

describe("no word of the web app says shop", () => {
  it("finds the word where it is, so the checks below mean something", () => {
    for (const s of ["Your shops", "SHOP", "the shop's name", "the shop’s name"]) expect(says(s), s).toBe(true);
    for (const s of ["Project board", "a workshop", "shop_not_found and more", "POST /v1/admin/pilot/shops now"]) expect(says(s), s).toBe(false);
    expect(prose("const c = 'Your shop here';")).toEqual(["Your shop here"]);
    expect(prose('const a = "Your shop is open"; const b = <p>Join a shop here</p>;').filter(says)).toEqual(["Your shop is open", "Join a shop here"]);
    expect(prose("const b = <p>Join a shop here</p>;", false)).toEqual([]);
    expect(prose("export async function call<T>(api: PilotApi, shop: string, route: Route): Promise<Done<T>> {}", false)).toEqual([]);
  });

  it("reads every source file, so a new one is covered too", () => {
    const paths = Object.keys(SOURCES);
    expect(paths.length).toBeGreaterThan(60);
    for (const must of ["/strings/app.ts", "/mac/MacTab.tsx", "/mac/practice.ts", "/join/strings.ts", "/approve/strings.ts", "/delete/strings.ts", "/paid/strings.ts", "/ops/words.ts"]) {
      expect(paths.some((path) => path.endsWith(must)), must).toBe(true);
    }
  });

  it("in any sentence of any page, string table or console view", () => {
    const found = Object.entries(SOURCES).flatMap(([path, source]) =>
      prose(source, path.endsWith(".tsx")).filter(says).map((text) => `${path.replace(/^(\.\.\/)+(src\/|packages\/mobile-ui\/src\/)/, "")}: ${text.slice(0, 120)}`));
    expect(found).toEqual([]);
  });

  it("in the link pages' Thai, Japanese, Korean and Chinese tables, where the word for a shop is another word", () => {
    // The tables are picked from the browser's language, so each one is read for the word its language used for a shop.
    // A sentence in these languages has no spaces, so the whole file is read, with its comments cut out first.
    const SHOP_WORDS: Record<string, RegExp> = { th: /ร้าน/, ja: /お店|ショップ/, ko: /가게|상점/, zh: /店铺|店主|商店/ };
    expect(SHOP_WORDS.ja!.test("お店に参加")).toBe(true);
    expect(SHOP_WORDS.zh!.test("工作区")).toBe(false);
    const tables = Object.entries(SOURCES).filter(([path]) => /\/strings\.(th|ja|ko|zh)\.ts$/.test(path));
    expect(tables.length).toBeGreaterThanOrEqual(20);
    const found = tables.flatMap(([path, source]) => {
      const lang = /strings\.(th|ja|ko|zh)\.ts$/.exec(path)?.[1] as string;
      const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      return code.split("\n").filter((line) => (SHOP_WORDS[lang] as RegExp).test(line)).map((line) => `${path.replace(/^(\.\.\/)+(src\/|packages\/mobile-ui\/src\/)/, "")}: ${line.trim().slice(0, 80)}`);
    });
    expect(found).toEqual([]);
  });

  it("in the page's own title and description, which the browser shows outside the page", async () => {
    const { readFileSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
    for (const file of ["../index.html", "../app/index.html", "../public/app/manifest.webmanifest"]) {
      expect(read(file).replace(/\bshop[-_.]\S*/gi, "")).not.toMatch(SHOP);
    }
  });
});
