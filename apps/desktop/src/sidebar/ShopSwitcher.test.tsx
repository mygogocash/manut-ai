// The shop switcher's rules (ShopSwitcher.tsx): how its list names each shop and how the keys move through a sidebar menu. The
// switcher itself is the workspace's name at the top of the menu (WorkspaceMenu.tsx, SideMenus.test.tsx). The notice that a
// shop's place ended sits in the menu's foot, above the person's name, until dismissed.
import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import { setLang } from "../i18n";
import type { ShopLeft, ShopRow } from "../lib/protocol";
import { buildGroups, flat } from "../palette/groups";
import type { PaletteCtx } from "../palette/registry";
import {
  activeWorkspaceSwitch,
  clearWorkspaceSwitchPlaces,
  registerWorkspaceSwitch,
  WORKSPACE_SWITCH_ACTION,
  workspaceSwitchRows,
} from "../palette/workspaceSwitch";
import { SideMenu, shopNotice } from "./Sidebar";
import { moveIn, shopItems, shopLabel, twinRole } from "./ShopSwitcher";
import { WorkspaceMenu } from "./WorkspaceMenu";

const A: ShopRow = { id: "pilot:a", name: "Northlight Studio", owner: "Fon", role: "owner" };
const B: ShopRow = { id: "pilot:b", name: "Ran Pa Noi", owner: "Noi", role: "helper" };
const noop = () => {};

function menu(list: ShopRow[], notice: { text: string; dismiss: () => void } | null = null) {
  setLang("en");
  return renderToString(
    <SideMenu
      current="new"
      needs={0}
      recent={[]}
      settings={false}
      account={{ name: "Fon", initial: "F" }}
      workspace={list[0]?.name ?? ""}
      shops={{ list, current: list[0]?.id ?? null, onSwitch: noop }}
      notice={notice}
      onRow={noop}
      onSearch={noop}
      onAccount={noop}
    />,
  );
}

describe("the shop switcher", () => {
  it("is the workspace's name at the top of the menu, for one shop or several, and the person's name stays a menu of its own", () => {
    for (const list of [[A, B], [A], []]) {
      const html = menu(list);
      expect(html).toMatch(/<button type="button" class="sb-ws" aria-haspopup="menu" aria-expanded="false"[^>]*data-testid="shop-switch"/);
      expect(html.indexOf("shop-switch")).toBeLessThan(html.indexOf("menu-new"));
      expect(html).toMatch(/data-testid="nav-settings"/);
    }
  });

  it("lists the shops with their role in words and a tick on the one shown", () => {
    setLang("en");
    expect(shopItems([A, B], B.id)).toEqual([
      { id: A.id, name: "Northlight Studio", role: "Owner", current: false },
      { id: B.id, name: "Ran Pa Noi", role: "Helper", current: true },
    ]);
    expect(shopLabel({ name: "" })).toBe("Your workspace");
    setLang("ja");
    expect(shopItems([A, B], A.id).map((i) => i.role)).toEqual(["オーナー", "ヘルパー"]);
    setLang("en");
  });

  it("moves through the list with the arrow keys, Home and End, round at the ends", () => {
    expect(moveIn("ArrowDown", 0, 3)).toBe(1);
    expect(moveIn("ArrowDown", 2, 3)).toBe(0);
    expect(moveIn("ArrowUp", 0, 3)).toBe(2);
    expect(moveIn("Home", 2, 3)).toBe(0);
    expect(moveIn("End", 0, 3)).toBe(2);
    expect(moveIn("a", 0, 3)).toBeNull();
  });

  it("tells equal workspace names apart by owner and ordinal in the switcher (item 371)", () => {
    setLang("en");
    const dupOwnerA: ShopRow = { id: "pilot:1", name: "Willow Studio", owner: "Fon", role: "owner" };
    const dupHelperB: ShopRow = { id: "pilot:2", name: "Willow Studio", owner: "Noi", role: "helper" };
    const dupOwnerC: ShopRow = { id: "pilot:3", name: "willow studio", owner: "Fon", role: "owner" };
    const uniqueD: ShopRow = { id: "pilot:4", name: "Northlight Studio", owner: "Fon", role: "owner" };

    const items = shopItems([dupOwnerA, dupHelperB, dupOwnerC, uniqueD], dupOwnerA.id);
    expect(items).toEqual([
      { id: "pilot:1", name: "Willow Studio", role: "Owner · Fon #1", current: true },
      { id: "pilot:2", name: "Willow Studio", role: "Helper · Noi", current: false },
      { id: "pilot:3", name: "willow studio", role: "Owner · Fon #2", current: false },
      { id: "pilot:4", name: "Northlight Studio", role: "Owner", current: false },
    ]);

    // When two equal-named workspaces have empty owners, ordinals still tell them apart.
    const ownerless = shopItems(
      [
        { id: "s1", name: "Cafe", owner: "", role: "owner" },
        { id: "s2", name: "Cafe", owner: "", role: "owner" },
      ],
      "s1",
    );
    expect(ownerless.map((x) => x.role)).toEqual(["Owner #1", "Owner #2"]);

    // WorkspaceMenu renders the disambiguated roles directly in its menu items.
    const html = renderToString(
      <WorkspaceMenu name="Willow Studio" list={[dupOwnerA, dupHelperB]} current={dupOwnerA.id} onSwitch={noop} onNew={noop} startOpen />,
    );
    expect(html).toContain("Owner · Fon");
    expect(html).toContain("Helper · Noi");
  });

  it("says at the top of the menu which of two workspaces of one name is shown, and nothing when the names differ (item 382a)", () => {
    setLang("en");
    const mine: ShopRow = { id: "pilot:1", name: "Ban Mali", owner: "Mali", role: "owner" };
    const helped: ShopRow = { id: "pilot:2", name: "ban mali ", owner: "Som", role: "helper" };
    const row = (list: ShopRow[], current: string) =>
      renderToString(<WorkspaceMenu name={list.find((s) => s.id === current)!.name} helping={list.find((s) => s.id === current)!.role === "helper"} list={list} current={current} onSwitch={noop} onNew={noop} />);
    const tag = (html: string) => /data-testid="acct-role">([^<]*)</.exec(html)?.[1] ?? null;
    expect(twinRole(shopItems([mine, helped], mine.id))).toBe("Owner · Mali");
    expect(tag(row([mine, helped], mine.id))).toBe("Owner · Mali");
    expect(tag(row([mine, helped], helped.id))).toBe("Helper · Som");
    // the button says it too, to a screen reader and to a pointer over a name the row cuts
    expect(row([mine, helped], mine.id)).toMatch(/title="Ban Mali · Owner · Mali"/);
    expect(row([mine, helped], mine.id)).toMatch(/aria-label="[^"]*Ban Mali · Owner · Mali[^"]*"/);
    // of different names, only a helper's is marked, as before
    expect(tag(row([mine, B], mine.id))).toBeNull();
    expect(tag(row([mine, B], B.id))).toBe("Helper");
    expect(row([mine, B], mine.id)).toMatch(/title="Ban Mali"/);
  });
});

