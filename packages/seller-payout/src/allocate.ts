// Exact integer satang allocation across order lines using the largest-remainder rule
// so line shares always sum to the order total to the exact satang.

import {
  isMarketplace,
  isNonNegativeSatang,
  isSignedSatang,
  toSafeSatang,
  type OrderLine,
} from "./types";
import type { OrderCheckResult } from "./check";

/** One validated order line with its exact satang share of order fees and payout. */
export interface AllocatedOrderLine {
  readonly line: OrderLine;
  readonly sellingPriceSatang: number;
  /**
   * Line share of the order's total seller discount (including any order-level voucher),
   * so `line.grossSatang - allocatedSellerDiscountSatang === allocatedPriceAfterDiscountSatang`.
   */
  readonly allocatedSellerDiscountSatang: number;
  /**
   * Line share of the order's selling price after all seller discounts (including any
   * order-level seller voucher recorded in the income file).
   */
  readonly allocatedPriceAfterDiscountSatang: number;
  readonly allocatedFeesSatang: number;
  readonly allocatedPriceBasedFeesSatang: number;
  readonly allocatedFixedFeesSatang: number;
  /** Line share of `order.buyerShippingSatang`, used to offset shipping fees in suggested prices. */
  readonly allocatedBuyerShippingSatang: number;
  /** Exact share of the order's verified `paidOutSatang` (`sum === order.paidOutSatang`). */
  readonly allocatedPaidOutSatang: number;
}

/**
 * Split an integer satang total across non-negative integer weights using the
 * largest-remainder rule with exact BigInt arithmetic.
 *
 * Guarantees:
 * - `sum(result) === totalSatang` for positive, zero, and negative totals.
 * - Zero-weight slots always receive `0`.
 * - Ties in remainder go to the larger weight, then the earlier index, for deterministic output.
 */
export function allocateByLargestRemainder(totalSatang: number, weights: readonly number[]): number[] {
  if (!isSignedSatang(totalSatang)) {
    throw new RangeError("totalSatang must be a safe integer");
  }
  if (weights.length === 0) {
    throw new RangeError("weights must contain at least one entry");
  }
  let totalWeight = 0n;
  const bigWeights: bigint[] = [];
  for (const w of weights) {
    if (!isNonNegativeSatang(w)) {
      throw new RangeError("every weight must be a non-negative safe integer");
    }
    const bw = BigInt(w);
    bigWeights.push(bw);
    totalWeight += bw;
  }
  if (totalWeight <= 0n) {
    throw new RangeError("sum of weights must be greater than zero");
  }
  if (totalSatang === 0) {
    return weights.map(() => 0);
  }
  if (totalSatang < 0) {
    return allocateByLargestRemainder(-totalSatang, weights).map((part) => (part === 0 ? 0 : -part));
  }

  const total = BigInt(totalSatang);
  const parts: bigint[] = [];
  const remainders: Array<{ index: number; remainder: bigint; weight: bigint }> = [];
  let sumBase = 0n;

  for (let i = 0; i < bigWeights.length; i++) {
    const weight = bigWeights[i]!;
    const numerator = total * weight;
    const base = numerator / totalWeight;
    const remainder = numerator % totalWeight;
    parts.push(base);
    sumBase += base;
    remainders.push({ index: i, remainder, weight });
  }

  const leftover = Number(total - sumBase);
  if (leftover > 0) {
    remainders.sort((a, b) => {
      if (a.remainder !== b.remainder) return a.remainder > b.remainder ? -1 : 1;
      if (a.weight !== b.weight) return a.weight > b.weight ? -1 : 1;
      return a.index - b.index;
    });
    for (let i = 0; i < leftover; i++) {
      const slot = remainders[i]!.index;
      parts[slot] = parts[slot]! + 1n;
    }
  }

  return parts.map((part) => toSafeSatang(part, "allocated share"));
}

/** Validate one `OrderLine` before using it in fee allocation or product profit. */
export function validateOrderLine(line: OrderLine): string | null {
  if (typeof line !== "object" || line === null) return "line";
  if (!isMarketplace(line.marketplace)) return "marketplace";
  if (typeof line.orderId !== "string" || line.orderId.trim() === "") return "orderId";
  if (typeof line.sku !== "string" || line.sku.trim() === "") return "sku";
  if (typeof line.productName !== "string") return "productName";
  if (typeof line.quantity !== "number" || !Number.isSafeInteger(line.quantity) || line.quantity <= 0) {
    return "quantity";
  }
  if (!isNonNegativeSatang(line.grossSatang)) return "grossSatang";
  if (!isNonNegativeSatang(line.sellerDiscountSatang)) return "sellerDiscountSatang";
  if (line.sellerDiscountSatang > line.grossSatang) return "sellerDiscountSatang";
  return null;
}

