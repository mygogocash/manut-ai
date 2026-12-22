// @vitest-environment jsdom
// Operation reconciliation and delivery stage separation unit tests (item #1153, UX B02).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../../app/draftScope";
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
});
