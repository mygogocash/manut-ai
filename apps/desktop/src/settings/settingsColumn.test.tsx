// Settings as one quiet column (item 85h): the everyday pages first and the developer pages under one "Under the hood"
// entry, which a link to one of its pages opens; one segmented switch for Settings and Home; and the stylesheets held
// to the canvas's scale and rhythm (docs/design-audit.md, findings 4, 10, 13, 19 and 20). How the column looks and
// collapses at 900 wide is in e2e/settings-column.spec.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { setLang, t } from "../i18n";
import { parseCss, type CssRule } from "../theme/cssRules";
import { Modes } from "../ui/Modes";
import { APP_PAGES, EVERYDAY_PAGES, HOOD_PAGES, inHood, LIST_ICON } from "./pages";

const SRC = join(__dirname, "..");
const read = (f: string) => readFileSync(join(SRC, f), "utf8");

function fakeStorage(seed: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(seed));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(), key: () => null, length: 0 };
}

const noop = () => {};

describe("Settings' pages", () => {
  it("lists the everyday pages first and the developer pages under the hood, every id kept", () => {
    // Appearance and Updates became pages of their own in item 326; Sharing and access and Machines moved under the hood in item 310;
    // Sharing (gap-share-chat) is in the Shop group. Every id is kept.
    expect(EVERYDAY_PAGES.map((p) => p.id)).toEqual(["general", "appearance", "shortcuts", "ai", "voice", "updates", "answers", "sharing"]);
    expect(HOOD_PAGES.map((p) => p.id)).toEqual(["remote", "machines", "terminal", "code", "providers", "computer", "worktrees", "source", "artifacts", "mcp", "workflows", "developer", "report"]);
    // Code joins the developer pages without changing the other pages' order or ids.
    expect(APP_PAGES.map((p) => p.id)).toEqual(["general", "appearance", "shortcuts", "ai", "voice", "updates", "answers", "sharing", "remote", "machines", "terminal", "code", "providers", "computer", "worktrees", "source", "artifacts", "mcp", "workflows", "developer", "report"]);
    expect(inHood("terminal")).toBe(true);
    expect(inHood("code")).toBe(true);
    expect(inHood("general")).toBe(false);
    expect(inHood("bot:kami")).toBe(false);
  });
});

