// Cross-device approval consistency and single-entry desktop history tests (UX X03, #1127).
// Verifies workspace-scoped keys, strict cloud vs paired-Mac separation, pre-answer freshness and permission rechecks,
// monotonic read/session sequencing, single-emission desktop Activity history, bounded maps, and sign-out cleanup.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../../app/draftScope";
import { setLang, t } from "../../i18n";
import { decodeApprovals, type ShopApproval } from "./approvals";
import {
  MAX_HISTORY_LEDGER_PER_SHOP,
  MAX_SYNC_RECORDS_PER_SHOP,
  MAX_SYNC_SHOPS,
  canChannelHandle,
  clearDefaultApprovalSyncBook,
  createApprovalSyncBook,
  defaultApprovalSyncBook,
  mobileScopedKey,
  parseScopedApprovalKey,
  reconcilePhoneToDesktopOutcome,
  scopedApprovalKey,
  scopedRequestKey,
  verifyDesktopApprovalBeforeAnswer,
} from "./approvalSync";
import type { DecidedContext } from "./decided";

const T0 = Date.UTC(2026, 11, 22, 10, 0, 0);

function makeApproval(over: {
  id?: string;
  taskId?: string;
  kind?: string;
  revision?: number;
  status?: string;
  standing?: Record<string, unknown>;
  text?: string;
  operationType?: string;
  recipient?: string;
} = {}): ShopApproval {
  const id = over.id ?? "req-1";
  const revision = over.revision ?? 1;
  const status = over.status ?? "pending";
  const raw = {
    taskId: over.taskId ?? "task-1",
    record: {
      status,
      request: {
        id,
        revision,
        kind: over.kind ?? "reply",
        createdAt: T0,
        expiresAt: T0 + 3_600_000,
        options: [
          { id: "opt-yes", label: "Approve", effect: "approve" },
          { id: "opt-no", label: "Decline", effect: "decline" },
        ],
        detail: {
          actionId: id,
          operationType: over.operationType ?? "line.message.push",
          targetResourceId: "line-bot-1",
          recipient: over.recipient ?? "U-customer-1",
          text: over.text ?? "Thank you for your order",
        },
      },
      ...(status === "decided"
        ? {
            decision: {
              requestId: id,
              revision,
              optionId: "opt-yes",
              decidedBy: "owner-1",
              role: "owner",
              decidedAt: T0 + 60_000,
            },
          }
        : {}),
    },
    standing: over.standing ?? (status === "decided"
      ? {
          state: "decided",
          reason: "decided",
          decision: {
            requestId: id,
            revision,
            optionId: "opt-yes",
            decidedBy: "owner-1",
            role: "owner",
            decidedAt: T0 + 60_000,
          },
        }
      : { state: "open" }),
    passedOn: null,
  };
  const unreadable: unknown[] = [];
  const decoded = decodeApprovals({ approvals: [raw] }, unreadable);
  expect(unreadable).toEqual([]);
  return decoded[0]!;
}

const baseCtx = (): DecidedContext => ({
  names: new Map([["helper-1", "Mint"]]),
  now: T0 + 120_000,
});

describe("approvalSync keys and channel separation (#1127)", () => {
  it("builds unambiguous workspace-scoped keys and round-trips them cleanly", () => {
    const key = scopedApprovalKey("pilot:shop/a", "req-42", 3);
    expect(key).toBe("pilot%3Ashop%2Fa/req-42@3");
    expect(scopedRequestKey("pilot:shop/a", "req-42")).toBe("pilot%3Ashop%2Fa/req-42");
    expect(parseScopedApprovalKey(key)).toEqual({ shopId: "pilot:shop/a", requestId: "req-42", revision: 3 });
    expect(mobileScopedKey("shop-a", "req-42", 3)).toBe("shop-a/req-42@3");
    expect(parseScopedApprovalKey("not-valid")).toBeNull();
    expect(parseScopedApprovalKey("shop/req@0")).toBeNull();
  });

  it("strictly separates cloud workspace approvals from paired-Mac capabilities", () => {
    expect(canChannelHandle("cloud_workspace", "cloud_workspace")).toBe(true);
    expect(canChannelHandle("paired_mac", "paired_mac")).toBe(true);
    expect(canChannelHandle("cloud_workspace", "paired_mac")).toBe(false);
    expect(canChannelHandle("paired_mac", "cloud_workspace")).toBe(false);
  });
});

