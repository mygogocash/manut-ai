import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANE_VIEW_KEY, laneView, reloadLaneView, setLaneView } from "./laneView";

let saved: Record<string, string>;
beforeEach(() => {
  saved = {};
  vi.stubGlobal("localStorage", { getItem: (k: string) => saved[k] ?? null, setItem: (k: string, v: string) => { saved[k] = v; } });
  reloadLaneView();
});
afterEach(() => { vi.unstubAllGlobals(); reloadLaneView(); });

describe("the Lanes view on this Mac", () => {
  it("starts in today's list and remembers both choices across a module restart", async () => {
    expect(laneView()).toBe("list");
    setLaneView("board");
    expect(saved).toEqual({ [LANE_VIEW_KEY]: "board" });
    vi.resetModules();
    const again = await import("./laneView");
    expect(again.laneView()).toBe("board");
    again.setLaneView("list");
    reloadLaneView();
    expect(laneView()).toBe("list");
    expect(saved[LANE_VIEW_KEY]).toBe("list");
  });

  it("ignores damaged or unknown saved values", () => {
    for (const value of ["", "grid", '"board"', "BOARD"]) {
      saved[LANE_VIEW_KEY] = value;
      reloadLaneView();
      expect(laneView()).toBe("list");
    }
  });

  it("keeps switching for this run if this Mac refuses storage", () => {
    vi.stubGlobal("localStorage", { getItem() { throw new Error("unavailable"); }, setItem() { throw new Error("unavailable"); } });
    reloadLaneView();
    expect(laneView()).toBe("list");
    setLaneView("board");
    expect(laneView()).toBe("board");
    setLaneView("list");
    expect(laneView()).toBe("list");
  });
});
