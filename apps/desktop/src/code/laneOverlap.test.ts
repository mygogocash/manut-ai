// Unit tests for UX E06 (#1120): shared-path overlap detection across parallel lanes, rename matching,
// single-repository & authorization isolation, missing/incomplete/incomparable base reporting,
// advisory-only inspection ordering, and sign-out / workspace-switch panel cleanup.
import { afterEach, describe, expect, it } from "vitest";
import { announceDraftGen, raiseDraftGen, resetDraftShop, setDraftShop } from "../app/draftScope";
import { overlapBadgesByLane } from "./laneBoard";
import {
  clearOverlapPanelState,
  compareLaneOverlaps,
  getOverlapPanelOpen,
  MAX_OVERLAP_REPOS,
  setOverlapPanelOpen,
  type LaneOverlapInput,
} from "./laneOverlap";

const REPO_A = "/code/northlight-portal";
const REPO_B = "/code/other-portal";

function laneInput(id: string, over: Partial<LaneOverlapInput> = {}): LaneOverlapInput {
  return {
    id,
    title: `Lane ${id}`,
    branch: `kit/${id}`,
    repoRoot: REPO_A,
    base: "main",
    status: "checked",
    paths: [{ path: "src/shared.ts", kind: "update" }],
    startedAt: 1000,
    added: 10,
    removed: 2,
    ...over,
  };
}

afterEach(() => {
  clearOverlapPanelState();
  resetDraftShop();
});

describe("shared-path overlap comparison across parallel lanes (UX E06, #1120)", () => {
  it("detects shared paths and renames within one authorized repository and comparable base, and marks every hit advisory-only", () => {
    const lanes = [
      laneInput("l1", {
        title: "Rename billing helper",
        paths: [{ path: "src/billing/calc.ts", from: "src/billing/oldCalc.ts", kind: "update" }],
        added: 8,
        removed: 4,
      }),
      laneInput("l2", {
        title: "Fix tax rounding",
        status: "working",
        paths: [
          { path: "src/billing/oldCalc.ts", kind: "update" },
          { path: "src/checkout.ts", kind: "update" },
        ],
        added: 40,
        removed: 10,
      }),
      laneInput("l3", {
        title: "Add QR discount",
        status: "checked",
        paths: [{ path: "src/checkout.ts", kind: "update" }],
        added: 12,
        removed: 3,
      }),
    ];

    const report = compareLaneOverlaps(lanes, { repoRoot: REPO_A });
    expect(report.advisoryOnly).toBe(true);
    expect(report.provenConflict).toBe(false);
    expect(report.overlaps).toHaveLength(2);

    const renameOv = report.overlaps.find((o) => o.path === "src/billing/oldCalc.ts")!;
    expect(renameOv.viaRename).toBe(true);
    expect(renameOv.advisoryOnly).toBe(true);
    expect(renameOv.provenConflict).toBe(false);
    expect(renameOv.lanes.map((l) => l.laneId)).toEqual(["l1", "l2"]);

    const directOv = report.overlaps.find((o) => o.path === "src/checkout.ts")!;
    expect(directOv.viaRename).toBe(false);
    expect(directOv.lanes.map((l) => l.laneId)).toEqual(["l2", "l3"]);

    // Checked lanes with smaller shared surface appear before working/larger overlap lanes in advisory inspection order.
    expect(report.suggestedOrder.map((x) => x.laneId)).toEqual(["l1", "l3", "l2"]);
    expect(report.suggestedOrder.every((x) => x.advisoryOnly)).toBe(true);

    // Board badge projection summarizes counts without mutating lane order.
    const badges = overlapBadgesByLane(report);
    expect(badges.get("l1")).toEqual({ sharedCount: 1, unknown: false, viaRename: true });
    expect(badges.get("l2")).toEqual({ sharedCount: 2, unknown: false, viaRename: true });
    expect(badges.get("l3")).toEqual({ sharedCount: 1, unknown: false, viaRename: false });
  });

  it("ignores identical relative paths in a different repository and enforces workspace authorization", () => {
    const lanes = [
      laneInput("a1", { repoRoot: REPO_A, paths: [{ path: "src/index.ts" }] }),
      laneInput("b1", { repoRoot: REPO_B, paths: [{ path: "src/index.ts" }] }),
      laneInput("a2-denied", { repoRoot: REPO_A, paths: [{ path: "src/index.ts" }] }),
    ];

    const report = compareLaneOverlaps(lanes, {
      repoRoot: REPO_A,
      authorize: (l) => l.id !== "a2-denied",
    });

    expect(report.overlaps).toHaveLength(0);
    expect(report.participatingLaneIds).toEqual([]);
    expect(report.unknownLanes).toEqual([]);
  });

  it("marks missing paths, incomplete/truncated lists, incomparable bases, and separates different bases explicitly", () => {
    const lanes = [
      laneInput("missing", { paths: null }),
      laneInput("partial", { paths: [{ path: "src/a.ts" }], incomplete: true }),
      laneInput("moved", { movedOffBranch: true, paths: [{ path: "src/a.ts" }] }),
      laneInput("other-base", { base: "release/2.0", paths: [{ path: "src/a.ts" }] }),
      laneInput("ok-main", { base: "main", paths: [{ path: "src/a.ts" }] }),
    ];

    const report = compareLaneOverlaps(lanes, { repoRoot: REPO_A });

    // `partial` and `ok-main` share `src/a.ts` on `main`, while `other-base` (`release/2.0`) and `moved` are NOT falsely merged into `main`.
    expect(report.overlaps).toHaveLength(1);
    expect(report.overlaps[0]!.lanes.map((l) => l.laneId)).toEqual(["partial", "ok-main"]);
    expect(report.differentBases).toEqual(["main", "release/2.0"]);

    const byId = new Map(report.unknownLanes.map((u) => [u.laneId, u.reasons]));
    expect(byId.get("missing")).toEqual(["missing_paths"]);
    expect(byId.get("partial")).toEqual(["incomplete_paths"]);
    expect(byId.get("moved")).toEqual(["incomparable_base"]);
  });

  it("never mutates caller arrays and clears bounded panel state on sign-out and workspace switch", () => {
    const input = [laneInput("z", { status: "working" }), laneInput("a", { status: "checked" })];
    const snapshotIds = input.map((x) => x.id);
    compareLaneOverlaps(input, { repoRoot: REPO_A });
    expect(input.map((x) => x.id)).toEqual(snapshotIds);

    setOverlapPanelOpen(REPO_A, true);
    expect(getOverlapPanelOpen(REPO_A)).toBe(true);
    raiseDraftGen();
    announceDraftGen();
    expect(getOverlapPanelOpen(REPO_A)).toBe(false);

    setDraftShop("shop-1");
    setOverlapPanelOpen(REPO_A, true);
    setDraftShop("shop-2");
    expect(getOverlapPanelOpen(REPO_A)).toBe(false);

    for (let i = 0; i < MAX_OVERLAP_REPOS + 4; i += 1) {
      setOverlapPanelOpen(`/code/repo-${i}`, true);
    }
    expect(getOverlapPanelOpen("/code/repo-0")).toBe(false);
    expect(getOverlapPanelOpen(`/code/repo-${MAX_OVERLAP_REPOS + 3}`)).toBe(true);
  });
});
