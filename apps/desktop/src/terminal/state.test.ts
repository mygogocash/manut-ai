import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addTerminalTab, claimPaneAdopt, hasPanePendingAdopt, restorePaneAdopt, closePane, closeTerminalTab, getTermPanel, leafName, movePane, movePaneFocus, onPaneReturn, onPendingPanelClose, paneIn, parseSavedTabs, pickTerminalTab, resetTermPanel, returnPane, ringPane, savedPanelDaemons, setPaneAway, setPaneCwd, setPaneDaemon, setTerminalCwd, splitPane, TABS_KEY, toggleTerminal, zoomPane } from "./state";
import { panesOf } from "./layout";
import { clampPanelH, PANEL_H_DEFAULT, PANEL_H_MIN } from "./Panel";

beforeEach(() => resetTermPanel());
afterEach(() => vi.unstubAllGlobals());

describe("the terminal panel's state", () => {
  it("Ctrl+` opens with a first tab at the folder setTerminalCwd named, hides, and shows the same tab again", () => {
    setTerminalCwd("/home/you/code/web-app");
    toggleTerminal();
    let s = getTermPanel();
    expect(s.open).toBe(true);
    expect(s.tabs).toEqual([expect.objectContaining({ key: 1, want: "/home/you/code/web-app", cwd: null, layout: { pane: 1 }, focus: 1 })]);
    toggleTerminal();
    expect(getTermPanel().open).toBe(false);
    expect(getTermPanel().tabs).toHaveLength(1); // hidden, not closed
    const focus = getTermPanel().focus;
    toggleTerminal();
    s = getTermPanel();
    expect(s.open).toBe(true);
    expect(s.tabs).toHaveLength(1);
    expect(s.focus).toBeGreaterThan(focus);
  });

  it("with no thread folder a tab starts at home (null), and a changed folder applies to the next tab only", () => {
    toggleTerminal();
    expect(getTermPanel().tabs[0].want).toBeNull();
    setTerminalCwd("/srv/app");
    addTerminalTab();
    setTerminalCwd(null);
    addTerminalTab();
    expect(getTermPanel().tabs.map((t) => t.want)).toEqual([null, "/srv/app", null]);
    setTerminalCwd("   ");
    expect(getTermPanel().cwd).toBeNull();
  });

  it("closing a tab picks its neighbour; closing the last hides the panel", () => {
    addTerminalTab();
    addTerminalTab();
    addTerminalTab();
    pickTerminalTab(2);
    closeTerminalTab(2);
    expect(getTermPanel().active).toBe(3);
    closeTerminalTab(3);
    expect(getTermPanel().active).toBe(1);
    closeTerminalTab(1);
    expect(getTermPanel()).toMatchObject({ tabs: [], active: null, open: false });
  });

  it("names a tab by its folder's last part", () => {
    addTerminalTab();
    setPaneCwd(1, "/home/you/code/web-app/");
    expect(leafName(getTermPanel().tabs[0].cwd)).toBe("web-app");
    expect(leafName("C:\\Users\\you\\proj")).toBe("proj");
    expect(leafName(null)).toBe("~");
    expect(leafName("/")).toBe("/");
  });

  it("keeps the panel height between its minimum and what leaves the view above usable", () => {
    expect(clampPanelH(50, 900)).toBe(PANEL_H_MIN);
    expect(clampPanelH(5000, 900)).toBe(900 - 160);
    expect(clampPanelH(NaN, 900)).toBe(PANEL_H_DEFAULT);
    expect(clampPanelH(300, 200)).toBe(PANEL_H_MIN);
  });

  it("splits the focused pane in its own folder, closes a pane into its sibling, and the last pane closes the tab", () => {
    setTerminalCwd("/srv/app");
    toggleTerminal();
    setPaneCwd(1, "/srv/app/web");
    expect(splitPane("right")).toBe(true);
    let tab = getTermPanel().tabs[0];
    expect(tab.panes.map((p) => [p.id, p.want])).toEqual([[1, "/srv/app"], [2, "/srv/app/web"]]);
    expect(tab.layout).toEqual({ dir: "row", ratio: 0.5, a: { pane: 1 }, b: { pane: 2 } });
    expect(tab.focus).toBe(2);
    expect(splitPane("down")).toBe(true);
    expect(splitPane("down")).toBe(true);
    expect(splitPane("right")).toBe(false); // four is the most
    expect(getTermPanel().tabs[0].panes).toHaveLength(4);
    expect(movePaneFocus("left")).toBe(true);
    expect(getTermPanel().tabs[0].focus).toBe(1);
    closePane(1);
    tab = getTermPanel().tabs[0];
    expect(tab.panes.map((p) => p.id)).toEqual([2, 3, 4]);
    expect(tab.focus).toBe(2);
    closePane(2);
    closePane(3);
    expect(getTermPanel().tabs[0].layout).toEqual({ pane: 4 });
    closePane(4);
    expect(getTermPanel()).toMatchObject({ tabs: [], open: false });
  });

  it("a shell that rings marks its tab while the tab is not in front; picking the tab clears it", () => {
    addTerminalTab();
    addTerminalTab();
    ringPane(1);
    expect(getTermPanel().tabs.map((t) => !!t.rang)).toEqual([true, false]);
    pickTerminalTab(1);
    expect(getTermPanel().tabs[0].rang).toBe(false);
  });
});

