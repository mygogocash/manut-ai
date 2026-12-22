// @vitest-environment jsdom
// Operation reconciliation, delivery stage separation, Check status refresh, and NeedsPage uncertain-row unit tests (item #1153, UX B02).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../../app/draftScope";
import { setLang } from "../../i18n";
import { NeedsView, needRows } from "../../pages/NeedsPage";
import { deliveryStageOf } from "../../runtime/http/answer";
import type { ShopSnapshot } from "../../runtime/http/shop";
import { operationStatusOf } from "../../runtime/http/work";
import { blankState } from "../../state/blank";
import type { Actions, ApprovalItem, AppState } from "../../state/store";
import { checkApprovalStatus, reconcileStatusText, settleApprovalOutcome } from "./respond";
import {
  canReconcileOperation,
  clearOperationLedger,
  deriveDeliveryStage,
  getOperationRecord,
  hasUncertainOperation,
  listOperationRecords,
  MAX_OPERATIONS,
  reconcileBatch,
  reconcileLedgerOperation,
  reconcileOperation,
  recordOperation,
  type FetchedOperationStatus,
  type OperationRecord,
} from "./reconcileOp";

beforeEach(() => {
  setLang("en");
  clearOperationLedger();
  sessionStorage.clear();
});

afterEach(() => {
  clearOperationLedger();
  sessionStorage.clear();
});

