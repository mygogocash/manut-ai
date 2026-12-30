// What the "Jump to latest" pill counts as new (item 102l-6): messages that came in since the person let go of the bottom. Older messages
// that Show older put above everything they had are not new, however many.
import { describe, expect, it } from "vitest";
import type { TimelineItem } from "../../state/store";
import { freshSince } from "./TimelineJump";
import {
  AT_BOTTOM_EPSILON_PX,
  BOTTOM_GAP_PX,
  distanceFromBottom,
  isAwayFromBottom,
  isUpwardTouchIntent,
  isUpwardWheelIntent,
  maxScrollTop,
  nextPinnedOnScroll,
} from "./timelineScroll";

const user = (id: string): TimelineItem => ({ kind: "user", id, ts: 1, text: id });
const bot = (id: string): TimelineItem => ({ kind: "assistant", id, ts: 1, text: id });
const note = (id: string): TimelineItem => ({ kind: "system", id, ts: 1, text: id });

describe("messages that came in since the person let go of the bottom", () => {
  const had = new Set(["m5", "m6"]);

  it("counts what is below the messages they had, and nothing when none came", () => {
    expect(freshSince([user("m5"), bot("m6")], had)).toBe(0);
    expect(freshSince([user("m5"), bot("m6"), user("m7"), bot("m8")], had)).toBe(2);
  });

  it("does not count older messages put above everything they had", () => {
    const older = [user("m1"), bot("m2"), user("m3"), bot("m4")];
    expect(freshSince([...older, user("m5"), bot("m6")], had)).toBe(0);
    // and still counts what came in at the bottom meanwhile
    expect(freshSince([...older, user("m5"), bot("m6"), user("m7")], had)).toBe(1);
  });

  it("counts an answer slotted above a message sent while it was being written, which is below the first they had", () => {
    expect(freshSince([user("m5"), bot("m6"), bot("m8"), user("m7")], new Set(["m5", "m6", "m7"]))).toBe(1);
  });

  it("counts the line that says a member has the work, which is what came of a message (item 383c3a)", () => {
    const given: TimelineItem = { kind: "given", id: "m8", ts: 1, job: { id: "worker-task-1", draft: false }, work: "reply", member: "nam" };
    expect(freshSince([user("m5"), bot("m6"), user("m7"), given], had)).toBe(2);
  });

  it("counts every message when none they had is shown any more, and no row that is not a message", () => {
    expect(freshSince([user("a"), note("n"), bot("b")], had)).toBe(2);
  });
});

