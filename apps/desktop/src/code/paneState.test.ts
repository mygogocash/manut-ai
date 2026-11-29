import { beforeEach, describe, expect, it } from "vitest";
import { clampPaneWidth, forgetPane, paneState, paneView, parsePane, setPaneView, setPaneWidth, togglePane } from "./paneState";

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) } });
  forgetPane();
});

describe("the lane pane on this Mac", () => {
  it("keeps a dragged width, and resets to the stylesheet's automatic width", () => {
    expect(paneState().width).toBeNull();
    setPaneWidth(573.4);
    forgetPane();
    expect(paneState().width).toBe(573);
    setPaneWidth(null);
    forgetPane();
    expect(paneState().width).toBeNull();
    expect(clampPaneWidth(1)).toBe(240);
    expect(clampPaneWidth(9999)).toBe(880);
    expect(clampPaneWidth(NaN)).toBe(240);
  });

  it("keeps the last chip separately for each lane, through a reload and hiding", () => {
    setPaneView("lane:a", "tests");
    setPaneView("lane:b", "preview");
    togglePane();
    forgetPane();
    expect(paneState().hidden).toBe(true);
    expect(paneView("lane:a")).toBe("tests");
    expect(paneView("lane:b")).toBe("preview");
    expect(paneView("lane:c")).toBe("diff");
    setPaneView("lane:a", "diff");
    expect(paneState().hidden).toBe(false);
    expect(paneView("lane:b")).toBe("preview");
  });

  it("validates saved data and holds choices when storage is unavailable", () => {
    expect(parsePane("broken")).toEqual({ width: null, hidden: false, views: {} });
    expect(parsePane('{"width":"900","hidden":1,"views":{"a":"run","b":"tests"}}')).toEqual({ width: null, hidden: false, views: { b: "tests" } });
    Object.assign(globalThis, { localStorage: { getItem() { throw Error("unavailable"); }, setItem() { throw Error("full"); } } });
    setPaneWidth(500);
    setPaneView("lane:a", "preview");
    expect(paneState().width).toBe(500);
    expect(paneView("lane:a")).toBe("preview");
  });
});

it("remembers Files for each lane and reveals it when picked from Quick open", () => {
  togglePane();
  setPaneView("lane:files", "files");
  forgetPane();
  expect(paneView("lane:files")).toBe("files");
  expect(paneState().hidden).toBe(false);
});
