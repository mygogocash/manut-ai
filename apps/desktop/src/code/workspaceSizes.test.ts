import { beforeEach, describe, expect, it } from "vitest";
import { forgetPane, PANE_MAX, PANE_MIN, paneState } from "./paneState";
import {
  codeTabIn,
  forgetWorkspaceSizes,
  PANEL_H_DEFAULT,
  PANEL_H_KEY,
  PANEL_H_MAX,
  PANEL_H_MIN,
  paneWidthIn,
  panelHeightIn,
  parseSizes,
  SCOPES_MAX,
  scopeKey,
  setCodeTabIn,
  setPaneWidthIn,
  setPanelHeightIn,
  SIZES_KEY,
  SIZES_RAW_MAX,
} from "./workspaceSizes";

const kept = new Map<string, string>();
/** Reads every store again from what local storage holds, as a reload does. */
const reload = () => {
  forgetPane();
  forgetWorkspaceSizes();
};
beforeEach(() => {
  kept.clear();
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) } });
  reload();
});

const A = { workspace: "shop-a", project: "/home/you/code/one" };
const A2 = { workspace: "shop-a", project: "/home/you/code/two" };
const B = { workspace: "shop-b", project: "/home/you/code/one" };

describe("the Developer view's sizes, per workspace and project (item 351)", () => {
  it("starts from the defaults: the pane's own basis, the panel's 260px and the Lanes tab", () => {
    expect(paneWidthIn(A)).toBeNull();
    expect(panelHeightIn(A)).toBe(PANEL_H_DEFAULT);
    expect(codeTabIn(A)).toBe("lanes");
  });

  it("keeps each workspace and each project's own sizes through a reload", () => {
    setPaneWidthIn(A, 500);
    setPanelHeightIn(A, 300);
    setCodeTabIn(A, "terminals");
    setPaneWidthIn(A2, 420);
    setPanelHeightIn(A2, 200);
    setPaneWidthIn(B, 610);
    setPanelHeightIn(B, 400);
    reload();
    expect([paneWidthIn(A), panelHeightIn(A), codeTabIn(A)]).toEqual([500, 300, "terminals"]);
    expect([paneWidthIn(A2), panelHeightIn(A2), codeTabIn(A2)]).toEqual([420, 200, "lanes"]);
    expect([paneWidthIn(B), panelHeightIn(B), codeTabIn(B)]).toEqual([610, 400, "lanes"]);
  });

  it("starts a project never sized from the last size set anywhere, which the old Mac-wide keys still hold", () => {
    setPaneWidthIn(A, 500);
    setPanelHeightIn(A, 300);
    expect(paneState().width).toBe(500);
    expect(kept.get(PANEL_H_KEY)).toBe("300");
    reload();
    expect(paneWidthIn(A2)).toBe(500);
    expect(panelHeightIn(A2)).toBe(300);
    // A reset is the project's own: it goes back to the pane's basis there, not to the Mac-wide width.
    setPaneWidthIn(A2, 700);
    setPaneWidthIn(A, null);
    reload();
    expect(paneWidthIn(A)).toBeNull();
    expect(paneWidthIn(A2)).toBe(700);
  });

  it("holds the pane at its limits, one past each kept to the limit", () => {
    setPaneWidthIn(A, PANE_MIN - 1);
    expect(paneWidthIn(A)).toBe(PANE_MIN);
    setPaneWidthIn(A, PANE_MIN);
    expect(paneWidthIn(A)).toBe(PANE_MIN);
    setPaneWidthIn(A, PANE_MIN + 1);
    expect(paneWidthIn(A)).toBe(PANE_MIN + 1);
    setPaneWidthIn(A, PANE_MAX + 1);
    expect(paneWidthIn(A)).toBe(PANE_MAX);
    setPaneWidthIn(A, PANE_MAX - 1);
    expect(paneWidthIn(A)).toBe(PANE_MAX - 1);
  });

  it("holds the panel at its limits, one past each kept to the limit", () => {
    setPanelHeightIn(A, PANEL_H_MIN - 1);
    expect(panelHeightIn(A)).toBe(PANEL_H_MIN);
    setPanelHeightIn(A, PANEL_H_MIN + 1);
    expect(panelHeightIn(A)).toBe(PANEL_H_MIN + 1);
    setPanelHeightIn(A, PANEL_H_MAX + 1);
    expect(panelHeightIn(A)).toBe(PANEL_H_MAX);
    setPanelHeightIn(A, PANEL_H_MAX - 1);
    expect(panelHeightIn(A)).toBe(PANEL_H_MAX - 1);
  });

  it("falls back to the default for a damaged store, value or shape, and brings a number out of range inside it", () => {
    for (const raw of ["{not json", "42", '{"a":1}', JSON.stringify([["x"]]), "x".repeat(SIZES_RAW_MAX + 1)]) {
      kept.set(SIZES_KEY, raw);
      reload();
      expect(paneWidthIn(A)).toBeNull();
      expect(panelHeightIn(A)).toBe(PANEL_H_DEFAULT);
      expect(codeTabIn(A)).toBe("lanes");
    }
    kept.set(SIZES_KEY, JSON.stringify([[scopeKey(A), { pane: "wide", panel: null, tab: "files" }]]));
    reload();
    expect([paneWidthIn(A), panelHeightIn(A), codeTabIn(A)]).toEqual([null, PANEL_H_DEFAULT, "lanes"]);
    kept.set(SIZES_KEY, JSON.stringify([[scopeKey(A), { pane: 99999, panel: -5 }]]));
    reload();
    expect([paneWidthIn(A), panelHeightIn(A)]).toEqual([PANE_MAX, PANEL_H_MIN]);
    // a damaged Mac-wide height is the default, as before
    kept.delete(SIZES_KEY);
    kept.set(PANEL_H_KEY, "tall");
    reload();
    expect(panelHeightIn(A2)).toBe(PANEL_H_DEFAULT);
  });

  it("keeps every size for this run when storage refuses, and reads nothing when it throws", () => {
    Object.assign(globalThis, {
      localStorage: {
        getItem: () => {
          throw new Error("denied");
        },
        setItem: () => {
          throw new Error("full");
        },
      },
    });
    reload();
    expect(panelHeightIn(A)).toBe(PANEL_H_DEFAULT);
    setPanelHeightIn(A, 333);
    setPaneWidthIn(A, 444);
    expect(panelHeightIn(A)).toBe(333);
    expect(paneWidthIn(A)).toBe(444);
  });

  it("keeps at most SCOPES_MAX projects, dropping the least recently set, and a set moves a project to the newest place", () => {
    const at = (i: number) => ({ workspace: "w", project: `/p/${i}` });
    for (let i = 0; i < SCOPES_MAX; i++) setPanelHeightIn(at(i), 200);
    // project 0 is set again, so project 1 is now the oldest and goes first when one more comes
    setPanelHeightIn(at(0), 210);
    setPanelHeightIn(at(SCOPES_MAX), 220);
    reload();
    expect(parseSizes(kept.get(SIZES_KEY) ?? null)).toHaveLength(SCOPES_MAX);
    expect(panelHeightIn(at(0))).toBe(210);
    expect(panelHeightIn(at(SCOPES_MAX))).toBe(220);
    // project 1 is gone, so it reads the Mac-wide value: the last one set
    expect(panelHeightIn(at(1))).toBe(220);
    expect(parseSizes(kept.get(SIZES_KEY) ?? null).some(([k]) => k === scopeKey(at(1)))).toBe(false);
  });

  it("tells one project from another however their names are written, and never two by a separator in a name", () => {
    expect(scopeKey({ workspace: "a", project: "/x/" })).toBe(scopeKey({ workspace: "a", project: "/x" }));
    expect(scopeKey({ workspace: "a|b", project: "c" })).not.toBe(scopeKey({ workspace: "a", project: "b|c" }));
  });
});