describe("Settings' list", () => {
  // Settings loads every one of its pages' modules, which takes a few seconds on a cold run.
  let Settings: (p: { page: string; onClose: () => void }) => ReactElement;
  beforeAll(async () => {
    setLang("en");
    const { getStore } = await import("../state/store");
    Settings = (await import("./Settings.slot")).default as typeof Settings;
    await getStore().actions.init();
  }, 30_000);
  beforeEach(() => setLang("en"));
  afterEach(() => vi.unstubAllGlobals());

  const nav = (html: string) => html.slice(html.indexOf("<nav"), html.indexOf("</nav>"));
  const at = (html: string, testId: string) => html.indexOf(`data-testid="${testId}"`);

  it("starts with the hood closed: the groups You, Workspace and App first, each with its pages, then one entry for the developer pages (item 326)", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    const list = nav(renderToString(<Settings page="general" onClose={noop} />));
    expect(list).toMatch(/aria-expanded="false"[^>]*data-testid="settings-hood"[^>]*><span class="st-nav-i" aria-hidden="true"><svg[^]*?<\/svg><\/span><span class="st-nav-n">Under the hood</);
    for (const p of HOOD_PAGES) expect(list).not.toContain(`settings-nav-${p.id}"`);
    // You, then Shop, then App, then the hood, and each page in its own group
    expect(at(list, "settings-group-you")).toBeLessThan(at(list, "settings-group-shop"));
    expect(at(list, "settings-group-shop")).toBeLessThan(at(list, "settings-group-app"));
    expect(at(list, "settings-group-app")).toBeLessThan(at(list, "settings-hood"));
    expect(at(list, "settings-nav-general")).toBeLessThan(at(list, "settings-nav-voice"));
    expect(at(list, "settings-nav-voice")).toBeLessThan(at(list, "settings-group-shop"));
    expect(at(list, "settings-group-shop")).toBeLessThan(at(list, "settings-nav-bots"));
    expect(at(list, "settings-nav-bots")).toBeLessThan(at(list, "settings-group-app"));
    expect(at(list, "settings-group-app")).toBeLessThan(at(list, "settings-nav-updates"));
    expect(list).toMatch(/data-testid="settings-nav-general"[^>]*>.*?<span class="st-nav-n">General</);
    // the group names are words in sentence case, small and quiet over their pages; the stylesheet never draws them as capitals
    expect(list).toContain('<div class="st-gl" id="st-g-you">You</div>');
    expect(list).toContain('<div class="st-gl" id="st-g-shop">Workspace</div>');
    expect(list).toContain('<div class="st-gl" id="st-g-app">App</div>');
  });

  it("is a tab list, as the flow's last block says: one tab per page, the open page the selected one and the list's one stop of the Tab key", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    const list = nav(renderToString(<Settings page="voice" onClose={noop} />));
    expect(list).toMatch(/role="tablist" aria-orientation="vertical" aria-label="Settings sections"/);
    const tabs = [...list.matchAll(/<button[^>]*role="tab"[^>]*>/g)].map((m) => m[0]);
    expect(tabs.length).toBeGreaterThan(5);
    for (const tab of tabs) expect(tab).toContain('aria-controls="settings-panel"');
    // exactly one is selected and reachable by Tab; the others are reached by the arrow keys
    expect(tabs.filter((tab) => tab.includes('aria-selected="true"'))).toHaveLength(1);
    expect(tabs.filter((tab) => tab.includes('tabindex="0"'))).toHaveLength(1);
    expect(tabs.find((tab) => tab.includes('aria-selected="true"'))).toMatch(/data-testid="settings-nav-voice"/);
    // the page it opens is the tab panel, named by the tab
    const page = renderToString(<Settings page="voice" onClose={noop} />);
    expect(page).toMatch(/role="tabpanel" id="settings-panel" aria-labelledby="settings-tab-voice"/);
  });

  it("leads every entry of the list with an icon of the set, hidden from a screen reader, before its words (item 122)", () => {
    vi.stubGlobal("localStorage", fakeStorage({ "manut.settings.hood": "1" }));
    const list = nav(renderToString(<Settings page="general" onClose={noop} />));
    const entries = [...list.matchAll(/<button[^>]*data-testid="(settings-nav-[a-z]+|settings-hood)"[^>]*>([^]*?)<\/button>/g)];
    const ids = entries.map((m) => m[1]);
    // You (General, Appearance, Shortcuts, Manut's AI, Voice), then the workspace (the team, People, Permission, Security, Plan and usage,
    // Your data, How Manut answers, and Sharing last), then App (Updates only: Sharing and access and Machines moved under the hood,
    // item 310), then the hood
    expect(ids).toEqual([
      "settings-nav-general",
      "settings-nav-appearance",
      "settings-nav-shortcuts",
      "settings-nav-ai",
      "settings-nav-voice",
      "settings-nav-bots",
      "settings-nav-people",
      "settings-nav-consent",
      "settings-nav-security",
      "settings-nav-plan",
      "settings-nav-data",
      "settings-nav-answers",
      "settings-nav-sharing",
      "settings-nav-updates",
      "settings-hood",
      ...HOOD_PAGES.map((p) => `settings-nav-${p.id}`),
    ]);
    for (const [, id, inner] of entries) expect(inner, id).toMatch(/^<span class="st-nav-i" aria-hidden="true"><svg class="ic" width="16" height="16"/);
    // every page's icon is its own, and so is each entry's that is not an App page
    const icons = [...EVERYDAY_PAGES, ...HOOD_PAGES].map((p) => p.icon);
    expect(new Set(icons).size).toBe(icons.length);
    const all = [...icons, ...Object.values(LIST_ICON)];
    expect(new Set(all).size).toBe(all.length);
  });

  it("lists Security for a shop the person owns, and not for one they help at, where a link to it opens General (item 237k)", async () => {
    vi.stubGlobal("localStorage", fakeStorage());
    const { getStore } = await import("../state/store");
    const { HELPED_SHOP, OWN_SHOP } = await import("../runtime/mock/shops");
    const owned = renderToString(<Settings page="security" onClose={noop} />);
    expect(nav(owned)).toMatch(/aria-selected="true"[^>]*data-testid="settings-nav-security"/);
    expect(owned).toContain('data-testid="settings-page-security"');
    await getStore().actions.switchShop(HELPED_SHOP);
    try {
      const helped = renderToString(<Settings page="security" onClose={noop} />);
      expect(nav(helped)).not.toContain("settings-nav-security");
      expect(helped).toContain('data-testid="settings-page-general"');
      expect(helped).not.toContain('data-testid="security"');
    } finally {
      await getStore().actions.switchShop(OWN_SHOP);
    }
  });

  it("draws Appearance and the update channel on pages of their own, and General no longer draws them (item 326)", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    const general = renderToString(<Settings page="general" onClose={noop} />);
    // the language row stays in General; the look of the app and how it updates have moved
    expect(general).toContain('data-testid="language"');
    expect(general).not.toContain('data-testid="appearance"');
    expect(general).not.toContain('data-testid="theme-pick"');
    expect(general).not.toContain('data-testid="update-channel-seg"');
    expect(general).not.toContain(">Appearance</div>");
    const look = renderToString(<Settings page="appearance" onClose={noop} />);
    expect(look).toContain('data-testid="settings-page-appearance"');
    expect(look).toContain('data-testid="appearance"');
    expect(look).toContain('data-testid="theme-pick"');
    expect(look).toContain('<h2 class="st-h" data-testid="settings-title">Appearance</h2>');
    const updates = renderToString(<Settings page="updates" onClose={noop} />);
    expect(updates).toContain('data-testid="settings-page-updates"');
    expect(updates).toContain('data-testid="update-channel-seg"');
    expect(updates).toContain('<h2 class="st-h" data-testid="settings-title">Updates</h2>');
  });

  it("opens General for a link to a member's page when that member is not there, and the member's own page when they are (Qodo on #478)", async () => {
    vi.stubGlobal("localStorage", fakeStorage());
    const { getStore } = await import("../state/store");
    await getStore().actions.init();
    const gone = renderToString(<Settings page="bot:removed-long-ago" onClose={noop} />);
    expect(nav(gone)).toMatch(/aria-selected="true"[^>]*data-testid="settings-nav-general"/);
    expect(gone).toContain('data-testid="settings-page-general"');
    const member = getStore().getState().bots[0]?.name;
    expect(member).toBeTruthy();
    const here = renderToString(<Settings page={`bot:${member}`} onClose={noop} />);
    expect(nav(here)).toMatch(new RegExp(`aria-selected="true"[^>]*data-testid="settings-nav-bot-${member}"`));
  });

  it("lists Permission for a shop the person owns, and not for one they help at, where a link to it opens General (item 232)", async () => {
    vi.stubGlobal("localStorage", fakeStorage());
    const { getStore } = await import("../state/store");
    const { HELPED_SHOP, OWN_SHOP } = await import("../runtime/mock/shops");
    const owned = renderToString(<Settings page="consent" onClose={noop} />);
    expect(nav(owned)).toMatch(/class="on" aria-selected="true" aria-current="page"[^>]*data-testid="settings-nav-consent"/);
    expect(owned).toContain('data-testid="settings-page-consent"');
    await getStore().actions.switchShop(HELPED_SHOP);
    try {
      expect(getStore().getState().shops.current).toBe(HELPED_SHOP);
      const helped = renderToString(<Settings page="consent" onClose={noop} />);
      expect(nav(helped)).not.toContain("settings-nav-consent");
      expect(helped).toContain('data-testid="settings-page-general"');
      expect(helped).not.toContain('data-testid="consent"');
    } finally {
      await getStore().actions.switchShop(OWN_SHOP);
    }
  });

  it("opens the hood by itself when a link names one of its pages, with that page chosen", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    for (const id of ["remote", "machines", "terminal", "code", "workflows", "developer", "report"]) {
      const html = renderToString(<Settings page={id} onClose={noop} />);
      expect(nav(html), id).toMatch(/aria-expanded="true"[^>]*data-testid="settings-hood"/);
      expect(nav(html), id).toMatch(new RegExp(`class="on" aria-selected="true" aria-current="page"[^>]*data-testid="settings-nav-${id}"`));
      expect(html, id).toContain(`data-testid="settings-page-${id}"`);
    }
    // the ids of the two pages Providers replaced still land on it, inside the hood
    const html = renderToString(<Settings page="accounts" onClose={noop} />);
    expect(nav(html)).toMatch(/class="on" aria-selected="true" aria-current="page"[^>]*data-testid="settings-nav-providers"/);
    expect(html).toContain('data-testid="settings-page-providers"');
  });

  it("keeps the hood open where it was left open, and reads storage it cannot read as closed", () => {
    vi.stubGlobal("localStorage", fakeStorage({ "manut.settings.hood": "1" }));
    let list = nav(renderToString(<Settings page="general" onClose={noop} />));
    expect(list).toMatch(/aria-expanded="true"[^>]*data-testid="settings-hood"/);
    for (const p of HOOD_PAGES) expect(list).toContain(`data-testid="settings-nav-${p.id}"`);
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
    });
    list = nav(renderToString(<Settings page="general" onClose={noop} />));
    expect(list).toMatch(/aria-expanded="false"[^>]*data-testid="settings-hood"/);
  });
});

