// Full reconciliation across payout files, order lines, and owner-entered product costs.
// Verified totals, fee breakdowns, and per-product profits strictly exclude any order that
// fails the satang check ("Does not add up").

import {
  allocateOrderLines,
  validateOrderLine,
  type AllocatedOrderLine,
} from "./allocate";
import {
  checkPaidOrder,
  deduplicatePayoutFiles,
  type OrderCheckResult,
  type OrderOccurrence,
  type RepeatedOrder,
} from "./check";
import {
  isNonNegativeSatang,
  orderKey,
  toSafeSatang,
  type FeeKind,
  type Marketplace,
  type OrderKey,
  type OrderLine,
  type PaidOrder,
  type PayoutFile,
  type ProductCost,
} from "./types";

/** One verified order with its source file metadata and computed fee totals. */
export interface VerifiedOrder {
  readonly key: OrderKey;
  readonly fileId: string;
  readonly fileName: string;
  readonly importedAt: number;
  readonly order: PaidOrder;
  readonly netFeesSatang: number;
  readonly priceBasedFeesSatang: number;
  readonly fixedFeesSatang: number;
  readonly chargedFeesSatang: number;
  readonly creditedFeesSatang: number;
}

/** One order that failed the satang check or carried invalid fields. Never adjusted. */
export interface MismatchedOrder {
  readonly key: OrderKey | null;
  readonly fileId: string;
  readonly fileName: string;
  readonly importedAt: number;
  readonly reason: "mismatch" | "invalid_order";
  readonly order: PaidOrder;
  readonly expectedPaidOutSatang: number | null;
  readonly paidOutSatang: number | null;
  readonly differenceSatang: number | null;
  readonly invalidField?: string;
}

/** Aggregate verified money summary across all orders that passed the satang check. */
export interface PayoutSummary {
  readonly orderCount: number;
  readonly grossSatang: number;
  readonly sellerDiscountSatang: number;
  readonly refundSatang: number;
  readonly platformSupportSatang: number;
  readonly buyerShippingSatang: number;
  readonly netFeesSatang: number;
  readonly chargedFeesSatang: number;
  readonly creditedFeesSatang: number;
  readonly paidOutSatang: number;
}

/**
 * One row of the fee breakdown, ordered largest `netSatang` first.
 * Known fee kinds aggregate by `kind` (`label: null`, with all seen file names in `labels`).
 * Unknown fees (`kind: "other"`) keep their own row per distinct file `label`, never dropped.
 */
export interface FeeBreakdownRow {
  readonly kind: FeeKind;
  /** Present for `kind === "other"` (the fee's own name from the file); null for known kinds. */
  readonly label: string | null;
  /** All distinct file labels that contributed to this row. */
  readonly labels: readonly string[];
  readonly chargedSatang: number;
  readonly creditedSatang: number;
  /** `chargedSatang - creditedSatang` (positive means taken from the seller). */
  readonly netSatang: number;
  /** Distinct verified order keys that carried this fee, so clicking opens the backing orders. */
  readonly orderKeys: readonly OrderKey[];
}

/** Whether product cost + packing cost were provided for a product. */
export type ProductCostStatus = "set" | "cost_not_set";

/** Per-product financial summary built from verified orders matched to order lines. */
export interface ProductProfitRow {
  readonly sku: string;
  readonly productName: string;
  readonly marketplaces: readonly Marketplace[];
  readonly orderKeys: readonly OrderKey[];
  readonly orderCount: number;
  readonly unitCount: number;
  readonly grossSatang: number;
  readonly sellerDiscountSatang: number;
  readonly priceAfterDiscountSatang: number;
  readonly allocatedFeesSatang: number;
  readonly allocatedPriceBasedFeesSatang: number;
  readonly allocatedFixedFeesSatang: number;
  /** Money left after marketplace fees, discounts, and refunds (before product/packing cost). */
  readonly afterFeesSatang: number;
  readonly costStatus: ProductCostStatus;
  readonly unitProductCostSatang: number | null;
  readonly unitPackingCostSatang: number | null;
  readonly totalCostSatang: number | null;
  /** Null when `costStatus === "cost_not_set"`; missing cost is never treated as zero. */
  readonly profitSatang: number | null;
  /** True when `profitSatang < 0`, or when cost is unset and even `afterFeesSatang < 0`. */
  readonly isLosingMoney: boolean;
  readonly lossBasis: "profit" | "after_fees" | null;
}