describe("manual scroll-lock disengagement and immediate Jump pill thresholds", () => {
  it("disengages pinned immediately on any upward scroll above bottom, even within 40 px", () => {
    // Small 15 px upward scroll from bottom immediately disengages pinned.
    expect(nextPinnedOnScroll({ pinned: true, scrollTop: 985, lastTop: 1000, dist: 15 })).toBe(false);
    // Tiny 4 px upward nudge above subpixel epsilon also disengages pinned so streaming cannot yank back.
    expect(nextPinnedOnScroll({ pinned: true, scrollTop: 996, lastTop: 1000, dist: 4 })).toBe(false);
    // Scrolling further up while inside the bottom 40 px zone stays detached.
    expect(nextPinnedOnScroll({ pinned: false, scrollTop: 970, lastTop: 985, dist: 30 })).toBe(false);
  });

  it("keeps pinned on content shrink clamping to bottom (including 2 px HiDPI rounding) and on column reflow", () => {
    // Browser clamps scrollTop down to exact bottom when content shrinks (dist <= AT_BOTTOM_EPSILON_PX): stay pinned.
    expect(AT_BOTTOM_EPSILON_PX).toBe(2);
    expect(nextPinnedOnScroll({ pinned: true, scrollTop: 800, lastTop: 1000, dist: 0 })).toBe(true);
    expect(nextPinnedOnScroll({ pinned: true, scrollTop: 800, lastTop: 1000, dist: 1 })).toBe(true);
    expect(nextPinnedOnScroll({ pinned: true, scrollTop: 800, lastTop: 1000, dist: 2 })).toBe(true);
    // Moving upward past the 2 px subpixel clamp disengages immediately.
    expect(nextPinnedOnScroll({ pinned: true, scrollTop: 997, lastTop: 1000, dist: 3 })).toBe(false);
    // Reflow narrows column: scrollHeight grows so dist increases, but scrollTop did not move up -> stay pinned.
    expect(nextPinnedOnScroll({ pinned: true, scrollTop: 1000, lastTop: 1000, dist: 240 })).toBe(true);
  });

  it("distinguishes vertical upward wheel/touch intent from horizontal, shift, zoom, and defaultPrevented gestures", () => {
    // Pure vertical upward wheel detaches.
    expect(isUpwardWheelIntent({ deltaX: 0, deltaY: -12, ctrlKey: false, shiftKey: false, defaultPrevented: false })).toBe(true);
    expect(isUpwardWheelIntent({ deltaX: 4, deltaY: -12, ctrlKey: false, shiftKey: false, defaultPrevented: false })).toBe(true);
    // Horizontal/diagonal, Shift+wheel, Ctrl+wheel zoom, defaultPrevented, and downward wheel never detach.
    expect(isUpwardWheelIntent({ deltaX: -20, deltaY: -5, ctrlKey: false, shiftKey: false, defaultPrevented: false })).toBe(false);
    expect(isUpwardWheelIntent({ deltaX: 12, deltaY: -12, ctrlKey: false, shiftKey: false, defaultPrevented: false })).toBe(false);
    expect(isUpwardWheelIntent({ deltaX: 0, deltaY: -12, ctrlKey: false, shiftKey: true, defaultPrevented: false })).toBe(false);
    expect(isUpwardWheelIntent({ deltaX: 0, deltaY: -12, ctrlKey: true, shiftKey: false, defaultPrevented: false })).toBe(false);
    expect(isUpwardWheelIntent({ deltaX: 0, deltaY: -12, ctrlKey: false, shiftKey: false, defaultPrevented: true })).toBe(false);
    expect(isUpwardWheelIntent({ deltaX: 0, deltaY: 12, ctrlKey: false, shiftKey: false, defaultPrevented: false })).toBe(false);

    // Pure vertical downward finger drag (scrolling timeline up) detaches.
    expect(isUpwardTouchIntent(0, 20, false)).toBe(true);
    expect(isUpwardTouchIntent(-4, 10, false)).toBe(true);
    // Horizontal swipe, tiny jitter, upward finger drag, and prevented touch never detach.
    expect(isUpwardTouchIntent(30, 8, false)).toBe(false);
    expect(isUpwardTouchIntent(-10, 10, false)).toBe(false);
    expect(isUpwardTouchIntent(0, 1, false)).toBe(false);
    expect(isUpwardTouchIntent(0, -15, false)).toBe(false);
    expect(isUpwardTouchIntent(0, 20, true)).toBe(false);
  });

  it("only re-pins when scrolling back down to the bottom, and shows Jump pill immediately once detached", () => {
    // Partial downward scroll still above bottom stays detached.
    expect(nextPinnedOnScroll({ pinned: false, scrollTop: 975, lastTop: 900, dist: 25 })).toBe(false);
    // Downward scroll reaching within BOTTOM_GAP_PX re-pins.
    expect(nextPinnedOnScroll({ pinned: false, scrollTop: 996, lastTop: 975, dist: 4 })).toBe(true);
    expect(nextPinnedOnScroll({ pinned: false, scrollTop: 1000, lastTop: 975, dist: 0 })).toBe(true);

    // Immediate Jump pill threshold: shown once detached past BOTTOM_GAP_PX (not waiting for clientHeight).
    expect(isAwayFromBottom(false, BOTTOM_GAP_PX + 1)).toBe(true);
    expect(isAwayFromBottom(false, 25)).toBe(true);
    expect(isAwayFromBottom(false, BOTTOM_GAP_PX)).toBe(false);
    // Never flashes while still pinned (for example during a reflow before ResizeObserver settles).
    expect(isAwayFromBottom(true, 400)).toBe(false);
    expect(distanceFromBottom({ scrollHeight: 2000, scrollTop: 1380, clientHeight: 600 })).toBe(20);
    expect(maxScrollTop({ scrollHeight: 2000, clientHeight: 600 })).toBe(1400);
  });
});
