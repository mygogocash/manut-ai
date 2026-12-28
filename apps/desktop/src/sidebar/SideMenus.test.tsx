// The sidebar's three small menus (item 323), drawn open with react-dom/server: the workspace switcher under the workspace's
// name, More's pages and the account menu over the person's name. What a press does in them (the keys, the focus, a step's
// change, closing) is the browser's to show: e2e/sidebar-redesign.spec.ts.
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetKeys } from "../app/keys";
import { setLang } from "../i18n";
import type { ShopRow } from "../lib/protocol";
import { AccountMenu, type AccountMenuProps } from "./AccountMenu";
import { MORE_ICON, MoreMenu } from "./MoreMenu";
import { PAGES } from "../settings/pages";
import { startAt } from "./SidePop";
import { WorkspaceMenu, workspaceInitial } from "./WorkspaceMenu";
import { withoutTags } from "../withoutTags";

const noop = () => {};
const words = (html: string) => withoutTags(html).replace(/\s+/g, " ").trim();
/** The test ids of a menu's items, in order. */
const items = (html: string) => [...html.matchAll(/role="menuitem(?:radio)?"[^>]*data-testid="([^"]+)"/g)].map((m) => m[1]);

afterEach(() => setLang("en"));

describe("a sidebar menu", () => {
  it("starts on the ticked choice when there is one, else on the first item", () => {
    expect(startAt([])).toBe(0);
    expect(startAt([{}, {}])).toBe(0);
    expect(startAt([{ checked: false }, { checked: true }, {}])).toBe(1);
  });

  it("is shut until it is asked for, its button saying what it opens", () => {
    setLang("en");
    const html = renderToString(<MoreMenu helper={false} lit={false} current={null} onOpen={noop} />);
    expect(html).toMatch(/<button type="button" class="nav" aria-haspopup="menu" aria-expanded="false" aria-label="More" data-testid="menu-more">/);
    expect(html).not.toContain('role="menu"');
  });
});

describe("the workspace switcher", () => {
  const A: ShopRow = { id: "pilot:a", name: "Northlight Studio", owner: "Fon", role: "owner" };
  const B: ShopRow = { id: "pilot:b", name: "Ran Pa Noi", owner: "Noi", role: "helper" };
  const open = (list: ShopRow[], current: string | null, name = "Northlight Studio") =>
    renderToString(<WorkspaceMenu name={name} list={list} current={current} onSwitch={noop} onNew={noop} startOpen />);

  it("lists the person's workspaces with initial badges, role, radio state and New workspace…, with the separation note outside role=menu and linked via aria-describedby", () => {
    setLang("en");
    const html = open([A, B], A.id);
    expect(html).toContain('data-testid="shop-menu"');
    const menuMatch = /<div id="[^"]+" class="sb-pop-menu" role="menu" aria-label="Your workspaces" aria-describedby="([^"]+)">([\s\S]*?)<\/div><div id="([^"]+)" class="sb-pop-foot">([\s\S]*?)<\/div><\/div>/.exec(html);
    expect(menuMatch).not.toBeNull();
    const [, describedBy, menuInner, footId, footInner] = menuMatch!;
    expect(describedBy).toBe(footId);
    // The separation note lives outside role="menu" (valid WAI-ARIA menu children) and is linked via aria-describedby.
    expect(menuInner).not.toContain('data-testid="ws-separate-note"');
    expect(footInner).toContain('data-testid="ws-separate-note"');
    expect(items(html)).toEqual(["shop-item", "shop-item", "ws-new"]);
    expect(words(html)).toMatch(/N Northlight Studio Owner R Ran Pa Noi Helper New workspace… Each workspace keeps its own team, memory and budget separate\.$/);
    expect(html).toMatch(/role="menuitemradio" aria-checked="true" class="sb-mi sb-ws-item" data-testid="shop-item"><span class="sb-ws-av" aria-hidden="true">N<\/span>/);
    expect(html).toMatch(/<span class="sb-ws-rd on" aria-hidden="true"><\/span><\/button>/);
    expect(html).toMatch(/role="menuitemradio" aria-checked="false" class="sb-mi sb-ws-item" data-testid="shop-item"><span class="sb-ws-av sb-ws-av-1" aria-hidden="true">R<\/span>/);
    expect(html).toMatch(/<span class="sb-ws-rd" aria-hidden="true"><\/span><\/button>/);
    // New workspace… is set apart by a divider
    expect(html).toMatch(/<div class="sb-sep" role="separator"><\/div><button[^>]*data-testid="ws-new"/);
  });

  it("matches the active trigger badge colour to the selected workspace row", () => {
    setLang("en");
    const firstActive = open([A, B], A.id, A.name);
    expect(firstActive).toContain('<span class="sb-ws-sq" aria-hidden="true">N</span>');
    const secondActive = open([A, B], B.id, B.name);
    expect(secondActive).toContain('<span class="sb-ws-sq sb-ws-av-1" aria-hidden="true">R</span>');
  });

  it("names the one workspace of a runtime that lists none, ticked, with consistent M initial when unnamed", () => {
    setLang("en");
    const html = open([], null, "");
    expect(html).toMatch(/aria-checked="true" aria-disabled="true" data-testid="shop-item"/);
    expect(html).toContain('<span class="sb-ws-sq" aria-hidden="true">M</span>');
    expect(html).toContain('<span class="sb-ws-av" aria-hidden="true">M</span>');
    expect(words(html)).toMatch(/M Your workspace New workspace… Each workspace keeps its own team, memory and budget separate\.$/);
  });

  it("puts the workspace's first letter in its square, and M for one with no name yet", () => {
    expect(workspaceInitial("northlight studio")).toBe("N");
    expect(workspaceInitial("  บ้านขนมแดง")).toBe("บ");
    expect(workspaceInitial("")).toBe("M");
  });
});

