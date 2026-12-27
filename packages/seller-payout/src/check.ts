// Satang-exact verification and cross-file deduplication for marketplace payout rows.
// An order that fails the arithmetic check by even one satang is never adjusted and is
// kept out of verified totals and profit.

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
  readonly order: PaidOrder;
}

/** Record of an order appearing more than once across (or within) payout files. */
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
  /** Active occurrences after collapsing repeats (one per `(marketplace, orderId)`). */
  readonly active: readonly OrderOccurrence[];
  /** Invalid occurrences whose marketplace or orderId cannot be keyed at all. */
  readonly unkeyed: readonly OrderOccurrence[];
  /** Every order that appeared more than once, flagging whether the copies differed. */
  readonly repeated: readonly RepeatedOrder[];
}

function validateOrderShape(order: PaidOrder): string | null {
  if (typeof order !== "object" || order === null) return "order";
  if (!isMarketplace(order.marketplace)) return "marketplace";
  if (typeof order.orderId !== "string" || order.orderId.trim() === "") return "orderId";
  if (!isValidPaidAt(order.paidAt)) return "paidAt";
  if (!isNonNegativeSatang(order.grossSatang)) return "grossSatang";
  if (!isNonNegativeSatang(order.sellerDiscountSatang)) return "sellerDiscountSatang";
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
    const expectedSatang = toSafeSatang(expected, "expectedPaidOutSatang");
    const differenceSatang = toSafeSatang(diff, "differenceSatang");
    if (diff !== 0n) {
      return {
        ok: false,
        reason: "mismatch",
        order,
        key,
        expectedPaidOutSatang: expectedSatang,
        paidOutSatang: order.paidOutSatang,
        differenceSatang,
      };
    }
    return {
      ok: true,
      order,
      key,
      netFeesSatang: toSafeSatang(netFees, "netFeesSatang"),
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

function compareNewerFirst(a: IndexedOccurrence, b: IndexedOccurrence): number {
  const aTime = Number.isFinite(a.occurrence.importedAt) ? a.occurrence.importedAt : -Infinity;
  const bTime = Number.isFinite(b.occurrence.importedAt) ? b.occurrence.importedAt : -Infinity;
  if (aTime !== bTime) return bTime - aTime;
  if (a.fileIndex !== b.fileIndex) return b.fileIndex - a.fileIndex;
  return b.rowIndex - a.rowIndex;
}

/**
 * Collapse repeated `(marketplace, orderId)` entries across payout files so every order
 * counts once. When multiple copies exist, the newer file wins (by `importedAt`, then
 * later file/row order), and every version is preserved in `repeated` so differing copies
 * can be displayed side by side.
 */
export function deduplicatePayoutFiles(files: readonly PayoutFile[]): DeduplicationResult {
  const groups = new Map<OrderKey, IndexedOccurrence[]>();
  const keyOrder: OrderKey[] = [];
  const unkeyed: OrderOccurrence[] = [];

  files.forEach((file, fileIndex) => {
    const orders = Array.isArray(file.orders) ? file.orders : [];
    orders.forEach((order, rowIndex) => {
      const occurrence: OrderOccurrence = {
        fileId: file.fileId,
        fileName: file.fileName,
        importedAt: file.importedAt,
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
  const repeated: RepeatedOrder[] = [];

  for (const key of keyOrder) {
    const entries = groups.get(key)!;
    if (entries.length === 1) {
      active.push(entries[0]!.occurrence);
      continue;
    }
    const sorted = [...entries].sort(compareNewerFirst);
    const selected = sorted[0]!.occurrence;
    active.push(selected);
    const versions = sorted.map((entry) => entry.occurrence);
    const differs = versions.some((version) => !paidOrdersEqual(selected.order, version.order));
    repeated.push({ key, differs, selected, versions });
  }

  return { active, unkeyed, repeated };
}