// A pane that is open in the second window (item 163k): its slot stays where it was, so it comes back to the same place.
describe("a pane open in the second window", () => {
  /** Three panes in one tab, one to the left and two stacked on the right: `row(1, col(2, 3))`. */
  function threePanes() {
    setTerminalCwd("/srv/app");
    toggleTerminal();
    splitPane("right");
    splitPane("down");
    return getTermPanel().tabs[0];
  }

  it("keeps its slot in the layout, and its place among the others, while it is away and when it comes back", () => {
    const before = threePanes();
    expect(before.layout).toEqual({ dir: "row", ratio: 0.5, a: { pane: 1 }, b: { dir: "col", ratio: 0.5, a: { pane: 2 }, b: { pane: 3 } } });
    expect(setPaneAway({ tabId: 1, paneId: 2 })).toBe(true);
    const away = getTermPanel().tabs[0];
    // nothing of the tab's shape changed: the same layout object's content, the same panes in the same order, the same keyboard
    expect(away.layout).toEqual(before.layout);
    expect(away.panes.map((p) => p.id)).toEqual([1, 2, 3]);
    expect(away.panes.map((p) => !!p.away)).toEqual([false, true, false]);
    expect(away.focus).toBe(before.focus);
    // the panes beside it carry on: a pane closed next to it gives its room to its sibling, and the slot goes with the sibling
    closePane(3);
    expect(getTermPanel().tabs[0].layout).toEqual({ dir: "row", ratio: 0.5, a: { pane: 1 }, b: { pane: 2 } });
    expect(paneIn(1, 2)?.away).toBe(true);
    // a split made while it is away puts the new shell beside the placeholder, and the placeholder is still the one slot
    splitPane("down");
    expect(panesOf(getTermPanel().tabs[0].layout)).toContain(2);
    expect(paneIn(1, 2)?.away).toBe(true);
    // coming back clears it and takes nothing else: the pane is the very place it was, and no other pane is away
    const keyboard = getTermPanel().tabs[0].focus;
    expect(setPaneAway(null)).toBe(true);
    const back = getTermPanel().tabs[0];
    expect(back.panes.some((p) => p.away)).toBe(false);
    expect(back.panes.every((p) => !("away" in p))).toBe(true);
    expect(panesOf(back.layout)).toContain(2);
    // which pane has the keyboard is the tab's, not the placeholder's: coming back does not move it
    expect(back.focus).toBe(keyboard);
  });

  it("moves with the pane when the layout around it is rearranged, and stays a slot of its tab through a zoom", () => {
    threePanes();
    setPaneAway({ tabId: 1, paneId: 2 });
    // the focused pane (3) trades places with the one beside it (2): the placeholder is where pane 2 is now
    movePaneFocus("up");
    expect(getTermPanel().tabs[0].focus).toBe(2);
    expect(movePane("left")).toBe(true);
    const moved = getTermPanel().tabs[0];
    expect(panesOf(moved.layout)).toEqual([2, 1, 3]);
    expect(paneIn(1, 2)?.away).toBe(true);
    // zoomed, the tab shows the focused pane alone and the others keep their slots
    zoomPane();
    expect(getTermPanel().tabs[0].zoom).toBe(true);
    expect(panesOf(getTermPanel().tabs[0].layout)).toEqual([2, 1, 3]);
    expect(paneIn(1, 2)?.away).toBe(true);
  });

  it("is one pane at most, as there is one second window, and naming another puts the first back", () => {
    threePanes();
    addTerminalTab();
    expect(setPaneAway({ tabId: 1, paneId: 2 })).toBe(true);
    expect(setPaneAway({ tabId: 1, paneId: 2 })).toBe(false); // nothing changed
    expect(setPaneAway({ tabId: 2, paneId: 4 })).toBe(true);
    const away = getTermPanel().tabs.flatMap((t) => t.panes.filter((p) => p.away).map((p) => [t.key, p.id]));
    expect(away).toEqual([[2, 4]]);
    expect(setPaneAway(null)).toBe(true);
    expect(setPaneAway(null)).toBe(false);
    expect(getTermPanel().tabs.flatMap((t) => t.panes).some((p) => p.away)).toBe(false);
  });

  it("names a pane only by the tab that holds it, since a tab's key and a pane's id are counted apart and overlap", () => {
    addTerminalTab(); // tab 1, pane 1
    addTerminalTab(); // tab 2, pane 2
    pickTerminalTab(1);
    splitPane("right"); // pane 3, in tab 1
    addTerminalTab(); // tab 3, pane 4
    expect(getTermPanel().tabs.map((t) => [t.key, t.panes.map((p) => p.id)])).toEqual([[1, [1, 3]], [2, [2]], [3, [4]]]);
    expect(paneIn(1, 3)?.id).toBe(3);
    // the numbers 3 and 3 are tab 3 and pane 3, which are not the same thing: tab 3 holds pane 4
    expect(paneIn(3, 3)).toBeNull();
    expect(paneIn(2, 3)).toBeNull();
    expect(paneIn(1, 2)).toBeNull();
    expect(paneIn(0, 0)).toBeNull();
    expect(paneIn(9, 9)).toBeNull();
    // so a target that names a pane the tab does not hold moves nothing, and marks nothing
    expect(setPaneAway({ tabId: 3, paneId: 3 })).toBe(false);
    expect(setPaneAway({ tabId: 2, paneId: 3 })).toBe(false);
    expect(getTermPanel().tabs.flatMap((t) => t.panes).some((p) => p.away)).toBe(false);
    expect(setPaneAway({ tabId: 1, paneId: 3 })).toBe(true);
    expect(getTermPanel().tabs.flatMap((t) => t.panes.filter((p) => p.away).map((p) => [t.key, p.id]))).toEqual([[1, 3]]);
  });

  it("goes with the pane when it is closed, whichever way, and a closed tab takes its away pane with it", () => {
    threePanes();
    setPaneAway({ tabId: 1, paneId: 3 });
    closePane(3);
    expect(getTermPanel().tabs[0].panes.map((p) => p.id)).toEqual([1, 2]);
    expect(getTermPanel().tabs[0].panes.some((p) => p.away)).toBe(false);
    setPaneAway({ tabId: 1, paneId: 1 });
    closeTerminalTab(1);
    expect(getTermPanel().tabs).toEqual([]);
    // nothing is left to come back, and asking for it is no change
    expect(setPaneAway(null)).toBe(false);
  });

  it("is not kept across a restart: the tabs that are saved carry no away mark", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
    addTerminalTab();
    setPaneAway({ tabId: 1, paneId: 1 });
    setPaneCwd(1, "/srv/app");
    expect(getTermPanel().tabs[0].panes[0].away).toBe(true);
    expect(JSON.parse(store.get(TABS_KEY)!)).toEqual({ tabs: [{ key: 1, cwd: "/srv/app" }], active: 1 });
  });

  it("tells whoever brought the pane's window up that its placeholder's button was pressed, once for each press", () => {
    const pressed = vi.fn();
    expect(() => returnPane()).not.toThrow(); // nobody listens: nothing happens
    const off = onPaneReturn(pressed);
    returnPane();
    returnPane();
    expect(pressed).toHaveBeenCalledTimes(2);
    off();
    returnPane();
    expect(pressed).toHaveBeenCalledTimes(2);
  });
});

