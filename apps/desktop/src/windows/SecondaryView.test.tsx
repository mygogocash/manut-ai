// The minimal screens of a second window (item 163f), as markup, in all four languages. There is no document in this node test, so each
// screen is drawn to a string; the page's own mount is tested in secondary.test.ts and the real browser in e2e/window-bootstrap.spec.ts.
import { afterEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DICT, LANGS, setLang, type Key, type Lang } from "../i18n";
import { SecondaryView } from "./SecondaryView";
import type { Screen, SecondaryModel } from "./secondaryModel";

const modelOf = (screen: Screen): SecondaryModel => ({ getSnapshot: () => screen, subscribe: () => () => {}, stop() {} });
const draw = (screen: Screen) => renderToStaticMarkup(<SecondaryView model={modelOf(screen)} />);
const WORDS: Record<"loading" | "disconnected" | "failed", [Key, Key]> = {
  loading: ["second.loadingTitle", "second.loadingNote"],
  disconnected: ["second.disconnectedTitle", "second.disconnectedNote"],
  failed: ["second.failedTitle", "second.failedNote"],
};
const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

afterEach(() => setLang("en"));

describe("the three screens", () => {
  it("say what is wrong in English, in the words of their own keys", () => {
    setLang("en");
    expect(draw({ kind: "loading" })).toContain("Getting this view ready");
    expect(draw({ kind: "loading" })).toContain("The main window is sending it. This takes a moment.");
    expect(draw({ kind: "disconnected" })).toContain("Waiting for the main window");
    expect(draw({ kind: "disconnected" })).toContain("keeps trying and shows the view again as soon as it can");
    expect(draw({ kind: "failed" })).toContain("This view cannot be shown here");
    expect(draw({ kind: "failed" })).toContain("Close this window and try again from the main window.");
  });

  it("read in every language, each with its own words and not English's", () => {
    for (const lang of LANGS) {
      setLang(lang);
      for (const [kind, [title, note]] of Object.entries(WORDS) as [keyof typeof WORDS, [Key, Key]][]) {
        const markup = draw({ kind });
        for (const key of [title, note]) {
          expect(markup, `${lang} ${key}`).toContain(escaped(DICT[lang][key]));
          if (lang !== "en") expect(DICT[lang][key], `${lang} ${key}`).not.toBe(DICT.en[key]);
        }
      }
    }
  });

  it("are one landmark with one heading, a status that is polite for a wait and an alert for a view that cannot be shown", () => {
    for (const kind of ["loading", "disconnected", "failed"] as const) {
      const markup = draw({ kind });
      expect(markup.match(/<main /g), kind).toHaveLength(1);
      expect(markup.match(/<h1 /g), kind).toHaveLength(1);
      expect(markup, kind).toContain('data-testid="second-window"');
      expect(markup, kind).toContain(`data-screen="${kind}"`);
      expect(markup.match(/role="/g), kind).toHaveLength(1);
      expect(markup, kind).toContain(kind === "failed" ? 'role="alert"' : 'role="status"');
    }
    expect(draw({ kind: "loading" })).toContain('aria-busy="true"');
    expect(draw({ kind: "disconnected" })).toContain('aria-busy="false"');
    expect(draw({ kind: "failed" })).toContain('aria-busy="false"');
  });

  it("have nothing to press or follow: no button, link, field or handler, and so no way to detach or return anything yet", () => {
    for (const screen of [{ kind: "loading" }, { kind: "disconnected" }, { kind: "failed" }, { kind: "ready", title: "Lane" }] as Screen[]) {
      const markup = draw(screen);
      expect(markup, screen.kind).not.toMatch(/<(button|a|input|textarea|select|form|iframe|img|svg)[\s>]/i);
      expect(markup, screen.kind).not.toMatch(/\son[a-z]+=|href=|tabindex=/i);
    }
  });
});

describe("the ready screen", () => {
  it("shows the lane's title as text and nothing else yet, since the lane view is 163g's", () => {
    const markup = draw({ kind: "ready", title: "Fix the cart" });
    expect(markup).toContain('data-screen="ready"');
    expect(markup).toContain(">Fix the cart</h1>");
    expect(markup).not.toContain("<p");
    expect(markup).not.toContain("role=");
  });

  it("draws what main sent as text, never as markup", () => {
    const hostile = '<img src=x onerror=alert(1)> & "quoted" <script>boom()</script>';
    const markup = draw({ kind: "ready", title: hostile });
    expect(markup).toContain(escaped(hostile));
    expect(markup).not.toContain("<img");
    expect(markup).not.toContain("<script");
  });

  it("is an empty landmark for a view that has no title (a terminal's, until 163j)", () => {
    const markup = draw({ kind: "ready", title: "" });
    expect(markup).toContain('data-screen="ready"');
    expect(markup).not.toContain("<h1");
  });
});

describe("the words", () => {
  it("are in all four dictionaries, with no placeholder left over, and the same six keys in each", () => {
    // the minimal screens' own words; a terminal's window has words of its own (second.term*, second.why*: terminalMove.test.ts)
    const keys = (lang: Lang) => Object.keys(DICT[lang]).filter((k) => k.startsWith("second.") && !/^second\.(term|why)/.test(k)).sort();
    expect(keys("en")).toEqual(Object.values(WORDS).flat().sort());
    for (const lang of LANGS) {
      expect(keys(lang), lang).toEqual(keys("en"));
      for (const key of keys(lang) as Key[]) expect(DICT[lang][key], `${lang} ${key}`).not.toMatch(/\{|\}|TODO|xxx/i);
    }
  });
});
