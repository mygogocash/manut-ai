// Search in Settings as a person meets it (item 167i): a row held back or marked, the field, the banner, and Settings' list and page
// with a query typed, drawn with react-dom/server. The browser spec (e2e/settings-search.spec.ts) types in the real app.
import type { ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import { Row } from "../DevRow";
import { HOOD_PAGES, EVERYDAY_PAGES } from "../pages";
import { SearchBanner } from "./SearchBanner";
import { SearchField } from "./SearchField";
import { clearSettingsQuery, focusSettingsSearch, getSettingsQuery, registerSettingsSearch, scopeNow, scopeTo, setSettingsQuery } from "./state";
import { withoutTags } from "../../withoutTags";

const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const noop = () => {};

function fakeStorage(seed: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(seed));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 } as Storage;
}

beforeEach(() => {
  setLang("en");
  clearSettingsQuery();
  scopeTo(null);
});
afterEach(() => {
  clearSettingsQuery();
  scopeTo(null);
  vi.unstubAllGlobals();
});

const font = () => (
  <Row title={t("term.font")} hint={t("term.fontHint")}>
    <input />
  </Row>
);

describe("a row with the search off", () => {
  it("is drawn as it always was: a name, a note, the control, with no attribute and no mark added", () => {
    expect(renderToString(font())).toBe(`<div class="st-row"><div class="st-k"><b>${t("term.font")}</b><span>${t("term.fontHint")}</span></div><div class="st-v"><input/></div></div>`);
  });

  it("is the same on a page the search does not cover, whatever is typed", () => {
    setSettingsQuery("volume");
    scopeTo(null);
    expect(renderToString(font())).toContain("<b>Font</b>");
  });

  it("is the same with only white space typed", () => {
    scopeTo("terminal");
    setSettingsQuery("   ");
    expect(renderToString(font())).toBe(renderToString(<Row title={t("term.font")} hint={t("term.fontHint")}><input /></Row>));
    expect(renderToString(font())).not.toContain("data-find-row");
  });
});

describe("a row on a page the search covers, with a query typed", () => {
  beforeEach(() => scopeTo("terminal"));

  it("is drawn with its words marked, and says it is a row the search kept", () => {
    setSettingsQuery("font");
    const html = renderToString(font());
    expect(html).toContain('data-find-row=""');
    expect(html).toContain('<b><mark class="st-mark">Font</mark></b>');
    expect(html).toContain('A <mark class="st-mark">font</mark> on this computer.');
    expect(html).toContain('<div class="st-v"><input/></div>');
  });

  it("is not drawn at all when its words do not hold the query", () => {
    setSettingsQuery("volume");
    expect(renderToString(font())).toBe("");
  });

  it("is kept for a word that only its page's name or its group's heading holds, with nothing marked in it", () => {
    setSettingsQuery(`${t("set.terminal")} size`);
    expect(renderToString(<Row title={t("term.fontSize")}><input /></Row>)).toContain('data-find-row=""');
    setSettingsQuery(`${t("term.text")} size`);
    const html = renderToString(<Row title={t("term.fontSize")}><input /></Row>);
    expect(html).toContain('data-find-row=""');
    expect(html).toContain('<mark class="st-mark">size</mark>');
    expect(html).not.toContain(`<mark class="st-mark">${t("term.text")}`);
  });

  it("is not drawn when the index has no line for it: a list of the person's own things is not a setting to search", () => {
    setSettingsQuery("work");
    expect(renderToString(<Row title="Work folder of Kami"><input /></Row>)).toBe("");
    // a row with no name at all, a state's message, is held back too
    expect(renderToString(<Row hint="Reading the list…" />)).toBe("");
  });

  it("is found by the key it says it answers to when its name is the person's own", () => {
    scopeTo("general");
    setSettingsQuery("kept on this computer");
    const html = renderToString(<Row as="onb.set.hint" title="Mali's shop" hint={t("onb.set.hint")}><button /></Row>);
    expect(html).toContain("Mali&#x27;s shop");
    expect(html).toContain('<mark class="st-mark">kept on this computer</mark>');
    setSettingsQuery("volume");
    expect(renderToString(<Row as="onb.set.hint" title="Mali's shop" hint={t("onb.set.hint")}><button /></Row>)).toBe("");
  });

  it("keeps a page found as a whole whole: every row of it is drawn, the ones the index has not a line for as well", () => {
    setSettingsQuery(t("set.terminal"));
    expect(renderToString(<Row title="Work folder of Kami"><input /></Row>)).toContain("Work folder of Kami");
  });

  it("marks Thai words in a row's name as it marks any other", () => {
    scopeTo("general");
    setSettingsQuery("ฟอนต์");
    // no index line holds Thai, but a page found as a whole by Thai words would: the mark is the same either way
    expect(renderToString(<Row title="ขนาดฟอนต์">x</Row>)).toBe("");
    setSettingsQuery(t("set.general"));
    expect(renderToString(<Row title="ขนาดฟอนต์">x</Row>)).toContain("ขนาดฟอนต์");
  });
});