describe("More", () => {
  it("offers Customize, Activity, Automations and Machines, in that order", () => {
    setLang("en");
    const html = renderToString(<MoreMenu helper={false} lit current={null} onOpen={noop} startOpen />);
    expect(html).toMatch(/aria-current="page" data-testid="menu-more"/);
    expect(html).toMatch(/role="menu" aria-label="More" data-testid="more-menu"/);
    expect(items(html)).toEqual(["menu-customize", "menu-activity", "menu-automations", "menu-machines"]);
    expect(words(html)).toMatch(/More Customize Activity Automations Machines$/);
  });

  it("leaves out of a helper's menu the pages that are the owner's alone", () => {
    setLang("en");
    const html = renderToString(<MoreMenu helper lit={false} current={null} onOpen={noop} startOpen />);
    expect(items(html)).toEqual(["menu-customize", "menu-machines"]);
  });

  it("marks the entry whose page is open", () => {
    setLang("en");
    const html = renderToString(<MoreMenu helper={false} lit current="automations" onOpen={noop} startOpen />);
    expect([...html.matchAll(/aria-current="page" data-testid="([^"]+)"/g)].map((m) => m[1])).toEqual(["menu-more", "menu-automations"]);
  });

  it("draws Machines as Settings' list draws the page both open", () => {
    expect(MORE_ICON.machines).toBe(PAGES.find((p) => p.id === "machines")!.icon);
  });

  it("has words in every language, Machines kept as Settings names it, and uses งานประจำ for scheduled work in Thai", () => {
    setLang("ja");
    const html = renderToString(<MoreMenu helper={false} lit={false} current={null} onOpen={noop} startOpen />);
    expect(words(html)).toBe("その他 カスタマイズ アクティビティ 自動化 Machines");
    setLang("th");
    const thHtml = renderToString(<MoreMenu helper={false} lit={false} current={null} onOpen={noop} startOpen />);
    expect(words(thHtml)).toBe("เพิ่มเติม ปรับแต่ง กิจกรรม งานประจำ Machines");
  });
});

describe("the account menu", () => {
  const storage = new Map<string, string>();
  beforeEach(() => {
    storage.clear();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) };
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    forgetKeys();
  });
  afterEach(() => vi.unstubAllGlobals());

  const props = (over: Partial<AccountMenuProps> = {}): AccountMenuProps => ({
    account: { name: "Fon", initial: "F" },
    settings: false,
    lang: "en",
    signedIn: false,
    onSettings: noop,
    onLanguage: noop,
    onKeySheet: noop,
    onReport: noop,
    onSignOut: noop,
    startOpen: true,
    ...over,
  });

  it("offers Settings with its key, Language and Help, each of the last two opening its own list", () => {
    setLang("en");
    const html = renderToString(<AccountMenu {...props()} />);
    expect(html).toMatch(/role="menu" aria-label="Account" data-testid="acct-menu"/);
    expect(items(html)).toEqual(["acct-settings", "acct-lang", "acct-help"]);
    expect(html).toMatch(/<button type="button" role="menuitem" class="sb-mi" aria-keyshortcuts="Meta\+," data-testid="acct-settings">/);
    expect(html).toMatch(/data-testid="acct-settings">[\s\S]*?<kbd class="kcap">⌘<\/kbd><kbd class="kcap">,<\/kbd>/);
    expect(html).toMatch(/aria-haspopup="menu" data-testid="acct-lang"/);
    expect(html).toMatch(/aria-haspopup="menu" data-testid="acct-help"/);
    // no sign-in is held, so there is nothing to sign out of
    expect(html).not.toContain("acct-signout");
  });

  it("ends with Sign out…, after a divider, while a sign-in is held", () => {
    setLang("en");
    const html = renderToString(<AccountMenu {...props({ signedIn: true })} />);
    expect(items(html)).toEqual(["acct-settings", "acct-lang", "acct-help", "acct-signout"]);
    expect(html).toMatch(/<div class="sb-sep" role="separator"><\/div><button[^>]*data-testid="acct-signout">[\s\S]*?Sign out…/);
  });

  it("lists the app's languages, each in its own words, with a tick on the one in use", () => {
    setLang("en");
    const html = renderToString(<AccountMenu {...props({ lang: "ko", startStep: "lang" })} />);
    expect(items(html)).toEqual(["acct-back", "acct-lang-en", "acct-lang-th", "acct-lang-ko", "acct-lang-ja", "acct-lang-zh"]);
    expect([...html.matchAll(/aria-checked="true"[^>]*data-testid="([^"]+)"/g)].map((m) => m[1])).toEqual(["acct-lang-ko"]);
    expect(html).toMatch(/lang="th" data-testid="acct-lang-th"/);
    expect(html).toMatch(/lang="ja" data-testid="acct-lang-ja"/);
  });

  it("offers the key sheet and Report a problem… under Help", () => {
    setLang("en");
    const html = renderToString(<AccountMenu {...props({ startStep: "help" })} />);
    expect(items(html)).toEqual(["acct-back", "acct-keys", "acct-report"]);
    expect(words(html)).toMatch(/Back Show every shortcut ⌘ \/ Report a problem…$/);
  });

  it("names the person on its button, lit while Settings is open", () => {
    setLang("en");
    const html = renderToString(<AccountMenu {...props({ settings: true, startOpen: false })} />);
    expect(html).toMatch(/class="acct" aria-haspopup="menu" aria-expanded="false" aria-label="Account: Fon" aria-current="page" data-testid="nav-settings"/);
  });
});