/** Invalid order line refused during product allocation. */
export interface InvalidOrderLine {
  readonly line: OrderLine;
  readonly invalidField: string;
}

export interface ReconcileInput {
  /** Payout files to reconcile. Takes precedence over `orders` when provided. */
  readonly files?: readonly PayoutFile[];
  /** Convenience single-batch input when callers do not have multiple files. */
  readonly orders?: readonly PaidOrder[];
  /** Order lines from marketplace order files, required for per-product profit. */
  readonly orderLines?: readonly OrderLine[];
  /** Owner-entered per-unit costs keyed by `sku` (never defaulted to zero). */
  readonly costs?: Readonly<Record<string, ProductCost>>;
}

export interface ReconcileResult {
  readonly summary: PayoutSummary;
  readonly verifiedOrders: readonly VerifiedOrder[];
  readonly doesNotAddUp: readonly MismatchedOrder[];
  readonly repeatedOrders: readonly RepeatedOrder[];
  readonly conflictingRepeats: readonly RepeatedOrder[];
  /** Sorted by `netSatang` descending (largest taken from the seller first). */
  readonly feesByKind: readonly FeeBreakdownRow[];
  /** Subset of `feesByKind` with `kind === "other"`, preserved under the file's own name. */
  readonly unknownFees: readonly FeeBreakdownRow[];
  readonly hasOrderLines: boolean;
  readonly products: readonly ProductProfitRow[];
  /** Products losing money, sorted worst loss first. */
  readonly losingProducts: readonly ProductProfitRow[];
  /** Verified order keys that had no matching order lines. */
  readonly unmatchedOrderKeys: readonly OrderKey[];
  /** Order lines rejected due to invalid fields (and the order excluded from product profit). */
  readonly invalidOrderLines: readonly InvalidOrderLine[];
  /** Allocated line items per verified order key, reused by suggested-price calculations. */
  readonly allocatedLinesByOrder: ReadonlyMap<OrderKey, readonly AllocatedOrderLine[]>;
}

function buildInputFiles(input: ReconcileInput): readonly PayoutFile[] {
  if (input.files !== undefined) return input.files;
  if (input.orders !== undefined) {
    return [{ fileId: "single", fileName: "single", importedAt: 0, orders: input.orders }];
  }
  return [];
}

function resolveValidCost(cost: ProductCost | undefined): { product: number; packing: number } | null {
  if (!cost) return null;
  if (!isNonNegativeSatang(cost.productCostSatang)) return null;
  if (!isNonNegativeSatang(cost.packingCostSatang)) return null;
  return { product: cost.productCostSatang, packing: cost.packingCostSatang };
}

/**
 * Reconcile marketplace payout files, optional order lines, and optional owner costs.
 *
 * - Deduplicates repeated `(marketplace, orderId)` entries, choosing the newer file and
 *   recording both versions when they differ.
 * - Verifies every order to the exact satang; failures go to `doesNotAddUp` and stay out
 *   of verified totals, fees, and profit.
 * - Keeps unknown fees (`kind: "other"`) under their exact file name, never dropped.
 * - Allocates order fees across order lines by selling price with largest-remainder so
 *   per-product numbers add up to the exact satang.
 * - Never treats missing product or packing costs as zero.
 */
