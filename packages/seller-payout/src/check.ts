// Satang-exact verification and cross-file deduplication for marketplace payout rows.
// An order that fails the arithmetic check by even one satang, or has conflicting rows
// inside a single file, is never adjusted and stays out of verified totals and profit.

import {
  isFeeKind,
  isMarketplace,
  isNonNegativeSatang,
  isPriceBasedFeeKind,
  isSignedSatang,
  isValidPaidAt,
  orderKey,
  toSafeSatang,
  type FeeLine,
  type OrderKey,
  type PaidOrder,
  type PayoutFile,
} from "./types";

/** Result of checking one `PaidOrder` against the satang-exact payout identity. */
export type OrderCheckResult =
  | {
      readonly ok: true;
      readonly order: PaidOrder;
      readonly key: OrderKey;
      readonly netFeesSatang: number;
      readonly priceBasedFeesSatang: number;
      readonly fixedFeesSatang: number;
      readonly chargedFeesSatang: number;
      readonly creditedFeesSatang: number;
      readonly expectedPaidOutSatang: number;
      readonly differenceSatang: 0;
    }
  | {
      readonly ok: false;
      readonly reason: "mismatch" | "invalid_order";
      readonly order: PaidOrder;
      readonly key: OrderKey | null;
      readonly netFeesSatang: number | null;
      /** Null when the row itself failed field validation so no expected total exists. */
      readonly expectedPaidOutSatang: number | null;
      /** File's reported paid-out amount, or null if not a safe integer. */
      readonly paidOutSatang: number | null;
      /** `paidOutSatang - expectedPaidOutSatang`, or null on invalid fields or overflow. */
      readonly differenceSatang: number | null;
      /** Short machine-readable detail for diagnostics when `reason === "invalid_order"`. */
      readonly invalidField?: string;
    };

/** One occurrence of an order inside a specific imported payout file. */
export interface OrderOccurrence {
  readonly fileId: string;
  readonly fileName: string;
  readonly importedAt: number;
  readonly effectiveAt: number;
  readonly order: PaidOrder;
}

/** Record of an order appearing more than once across payout files. */
export interface RepeatedOrder {
  readonly key: OrderKey;
  /** True when at least two occurrences carry different financial amounts, dates, or fees. */
  readonly differs: boolean;
  /** The chosen occurrence (from the newer file). */
  readonly selected: OrderOccurrence;
  /** Every occurrence in newest-first order so the UI can show all versions when they differ. */
  readonly versions: readonly OrderOccurrence[];
}

export interface DeduplicationResult {
  /** Active occurrences after collapsing repeats across files (one per `(marketplace, orderId)`). */
  readonly active: readonly OrderOccurrence[];
  /** Invalid occurrences whose marketplace or orderId cannot be keyed at all. */
  readonly unkeyed: readonly OrderOccurrence[];
  /** Conflicting rows for the same `(marketplace, orderId)` inside one file; refused fail-closed. */
  readonly sameFileConflicts: readonly OrderOccurrence[];
  /**
   * Differing cross-file repeats where at least one copy had its payout inferred without an
   * explicit per-order payout column (e.g. a later fee-only ledger file); refused fail-closed
   * so a partial fee-only file never replaces a complete earlier sale in verified totals.
   */
  readonly inferredCrossFileConflicts: readonly OrderOccurrence[];
  /** Every order that appeared more than once across files (or identically within one file). */
  readonly repeated: readonly RepeatedOrder[];
}

function validateOrderShape(order: PaidOrder): string | null {
  if (typeof order !== "object" || order === null) return "order";
  if (!isMarketplace(order.marketplace)) return "marketplace";
  if (typeof order.orderId !== "string" || order.orderId.trim() === "") return "orderId";
  if (!isValidPaidAt(order.paidAt)) return "paidAt";
  if (!isNonNegativeSatang(order.grossSatang)) return "grossSatang";
  if (!isNonNegativeSatang(order.sellerDiscountSatang)) return "sellerDiscountSatang";
  if (order.sellerDiscountSatang > order.grossSatang) return "sellerDiscountSatang";
  if (!isNonNegativeSatang(order.refundSatang)) return "refundSatang";
  if (!isNonNegativeSatang(order.platformSupportSatang)) return "platformSupportSatang";
  if (!isNonNegativeSatang(order.buyerShippingSatang)) return "buyerShippingSatang";
  if (!isSignedSatang(order.paidOutSatang)) return "paidOutSatang";
  if (!Array.isArray(order.fees)) return "fees";
  for (const fee of order.fees) {
    if (typeof fee !== "object" || fee === null) return "fees";
    if (!isFeeKind(fee.kind)) return "fees.kind";
    if (typeof fee.label !== "string") return "fees.label";
    if (!isNonNegativeSatang(fee.satang)) return "fees.satang";
    if (typeof fee.credit !== "boolean") return "fees.credit";
  }
  return null;
}

/**
 * Verify one `PaidOrder` to the exact satang:
 * `gross - sellerDiscount - refund + platformSupport + buyerShipping - netFees === paidOut`.
 * Credits (`credit: true`) reduce `netFees` (increasing expected payout).
 * Never mutates or adjusts `order`.
 */