describe("the one segmented switch", () => {
  it("draws Settings' choices as one pill: radios in a group, the chosen one checked", () => {
    const html = renderToString(
      <Modes label="Theme" value="dark" options={[{ value: "system", label: "System" }, { value: "dark", label: "Dark" }]} onChange={noop} testId="theme-seg" />,
    );
    expect(html).toContain('class="ui-modes" role="radiogroup" aria-label="Theme" data-testid="theme-seg"');
    expect(html).toContain('role="radio" aria-checked="false" class="ui-mode">System<');
    expect(html).toContain('role="radio" aria-checked="true" class="ui-mode">Dark<');
  });

  it("is the only one Settings uses: no page of Settings imports the old one, and Home, which had it first, has no modes any more", () => {
    for (const f of ["settings/Settings.slot.tsx", "settings/Appearance.tsx", "settings/VoicePage.tsx", "settings/DeveloperPage.tsx", "settings/terminal/TerminalPage.tsx"]) {
      expect(read(f), f).not.toMatch(/chat\/model\/Seg|<Seg\b/);
    }
    // Home's modes were this switch, over the new chat's box, until the box itself said who gets the words (item 382b)
    expect(read("pages/HomePage.tsx")).not.toMatch(/<Segmented|<Modes/);
    expect(read("pages/home.css")).not.toMatch(/\.mode\b|\.modes\b/);
    // the switch and its look moved into the kit in item 321 (packages/ui-kit/controls.css), unchanged
    const ui = parseCss(read("../../../packages/ui-kit/controls.css")).rules;
    const decl = (sel: string, prop: string) => ui.find((r) => r.selector === sel)?.decls.find((d) => d.prop === prop)?.value;
    expect(decl(".ui-mode", "min-height")).toBe("28px");
    // sizes are steps of the type scale (item 303): the token, which is 13px at "medium"
    expect(decl(".ui-mode", "font-size")).toBe("var(--fs-13)");
    expect(decl(".ui-mode", "border-radius")).toBe("var(--rad-pill)");
    expect(decl(".ui-modes", "border-radius")).toBe("var(--rad-pill)");
  });
});