describe("verifyDesktopApprovalBeforeAnswer (#1127)", () => {
  it("fails closed without queueing on offline, removed access, wrong workspace, revision drift, role downgrade, or settled ask", () => {
    const book = createApprovalSyncBook();
    const openRev2 = makeApproval({ id: "req-1", revision: 2, kind: "money" });

    // Offline fails closed and never queues.
    expect(
      verifyDesktopApprovalBeforeAnswer({
        approval: openRev2,
        shopId: "shop-a",
        activeShopId: "shop-a",
        role: "owner",
        seenRevision: 2,
        online: false,
        book,
      }),
    ).toEqual({ ok: false, reason: "offline", queueable: false });

    // Removed access fails closed.
    expect(
      verifyDesktopApprovalBeforeAnswer({
        approval: openRev2,
        shopId: "shop-a",
        activeShopId: "shop-a",
        role: "owner",
        seenRevision: 2,
        online: true,
        accessRemoved: true,
        book,
      }),
    ).toEqual({ ok: false, reason: "removed_access", queueable: false });

    // Wrong active workspace fails closed.
    expect(
      verifyDesktopApprovalBeforeAnswer({
        approval: openRev2,
        shopId: "shop-a",
        activeShopId: "shop-b",
        role: "owner",
        seenRevision: 2,
        online: true,
        book,
      }),
    ).toEqual({ ok: false, reason: "wrong_workspace", queueable: false });

    // Stale revision fails closed with activeRevision reported.
    expect(
      verifyDesktopApprovalBeforeAnswer({
        approval: openRev2,
        shopId: "shop-a",
        activeShopId: "shop-a",
        role: "owner",
        seenRevision: 1,
        online: true,
        book,
      }),
    ).toEqual({ ok: false, reason: "changed", activeRevision: 2, queueable: false });

    // Helper on money request fails closed via approval-core mayDecide.
    expect(
      verifyDesktopApprovalBeforeAnswer({
        approval: openRev2,
        shopId: "shop-a",
        activeShopId: "shop-a",
        role: "helper",
        seenRevision: 2,
        online: true,
        book,
      }),
    ).toEqual({ ok: false, reason: "not_permitted", queueable: false });

    // Valid active revision and owner permission passes.
    expect(
      verifyDesktopApprovalBeforeAnswer({
        approval: openRev2,
        shopId: "shop-a",
        activeShopId: "shop-a",
        role: "owner",
        seenRevision: 2,
        online: true,
        book,
      }),
    ).toEqual({ ok: true, key: scopedApprovalKey("shop-a", "req-1", 2), revision: 2 });

    // Once settled in the sync book, a late second submit is blocked as already_decided.
    const settled = makeApproval({ id: "req-1", revision: 2, kind: "money", status: "decided" });
    reconcilePhoneToDesktopOutcome({
      book,
      shopId: "shop-a",
      approval: settled,
      seenRevision: 2,
      chatKey: "nam",
      decidedVia: "phone",
      ctx: baseCtx(),
    });
    expect(
      verifyDesktopApprovalBeforeAnswer({
        approval: openRev2,
        shopId: "shop-a",
        activeShopId: "shop-a",
        role: "owner",
        seenRevision: 2,
        online: true,
        book,
      }),
    ).toEqual({ ok: false, reason: "already_decided", queueable: false });
  });
});