export function reconcilePayouts(input: ReconcileInput): ReconcileResult {
  const files = buildInputFiles(input);
  const { active, unkeyed, repeated } = deduplicatePayoutFiles(files);

  const verifiedOrders: VerifiedOrder[] = [];
  const verifiedChecks: Array<{ checked: Extract<OrderCheckResult, { ok: true }>; occ: OrderOccurrence }> = [];
  const doesNotAddUp: MismatchedOrder[] = [];

  const handleOccurrence = (occ: OrderOccurrence): void => {
    const checked = checkPaidOrder(occ.order);
    if (!checked.ok) {
      doesNotAddUp.push({
        key: checked.key,
        fileId: occ.fileId,
        fileName: occ.fileName,
        importedAt: occ.importedAt,
        reason: checked.reason,
        order: checked.order,
        expectedPaidOutSatang: checked.expectedPaidOutSatang,
        paidOutSatang: checked.paidOutSatang,
        differenceSatang: checked.differenceSatang,
        ...(checked.invalidField !== undefined ? { invalidField: checked.invalidField } : {}),
      });
      return;
    }
    verifiedChecks.push({ checked, occ });
    verifiedOrders.push({
      key: checked.key,
      fileId: occ.fileId,
      fileName: occ.fileName,
      importedAt: occ.importedAt,
      order: checked.order,
      netFeesSatang: checked.netFeesSatang,
      priceBasedFeesSatang: checked.priceBasedFeesSatang,
      fixedFeesSatang: checked.fixedFeesSatang,
      chargedFeesSatang: checked.chargedFeesSatang,
      creditedFeesSatang: checked.creditedFeesSatang,
    });
  };

  for (const occ of active) handleOccurrence(occ);
  for (const occ of unkeyed) handleOccurrence(occ);

  // Aggregate verified money totals in BigInt so large months never lose precision.
  let gross = 0n;
  let sellerDiscount = 0n;
  let refund = 0n;
  let platformSupport = 0n;
  let buyerShipping = 0n;
  let netFees = 0n;
  let chargedFees = 0n;
  let creditedFees = 0n;
  let paidOut = 0n;

  interface FeeBucket {
    kind: FeeKind;
    label: string | null;
    labels: Set<string>;
    charged: bigint;
    credited: bigint;
    orderKeys: Set<OrderKey>;
  }
  const feeBuckets = new Map<string, FeeBucket>();

  for (const item of verifiedOrders) {
    const o = item.order;
    gross += BigInt(o.grossSatang);
    sellerDiscount += BigInt(o.sellerDiscountSatang);
    refund += BigInt(o.refundSatang);
    platformSupport += BigInt(o.platformSupportSatang);
    buyerShipping += BigInt(o.buyerShippingSatang);
    netFees += BigInt(item.netFeesSatang);
    chargedFees += BigInt(item.chargedFeesSatang);
    creditedFees += BigInt(item.creditedFeesSatang);
    paidOut += BigInt(o.paidOutSatang);

    for (const fee of o.fees) {
      const trimmedLabel = fee.label.trim();
      // Unknown fees keep their own distinct row per file name so none are hidden or merged.
      const bucketKey = fee.kind === "other" ? `other:${trimmedLabel}` : `kind:${fee.kind}`;
      let bucket = feeBuckets.get(bucketKey);
      if (!bucket) {
        bucket = {
          kind: fee.kind,
          label: fee.kind === "other" ? trimmedLabel : null,
          labels: new Set<string>(),
          charged: 0n,
          credited: 0n,
          orderKeys: new Set<OrderKey>(),
        };
        feeBuckets.set(bucketKey, bucket);
      }
      if (trimmedLabel !== "") bucket.labels.add(trimmedLabel);
      if (fee.credit) {
        bucket.credited += BigInt(fee.satang);
      } else {
        bucket.charged += BigInt(fee.satang);
      }
      bucket.orderKeys.add(item.key);
    }
  }

  const summary: PayoutSummary = {
    orderCount: verifiedOrders.length,
    grossSatang: toSafeSatang(gross, "summary.grossSatang"),
    sellerDiscountSatang: toSafeSatang(sellerDiscount, "summary.sellerDiscountSatang"),
    refundSatang: toSafeSatang(refund, "summary.refundSatang"),
    platformSupportSatang: toSafeSatang(platformSupport, "summary.platformSupportSatang"),
    buyerShippingSatang: toSafeSatang(buyerShipping, "summary.buyerShippingSatang"),
    netFeesSatang: toSafeSatang(netFees, "summary.netFeesSatang"),
    chargedFeesSatang: toSafeSatang(chargedFees, "summary.chargedFeesSatang"),
    creditedFeesSatang: toSafeSatang(creditedFees, "summary.creditedFeesSatang"),
    paidOutSatang: toSafeSatang(paidOut, "summary.paidOutSatang"),
  };

  const feesByKind: FeeBreakdownRow[] = [...feeBuckets.values()]
    .map((bucket) => {
      const net = bucket.charged - bucket.credited;
      return {
        kind: bucket.kind,
        label: bucket.label,
        labels: [...bucket.labels].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
        chargedSatang: toSafeSatang(bucket.charged, "fee.chargedSatang"),
        creditedSatang: toSafeSatang(bucket.credited, "fee.creditedSatang"),
        netSatang: toSafeSatang(net, "fee.netSatang"),
        orderKeys: [...bucket.orderKeys],
      };
    })
    .sort((a, b) => {
      if (a.netSatang !== b.netSatang) return b.netSatang - a.netSatang;
      if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
      const al = a.label ?? "";
      const bl = b.label ?? "";
      return al < bl ? -1 : al > bl ? 1 : 0;
    });

  const unknownFees = feesByKind.filter((row) => row.kind === "other");

  // Group and validate order lines by order key. If any line for an order is invalid,
  // exclude that entire order from product allocation so partial lines never distort fees.
  const hasOrderLines = Array.isArray(input.orderLines) && input.orderLines.length > 0;
  const linesByOrder = new Map<OrderKey, OrderLine[]>();
  const brokenLineOrders = new Set<OrderKey>();
  const invalidOrderLines: InvalidOrderLine[] = [];

  if (Array.isArray(input.orderLines)) {
    for (const line of input.orderLines) {
      const err = validateOrderLine(line);
      if (err !== null) {
        invalidOrderLines.push({ line, invalidField: err });
        if (
          typeof line === "object" &&
          line !== null &&
          typeof line.orderId === "string" &&
          line.orderId.trim() !== "" &&
          (line.marketplace === "shopee" || line.marketplace === "lazada" || line.marketplace === "tiktok")
        ) {
          brokenLineOrders.add(orderKey(line.marketplace, line.orderId));
        }
        continue;
      }
      const key = orderKey(line.marketplace, line.orderId);
      const list = linesByOrder.get(key);
      if (list) list.push(line);
      else linesByOrder.set(key, [line]);
    }
  }

  const allocatedLinesByOrder = new Map<OrderKey, readonly AllocatedOrderLine[]>();
  const unmatchedOrderKeys: OrderKey[] = [];

  interface ProductAcc {
    sku: string;
    productName: string;
    marketplaces: Set<Marketplace>;
    orderKeys: Set<OrderKey>;
    unitCount: bigint;
    gross: bigint;
    sellerDiscount: bigint;
    priceAfterDiscount: bigint;
    allocatedFees: bigint;
    allocatedPriceBasedFees: bigint;
    allocatedFixedFees: bigint;
    afterFees: bigint;
  }
  const productMap = new Map<string, ProductAcc>();

  for (const { checked } of verifiedChecks) {
    if (brokenLineOrders.has(checked.key)) {
      unmatchedOrderKeys.push(checked.key);
      continue;
    }
    const orderLines = linesByOrder.get(checked.key);
    if (!orderLines || orderLines.length === 0) {
      unmatchedOrderKeys.push(checked.key);
      continue;
    }
    const allocated = allocateOrderLines(checked, orderLines);
    allocatedLinesByOrder.set(checked.key, allocated);

    for (const entry of allocated) {
      const sku = entry.line.sku.trim();
      let acc = productMap.get(sku);
      if (!acc) {
        acc = {
          sku,
          productName: entry.line.productName.trim() || sku,
          marketplaces: new Set<Marketplace>(),
          orderKeys: new Set<OrderKey>(),
          unitCount: 0n,
          gross: 0n,
          sellerDiscount: 0n,
          priceAfterDiscount: 0n,
          allocatedFees: 0n,
          allocatedPriceBasedFees: 0n,
          allocatedFixedFees: 0n,
          afterFees: 0n,
        };
        productMap.set(sku, acc);
      }
      acc.marketplaces.add(entry.line.marketplace);
      acc.orderKeys.add(checked.key);
      acc.unitCount += BigInt(entry.line.quantity);
      acc.gross += BigInt(entry.line.grossSatang);
      acc.sellerDiscount += BigInt(entry.line.sellerDiscountSatang);
      acc.priceAfterDiscount += BigInt(entry.allocatedPriceAfterDiscountSatang);
      acc.allocatedFees += BigInt(entry.allocatedFeesSatang);
      acc.allocatedPriceBasedFees += BigInt(entry.allocatedPriceBasedFeesSatang);
      acc.allocatedFixedFees += BigInt(entry.allocatedFixedFeesSatang);
      acc.afterFees += BigInt(entry.allocatedPaidOutSatang);
    }
  }

  const costs = input.costs ?? {};
  const products: ProductProfitRow[] = [...productMap.values()]
    .map((acc): ProductProfitRow => {
      const unitCount = toSafeSatang(acc.unitCount, "product.unitCount");
      const afterFeesSatang = toSafeSatang(acc.afterFees, "product.afterFeesSatang");
      const resolvedCost = resolveValidCost(costs[acc.sku]);

      if (resolvedCost === null) {
        const isLosingMoney = afterFeesSatang < 0;
        return {
          sku: acc.sku,
          productName: acc.productName,
          marketplaces: [...acc.marketplaces],
          orderKeys: [...acc.orderKeys],
          orderCount: acc.orderKeys.size,
          unitCount,
          grossSatang: toSafeSatang(acc.gross, "product.grossSatang"),
          sellerDiscountSatang: toSafeSatang(acc.sellerDiscount, "product.sellerDiscountSatang"),
          priceAfterDiscountSatang: toSafeSatang(acc.priceAfterDiscount, "product.priceAfterDiscountSatang"),
          allocatedFeesSatang: toSafeSatang(acc.allocatedFees, "product.allocatedFeesSatang"),
          allocatedPriceBasedFeesSatang: toSafeSatang(
            acc.allocatedPriceBasedFees,
            "product.allocatedPriceBasedFeesSatang",
          ),
          allocatedFixedFeesSatang: toSafeSatang(acc.allocatedFixedFees, "product.allocatedFixedFeesSatang"),
          afterFeesSatang,
          costStatus: "cost_not_set",
          unitProductCostSatang: null,
          unitPackingCostSatang: null,
          totalCostSatang: null,
          profitSatang: null,
          isLosingMoney,
          lossBasis: isLosingMoney ? "after_fees" : null,
        };
      }

      const unitTotalCost = BigInt(resolvedCost.product) + BigInt(resolvedCost.packing);
      const totalCost = unitTotalCost * acc.unitCount;
      const profit = acc.afterFees - totalCost;
      const profitSatang = toSafeSatang(profit, "product.profitSatang");
      const isLosingMoney = profitSatang < 0;

      return {
        sku: acc.sku,
        productName: acc.productName,
        marketplaces: [...acc.marketplaces],
        orderKeys: [...acc.orderKeys],
        orderCount: acc.orderKeys.size,
        unitCount,
        grossSatang: toSafeSatang(acc.gross, "product.grossSatang"),
        sellerDiscountSatang: toSafeSatang(acc.sellerDiscount, "product.sellerDiscountSatang"),
        priceAfterDiscountSatang: toSafeSatang(acc.priceAfterDiscount, "product.priceAfterDiscountSatang"),
        allocatedFeesSatang: toSafeSatang(acc.allocatedFees, "product.allocatedFeesSatang"),
        allocatedPriceBasedFeesSatang: toSafeSatang(
          acc.allocatedPriceBasedFees,
          "product.allocatedPriceBasedFeesSatang",
        ),
        allocatedFixedFeesSatang: toSafeSatang(acc.allocatedFixedFees, "product.allocatedFixedFeesSatang"),
        afterFeesSatang,
        costStatus: "set",
        unitProductCostSatang: resolvedCost.product,
        unitPackingCostSatang: resolvedCost.packing,
        totalCostSatang: toSafeSatang(totalCost, "product.totalCostSatang"),
        profitSatang,
        isLosingMoney,
        lossBasis: isLosingMoney ? "profit" : null,
      };
    })
    .sort((a, b) => {
      // Losing products sort first by worst deficit, then profitable products by SKU.
      const aMetric = a.profitSatang ?? a.afterFeesSatang;
      const bMetric = b.profitSatang ?? b.afterFeesSatang;
      if (aMetric !== bMetric) return aMetric - bMetric;
      return a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0;
    });

  const losingProducts = products.filter((p) => p.isLosingMoney);
  const conflictingRepeats = repeated.filter((r) => r.differs);

  return {
    summary,
    verifiedOrders,
    doesNotAddUp,
    repeatedOrders: repeated,
    conflictingRepeats,
    feesByKind,
    unknownFees,
    hasOrderLines,
    products,
    losingProducts,
    unmatchedOrderKeys,
    invalidOrderLines,
    allocatedLinesByOrder,
  };
}
