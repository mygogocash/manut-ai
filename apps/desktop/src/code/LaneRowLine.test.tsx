// A lane as one row of one line in the list (item 353): the row's parts for a lane with and without counts, checks, main moved and
// the need for the person, the menu's entries for each state, and the row's size. Drawn with react-dom/server from props; the menu's
// own handlers and the keyboard are walked in a browser (e2e/lane-rows.spec.ts).
import { createElement, Fragment } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { emptyLane, noteLane } from "./lane";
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
  renderToString(createElement(LaneRowView, { row: r, now: 100_000, place: "normal", mark: undefined, onOpen: vi.fn(), backOpen: false, detailsOpen: false, unsaved: 0, ...over }));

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

  it("distinguishes CI list-read checks from local checks, never giving list-read green or replayed/unsaved local tone ok", () => {
    expect(rowParts(row(), 1).checks).toBeNull();
    const failed = row({}, { pull: { number: 12, state: "open", source: "github", repo: "you/x", url: "u", title: "Add a QR", checks: { passed: 2, failed: 1, pending: 0, total: 3 } } as LaneRow["pull"] });
    expect(rowParts(failed, 1).checks).toMatchObject({ tone: "fail", source: "ci" });
    expect(rowParts(failed, 1).checks?.text).toContain("CI checks:");
    const out = draw(failed);
    expect(out).toMatch(/data-testid="lane-checks"/);
    expect(out).toMatch(/data-source="ci"/);
    expect(out).toMatch(/aria-label="[^"]+"[^>]*data-testid="lane-checks"/);

    // Green checks from the PR list read never get tone "ok": they get tone "seen" (muted, no checkmark glyph) with a title explaining why
    const greenPr = row({}, { pull: { number: 12, state: "open", source: "github", repo: "you/x", url: "u", title: "Add a QR", checks: { passed: 3, failed: 0, pending: 0, total: 3 } } as LaneRow["pull"] });
    const greenParts = rowParts(greenPr, 1).checks;
    expect(greenParts).toMatchObject({ tone: "seen", source: "ci" });
    expect(greenParts?.text).toContain("CI checks from list read");
    const greenHtml = draw(greenPr);
    expect(greenHtml).toContain('data-tone="seen"');
    expect(greenHtml).toContain('data-source="ci"');
    expect(greenHtml).not.toContain("✓");

    // Running CI checks stay tone "run" with source "ci"
    const pendingPr = row({}, { pull: { number: 12, state: "open", source: "github", repo: "you/x", url: "u", title: "Add a QR", checks: { passed: 1, failed: 0, pending: 1, total: 2 } } as LaneRow["pull"] });
    expect(rowParts(pendingPr, 1).checks).toMatchObject({ tone: "run", source: "ci" });

    // Local tests failed gets tone "fail" with source "local"
    const own = row({}, { status: "tests_failed" });
    expect(rowParts(own, 1).checks).toMatchObject({ tone: "fail", source: "local" });
    expect(rowParts(own, 1).checks?.text).toContain("Local checks:");

    // Local checked gets tone "ok" ONLY when not replayed and unsaved === 0
    const localOk = row({}, { status: "checked", passed: 14 });
    expect(rowParts(localOk, 1, 0).checks).toMatchObject({ tone: "ok", source: "local", text: "Local checks: Checked: 14 tests passed" });
    expect(draw(localOk)).toContain("✓");

    // Replayed local checked gets tone "seen" (never "ok")
    const replayedLane = noteLane(
      noteLane(emptyLane(), { event: "tool.start", tool_id: "t1", name: "terminal", detail: "pnpm test" }, 10),
      { event: "tool.end", tool_id: "t1", command: "pnpm test", ok: true, output: "Tests  2 passed (2)\n", replay: true },
      20,
    );
    const replayedRow = row({ lane: replayedLane });
    expect(replayedRow.replayed).toBe(true);
    expect(rowParts(replayedRow, 1, 0).checks).toMatchObject({ tone: "seen", source: "local" });
    expect(draw(replayedRow)).not.toContain("✓");

    // Unsaved editor buffer turns local checked from "ok" to "seen"
    expect(rowParts(localOk, 1, 1).checks).toMatchObject({ tone: "seen", source: "local" });
    expect(draw(localOk, { unsaved: 1 })).toContain('data-tone="seen"');
    expect(draw(localOk, { unsaved: 1 })).not.toContain("✓");

    // Saving a file in the editor after the local test run turns local checked from "ok" to "seen" (M3)
    const checkedWithRun = row({}, { status: "checked", passed: 14, ranAt: 5_000 });
    expect(rowParts(checkedWithRun, 1, 0, 4_000).checks).toMatchObject({ tone: "ok", source: "local" });
    expect(rowParts(checkedWithRun, 1, 0, 5_001).checks).toMatchObject({ tone: "seen", source: "local" });
    expect(draw(checkedWithRun, { savedAt: 5_001 })).toContain('data-tone="seen"');
    expect(draw(checkedWithRun, { savedAt: 5_001 })).not.toContain("✓");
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

// Item 355b: the mark of a mode that skips every ask, the header's own (words, class and tooltip), drawn from `skipsEveryAsk`.
describe("the bypass mark on a row", () => {
  const withMode = (agent: string, mode: string | undefined, rec: Partial<LaneRowInput["rec"]> = {}) =>
    laneRowOf(input({ rec: { ...input().rec, agent, ...rec }, live: { branch: "kit/promptpay-qr", ...(mode !== undefined ? { mode } : {}) } }));
  const marked = (r: LaneRow) => draw(r).includes('data-testid="lane-skip-mark"');

  it.each([
    ["claude", "bypassPermissions", "Bypass", true],
    ["codex", "full-access", "Full access", true],
    ["claude", "default", "", false],
    ["claude", "plan", "", false],
    ["claude", "acceptEdits", "", false],
    ["claude", "auto", "", false],
    ["codex", "read-only", "", false],
    ["codex", "ask", "", false],
    ["codex", "auto", "", false],
    // one agent's skipping mode is not the other's
    ["codex", "bypassPermissions", "", false],
    ["claude", "full-access", "", false],
    // a mode manut does not offer (the agent's own) is not a guess
    ["claude", "", "", false],
  ])("%s in %s: marked is %s", (agent, mode, words, on) => {
    const html = draw(withMode(agent, mode));
    expect(html.includes('data-testid="lane-skip-mark"')).toBe(on);
    if (on) {
      expect(html).toContain(`data-mode="${mode}"`);
      expect(html).toMatch(new RegExp(`class="ss-head-skip lane-skip"[^>]*>${words}<`));
    }
  });

  it("shows no mark for a lane whose mode is unknown, and none once its agent no longer runs", () => {
    expect(marked(withMode("claude", undefined))).toBe(false);
    expect(marked(withMode("claude", "bypassPermissions", { status: "exited" }))).toBe(false);
  });

  it("reads the mode the agent reported before the one the lane started with", () => {
    expect(marked(withMode("claude", "default", { mode: "bypassPermissions" }))).toBe(false);
    expect(marked(withMode("claude", "bypassPermissions", { mode: "default" }))).toBe(true);
    expect(marked(withMode("claude", undefined, { mode: "bypassPermissions" }))).toBe(true);
  });

  it("follows the mode as it changes while the row shows, on and off", () => {
    const states = ["default", "bypassPermissions", "default", "bypassPermissions"].map((m) => marked(withMode("claude", m)));
    expect(states).toEqual([false, true, false, true]);
  });

  it("changes nothing else about the row: its menu and its open button are the same with and without the mark", () => {
    const strip = (h: string) => h.replace(/<span class="ss-head-skip[^>]*>[^<]*<\/span>/, "");
    expect(strip(draw(withMode("claude", "bypassPermissions")))).toBe(draw(withMode("claude", "default")).replace(/data-mode="[^"]*"/, ""));
  });
});
