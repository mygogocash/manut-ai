import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addTerminalTab, closePane, closeTerminalTab, getTermPanel, leafName, movePane, movePaneFocus, onPaneReturn, paneIn, pickTerminalTab, resetTermPanel, returnPane, ringPane, setPaneAway, setPaneCwd, setTerminalCwd, splitPane, TABS_KEY, toggleTerminal, zoomPane } from "./state";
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
