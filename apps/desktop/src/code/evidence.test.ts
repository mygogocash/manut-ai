// Pure review evidence invariant tests (UX E01, #1116, src/code/evidence.ts): start from an all-good baseline and
// change one input per case so every condition is pinned independently.
import { describe, expect, it } from "vitest";
import { PULLS_MAX_AGE } from "../tasks/pulls";
import { NOTHING_SAID, type PullReady } from "../tasks/types";
import type { LaneStatus } from "./lane";
import {
  evidenceExpiry,
  isEditedAfterRun,
  isHeadHash,
  isNonNegInt,
  isReadFresh,
  laneEvidence,
  shortHead,
  type LaneEvidenceInput,
} from "./evidence";
import { readLaneRemote } from "./laneRemote";

const HEAD_A = "a".repeat(40);
const HEAD_B = "b".repeat(40);
const HEAD_256 = "0123456789abcdef".repeat(4);
const NOW = 10_000_000;
const ACCT = "alice@github.com";

const said = (over: Partial<PullReady> = {}): PullReady => ({
  ...NOTHING_SAID,
  state: "open",
  draft: false,
  head: HEAD_A,
  updated: "2026-12-20T10:00:00Z",
  mergeable: "MERGEABLE",
  status: "CLEAN",
  review: "approved",
  checks: { passed: 4, failed: 0, pending: 0, total: 4 },
  ...over,
});

const baseline = (over: Partial<LaneEvidenceInput> = {}): LaneEvidenceInput => ({
  status: "checked",
  replayed: false,
  ranAt: NOW - 5_000,
  savedAt: null,
  unsaved: 0,
  folder: { head: HEAD_A, clean: true, readAt: NOW - 1_000 },
  hasPull: true,
  remoteSource: "github",
  ready: { said: said(), readAt: NOW - 1_000, account: ACCT },
  activeAccount: ACCT,
  now: NOW,
  ...over,
});

