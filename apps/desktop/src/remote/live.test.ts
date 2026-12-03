// When the Mac sends the iPhone app's Live Activity its counts (item 242, live.ts): from the chats' own states, at once
// the first time, at most every 15 seconds for a change, on the beat while work goes on, and once when it is done.
import { describe, expect, it } from "vitest";
import { LIVE_BEAT_MS, LIVE_GAP_MS, LivePlan, MAX_LIVE_COUNT, liveCounts } from "./live";
import type { ChatSource } from "./project";

const chat = (key: string, working: boolean, open = false): ChatSource => ({
  key, title: `Refund for order ${key}`, working, step: "Reading the price list", updatedAt: 1,
  items: open ? [{ kind: "approval", id: `a-${key}`, ts: 1, open: true, title: "Refund an order", command: "refund", choices: ["once", "deny"] }] : [],
});

describe("the Live Activity's counts", () => {
  it("count each chat once, by its row's state, and nothing else of it", () => {
    expect(liveCounts([])).toEqual({ needsYou: 0, working: 0 });
    // A chat that works and asks counts as needing the person, as its row shows.
    expect(liveCounts([chat("1", true, true), chat("2", true), chat("3", false), chat("4", false, true)])).toEqual({ needsYou: 2, working: 1 });
    expect(Object.keys(liveCounts([chat("1", true)]))).toEqual(["needsYou", "working"]);
    const many = Array.from({ length: MAX_LIVE_COUNT + 5 }, (_, i) => chat(String(i), true));
    expect(liveCounts(many)).toEqual({ needsYou: 0, working: MAX_LIVE_COUNT });
  });
});

describe("the Live Activity's plan", () => {
  const working = { needsYou: 0, working: 1 };
  const needs = { needsYou: 1, working: 1 };
  const done = { needsYou: 0, working: 0 };

  it("sends the first counts at once, even done, then each change after the gap", () => {
    const plan = new LivePlan();
    expect(plan.consider(done, 0)).toEqual({ send: true, wait: null });
    plan.sent(done, 0);
    expect(plan.consider(done, 1)).toEqual({ send: false, wait: null });
    expect(plan.consider(working, 1_000)).toEqual({ send: false, wait: LIVE_GAP_MS - 1_000 });
    expect(plan.consider(working, LIVE_GAP_MS)).toEqual({ send: true, wait: null });
    plan.sent(working, LIVE_GAP_MS);
    expect(plan.after(working)).toBe(LIVE_BEAT_MS);
    expect(plan.after(done)).toBeNull();
  });

  it("beats while work goes on, and is quiet once done", () => {
    const plan = new LivePlan();
    plan.sent(needs, 0);
    expect(plan.consider(needs, LIVE_BEAT_MS - 1)).toEqual({ send: false, wait: 1 });
    expect(plan.consider(needs, LIVE_BEAT_MS)).toEqual({ send: true, wait: null });
    plan.sent(done, LIVE_BEAT_MS);
    expect(plan.consider(done, LIVE_BEAT_MS * 10)).toEqual({ send: false, wait: null });
  });

  it("sends at once when forced, and from scratch after a reset", () => {
    const plan = new LivePlan();
    plan.sent(working, 0);
    expect(plan.consider(working, 1, true)).toEqual({ send: true, wait: null });
    plan.reset();
    expect(plan.consider(working, 2)).toEqual({ send: true, wait: null });
  });
});