// Who takes the keyboard when a pane comes back from the second window (item 163p, the lead's review of 163k): a pane that returns on its own
// (its program printed an inline picture, or the window stopped answering) must not take it from what the person is typing in, since the rest
// of their words, Enter included, would run in the shell. `PaneBody` gives the keyboard to the focused pane when the panel's `focus` counter
// moves, and `setPaneAway(null)` moves it only for the cases below, so these read that counter.
describe("the keyboard when a pane comes back from the second window", () => {
  const body = { id: "body" };
  /** The page as it is when the keyboard is on `active`: an element is in the panel when `closest` finds its test id. Stubbed after the tab
   *  is made, since opening the panel reads the page's active element with `instanceof HTMLElement`, which this environment has not. */
  const keyboardOn = (active: unknown) => vi.stubGlobal("document", { body, activeElement: active });
  /** An element of the page: `tag` is what `matches` answers for (`textarea.xterm-helper-textarea` for a terminal's own), and whether it is
   *  inside the panel is what `closest` finds for the panel's test id. */
  const element = (selector: string | null, panel: boolean) => ({
    matches: (s: string) => s === selector,
    closest: (s: string) => (panel && s === '[data-testid="termpanel"]' ? {} : null),
  });
  const inPanel = element("textarea.xterm-helper-textarea", true);
  const chatBox = element(null, false);
  /** One tab with its one pane (1, 1) in the second window; the panel's `focus` counter as it stands then. */
  const away = () => {
    addTerminalTab();
    expect(setPaneAway({ tabId: 1, paneId: 1 })).toBe(true);
    return getTermPanel().focus;
  };

  it("takes the keyboard when nothing in the page has it, as when its own terminal left the page with it", () => {
    const before = away();
    keyboardOn(body);
    setPaneAway(null);
    expect(getTermPanel().focus).toBe(before + 1);
    // a page that reports no element at all has it free as well
    setPaneAway({ tabId: 1, paneId: 1 });
    keyboardOn(null);
    const again = getTermPanel().focus;
    setPaneAway(null);
    expect(getTermPanel().focus).toBe(again + 1);
  });

  it("takes the keyboard from a panel terminal's own textarea, which is where the person already is", () => {
    const before = away();
    keyboardOn(inPanel);
    setPaneAway(null);
    expect(getTermPanel().focus).toBe(before + 1);
  });

  // Item 163n (the lead's review of 163p): the panel holds fields that are not a terminal, and a search typed in its find bar or a script's
  // name typed in its form would lose the rest of its keys to the shell, Enter included.
  it("leaves the keyboard in the panel's own fields, its find bar and a script's fields, which are not a terminal", () => {
    for (const field of [element("input", true), element("textarea", true), element("textarea.xterm-helper-textarea", false)]) {
      const before = away();
      keyboardOn(field);
      expect(setPaneAway(null)).toBe(true);
      expect(getTermPanel().focus).toBe(before);
      vi.unstubAllGlobals();
    }
  });

  it("leaves the keyboard where it is when the person is typing anywhere else, so the rest of their words do not reach the shell", () => {
    const before = away();
    keyboardOn(chatBox);
    expect(setPaneAway(null)).toBe(true);
    // the pane is back in its slot, and the counter that hands the keyboard to a pane did not move
    expect(getTermPanel().tabs[0].panes[0].away).toBeUndefined();
    expect(getTermPanel().focus).toBe(before);
  });

  it("takes the keyboard for the person's press of the placeholder's button, wherever it was, since they asked for the pane", () => {
    const before = away();
    keyboardOn(chatBox);
    // the mover answers a press by putting the pane back before it returns, as windows/panePlacement.ts does
    const off = onPaneReturn(() => void setPaneAway(null));
    returnPane();
    off();
    expect(getTermPanel().tabs[0].panes[0].away).toBeUndefined();
    expect(getTermPanel().focus).toBe(before + 1);
  });

  it("does not let a press that brought nothing back give the keyboard to a later return nobody asked for", () => {
    const before = away();
    keyboardOn(chatBox);
    // a press the mover did nothing for (it was already on its way back, or the window was gone)
    const off = onPaneReturn(() => undefined);
    returnPane();
    off();
    expect(setPaneAway(null)).toBe(true);
    expect(getTermPanel().focus).toBe(before);
  });

  it("gives the keyboard to nobody when another pane takes the window's place, since the window about to open takes it", () => {
    addTerminalTab();
    addTerminalTab();
    setPaneAway({ tabId: 1, paneId: 1 });
    const before = getTermPanel().focus;
    keyboardOn(body);
    // naming the other pane sends the first back and is not a return
    expect(setPaneAway({ tabId: 2, paneId: 2 })).toBe(true);
    expect(getTermPanel().focus).toBe(before);
  });
});

