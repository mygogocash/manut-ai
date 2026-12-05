// What the main window says while a lane is in its own window, and the way back from it (item 163g): the placeholder where the lane's
// chat and box were, the note when the lane came back by itself, and the More menu entry. Drawn to strings from the display's state, in all
// four languages; the real browser is e2e/lane-view.spec.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DICT, LANGS, setLang, type Key } from "../i18n";
import { displayState } from "./displayState";
import { LaneDisplayNote, MovedLane, MovedTerminal, OpenLaneAction, ReturnLaneAction } from "./MovedLane";
import { forgetSecondWindowSetting, setSecondWindowOn } from "./secondWindowSetting";

const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const reset = () => displayState.set({ phase: "main", laneId: null, away: false, note: null, focused: false });
beforeEach(() => {
  setLang("en");
  reset();
});
afterEach(reset);

describe("the placeholder where the lane's chat and box were", () => {
  it("says the lane is in its own window, that nothing was stopped and what is typed there comes back, and offers Return", () => {
    displayState.set({ phase: "secondary", laneId: "lane-1", away: true });
    const markup = renderToStaticMarkup(<MovedLane />);
    expect(markup).toContain('data-testid="session-moved"');
    expect(markup).toContain("This lane is open in its own window");
    expect(markup).toContain("Nothing was stopped, and anything you type there comes back with it.");
    expect(markup).toContain("Bring this lane back to this window");
    // Show its window (item 163l) brings the window forward and moves nothing; Return brings the lane back
    expect(markup).toContain('data-testid="session-moved-show"');
    expect(markup).toContain("Show its window");
    expect(markup.match(/<button/g)).toHaveLength(2);
    expect(markup).not.toMatch(/<(textarea|input)\b/);
    expect(markup).not.toContain("disabled");
  });

  it("says when the window is being made and when the lane is being brought back, and offers Return only until it is going", () => {
    displayState.set({ phase: "opening", laneId: "lane-1", away: true });
    const opening = renderToStaticMarkup(<MovedLane />);
    expect(opening).toContain("Opening this lane in its own window");
    // Return is there while the window comes up; there is no window to show yet
    expect(opening.match(/disabled=""/g)).toHaveLength(1);
    expect(opening).toMatch(/data-testid="session-moved-show"[^>]*|disabled=""[^>]*data-testid="session-moved-show"/);
    displayState.set({ phase: "returning" });
    const going = renderToStaticMarkup(<MovedLane />);
    expect(going).toContain("Bringing this lane back");
    expect(going.match(/disabled=""/g)).toHaveLength(2);
    expect(going).toContain('data-phase="returning"');
  });

  it("offers to show the window only while the lane is in it, and says nothing is asked of it by that", () => {
    displayState.set({ phase: "secondary", laneId: "lane-1", away: true });
    const button = renderToStaticMarkup(<MovedLane />).match(/<button[^>]*data-testid="session-moved-show"[^>]*>/)![0];
    expect(button).not.toContain("disabled");
    for (const phase of ["opening", "returning"] as const) {
      displayState.set({ phase });
      expect(renderToStaticMarkup(<MovedLane />).match(/<button[^>]*data-testid="session-moved-show"[^>]*>/)![0], phase).toContain("disabled");
    }
  });

  it("reads in every language, each with its own words and not English's", () => {
    displayState.set({ phase: "secondary", laneId: "lane-1", away: true });
    for (const lang of LANGS) {
      setLang(lang);
      const markup = renderToStaticMarkup(<MovedLane />);
      for (const key of ["second.movedTitle", "second.movedNote", "second.returnHere", "second.showWindow"] as const) {
        expect(markup, `${lang} ${key}`).toContain(escaped(DICT[lang][key]));
        if (lang !== "en") expect(DICT[lang][key], `${lang} ${key}`).not.toBe(DICT.en[key]);
      }
    }
  });
});

describe("the note when the lane came back though nobody asked", () => {
  const WORDS: [Exclude<ReturnType<typeof displayState.get>["note"], null>, Key][] = [
    ["open_failed", "second.noteOpenFailed"],
    ["not_ready", "second.noteNotReady"],
    ["closed", "second.noteClosed"],
    ["scope", "second.noteScope"],
  ];

  it("says each reason in its own words, with Dismiss, for that lane only", () => {
    for (const [note, key] of WORDS) {
      displayState.set({ phase: "main", laneId: "lane-1", away: false, note });
      const markup = renderToStaticMarkup(<LaneDisplayNote laneId="lane-1" />);
      expect(markup, note).toContain(escaped(DICT.en[key]));
      expect(markup, note).toContain('data-testid="session-moved-dismiss"');
      expect(renderToStaticMarkup(<LaneDisplayNote laneId="lane-2" />), note).toBe("");
    }
  });

  it("says nothing when there is nothing to say, and reads in every language", () => {
    expect(renderToStaticMarkup(<LaneDisplayNote laneId="lane-1" />)).toBe("");
    displayState.set({ laneId: "lane-1", note: "closed" });
    for (const lang of LANGS) {
      setLang(lang);
      expect(renderToStaticMarkup(<LaneDisplayNote laneId="lane-1" />), lang).toContain(escaped(DICT[lang]["second.noteClosed"]));
    }
  });
});

