// Fail-first tests for UX E05 (#1119): filtering blocked/failed/stale lanes across parallel work,
// finding 1 stale local result among 10 CI-green lanes, disambiguating duplicate names, enforcing
// cross-workspace permissions, and preserving terminal keyboard bindings.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import { setLang, type Lang } from "../i18n";
import { LanesView, type LaneRow } from "./Lanes";
import {
  classifyLaneAttention,
  filterAttentionLanes,
  getAttentionCursor,
  getLaneAttentionFilter,
  isTerminalEventTarget,
  resetLaneAttentionFilter,
  setAttentionCursor,
  setLaneAttentionFilter,
  stepAttentionIndex,
  type LaneAttentionMeta,
} from "./laneAttention";
import { attentionLaneRows, LANE_ATTENTION_ACTIONS } from "./laneAttentionCommands";
import { clearReturnContext, peekReturnContext } from "./returnContext";

const NOW = 1_700_000_600_000;

function lane(id: string, over: Partial<LaneRow> = {}): LaneRow {
  return {
    id,
    dir: `/code/alpha/.lanes/${id}`,
    folder: `/code/alpha/.lanes/${id}`,
    title: `Lane ${id}`,
    agent: "Claude Code",
    branch: { name: `kit/${id}`, kind: "own", base: "main" },
    status: "checked",
    passed: 12,
    replayed: false,
    ranAt: NOW - 60_000,
    line: null,
    failed: { names: [], more: 0 },
    step: "",
    since: null,
    testing: false,
    error: "",
    pull: {
      source: "github",
      repo: "mygogocash/alpha",
      number: 100,
      title: `PR for ${id}`,
      state: "open",
      checks: { passed: 4, failed: 0, pending: 0, total: 4 },
    },
    lastAt: NOW - 30_000,
    canBringBack: false,
    notLooked: false,
    ...over,
  };
}

