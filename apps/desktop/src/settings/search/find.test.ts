// Which pages and rows a query finds in Settings (item 167i), read over the real index and the real dictionary, in more than one
// language. How the index matches the rows the pages draw is `coverage.test.tsx`; Thai, which has no dictionary yet, is
// `find.thai.test.ts`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KEY_ACTIONS } from "../../app/keys";
import { setLang, t } from "../../i18n";
import { APP_PAGES, PAGES } from "../pages";
import { SEARCH_PAGE_IDS, SEARCH_PAGES } from "./entries";
import { forgetIndex, hasLine, pageWhole, rowShown, searchSettings } from "./find";
import { withoutSlots } from "./words";

beforeEach(() => {
  setLang("en");
  forgetIndex();
});
afterEach(() => {
  vi.unstubAllGlobals();
  setLang("en");
  forgetIndex();
});

/** Every row of every page, as the index names it: the page, the name the page draws it by and its words. */
const lines = () =>
  SEARCH_PAGE_IDS.flatMap((page) =>
    SEARCH_PAGES[page]!.rows()
      .filter((e) => !e.when || e.when())
      .map((e) => ({ page, id: t((e.as ?? e.title ?? e.hint)!), title: e.title ? t(e.title) : undefined, hint: e.hint ? t(e.hint) : undefined })),
  );

describe("the pages the search covers", () => {
  it("are the App pages of Settings, in the order of its list, each under its own name", () => {
    expect(SEARCH_PAGE_IDS).toEqual(APP_PAGES.map((p) => p.id));
    for (const p of PAGES) expect(SEARCH_PAGES[p.id]?.label, p.id).toBe(p.label);
  });

  it("have rows that each answer to a name: a title, a note or the key a row says it answers to", () => {
    for (const page of SEARCH_PAGE_IDS)
      for (const e of SEARCH_PAGES[page]!.rows()) expect(e.as ?? e.title ?? e.hint, `${page} ${JSON.stringify(e)}`).toBeTruthy();
  });
});

describe("a row is found by its words", () => {
  it("every row of every page by the words of its name, and the page then counts it", () => {
    for (const l of lines()) {
      if (!l.title) continue;
      const found = searchSettings(l.title);
      expect(found.counts[l.page], `${l.page}: ${l.title}`).toBeGreaterThan(0);
      expect(rowShown(l.page, l.id, l.title), `${l.page}: ${l.title}`).toBe(true);
    }
  });

  it("every row that has a note by the note's words as well", () => {
    for (const l of lines()) {
      if (!l.hint) continue;
      // a note that takes a slot ("{mod}") is searched without it, as the page draws it with the key in its place
      expect(rowShown(l.page, l.id, withoutSlots(l.hint)), `${l.page}: ${l.id}`).toBe(true);
    }
  });

  it("every row by its page's name and its group's heading, with a word of its own", () => {
    for (const page of SEARCH_PAGE_IDS) {
      const name = t(SEARCH_PAGES[page]!.label);
      for (const e of SEARCH_PAGES[page]!.rows().filter((r) => !r.when || r.when())) {
        const id = t((e.as ?? e.title ?? e.hint)!);
        const own = (e.title ? t(e.title) : t(e.hint!)).split(/\s+/)[0]!;
        // the page's name alone finds the page whole; with a word of the row's own it is the row that is found
        expect(rowShown(page, id, `${name} ${own}`), `${page}: ${id}`).toBe(true);
        if (e.group) expect(rowShown(page, id, `${t(e.group)} ${own}`), `${page}: ${id} under ${e.group}`).toBe(true);
      }
    }
  });

  it("not by words it does not have: a row's own words and its page's name are all it answers to", () => {
    expect(rowShown("terminal", t("term.font"), "volume")).toBe(false);
    expect(rowShown("terminal", t("term.font"), "font volume")).toBe(false);
    expect(rowShown("general", t("lang.title"), "terminal")).toBe(false);
  });

  it("with the words of a note on a page as part of the page, which the query then finds whole", () => {
    expect(pageWhole("computer", t("computer.never"))).toBe(true);
    expect(searchSettings(t("computer.never")).whole.has("computer")).toBe(true);
    // the words of one row alone do not make a page whole
    expect(pageWhole("terminal", t("term.font"))).toBe(false);
  });
});