describe("the More menu's Return", () => {
  it("is an entry of the menu only while that lane is in its own window", () => {
    expect(renderToStaticMarkup(<ReturnLaneAction laneId="lane-1" done={() => {}} />)).toBe("");
    displayState.set({ phase: "secondary", laneId: "lane-1", away: true });
    const markup = renderToStaticMarkup(<ReturnLaneAction laneId="lane-1" done={() => {}} />);
    expect(markup).toContain('role="menuitem"');
    expect(markup).toContain('data-testid="lane-return"');
    expect(markup).toContain("Bring this lane back to this window");
    // another lane's menu has none: only the lane that moved can be brought back from it
    expect(renderToStaticMarkup(<ReturnLaneAction laneId="lane-2" done={() => {}} />)).toBe("");
    // and none once it is back
    reset();
    expect(renderToStaticMarkup(<ReturnLaneAction laneId="lane-1" done={() => {}} />)).toBe("");
  });
});

// Item 163n: the entry that opens the lane in its own window, in its More menu and its header, is drawn only while the second window's
// switch is on, which it is not by default, and never while the lane is already away (its placeholder and Return are there then).
describe("Open in its own window", () => {
  afterEach(() => {
    setSecondWindowOn(false);
    forgetSecondWindowSetting();
  });

  it("is not drawn while the switch is off, in the menu or the header, so the lane's menu and header are as they were", () => {
    forgetSecondWindowSetting();
    expect(renderToStaticMarkup(<OpenLaneAction laneId="lane-1" menu done={() => {}} />)).toBe("");
    expect(renderToStaticMarkup(<OpenLaneAction laneId="lane-1" />)).toBe("");
  });

  it("is a menu item, and a header button with a spoken name, once the switch is on, and is gone while the lane is away", () => {
    setSecondWindowOn(true);
    const item = renderToStaticMarkup(<OpenLaneAction laneId="lane-1" menu done={() => {}} />);
    expect(item).toContain('role="menuitem"');
    expect(item).toContain('data-testid="lane-open-window"');
    expect(item).toContain("Open in its own window");
    const button = renderToStaticMarkup(<OpenLaneAction laneId="lane-1" />);
    expect(button).toContain('aria-label="Open in its own window"');
    expect(button).toContain('data-testid="session-open-window"');
    displayState.set({ phase: "secondary", laneId: "lane-1", away: true });
    expect(renderToStaticMarkup(<OpenLaneAction laneId="lane-1" menu done={() => {}} />)).toBe("");
    // another lane is still offered: opening it gives the first back
    expect(renderToStaticMarkup(<OpenLaneAction laneId="lane-2" menu done={() => {}} />)).toContain("lane-open-window");
  });

  it("has its words in all four languages", () => {
    for (const l of LANGS) expect(DICT[l]["second.openHere" as Key], l).toBeTruthy();
  });
});

describe("the placeholder where a session's terminal was (item 266)", () => {
  it("says the terminal is in its own window and nothing was stopped, and offers Show its window and Bring it back, in all four languages", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const markup = renderToStaticMarkup(<MovedTerminal sessionId="7" />);
      expect(markup).toContain('data-testid="session-terminal-moved"');
      expect(markup).toContain(escaped(DICT[lang]["second.termAwayTitle" as Key]));
      expect(markup).toContain(escaped(DICT[lang]["second.termAwayNote" as Key]));
      expect(markup).toContain(escaped(DICT[lang]["second.showWindow" as Key]));
      expect(markup).toContain(escaped(DICT[lang]["second.termReturnHere" as Key]));
      expect(markup.match(/<button/g)).toHaveLength(2);
      // no terminal and no keys: the placeholder is not a second place to type
      expect(markup).not.toMatch(/<(textarea|input)\b|term-box/);
    }
  });
});

describe("the terminal placeholder's Show its window", () => {
  it("asks the holder's own path, so a window that cannot come forward gives the terminal back", async () => {
    const asked: string[] = [];
    vi.resetModules();
    vi.doMock("./holder", async (original) => ({ ...(await original<typeof import("./holder")>()), bringTerminalForward: async (id: string) => (asked.push(id), false) }));
    const { MovedTerminal: Fresh } = await import("./MovedLane");
    const find = (node: unknown): { props: { onClick?: () => void } } | null => {
      const el = node as { props?: { children?: unknown; "data-testid"?: string } } | null;
      if (!el || typeof el !== "object" || !el.props) return null;
      if (el.props["data-testid"] === "session-terminal-moved-show") return el as never;
      for (const child of [el.props.children].flat()) {
        const hit = find(child);
        if (hit) return hit;
      }
      return null;
    };
    find(Fresh({ sessionId: "7" }))?.props.onClick?.();
    expect(asked).toEqual(["7"]);
    vi.doUnmock("./holder");
  });
});
