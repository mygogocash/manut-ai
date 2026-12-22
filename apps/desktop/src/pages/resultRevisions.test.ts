// Unit tests for result revisions, monotonic acceptance, stale decisions, failed revisions,
// reload consistency across chat/task/results, and unavailable/restricted source safety (UX D01, #1158).
import { beforeEach, describe, expect, it } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import { clearResultLinks, readAcceptedResultVersion, resolveResultLink, resultLinkFromJob } from "../chat/resultLink";
import type { JobRow } from "../runtime/mission";
import type { MadeItem } from "../runtime/made";
import {
  acceptRevision,
  applyRevisionResponse,
  clearResultRevisions,
  createInitialRevisionThread,
  diffRevisionLines,
  hydrateRevisionThreadForItem,
  MAX_REVISION_ITEMS_PER_SHOP,
  MAX_REVISION_SHOPS,
  readRevisionThread,
  recordRevisionFailure,
  rememberRevisionThread,
  requestRevisionChange,
  resolveSourceEvidence,
  syncThreadAcceptanceToLinks,
} from "./resultRevisions";

const NOW = Date.UTC(2026, 11, 23, 3, 0, 0);

const SAMPLE_ITEM: MadeItem = {
  id: "price-list:0",
  kind: "sheet",
  title: "Design packages",
  who: "ton",
  at: Math.floor(NOW / 1000) - 600,
  status: "draft",
  body: {
    format: "rows",
    rows: [
      ["Package", "Price"],
      ["Logo", "18,500"],
    ],
  },
  chat: { bot: "ton", job: "price-list" },
};

const SAMPLE_JOB: JobRow = {
  id: "price-list",
  title: "A price list",
  bot: "ton",
  stage: "drafted",
  at: Math.floor(NOW / 1000) - 600,
  rev: 1,
};

beforeEach(() => {
  clearResultRevisions();
  clearResultLinks();
});

