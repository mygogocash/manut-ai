import { describe, expect, it } from "vitest";
import {
  allocateByLargestRemainder,
  allocateOrderLines,
  checkPaidOrder,
  csvTextCell,
  deduplicatePayoutFiles,
  estimatePriceFromHistory,
  formatMoney,
  formatSignedMoney,
  orderKey,
  payoutOrdersCsv,
  payoutProductsCsv,
  reconcilePayouts,
  SUGGESTED_PRICE_MIN_ORDERS,
  SUGGESTED_PRICE_WINDOW_MS,
  suggestProductPrice,
  type OrderLine,
  type PaidOrder,
  type PayoutFile,
  type ProductCost,
} from "../src/index";

const DAY_MS = 24 * 60 * 60 * 1000;
const AS_OF_MS = Date.UTC(2026, 11, 27, 0, 0, 0);

function makeWorkedOrder(orderId: string, paidAt: number | null = AS_OF_MS - 2 * DAY_MS): PaidOrder {
  return {
    marketplace: "shopee",
    orderId,
    paidAt,
    grossSatang: 29_000,
    sellerDiscountSatang: 2_000,
    refundSatang: 0,
    platformSupportSatang: 0,
    buyerShippingSatang: 0,
    fees: [
      { kind: "commission", label: "Commission fee", satang: 2_160, credit: false },
      { kind: "payment", label: "Transaction fee", satang: 867, credit: false },
      { kind: "service", label: "Service fee", satang: 1_350, credit: false },
    ],
    paidOutSatang: 22_623,
  };
}

function makeWorkedLine(orderId: string, sku = "SKU-MUG-01"): OrderLine {
  return {
    marketplace: "shopee",
    orderId,
    sku,
    productName: "Ceramic Mug",
    quantity: 1,
    grossSatang: 29_000,
    sellerDiscountSatang: 2_000,
  };
}