export function checkPaidOrder(order: PaidOrder): OrderCheckResult {
  const invalidField = validateOrderShape(order);
  if (invalidField !== null) {
    const key =
      typeof order === "object" &&
      order !== null &&
      isMarketplace(order.marketplace) &&
      typeof order.orderId === "string" &&
      order.orderId.trim() !== ""
        ? orderKey(order.marketplace, order.orderId)
        : null;
    const paidOutSatang =
      typeof order === "object" && order !== null && isSignedSatang(order.paidOutSatang)
        ? order.paidOutSatang
        : null;
    return {
      ok: false,
      reason: "invalid_order",
      order,
      key,
      netFeesSatang: null,
      expectedPaidOutSatang: null,
      paidOutSatang,
      differenceSatang: null,
      invalidField,
    };
  }

  let netFees = 0n;
  let priceBasedFees = 0n;
  let fixedFees = 0n;
  let chargedFees = 0n;
  let creditedFees = 0n;

  for (const fee of order.fees) {
    const amt = BigInt(fee.satang);
    const signed = fee.credit ? -amt : amt;
    netFees += signed;
    if (isPriceBasedFeeKind(fee.kind)) {
      priceBasedFees += signed;
    } else {
      fixedFees += signed;
    }
    if (fee.credit) {
      creditedFees += amt;
    } else {
      chargedFees += amt;
    }
  }

  const expected =
    BigInt(order.grossSatang) -
    BigInt(order.sellerDiscountSatang) -
    BigInt(order.refundSatang) +
    BigInt(order.platformSupportSatang) +
    BigInt(order.buyerShippingSatang) -
    netFees;

  const actual = BigInt(order.paidOutSatang);
  const diff = actual - expected;
  const key = orderKey(order.marketplace, order.orderId);

  try {
    const netFeesSatang = toSafeSatang(netFees, "netFeesSatang");
    const expectedSatang = toSafeSatang(expected, "expectedPaidOutSatang");
    const differenceSatang = toSafeSatang(diff, "differenceSatang");
    if (diff !== 0n) {
      return {
        ok: false,
        reason: "mismatch",
        order,
        key,
        netFeesSatang,
        expectedPaidOutSatang: expectedSatang,
        paidOutSatang: order.paidOutSatang,
        differenceSatang,
      };
    }
    return {
      ok: true,
      order,
      key,
      netFeesSatang,
      priceBasedFeesSatang: toSafeSatang(priceBasedFees, "priceBasedFeesSatang"),
      fixedFeesSatang: toSafeSatang(fixedFees, "fixedFeesSatang"),
      chargedFeesSatang: toSafeSatang(chargedFees, "chargedFeesSatang"),
      creditedFeesSatang: toSafeSatang(creditedFees, "creditedFeesSatang"),
      expectedPaidOutSatang: expectedSatang,
      differenceSatang: 0,
    };
  } catch {
    return {
      ok: false,
      reason: "invalid_order",
      order,
      key,
      netFeesSatang: null,
      expectedPaidOutSatang: null,
      paidOutSatang: order.paidOutSatang,
      differenceSatang: null,
      invalidField: "overflow",
    };
  }
}

function feeSortKey(fee: FeeLine): string {
  return `${fee.kind}\0${fee.label.trim()}\0${fee.credit ? "1" : "0"}\0${fee.satang}`;
}

/**
 * Determine whether two `PaidOrder` records carry identical financial values.
 * Fee ordering differences alone do not make two files disagree, while any change in
 * fee kind, label, direction, amount, paidAt, or top-level satang field does.
 */
export function paidOrdersEqual(a: PaidOrder, b: PaidOrder): boolean {
  if (validateOrderShape(a) !== null || validateOrderShape(b) !== null) {
    return false;
  }
  if (
    a.marketplace !== b.marketplace ||
    a.orderId.trim() !== b.orderId.trim() ||
    a.paidAt !== b.paidAt ||
    a.grossSatang !== b.grossSatang ||
    a.sellerDiscountSatang !== b.sellerDiscountSatang ||
    a.refundSatang !== b.refundSatang ||
    a.platformSupportSatang !== b.platformSupportSatang ||
    a.buyerShippingSatang !== b.buyerShippingSatang ||
    a.paidOutSatang !== b.paidOutSatang ||
    a.fees.length !== b.fees.length
  ) {
    return false;
  }
  const aFees = a.fees.map(feeSortKey).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  const bFees = b.fees.map(feeSortKey).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  for (let i = 0; i < aFees.length; i++) {
    if (aFees[i] !== bFees[i]) return false;
  }
  return true;
}

interface IndexedOccurrence {
  readonly occurrence: OrderOccurrence;
  readonly fileIndex: number;
  readonly rowIndex: number;
}

function effectiveFileTime(file: PayoutFile): number {
  if (typeof file.statementAt === "number" && Number.isFinite(file.statementAt)) {
    return file.statementAt;
  }
  return Number.isFinite(file.importedAt) ? file.importedAt : -Infinity;
}

