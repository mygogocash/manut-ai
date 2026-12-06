// The morning brief's rules (src/cloud/brief.ts, item 350a), apart from the screens: which summary Home shows and for how
// long, that a skipped day is never a card, the thread's summaries placed among its messages once each, and this device's
// dismissals, kept in its own storage and nowhere else.
import { describe, expect, it } from "vitest";
import { BRIEF_FRESH_MS, briefCardOf, briefsOf, dismissBrief, dismissedBriefs, feedOf, threadWithBriefs, type BriefStorage } from "../src";

const NOW = Date.parse("2026-12-06T02:00:00Z");
const HOUR = 3600_000;
const summary = (id: string, at: number, text = `Summary ${id}`) => ({ id, kind: "summary", at, text });
const skipped = (id: string, at: number) => ({ id, kind: "summary.skipped", at });

function memory(): BriefStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe("the card Home shows", () => {
  it("is the newest summary while it is fresh", () => {
    const posts = [summary("s-2", NOW - 2 * HOUR), { id: "j", kind: "job.done", at: NOW - HOUR }, summary("s-1", NOW - 26 * HOUR)];
    expect(briefCardOf(posts, NOW)?.id).toBe("s-2");
    expect(briefCardOf(posts, NOW - 2 * HOUR + BRIEF_FRESH_MS + 1)).toBeNull();
  });

  it("stays until the next day's is written, though that one comes a little late", () => {
    expect(briefCardOf([summary("s-1", NOW - 24 * HOUR - 15 * 60_000)], NOW)?.id).toBe("s-1");
  });

  it("is none with no summary, and none when the day was skipped after it", () => {
    expect(briefCardOf([], NOW)).toBeNull();
    expect(briefCardOf([{ id: "j", kind: "job.done", at: NOW }], NOW)).toBeNull();
    expect(briefCardOf([skipped("k", NOW - HOUR), summary("s-1", NOW - 20 * HOUR)], NOW)).toBeNull();
    expect(briefCardOf([skipped("k", NOW - 20 * HOUR), summary("s-1", NOW - HOUR)], NOW)?.id).toBe("s-1");
  });

  it("is none once dismissed on this device", () => {
    expect(briefCardOf([summary("s-1", NOW - HOUR)], NOW, new Set(["s-1"]))).toBeNull();
    expect(briefCardOf([summary("s-1", NOW - HOUR)], NOW, new Set(["s-0"]))?.id).toBe("s-1");
  });

  it("leaves out a summary with no words", () => {
    expect(briefCardOf([summary("s-1", NOW - HOUR, "  ")], NOW)).toBeNull();
  });
});

describe("the summaries of a feed read", () => {
  it("are read from the feed's answer with their words, and a summary without words is left out", () => {
    const feed = feedOf({
      posts: [
        { id: "s-1", kind: "summary", member: "manut", at: "2026-12-06T01:00:00Z", opens: { page: "team" }, params: { day: "2026-12-05" }, text: "A quiet day." },
        { id: "s-0", kind: "summary", member: "manut", at: "2026-12-05T01:00:00Z", params: { day: "2026-12-04" } },
        { id: "k-1", kind: "summary.skipped", member: "manut", at: "2026-12-04T01:00:00Z", params: { reason: "budget_used", month: "2026-12" } },
      ],
      next: null,
    });
    expect(feed?.posts.map((p) => [p.id, p.kind, p.text])).toEqual([["s-1", "summary", "A quiet day."], ["k-1", "summary.skipped", null]]);
    expect(briefsOf(feed!.posts)).toEqual([{ id: "s-1", text: "A quiet day.", at: Date.parse("2026-12-06T01:00:00Z") }]);
  });

  it("are each once, oldest first", () => {
    expect(briefsOf([summary("b", 20), summary("a", 10), summary("b", 20)]).map((b) => b.id)).toEqual(["a", "b"]);
  });
});

describe("the thread with its summaries", () => {
  const m = (at: number) => ({ key: `m${at}`, at });

  it("places each summary at its time, before a message of the same moment", () => {
    const out = threadWithBriefs([m(10), m(20), m(30)], briefsOf([summary("s", 20), summary("t", 40)]), false);
    expect(out.map((e) => (e.kind === "brief" ? e.brief.id : e.message.key))).toEqual(["m10", "s", "m20", "m30", "t"]);
  });

  it("holds back a summary older than every message read until the conversation is read from its start", () => {
    const briefs = briefsOf([summary("old", 5)]);
    expect(threadWithBriefs([m(10)], briefs, false).some((e) => e.kind === "brief")).toBe(false);
    expect(threadWithBriefs([m(10)], briefs, true)[0]).toMatchObject({ kind: "brief" });
    expect(threadWithBriefs([], briefs, false)).toHaveLength(1);
  });
});

describe("this device's dismissals", () => {
  it("are kept in this device's storage, each once, the newest thirty", () => {
    const store = memory();
    expect(dismissedBriefs(store).size).toBe(0);
    dismissBrief("s-1", store);
    dismissBrief("s-1", store);
    expect([...dismissedBriefs(store)]).toEqual(["s-1"]);
    for (let i = 0; i < 40; i += 1) dismissBrief(`x-${i}`, store);
    const kept = dismissedBriefs(store);
    expect(kept.size).toBe(30);
    expect(kept.has("x-39")).toBe(true);
    expect(kept.has("s-1")).toBe(false);
  });

  it("hide the card for now when storage refuses, and read as none when it holds something else", () => {
    const refusing: BriefStorage = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
    expect(dismissBrief("s-1", refusing).has("s-1")).toBe(true);
    // Earlier dismissals held in the page survive a later one when storage keeps nothing (CodeRabbit, #575).
    const held = dismissBrief("s-1", refusing);
    const both = dismissBrief("s-2", refusing, held);
    expect([...both]).toEqual(["s-1", "s-2"]);
    expect(dismissBrief("x-40", refusing, new Set(Array.from({ length: 30 }, (_, i) => `x-${i}`))).size).toBe(30);
    const junk = memory();
    junk.data.set("manut.brief.dismissed", "{not json");
    expect(dismissedBriefs(junk).size).toBe(0);
    junk.data.set("manut.brief.dismissed", JSON.stringify({ a: 1 }));
    expect(dismissedBriefs(junk).size).toBe(0);
    expect(dismissedBriefs(null).size).toBe(0);
  });
});