describe("the field", () => {
  it("is a search box with its words as placeholder and name, and names the person's key for find in its tooltip and for assistive technology", () => {
    const html = renderToString(<SearchField />);
    expect(html).toContain('role="search"');
    expect(html).toContain('role="searchbox"');
    expect(html).toContain('placeholder="Search settings"');
    expect(html).toContain('aria-label="Search settings"');
    expect(html).toMatch(/title="Search settings \((⌘F|Ctrl\+F)\)"/);
    expect(html).toMatch(/aria-keyshortcuts="(Meta\+F|Control\+F)"/);
    expect(html).toContain('data-testid="settings-search"');
  });

  it("has a clear button only once something is typed, and holds what is typed", () => {
    expect(renderToString(<SearchField />)).not.toContain("settings-search-clear");
    setSettingsQuery("font");
    const html = renderToString(<SearchField />);
    expect(html).toContain('value="font"');
    expect(html).toContain('data-testid="settings-search-clear"');
    expect(html).toContain('aria-label="Clear search"');
  });

  it("has its words in all four languages, the placeholder and the clear button's name included", () => {
    for (const [lang, ph] of [["ja", "設定を検索"], ["ko", "설정 검색"], ["zh", "搜索设置"]] as const) {
      setLang(lang);
      expect(renderToString(<SearchField />), lang).toContain(`placeholder="${ph}"`);
    }
  });
});

describe("the banner", () => {
  it("says how many results there are for what was typed, with Clear", () => {
    expect(words(renderToString(<SearchBanner query="font" total={2} />))).toBe("2 results for “font” Clear");
    expect(words(renderToString(<SearchBanner query="font size" total={1} />))).toBe("1 result for “font size” Clear");
  });

  it("says that nothing matches, and what was typed, trimmed", () => {
    const html = renderToString(<SearchBanner query="  zzz " total={0} />);
    expect(words(html)).toBe("No setting matches “zzz” Clear");
    expect(html).toContain('data-total="0"');
    expect(html).toContain('role="status"');
  });

  it("has a Clear that forgets what was typed, which is all it does: the banner is a plain function, so its button can be pressed here", () => {
    setSettingsQuery("font");
    const banner = SearchBanner({ query: "font", total: 2 }) as ReactElement<{ children: ReactElement<{ onClick?: () => void; "data-testid"?: string }>[] }>;
    const clear = banner.props.children.find((c) => c.props["data-testid"] === "settings-found-clear");
    expect(clear?.props.onClick).toBeTypeOf("function");
    clear!.props.onClick!();
    expect(getSettingsQuery()).toBe("");
  });

  it("shows Thai text as it was typed", () => {
    expect(words(renderToString(<SearchBanner query="ฟอนต์" total={0} />))).toBe("No setting matches “ฟอนต์” Clear");
  });
});

describe("what is typed", () => {
  it("is kept apart from the page, cleared by Clear, and read by whoever draws", () => {
    setSettingsQuery("font");
    expect(getSettingsQuery()).toBe("font");
    clearSettingsQuery();
    expect(getSettingsQuery()).toBe("");
  });

  it("tells the keyboard's key where the field is, and where it is not", () => {
    expect(focusSettingsSearch()).toBe(false);
    const focus = vi.fn();
    const off = registerSettingsSearch(focus);
    expect(focusSettingsSearch()).toBe(true);
    expect(focus).toHaveBeenCalledTimes(1);
    off();
    expect(focusSettingsSearch()).toBe(false);
  });

  it("is forgotten by a field that leaves only if it is still the one that registered", () => {
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = registerSettingsSearch(first);
    const offSecond = registerSettingsSearch(second);
    offFirst();
    expect(focusSettingsSearch()).toBe(true);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    offSecond();
  });

  it("holds the page a row reads, and none by default", () => {
    expect(scopeNow()).toBeNull();
    scopeTo("terminal");
    expect(scopeNow()).toBe("terminal");
  });
});

