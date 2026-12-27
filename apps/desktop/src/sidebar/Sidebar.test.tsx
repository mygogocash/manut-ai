// The side menu as the chat-first redesign draws it (item 323), drawn with react-dom/server: the workspace's name on top, the
// three links in order, the team above the chats (item 381a; TeamList.test.tsx has the team's own), the one lit row, the
// Needs-you count, the chats by day with their dots, and at the foot More, Code and the person's name, each of the last a menu
// button. The store tests draw the connected menu on the app's own store, where menu.ts decides the lit row.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import { forgetKeys, KEYS_KEY, setKeys } from "../app/keys";
import { showMember } from "../pages/memberShown";
import { getStore, selectSidebarBots } from "../state/store";
import { SideMenu, Sidebar, type Budget, type RecentItem, type SideMenuProps } from "./Sidebar";
import type { SideRow } from "./menu";
import { withoutTags } from "../withoutTags";

/** The words drawn, without each chat's "⋯" (its menu button's glyph). */
const words = (html: string) => withoutTags(html).replace(/⋯/g, " ").replace(/\s+/g, " ");
const count = (html: string, needle: string) => html.split(needle).length - 1;
const noop = () => {};

function menu(over: Partial<SideMenuProps> & { current?: SideRow | null; budget?: Budget } = {}) {
  setLang("en");
  return renderToString(
    <SideMenu
      needs={0}
      recent={[]}
      settings={false}
      onRow={noop}
      onSearch={noop}
      onAccount={noop}
      {...over}
      current={over.current === undefined ? "new" : over.current}
    />,
  );
}

/** The test id of each element marked as the page open, in order. */
const currentOf = (html: string) => [...html.matchAll(/aria-current="page"[^>]*data-testid="([^"]+)"/g)].map((m) => m[1]);