describe("laneEvidence invariant", () => {
  it("returns verified with the matched revision when every proof holds", () => {
    expect(laneEvidence(baseline())).toEqual({ verified: true, head: HEAD_A });
    // 64-char SHA-256 commit hashes are accepted too
    expect(
      laneEvidence(
        baseline({
          folder: { head: HEAD_256, clean: true, readAt: NOW - 1_000 },
          ready: { said: said({ head: HEAD_256 }), readAt: NOW - 1_000, account: ACCT },
        }),
      ),
    ).toEqual({ verified: true, head: HEAD_256 });
  });

  it("rejects CI green on a previous revision (head mismatch)", () => {
    const r = laneEvidence(
      baseline({
        ready: { said: said({ head: HEAD_B }), readAt: NOW - 1_000, account: ACCT },
      }),
    );
    expect(r).toEqual({ verified: false, gaps: ["head_mismatch"] });
  });

  it("rejects one unsaved editor buffer", () => {
    expect(laneEvidence(baseline({ unsaved: 1 }))).toEqual({ verified: false, gaps: ["unsaved_buffers"] });
    expect(laneEvidence(baseline({ unsaved: -1 }))).toEqual({ verified: false, gaps: ["unsaved_buffers"] });
  });

  it("rejects a local checked run when a file was saved in the editor after the run (M3)", () => {
    expect(laneEvidence(baseline({ ranAt: NOW - 5_000, savedAt: NOW - 4_000 }))).toEqual({
      verified: false,
      gaps: ["local_edited_after_run"],
    });
    // Saving before or at the run time does not invalidate a later test run
    expect(laneEvidence(baseline({ ranAt: NOW - 5_000, savedAt: NOW - 6_000 }))).toEqual({ verified: true, head: HEAD_A });
    expect(laneEvidence(baseline({ ranAt: NOW - 5_000, savedAt: NOW - 5_000 }))).toEqual({ verified: true, head: HEAD_A });
    // A save with an unknown ranAt fails closed
    expect(laneEvidence(baseline({ ranAt: null, savedAt: NOW - 4_000 }))).toEqual({
      verified: false,
      gaps: ["local_edited_after_run"],
    });
  });

  it("rejects a dirty folder", () => {
    expect(laneEvidence(baseline({ folder: { head: HEAD_A, clean: false, readAt: NOW - 1_000 } }))).toEqual({
      verified: false,
      gaps: ["folder_dirty"],
    });
  });

  it("rejects clean: null (including a gitlink in the index from lane_remote)", () => {
    expect(laneEvidence(baseline({ folder: { head: HEAD_A, clean: null, readAt: NOW - 1_000 } }))).toEqual({
      verified: false,
      gaps: ["folder_clean_unknown"],
    });
    // A gitlink in the index arrives from Rust lane_remote as clean: null
    const fromGitlink = readLaneRemote({ upstream: "origin/kit/x", ahead: 0, behind: 0, head: HEAD_A, clean: null })!;
    expect(laneEvidence(baseline({ folder: { head: fromGitlink.head, clean: fromGitlink.clean, readAt: NOW - 1_000 } }))).toEqual({
      verified: false,
      gaps: ["folder_clean_unknown"],
    });
  });

  it("rejects a replayed local test run", () => {
    expect(laneEvidence(baseline({ replayed: true }))).toEqual({ verified: false, gaps: ["local_replayed"] });
  });

  it("rejects any local status other than checked", () => {
    const others: LaneStatus[] = ["needs_you", "working", "failed", "reverted", "tests_failed", "unconfirmed", "stale", "not_run"];
    for (const status of others) {
      expect(laneEvidence(baseline({ status })), status).toEqual({ verified: false, gaps: ["local_not_checked"] });
    }
  });

  it("rejects checks: null, total: 0, passed < total, failed > 0, pending > 0, and non-integer/NaN/undefined/negative counts", () => {
    expect(laneEvidence(baseline({ ready: { said: said({ checks: null }), readAt: NOW - 1_000, account: ACCT } }))).toEqual({
      verified: false,
      gaps: ["checks_unknown"],
    });
    expect(
      laneEvidence(
        baseline({ ready: { said: said({ checks: { passed: 0, failed: 0, pending: 0, total: 0 } }), readAt: NOW - 1_000, account: ACCT } }),
      ),
    ).toEqual({ verified: false, gaps: ["checks_empty"] });
    expect(
      laneEvidence(
        baseline({ ready: { said: said({ checks: { passed: 2, failed: 0, pending: 0, total: 3 } }), readAt: NOW - 1_000, account: ACCT } }),
      ),
    ).toEqual({ verified: false, gaps: ["checks_incomplete"] });
    expect(
      laneEvidence(
        baseline({ ready: { said: said({ checks: { passed: 2, failed: 1, pending: 0, total: 3 } }), readAt: NOW - 1_000, account: ACCT } }),
      ),
    ).toEqual({ verified: false, gaps: ["checks_failed"] });
    expect(
      laneEvidence(
        baseline({ ready: { said: said({ checks: { passed: 2, failed: 0, pending: 1, total: 3 } }), readAt: NOW - 1_000, account: ACCT } }),
      ),
    ).toEqual({ verified: false, gaps: ["checks_pending"] });

    // Strict checks gate: NaN, undefined, 1.5, -1, Infinity on any count must return checks_unknown
    for (const bad of [Number.NaN, undefined, 1.5, -1, Number.POSITIVE_INFINITY] as unknown[]) {
      for (const field of ["total", "passed", "failed", "pending"] as const) {
        const checks = { passed: 4, failed: 0, pending: 0, total: 4, [field]: bad } as unknown as PullReady["checks"];
        expect(
          laneEvidence(baseline({ ready: { said: said({ checks }), readAt: NOW - 1_000, account: ACCT } })),
          `${field}=${String(bad)}`,
        ).toEqual({ verified: false, gaps: ["checks_unknown"] });
      }
    }
  });

  it("reports no_pull when a lane has no open pull request instead of remote_unread", () => {
    expect(laneEvidence(baseline({ hasPull: false, remoteSource: null, ready: null, activeAccount: null }))).toEqual({
      verified: false,
      gaps: ["no_pull"],
    });
  });

  it("reports gitlab_account_unsupported for GitLab lanes instead of generic account_unknown", () => {
    expect(
      laneEvidence(
        baseline({
          remoteSource: "gitlab",
          ready: { said: said(), readAt: NOW - 1_000, account: null },
          activeAccount: null,
        }),
      ),
    ).toEqual({ verified: false, gaps: ["gitlab_account_unsupported"] });
  });

  it("rejects a changed account or a null account on either side", () => {
    expect(laneEvidence(baseline({ activeAccount: "bob@github.com" }))).toEqual({ verified: false, gaps: ["account_changed"] });
    expect(laneEvidence(baseline({ activeAccount: null }))).toEqual({ verified: false, gaps: ["account_unknown"] });
    expect(laneEvidence(baseline({ ready: { said: said(), readAt: NOW - 1_000, account: null } }))).toEqual({
      verified: false,
      gaps: ["account_unknown"],
    });
  });

  it("treats readAt exactly at PULLS_MAX_AGE as stale, 1 ms under as fresh, and later than now as stale", () => {
    // 1 ms under max age: fresh
    expect(
      laneEvidence(
        baseline({
          folder: { head: HEAD_A, clean: true, readAt: NOW - (PULLS_MAX_AGE - 1) },
          ready: { said: said(), readAt: NOW - (PULLS_MAX_AGE - 1), account: ACCT },
        }),
      ),
    ).toEqual({ verified: true, head: HEAD_A });

    // folder readAt exactly at max age: stale
    expect(
      laneEvidence(baseline({ folder: { head: HEAD_A, clean: true, readAt: NOW - PULLS_MAX_AGE } })),
    ).toEqual({ verified: false, gaps: ["folder_stale"] });

    // remote readAt exactly at max age: stale
    expect(
      laneEvidence(baseline({ ready: { said: said(), readAt: NOW - PULLS_MAX_AGE, account: ACCT } })),
    ).toEqual({ verified: false, gaps: ["remote_stale"] });

    // readAt later than now (clock skew / future timestamp): not verified
    expect(laneEvidence(baseline({ folder: { head: HEAD_A, clean: true, readAt: NOW + 1 } }))).toEqual({
      verified: false,
      gaps: ["folder_stale"],
    });
    expect(laneEvidence(baseline({ ready: { said: said(), readAt: NOW + 1, account: ACCT } }))).toEqual({
      verified: false,
      gaps: ["remote_stale"],
    });
  });

  it("rejects unread folder, unborn head, unread remote and missing remote head", () => {
    expect(laneEvidence(baseline({ folder: null }))).toEqual({ verified: false, gaps: ["folder_unread"] });
    expect(laneEvidence(baseline({ folder: { head: null, clean: true, readAt: NOW - 1_000 } }))).toEqual({
      verified: false,
      gaps: ["folder_head_unknown"],
    });
    expect(laneEvidence(baseline({ folder: { head: "not-a-hash", clean: true, readAt: NOW - 1_000 } }))).toEqual({
      verified: false,
      gaps: ["folder_head_unknown"],
    });
    expect(laneEvidence(baseline({ ready: null }))).toEqual({ verified: false, gaps: ["remote_unread"] });
    expect(laneEvidence(baseline({ ready: { said: said({ head: null }), readAt: NOW - 1_000, account: ACCT } }))).toEqual({
      verified: false,
      gaps: ["remote_head_unknown"],
    });
  });

  it("reports every gap simultaneously when multiple proofs fail", () => {
    const r = laneEvidence(
      baseline({
        status: "stale",
        replayed: true,
        unsaved: 2,
        folder: { head: HEAD_A, clean: false, readAt: NOW - PULLS_MAX_AGE },
        ready: { said: said({ head: HEAD_B, checks: null }), readAt: NOW + 10, account: "old@github.com" },
        activeAccount: ACCT,
      }),
    );
    expect(r.verified).toBe(false);
    if (!r.verified) {
      expect(r.gaps).toEqual([
        "local_not_checked",
        "local_replayed",
        "unsaved_buffers",
        "folder_stale",
        "folder_dirty",
        "remote_stale",
        "checks_unknown",
        "account_changed",
        "head_mismatch",
      ]);
    }
  });
});

