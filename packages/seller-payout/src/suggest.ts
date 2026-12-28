// Suggested selling price after discount:
//   ceil_to_baht((cost + packing + fixedFees + wantedProfit) / (1 - rate))
// where `rate` is the product's price-based fees over its selling price after discount
// across verified, non-refunded orders in the trailing 30 days. Requires at least 10
// orders, always carries the exact period and `isEstimate: true`, and uses exact BigInt arithmetic.

import {
  isNonNegativeSatang,
  MAX_EPOCH_MS,
  SATANG_PER_BAHT,
  SUGGESTED_PRICE_MIN_ORDERS,
  SUGGESTED_PRICE_WINDOW_MS,
  type Marketplace,
  type ProductCost,
} from "./types";
import type { ReconcileResult } from "./reconcile";

export interface SuggestedPriceOk {
  readonly ok: true;
  readonly isEstimate: true;
  /** Suggested selling price after seller discount, rounded up to a whole baht, in satang. */
  readonly suggestedPriceAfterDiscountSatang: number;
  readonly orderCount: number;
  readonly unitCount: number;
  readonly minOrders: number;
  readonly periodStartMs: number;
  readonly periodEndMs: number;
  /** Which marketplaces contributed orders to this rate estimate. */
  readonly marketplaces: readonly Marketplace[];
  /** Observed price-based fee rate rounded to integer basis points (e.g. 1621 = 16.21%). */
  readonly feeRateBasisPoints: number;
  readonly priceBasedFeesSatang: number;
  readonly priceAfterDiscountSatang: number;
  readonly averageFixedFeePerUnitSatang: number;
}

export type SuggestedPriceRefusalReason =
  | "too_few_orders"
  | "cost_not_set"
  | "invalid_input"
  | "rate_out_of_range"
  | "overflow";

export interface SuggestedPriceRefused {
  readonly ok: false;
  readonly isEstimate: true;
  readonly reason: SuggestedPriceRefusalReason;
  readonly orderCount: number;
  readonly minOrders: number;
  readonly periodStartMs: number;
  readonly periodEndMs: number;
}

export type SuggestedPriceResult = SuggestedPriceOk | SuggestedPriceRefused;

export interface EstimatePriceHistoryInput {
  readonly productCostSatang: number | null;
  readonly packingCostSatang: number | null;
  readonly wantedProfitSatang: number;
  readonly orderCount: number;
  readonly unitCount: number;
  readonly priceAfterDiscountSatang: number;
  readonly priceBasedFeesSatang: number;
  readonly fixedFeesSatang: number;
  readonly periodStartMs: number;
  readonly periodEndMs: number;
  readonly marketplaces?: readonly Marketplace[];
}

/**
 * Pure formula step using exact BigInt rational arithmetic:
 * `ceil_to_baht((cost + packing + avgFixedFee + wantedProfit) / (1 - rate))`.
 */