describe("the side menu", () => {
  it("has the approved order: the workspace, New chat, Search, Needs you, the team, the chats, then Library, More, Code and the person", () => {
    const html = menu({ team: <p>The team</p> });
    expect(html).toContain('data-testid="sidebar"');
    expect(words(html)).toMatch(/Your workspace New chat Search Needs you The team Recents No chats yet\..* Library More Code Y You $/);
    expect(html).toMatch(/class="sb-nav-k" aria-hidden="true" data-key="(?:⌘K|Ctrl\+K)" data-testid="menu-search-key"/);
    // the team and the chats scroll as one list, under the links that stay
    expect(html.slice(html.indexOf('data-testid="menu-chats"'))).toContain("The team");
    // the old brand button, and the rows that moved into More or left, are not rows any more
    for (const gone of ["menu-home", "menu-customize", "menu-history"]) expect(html, gone).not.toContain(`data-testid="${gone}"`);
  });

  it("has Hide beside the workspace's name, and a hidden menu takes no focus and no clicks (the owner's ask of 27 Nov 2026)", () => {
    const shown = menu({ onHide: noop });
    expect(shown).toMatch(/data-testid="shop-switch"[\s\S]*aria-label="Hide the side menu"[^>]*data-testid="menu-hide"/);
    expect(shown).not.toMatch(/data-testid="sidebar"[^>]*inert/);
    const hidden = menu({ onHide: noop, hidden: true });
    expect(hidden).toMatch(/<nav[^>]*inert=""[^>]*aria-hidden="true"|<nav[^>]*aria-hidden="true"[^>]*inert=""/);
    // without the action, no button
    expect(menu()).not.toContain("menu-hide");
  });

  it("lights exactly the row of the place open, or none", () => {
    for (const row of ["new", "needs", "code", "more"] as const) expect(currentOf(menu({ current: row })), row).toEqual([`menu-${row}`]);
    expect(currentOf(menu({ current: null }))).toEqual([]);
    // the person's name is lit while Settings is open
    expect(currentOf(menu({ current: null, settings: true }))).toEqual(["nav-settings"]);
  });

  it("counts the open asks beside Needs you, and shows no count at 0", () => {
    expect(menu({ needs: 0 })).not.toContain('class="cnt"');
    expect(menu({ needs: 0 })).not.toMatch(/aria-label="Needs you/);
    expect(menu({ needs: 4 })).toMatch(/data-testid="menu-needs"[^>]*>[\s\S]*?Needs you<\/span><span class="cnt" data-testid="menu-needs-count">4<\/span>/);
  });

  it("caps the Needs you pill at 99+ while keeping the exact count in the row's accessible name (item 237v)", () => {
    const one = menu({ needs: 1 });
    expect(one).toContain('aria-label="Needs you, 1 waiting"');
    expect(one).toContain('<span class="cnt" data-testid="menu-needs-count">1</span>');

    const atCap = menu({ needs: 99 });
    expect(atCap).toContain('aria-label="Needs you, 99 waiting"');
    expect(atCap).toContain('<span class="cnt" data-testid="menu-needs-count">99</span>');

    const overCap = menu({ needs: 100 });
    expect(overCap).toContain('aria-label="Needs you, 100 waiting"');
    expect(overCap).toContain('<span class="cnt" data-testid="menu-needs-count">99+</span>');

    const many = menu({ needs: 245 });
    expect(many).toContain('aria-label="Needs you, 245 waiting"');
    expect(many).toContain('<span class="cnt" data-testid="menu-needs-count">99+</span>');

    for (const [lang, expectedAria] of [
      ["ja", "対応が必要、120件待ち"],
      ["ko", "확인 필요, 120건 대기 중"],
      ["zh", "需要你处理，120 项等待处理"],
    ] as const) {
      setLang(lang);
      const html = renderToString(<SideMenu current="needs" needs={120} recent={[]} settings={false} onRow={noop} onSearch={noop} onAccount={noop} />);
      expect(html, lang).toContain(`aria-label="${expectedAria}"`);
      expect(html, lang).toContain('<span class="cnt" data-testid="menu-needs-count">99+</span>');
    }
    setLang("en");
  });

  it("lists the chats under their day, newest first, and says so when there are none", () => {
    // Local noon, whatever the host's zone: on the real clock, in the first minute after midnight a chat a minute old
    // was read under Yesterday (a train's run on 9 Dec 2026 reached this test at 00:00 UTC).
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0, 0));
    try {
      const now = Date.now() / 1000;
      const recent: RecentItem[] = [
        { key: "a", title: "Discount for a bulk order", open: noop, ts: now - 60 },
        { key: "b", title: "Replies about late parcels", open: noop, ts: now - 60 },
        { key: "c", title: "Christmas post", open: noop, ts: now - 40 * 86400 },
      ];
      const html = menu({ recent });
      expect(words(html)).toMatch(/Today Discount for a bulk order Replies about late parcels Earlier Christmas post/);
      expect(count(html, 'data-testid="menu-recent"')).toBe(3);
      expect(words(menu({ recent: [] }))).toContain("No chats yet. New chat starts one.");
      expect(menu({ recent: [], loading: true })).toMatch(/aria-busy="true" aria-label="Loading your chats" data-testid="menu-chats-loading"/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("marks a pinned chat and a settled chat, and gives each chat its menu button (item 76)", () => {
    const recent: RecentItem[] = [
      { key: "a", title: "Pinned one", open: noop, place: "pinned", rowKey: "thread:buddy:a" },
      { key: "b", title: "Plain one", open: noop, rowKey: "thread:buddy:b" },
      { key: "c", title: "Settled one", open: noop, place: "settled", rowKey: "thread:buddy:c" },
    ];
    const html = menu({ recent });
    expect(words(html)).toMatch(/Pinned Pinned one Today Plain one Done for now Settled one/);
    expect(count(html, 'data-testid="menu-recent-pin"')).toBe(1);
    expect(count(html, 'data-testid="row-more"')).toBe(3);
    expect(html).toMatch(/data-place="settled"/);
    // the menus stay shut until they are asked for
    expect(html).not.toContain('role="menu"');
  });

  it("gives a chat a live dot while a member works in it and an amber one while it waits, each with its words", () => {
    const recent: RecentItem[] = [
      { key: "a", title: "Answering a customer", open: noop, working: true },
      { key: "b", title: "Christmas post", open: noop, needs: true, working: true },
      { key: "c", title: "Receipts", open: noop },
    ];
    const html = menu({ recent });
    expect(count(html, 'data-testid="menu-dot-live"')).toBe(1);
    expect(count(html, 'data-testid="menu-dot-wait"')).toBe(1);
    expect(html).toMatch(/Answering a customer<\/span><span class="vh">, <!-- -->a team member is working in it<\/span>/);
    expect(html).toMatch(/Christmas post<\/span><span class="vh">, <!-- -->waiting for you<\/span>/);
    // the dots are drawings: their words are on the row
    expect(html).toMatch(/<span class="rec-dot live" aria-hidden="true"/);
  });

  it("names the workspace at the top, as a menu button, with Helper when the person only helps there", () => {
    const html = menu({ workspace: "Northlight Studio", helping: true });
    expect(html).toMatch(/<button type="button" class="sb-ws" aria-haspopup="menu" aria-expanded="false" aria-label="Workspace: Northlight Studio" title="Northlight Studio" data-testid="shop-switch">/);
    expect(html).toMatch(/<span class="sb-ws-sq" aria-hidden="true">N<\/span><span class="sb-ws-n">Northlight Studio<\/span><span class="acct-role" data-testid="acct-role">Helper<\/span>/);
    expect(menu()).toMatch(/aria-label="Workspace: Your workspace"/);
    expect(menu()).not.toContain("acct-role");
  });

  it("ends on Library, More, Code and the person's name, the second and the last menu buttons", () => {
    const html = menu({ account: { name: "Fon", initial: "F" } });
    expect(html).toMatch(/<button type="button" class="nav" data-testid="menu-artifacts">/);
    expect(html).toMatch(/<button type="button" class="nav" aria-haspopup="menu" aria-expanded="false" aria-label="More" data-testid="menu-more">/);
    expect(html).toMatch(/<button type="button" class="nav"[^>]*data-testid="menu-code">/);
    expect(html).toMatch(/<button type="button" class="acct" aria-haspopup="menu" aria-expanded="false" aria-label="Account: Fon" data-testid="nav-settings"><span class="av" aria-hidden="true">F<\/span><span class="acct-n">Fon<\/span>/);
    // until the person is known it says You
    expect(menu()).toMatch(/<span class="av" aria-hidden="true">Y<\/span><span class="acct-n">You<\/span>/);
  });

  it("shows no budget until the runtime has one: no invented numbers", () => {
    const html = menu();
    expect(html).not.toContain("planp");
    expect(html).not.toContain("฿");
    // an amount that is not whole satang draws nothing rather than a guess
    expect(menu({ budget: { spentSatang: 186.5, capSatang: 30000 } })).not.toContain("planp");
    expect(menu({ budget: { spentSatang: -1, capSatang: 30000 } })).not.toContain("planp");
  });

  it("keeps the canvas's budget pill in the foot, above Library, More, Code and the person (item 85i)", () => {
    const html = menu({ budget: { spentSatang: 18600, capSatang: 30000 }, account: { name: "Fon", initial: "F" } });
    expect(html).toMatch(/<span class="planp" role="img" aria-label="AI budget this month: ฿186 of ฿300" data-testid="menu-budget">฿186 of ฿300<\/span>/);
    expect(words(html)).toMatch(/฿186 of ฿300 Library More Code F Fon $/);
    // the coding tools' marks are not in the menu's foot: they are on the Code page
    expect(html).not.toContain('data-testid="usage"');
  });
});

describe("the menu on the app's store", () => {
  it("lights New chat on Home, Manut on the lead's chat, a member on their own, My team and Library on their pages, More on its own, and nothing in Settings", async () => {
    setLang("en");
    const store = getStore();
    await store.actions.init();
    expect(store.getState().selectedBot).toBe("buddy");
    expect(store.getState().ui.view).toBe("home");
    const lit = () => currentOf(renderToString(<Sidebar />));
    expect(lit()).toEqual(["menu-new"]);
    // Buddy is the seed's lead (is_default), so its main chat is Manut's
    await store.actions.selectBot("buddy");
    expect(lit()).toEqual(["menu-manut"]);
    store.actions.openPage("home");
    expect(lit()).toEqual(["menu-new"]);
    await store.actions.selectBot("ton");
    expect(lit()).toEqual(["menu-member-ton"]);
    store.actions.openPage("team");
    expect(lit()).toEqual(["menu-team"]);
    // a member's own page is a view inside My team, and it is the member's row that says where the person is
    showMember(store.getState().shops.current, "ton");
    expect(lit()).toEqual(["menu-member-ton"]);
    showMember(store.getState().shops.current, null);
    expect(lit()).toEqual(["menu-team"]);
    // History is ⌘K's now, and lights no row
    store.actions.openPage("history");
    expect(lit()).toEqual([]);
    store.actions.openPage("artifacts");
    expect(lit()).toEqual(["menu-artifacts"]);
    store.actions.openPage("customize");
    expect(lit()).toEqual(["menu-more"]);
    store.actions.openAutomations();
    expect(lit()).toEqual(["menu-more"]);
    store.actions.openActivity();
    expect(lit()).toEqual(["menu-more"]);
    store.actions.openSettings();
    const html = renderToString(<Sidebar />);
    expect(currentOf(html)).toEqual(["nav-settings"]);
    // the three links, Library, More and Code
    expect(count(html, 'class="nav"')).toBe(6);
  });

  it("shows the workspace the first run kept at the top as soon as the name's Continue keeps it, and the account row says You, which the setup no longer asks for", async () => {
    setLang("en");
    const store = getStore();
    await store.actions.init();
    const a = store.actions;
    a.openFirstRun();
    a.firstRunDo({ type: "name", value: "Northlight Studio" });
    expect(words(renderToString(<Sidebar />))).not.toContain("Northlight Studio");
    a.firstRunDo({ type: "next" });
    const html = renderToString(<Sidebar />);
    expect(html).toMatch(/<span class="av" aria-hidden="true">Y<\/span><span class="acct-n">You<\/span>/);
    expect(html).toMatch(/<span class="sb-ws-n">Northlight Studio<\/span>/);
    a.firstRunEnd();
  });

  it("draws the quiet bars only while the lists are being read, and says there are no chats once they were, though a member's list never came (CodeRabbit on #473)", async () => {
    setLang("en");
    const store = getStore();
    await store.actions.init();
    // every member's list is absent again (a switch of shop drops them), and the first member's is then read with no chat in it: the
    // others' never come, as an offline member's is never asked for and a read that failed is not read again
    store.dispatch({ type: "shop.switched" });
    const members = selectSidebarBots(store.getState()).map((b) => b.name);
    expect(members.length).toBeGreaterThan(1);
    store.dispatch({ type: "threads", bot: members[0], threads: [] });
    expect(store.getState().threads[members[1]]).toBeUndefined();
    store.dispatch({ type: "threads.loading", on: true });
    expect(renderToString(<Sidebar />)).toContain('aria-busy="true" aria-label="Loading your chats" data-testid="menu-chats-loading"');
    store.dispatch({ type: "threads.loading", on: false });
    const html = renderToString(<Sidebar />);
    expect(html).toContain('data-testid="menu-chats-empty"');
    expect(html).not.toContain("menu-chats-loading");
  });
});

describe("the buttons that have a key say it in their tooltip (item 167d)", () => {
  const storage = new Map<string, string>();
  const mac = (on: boolean) => vi.stubGlobal("navigator", { platform: on ? "MacIntel" : "Linux x86_64" });
  beforeEach(() => {
    storage.clear();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) };
    forgetKeys();
    mac(true);
  });
  afterEach(() => vi.unstubAllGlobals());

  const withHide = () => renderToString(<SideMenu current="new" needs={0} recent={[]} settings={false} onRow={noop} onSearch={noop} onAccount={noop} onHide={noop} />);
  /** A button's tooltip and the key it names to assistive technology, found by its test id. */
  const tip = (html: string, id: string) => {
    const tag = new RegExp(`<button[^>]*data-testid="${id}"[^>]*>`).exec(html)?.[0] ?? "";
    return { title: /title="([^"]*)"/.exec(tag)?.[1], keys: /aria-keyshortcuts="([^"]*)"/.exec(tag)?.[1], label: /aria-label="([^"]*)"/.exec(tag)?.[1] };
  };

  it("names the palette's and the side menu's keys on Search and Hide", () => {
    setLang("en");
    const html = withHide();
    // Search is a row with its word now, which names it; Hide is an icon, named by its label
    expect(tip(html, "menu-search")).toEqual({ title: "Search (⌘K)", keys: "Meta+K", label: undefined });
    expect(tip(html, "menu-hide")).toEqual({ title: "Hide the side menu (⇧⌘S)", keys: "Shift+Meta+S", label: "Hide the side menu" });
  });

  it("draws the keys of the keyboard it is on", () => {
    setLang("en");
    mac(false);
    forgetKeys();
    expect(tip(withHide(), "menu-search").title).toBe("Search (Ctrl+K)");
    expect(tip(withHide(), "menu-hide").title).toBe("Hide the side menu (Ctrl+Shift+S)");
  });

  it("names the key the person set, and the words alone when they gave none", () => {
    setLang("en");
    // ⌘P is quick open's since item 149, so the person's own key here is one no default takes
    setKeys("search", [{ meta: true, ctrl: false, alt: false, shift: false, code: "KeyU" }], true);
    const custom = withHide();
    expect(tip(custom, "menu-search").title).toBe("Search (⌘U)");
    expect(tip(custom, "menu-search").keys).toBe("Meta+U");
    expect(custom).toContain('<span class="sb-nav-k" aria-hidden="true" data-key="⌘U" data-testid="menu-search-key"></span>');
    storage.set(KEYS_KEY, JSON.stringify({ search: [], sidebar: [] }));
    forgetKeys();
    const unbound = withHide();
    expect(tip(unbound, "menu-search")).toEqual({ title: "Search", keys: undefined, label: undefined });
    expect(unbound).not.toContain('data-testid="menu-search-key"');
    expect(tip(unbound, "menu-hide")).toEqual({ title: "Hide the side menu", keys: undefined, label: "Hide the side menu" });
  });

  it("writes the tooltip in the language's own brackets", () => {
    setLang("ja");
    expect(tip(withHide(), "menu-search").title).toMatch(/（⌘K）$/);
    setLang("en");
  });
});