// Item 214b: bottom panel shells save only valid local keep names and notify when closed before adoption runs.
describe("keeping bottom panel shells across a page load", () => {
  const LOCAL_A = "local-000000010000000a";
  const LOCAL_B = "local-000000010000000b";

  it("saves only the focused pane's valid local-* keep name and ignores helper or malformed names", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
    addTerminalTab();
    setPaneCwd(1, "/srv/app");
    setPaneDaemon(1, "s1-0123456789abcdef"); // helper name rejected
    expect(getTermPanel().tabs[0].panes[0].daemon).toBeUndefined();
    setPaneDaemon(1, LOCAL_A);
    expect(JSON.parse(store.get(TABS_KEY)!)).toEqual({ tabs: [{ key: 1, cwd: "/srv/app", daemon: LOCAL_A }], active: 1 });
    // Splitting focuses pane 2, so only pane 2's keep name is saved for the single restored pane.
    splitPane("right");
    setPaneDaemon(2, LOCAL_B);
    expect(JSON.parse(store.get(TABS_KEY)!)).toEqual({ tabs: [{ key: 2, cwd: "/srv/app", daemon: LOCAL_B }], active: 2 });
  });

  it("restores valid local-* names as pending adoption, claims them once, and notifies on pre-adoption close", () => {
    const raw = JSON.stringify({
      tabs: [
        { key: 1, cwd: "/srv/a", daemon: LOCAL_A },
        { key: 2, cwd: "/srv/b", daemon: LOCAL_B },
        { key: 3, cwd: "/srv/c", daemon: "s3-0123456789abcdef" },
      ],
      active: 1,
    });
    const parsed = parseSavedTabs(raw);
    expect(parsed.tabs.map((t) => [t.panes[0].daemon, t.panes[0].pendingAdopt])).toEqual([
      [LOCAL_A, true],
      [LOCAL_B, true],
      [undefined, undefined],
    ]);
    resetTermPanel(raw);
    expect(savedPanelDaemons()).toEqual([LOCAL_A, LOCAL_B]);
    const closed: string[] = [];
    const off = onPendingPanelClose((d) => closed.push(d));
    try {
      // Tab 1 is claimed for adoption: closing it afterwards lets disposeTerm stop it instead of double-stopping.
      expect(claimPaneAdopt(1)).toBe(LOCAL_A);
      expect(claimPaneAdopt(1)).toBeUndefined();
      expect(getTermPanel().tabs[0].panes[0].daemon).toBe(LOCAL_A);
      closeTerminalTab(1);
      expect(closed).toEqual([]);
      // Tab 2 was never adopted before being closed: pending-close callback fires immediately.
      closeTerminalTab(2);
      expect(closed).toEqual([LOCAL_B]);
    } finally {
      off();
    }
  });

  it("restorePaneAdopt after a claim marks the pane pending again and keeps its daemon through the save", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
    resetTermPanel(JSON.stringify({ tabs: [{ key: 1, cwd: "/srv/a", daemon: LOCAL_A }], active: 1 }));
    expect(claimPaneAdopt(1)).toBe(LOCAL_A);
    expect(hasPanePendingAdopt(1)).toBe(false);
    restorePaneAdopt(1, LOCAL_A);
    expect(hasPanePendingAdopt(1)).toBe(true);
    // A helper-style name is refused, so a bad refusal path can never mark a pane pending.
    restorePaneAdopt(1, "s1-0123456789abcdef");
    expect(getTermPanel().tabs[0].panes[0].daemon).toBe(LOCAL_A);
    expect(JSON.parse(store.get(TABS_KEY)!).tabs[0].daemon).toBe(LOCAL_A);
    // The retry can claim it again exactly once.
    expect(claimPaneAdopt(1)).toBe(LOCAL_A);
    expect(claimPaneAdopt(1)).toBeUndefined();
  });
});