function compareNewerFirst(a: IndexedOccurrence, b: IndexedOccurrence): number {
  if (a.occurrence.effectiveAt !== b.occurrence.effectiveAt) {
    return b.occurrence.effectiveAt - a.occurrence.effectiveAt;
  }
  const aImp = Number.isFinite(a.occurrence.importedAt) ? a.occurrence.importedAt : -Infinity;
  const bImp = Number.isFinite(b.occurrence.importedAt) ? b.occurrence.importedAt : -Infinity;
  if (aImp !== bImp) return bImp - aImp;
  if (a.fileIndex !== b.fileIndex) return b.fileIndex - a.fileIndex;
  return b.rowIndex - a.rowIndex;
}

function isInferredPayout(entry: IndexedOccurrence, files: readonly PayoutFile[]): boolean {
  if (entry.occurrence.order.hasExplicitPayoutTotal === false) return true;
  if (entry.occurrence.order.hasExplicitPayoutTotal === true) return false;
  return files[entry.fileIndex]?.hasExplicitPayoutTotal === false;
}

/**
 * Collapse repeated `(marketplace, orderId)` entries across payout files so every order
 * counts once.
 *
 * - Across different files: the newer file wins (by `statementAt`, then `importedAt`, then
 *   later file index), and every version is preserved in `repeated` so differing copies
 *   can be shown side by side. If the copies differ and at least one copy had its payout
 *   inferred without an explicit per-order payout column, fail closed into
 *   `inferredCrossFileConflicts` so a later fee-only statement never replaces a complete sale.
 * - Inside the SAME file: identical repeated rows collapse once; differing rows for the
 *   same order inside one file are never allowed to overwrite each other and go to
 *   `sameFileConflicts` (fail-closed into "Does not add up").
 */
export function deduplicatePayoutFiles(files: readonly PayoutFile[]): DeduplicationResult {
  const groups = new Map<OrderKey, IndexedOccurrence[]>();
  const keyOrder: OrderKey[] = [];
  const unkeyed: OrderOccurrence[] = [];

  files.forEach((file, fileIndex) => {
    const orders = Array.isArray(file.orders) ? file.orders : [];
    const effectiveAt = effectiveFileTime(file);
    orders.forEach((order, rowIndex) => {
      const occurrence: OrderOccurrence = {
        fileId: file.fileId,
        fileName: file.fileName,
        importedAt: file.importedAt,
        effectiveAt,
        order,
      };
      if (
        typeof order !== "object" ||
        order === null ||
        !isMarketplace(order.marketplace) ||
        typeof order.orderId !== "string" ||
        order.orderId.trim() === ""
      ) {
        unkeyed.push(occurrence);
        return;
      }
      const key = orderKey(order.marketplace, order.orderId);
      const list = groups.get(key);
      if (list) {
        list.push({ occurrence, fileIndex, rowIndex });
      } else {
        keyOrder.push(key);
        groups.set(key, [{ occurrence, fileIndex, rowIndex }]);
      }
    });
  });

  const active: OrderOccurrence[] = [];
  const sameFileConflicts: OrderOccurrence[] = [];
  const inferredCrossFileConflicts: OrderOccurrence[] = [];
  const repeated: RepeatedOrder[] = [];

  for (const key of keyOrder) {
    const entries = groups.get(key)!;
    if (entries.length === 1) {
      active.push(entries[0]!.occurrence);
      continue;
    }

    // Check each file separately for conflicting rows inside the same file.
    const byFile = new Map<number, IndexedOccurrence[]>();
    for (const entry of entries) {
      const list = byFile.get(entry.fileIndex);
      if (list) list.push(entry);
      else byFile.set(entry.fileIndex, [entry]);
    }

    const sortedAll = [...entries].sort(compareNewerFirst);
    const winnerFileIndex = sortedAll[0]!.fileIndex;
    const winnerFileRows = byFile.get(winnerFileIndex)!;
    const winnerHasSameFileConflict =
      winnerFileRows.length > 1 &&
      winnerFileRows.some((row) => !paidOrdersEqual(winnerFileRows[0]!.occurrence.order, row.occurrence.order));

    if (winnerHasSameFileConflict) {
      for (const row of winnerFileRows) {
        sameFileConflicts.push(row.occurrence);
      }
      const versions = sortedAll.map((entry) => entry.occurrence);
      repeated.push({
        key,
        differs: true,
        selected: sortedAll[0]!.occurrence,
        versions,
      });
      continue;
    }

    const selected = sortedAll[0]!.occurrence;
    const versions = sortedAll.map((entry) => entry.occurrence);
    const differs = versions.some((version) => !paidOrdersEqual(selected.order, version.order));
    if (differs && sortedAll.some((entry) => isInferredPayout(entry, files))) {
      for (const entry of sortedAll) {
        inferredCrossFileConflicts.push(entry.occurrence);
      }
      repeated.push({ key, differs: true, selected, versions });
      continue;
    }
    active.push(selected);
    repeated.push({ key, differs, selected, versions });
  }

  return { active, unkeyed, sameFileConflicts, inferredCrossFileConflicts, repeated };
}