describe("command palette workspace switch command (item 371)", () => {
  const basePaletteCtx = (over: Partial<PaletteCtx> = {}): PaletteCtx => ({
    lang: "en",
    bots: [],
    buddy: null,
    people: false,
    places: {},
    openPage: noop,
    openHistory: noop,
    openSettings: noop,
    newThread: noop,
    setLanguage: noop,
    openNewSessionMenu: noop,
    openKeySheet: noop,
    openLaneSwitcher: noop,
    toggleSide: noop,
    workflows: [],
    runWorkflow: noop,
    ...over,
  });

  it("matches 'switch' in ⌘K, hides the active workspace, tells equal names apart, and calls switchTo", () => {
    setLang("en");
    clearWorkspaceSwitchPlaces();
    const switchTo = vi.fn();
    const dup1: ShopRow = { id: "ws-a", name: "Willow Studio", owner: "Fon", role: "owner" };
    const dup2: ShopRow = { id: "ws-b", name: "Willow Studio", owner: "Noi", role: "helper" };
    const other: ShopRow = { id: "ws-c", name: "Ran Pa Noi", owner: "Noi", role: "helper" };

    // Single workspace offers nothing to switch to.
    expect(workspaceSwitchRows({ list: [dup1], current: dup1.id, switchTo })).toEqual([]);

    const ctx = basePaletteCtx({
      workspaces: { list: [dup1, dup2, other], current: dup1.id, switchTo },
    });
    const rows = flat(buildGroups(ctx, "switch", [])).filter((r) => r.id.startsWith("do:workspace-switch:"));
    expect(rows.map((r) => ({ id: r.id, label: r.label, hint: r.hint }))).toEqual([
      { id: "do:workspace-switch:ws-b", label: "Switch workspace: Willow Studio", hint: "Helper · Noi" },
      { id: "do:workspace-switch:ws-c", label: "Switch workspace: Ran Pa Noi", hint: "Helper" },
    ]);
    rows[0].run();
    expect(switchTo).toHaveBeenCalledWith("ws-b");

    // Registered live place is read when ctx.workspaces is omitted and cleared on deliberate sign-out.
    const unregister = registerWorkspaceSwitch({ list: [dup1, other], current: dup1.id, switchTo });
    expect(WORKSPACE_SWITCH_ACTION.offer(basePaletteCtx()).map((r) => r.id)).toEqual(["do:workspace-switch:ws-c"]);
    raiseDraftGen();
    announceDraftGen();
    expect(activeWorkspaceSwitch()).toBeNull();
    expect(WORKSPACE_SWITCH_ACTION.offer(basePaletteCtx())).toEqual([]);
    unregister();
  });
});

describe("the notice that a shop's place ended", () => {
  const left: ShopLeft[] = [
    { id: B.id, name: "Ran Pa Noi", owner: "Noi", why: "removed", at: Date.UTC(2026, 10, 22, 3) / 1000 },
    { id: A.id, name: "Northlight Studio", owner: "Fon", why: "gone", at: null },
  ];

  it("says the newest one not dismissed, above the person's name, with a way to dismiss it", () => {
    setLang("en");
    const dismissed: string[] = [];
    const notice = shopNotice({ left, dismissed: [] }, (id) => dismissed.push(id));
    expect(notice?.text).toBe("You no longer have access to Ran Pa Noi. Noi removed you on Sunday, November 22. Ask Noi if this is a mistake");
    notice?.dismiss();
    expect(dismissed).toEqual([B.id]);
    expect(shopNotice({ left, dismissed: [B.id] }, noop)?.text).toBe("Northlight Studio is no longer one of your workspaces");
    expect(shopNotice({ left, dismissed: [A.id, B.id] }, noop)).toBeNull();
    const html = menu([A], notice);
    expect(html).toMatch(/role="status"[^>]*data-testid="shop-notice"/);
    expect(html).toMatch(/aria-label="Dismiss"[^>]*data-testid="shop-notice-dismiss"/);
    expect(html.indexOf("shop-notice")).toBeLessThan(html.indexOf("nav-settings"));
  });
});