describe("Settings' stylesheets", () => {
  const SHEETS = ["settings/settings.css", "settings/accounts/accounts.css", "settings/agents/agents.css", "settings/providers/providers.css",
    "settings/terminal/terminal.css", "workflows/workflows.css"];
  const rules: [string, CssRule][] = SHEETS.flatMap((f) => parseCss(read(f)).rules.map((r) => [f, r] as [string, CssRule]));
  const settings = parseCss(read("settings/settings.css")).rules;
  const decl = (sel: string, prop: string, at: string[] = []) =>
    settings.find((r) => r.selector === sel && r.at.join() === at.join())?.decls.find((d) => d.prop === prop)?.value;

  it("sets no text under the scale's 12px, no capitals and no letter-spacing on words", () => {
    for (const [f, r] of rules) {
      for (const d of r.decls) {
        const where = `${f} ${r.selector} ${d.prop}: ${d.value}`;
        if (d.prop === "font-size") {
          const px = /^([\d.]+)px/.exec(d.value);
          if (px) expect(Number(px[1]), where).toBeGreaterThanOrEqual(12);
        }
        expect(d.prop === "text-transform" && d.value === "uppercase", where).toBe(false);
        // the six-digit code box spaces its digits as cells, which is what it is for; no label is spaced
        if (d.prop === "letter-spacing") expect(r.selector, where).toBe(".dev-code");
      }
    }
  });

  it("draws a group's name on a page as a quiet borderless heading in sentence case, weight 600", () => {
    expect(decl(".st-gh", "background")).toBe("transparent");
    expect(decl(".st-gh", "font-weight")).toBe("600");
    expect(decl(".st-gh", "font-size")).toBe("var(--fs-12-5)");
    expect(decl(".st-gh", "min-height")).toBe("24px");
    expect(decl(".st-gh", "padding")).toBe("0 10px");
  });

  it("draws a group's name in the window's list as small quiet words, weight 600, with no band behind them (item 326)", () => {
    expect(decl(".st-gl", "font-size")).toBe("var(--fs-12)");
    expect(decl(".st-gl", "font-weight")).toBe("600");
    expect(decl(".st-gl", "color")).toBe("var(--aui-muted)");
    expect(decl(".st-gl", "background")).toBeUndefined();
    expect(decl(".st-gl", "text-transform")).toBeUndefined();
  });

  it("keeps the rhythm: rows 44, buttons 34, fields 40, text 696 at most, body 14, 22 above each group", () => {
    expect(decl(".st-row", "min-height")).toBe("44px");
    expect(decl(".st-btn", "min-height")).toBe("34px");
    // the search field at the list's head (item 167i) is a field like the others
    for (const field of [".dev-in", ".bots-q", ".vc-select", ".be-name-edit input", ".st-find"]) expect(decl(field, "min-height"), field).toBe("40px");
    expect(decl(".st-page", "max-width")).toBe("696px");
    expect(decl(".st-page.st-wide", "max-width")).toBe("696px");
    expect(decl(".st", "font-size")).toBe("var(--fs-14)");
    expect(decl(".st-k b", "font-size")).toBe("var(--fs-14)");
    expect(decl(".st-gh", "margin")).toBe("22px 0 8px");
    // each group sits in a bordered rounded surface card
    expect(decl(".st-grp", "border")).toBe("1px solid var(--line)");
  });

  it("gives the Appearance preview's chip the colour that sits on the accent, so dark is not white on near-white", () => {
    expect(decl(".ap-pv-chip", "color")).toBe("var(--on-accent)");
    expect(read("settings/settings.css")).not.toMatch(/\.ap-pv-chip \{[^}]*#fff/);
  });

  it("moves only by name: the hood's chevron turns with the Switch move, a page's content comes in with the Rise", () => {
    expect(decl(".st-hood-ic", "transition")).toBe("transform var(--tr-switch)");
    expect(decl(".st-hood[aria-expanded=\"true\"] .st-hood-ic", "transform")).toBe("rotate(180deg)");
    expect(decl(".st-body > *", "animation")).toBe("var(--anim-rise)");
    expect(decl(".st-body > *", "--rise-by")).toBe("var(--arrive-by)");
  });

  it("stacks the list above the page when the window is under the list's 196 and a page's 560 (the window's box is the container, item 326)", () => {
    const narrow = ["@container settings (max-width: 755px)"];
    const window = parseCss(read("settings/window/window.css")).rules;
    expect(window.find((r) => r.selector === ".sw-body")?.decls.find((d) => d.prop === "container")?.value).toBe("settings / inline-size");
    // the old full-page wrapper is gone from both stylesheets, so nothing else claims the container
    expect(settings.some((r) => r.selector === ".settings-body")).toBe(false);
    expect(parseCss(read("app/app.css")).rules.some((r) => r.selector === ".settings-body")).toBe(false);
    expect(decl(".st", "grid-template-columns")).toBe("196px minmax(0, 1fr)");
    expect(decl(".st", "grid-template-columns", narrow)).toBe("minmax(0, 1fr)");
    expect(decl(".st-nav", "flex-wrap", narrow)).toBe("wrap");
    expect(decl(".st-hood-list", "display", narrow)).toBe("contents");
  });
});

describe("native controls and fields (item 307)", () => {
  const rules = parseCss(read("settings/settings.css")).rules;
  const decl = (sel: string, prop: string) => rules.find((r) => r.selector === sel)?.decls.find((d) => d.prop === prop)?.value;

  it("draws the select and the time inputs as the app's own field, with a chevron in the muted token", () => {
    expect(decl("select.dev-in, select.vc-select", "appearance")).toBe("none");
    expect(decl("select.dev-in, select.vc-select", "background-image")).toContain("var(--aui-muted)");
    expect(decl('input[type="time"].dev-in', "appearance")).toBe("none");
    expect(decl('input[type="time"].dev-in', "background-color")).toBe("var(--aui-surface)");
  });

  it("makes the focus ring red as well as the border while a field is invalid", () => {
    expect(decl('.dev-in[aria-invalid="true"]:focus-visible', "outline")).toBe("2px solid var(--aui-danger)");
    expect(decl('.dev-in[aria-invalid="true"], .dev-in[aria-invalid="true"]:focus', "border-color")).toBe("var(--aui-danger)");
  });

  it("names the team's row in the list shortly enough for the 196px column", () => {
    setLang("en");
    const html = renderToString(<span>{t("set.allBotsNav")}</span>);
    // Extract rendered text by scanning tag depth rather than single-pass regex tag stripping.
    let label = "";
    let depth = 0;
    for (const ch of html) {
      if (ch === "<") depth += 1;
      else if (ch === ">" && depth > 0) depth -= 1;
      else if (depth === 0) label += ch;
    }
    expect(label.length).toBeLessThanOrEqual(12);
  });
});