export function estimatePriceFromHistory(input: EstimatePriceHistoryInput): SuggestedPriceResult {
  const minOrders = SUGGESTED_PRICE_MIN_ORDERS;
  const periodStartMs = input.periodStartMs;
  const periodEndMs = input.periodEndMs;

  if (
    !Number.isSafeInteger(periodStartMs) ||
    !Number.isSafeInteger(periodEndMs) ||
    Math.abs(periodStartMs) > MAX_EPOCH_MS ||
    Math.abs(periodEndMs) > MAX_EPOCH_MS ||
    periodStartMs > periodEndMs ||
    !Number.isSafeInteger(input.orderCount) ||
    input.orderCount < 0
  ) {
    return {
      ok: false,
      isEstimate: true,
      reason: "invalid_input",
      orderCount: 0,
      minOrders,
      periodStartMs,
      periodEndMs,
    };
  }

  if (input.orderCount < minOrders) {
    return {
      ok: false,
      isEstimate: true,
      reason: "too_few_orders",
      orderCount: input.orderCount,
      minOrders,
      periodStartMs,
      periodEndMs,
    };
  }

  if (input.productCostSatang === null || input.packingCostSatang === null) {
    return {
      ok: false,
      isEstimate: true,
      reason: "cost_not_set",
      orderCount: input.orderCount,
      minOrders,
      periodStartMs,
      periodEndMs,
    };
  }

  if (
    !isNonNegativeSatang(input.productCostSatang) ||
    !isNonNegativeSatang(input.packingCostSatang) ||
    !isNonNegativeSatang(input.wantedProfitSatang) ||
    !Number.isSafeInteger(input.unitCount) ||
    input.unitCount <= 0 ||
    !isNonNegativeSatang(input.priceAfterDiscountSatang) ||
    !Number.isSafeInteger(input.priceBasedFeesSatang) ||
    !Number.isSafeInteger(input.fixedFeesSatang)
  ) {
    return {
      ok: false,
      isEstimate: true,
      reason: "invalid_input",
      orderCount: input.orderCount,
      minOrders,
      periodStartMs,
      periodEndMs,
    };
  }

  if (input.priceAfterDiscountSatang <= 0) {
    return {
      ok: false,
      isEstimate: true,
      reason: "rate_out_of_range",
      orderCount: input.orderCount,
      minOrders,
      periodStartMs,
      periodEndMs,
    };
  }

  // Clamp net negative fee totals (temporary rebates exceeding fees) at 0 so the
  // suggested price never assumes ongoing negative fees from the marketplace.
  const priceAfterDiscount = BigInt(input.priceAfterDiscountSatang);
  const effectiveRateFees = input.priceBasedFeesSatang > 0 ? BigInt(input.priceBasedFeesSatang) : 0n;
  const effectiveFixedFees = input.fixedFeesSatang > 0 ? BigInt(input.fixedFeesSatang) : 0n;

  if (effectiveRateFees >= priceAfterDiscount) {
    return {
      ok: false,
      isEstimate: true,
      reason: "rate_out_of_range",
      orderCount: input.orderCount,
      minOrders,
      periodStartMs,
      periodEndMs,
    };
  }

  const units = BigInt(input.unitCount);
  const basePerUnit =
    BigInt(input.productCostSatang) +
    BigInt(input.packingCostSatang) +
    BigInt(input.wantedProfitSatang);
  const totalNumeratorUnits = basePerUnit * units + effectiveFixedFees;
  if (totalNumeratorUnits <= 0n) {
    return {
      ok: false,
      isEstimate: true,
      reason: "invalid_input",
      orderCount: input.orderCount,
      minOrders,
      periodStartMs,
      periodEndMs,
    };
  }

  const denomFactor = priceAfterDiscount - effectiveRateFees;

  // Exact rational satang price:
  //   exact = ((basePerUnit * units + effectiveFixedFees) * priceAfterDiscount) / (units * denomFactor)
  // Rounded up to whole baht (SATANG_PER_BAHT = 100):
  //   wholeBaht = ceil(exact / 100) = (numerator + step - 1) / step
  const numerator = totalNumeratorUnits * priceAfterDiscount;
  const step = BigInt(SATANG_PER_BAHT) * units * denomFactor;
  const wholeBaht = (numerator + step - 1n) / step;
  const suggestedBig = wholeBaht * BigInt(SATANG_PER_BAHT);

  if (suggestedBig > BigInt(Number.MAX_SAFE_INTEGER)) {
    return {
      ok: false,
      isEstimate: true,
      reason: "overflow",
      orderCount: input.orderCount,
      minOrders,
      periodStartMs,
      periodEndMs,
    };
  }

  const feeRateBps = (effectiveRateFees * 10_000n + priceAfterDiscount / 2n) / priceAfterDiscount;
  const avgFixedPerUnit = (effectiveFixedFees + units / 2n) / units;

  return {
    ok: true,
    isEstimate: true,
    suggestedPriceAfterDiscountSatang: Number(suggestedBig),
    orderCount: input.orderCount,
    unitCount: input.unitCount,
    minOrders,
    periodStartMs,
    periodEndMs,
    marketplaces: input.marketplaces ? [...input.marketplaces] : [],
    feeRateBasisPoints: Number(feeRateBps),
    priceBasedFeesSatang: Number(effectiveRateFees),
    priceAfterDiscountSatang: input.priceAfterDiscountSatang,
    averageFixedFeePerUnitSatang: Number(avgFixedPerUnit),
  };
}

export interface SuggestProductPriceInput {
  readonly reconciled: ReconcileResult;
  readonly sku: string;
  readonly cost: ProductCost | undefined;
  readonly wantedProfitSatang: number;
  /** Explicit reference clock in epoch milliseconds (never implicitly `Date.now()`). */
  readonly asOfMs: number;
  /** Optional filter to estimate using only one marketplace's fee rate. */
  readonly marketplace?: Marketplace;
}