describe("resultRevisions core workflow and invariants (#1158)", () => {
  it("requests a change to v1, compares v1 and v2, accepts v2, and keeps both versions discoverable", () => {
    const t0 = createInitialRevisionThread("shop-a", SAMPLE_ITEM, "Ton", { nowMs: NOW });
    expect(t0.latestRev).toBe(1);
    expect(t0.acceptedRev).toBeNull();
    expect(t0.revisions).toHaveLength(1);

    // Accept v1 first so we also prove v1 transitions cleanly to superseded when v2 is accepted.
    const acc1 = acceptRevision(t0, { shopId: "shop-a", targetRev: 1, seenLatestRev: 1, reviewer: "Owner A", at: NOW + 10 });
    expect(acc1.ok).toBe(true);
    expect(acc1.boundary).toEqual({ shared: false, published: false, routineActivated: false });
    expect(acc1.state.acceptedRev).toBe(1);

    const req = requestRevisionChange(acc1.state, {
      note: "Add turnaround column and mask sk-secret-12345678901234567890",
      actor: "Owner A",
      at: NOW + 20,
    });
    expect(req.ok).toBe(true);
    if (!req.ok) return;
    expect(req.nextRev).toBe(2);
    expect(req.cleanNote).not.toContain("sk-secret-12345678901234567890");

    const v2 = applyRevisionResponse(req.state, {
      shopId: "shop-a",
      rev: 2,
      summary: "Added turnaround column",
      previewText: "Package | Price | Turnaround\nLogo | 18,500 | 5 days",
      author: "Ton",
      requestNote: req.cleanNote,
      at: NOW + 30,
    });
    expect(v2.applied).toBe(true);
    expect(v2.state.latestRev).toBe(2);

    const diff = diffRevisionLines(v2.state.revisions[0]?.previewText ?? "", v2.state.revisions[1]?.previewText ?? "");
    expect(diff.some((d) => d.kind === "removed")).toBe(true);
    expect(diff.some((d) => d.kind === "added")).toBe(true);

    const acc2 = acceptRevision(v2.state, { shopId: "shop-a", targetRev: 2, seenLatestRev: 2, reviewer: "Owner A", at: NOW + 40 });
    expect(acc2.ok).toBe(true);
    expect(acc2.boundary).toEqual({ shared: false, published: false, routineActivated: false });
    expect(acc2.state.acceptedRev).toBe(2);
    expect(acc2.state.revisions).toHaveLength(2);
    expect(acc2.state.revisions[0]?.status).toBe("superseded");
    expect(acc2.state.revisions[1]?.status).toBe("accepted");
  });

  it("enforces monotonic revisions: a delayed response to v1 never overwrites v2", () => {
    const t0 = createInitialRevisionThread("shop-a", SAMPLE_ITEM, "Ton", { nowMs: NOW });
    const v2 = applyRevisionResponse(t0, {
      shopId: "shop-a",
      rev: 2,
      summary: "v2 clean update",
      previewText: "v2 body",
      author: "Ton",
      at: NOW + 50,
    });
    expect(v2.applied).toBe(true);

    // Delayed v1 response arrives after v2 is already present.
    const delayedV1 = applyRevisionResponse(v2.state, {
      shopId: "shop-a",
      rev: 1,
      summary: "delayed v1 payload",
      previewText: "stale v1",
      author: "Ton",
      at: NOW + 60,
    });
    expect(delayedV1.applied).toBe(false);
    if (!delayedV1.applied) expect(delayedV1.reason).toBe("stale_response");
    expect(delayedV1.state.latestRev).toBe(2);
    expect(delayedV1.state.revisions.find((r) => r.rev === 2)?.summary).toBe("v2 clean update");
    expect(delayedV1.state.reviewHistory.some((ev) => ev.kind === "stale_response_ignored")).toBe(true);
  });

  it("handles two reviewers, an old tab stale decision, and one failed response with strictly one acceptance", () => {
    const t0 = createInitialRevisionThread("shop-a", SAMPLE_ITEM, "Ton", { nowMs: NOW });
    const v2 = applyRevisionResponse(t0, {
      shopId: "shop-a",
      rev: 2,
      summary: "v2 revised pricing",
      previewText: "v2 text",
      author: "Ton",
      at: NOW + 10,
    });
    expect(v2.applied).toBe(true);

    // Old tab (saw only latestRev=1) attempts to accept v1 -> refused and opens latest comparison (v1 vs v2).
    const staleAttempt = acceptRevision(v2.state, {
      shopId: "shop-a",
      targetRev: 1,
      seenLatestRev: 1,
      reviewer: "Reviewer OldTab",
      at: NOW + 20,
    });
    expect(staleAttempt.ok).toBe(false);
    if (!staleAttempt.ok && staleAttempt.status === "stale_decision") {
      expect(staleAttempt.openCompare).toEqual({ leftRev: 1, rightRev: 2 });
    } else {
      throw new Error("expected stale_decision");
    }
    expect(staleAttempt.state.acceptedRev).toBeNull();

    // One failed revision request retains last usable result (v2) intact.
    const afterFail = recordRevisionFailure(staleAttempt.state, {
      requestedForRev: 3,
      reason: "Upstream timeout with Bearer tok_secret_abcdef1234567890",
      actor: "Ton",
      at: NOW + 30,
    });
    expect(afterFail.latestUsableRev).toBe(2);
    expect(afterFail.revisions.find((r) => r.rev === 2)?.summary).toBe("v2 revised pricing");
    const failEv = afterFail.reviewHistory.find((e) => e.kind === "revision_failed");
    expect(failEv).toBeDefined();
    expect(failEv?.detail).not.toContain("tok_secret_abcdef1234567890");

    // Reviewer 1 accepts v2.
    const r1 = acceptRevision(afterFail, {
      shopId: "shop-a",
      targetRev: 2,
      seenLatestRev: 2,
      reviewer: "Reviewer 1",
      at: NOW + 40,
    });
    expect(r1.ok).toBe(true);
    expect(r1.boundary).toEqual({ shared: false, published: false, routineActivated: false });

    // Reviewer 2 also clicks accept on v2 -> idempotent, strictly one acceptance event recorded.
    const r2 = acceptRevision(r1.state, {
      shopId: "shop-a",
      targetRev: 2,
      seenLatestRev: 2,
      reviewer: "Reviewer 2",
      at: NOW + 50,
    });
    expect(r2.ok).toBe(true);
    if (r2.ok) expect(r2.status).toBe("already_accepted");
    expect(r2.state.acceptedRev).toBe(2);
    expect(r2.state.reviewHistory.filter((e) => e.kind === "accepted")).toHaveLength(1);
  });

  it("reopens the exact accepted version after reload across Artifacts and History/Chat without duplicating body storage", () => {
    const t0 = createInitialRevisionThread("shop-a", SAMPLE_ITEM, "Ton", { nowMs: NOW });
    const v2 = applyRevisionResponse(t0, {
      shopId: "shop-a",
      rev: 2,
      summary: "Final v2 summary",
      previewText: "Full private body that must not be duplicated in sessionStorage",
      author: "Ton",
      at: NOW + 10,
    });
    const acc = acceptRevision(v2.state, { shopId: "shop-a", targetRev: 2, seenLatestRev: 2, reviewer: "Owner", at: NOW + 20 });
    expect(acc.ok).toBe(true);
    rememberRevisionThread("shop-a", acc.state);
    syncThreadAcceptanceToLinks(acc.state);

    // Ensure sessionStorage does NOT contain full private previewText body copy.
    const rawStored = sessionStorage.getItem("manut.resultRevisions.v1") ?? "";
    expect(rawStored).not.toContain("Full private body that must not be duplicated");

    // Simulate reload: hydrate from storage in Artifacts and resolve in History/Chat resultLink.
    const hydrated = hydrateRevisionThreadForItem("shop-a", SAMPLE_ITEM, "Ton");
    expect(hydrated.acceptedRev).toBe(2);
    expect(hydrated.revisions.map((r) => r.rev)).toEqual([1, 2]);

    const synced = readAcceptedResultVersion("shop-a", "price-list");
    expect(synced?.versionId).toBe("rev-2");

    const link = resultLinkFromJob(SAMPLE_JOB, "shop-a", "Ton");
    const resolved = resolveResultLink(link, {
      shopId: "shop-a",
      authorized: true,
      resultExists: true,
      historyPresent: true,
    });
    expect(resolved.targetVersionId).toBe("rev-2");
    expect(resolved.record.savedVersionId).toBe("rev-2");
    expect(resolved.canCompare).toBe(true);
  });

  it("explains unavailable or restricted sources without exposing restricted content and isolates workspaces + sign-out", () => {
    const noSourceItem: MadeItem = { ...SAMPLE_ITEM, id: "orphan-1", chat: null };
    const unavailableThread = createInitialRevisionThread("shop-a", noSourceItem, "Ton", { nowMs: NOW });
    const unavailable = resolveSourceEvidence(unavailableThread, { shopId: "shop-a", authorized: true });
    expect(unavailable).toEqual({
      status: "unavailable",
      bot: null,
      jobId: null,
      chatKey: null,
      evidenceSummary: null,
      canReturn: false,
    });

    const restrictedThread = createInitialRevisionThread("shop-a", SAMPLE_ITEM, "Ton", { nowMs: NOW });
    const wrongShop = resolveSourceEvidence(restrictedThread, { shopId: "shop-b", authorized: true });
    expect(wrongShop.status).toBe("restricted");
    expect(wrongShop.evidenceSummary).toBeNull();
    expect(wrongShop.canReturn).toBe(false);

    const unauthorized = resolveSourceEvidence(restrictedThread, { shopId: "shop-a", authorized: false });
    expect(unauthorized.status).toBe("restricted");
    expect(unauthorized.evidenceSummary).toBeNull();

    // Workspace isolation & sign-out clearing.
    rememberRevisionThread("shop-a", restrictedThread);
    expect(readRevisionThread("shop-b", SAMPLE_ITEM.id)).toBeNull();
    raiseDraftGen();
    announceDraftGen();
    expect(readRevisionThread("shop-a", SAMPLE_ITEM.id)).toBeNull();
    expect(readAcceptedResultVersion("shop-a", "price-list")).toBeNull();
  });

  it("enforces bounded shop and per-shop item caps", () => {
    for (let i = 0; i < MAX_REVISION_SHOPS + 3; i += 1) {
      const shopId = `shop-${i}`;
      const thread = createInitialRevisionThread(shopId, { ...SAMPLE_ITEM, id: `item-${i}` }, "Ton", { nowMs: NOW + i });
      rememberRevisionThread(shopId, thread);
    }
    const raw = JSON.parse(sessionStorage.getItem("manut.resultRevisions.v1") ?? "{}") as Record<string, unknown[]>;
    expect(Object.keys(raw).length).toBeLessThanOrEqual(MAX_REVISION_SHOPS);

    const targetShop = `shop-${MAX_REVISION_SHOPS + 2}`;
    for (let j = 0; j < MAX_REVISION_ITEMS_PER_SHOP + 5; j += 1) {
      const thread = createInitialRevisionThread(targetShop, { ...SAMPLE_ITEM, id: `bulk-${j}` }, "Ton", { nowMs: NOW + j });
      rememberRevisionThread(targetShop, thread);
    }
    const rawAfter = JSON.parse(sessionStorage.getItem("manut.resultRevisions.v1") ?? "{}") as Record<string, unknown[]>;
    expect((rawAfter[targetShop] ?? []).length).toBeLessThanOrEqual(MAX_REVISION_ITEMS_PER_SHOP);
  });
});
