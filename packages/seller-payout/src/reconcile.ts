// Full reconciliation across payout files, order files/lines, and owner-entered product costs.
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
  UNKNOWN_FEE_FALLBACK_LABEL,
  type FeeKind,
  type Marketplace,
  type OrderFile,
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

/** One order that failed the satang check, conflicted inside one file, or carried invalid fields. Never adjusted. */
export interface MismatchedOrder {
  readonly key: OrderKey | null;
  readonly fileId: string;
  readonly fileName: string;
  readonly importedAt: number;
  readonly reason: "mismatch" | "invalid_order" | "duplicate_in_file" | "inferred_cross_file_conflict";
  readonly order: PaidOrder;
  readonly netFeesSatang: number | null;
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

/** Whether product cost + packing cost were provided, unset, or invalid. */
export type ProductCostStatus = "set" | "cost_not_set" | "invalid_cost";

/** Per-product financial summary built from verified orders matched to validated order lines. */
export interface ProductProfitRow {
  readonly sku: string;
  readonly productName: string;
  readonly marketplaces: readonly Marketplace[];
  readonly orderKeys: readonly OrderKey[];
  readonly orderCount: number;
  readonly unitCount: number;
  readonly grossSatang: number;
  /** Share of total seller discounts (including order-level vouchers), so `grossSatang - sellerDiscountSatang === priceAfterDiscountSatang`. */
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
  /** Null when cost is not set or invalid; missing cost is never treated as zero. */
  readonly profitSatang: number | null;
  /** True when `profitSatang < 0`, or when cost is unset/invalid and even `afterFeesSatang < 0`. */
  readonly isLosingMoney: boolean;
  readonly lossBasis: "profit" | "after_fees" | null;
}

/** Invalid order line refused during product allocation. */
export interface InvalidOrderLine {
  readonly line: OrderLine;
  readonly invalidField: string;
}

/** Verified order whose order-file lines did not sum to the order's gross amount, so it was left out of product profit. */
export interface OrderLineMismatch {
  readonly key: OrderKey;
  readonly orderGrossSatang: number;
  readonly linesGrossSatang: number;
  readonly differenceSatang: number;
}

export interface ReconcileInput {
  /** Payout files to reconcile. Takes precedence over `orders` when provided. */
  readonly files?: readonly PayoutFile[];
  /** Convenience single-batch input when callers do not have multiple files. */
  readonly orders?: readonly PaidOrder[];
  /** Order files to deduplicate by newer file per order before per-product allocation. Takes precedence over `orderLines`. */
  readonly orderFiles?: readonly OrderFile[];
  /** Convenience single-batch order lines when callers pass one combined list. */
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
  /** Verified order keys that had no usable order lines (missing, invalid, gross mismatch, or multi-line refund). */
  readonly unmatchedOrderKeys: readonly OrderKey[];
  /** Verified orders whose order lines did not add up to `order.grossSatang`. */
  readonly lineMismatchOrders: readonly OrderLineMismatch[];
  /** Multi-line verified orders with a refund, left out of per-product profit because no per-line refund exists. */
  readonly multiLineRefundOrderKeys: readonly OrderKey[];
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

function buildOrderFiles(input: ReconcileInput): readonly OrderFile[] {
  if (input.orderFiles !== undefined) return input.orderFiles;
  if (input.orderLines !== undefined) {
    return [{ fileId: "single-orders", fileName: "single-orders", importedAt: 0, lines: input.orderLines }];
  }
  return [];
}

type ResolvedCost =
  | { readonly status: "set"; readonly product: number; readonly packing: number }
  | { readonly status: "cost_not_set" }
  | { readonly status: "invalid_cost" };

function resolveCost(cost: ProductCost | undefined): ResolvedCost {
  if (!cost) return { status: "cost_not_set" };
  const prodNull = cost.productCostSatang === null || cost.productCostSatang === undefined;
  const packNull = cost.packingCostSatang === null || cost.packingCostSatang === undefined;
  if (!prodNull && !isNonNegativeSatang(cost.productCostSatang)) return { status: "invalid_cost" };
  if (!packNull && !isNonNegativeSatang(cost.packingCostSatang)) return { status: "invalid_cost" };
  if (prodNull || packNull) return { status: "cost_not_set" };
  return {
    status: "set",
    product: cost.productCostSatang as number,
    packing: cost.packingCostSatang as number,
  };
}

function effectiveOrderFileTime(file: OrderFile): number {
  if (typeof file.exportedAt === "number" && Number.isFinite(file.exportedAt)) {
    return file.exportedAt;
  }
  return Number.isFinite(file.importedAt) ? file.importedAt : -Infinity;
}

/**
 * Reconcile marketplace payout files, optional order files/lines, and optional owner costs.
 *
 * - Deduplicates repeated `(marketplace, orderId)` entries across files (newer file wins,
 *   preserving all versions when they differ) and refuses conflicting rows inside one file.
 * - Verifies every order to the exact satang; failures go to `doesNotAddUp` and stay out
 *   of verified totals, fees, and profit.
 * - Keeps unknown fees (`kind: "other"`) under their exact file name, never dropped.
 * - Deduplicates order files by newer file per order, verifies `sum(line.grossSatang) === order.grossSatang`,
 *   refuses to spread refunds across multi-line orders without per-line refund data, and
 *   allocates order fees across lines by selling price with the largest-remainder rule.
 * - Never treats missing or invalid product/packing costs as zero.
 */
export function reconcilePayouts(input: ReconcileInput): ReconcileResult {
  const files = buildInputFiles(input);
  const { active, unkeyed, sameFileConflicts, inferredCrossFileConflicts, repeated } =
    deduplicatePayoutFiles(files);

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
        netFeesSatang: checked.netFeesSatang,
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
  for (const occ of sameFileConflicts) {
    const checked = checkPaidOrder(occ.order);
    doesNotAddUp.push({
      key: checked.key,
      fileId: occ.fileId,
      fileName: occ.fileName,
      importedAt: occ.importedAt,
      reason: "duplicate_in_file",
      order: occ.order,
      netFeesSatang: checked.netFeesSatang,
      expectedPaidOutSatang: checked.expectedPaidOutSatang,
      paidOutSatang: checked.ok ? occ.order.paidOutSatang : checked.paidOutSatang,
      differenceSatang: checked.differenceSatang,
    });
  }
  for (const occ of inferredCrossFileConflicts) {
    const checked = checkPaidOrder(occ.order);
    doesNotAddUp.push({
      key: checked.key,
      fileId: occ.fileId,
      fileName: occ.fileName,
      importedAt: occ.importedAt,
      reason: "inferred_cross_file_conflict",
      order: occ.order,
      netFeesSatang: checked.netFeesSatang,
      expectedPaidOutSatang: checked.expectedPaidOutSatang,
      paidOutSatang: checked.ok ? occ.order.paidOutSatang : checked.paidOutSatang,
      differenceSatang: checked.differenceSatang,
    });
  }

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
      const displayLabel = fee.kind === "other" && trimmedLabel === "" ? UNKNOWN_FEE_FALLBACK_LABEL : trimmedLabel;
      // Unknown fees keep their own distinct row per file name so none are hidden or merged.
      const bucketKey = fee.kind === "other" ? `other:${displayLabel}` : `kind:${fee.kind}`;
      let bucket = feeBuckets.get(bucketKey);
      if (!bucket) {
        bucket = {
          kind: fee.kind,
          label: fee.kind === "other" ? displayLabel : null,
          labels: new Set<string>(),
          charged: 0n,
          credited: 0n,
          orderKeys: new Set<OrderKey>(),
        };
        feeBuckets.set(bucketKey, bucket);
      }
      if (displayLabel !== "") bucket.labels.add(displayLabel);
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

  // Group order lines per order file first, then pick the newer order file when the same
  // order appears across two imported order files so re-importing never doubles units.
  const orderFiles = buildOrderFiles(input);
  let hasOrderLines = false;
  const invalidOrderLines: InvalidOrderLine[] = [];

  interface OrderFileSlice {
    readonly effectiveAt: number;
    readonly importedAt: number;
    readonly fileIndex: number;
    readonly lines: OrderLine[];
    broken: boolean;
  }
  const slicesByOrder = new Map<OrderKey, Map<number, OrderFileSlice>>();

  orderFiles.forEach((file, fileIndex) => {
    const fileLines = Array.isArray(file.lines) ? file.lines : [];
    if (fileLines.length > 0) hasOrderLines = true;
    const effectiveAt = effectiveOrderFileTime(file);
    const importedAt = Number.isFinite(file.importedAt) ? file.importedAt : -Infinity;

    for (const line of fileLines) {
      const err = validateOrderLine(line);
      const validKey =
        typeof line === "object" &&
        line !== null &&
        typeof line.orderId === "string" &&
        line.orderId.trim() !== "" &&
        (line.marketplace === "shopee" || line.marketplace === "lazada" || line.marketplace === "tiktok")
          ? orderKey(line.marketplace, line.orderId)
          : null;

      if (err !== null) {
        invalidOrderLines.push({ line, invalidField: err });
        if (validKey !== null) {
          let perFile = slicesByOrder.get(validKey);
          if (!perFile) {
            perFile = new Map<number, OrderFileSlice>();
            slicesByOrder.set(validKey, perFile);
          }
          let slice = perFile.get(fileIndex);
          if (!slice) {
            slice = { effectiveAt, importedAt, fileIndex, lines: [], broken: true };
            perFile.set(fileIndex, slice);
          } else {
            slice.broken = true;
          }
        }
        continue;
      }

      const key = validKey!;
      let perFile = slicesByOrder.get(key);
      if (!perFile) {
        perFile = new Map<number, OrderFileSlice>();
        slicesByOrder.set(key, perFile);
      }
      let slice = perFile.get(fileIndex);
      if (!slice) {
        slice = { effectiveAt, importedAt, fileIndex, lines: [line], broken: false };
        perFile.set(fileIndex, slice);
      } else {
        slice.lines.push(line);
      }
    }
  });

  const linesByOrder = new Map<OrderKey, OrderLine[]>();
  const brokenLineOrders = new Set<OrderKey>();

  for (const [key, perFile] of slicesByOrder.entries()) {
    const slices = [...perFile.values()].sort((a, b) => {
      if (a.effectiveAt !== b.effectiveAt) return b.effectiveAt - a.effectiveAt;
      if (a.importedAt !== b.importedAt) return b.importedAt - a.importedAt;
      return b.fileIndex - a.fileIndex;
    });
    const chosen = slices[0]!;
    if (chosen.broken || chosen.lines.length === 0) {
      brokenLineOrders.add(key);
    } else {
      linesByOrder.set(key, chosen.lines);
    }
  }

  const allocatedLinesByOrder = new Map<OrderKey, readonly AllocatedOrderLine[]>();
  const unmatchedOrderKeys: OrderKey[] = [];
  const lineMismatchOrders: OrderLineMismatch[] = [];
  const multiLineRefundOrderKeys: OrderKey[] = [];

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

    // Verify that the order lines actually add up to the order's gross amount so missing
    // or duplicated lines can never attribute the wrong payout to one product.
    let linesGross = 0n;
    for (const line of orderLines) {
      linesGross += BigInt(line.grossSatang);
    }
    const orderGross = BigInt(checked.order.grossSatang);
    if (linesGross !== orderGross) {
      unmatchedOrderKeys.push(checked.key);
      lineMismatchOrders.push({
        key: checked.key,
        orderGrossSatang: checked.order.grossSatang,
        linesGrossSatang: toSafeSatang(linesGross, "linesGrossSatang"),
        differenceSatang: toSafeSatang(linesGross - orderGross, "line mismatch difference"),
      });
      continue;
    }

    // Without per-line refund amounts we cannot know which line in a multi-line order was
    // refunded, so leave multi-line refunded orders out of per-product profit.
    if (orderLines.length > 1 && checked.order.refundSatang > 0) {
      unmatchedOrderKeys.push(checked.key);
      multiLineRefundOrderKeys.push(checked.key);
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
      acc.sellerDiscount += BigInt(entry.allocatedSellerDiscountSatang);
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
      const resolvedCost = resolveCost(costs[acc.sku]);

      if (resolvedCost.status !== "set") {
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
          costStatus: resolvedCost.status,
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
    lineMismatchOrders,
    multiLineRefundOrderKeys,
    invalidOrderLines,
    allocatedLinesByOrder,
  };
}
