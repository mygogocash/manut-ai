// Pure model unit tests for M3 interactive phone sheets and modal drawers (src/frame/model.ts):
// 1:1 follow, diminishing rubber-band past the resting edge, exact 44%/45%/46% release thresholds,
// 0.5 px/ms flick threshold, stale pause zeroing, reverse-flick veto, and scrim opacity clamping.
import { describe, expect, it } from "vitest";
import {
  DRAG_DISMISS_RATIO,
  DRAG_FLICK_PX_MS,
  DRAG_STALE_MS,
  RUBBER_LIMIT_PX,
  SHEET_CLOSE_MS,
  SHEET_GLIDE_MS,
  dragVelocity,
  drawerCloseOffsetOf,
  drawerOpenOffsetOf,
  rubberBand,
  scrimOpacityOf,
  sheetOffsetOf,
  shouldCompleteDrag,
} from "../src/frame/model";

describe("interactive sheet and drawer drag physics (M3)", () => {
  it("pins the M3 thresholds and timings to the motion contract", () => {
    expect(DRAG_DISMISS_RATIO).toBe(0.45);
    expect(DRAG_FLICK_PX_MS).toBe(0.5);
    expect(SHEET_CLOSE_MS).toBeLessThanOrEqual(250);
    expect(SHEET_GLIDE_MS).toBe(320);
  });

  it("resists pulls past the edge with diminishing travel bounded below RUBBER_LIMIT_PX", () => {
    expect(rubberBand(0)).toBe(0);
    expect(rubberBand(-10)).toBe(0);
    expect(rubberBand(Number.NaN)).toBe(0);
    const a = rubberBand(20);
    const b = rubberBand(40);
    const c = rubberBand(60);
    const far = rubberBand(10_000);
    expect(a).toBeGreaterThan(0);
    expect(b - a).toBeLessThan(a);
    expect(c - b).toBeLessThan(b - a);
    expect(far).toBeLessThan(RUBBER_LIMIT_PX);
  });

  it("tracks bottom sheets 1:1 downward, rubber-bands upward, and clamps upward pulls under reduced motion", () => {
    expect(sheetOffsetOf(120)).toBe(120);
    expect(sheetOffsetOf(0)).toBe(0);
    expect(sheetOffsetOf(-40)).toBeLessThan(0);
    expect(Math.abs(sheetOffsetOf(-40))).toBeLessThan(40);
    expect(sheetOffsetOf(-40, true)).toBe(0);
    expect(sheetOffsetOf(Number.NaN)).toBe(0);
  });

  it("tracks modal drawers 1:1 while closing or edge-opening and resists pulls past open", () => {
    expect(drawerCloseOffsetOf(-100, 300)).toBe(-100);
    expect(drawerCloseOffsetOf(-500, 300)).toBe(-300);
    expect(drawerCloseOffsetOf(60, 300)).toBeGreaterThan(0);
    expect(drawerCloseOffsetOf(60, 300)).toBeLessThan(60);
    expect(drawerCloseOffsetOf(60, 300, true)).toBe(0);

    expect(drawerOpenOffsetOf(0, 300)).toBe(-300);
    expect(drawerOpenOffsetOf(-20, 300)).toBe(-300);
    expect(drawerOpenOffsetOf(120, 300)).toBe(-180);
    expect(drawerOpenOffsetOf(300, 300)).toBe(0);
    expect(drawerOpenOffsetOf(360, 300)).toBeGreaterThan(0);
    expect(drawerOpenOffsetOf(360, 300)).toBeLessThan(60);
    expect(drawerOpenOffsetOf(360, 300, true)).toBe(0);
  });

  it("completes strictly past 45% (44% returns, 45% returns, 46% closes) or past 0.5 px/ms flick", () => {
    expect(shouldCompleteDrag(176, 400, 0)).toBe(false); // 44%
    expect(shouldCompleteDrag(180, 400, 0)).toBe(false); // 45% exact
    expect(shouldCompleteDrag(184, 400, 0)).toBe(true); // 46%
    expect(shouldCompleteDrag(40, 400, 0.5)).toBe(false); // exact 0.5
    expect(shouldCompleteDrag(40, 400, 0.51)).toBe(true); // flick > 0.5
    // Reversing sharply back cancels a distance-based dismiss.
    expect(shouldCompleteDrag(220, 400, -0.35)).toBe(false);
    // Never completes when pulled the wrong way or zero travel.
    expect(shouldCompleteDrag(0, 400, 1.2)).toBe(false);
    expect(shouldCompleteDrag(-20, 400, 1.2)).toBe(false);
    expect(shouldCompleteDrag(200, 0, 1.2)).toBe(false);
  });

  it("computes release velocity over recent samples and returns zero after a pause before lift", () => {
    expect(dragVelocity([], 100, 50)).toBe(0);
    expect(dragVelocity([{ pos: 100, time: 0 }, { pos: 160, time: 60 }], 160, 60)).toBeCloseTo(1, 5);
    // Paused longer than DRAG_STALE_MS before lift: not a flick.
    expect(dragVelocity([{ pos: 100, time: 0 }, { pos: 160, time: 60 }], 160, 60 + DRAG_STALE_MS + 1)).toBe(0);
    // Same-timestamp samples never divide by zero.
    expect(dragVelocity([{ pos: 100, time: 10 }], 150, 10)).toBe(0);
  });

  it("clamps scrim opacity between 0 and 1", () => {
    expect(scrimOpacityOf(-0.5)).toBe(0);
    expect(scrimOpacityOf(0.4)).toBe(0.4);
    expect(scrimOpacityOf(1.5)).toBe(1);
    expect(scrimOpacityOf(Number.NaN)).toBe(1);
  });
});
