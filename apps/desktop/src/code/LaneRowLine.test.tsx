// A lane as one row of one line in the list (item 353): the row's parts for a lane with and without counts, checks, main moved and
// the need for the person, the menu's entries for each state, and the row's size. Drawn with react-dom/server from props; the menu's
// own handlers and the keyboard are walked in a browser (e2e/lane-rows.spec.ts).
import { createElement, Fragment } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { emptyLane } from "./lane";
import { laneRowOf, type LaneRow, type LaneRowInput } from "./Lanes";
import { LANE_ROW_PX, LaneRowView, laneMenuEntries, mergeOnlyLead, rowParts } from "./LaneRowLine";

const input = (over: Partial<LaneRowInput> = {}): LaneRowInput => ({
  rec: { id: "s1", agent: "claude", cwd: "/x", status: "running", promptTitle: "PromptPay QR at checkout", lane: { name: "kit/promptpay-qr", base: "main" } },
  agent: "Claude Code",
  live: { branch: "kit/promptpay-qr" },
  lane: emptyLane(),
  turn: null,
  asks: [],
  ...over,
});
const row = (over: Partial<LaneRowInput> = {}, extra: Partial<LaneRow> = {}): LaneRow => ({ ...laneRowOf(input(over)), ...extra });
const draw = (r: LaneRow, over: Partial<Parameters<typeof LaneRowView>[0]> = {}) =>
  renderToString(createElement(LaneRowView, { row: r, now: 100_000, place: "normal", mark: undefined, onOpen: vi.fn(), backOpen: false, detailsOpen: false, ...over }));

describe("the row's size", () => {
  it("is a named height of 40px, which the styles read from the row", () => {
    expect(LANE_ROW_PX).toBe(40);
    expect(draw(row())).toContain(`--lane-row-px:${LANE_ROW_PX}px`);
  });
});

describe("the row's parts", () => {
  it("has the diff's counts only for a lane that changed lines", () => {
    expect(rowParts(row(), 1).diff).toBeNull();
    expect(rowParts(row({}, { added: 12, removed: 3 }), 1).diff).toEqual({ added: 12, removed: 3 });
    // the server's markup splits text from a number with a comment, which a browser does not show
    const out = draw(row({}, { added: 12, removed: 3 })).replaceAll("<!-- -->", "");
    expect(out).toContain("+12");
    expect(out).toContain("−3");
    expect(out).toContain('aria-label="12 lines added, 3 removed"');
    expect(draw(row())).not.toContain("lane-diff");
  });

  it("has a checks mark with its words as its label, from the pull request's checks first and then the lane's own run", () => {
    expect(rowParts(row(), 1).checks).toBeNull();
    const failed = row({}, { pull: { number: 12, state: "open", source: "github", repo: "you/x", url: "u", title: "Add a QR", checks: { passed: 2, failed: 1, pending: 0, total: 3 } } as LaneRow["pull"] });
    expect(rowParts(failed, 1).checks?.tone).toBe("fail");
    const out = draw(failed);
    expect(out).toMatch(/data-testid="lane-checks"/);
    expect(out).toMatch(/aria-label="[^"]+"[^>]*data-testid="lane-checks"/);
    // a lane whose own tests failed says so without a pull request
    const own = row({}, { status: "tests_failed" });
    expect(rowParts(own, 1).checks).toMatchObject({ tone: "fail" });
    expect(rowParts(row({}, { status: "checked", passed: 14 }), 1).checks).toMatchObject({ tone: "ok", text: "Checked: 14 tests passed" });
  });

  it("has the time of its last change, and none for a lane that has no time yet", () => {
    expect(rowParts(row(), 100_000).time).toBeNull();
    const r = row({}, { lastAt: 40_000 });
    expect(rowParts(r, 100_000).time?.ago).toBe("1m 0s");
    expect(draw(r)).toContain('data-testid="lane-time"');
  });

  it("says main moved as a mark with its words as tooltip and label, and draws no box", () => {
    expect(draw(row())).not.toContain("lane-moved");
    const out = draw(row(), { movedBase: "main" });
    expect(out).toMatch(/title="main changed while Kit worked"[^>]*aria-label="main changed while Kit worked"[^>]*data-testid="lane-moved"/);
    expect(draw(row(), { movedBase: "develop" })).toContain("develop changed while Kit worked");
    // the box and its button are the open lane's, never the list's
    expect(out).not.toContain("kit-moved");
    expect(out).not.toContain("Let Kit merge");
  });

  it("keeps the needs-you mark and its one next step on the row, and no step on any other", () => {
    const needs = row({ asks: ["Which year?"], turn: { status: "", startedAt: 1 } });
    expect(rowParts(needs, 1).needsYou).toBe(true);
    const out = draw(needs);
    expect(out.match(/data-testid="lane-next-step"/g)).toHaveLength(1);
    expect(out).toContain('data-mark="warn"');
    expect(draw(row())).not.toContain("lane-next-step");
  });

  it("cuts a long title with its whole text in the tooltip", () => {
    const long = "A".repeat(200);
    const out = draw(row({ rec: { ...input().rec, promptTitle: long } }));
    expect(out).toContain(`title="${long}"`);
    expect(out).toContain('data-testid="lane-title"');
  });

  it("keeps the lines behind the chevron, shown once the page says so", () => {
    expect(draw(row({}, { status: "working" }))).not.toContain("lane-details");
    expect(draw(row({}, { status: "working" }), { detailsOpen: true })).toContain('data-testid="lane-details"');
    expect(draw(row())).toMatch(/aria-expanded="false"[^>]*data-testid="lane-expand"/);
  });
});