describe("evidence helpers", () => {
  it("validates commit hashes, safe non-negative integers, edited-after-run, and shortens hashes to 7 characters", () => {
    expect(isHeadHash(HEAD_A)).toBe(true);
    expect(isHeadHash(HEAD_256)).toBe(true);
    expect(isHeadHash(HEAD_A.toUpperCase())).toBe(false);
    expect(isHeadHash("abc1234")).toBe(false);
    expect(isHeadHash(null)).toBe(false);
    expect(shortHead(HEAD_A)).toBe("aaaaaaa");
    expect(shortHead(null)).toBe("");

    expect(isNonNegInt(0)).toBe(true);
    expect(isNonNegInt(5)).toBe(true);
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, undefined, "3", Number.MAX_SAFE_INTEGER + 1]) {
      expect(isNonNegInt(bad), String(bad)).toBe(false);
    }

    expect(isEditedAfterRun(100, null)).toBe(false);
    expect(isEditedAfterRun(100, 99)).toBe(false);
    expect(isEditedAfterRun(100, 100)).toBe(false);
    expect(isEditedAfterRun(100, 101)).toBe(true);
    expect(isEditedAfterRun(undefined, 101)).toBe(true);
  });

  it("computes earliest expiry among fresh reads only", () => {
    expect(isReadFresh(NOW - (PULLS_MAX_AGE - 1), NOW)).toBe(true);
    expect(isReadFresh(NOW - PULLS_MAX_AGE, NOW)).toBe(false);
    expect(isReadFresh(NOW + 1, NOW)).toBe(false);
    expect(evidenceExpiry({ readAt: NOW - 60_000 }, { readAt: NOW - 10_000 }, NOW)).toBe(NOW - 60_000 + PULLS_MAX_AGE);
    expect(evidenceExpiry({ readAt: NOW - PULLS_MAX_AGE }, { readAt: NOW - 10_000 }, NOW)).toBe(NOW - 10_000 + PULLS_MAX_AGE);
    expect(evidenceExpiry({ readAt: NOW - PULLS_MAX_AGE }, { readAt: NOW + 5 }, NOW)).toBeNull();
    expect(evidenceExpiry(null, null, NOW)).toBeNull();
  });
});
