import { beforeEach, describe, expect, it, vi } from "vitest";
import { CHAT_MIN, PANEL_MIN, clampPanel, maxedPanel, panelKind, panelMax, readPanelWidths, savePanelWidth, shownPanelWidth, widthToKeep } from "./panelWidth";

describe("panel width", () => {
  const disk = new Map<string, string>();
  beforeEach(() => {
    disk.clear();
    vi.stubGlobal("localStorage", { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => void disk.set(k, v) });
  });

  it("groups tabs: Details alone, Plans alone, every tool tab together", () => {
    expect(panelKind("details")).toBe("details");
    expect(panelKind("runs")).toBe("runs");
    for (const t of ["terminal", "schedule", "worktrees", "diff"]) expect(panelKind(t)).toBe("tools");
  });

  it("keeps the chat column its room and the panel its minimum", () => {
    expect(panelMax(1280, 196)).toBe(1280 - 196 - CHAT_MIN);
    expect(clampPanel(2000, 1280, 196)).toBe(1280 - 196 - CHAT_MIN);
    expect(clampPanel(100, 1280, 196)).toBe(PANEL_MIN);
    expect(clampPanel(431.6, 1280, 196)).toBe(432);
    // a window too small for both: the panel keeps its minimum
    expect(clampPanel(500, 1100, 900)).toBe(PANEL_MIN);
    // under 1100px the panel slides over the chat: it may grow up to the window less 300px (the sidebar and a strip
    // of chat stay in sight)
    expect(panelMax(900, 196)).toBe(600);
    expect(clampPanel(610, 900, 196)).toBe(600);
  });

  it("saves per kind, forgets one on reset, and ignores junk", () => {
    savePanelWidth("runs", 640);
    savePanelWidth("details", 352.4);
    expect(readPanelWidths()).toEqual({ runs: 640, details: 352 });
    savePanelWidth("runs", null);
    expect(readPanelWidths()).toEqual({ details: 352 });
    localStorage.setItem("manut.panelWidth", JSON.stringify({ details: "wide", tools: 12, runs: 500 }));
    expect(readPanelWidths()).toEqual({ runs: 500 });
    localStorage.setItem("manut.panelWidth", "{not json");
    expect(readPanelWidths()).toEqual({});
  });

  it("maximised takes every pixel right of the sidebar, in a wide window and in the overlay", () => {
    expect(maxedPanel(1440, 196)).toBe(1244);
    expect(maxedPanel(1280, 196.4)).toBe(1084);
    expect(maxedPanel(900, 196)).toBe(704); // under 1100px: the overlay, full width minus the sidebar
    expect(maxedPanel(400, 300)).toBe(PANEL_MIN);
    expect(shownPanelWidth(true, 500, 1440, 196)).toBe(1244);
    expect(shownPanelWidth(true, undefined, 1440, 196)).toBe(1244);
  });

  it("keeps a dragged width only when the pointer asked for it: a press on the sliding handle, let go without a move, keeps nothing", () => {
    // restore slide, 100ms in: Plans (560px) is still 586.4px wide when the press lands on its handle, and the drag starts
    // at that width rounded. Letting go where it started must not save 586 for good (item 245)
    expect(widthToKeep(586.4, null, 586)).toBeNull();
    expect(widthToKeep(1000, null, 1000)).toBeNull(); // earlier in the slide: wider than the panel may ever be saved
    expect(widthToKeep(560, null, 560)).toBeNull();
    expect(widthToKeep(300, null, null)).toBeNull(); // no drag at all
    expect(widthToKeep(560, 560, 560)).toBeNull(); // moved away and back: where it began
    // moved: the width the drag ended on, a single pixel included, and a drag to the lower limit is a choice too
    expect(widthToKeep(586.4, 420.4, 420)).toBe(420);
    expect(widthToKeep(560, 561, 561)).toBe(561);
    expect(widthToKeep(300, 200, PANEL_MIN)).toBe(PANEL_MIN);
  });

  it("the limits are not the pointer's choice: a press past them and a move the limits turn into another width keeps nothing", () => {
    // What PanelResizer does between the press and the release, in a 1440px window with a 196px sidebar (the panel may be
    // 260 to 884px): the press draws the panel's width as it is, a move asks for that width plus the pointer's travel
    // (leftwards, negative, is wider), and the drag draws what was asked held to the limits.
    const release = (pressed: number, travel: number | null) => {
      const asked = travel === null ? null : pressed - travel;
      const dragged = asked === null ? Math.round(pressed) : clampPanel(asked, 1440, 196);
      return widthToKeep(pressed, asked, dragged);
    };
    // restore slide, just begun: the panel is still 1244px wide, 360px past what a drag may make it. A move straight down
    // asks for the same 1244px, and only the limit turns that into 884px (CodeRabbit on #289)
    expect(clampPanel(1244, 1440, 196)).toBe(884);
    expect(release(1244, 0)).toBeNull();
    // the same from below: a press on the panel as it opens, at 100px of its 560, and a move straight down
    expect(clampPanel(100, 1440, 196)).toBe(PANEL_MIN);
    expect(release(100, 0)).toBeNull();
    // inside the limits a move straight down changes nothing either
    expect(release(560, 0)).toBeNull();
    // a drag that asked for more than the limit, or for less than the lower one, and ended on it is the person's
    expect(release(1244, -100)).toBe(884);
    expect(release(560, -400)).toBe(884);
    expect(release(884, -100)).toBe(884); // pressed on the limit and dragged further
    expect(release(300, 100)).toBe(PANEL_MIN);
    // and one that asked for a width inside the limits keeps it
    expect(release(1244, 400)).toBe(844);
    expect(release(586.4, 166)).toBe(420);
  });

  it("restores the exact width each tab had before, and saves nothing while maximised", () => {
    savePanelWidth("runs", 640);
    savePanelWidth("details", 352);
    const before = readPanelWidths();
    for (const tab of ["details", "runs", "terminal"]) {
      const saved = before[panelKind(tab)];
      const prior = shownPanelWidth(false, saved, 1440, 196);
      expect(shownPanelWidth(true, saved, 1440, 196)).toBe(1244);
      expect(shownPanelWidth(false, saved, 1440, 196)).toBe(prior);
    }
    expect(shownPanelWidth(false, before.runs, 1440, 196)).toBe(640);
    expect(shownPanelWidth(false, before.details, 1440, 196)).toBe(352);
    // a tab with no saved width goes back to the stylesheet's own
    expect(shownPanelWidth(false, before.tools, 1440, 196)).toBeNull();
    expect(readPanelWidths()).toEqual(before);
  });
});