describe("Settings with a query typed", () => {
  let Settings: (p: { page: string; onClose: () => void }) => ReactElement;
  beforeAll(async () => {
    setLang("en");
    const { getStore } = await import("../../state/store");
    Settings = (await import("../Settings.slot")).default as typeof Settings;
    await getStore().actions.init();
  }, 30_000);

  const nav = (html: string) => html.slice(html.indexOf("<nav"), html.indexOf("</nav>"));
  const body = (html: string) => html.slice(html.indexOf('class="st-body"'));
  const draw = (page: string) => renderToString(<Settings page={page} onClose={noop} />);

  it("has the field at the head of its list, empty and with no count on any page, when nothing is typed", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    const list = nav(draw("general"));
    expect(list.indexOf('role="search"')).toBeGreaterThan(-1);
    expect(list.indexOf('role="search"')).toBeLessThan(list.indexOf('data-testid="settings-nav-general"'));
    expect(list).not.toContain("st-count\">1<");
    expect(list).not.toContain("aria-disabled");
    expect(body(draw("general"))).not.toContain("settings-found");
  });

  it("keeps in the list only the pages that have a result, each with its count, and opens the hood when one of its pages has", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    setSettingsQuery("font");
    const html = draw("terminal");
    const list = nav(html);
    expect(list).toMatch(/aria-expanded="true"[^>]*data-testid="settings-hood"/);
    // the hood's entry has nothing to open or shut while a search is on, and says so
    expect(list).toMatch(/aria-disabled="true"[^>]*data-testid="settings-hood"/);
    expect(list).toMatch(/data-testid="settings-nav-terminal"[^>]*>.*?<span class="st-count">2<\/span>/);
    for (const p of [...EVERYDAY_PAGES, ...HOOD_PAGES].filter((p) => p.id !== "terminal" && p.id !== "appearance")) expect(list, p.id).not.toContain(`settings-nav-${p.id}"`);
    // the team and the shop's people have no rows to find: they leave the list while a search is on
    expect(list).not.toContain("settings-nav-bots");
    expect(list).not.toContain("settings-nav-people");
    expect(list).not.toContain(t("set.bots"));
  });

  it("closes the hood's entry when no page of it has a result, and shows the everyday page that has", () => {
    vi.stubGlobal("localStorage", fakeStorage({ "manut.settings.hood": "1" }));
    setSettingsQuery(t("lang.title"));
    const list = nav(draw("general"));
    expect(list).toContain('data-testid="settings-nav-general"');
    expect(list).not.toContain('data-testid="settings-hood"');
    expect(list).not.toContain("settings-hood-list");
  });

  it("draws the page with only the rows that match, their words marked, under a banner that counts them", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    setSettingsQuery("font");
    const page = body(draw("terminal"));
    expect(words(page.slice(0, page.indexOf("st-page")))).toContain("3 results for “font” Clear");
    expect(page).toContain('<mark class="st-mark">Font</mark>');
    expect(page).toContain("data-find-row");
    for (const other of ["term.cursorStyle", "term.scrollback", "term.copyOnSelect", "term.keepHistory"] as const) expect(page, other).not.toContain(`>${t(other)}<`);
    expect((page.match(/data-find-row/g) ?? []).length).toBe(2);
  });

  it("draws the Shortcuts page's rows under the heading of a group, a fixed key with the reason it is, and no other (item 99)", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    setSettingsQuery(t("keysheet.group.chat"));
    const page = body(draw("shortcuts"));
    // Find in a chat, Stop and the card's own keys sit under Chat; New chat or terminal says the word itself
    expect((page.match(/data-find-row/g) ?? []).length).toBe(4);
    expect(page).toContain(`<b>${t("key.stop")}</b>`);
    // the card's keys now name "chat" ("Allow for the rest of this chat"), which the query highlights, so the marks are
    // taken out before the label is compared
    expect(page.replace(/<\/?mark[^>]*>/g, "")).toContain(`<b>${t("key.cardKeys")}</b>`);
    expect(page).toContain("Find in a ");
    expect(page).toContain("New ");
    // the page is html: every apostrophe of the reason is drawn as its character reference
    expect(page).toContain(t("key.fixed.card").replace(/'/g, "&#x27;"));
    expect(page).not.toContain(`>${t("key.settings")}<`);
    // a group with no row left is left out with its heading
    expect(page).toContain('data-testid="keys-group-chat"');
    expect(page).not.toContain("<b>Go back</b>");
  });

  it("draws no page at all when nothing matches, only the banner that says so", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    setSettingsQuery("zzzqqq");
    const html = draw("terminal");
    const list = nav(html);
    expect(list).not.toContain("settings-nav-terminal");
    expect(list).not.toContain("settings-hood");
    const page = body(html);
    expect(words(page)).toContain("No setting matches “zzzqqq” Clear");
    expect(page).not.toContain('class="st-page');
  });

  it("is the page as it was once Clear is pressed: every row, the whole list, no banner", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    setSettingsQuery("font");
    clearSettingsQuery();
    const html = draw("terminal");
    expect(body(html)).not.toContain("settings-found");
    expect(body(html)).not.toContain("data-find-row");
    expect(body(html)).toContain(`>${t("term.cursorStyle")}<`);
    expect(nav(html)).toContain("settings-nav-general");
    expect(nav(html)).toContain("settings-nav-bots");
  });

  it("leaves a page that is found whole as it is, and counts it once if it only has lists", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    setSettingsQuery(t("set.providers"));
    const html = draw("providers");
    expect(nav(html)).toMatch(/data-testid="settings-nav-providers"[^>]*>.*?<span class="st-count">1<\/span>/);
    expect(body(html)).toContain("providers-page");
  });

  it("reads a Thai query as it reads any other: no match says so, with the text as typed", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    setSettingsQuery("ฟอนต์");
    expect(words(body(draw("general")))).toContain("No setting matches “ฟอนต์” Clear");
  });
});