/**
 * Compute the suggested selling price after discount for one SKU using its verified,
 * non-refunded orders over the last 30 days `[asOfMs - 30d, asOfMs]`.
 *
 * Excludes orders that failed the satang check, orders without a known `paidAt`,
 * orders outside the 30-day window, and refunded orders (`refundSatang > 0`, whose fee
 * rebates would understate the normal selling fee rate). Offsets buyer-paid shipping
 * against fixed fees so pass-through buyer shipping does not inflate the price.
 */
export function suggestProductPrice(input: SuggestProductPriceInput): SuggestedPriceResult {
  const minOrders = SUGGESTED_PRICE_MIN_ORDERS;
  if (!Number.isSafeInteger(input.asOfMs) || Math.abs(input.asOfMs) > MAX_EPOCH_MS) {
    return {
      ok: false,
      isEstimate: true,
      reason: "invalid_input",
      orderCount: 0,
      minOrders,
      periodStartMs: 0,
      periodEndMs: 0,
    };
  }

  const periodEndMs = input.asOfMs;
  const periodStartMs = input.asOfMs - SUGGESTED_PRICE_WINDOW_MS;
  const targetSku = input.sku.trim();

  if (targetSku === "") {
    return {
      ok: false,
      isEstimate: true,
      reason: "invalid_input",
      orderCount: 0,
      minOrders,
      periodStartMs,
      periodEndMs,
    };
  }

  const qualifyingOrders = new Set<string>();
  const seenMarketplaces = new Set<Marketplace>();
  let totalUnits = 0n;
  let totalPriceAfterDiscount = 0n;
  let totalPriceBasedFees = 0n;
  let totalNetSellerFixedFees = 0n;

  for (const verified of input.reconciled.verifiedOrders) {
    const order = verified.order;
    if (input.marketplace !== undefined && order.marketplace !== input.marketplace) continue;
    if (order.paidAt === null) continue;
    if (order.paidAt < periodStartMs || order.paidAt > periodEndMs) continue;

    // Exclude refunded orders (part or full) because fee credits on refunds lower the
    // observed rate and would suggest a selling price too low for normal orders.
    const orderPriceAfterDiscount = order.grossSatang - order.sellerDiscountSatang;
    if (orderPriceAfterDiscount <= 0 || order.refundSatang > 0) continue;

    const allocated = input.reconciled.allocatedLinesByOrder.get(verified.key);
    if (!allocated) continue;

    let matchedThisOrder = false;
    for (const entry of allocated) {
      if (entry.line.sku.trim() !== targetSku) continue;
      if (entry.allocatedPriceAfterDiscountSatang <= 0) continue;
      matchedThisOrder = true;
      totalUnits += BigInt(entry.line.quantity);
      totalPriceAfterDiscount += BigInt(entry.allocatedPriceAfterDiscountSatang);
      totalPriceBasedFees += BigInt(entry.allocatedPriceBasedFeesSatang);
      // Offset buyer-paid shipping against fixed shipping deductions so pass-through
      // shipping does not overstate seller fixed cost per unit.
      const netLineFixed = BigInt(entry.allocatedFixedFeesSatang) - BigInt(entry.allocatedBuyerShippingSatang);
      totalNetSellerFixedFees += netLineFixed;
    }
    if (matchedThisOrder) {
      qualifyingOrders.add(verified.key);
      seenMarketplaces.add(order.marketplace);
    }
  }

  const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
  const minSafe = BigInt(Number.MIN_SAFE_INTEGER);
  if (
    totalUnits > maxSafe ||
    totalPriceAfterDiscount > maxSafe ||
    totalPriceBasedFees > maxSafe ||
    totalPriceBasedFees < minSafe ||
    totalNetSellerFixedFees > maxSafe ||
    totalNetSellerFixedFees < minSafe
  ) {
    return {
      ok: false,
      isEstimate: true,
      reason: "overflow",
      orderCount: qualifyingOrders.size,
      minOrders,
      periodStartMs,
      periodEndMs,
    };
  }

  return estimatePriceFromHistory({
    productCostSatang: input.cost?.productCostSatang ?? null,
    packingCostSatang: input.cost?.packingCostSatang ?? null,
    wantedProfitSatang: input.wantedProfitSatang,
    orderCount: qualifyingOrders.size,
    unitCount: Number(totalUnits),
    priceAfterDiscountSatang: Number(totalPriceAfterDiscount),
    priceBasedFeesSatang: Number(totalPriceBasedFees),
    fixedFeesSatang: Number(totalNetSellerFixedFees),
    periodStartMs,
    periodEndMs,
    marketplaces: [...seenMarketplaces],
  });
}