describe("@manut/seller-payout", () => {
  describe("worked example", () => {
    it("matches paid out 22,623, profit 6,823, and suggested price after discount 30,800", () => {
      const orders: PaidOrder[] = [];
      const orderLines: OrderLine[] = [];
      for (let i = 1; i <= 10; i++) {
        const id = `SHP-WORKED-${String(i).padStart(2, "0")}`;
        orders.push(makeWorkedOrder(id, AS_OF_MS - i * DAY_MS));
        orderLines.push(makeWorkedLine(id));
      }

      const cost: ProductCost = { productCostSatang: 15_000, packingCostSatang: 800 };
      const singleCheck = checkPaidOrder(orders[0]!);
      expect(singleCheck.ok).toBe(true);
      if (!singleCheck.ok) return;
      expect(singleCheck.netFeesSatang).toBe(4_377);
      expect(singleCheck.expectedPaidOutSatang).toBe(22_623);
      expect(singleCheck.differenceSatang).toBe(0);

      const singleReconcile = reconcilePayouts({
        orders: [orders[0]!],
        orderLines: [orderLines[0]!],
        costs: { "SKU-MUG-01": cost },
      });
      expect(singleReconcile.doesNotAddUp).toEqual([]);
      expect(singleReconcile.summary.paidOutSatang).toBe(22_623);
      expect(singleReconcile.products).toHaveLength(1);
      expect(singleReconcile.products[0]!.afterFeesSatang).toBe(22_623);
      expect(singleReconcile.products[0]!.totalCostSatang).toBe(15_800);
      expect(singleReconcile.products[0]!.profitSatang).toBe(6_823);
      expect(singleReconcile.products[0]!.isLosingMoney).toBe(false);

      const tenReconcile = reconcilePayouts({
        orders,
        orderLines,
        costs: { "SKU-MUG-01": cost },
      });
      const suggested = suggestProductPrice({
        reconciled: tenReconcile,
        sku: "SKU-MUG-01",
        cost,
        wantedProfitSatang: 10_000,
        asOfMs: AS_OF_MS,
      });

      expect(suggested.ok).toBe(true);
      if (!suggested.ok) return;
      expect(suggested.isEstimate).toBe(true);
      expect(suggested.suggestedPriceAfterDiscountSatang).toBe(30_800);
      expect(suggested.orderCount).toBe(10);
      expect(suggested.periodStartMs).toBe(AS_OF_MS - SUGGESTED_PRICE_WINDOW_MS);
      expect(suggested.periodEndMs).toBe(AS_OF_MS);
      expect(suggested.feeRateBasisPoints).toBe(1621);
      expect(formatMoney(suggested.suggestedPriceAfterDiscountSatang)).toBe("฿308");
    });

    it("produces the same 30,800 suggested price when the 2,000 seller voucher is order-level only", () => {
      const orders: PaidOrder[] = [];
      const orderLines: OrderLine[] = [];
      for (let i = 1; i <= 10; i++) {
        const id = `SHP-VCH-${i}`;
        orders.push(makeWorkedOrder(id, AS_OF_MS - i * DAY_MS));
        // Order file shows gross 29,000 without breaking down the order-level 2,000 voucher.
        orderLines.push({
          marketplace: "shopee",
          orderId: id,
          sku: "SKU-MUG-01",
          productName: "Ceramic Mug",
          quantity: 1,
          grossSatang: 29_000,
          sellerDiscountSatang: 0,
        });
      }
      const cost: ProductCost = { productCostSatang: 15_000, packingCostSatang: 800 };
      const reconciled = reconcilePayouts({ orders, orderLines, costs: { "SKU-MUG-01": cost } });
      expect(reconciled.products[0]!.priceAfterDiscountSatang).toBe(270_000);
      const suggested = suggestProductPrice({
        reconciled,
        sku: "SKU-MUG-01",
        cost,
        wantedProfitSatang: 10_000,
        asOfMs: AS_OF_MS,
      });
      expect(suggested.ok).toBe(true);
      if (!suggested.ok) return;
      expect(suggested.suggestedPriceAfterDiscountSatang).toBe(30_800);
    });
  });

  describe("satang check: exactness, negative payouts, refunds, and one-satang mismatches", () => {
    it("accepts a negative payout caused by return shipping after a full refund", () => {
      const fullRefund: PaidOrder = {
        marketplace: "lazada",
        orderId: "LZD-FULL-01",
        paidAt: AS_OF_MS - DAY_MS,
        grossSatang: 29_000,
        sellerDiscountSatang: 2_000,
        refundSatang: 27_000,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [
          { kind: "commission", label: "Commission", satang: 2_160, credit: false },
          { kind: "commission", label: "Commission Credit", satang: 2_160, credit: true },
          { kind: "return_shipping", label: "Return Shipping Fee", satang: 3_500, credit: false },
        ],
        paidOutSatang: -3_500,
      };
      const check = checkPaidOrder(fullRefund);
      expect(check.ok).toBe(true);
      if (!check.ok) return;
      expect(check.netFeesSatang).toBe(3_500);
      expect(check.chargedFeesSatang).toBe(5_660);
      expect(check.creditedFeesSatang).toBe(2_160);
      expect(check.expectedPaidOutSatang).toBe(-3_500);
      expect(formatSignedMoney(check.expectedPaidOutSatang)).toBe("-฿35");

      const rec = reconcilePayouts({ orders: [fullRefund] });
      expect(rec.verifiedOrders).toHaveLength(1);
      expect(rec.doesNotAddUp).toEqual([]);
      expect(rec.summary.paidOutSatang).toBe(-3_500);
      // Refunded commission stays visible as a zero-net row instead of disappearing.
      expect(rec.feesByKind.map((f) => [f.kind, f.netSatang])).toEqual([
        ["return_shipping", 3_500],
        ["commission", 0],
      ]);
    });

    it("accepts a standalone negative adjustment order with zero gross", () => {
      const negOnly: PaidOrder = {
        marketplace: "tiktok",
        orderId: "TT-NEG-01",
        paidAt: null,
        grossSatang: 0,
        sellerDiscountSatang: 0,
        refundSatang: 0,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [{ kind: "return_shipping", label: "Return freight", satang: 4_200, credit: false }],
        paidOutSatang: -4_200,
      };
      const check = checkPaidOrder(negOnly);
      expect(check.ok).toBe(true);
      if (!check.ok) return;
      expect(check.expectedPaidOutSatang).toBe(-4_200);
    });

    it("handles a partial refund with platform support and buyer shipping accurately", () => {
      const partRefund: PaidOrder = {
        marketplace: "shopee",
        orderId: "SHP-PART-01",
        paidAt: AS_OF_MS - DAY_MS,
        grossSatang: 29_000,
        sellerDiscountSatang: 2_000,
        refundSatang: 10_000,
        platformSupportSatang: 1_500,
        buyerShippingSatang: 2_500,
        fees: [
          { kind: "commission", label: "Commission", satang: 1_360, credit: false },
          { kind: "shipping", label: "Actual shipping", satang: 2_500, credit: false },
        ],
        // 29000 - 2000 - 10000 + 1500 + 2500 - 3860 = 17140
        paidOutSatang: 17_140,
      };
      const rec = reconcilePayouts({
        orders: [partRefund],
        orderLines: [makeWorkedLine("SHP-PART-01")],
        costs: { "SKU-MUG-01": { productCostSatang: 15_000, packingCostSatang: 2_500 } },
      });
      expect(rec.doesNotAddUp).toEqual([]);
      expect(rec.summary.paidOutSatang).toBe(17_140);
      expect(rec.products[0]!.afterFeesSatang).toBe(17_140);
      expect(rec.products[0]!.profitSatang).toBe(-360);
      expect(rec.products[0]!.isLosingMoney).toBe(true);
      expect(rec.products[0]!.lossBasis).toBe("profit");
      expect(rec.losingProducts).toHaveLength(1);
    });

    it("puts a one-satang mismatch under doesNotAddUp without adjusting it or counting it in profit", () => {
      const good = makeWorkedOrder("SHP-OK-1");
      const lowByOne: PaidOrder = { ...makeWorkedOrder("SHP-OFF-MINUS1"), paidOutSatang: 22_622 };
      const highByOne: PaidOrder = { ...makeWorkedOrder("SHP-OFF-PLUS1"), paidOutSatang: 22_624 };

      const rec = reconcilePayouts({
        orders: [good, lowByOne, highByOne],
        orderLines: [
          makeWorkedLine("SHP-OK-1"),
          makeWorkedLine("SHP-OFF-MINUS1"),
          makeWorkedLine("SHP-OFF-PLUS1"),
        ],
        costs: { "SKU-MUG-01": { productCostSatang: 15_000, packingCostSatang: 800 } },
      });

      expect(rec.verifiedOrders.map((o) => o.order.orderId)).toEqual(["SHP-OK-1"]);
      expect(rec.summary.orderCount).toBe(1);
      expect(rec.summary.paidOutSatang).toBe(22_623);
      expect(rec.products[0]!.orderCount).toBe(1);
      expect(rec.products[0]!.profitSatang).toBe(6_823);

      expect(rec.doesNotAddUp).toHaveLength(2);
      expect(rec.doesNotAddUp[0]).toMatchObject({
        reason: "mismatch",
        expectedPaidOutSatang: 22_623,
        paidOutSatang: 22_622,
        differenceSatang: -1,
      });
      expect(rec.doesNotAddUp[1]).toMatchObject({
        reason: "mismatch",
        expectedPaidOutSatang: 22_623,
        paidOutSatang: 22_624,
        differenceSatang: 1,
      });
      // Original order objects are untouched.
      expect(lowByOne.paidOutSatang).toBe(22_622);
      expect(highByOne.paidOutSatang).toBe(22_624);
    });

    it("rejects non-integer, negative magnitude, and unknown fields into doesNotAddUp fail-closed", () => {
      const badOrders = [
        { ...makeWorkedOrder("SHP-FLOAT"), grossSatang: 29_000.5 },
        { ...makeWorkedOrder("SHP-NEG-FEE"), fees: [{ kind: "commission" as const, label: "C", satang: -100, credit: false }] },
        { ...makeWorkedOrder("SHP-NAN"), paidOutSatang: Number.NaN },
        { ...makeWorkedOrder("SHP-NEG-DISC"), sellerDiscountSatang: -50 },
        { ...makeWorkedOrder(""), grossSatang: 100, paidOutSatang: 100 },
        { ...makeWorkedOrder("SHP-BAD-MKT"), marketplace: "ebay" as unknown as "shopee" },
      ];
      const rec = reconcilePayouts({ orders: badOrders });
      expect(rec.verifiedOrders).toEqual([]);
      expect(rec.doesNotAddUp).toHaveLength(badOrders.length);
      for (const bad of rec.doesNotAddUp) {
        expect(bad.reason).toBe("invalid_order");
        expect(bad.expectedPaidOutSatang).toBeNull();
        expect(bad.differenceSatang).toBeNull();
      }
    });
  });

  describe("unknown fees", () => {
    it("preserves unknown fees under their exact file names and never drops them", () => {
      const order: PaidOrder = {
        marketplace: "tiktok",
        orderId: "TT-UNK-01",
        paidAt: AS_OF_MS - DAY_MS,
        grossSatang: 50_000,
        sellerDiscountSatang: 0,
        refundSatang: 0,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [
          { kind: "commission", label: "Platform commission", satang: 2_500, credit: false },
          { kind: "other", label: "Flash Campaign Co-Fund", satang: 3_000, credit: false },
          { kind: "other", label: "Mystery Handling Levy", satang: 750, credit: false },
        ],
        paidOutSatang: 43_750,
      };
      const rec = reconcilePayouts({ orders: [order] });
      expect(rec.doesNotAddUp).toEqual([]);
      // Sorted largest net fee first: Flash Campaign Co-Fund (3000), commission (2500), Mystery Handling Levy (750).
      expect(rec.feesByKind.map((row) => ({ kind: row.kind, label: row.label, net: row.netSatang }))).toEqual([
        { kind: "other", label: "Flash Campaign Co-Fund", net: 3_000 },
        { kind: "commission", label: null, net: 2_500 },
        { kind: "other", label: "Mystery Handling Levy", net: 750 },
      ]);
      expect(rec.unknownFees).toHaveLength(2);
      expect(rec.unknownFees[0]!.orderKeys).toEqual([orderKey("tiktok", "TT-UNK-01")]);
    });
  });

  describe("repeats across files", () => {
    it("counts an identical repeated order across two files once", () => {
      const order = makeWorkedOrder("SHP-DUP-01");
      const files: PayoutFile[] = [
        { fileId: "f1", fileName: "shopee-nov.xlsx", importedAt: AS_OF_MS - 10 * DAY_MS, orders: [order] },
        { fileId: "f2", fileName: "shopee-dec.xlsx", importedAt: AS_OF_MS - 2 * DAY_MS, orders: [order] },
      ];
      const rec = reconcilePayouts({ files });
      expect(rec.verifiedOrders).toHaveLength(1);
      expect(rec.verifiedOrders[0]!.fileId).toBe("f2");
      expect(rec.summary.paidOutSatang).toBe(22_623);
      expect(rec.repeatedOrders).toHaveLength(1);
      expect(rec.repeatedOrders[0]!.differs).toBe(false);
      expect(rec.conflictingRepeats).toEqual([]);
    });

    it("uses the newer file and shows both versions when a repeated order differs across files", () => {
      const olderOrder = makeWorkedOrder("SHP-DIFF-01");
      // Newer export includes a late 500 satang adjustment fee.
      const newerOrder: PaidOrder = {
        ...olderOrder,
        fees: [
          ...olderOrder.fees,
          { kind: "adjustment", label: "Shipping weight adjustment", satang: 500, credit: false },
        ],
        paidOutSatang: 22_123,
      };
      // Pass newer file first in array to prove `importedAt` (not array order) decides newer.
      const files: PayoutFile[] = [
        { fileId: "f-new", fileName: "shopee-dec-v2.xlsx", importedAt: AS_OF_MS - DAY_MS, orders: [newerOrder] },
        { fileId: "f-old", fileName: "shopee-dec-v1.xlsx", importedAt: AS_OF_MS - 5 * DAY_MS, orders: [olderOrder] },
      ];
      const rec = reconcilePayouts({ files });
      expect(rec.verifiedOrders).toHaveLength(1);
      expect(rec.verifiedOrders[0]!.fileId).toBe("f-new");
      expect(rec.summary.paidOutSatang).toBe(22_123);
      expect(rec.conflictingRepeats).toHaveLength(1);
      expect(rec.conflictingRepeats[0]!.selected.fileId).toBe("f-new");
      expect(rec.conflictingRepeats[0]!.versions.map((v) => ({
        fileId: v.fileId,
        paidOutSatang: v.order.paidOutSatang,
      }))).toEqual([
        { fileId: "f-new", paidOutSatang: 22_123 },
        { fileId: "f-old", paidOutSatang: 22_623 },
      ]);
    });

    it("keeps identical order IDs from different marketplaces separate", () => {
      const shopeeOrder = makeWorkedOrder("ORD-999");
      const lazadaOrder: PaidOrder = { ...makeWorkedOrder("ORD-999"), marketplace: "lazada" };
      const dedup = deduplicatePayoutFiles([
        { fileId: "f1", fileName: "s.xlsx", importedAt: 1, orders: [shopeeOrder] },
        { fileId: "f2", fileName: "l.xlsx", importedAt: 2, orders: [lazadaOrder] },
      ]);
      expect(dedup.active).toHaveLength(2);
      expect(dedup.repeated).toEqual([]);
    });

    it("fails closed into doesNotAddUp when the newer copy fails the satang check even if the older passed", () => {
      const olderGood = makeWorkedOrder("SHP-REG-01");
      const newerBad: PaidOrder = { ...olderGood, paidOutSatang: 22_622 };
      const rec = reconcilePayouts({
        files: [
          { fileId: "old", fileName: "old.xlsx", importedAt: 100, orders: [olderGood] },
          { fileId: "new", fileName: "new.xlsx", importedAt: 200, orders: [newerBad] },
        ],
      });
      expect(rec.verifiedOrders).toEqual([]);
      expect(rec.doesNotAddUp).toHaveLength(1);
      expect(rec.doesNotAddUp[0]!.fileId).toBe("new");
      expect(rec.doesNotAddUp[0]!.differenceSatang).toBe(-1);
      expect(rec.conflictingRepeats).toHaveLength(1);
    });
  });

  describe("largest-remainder fee allocation across order lines", () => {
    it("splits fees across three equal lines with a remainder so parts add up exactly", () => {
      expect(allocateByLargestRemainder(1_000, [10_000, 10_000, 10_000])).toEqual([334, 333, 333]);
      expect(allocateByLargestRemainder(1_001, [10_000, 10_000, 10_000])).toEqual([334, 334, 333]);
      expect(allocateByLargestRemainder(-100, [10_000, 10_000, 10_000])).toEqual([-34, -33, -33]);
      expect(allocateByLargestRemainder(100, [10_000, 20_000, 30_000])).toEqual([17, 33, 50]);
      expect(allocateByLargestRemainder(100, [0, 10_000, 10_000])).toEqual([0, 50, 50]);

      const threeLineOrder: PaidOrder = {
        marketplace: "shopee",
        orderId: "SHP-3LINE-01",
        paidAt: AS_OF_MS - DAY_MS,
        grossSatang: 30_000,
        sellerDiscountSatang: 0,
        refundSatang: 0,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [{ kind: "commission", label: "Commission", satang: 1_000, credit: false }],
        paidOutSatang: 29_000,
      };
      const lines: OrderLine[] = [
        { marketplace: "shopee", orderId: "SHP-3LINE-01", sku: "SKU-A", productName: "Item A", quantity: 1, grossSatang: 10_000, sellerDiscountSatang: 0 },
        { marketplace: "shopee", orderId: "SHP-3LINE-01", sku: "SKU-B", productName: "Item B", quantity: 1, grossSatang: 10_000, sellerDiscountSatang: 0 },
        { marketplace: "shopee", orderId: "SHP-3LINE-01", sku: "SKU-C", productName: "Item C", quantity: 1, grossSatang: 10_000, sellerDiscountSatang: 0 },
      ];
      const check = checkPaidOrder(threeLineOrder);
      expect(check.ok).toBe(true);
      if (!check.ok) return;

      const allocated = allocateOrderLines(check, lines);
      expect(allocated.map((a) => a.allocatedFeesSatang)).toEqual([334, 333, 333]);
      expect(allocated.map((a) => a.allocatedPaidOutSatang)).toEqual([9_666, 9_667, 9_667]);
      expect(allocated.reduce((s, a) => s + a.allocatedFeesSatang, 0)).toBe(1_000);
      expect(allocated.reduce((s, a) => s + a.allocatedPaidOutSatang, 0)).toBe(29_000);
    });

    it("avoids the Alabama paradox when splitting mixed price-based and fixed fees", () => {
      const order: PaidOrder = {
        marketplace: "shopee",
        orderId: "SHP-MIX-01",
        paidAt: AS_OF_MS - DAY_MS,
        grossSatang: 14_000,
        sellerDiscountSatang: 0,
        refundSatang: 0,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [
          { kind: "commission", label: "Commission", satang: 10, credit: false },
          { kind: "shipping", label: "Shipping", satang: 1, credit: false },
        ],
        paidOutSatang: 13_989,
      };
      const lines: OrderLine[] = [
        { marketplace: "shopee", orderId: "SHP-MIX-01", sku: "A", productName: "A", quantity: 1, grossSatang: 6_000, sellerDiscountSatang: 0 },
        { marketplace: "shopee", orderId: "SHP-MIX-01", sku: "B", productName: "B", quantity: 1, grossSatang: 6_000, sellerDiscountSatang: 0 },
        { marketplace: "shopee", orderId: "SHP-MIX-01", sku: "C", productName: "C", quantity: 1, grossSatang: 2_000, sellerDiscountSatang: 0 },
      ];
      const check = checkPaidOrder(order);
      expect(check.ok).toBe(true);
      if (!check.ok) return;

      const allocated = allocateOrderLines(check, lines);
      for (const a of allocated) {
        expect(a.allocatedPriceBasedFeesSatang).toBeGreaterThanOrEqual(0);
        expect(a.allocatedFixedFeesSatang).toBeGreaterThanOrEqual(0);
        expect(a.allocatedPriceBasedFeesSatang + a.allocatedFixedFeesSatang).toBe(a.allocatedFeesSatang);
      }
      expect(allocated.reduce((s, a) => s + a.allocatedFeesSatang, 0)).toBe(11);
      expect(allocated.reduce((s, a) => s + a.allocatedPaidOutSatang, 0)).toBe(13_989);
    });
  });

  describe("costs and missing cost semantics", () => {
    it("marks missing or partial costs as cost_not_set with null profit and never treats them as zero", () => {
      const order = makeWorkedOrder("SHP-NOCOST-1");
      const line = makeWorkedLine("SHP-NOCOST-1", "SKU-NOCOST");
      const recNone = reconcilePayouts({ orders: [order], orderLines: [line] });
      expect(recNone.products[0]).toMatchObject({
        sku: "SKU-NOCOST",
        afterFeesSatang: 22_623,
        costStatus: "cost_not_set",
        unitProductCostSatang: null,
        unitPackingCostSatang: null,
        totalCostSatang: null,
        profitSatang: null,
        isLosingMoney: false,
        lossBasis: null,
      });

      const recPartial = reconcilePayouts({
        orders: [order],
        orderLines: [line],
        costs: { "SKU-NOCOST": { productCostSatang: 15_000, packingCostSatang: null } },
      });
      expect(recPartial.products[0]!.costStatus).toBe("cost_not_set");
      expect(recPartial.products[0]!.profitSatang).toBeNull();

      // Explicit zero costs are honored as set (0 is distinct from null).
      const recZero = reconcilePayouts({
        orders: [order],
        orderLines: [line],
        costs: { "SKU-NOCOST": { productCostSatang: 0, packingCostSatang: 0 } },
      });
      expect(recZero.products[0]!.costStatus).toBe("set");
      expect(recZero.products[0]!.totalCostSatang).toBe(0);
      expect(recZero.products[0]!.profitSatang).toBe(22_623);
    });

    it("still flags a product as losing money when after-fees payout is negative without costs set", () => {
      const lossOrder: PaidOrder = {
        marketplace: "shopee",
        orderId: "SHP-LOSS-01",
        paidAt: AS_OF_MS - DAY_MS,
        grossSatang: 10_000,
        sellerDiscountSatang: 0,
        refundSatang: 10_000,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [{ kind: "return_shipping", label: "Return shipping", satang: 3_000, credit: false }],
        paidOutSatang: -3_000,
      };
      const rec = reconcilePayouts({
        orders: [lossOrder],
        orderLines: [{
          marketplace: "shopee",
          orderId: "SHP-LOSS-01",
          sku: "SKU-LOSS",
          productName: "Fragile Vase",
          quantity: 1,
          grossSatang: 10_000,
          sellerDiscountSatang: 0,
        }],
      });
      expect(rec.products[0]!.costStatus).toBe("cost_not_set");
      expect(rec.products[0]!.profitSatang).toBeNull();
      expect(rec.products[0]!.afterFeesSatang).toBe(-3_000);
      expect(rec.products[0]!.isLosingMoney).toBe(true);
      expect(rec.products[0]!.lossBasis).toBe("after_fees");
      expect(rec.losingProducts).toHaveLength(1);
    });
  });

  describe("suggested price rules and edge cases", () => {
    it("refuses under 10 orders in the trailing 30 days and names the period", () => {
      const orders: PaidOrder[] = [];
      const orderLines: OrderLine[] = [];
      for (let i = 1; i <= 9; i++) {
        const id = `SHP-FEW-${i}`;
        orders.push(makeWorkedOrder(id, AS_OF_MS - i * DAY_MS));
        orderLines.push(makeWorkedLine(id));
      }
      // 10th order is 31 days old -> outside the 30-day window.
      orders.push(makeWorkedOrder("SHP-OLD-10", AS_OF_MS - 31 * DAY_MS));
      orderLines.push(makeWorkedLine("SHP-OLD-10"));
      // 11th order has null paidAt -> cannot be confirmed in window.
      orders.push(makeWorkedOrder("SHP-NULL-11", null));
      orderLines.push(makeWorkedLine("SHP-NULL-11"));
      // 12th order fails the satang check -> excluded.
      orders.push({ ...makeWorkedOrder("SHP-BAD-12", AS_OF_MS - DAY_MS), paidOutSatang: 22_622 });
      orderLines.push(makeWorkedLine("SHP-BAD-12"));

      const reconciled = reconcilePayouts({ orders, orderLines });
      const res = suggestProductPrice({
        reconciled,
        sku: "SKU-MUG-01",
        cost: { productCostSatang: 15_000, packingCostSatang: 800 },
        wantedProfitSatang: 10_000,
        asOfMs: AS_OF_MS,
      });
      expect(res).toEqual({
        ok: false,
        isEstimate: true,
        reason: "too_few_orders",
        orderCount: 9,
        minOrders: SUGGESTED_PRICE_MIN_ORDERS,
        periodStartMs: AS_OF_MS - SUGGESTED_PRICE_WINDOW_MS,
        periodEndMs: AS_OF_MS,
      });
    });

    it("refuses when cost is not set and avoids float overshoot on exact baht boundaries", () => {
      const noCost = estimatePriceFromHistory({
        productCostSatang: null,
        packingCostSatang: 800,
        wantedProfitSatang: 10_000,
        orderCount: 10,
        unitCount: 10,
        priceAfterDiscountSatang: 270_000,
        priceBasedFeesSatang: 43_770,
        fixedFeesSatang: 0,
        periodStartMs: AS_OF_MS - SUGGESTED_PRICE_WINDOW_MS,
        periodEndMs: AS_OF_MS,
      });
      expect(noCost.ok).toBe(false);
      if (!noCost.ok) expect(noCost.reason).toBe("cost_not_set");

      // Exact boundary: (8000 + 0 + 0 + 2000) / (1 - 0.2) = 10000 / 0.8 = 12500 exactly (must NOT round up to 12600).
      const exactBaht = estimatePriceFromHistory({
        productCostSatang: 8_000,
        packingCostSatang: 0,
        wantedProfitSatang: 2_000,
        orderCount: 10,
        unitCount: 10,
        priceAfterDiscountSatang: 100_000,
        priceBasedFeesSatang: 20_000,
        fixedFeesSatang: 0,
        periodStartMs: AS_OF_MS - SUGGESTED_PRICE_WINDOW_MS,
        periodEndMs: AS_OF_MS,
      });
      expect(exactBaht.ok).toBe(true);
      if (exactBaht.ok) {
        expect(exactBaht.suggestedPriceAfterDiscountSatang).toBe(12_500);
      }

      // 100% fee rate cannot be solved.
      const impossible = estimatePriceFromHistory({
        productCostSatang: 8_000,
        packingCostSatang: 0,
        wantedProfitSatang: 2_000,
        orderCount: 10,
        unitCount: 10,
        priceAfterDiscountSatang: 100_000,
        priceBasedFeesSatang: 100_000,
        fixedFeesSatang: 0,
        periodStartMs: AS_OF_MS - SUGGESTED_PRICE_WINDOW_MS,
        periodEndMs: AS_OF_MS,
      });
      expect(impossible.ok).toBe(false);
      if (!impossible.ok) expect(impossible.reason).toBe("rate_out_of_range");
    });

    it("includes fixed per-unit fees in the numerator", () => {
      // Worked numbers plus 2,000 satang fixed shipping per unit:
      // (15000 + 800 + 2000 + 10000) / (22623 / 27000) = 27800 * 27000 / 22623 = 33178.62 -> 33,200
      const withFixed = estimatePriceFromHistory({
        productCostSatang: 15_000,
        packingCostSatang: 800,
        wantedProfitSatang: 10_000,
        orderCount: 10,
        unitCount: 10,
        priceAfterDiscountSatang: 270_000,
        priceBasedFeesSatang: 43_770,
        fixedFeesSatang: 20_000,
        periodStartMs: AS_OF_MS - SUGGESTED_PRICE_WINDOW_MS,
        periodEndMs: AS_OF_MS,
      });
      expect(withFixed.ok).toBe(true);
      if (withFixed.ok) {
        expect(withFixed.suggestedPriceAfterDiscountSatang).toBe(33_200);
        expect(withFixed.averageFixedFeePerUnitSatang).toBe(2_000);
      }
    });
  });

  describe("formula-safe CSV export", () => {
    it("neutralizes spreadsheet formulas in product names and order IDs", () => {
      expect(csvTextCell('=HYPERLINK("https://example.invalid","click")')).toBe(
        '"\'=HYPERLINK(""https://example.invalid"",""click"")"',
      );
      expect(csvTextCell("+SUM(A1:A2)")).toBe("'+SUM(A1:A2)");
      expect(csvTextCell("-1+1")).toBe("'-1+1");
      expect(csvTextCell("@IMPORTXML()")).toBe("'@IMPORTXML()");
      expect(csvTextCell("  =1+1")).toBe("'  =1+1");

      const order = makeWorkedOrder("=ORD-1");
      const rec = reconcilePayouts({
        orders: [order],
        orderLines: [{
          marketplace: "shopee",
          orderId: "=ORD-1",
          sku: "=SKU-1",
          productName: '=HYPERLINK("https://example.invalid","open")',
          quantity: 1,
          grossSatang: 29_000,
          sellerDiscountSatang: 2_000,
        }],
      });

      const ordersCsv = payoutOrdersCsv(rec.verifiedOrders, rec.doesNotAddUp);
      expect(ordersCsv).toContain("shopee,'=ORD-1,verified,290.00,20.00,0.00,0.00,0.00,43.77,226.23,0.00,single");

      const productsCsv = payoutProductsCsv(rec.products);
      expect(productsCsv).toContain('\'=SKU-1,"\'=HYPERLINK(""https://example.invalid"",""open"")",1,1,270.00,43.77,226.23,cost_not_set,,');
    });
  });
});