describe("reconcileOp (#1153 UX B02)", () => {
  it("separates accepted, delivered, read, failed, and unknown stages without inflating read receipts", () => {
    expect(deriveDeliveryStage({ actionState: "approved" })).toBe("accepted");
    expect(deriveDeliveryStage({ actionState: "dispatching" })).toBe("accepted");
    expect(deriveDeliveryStage({ actionState: "confirmed", providerDelivered: false })).toBe("accepted");
    expect(deriveDeliveryStage({ actionState: "confirmed" })).toBe("delivered");
    expect(deriveDeliveryStage({ actionState: "confirmed", providerRead: false })).toBe("delivered");
    expect(deriveDeliveryStage({ actionState: "confirmed", providerRead: true })).toBe("read");
    expect(deriveDeliveryStage({ actionState: "failed" })).toBe("failed");
    expect(deriveDeliveryStage({ actionState: "unknown" })).toBe("unknown");
    expect(deriveDeliveryStage({ delivery: "sent" })).toBe("delivered");
    expect(deriveDeliveryStage({ delivery: "unknown" })).toBe("unknown");

    expect(canReconcileOperation("unknown")).toBe(true);
    expect(canReconcileOperation("accepted")).toBe(true);
    expect(canReconcileOperation("delivered")).toBe(false);
    expect(canReconcileOperation("read")).toBe(false);
    expect(canReconcileOperation("failed")).toBe(false);
  });

  it("reconciles lost acknowledgment on the existing operationId and converges late success monotonically to one receipt", () => {
    const initial: OperationRecord = {
      operationId: "op-may-1730",
      requestId: "op-may-1730",
      revision: 2,
      bot: "nam",
      shopId: "pilot:shop-a",
      stage: "unknown",
    };

    // Offline / null lookup keeps unknown intact (never fabricates failed or delivered).
    expect(reconcileOperation(initial, null, 1_000)).toEqual(initial);

    // Mismatched operationId is ignored so reconciliation never cross-contaminates another action.
    expect(
      reconcileOperation(initial, { operationId: "op-other", stage: "delivered", providerReceiptId: "line-999" }, 1_100),
    ).toEqual(initial);

    // Late provider confirmation converges existing operationId to delivered with its single receipt.
    const converged = reconcileOperation(
      initial,
      { operationId: "op-may-1730", stage: "delivered", providerReceiptId: "line-op-1", decidedAt: 900 },
      1_200,
    );
    expect(converged).toMatchObject({
      operationId: "op-may-1730",
      stage: "delivered",
      providerReceiptId: "line-op-1",
      decidedAt: 900,
      reconciledAt: 1_200,
    });

    // Lagging read reporting unknown or accepted never regresses delivered back down.
    const afterLag = reconcileOperation(converged, { operationId: "op-may-1730", stage: "unknown" }, 1_300);
    expect(afterLag.stage).toBe("delivered");
    expect(afterLag.providerReceiptId).toBe("line-op-1");

    // Explicit read confirmation advances delivered -> read while preserving the single receipt.
    const afterRead = reconcileOperation(converged, { operationId: "op-may-1730", stage: "read" }, 1_400);
    expect(afterRead.stage).toBe("read");
    expect(afterRead.providerReceiptId).toBe("line-op-1");
  });

  it("retains every known outcome in a mixed batch while keeping unknown items unresolved", () => {
    const batch: OperationRecord[] = [
      { operationId: "op-1", requestId: "op-1", revision: 2, bot: "nam", stage: "unknown" },
      { operationId: "op-2", requestId: "op-2", revision: 1, bot: "nam", stage: "unknown" },
      { operationId: "op-3", requestId: "op-3", revision: 1, bot: "nam", stage: "accepted" },
      { operationId: "op-4", requestId: "op-4", revision: 1, bot: "nam", stage: "unknown" },
    ];
    const updates = new Map<string, FetchedOperationStatus>([
      ["op-1", { operationId: "op-1", stage: "delivered", providerReceiptId: "line-1" }],
      ["op-2", { operationId: "op-2", stage: "failed", note: "LINE refused" }],
      // op-3 stays accepted; op-4 has no authoritative update yet -> remains unknown!
    ]);

    const result = reconcileBatch(batch, updates, 2_000);
    expect(result.records.map((r) => [r.operationId, r.stage])).toEqual([
      ["op-1", "delivered"],
      ["op-2", "failed"],
      ["op-3", "accepted"],
      ["op-4", "unknown"],
    ]);
    expect(result.counts).toEqual({ accepted: 1, delivered: 1, read: 0, failed: 1, unknown: 1 });
  });

  it("persists uncertain operations across reload within draftGen, bounds size, and clears on draftGen bump", () => {
    recordOperation({
      operationId: "op-lost",
      requestId: "op-lost",
      revision: 2,
      bot: "kami",
      shopId: "pilot:shop-a",
      stage: "unknown",
    });
    expect(hasUncertainOperation("kami", "op-lost", "pilot:shop-a")).toBe(true);

    // Reconcile existing ledger entry -> converges cleanly and clears uncertain flag.
    const settled = reconcileLedgerOperation(
      "kami",
      "op-lost",
      { operationId: "op-lost", stage: "delivered", providerReceiptId: "line-op-42" },
      "pilot:shop-a",
      3_000,
    );
    expect(settled?.stage).toBe("delivered");
    expect(settled?.providerReceiptId).toBe("line-op-42");
    expect(hasUncertainOperation("kami", "op-lost", "pilot:shop-a")).toBe(false);

    // Bounding: adding > MAX_OPERATIONS evicts oldest entries.
    for (let i = 0; i < MAX_OPERATIONS + 12; i++) {
      recordOperation({
        operationId: `op-cap-${i}`,
        requestId: `op-cap-${i}`,
        revision: 1,
        bot: "kami",
        stage: "unknown",
      });
    }
    expect(listOperationRecords()).toHaveLength(MAX_OPERATIONS);
    expect(getOperationRecord("kami", "op-cap-0")).toBeNull();
    expect(getOperationRecord("kami", `op-cap-${MAX_OPERATIONS + 11}`)).not.toBeNull();

    // Sign-out / scope change bumps draftGen and clears the ledger cleanly.
    raiseDraftGen();
    announceDraftGen();
    expect(listOperationRecords()).toHaveLength(0);
  });

  it("allows non-terminal accepted -> unknown timeout transition while still blocking terminal regressions", () => {
    const accepted: OperationRecord = {
      operationId: "op-dispatch-1",
      requestId: "op-dispatch-1",
      revision: 2,
      bot: "nam",
      stage: "accepted",
    };

    // Valid non-terminal transition: dispatching/approved -> provider timeout ("unknown").
    const timedOut = reconcileOperation(accepted, { operationId: "op-dispatch-1", stage: "unknown", note: "Provider timed out" }, 1_000);
    expect(timedOut.stage).toBe("unknown");
    expect(timedOut.note).toBe("Provider timed out");

    // Late confirmation then advances unknown -> delivered.
    const delivered = reconcileOperation(timedOut, { operationId: "op-dispatch-1", stage: "delivered", providerReceiptId: "line-42" }, 1_100);
    expect(delivered.stage).toBe("delivered");
    expect(delivered.providerReceiptId).toBe("line-42");

    // Terminal regressions remain blocked.
    expect(reconcileOperation(delivered, { operationId: "op-dispatch-1", stage: "unknown" }, 1_200).stage).toBe("delivered");
    expect(reconcileOperation(delivered, { operationId: "op-dispatch-1", stage: "accepted" }, 1_300).stage).toBe("delivered");
    expect(reconcileOperation(delivered, { operationId: "op-dispatch-1", stage: "failed" }, 1_400).stage).toBe("delivered");

    const failed = reconcileOperation(accepted, { operationId: "op-dispatch-1", stage: "failed", note: "LINE refused" }, 1_500);
    expect(failed.stage).toBe("failed");
    expect(reconcileOperation(failed, { operationId: "op-dispatch-1", stage: "unknown" }, 1_600).stage).toBe("failed");
    expect(reconcileOperation(failed, { operationId: "op-dispatch-1", stage: "accepted" }, 1_700).stage).toBe("failed");
    expect(reconcileOperation(failed, { operationId: "op-dispatch-1", stage: "delivered" }, 1_800).stage).toBe("failed");
  });

  it("checkApprovalStatus maps every stage honestly without calling selectBot or mislabeling failed/accepted as sent once", async () => {
    const makeItem = (over: Partial<ApprovalItem> = {}): ApprovalItem => ({
      kind: "approval",
      id: "approval-op-1",
      ts: 1_000,
      request_id: "op-1",
      revision: 2,
      title: "Send reply",
      command: "",
      choices: ["once", "deny"],
      ...over,
    });

    let currentItem = makeItem();
    const selectBot = vi.fn();
    const rereadAsks = vi.fn(async () => {
      // Simulate refresh mutating live store state (asynchronously observed via store.getState() after await).
      currentItem = makeItem({ resolved: "once", delivery: "failed", sendFailed: "LINE couldn't send this" });
      return true;
    });
    const fakeStore = {
      getState: () => ({ chats: { kami: { items: [currentItem] } } }) as unknown as AppState,
      actions: { rereadAsks, selectBot } as unknown as Partial<Pick<Actions, "rereadAsks" | "reloadBots">>,
    };

    recordOperation({ operationId: "op-1", requestId: "op-1", revision: 2, bot: "kami", stage: "unknown" });
    const failedRes = await checkApprovalStatus(fakeStore, "kami", currentItem);
    expect(selectBot).not.toHaveBeenCalled();
    expect(rereadAsks).toHaveBeenCalledTimes(1);
    expect(failedRes.record.stage).toBe("failed");
    expect(failedRes.text).toBe("LINE couldn't send this");
    expect(failedRes.text).not.toContain("Sent once");

    // Accepted (delivery waiting) MUST NOT claim "Confirmed on check · Sent once".
    expect(reconcileStatusText({ stage: "accepted" })).toBe("Delivery waiting");
    // Declined MUST NOT claim "Confirmed on check · Sent once".
    expect(reconcileStatusText({ stage: "failed" }, { resolved: "deny" })).toBe("Not approved");
    // Delivered / read explicitly maps to confirmed sent once.
    expect(reconcileStatusText({ stage: "delivered" })).toBe("Confirmed on check · Sent once");
    expect(reconcileStatusText({ stage: "read" })).toBe("Confirmed on check · Sent once");
    // Unknown stays honest.
    expect(reconcileStatusText({ stage: "unknown" })).toBe("Still unconfirmed. Nothing was sent again.");
  });

  it("NeedsPage renders actionable Check status on uncertain rows while blocking Review and not hiding under needs-restricted", () => {
    const item: ApprovalItem = {
      kind: "approval",
      id: "approval-op-uncertain",
      ts: 1_000,
      request_id: "op-uncertain",
      revision: 2,
      title: "Send reply to คุณเมย์",
      command: "",
      choices: ["once", "deny"],
      words: "รับของได้เวลา 17.30 น.",
    };
    recordOperation({ operationId: "op-uncertain", requestId: "op-uncertain", revision: 2, bot: "kami", stage: "unknown" });
    const base = blankState();
    const state = {
      ...base,
      botsRead: "read" as const,
      chats: { kami: { items: [item], loaded: true, openError: null } },
    } as unknown as AppState & Actions;
    const onReview = vi.fn();
    const onCheckStatus = vi.fn();
    const rows = needRows(state, 1_500_000, null, onReview, onCheckStatus);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.restricted).toBeUndefined();
    expect(rows[0]!.uncertain).toBe("Outcome unconfirmed · Check status before trying again");
    expect(rows[0]!.review).toBeUndefined();
    expect(rows[0]!.checkStatus).toBeDefined();

    const html = renderToStaticMarkup(createElement(NeedsView, { rows }));
    expect(html).toContain('data-testid="needs-check-status"');
    expect(html).toContain('data-testid="needs-uncertain-note"');
    expect(html).not.toContain('data-testid="needs-restricted"');
    expect(html).not.toContain('data-testid="needs-review"');

    rows[0]!.checkStatus!();
    expect(onCheckStatus).toHaveBeenCalledWith("kami", item);
    expect(onReview).not.toHaveBeenCalled();
  });

  it("extracts deliveryStageOf from decide answers and operationStatusOf across raw, askId, and shopAskId scopes", () => {
    expect(
      deliveryStageOf({
        kind: "ok",
        status: 200,
        json: { result: { ok: true, decision: { requestId: "act-1" } }, action: "confirmed", receipt: { delivered: true, read: false } },
      }),
    ).toEqual({ stage: "delivered", operationId: "act-1" });
    expect(
      deliveryStageOf({
        kind: "ok",
        status: 200,
        json: { result: { ok: true, decision: { requestId: "act-1" } }, action: "dispatching" },
      }),
    ).toEqual({ stage: "accepted", operationId: "act-1" });

    const snapshot = {
      viewing: "pilot:shop-a",
      tasks: [],
      approvals: [],
      schedules: [],
      attention: [],
      readAt: 1_000,
      unreadable: [],
      shops: [
        {
          shop: { id: "pilot:shop-a", name: "Shop A", owner: "Fon", role: "owner" },
          approvals: [],
          work: {
            tasks: [
              {
                id: "t-1",
                actions: [
                  {
                    id: "act-may",
                    state: "confirmed",
                    approvedAt: 900,
                    dispatchedAt: 950,
                    raw: { dispatch: { providerOperationId: "line-op-77", receipt: { delivered: true, read: false } } },
                  },
                ],
              },
            ],
          },
        },
        {
          shop: { id: "pilot:shop-b", name: "Shop B", owner: "Lek", role: "owner" },
          approvals: [],
          work: {
            tasks: [
              {
                id: "t-2",
                actions: [{ id: "act-may", state: "failed", approvedAt: 800, dispatchedAt: 810, raw: {} }],
              },
            ],
          },
        },
      ],
    } as unknown as ShopSnapshot;

    // Shop-scoped askId matches ONLY its own shop (no cross-shop leakage).
    expect(operationStatusOf(snapshot, "pilot%3Ashop-a/act-may@2")).toEqual({
      operationId: "pilot%3Ashop-a/act-may@2",
      stage: "delivered",
      providerReceiptId: "line-op-77",
      decidedAt: 950,
    });
    expect(operationStatusOf(snapshot, "pilot%3Ashop-b/act-may@1")).toEqual({
      operationId: "pilot%3Ashop-b/act-may@1",
      stage: "failed",
      decidedAt: 810,
    });
    expect(operationStatusOf(snapshot, "act-may@2")).toEqual({
      operationId: "act-may@2",
      stage: "delivered",
      providerReceiptId: "line-op-77",
      decidedAt: 950,
    });
  });

  it("gates uncertain re-dispatch strictly to post-RECONCILE_MS window retries and ignores bare non-window storage", async () => {
    const item: ApprovalItem = {
      kind: "approval",
      id: "approval-op-gate",
      ts: 1_000,
      request_id: "op-gate",
      revision: 1,
      title: "Run tests",
      command: "pnpm test",
      choices: ["once", "deny"],
    };
    const calls: unknown[][] = [];
    let mode: "unknown" | "ok" = "unknown";
    const state = {
      chats: { buddy: { items: [item] as ApprovalItem[] } },
      lastError: null as string | null,
      shops: { current: "shop-a" },
    };
    const store = {
      getState: () => state,
      actions: {
        respondApproval: async (...args: unknown[]) => {
          calls.push(args);
          if (mode === "unknown") {
            state.lastError = "No reply";
            return { ok: false as const, code: "unknown" };
          }
          state.chats.buddy.items = [{ ...item, resolved: args[1] as ApprovalItem["resolved"] }];
          return { ok: true as const };
        },
      },
    } as never;

    // First attempt loses ack -> recorded as unknown.
    expect(await settleApprovalOutcome(store, "buddy", item, "once", undefined, { from: "window" })).toMatchObject({ kind: "unknown" });
    expect(calls).toHaveLength(1);

    // Card retry (even with afterWindowReconcile) and raw window retry without afterWindowReconcile stay blocked.
    mode = "ok";
    expect(
      await settleApprovalOutcome(store, "buddy", item, "once", undefined, { from: "card", afterWindowReconcile: true }),
    ).toMatchObject({ kind: "unknown" });
    expect(await settleApprovalOutcome(store, "buddy", item, "once", undefined, { from: "window" })).toMatchObject({ kind: "unknown" });
    expect(calls).toHaveLength(1);

    // Explicit second-window retry after laneOwner reconciliation succeeds and clears uncertain state.
    expect(
      await settleApprovalOutcome(store, "buddy", item, "deny", undefined, { from: "window", afterWindowReconcile: true }),
    ).toEqual({ kind: "accepted", choice: "deny" });
    expect(calls).toHaveLength(2);
    expect(hasUncertainOperation("buddy", "op-gate", undefined, (store as { actions: object }).actions, 1)).toBe(false);
  });
});