describe("monotonic sync snapshots and single-entry phone-to-desktop history (#1127)", () => {
  beforeEach(() => clearDefaultApprovalSyncBook());
  afterEach(() => clearDefaultApprovalSyncBook());

  it("drops stale sessionSeq/readSeq snapshots and never resurrects a settled approval", () => {
    const book = createApprovalSyncBook();
    const openA = makeApproval({ id: "req-1", revision: 1 });
    const settledA = makeApproval({ id: "req-1", revision: 1, status: "decided" });

    // Newer snapshot settles req-1.
    const newer = book.applySnapshot("shop-a", {
      sessionSeq: 2,
      readSeq: 5,
      open: [],
      recent: [settledA],
    });
    expect(newer.applied).toBe(true);
    expect(newer.open).toEqual([]);

    // Late out-of-order snapshot with lower readSeq is dropped.
    const staleRead = book.applySnapshot("shop-a", {
      sessionSeq: 2,
      readSeq: 4,
      open: [openA],
      recent: [],
    });
    expect(staleRead.applied).toBe(false);

    // Late snapshot from older sessionSeq is dropped.
    const staleSession = book.applySnapshot("shop-a", {
      sessionSeq: 1,
      readSeq: 99,
      open: [openA],
      recent: [],
    });
    expect(staleSession.applied).toBe(false);

    // Even a higher readSeq listing that erroneously echoes req-1@1 open cannot resurrect it once settled.
    const echoOpen = book.applySnapshot("shop-a", {
      sessionSeq: 2,
      readSeq: 6,
      open: [openA],
      recent: [],
    });
    expect(echoOpen.applied).toBe(true);
    expect(echoOpen.open).toEqual([]);

    // A genuinely new revision (rev 2) IS shown as a new open ask.
    const openRev2 = makeApproval({ id: "req-1", revision: 2 });
    const revised = book.applySnapshot("shop-a", {
      sessionSeq: 2,
      readSeq: 7,
      open: [openRev2],
      recent: [],
    });
    expect(revised.applied).toBe(true);
    expect(revised.open.map((a) => a.record.request.revision)).toEqual([2]);
  });

  it("updates desktop Needs you, originating task status, and Activity history strictly once with zero duplicate action", () => {
    const book = createApprovalSyncBook();
    const openA = makeApproval({ id: "req-9", taskId: "task-9", revision: 1, text: "Reply with secret sk-1234567890abcdefghij" });
    book.applySnapshot("shop-a", { sessionSeq: 1, readSeq: 1, open: [openA], recent: [] });

    const settledA = makeApproval({ id: "req-9", taskId: "task-9", revision: 1, status: "decided", text: "Reply with secret sk-1234567890abcdefghij" });
    const first = reconcilePhoneToDesktopOutcome({
      book,
      shopId: "shop-a",
      approval: settledA,
      seenRevision: 1,
      chatKey: "nam",
      decidedVia: "phone",
      ctx: baseCtx(),
      memberName: "Nam",
      actionState: "confirmed",
    });

    expect(first.applied).toBe(true);
    expect(first.duplicateBlocked).toBe(false);
    expect(first.needsUpdate).toEqual({
      removeAskKey: scopedApprovalKey("shop-a", "req-9", 1),
      openRemaining: 0,
    });
    expect(first.taskStatus).toMatchObject({
      taskId: "task-9",
      chatKey: "nam",
      stage: "sent",
      decidedVia: "phone",
    });
    expect(first.taskStatus?.closing.reason).toBe("resolved");
    expect(first.taskStatus?.closing.via).toBe("phone");
    expect(first.historyEmitted).toBe(true);
    expect(first.activityEvent).not.toBeNull();
    expect(first.activityEvent!.job).toBe("task-9");
    expect(first.activityEvent!.status).toBe("sent");
    expect(first.activityEvent!.text?.private).toBe(true);
    // Secret tokens in message text are masked before reaching Activity history.
    expect(first.activityEvent!.text?.body).not.toContain("sk-1234567890abcdefghij");

    // Second reconciliation of the same phone decision emits NO second Activity row and blocks duplicate side effects.
    const second = reconcilePhoneToDesktopOutcome({
      book,
      shopId: "shop-a",
      approval: settledA,
      seenRevision: 1,
      chatKey: "nam",
      decidedVia: "phone",
      ctx: baseCtx(),
      memberName: "Nam",
      actionState: "confirmed",
    });
    expect(second.applied).toBe(false);
    expect(second.duplicateBlocked).toBe(true);
    expect(second.historyEmitted).toBe(false);
    expect(second.activityEvent).toBeNull();
  });

  it("enforces bounded shop/record/history caps and wipes default book on deliberate sign-out (onDraftGen)", () => {
    const book = createApprovalSyncBook();
    for (let i = 0; i < MAX_SYNC_SHOPS + 5; i += 1) {
      book.applySnapshot(`shop-${i}`, { sessionSeq: 1, readSeq: 1, open: [makeApproval({ id: `req-${i}` })], recent: [] });
    }
    expect(book.shopCount()).toBeLessThanOrEqual(MAX_SYNC_SHOPS);

    const manyOpen = Array.from({ length: MAX_SYNC_RECORDS_PER_SHOP + 10 }, (_, i) => makeApproval({ id: `r-${i}` }));
    book.applySnapshot("shop-cap", { sessionSeq: 1, readSeq: 1, open: manyOpen, recent: [] });
    expect(book.openCount("shop-cap")).toBeLessThanOrEqual(MAX_SYNC_RECORDS_PER_SHOP);

    for (let i = 0; i < MAX_HISTORY_LEDGER_PER_SHOP + 10; i += 1) {
      reconcilePhoneToDesktopOutcome({
        book,
        shopId: "shop-cap",
        approval: makeApproval({ id: `h-${i}`, status: "decided" }),
        seenRevision: 1,
        chatKey: "nam",
        decidedVia: "phone",
        ctx: baseCtx(),
      });
    }
    expect(book.historyCount("shop-cap")).toBeLessThanOrEqual(MAX_HISTORY_LEDGER_PER_SHOP);

    // Deliberate sign-out clears the shared default book completely.
    defaultApprovalSyncBook.applySnapshot("shop-live", { sessionSeq: 1, readSeq: 1, open: [makeApproval({ id: "req-live" })], recent: [] });
    expect(defaultApprovalSyncBook.shopCount()).toBe(1);
    raiseDraftGen();
    announceDraftGen();
    expect(defaultApprovalSyncBook.shopCount()).toBe(0);
  });

  it("localizes phone approval history status across all supported desktop locales (en, ja, ko, zh)", () => {
    try {
      for (const lang of ["en", "ja", "ko", "zh"] as const) {
        setLang(lang);
        const book = createApprovalSyncBook();
        const settled = makeApproval({ id: `req-${lang}`, taskId: `task-${lang}`, revision: 1, status: "decided" });
        const result = reconcilePhoneToDesktopOutcome({
          book,
          shopId: "shop-a",
          approval: settled,
          seenRevision: 1,
          chatKey: "nam",
          decidedVia: "phone",
          ctx: baseCtx(),
          actionState: "confirmed",
        });
        expect(result.historyEmitted, lang).toBe(true);
        expect(result.activityEvent?.approval, lang).toBe(t("card.answeredOnPhone"));
      }
    } finally {
      setLang("en");
    }
  });

  it("preserves phone reconciliation across the first lagging snapshot, keeps newer open revisions, and never labels timeout/cancelled as answered on phone (#207)", () => {
    // Case 1: phone decision reconciles BEFORE the first snapshot arrives (sessionSeq: 1).
    const book = createApprovalSyncBook();
    const openRev1 = makeApproval({ id: "req-lag", taskId: "task-lag", revision: 1 });
    const settledRev1 = makeApproval({ id: "req-lag", taskId: "task-lag", revision: 1, status: "decided" });

    const reconciledFirst = reconcilePhoneToDesktopOutcome({
      book,
      shopId: "shop-a",
      approval: settledRev1,
      seenRevision: 1,
      chatKey: "nam",
      decidedVia: "phone",
      ctx: baseCtx(),
      actionState: "confirmed",
    });
    expect(reconciledFirst.applied).toBe(true);
    expect(reconciledFirst.historyEmitted).toBe(true);

    // First lagging snapshot arrives with sessionSeq: 1 echoing req-lag@1 as open: must adopt sessionSeq without wiping settled/history.
    const snap = book.applySnapshot("shop-a", {
      sessionSeq: 1,
      readSeq: 1,
      open: [openRev1],
      recent: [],
    });
    expect(snap.applied).toBe(true);
    expect(snap.open).toEqual([]);
    expect(book.isSettled("shop-a", "req-lag", 1)).toBe(true);

    // Re-reconciling must still be blocked as duplicate with zero second ActivityEvent.
    const dupAfterSnap = reconcilePhoneToDesktopOutcome({
      book,
      shopId: "shop-a",
      approval: settledRev1,
      seenRevision: 1,
      chatKey: "nam",
      decidedVia: "phone",
      ctx: baseCtx(),
      actionState: "confirmed",
    });
    expect(dupAfterSnap.duplicateBlocked).toBe(true);
    expect(dupAfterSnap.historyEmitted).toBe(false);
    expect(dupAfterSnap.activityEvent).toBeNull();

    // Case 2: reconciling a superseded rev 1 must NOT delete an already-open rev 2 from the book.
    const openRev2 = makeApproval({ id: "req-rev", taskId: "task-rev", revision: 2 });
    const supersededRev1 = makeApproval({
      id: "req-rev",
      taskId: "task-rev",
      revision: 1,
      status: "withdrawn",
      standing: { state: "superseded", reason: "withdrawn" },
    });
    book.applySnapshot("shop-a", { sessionSeq: 1, readSeq: 2, open: [openRev2], recent: [] });
    expect(book.openCount("shop-a")).toBe(1);
    const supersededOutcome = reconcilePhoneToDesktopOutcome({
      book,
      shopId: "shop-a",
      approval: supersededRev1,
      seenRevision: 1,
      chatKey: "nam",
      decidedVia: "phone",
      ctx: baseCtx(),
    });
    expect(supersededOutcome.applied).toBe(true);
    expect(book.openCount("shop-a")).toBe(1);
    expect(supersededOutcome.needsUpdate?.openRemaining).toBe(1);
    // Case 3a: cancelled/superseded must NOT carry via: "phone" or "Answered on your phone".
    expect(supersededOutcome.taskStatus?.closing.reason).toBe("cancelled");
    expect(supersededOutcome.taskStatus?.closing.via).toBeUndefined();
    expect(supersededOutcome.activityEvent?.approval).not.toBe(t("card.answeredOnPhone"));
    expect(supersededOutcome.activityEvent?.approval).toBe(supersededOutcome.taskStatus?.closing.note);

    // Case 3b: expired/timeout must NOT carry via: "phone" or "Answered on your phone".
    const expiredAsk = makeApproval({
      id: "req-exp",
      taskId: "task-exp",
      revision: 1,
      status: "expired",
      standing: { state: "expired", reason: "expired", expiredAt: T0 + 30_000 },
    });
    const expiredOutcome = reconcilePhoneToDesktopOutcome({
      book,
      shopId: "shop-a",
      approval: expiredAsk,
      seenRevision: 1,
      chatKey: "nam",
      decidedVia: "phone",
      ctx: baseCtx(),
    });
    expect(expiredOutcome.applied).toBe(true);
    expect(expiredOutcome.taskStatus?.closing.reason).toBe("timeout");
    expect(expiredOutcome.taskStatus?.closing.via).toBeUndefined();
    expect(expiredOutcome.activityEvent?.approval).not.toBe(t("card.answeredOnPhone"));
    expect(expiredOutcome.activityEvent?.approval).toBe(expiredOutcome.taskStatus?.closing.note);
  });
});