describe("the count on each page", () => {
  it("is the number of its rows that hold the words, and a page with none has no count at all", () => {
    const font = searchSettings("font");
    expect(font.active).toBe(true);
    expect(font.counts.terminal).toBe(2);
    // Appearance's Font row (item 99e) is the one more page that holds the word
    expect(font.counts.appearance).toBe(1);
    expect(Object.keys(font.counts).sort()).toEqual(["appearance", "terminal"]);
    expect(font.pages).toEqual(SEARCH_PAGE_IDS.filter((p) => font.counts[p]));
    expect(font.total).toBe(3);
    expect(searchSettings("font size").counts.terminal).toBe(1);
  });

  it("follows the order of Settings' list, everyday pages first, and adds up to the total the banner says", () => {
    const found = searchSettings("never");
    expect(found.pages.length).toBeGreaterThan(3);
    expect(found.pages).toEqual(SEARCH_PAGE_IDS.filter((p) => found.counts[p]));
    expect(found.total).toBe(Object.values(found.counts).reduce((n, c) => n + c, 0));
  });

  it("counts every row of a page found by its name, and a page with no rows once", () => {
    const rows = (page: string) => SEARCH_PAGES[page]!.rows().filter((e) => !e.when || e.when()).length;
    const terminal = searchSettings(t("set.terminal"));
    expect(terminal.whole.has("terminal")).toBe(true);
    expect(terminal.counts.terminal).toBe(rows("terminal"));
    // Providers draws lists, not rows: found by its name it counts as one result, and shows all it has
    const providers = searchSettings(t("set.providers"));
    expect(rows("providers")).toBe(0);
    expect(providers.counts.providers).toBe(1);
    expect(providers.whole.has("providers")).toBe(true);
  });

  it("counts the Shortcuts page's rows under its name, the keys the person can set and the fixed ones (item 99)", () => {
    const found = searchSettings(t("set.shortcuts"));
    expect(found.whole.has("shortcuts")).toBe(true);
    expect(found.counts.shortcuts).toBe(SEARCH_PAGES.shortcuts!.rows().length);
    expect(found.counts.shortcuts).toBeGreaterThanOrEqual(KEY_ACTIONS.length);
    // General no longer holds a Keyboard list: its rows are the Shortcuts page's
    expect(SEARCH_PAGES.general!.rows().some((e) => e.group && t(e.group) === "Keyboard")).toBe(false);
  });

  it("finds the team's and the scripts' rows by the note the page shows on a Mac, which says that ⌥ alone types a character (the review of 99c)", () => {
    const rows = [t("key.openBot"), t("scripts.shortcuts")];
    // on a Mac the page draws `key.familyHintMac`, and the search holds those words; elsewhere it holds the plain note, which has none
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    forgetIndex();
    for (const id of rows) expect(rowShown("shortcuts", id, "character", t("key.familyHintMac")), `${id} on a Mac`).toBe(true);
    expect(searchSettings("character").counts.shortcuts).toBeGreaterThanOrEqual(2);
    vi.stubGlobal("navigator", { platform: "Linux x86_64" });
    forgetIndex();
    for (const id of rows) expect(rowShown("shortcuts", id, "character", t("key.familyHint")), `${id} elsewhere`).toBe(false);
  });

  it("finds a shortcut by the heading of its group and by the reason it is fixed", () => {
    expect(searchSettings(t("keysheet.group.chat")).counts.shortcuts).toBeGreaterThanOrEqual(3);
    expect(rowShown("shortcuts", t("key.cardKeys"), "approval", t("key.fixed.card"))).toBe(true);
    expect(rowShown("shortcuts", t("key.search"), "approval", undefined)).toBe(false);
  });
});

describe("a search that matches nothing", () => {
  it("finds no page, counts nothing and says it is on", () => {
    const none = searchSettings("zzzqqq");
    expect(none).toMatchObject({ active: true, counts: {}, total: 0, pages: [] });
    expect(none.whole.size).toBe(0);
  });

  it("is not a search when nothing but white space is typed: nothing is counted and no row is held back", () => {
    for (const q of ["", "   "]) {
      expect(searchSettings(q).active).toBe(false);
      expect(searchSettings(q).total).toBe(0);
      expect(rowShown("terminal", t("term.font"), q)).toBe(true);
      expect(rowShown("terminal", "a name no row has", q)).toBe(true);
    }
  });

  it("holds back a row the index has no line for, and says which rows it has a line for", () => {
    expect(rowShown("terminal", "A list the person made", "font")).toBe(false);
    expect(hasLine("terminal", t("term.font"))).toBe(true);
    expect(hasLine("terminal", "A list the person made")).toBe(false);
    expect(hasLine("nowhere", t("term.font"))).toBe(false);
  });
});

describe("two rows of a page with one name", () => {
  it("each keep to their own note: General's two 'Works with' rows say different things and are shown for their own words", () => {
    const id = t("suggest.agents");
    const [mine, other] = [t("suggest.agentsHint"), t("titles.agentsHint")];
    expect(mine).not.toBe(other);
    // a word only the first says
    expect(rowShown("general", id, "chats show none", mine)).toBe(true);
    expect(rowShown("general", id, "chats show none", other)).toBe(false);
    // a word only the second says
    expect(rowShown("general", id, "so none is made", other)).toBe(true);
    expect(rowShown("general", id, "so none is made", mine)).toBe(false);
    // given no note to tell them by, a row answers to either
    expect(rowShown("general", id, "so none is made")).toBe(true);
  });
});

describe("a row named by its note, for a name that is not its own", () => {
  it("is Your shop's row, whose name is the person's: found by the words of its note and by its heading", () => {
    const id = t("onb.set.hint");
    expect(hasLine("general", id)).toBe(true);
    expect(rowShown("general", id, "kept on this computer")).toBe(true);
    expect(rowShown("general", id, t("onb.set.title"))).toBe(true);
    expect(rowShown("general", id, "volume")).toBe(false);
  });
});

describe("the language shown", () => {
  it("is the language the words are searched in: a Japanese word finds the row in Japanese, and English is read again when it is back", () => {
    setLang("ja");
    forgetIndex();
    const font = t("term.font");
    expect(font).not.toBe("Font");
    expect(rowShown("terminal", font, font)).toBe(true);
    expect(searchSettings(font).counts.terminal).toBeGreaterThan(0);
    setLang("en");
    forgetIndex();
    expect(searchSettings("font").counts.terminal).toBe(2);
  });

  it("is read again by itself when the language changes, with no call to forget the index", () => {
    expect(searchSettings("font").counts.terminal).toBe(2);
    setLang("zh");
    const zh = t("term.font");
    expect(searchSettings(zh).counts.terminal).toBeGreaterThan(0);
  });
});

describe("the pages moved under the hood (item 310)", () => {
  it("are still found by their own names and words, as the same page ids", () => {
    for (const [id, query] of [["remote", t("set.remote")], ["machines", t("set.machines")], ["remote", t("rm.pair")], ["machines", t("machines.pair")]] as const) {
      const found = searchSettings(query);
      expect(found.pages, query).toContain(id);
      expect(found.counts[id], query).toBeGreaterThan(0);
    }
  });
});