describe("the row's menu entries", () => {
  const all = { moved: true, offer: true, mergeable: true, removable: true };
  it("lead with Let Kit merge only while main moved, in the card's order", () => {
    expect(laneMenuEntries(all)).toEqual(["merge-main", "review-start", "review-merge", "remove"]);
    expect(laneMenuEntries({ ...all, moved: false })).toEqual(["review-start", "review-merge", "remove"]);
  });

  it("offer Put up for review only with no request open, and Merge only with one that can be merged", () => {
    expect(laneMenuEntries({ moved: false, offer: true, mergeable: false, removable: true })).toEqual(["review-start", "remove"]);
    expect(laneMenuEntries({ moved: false, offer: false, mergeable: true, removable: true })).toEqual(["review-merge", "remove"]);
  });

  it("offer no Remove while the agent works or waits, and nothing at all for a lane with no folder of its own", () => {
    expect(laneMenuEntries({ ...all, removable: false })).toEqual(["merge-main", "review-start", "review-merge"]);
    expect(laneMenuEntries({ moved: false, offer: false, mergeable: false, removable: false })).toEqual([]);
  });

  // A lane whose folder Kit switched to another branch has no review or Remove on its row, but main can still have moved under its
  // own branch, and its card offered Let Kit merge for that (CodeRabbit on #829).
  it("keep Let Kit merge for a lane whose folder is on another branch now, and never for a helper lane", () => {
    const moved = { branch: "kit/promptpay-qr", base: "main", files: ["a.ts"] };
    const switched = row({ live: { branch: "fix/other" } });
    expect(switched.branch?.kind).toBe("moved");
    const lead = mergeOnlyLead(switched, "/repo", moved);
    expect(lead).toBeTypeOf("function");
    const html = renderToString(createElement(Fragment, null, lead!(() => undefined)));
    expect(html).toMatch(/role="menuitem"[^>]*data-testid="lane-merge-main"/);
    expect(html).toContain("Let Kit merge");
    expect(mergeOnlyLead(switched, "/repo", null)).toBeUndefined();
    expect(mergeOnlyLead({ ...switched, helper: { lead: "s0", n: 1, leadTitle: "Checkout" } }, "/repo", moved)).toBeUndefined();
    expect(mergeOnlyLead(switched, undefined, moved)).toBeUndefined();
  });
});