/**
 * Share a verified order's fees and net payout across its order lines by selling price
 * (`grossSatang - sellerDiscountSatang`) using the largest-remainder rule.
 *
 * When all lines have zero selling price (for example, complimentary items), falls back
 * to line quantity weights so allocation still sums exactly without dividing by zero.
 */
export function allocateOrderLines(
  checked: Extract<OrderCheckResult, { ok: true }>,
  lines: readonly OrderLine[],
): AllocatedOrderLine[] {
  if (lines.length === 0) return [];
  const sellingPrices: number[] = [];
  let sumSellingPrices = 0n;
  let sumLineDiscounts = 0n;
  const quantities: number[] = [];

  for (const line of lines) {
    const err = validateOrderLine(line);
    if (err !== null) {
      throw new RangeError(`invalid order line field: ${err}`);
    }
    const selling = line.grossSatang - line.sellerDiscountSatang;
    sellingPrices.push(selling);
    sumSellingPrices += BigInt(selling);
    sumLineDiscounts += BigInt(line.sellerDiscountSatang);
    quantities.push(line.quantity);
  }

  const weights = sumSellingPrices > 0n ? sellingPrices : quantities;

  // Allocate price-based and fixed fees separately by largest-remainder so each bucket
  // sums to its exact order total and a non-negative bucket never goes negative on a line.
  const priceBasedShares = allocateByLargestRemainder(checked.priceBasedFeesSatang, weights);
  const fixedShares = allocateByLargestRemainder(checked.fixedFeesSatang, weights);
  const feeShares = priceBasedShares.map((pb, i) =>
    toSafeSatang(BigInt(pb) + BigInt(fixedShares[i]!), "allocatedFeesSatang"),
  );
  const buyerShippingShares = allocateByLargestRemainder(checked.order.buyerShippingSatang, weights);

  // Share any order-level seller discount difference across lines so line gross minus
  // allocated seller discount equals allocated price after discount.
  const extraOrderDiscount = toSafeSatang(
    BigInt(checked.order.sellerDiscountSatang) - sumLineDiscounts,
    "order sellerDiscount delta",
  );
  const extraDiscountShares = allocateByLargestRemainder(extraOrderDiscount, weights);
  const allocatedDiscounts = lines.map((line, i) =>
    toSafeSatang(BigInt(line.sellerDiscountSatang) + BigInt(extraDiscountShares[i]!), "allocatedSellerDiscount"),
  );
  const allocatedPriceAfterDiscountShares = lines.map((line, i) =>
    toSafeSatang(BigInt(line.grossSatang) - BigInt(allocatedDiscounts[i]!), "allocatedPriceAfterDiscount"),
  );

  // Any difference between the sum of line selling prices and the order's pre-fee net
  // (order-level seller vouchers, single-line refunds, platform support, buyer shipping)
  // is shared across lines by the same weights so sum(allocatedPaidOutSatang) === order.paidOutSatang.
  const orderPreFeeNet =
    BigInt(checked.order.grossSatang) -
    BigInt(checked.order.sellerDiscountSatang) -
    BigInt(checked.order.refundSatang) +
    BigInt(checked.order.platformSupportSatang) +
    BigInt(checked.order.buyerShippingSatang);
  const otherNet = toSafeSatang(orderPreFeeNet - sumSellingPrices, "order adjustment");
  const otherNetShares = allocateByLargestRemainder(otherNet, weights);

  return lines.map((line, i) => {
    const sellingPriceSatang = sellingPrices[i]!;
    const allocatedFeesSatang = feeShares[i]!;
    const allocatedPaidOutSatang = toSafeSatang(
      BigInt(sellingPriceSatang) + BigInt(otherNetShares[i]!) - BigInt(allocatedFeesSatang),
      "allocatedPaidOutSatang",
    );
    return {
      line,
      sellingPriceSatang,
      allocatedSellerDiscountSatang: allocatedDiscounts[i]!,
      allocatedPriceAfterDiscountSatang: allocatedPriceAfterDiscountShares[i]!,
      allocatedFeesSatang,
      allocatedPriceBasedFeesSatang: priceBasedShares[i]!,
      allocatedFixedFeesSatang: fixedShares[i]!,
      allocatedBuyerShippingSatang: buyerShippingShares[i]!,
      allocatedPaidOutSatang,
    };
  });
}