describe("lane attention classification and filtering (UX E05, #1119)", () => {
  it("finds the single stale local result among ten CI-green lanes", () => {
    const rows: LaneRow[] = [];
    const meta = new Map<string, LaneAttentionMeta>();
    for (let i = 1; i <= 10; i += 1) {
      const id = `green-${i}`;
      rows.push(lane(id, { title: `Feature ${i}` }));
      meta.set(id, { projectRoot: "/code/alpha", unsaved: 0, savedAt: null });
    }
    // Lane 7 is CI-green on GitHub, but a file was saved in the editor after local tests last ran.
    meta.set("green-7", { projectRoot: "/code/alpha", unsaved: 0, savedAt: NOW - 10_000 });

    const hits = filterAttentionLanes(
      rows,
      { kind: "stale", project: null, branch: null },
      { now: NOW, metaOf: (r) => meta.get(r.id) ?? {} },
    );

    expect(hits.map((h) => h.row.id)).toEqual(["green-7"]);
    expect(hits[0]!.staleLocal).toBe(true);
    expect(hits[0]!.reasons).toContain("stale_edited");
    expect(hits[0]!.reasonText).toContain("edited");
  });

  it("flags replayed local checks, unsaved buffers, and >5m stale local runs even when CI is green", () => {
    const replayed = lane("rep", { replayed: true });
    const unsaved = lane("uns");
    const aged = lane("old", { ranAt: NOW - 10 * 60_000 });

    const cRep = classifyLaneAttention(replayed, { now: NOW });
    expect(cRep.staleLocal).toBe(true);
    expect(cRep.reasons).toContain("stale_replayed");

    const cUns = classifyLaneAttention(unsaved, { now: NOW, unsaved: 2 });
    expect(cUns.staleLocal).toBe(true);
    expect(cUns.reasons).toContain("stale_unsaved");

    const cOld = classifyLaneAttention(aged, { now: NOW });
    expect(cOld.staleLocal).toBe(true);
    expect(cOld.reasons).toContain("stale_age");
  });

  it("filters by project, current branch, waiting, and failed statuses", () => {
    const rows = [
      lane("w1", { status: "needs_you", branch: { name: "feat/pay", kind: "own", base: "main" } }),
      lane("f1", { status: "tests_failed", branch: { name: "feat/pay", kind: "own", base: "main" } }),
      lane("f2", {
        status: "checked",
        branch: { name: "feat/other", kind: "own", base: "main" },
        pull: {
          source: "github",
          repo: "mygogocash/beta",
          number: 42,
          title: "PR 42",
          state: "open",
          checks: { passed: 2, failed: 1, pending: 0, total: 3 },
        },
      }),
    ];
    const projects: Record<string, string> = { w1: "/code/alpha", f1: "/code/alpha", f2: "/code/beta" };
    const opts = { now: NOW, metaOf: (r: LaneRow) => ({ projectRoot: projects[r.id] }) };

    expect(filterAttentionLanes(rows, { kind: "waiting", project: null, branch: null }, opts).map((h) => h.row.id)).toEqual(["w1"]);
    expect(filterAttentionLanes(rows, { kind: "failed", project: null, branch: null }, opts).map((h) => h.row.id)).toEqual(["f1", "f2"]);
    expect(filterAttentionLanes(rows, { kind: "failed", project: "/code/beta", branch: null }, opts).map((h) => h.row.id)).toEqual(["f2"]);
    expect(filterAttentionLanes(rows, { kind: "all", project: null, branch: "feat/pay" }, opts).map((h) => h.row.id)).toEqual(["w1", "f1"]);
  });

  it("disambiguates duplicate lane titles with explicit project and branch scope and enforces workspace authorization", () => {
    const rows = [
      lane("a1", { title: "Fix checkout", status: "needs_you", branch: { name: "kit/pay-a", kind: "own", base: "main" } }),
      lane("b1", { title: "Fix checkout", status: "needs_you", branch: { name: "kit/pay-b", kind: "own", base: "main" } }),
      lane("c1", { title: "Fix checkout", status: "needs_you", branch: { name: "kit/pay-c", kind: "own", base: "main" } }),
    ];
    const meta: Record<string, LaneAttentionMeta> = {
      a1: { projectRoot: "/code/portal-one", workspaceId: "ws-1" },
      b1: { projectRoot: "/code/portal-two", workspaceId: "ws-1" },
      c1: { projectRoot: "/code/other-tenant", workspaceId: "ws-2" },
    };

    const hits = filterAttentionLanes(
      rows,
      { kind: "waiting", project: null, branch: null },
      {
        now: NOW,
        metaOf: (r) => meta[r.id] ?? {},
        authorize: (r) => meta[r.id]?.workspaceId === "ws-1",
      },
    );

    expect(hits.map((h) => h.row.id)).toEqual(["a1", "b1"]);
    expect(hits[0]!.duplicateTitle).toBe(true);
    expect(hits[1]!.duplicateTitle).toBe(true);
    expect(hits[0]!.scopeLabel).toContain("portal-one");
    expect(hits[0]!.scopeLabel).toContain("kit/pay-a");
    expect(hits[1]!.scopeLabel).toContain("portal-two");
    expect(hits[1]!.scopeLabel).toContain("kit/pay-b");
  });

  it("steps Next and Prev cleanly with wrap-around and preserves terminal and text-input shortcuts", () => {
    expect(stepAttentionIndex(3, -1, 1)).toBe(0);
    expect(stepAttentionIndex(3, 0, 1)).toBe(1);
    expect(stepAttentionIndex(3, 2, 1)).toBe(0);
    expect(stepAttentionIndex(3, 0, -1)).toBe(2);
    expect(stepAttentionIndex(0, 0, 1)).toBe(-1);

    const makeEl = (tag: string, attrs: Record<string, string> = {}, className = "") => ({
      tagName: tag.toUpperCase(),
      isContentEditable: attrs.contenteditable === "true",
      closest: (sel: string) => {
        if (sel.includes(".xterm") && className.includes("xterm")) return {};
        if (sel.includes("[data-terminal]") && "data-terminal" in attrs) return {};
        if (sel.includes("input") && tag === "input") return {};
        if (sel.includes("textarea") && tag === "textarea") return {};
        return null;
      },
    });

    expect(isTerminalEventTarget(makeEl("div", {}, "xterm-helper-textarea"))).toBe(true);
    expect(isTerminalEventTarget(makeEl("div", { "data-terminal": "1" }))).toBe(true);
    expect(isTerminalEventTarget(makeEl("input"))).toBe(true);
    expect(isTerminalEventTarget(makeEl("textarea"))).toBe(true);
    expect(isTerminalEventTarget(makeEl("div", { contenteditable: "true" }))).toBe(true);
    expect(isTerminalEventTarget(makeEl("button"))).toBe(false);
  });

  afterEach(() => {
    setLang("en");
    resetLaneAttentionFilter();
    clearReturnContext();
  });

  it("resets attention filter and cursor on sign-out draft generation bump", () => {
    setLaneAttentionFilter({ kind: "stale", branch: "kit/pay" });
    setAttentionCursor(2, "Stale lane");
    expect(getLaneAttentionFilter().kind).toBe("stale");
    expect(getAttentionCursor()).toBe(2);

    raiseDraftGen();
    announceDraftGen();

    expect(getLaneAttentionFilter()).toEqual({ kind: "all", project: null, branch: null });
    expect(getAttentionCursor()).toBe(-1);
  });

  it("exposes attention reasons, duplicate scope, and next/prev/return commands in palette", () => {
    const rows = [
      lane("s1", { title: "Fix checkout", status: "needs_you", branch: { name: "kit/a", kind: "own", base: "main" }, folder: "/code/alpha" }),
      lane("s2", { title: "Fix checkout", status: "tests_failed", branch: { name: "kit/b", kind: "own", base: "main" }, folder: "/code/beta" }),
    ];
    const open = vi.fn();
    const openPage = vi.fn();
    const ctx = {
      lanes: { rows, current: "s1", open },
      openPage,
    } as unknown as Parameters<typeof attentionLaneRows>[0];

    const pRows = attentionLaneRows(ctx);
    expect(pRows).toHaveLength(2);
    expect(pRows[0]!.keywords).toContain("waiting");
    expect(pRows[0]!.hint).toContain("alpha");
    expect(pRows[0]!.keywords).toContain(pRows[0]!.hint);
    expect(pRows[1]!.keywords).toContain("failed");
    expect(pRows[1]!.hint).toContain("beta");
    expect(pRows[1]!.keywords).toContain(pRows[1]!.hint);

    const nextDef = LANE_ATTENTION_ACTIONS.find((a) => a.id === "lane-attention-next")!;
    const retDef = LANE_ATTENTION_ACTIONS.find((a) => a.id === "lane-attention-return")!;
    expect(retDef.offer(ctx)).toHaveLength(0);

    nextDef.offer(ctx)[0]!.run();
    expect(open).toHaveBeenCalledWith("s2");
    expect(peekReturnContext()?.fromLaneId).toBe("s1");

    const retOffers = retDef.offer({ ...ctx, lanes: { codeMode: true, rows, current: "s2", open } });
    expect(retOffers).toHaveLength(1);
    retOffers[0]!.run();
    expect(open).toHaveBeenLastCalledWith("s1");
    expect(peekReturnContext()).toBeNull();
  });

  it("renders LanesView attention bar, empty filter recovery, and localized copy in en, ja, ko, and zh", () => {
    const rows = [lane("ok1", { status: "checked", ranAt: NOW - 10_000 })];
    for (const lang of ["en", "ja", "ko", "zh"] as Lang[]) {
      setLang(lang);
      const html = renderToString(
        createElement(LanesView, {
          rows,
          root: "/code/alpha",
          now: NOW,
          onOpen: vi.fn(),
          attentionFilter: { kind: "failed", project: null, branch: null },
        }),
      );
      expect(html, lang).toContain('data-testid="lane-attention-bar"');
      expect(html, lang).toContain('data-testid="lane-attention-empty"');
      expect(html, lang).toContain('data-testid="lane-attention-reset"');
    }
  });
});
