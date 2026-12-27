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
  paidOrdersEqual,
  payoutOrdersCsv,
  payoutProductsCsv,
  reconcilePayouts,
  SUGGESTED_PRICE_MIN_ORDERS,
  SUGGESTED_PRICE_WINDOW_MS,
  suggestProductPrice,
  UNKNOWN_FEE_FALLBACK_LABEL,
  type OrderFile,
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
      expect(suggested.marketplaces).toEqual(["shopee"]);
      expect(suggested.periodStartMs).toBe(AS_OF_MS - SUGGESTED_PRICE_WINDOW_MS);
      expect(suggested.periodEndMs).toBe(AS_OF_MS);
      expect(suggested.feeRateBasisPoints).toBe(1621);
      expect(formatMoney(suggested.suggestedPriceAfterDiscountSatang)).toBe("฿308");
    });

    it("produces the same 30,800 suggested price and consistent row discounts for order-level vouchers", () => {
      const orders: PaidOrder[] = [];
      const orderLines: OrderLine[] = [];
      for (let i = 1; i <= 10; i++) {
        const id = `SHP-VCH-${i}`;
        orders.push(makeWorkedOrder(id, AS_OF_MS - i * DAY_MS));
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
      const row = reconciled.products[0]!;
      expect(row.grossSatang - row.sellerDiscountSatang).toBe(row.priceAfterDiscountSatang);
      expect(row.priceAfterDiscountSatang).toBe(270_000);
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

    it("handles a partial refund on a single-line order accurately", () => {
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
        netFeesSatang: 4_377,
        expectedPaidOutSatang: 22_623,
        paidOutSatang: 22_622,
        differenceSatang: -1,
      });
      expect(rec.doesNotAddUp[1]).toMatchObject({
        reason: "mismatch",
        netFeesSatang: 4_377,
        expectedPaidOutSatang: 22_623,
        paidOutSatang: 22_624,
        differenceSatang: 1,
      });
      expect(lowByOne.paidOutSatang).toBe(22_622);
      expect(highByOne.paidOutSatang).toBe(22_624);
    });

    it("rejects non-integer, negative magnitude, seller discount above gross, overflow, and unknown fields fail-closed", () => {
      const badOrders: PaidOrder[] = [
        { ...makeWorkedOrder("SHP-FLOAT"), grossSatang: 29_000.5 },
        { ...makeWorkedOrder("SHP-NEG-FEE"), fees: [{ kind: "commission", label: "C", satang: -100, credit: false }] },
        { ...makeWorkedOrder("SHP-NAN"), paidOutSatang: Number.NaN },
        { ...makeWorkedOrder("SHP-NEG-DISC"), sellerDiscountSatang: -50 },
        { ...makeWorkedOrder("SHP-DISC-GT-GROSS"), grossSatang: 100, sellerDiscountSatang: 500, fees: [], paidOutSatang: -400 },
        { ...makeWorkedOrder(""), grossSatang: 100, paidOutSatang: 100 },
        { ...makeWorkedOrder("SHP-BAD-MKT"), marketplace: "ebay" as unknown as "shopee" },
        {
          marketplace: "shopee",
          orderId: "SHP-OVERFLOW",
          paidAt: null,
          grossSatang: Number.MAX_SAFE_INTEGER,
          sellerDiscountSatang: 0,
          refundSatang: 0,
          platformSupportSatang: Number.MAX_SAFE_INTEGER,
          buyerShippingSatang: 0,
          fees: [],
          paidOutSatang: Number.MAX_SAFE_INTEGER,
        },
      ];
      const rec = reconcilePayouts({ orders: badOrders });
      expect(rec.verifiedOrders).toEqual([]);
      expect(rec.doesNotAddUp).toHaveLength(badOrders.length);
      for (const bad of rec.doesNotAddUp) {
        expect(bad.reason).toBe("invalid_order");
        expect(bad.expectedPaidOutSatang).toBeNull();
        expect(bad.differenceSatang).toBeNull();
      }
      const overflowRow = rec.doesNotAddUp.find((row) => row.order.orderId === "SHP-OVERFLOW");
      expect(overflowRow?.invalidField).toBe("overflow");
    });
  });

  describe("unknown fees", () => {
    it("preserves unknown fees under their exact file names and gives a fallback for blank names", () => {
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
          { kind: "other", label: "   ", satang: 750, credit: false },
        ],
        paidOutSatang: 43_750,
      };
      const rec = reconcilePayouts({ orders: [order] });
      expect(rec.doesNotAddUp).toEqual([]);
      expect(rec.feesByKind.map((row) => ({ kind: row.kind, label: row.label, net: row.netSatang }))).toEqual([
        { kind: "other", label: "Flash Campaign Co-Fund", net: 3_000 },
        { kind: "commission", label: null, net: 2_500 },
        { kind: "other", label: UNKNOWN_FEE_FALLBACK_LABEL, net: 750 },
      ]);
      expect(rec.unknownFees).toHaveLength(2);
      expect(rec.unknownFees[1]!.labels).toEqual([UNKNOWN_FEE_FALLBACK_LABEL]);
      expect(rec.unknownFees[0]!.orderKeys).toEqual([orderKey("tiktok", "TT-UNK-01")]);
    });
  });

  describe("repeats across files and conflicts within one file", () => {
    it("counts an identical repeated order across two files once even if fee order differs", () => {
      const orderA = makeWorkedOrder("SHP-DUP-01");
      const orderB: PaidOrder = { ...orderA, fees: [...orderA.fees].reverse() };
      expect(paidOrdersEqual(orderA, orderB)).toBe(true);

      const files: PayoutFile[] = [
        { fileId: "f1", fileName: "shopee-nov.xlsx", importedAt: AS_OF_MS - 10 * DAY_MS, orders: [orderA] },
        { fileId: "f2", fileName: "shopee-dec.xlsx", importedAt: AS_OF_MS - 2 * DAY_MS, orders: [orderB] },
      ];
      const rec = reconcilePayouts({ files });
      expect(rec.verifiedOrders).toHaveLength(1);
      expect(rec.verifiedOrders[0]!.fileId).toBe("f2");
      expect(rec.summary.paidOutSatang).toBe(22_623);
      expect(rec.repeatedOrders).toHaveLength(1);
      expect(rec.repeatedOrders[0]!.differs).toBe(false);
      expect(rec.conflictingRepeats).toEqual([]);
    });

    it("uses the newer file (preferring statementAt over importedAt) and shows both versions when copies differ", () => {
      const olderOrder = makeWorkedOrder("SHP-DIFF-01");
      const newerOrder: PaidOrder = {
        ...olderOrder,
        fees: [
          ...olderOrder.fees,
          { kind: "adjustment", label: "Shipping weight adjustment", satang: 500, credit: false },
        ],
        paidOutSatang: 22_123,
      };
      // Old statement re-imported later must NOT beat the newer statement.
      const files: PayoutFile[] = [
        {
          fileId: "f-old-reimport",
          fileName: "shopee-nov.xlsx",
          importedAt: AS_OF_MS,
          statementAt: AS_OF_MS - 20 * DAY_MS,
          orders: [olderOrder],
        },
        {
          fileId: "f-new",
          fileName: "shopee-dec.xlsx",
          importedAt: AS_OF_MS - 5 * DAY_MS,
          statementAt: AS_OF_MS - 2 * DAY_MS,
          orders: [newerOrder],
        },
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
        { fileId: "f-old-reimport", paidOutSatang: 22_623 },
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

    it("fails closed when newer copy is bad, and recovers when older copy was invalid and newer copy is valid", () => {
      const good = makeWorkedOrder("SHP-REG-01");
      const bad: PaidOrder = { ...good, paidOutSatang: 22_622 };

      const newerBad = reconcilePayouts({
        files: [
          { fileId: "old", fileName: "old.xlsx", importedAt: 100, orders: [good] },
          { fileId: "new", fileName: "new.xlsx", importedAt: 200, orders: [bad] },
        ],
      });
      expect(newerBad.verifiedOrders).toEqual([]);
      expect(newerBad.doesNotAddUp).toHaveLength(1);
      expect(newerBad.doesNotAddUp[0]!.fileId).toBe("new");

      const newerGood = reconcilePayouts({
        files: [
          { fileId: "old", fileName: "old.xlsx", importedAt: 100, orders: [bad] },
          { fileId: "new", fileName: "new.xlsx", importedAt: 200, orders: [good] },
        ],
      });
      expect(newerGood.verifiedOrders).toHaveLength(1);
      expect(newerGood.verifiedOrders[0]!.fileId).toBe("new");
      expect(newerGood.doesNotAddUp).toEqual([]);
      expect(newerGood.conflictingRepeats).toHaveLength(1);
    });

    it("refuses differing rows for the same order inside one file rather than letting the second overwrite the first", () => {
      const payoutRow = makeWorkedOrder("SHP-SAMEFILE-1");
      const adjustmentRow: PaidOrder = {
        marketplace: "shopee",
        orderId: "SHP-SAMEFILE-1",
        paidAt: AS_OF_MS - DAY_MS,
        grossSatang: 0,
        sellerDiscountSatang: 0,
        refundSatang: 0,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [{ kind: "adjustment", label: "Late shipping surcharge", satang: 300, credit: false }],
        paidOutSatang: -300,
      };
      const rec = reconcilePayouts({
        files: [{ fileId: "one", fileName: "dec.xlsx", importedAt: 100, orders: [payoutRow, adjustmentRow] }],
      });
      expect(rec.verifiedOrders).toEqual([]);
      expect(rec.summary.paidOutSatang).toBe(0);
      expect(rec.doesNotAddUp).toHaveLength(2);
      expect(rec.doesNotAddUp.every((row) => row.reason === "duplicate_in_file")).toBe(true);
    });
  });

  describe("order-line matching, de-duplication, and largest-remainder allocation", () => {
    it("deduplicates order lines when the same order file is imported twice", () => {
      const order = makeWorkedOrder("SHP-ORD-DUP");
      const line = makeWorkedLine("SHP-ORD-DUP");
      const orderFiles: OrderFile[] = [
        { fileId: "of1", fileName: "orders-1.xlsx", importedAt: 100, lines: [line] },
        { fileId: "of2", fileName: "orders-2.xlsx", importedAt: 200, lines: [line] },
      ];
      const rec = reconcilePayouts({
        orders: [order],
        orderFiles,
        costs: { "SKU-MUG-01": { productCostSatang: 15_000, packingCostSatang: 800 } },
      });
      expect(rec.products).toHaveLength(1);
      expect(rec.products[0]!.unitCount).toBe(1);
      expect(rec.products[0]!.totalCostSatang).toBe(15_800);
      expect(rec.products[0]!.profitSatang).toBe(6_823);
    });

    it("refuses order lines whose gross total does not match the order gross (missing or duplicate lines)", () => {
      const twoUnitOrder: PaidOrder = {
        marketplace: "shopee",
        orderId: "SHP-MISSING-LINE",
        paidAt: AS_OF_MS - DAY_MS,
        grossSatang: 58_000,
        sellerDiscountSatang: 0,
        refundSatang: 0,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [{ kind: "commission", label: "Commission", satang: 8_000, credit: false }],
        paidOutSatang: 50_000,
      };
      // Only 29,000 of the 58,000 gross is present in the order lines.
      const onlyOneLine: OrderLine = {
        marketplace: "shopee",
        orderId: "SHP-MISSING-LINE",
        sku: "SKU-MUG-01",
        productName: "Ceramic Mug",
        quantity: 1,
        grossSatang: 29_000,
        sellerDiscountSatang: 0,
      };
      const recMissing = reconcilePayouts({
        orders: [twoUnitOrder],
        orderLines: [onlyOneLine],
        costs: { "SKU-MUG-01": { productCostSatang: 15_000, packingCostSatang: 800 } },
      });
      expect(recMissing.products).toEqual([]);
      expect(recMissing.lineMismatchOrders).toEqual([
        {
          key: orderKey("shopee", "SHP-MISSING-LINE"),
          orderGrossSatang: 58_000,
          linesGrossSatang: 29_000,
          differenceSatang: -29_000,
        },
      ]);
      expect(recMissing.unmatchedOrderKeys).toContain(orderKey("shopee", "SHP-MISSING-LINE"));

      // Passing the same single line twice in a single flat array is also caught by the gross check.
      const single = makeWorkedOrder("SHP-FLAT-DUP");
      const dupLine = makeWorkedLine("SHP-FLAT-DUP");
      const recFlatDup = reconcilePayouts({
        orders: [single],
        orderLines: [dupLine, dupLine],
      });
      expect(recFlatDup.products).toEqual([]);
      expect(recFlatDup.lineMismatchOrders).toHaveLength(1);
    });

    it("leaves a multi-line order with a refund out of per-product profit instead of charging every product", () => {
      const order: PaidOrder = {
        marketplace: "shopee",
        orderId: "SHP-MULTI-REF",
        paidAt: AS_OF_MS - DAY_MS,
        grossSatang: 20_000,
        sellerDiscountSatang: 0,
        refundSatang: 10_000,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [{ kind: "commission", label: "Commission", satang: 800, credit: false }],
        paidOutSatang: 9_200,
      };
      const lines: OrderLine[] = [
        { marketplace: "shopee", orderId: "SHP-MULTI-REF", sku: "SKU-X", productName: "X", quantity: 1, grossSatang: 10_000, sellerDiscountSatang: 0 },
        { marketplace: "shopee", orderId: "SHP-MULTI-REF", sku: "SKU-Y", productName: "Y", quantity: 1, grossSatang: 10_000, sellerDiscountSatang: 0 },
      ];
      const rec = reconcilePayouts({ orders: [order], orderLines: lines });
      expect(rec.verifiedOrders).toHaveLength(1);
      expect(rec.summary.paidOutSatang).toBe(9_200);
      expect(rec.products).toEqual([]);
      expect(rec.multiLineRefundOrderKeys).toEqual([orderKey("shopee", "SHP-MULTI-REF")]);
      expect(rec.unmatchedOrderKeys).toEqual([orderKey("shopee", "SHP-MULTI-REF")]);
    });

    it("excludes an entire order from product profit if any one of its lines is invalid", () => {
      const order = makeWorkedOrder("SHP-BROKEN-LINE");
      const goodLine = makeWorkedLine("SHP-BROKEN-LINE");
      const badLine: OrderLine = { ...goodLine, quantity: 0 };
      const rec = reconcilePayouts({ orders: [order], orderLines: [goodLine, badLine] });
      expect(rec.products).toEqual([]);
      expect(rec.invalidOrderLines).toHaveLength(1);
      expect(rec.invalidOrderLines[0]!.invalidField).toBe("quantity");
      expect(rec.unmatchedOrderKeys).toEqual([orderKey("shopee", "SHP-BROKEN-LINE")]);
    });

    it("splits fees across three equal lines with a remainder and falls back to quantity weights on zero-price lines", () => {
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

      // Zero-price complimentary lines fall back to quantity weights (1:2).
      const giftOrder: PaidOrder = {
        marketplace: "shopee",
        orderId: "SHP-GIFT-01",
        paidAt: AS_OF_MS - DAY_MS,
        grossSatang: 0,
        sellerDiscountSatang: 0,
        refundSatang: 0,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [{ kind: "shipping", label: "Shipping", satang: 3_000, credit: false }],
        paidOutSatang: -3_000,
      };
      const giftCheck = checkPaidOrder(giftOrder);
      expect(giftCheck.ok).toBe(true);
      if (!giftCheck.ok) return;
      const giftAllocated = allocateOrderLines(giftCheck, [
        { marketplace: "shopee", orderId: "SHP-GIFT-01", sku: "G1", productName: "Gift 1", quantity: 1, grossSatang: 0, sellerDiscountSatang: 0 },
        { marketplace: "shopee", orderId: "SHP-GIFT-01", sku: "G2", productName: "Gift 2", quantity: 2, grossSatang: 0, sellerDiscountSatang: 0 },
      ]);
      expect(giftAllocated.map((a) => a.allocatedFeesSatang)).toEqual([1_000, 2_000]);
      expect(giftAllocated.map((a) => a.allocatedPaidOutSatang)).toEqual([-1_000, -2_000]);
    });

    it("keeps mixed price-based and fixed fee splits non-negative and exact on every line", () => {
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

  describe("costs: unset, invalid, and explicit zero", () => {
    it("distinguishes cost_not_set, invalid_cost, and explicit zero cost", () => {
      const order = makeWorkedOrder("SHP-NOCOST-1");
      const line = makeWorkedLine("SHP-NOCOST-1", "SKU-NOCOST");

      const recNone = reconcilePayouts({ orders: [order], orderLines: [line] });
      expect(recNone.products[0]).toMatchObject({
        costStatus: "cost_not_set",
        totalCostSatang: null,
        profitSatang: null,
        afterFeesSatang: 22_623,
      });

      const recPartial = reconcilePayouts({
        orders: [order],
        orderLines: [line],
        costs: { "SKU-NOCOST": { productCostSatang: 15_000, packingCostSatang: null } },
      });
      expect(recPartial.products[0]!.costStatus).toBe("cost_not_set");
      expect(recPartial.products[0]!.profitSatang).toBeNull();

      const recInvalid = reconcilePayouts({
        orders: [order],
        orderLines: [line],
        costs: { "SKU-NOCOST": { productCostSatang: -100, packingCostSatang: 500 } },
      });
      expect(recInvalid.products[0]!.costStatus).toBe("invalid_cost");
      expect(recInvalid.products[0]!.profitSatang).toBeNull();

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
    });
  });

  describe("suggested price rules, refunds, shipping offset, window edges, and marketplace filter", () => {
    it("excludes part refunds, full refunds, out-of-window orders, null paidAt, and failed checks", () => {
      const orders: PaidOrder[] = [];
      const orderLines: OrderLine[] = [];
      // 8 clean orders inside window plus exact boundary hits at periodStartMs and asOfMs (= 10 clean orders? Let's test 9 first).
      for (let i = 1; i <= 7; i++) {
        const id = `SHP-W-${i}`;
        orders.push(makeWorkedOrder(id, AS_OF_MS - i * DAY_MS));
        orderLines.push(makeWorkedLine(id));
      }
      // Exact lower and upper boundary timestamps (inclusive -> brings clean count to 9).
      orders.push(makeWorkedOrder("SHP-EDGE-START", AS_OF_MS - SUGGESTED_PRICE_WINDOW_MS));
      orderLines.push(makeWorkedLine("SHP-EDGE-START"));
      orders.push(makeWorkedOrder("SHP-EDGE-END", AS_OF_MS));
      orderLines.push(makeWorkedLine("SHP-EDGE-END"));

      // 1ms outside each boundary (excluded).
      orders.push(makeWorkedOrder("SHP-BEFORE", AS_OF_MS - SUGGESTED_PRICE_WINDOW_MS - 1));
      orderLines.push(makeWorkedLine("SHP-BEFORE"));
      orders.push(makeWorkedOrder("SHP-AFTER", AS_OF_MS + 1));
      orderLines.push(makeWorkedLine("SHP-AFTER"));

      // Null paidAt (excluded).
      orders.push(makeWorkedOrder("SHP-NULL", null));
      orderLines.push(makeWorkedLine("SHP-NULL"));

      // Failed satang check (excluded).
      orders.push({ ...makeWorkedOrder("SHP-BAD", AS_OF_MS - DAY_MS), paidOutSatang: 22_622 });
      orderLines.push(makeWorkedLine("SHP-BAD"));

      // Part refund with commission credit (must be excluded so it cannot lower the rate!).
      orders.push({
        marketplace: "shopee",
        orderId: "SHP-PART-REF",
        paidAt: AS_OF_MS - DAY_MS,
        grossSatang: 29_000,
        sellerDiscountSatang: 2_000,
        refundSatang: 13_500,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [
          { kind: "commission", label: "Commission", satang: 2_160, credit: false },
          { kind: "commission", label: "Commission credit", satang: 2_000, credit: true },
          { kind: "payment", label: "Payment", satang: 867, credit: false },
          { kind: "service", label: "Service", satang: 1_350, credit: false },
        ],
        paidOutSatang: 11_123,
      });
      orderLines.push(makeWorkedLine("SHP-PART-REF"));

      // Full refund (excluded).
      orders.push({
        marketplace: "shopee",
        orderId: "SHP-FULL-REF",
        paidAt: AS_OF_MS - DAY_MS,
        grossSatang: 29_000,
        sellerDiscountSatang: 2_000,
        refundSatang: 27_000,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [],
        paidOutSatang: 0,
      });
      orderLines.push(makeWorkedLine("SHP-FULL-REF"));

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

    it("offsets buyer-paid shipping against shipping deductions in suggested price", () => {
      const orders: PaidOrder[] = [];
      const orderLines: OrderLine[] = [];
      for (let i = 1; i <= 10; i++) {
        const id = `SHP-SHIP-${i}`;
        orders.push({
          ...makeWorkedOrder(id, AS_OF_MS - i * DAY_MS),
          buyerShippingSatang: 2_500,
          fees: [
            { kind: "commission", label: "Commission", satang: 2_160, credit: false },
            { kind: "payment", label: "Payment", satang: 867, credit: false },
            { kind: "service", label: "Service", satang: 1_350, credit: false },
            { kind: "shipping", label: "Shipping", satang: 2_500, credit: false },
          ],
          paidOutSatang: 22_623,
        });
        orderLines.push(makeWorkedLine(id));
      }
      const reconciled = reconcilePayouts({ orders, orderLines });
      const res = suggestProductPrice({
        reconciled,
        sku: "SKU-MUG-01",
        cost: { productCostSatang: 15_000, packingCostSatang: 800 },
        wantedProfitSatang: 10_000,
        asOfMs: AS_OF_MS,
      });
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      // Pass-through buyer shipping nets to 0 fixed cost, keeping the price at 30,800 (not 33,800).
      expect(res.averageFixedFeePerUnitSatang).toBe(0);
      expect(res.suggestedPriceAfterDiscountSatang).toBe(30_800);
    });

    it("filters by marketplace and reports which marketplaces entered the estimate", () => {
      const orders: PaidOrder[] = [];
      const orderLines: OrderLine[] = [];
      for (let i = 1; i <= 10; i++) {
        const sid = `SHP-MKT-${i}`;
        orders.push(makeWorkedOrder(sid, AS_OF_MS - i * DAY_MS));
        orderLines.push(makeWorkedLine(sid));
        const lid = `LZD-MKT-${i}`;
        orders.push({
          marketplace: "lazada",
          orderId: lid,
          paidAt: AS_OF_MS - i * DAY_MS,
          grossSatang: 29_000,
          sellerDiscountSatang: 2_000,
          refundSatang: 0,
          platformSupportSatang: 0,
          buyerShippingSatang: 0,
          fees: [{ kind: "commission", label: "Commission", satang: 2_700, credit: false }],
          paidOutSatang: 24_300,
        });
        orderLines.push({ ...makeWorkedLine(lid), marketplace: "lazada" });
      }
      const reconciled = reconcilePayouts({ orders, orderLines });
      const cost: ProductCost = { productCostSatang: 15_000, packingCostSatang: 800 };

      const lazadaOnly = suggestProductPrice({
        reconciled,
        sku: "SKU-MUG-01",
        cost,
        wantedProfitSatang: 10_000,
        asOfMs: AS_OF_MS,
        marketplace: "lazada",
      });
      expect(lazadaOnly.ok).toBe(true);
      if (lazadaOnly.ok) {
        // 10% rate: 25800 / 0.9 = 28666.67 -> 28,700
        expect(lazadaOnly.suggestedPriceAfterDiscountSatang).toBe(28_700);
        expect(lazadaOnly.marketplaces).toEqual(["lazada"]);
      }

      const combined = suggestProductPrice({
        reconciled,
        sku: "SKU-MUG-01",
        cost,
        wantedProfitSatang: 10_000,
        asOfMs: AS_OF_MS,
      });
      expect(combined.ok).toBe(true);
      if (combined.ok) {
        expect(combined.marketplaces).toEqual(["shopee", "lazada"]);
      }
    });

    it("refuses unset cost, zero suggested price, zero selling price, >= 100% rate, and overflow", () => {
      const base = {
        productCostSatang: 8_000 as number | null,
        packingCostSatang: 0 as number | null,
        wantedProfitSatang: 2_000,
        orderCount: 10,
        unitCount: 10,
        priceAfterDiscountSatang: 100_000,
        priceBasedFeesSatang: 20_000,
        fixedFeesSatang: 0,
        periodStartMs: AS_OF_MS - SUGGESTED_PRICE_WINDOW_MS,
        periodEndMs: AS_OF_MS,
      };

      const noCost = estimatePriceFromHistory({ ...base, productCostSatang: null });
      expect(noCost.ok ? null : noCost.reason).toBe("cost_not_set");

      const zeroAll = estimatePriceFromHistory({ ...base, productCostSatang: 0, packingCostSatang: 0, wantedProfitSatang: 0 });
      expect(zeroAll.ok ? null : zeroAll.reason).toBe("invalid_input");

      const zeroPrice = estimatePriceFromHistory({ ...base, priceAfterDiscountSatang: 0, priceBasedFeesSatang: 0 });
      expect(zeroPrice.ok ? null : zeroPrice.reason).toBe("rate_out_of_range");

      const fullRate = estimatePriceFromHistory({ ...base, priceBasedFeesSatang: 100_000 });
      expect(fullRate.ok ? null : fullRate.reason).toBe("rate_out_of_range");

      const overflow = estimatePriceFromHistory({
        ...base,
        productCostSatang: Number.MAX_SAFE_INTEGER,
        priceAfterDiscountSatang: 100_000,
        priceBasedFeesSatang: 99_999,
      });
      expect(overflow.ok ? null : overflow.reason).toBe("overflow");

      // Exact baht boundary: 10000 / 0.8 = 12500 exactly (no float overshoot to 12600).
      const exact = estimatePriceFromHistory(base);
      expect(exact.ok).toBe(true);
      if (exact.ok) expect(exact.suggestedPriceAfterDiscountSatang).toBe(12_500);
    });
  });

  describe("formula-safe CSV export", () => {
    it("neutralizes ASCII, whitespace-prefixed, and full-width formulas, strips file paths to basenames, and exports mismatches", () => {
      expect(csvTextCell('=HYPERLINK("https://example.invalid","click")')).toBe(
        '"\'=HYPERLINK(""https://example.invalid"",""click"")"',
      );
      expect(csvTextCell("+SUM(A1:A2)")).toBe("'+SUM(A1:A2)");
      expect(csvTextCell("-1+1")).toBe("'-1+1");
      expect(csvTextCell("@IMPORTXML()")).toBe("'@IMPORTXML()");
      expect(csvTextCell("\t=1+1")).toBe("'\t=1+1");
      expect(csvTextCell("\r=1+1")).toBe('"\'\r=1+1"');
      expect(csvTextCell("\u00a0=1+1")).toBe("'\u00a0=1+1");
      expect(csvTextCell("\u3000=1+1")).toBe("'\u3000=1+1");
      expect(csvTextCell("＝1+1")).toBe("'＝1+1");

      const good = makeWorkedOrder("=ORD-1");
      const mismatch: PaidOrder = { ...makeWorkedOrder("ORD-OFF"), paidOutSatang: 22_622 };
      const invalid = { ...makeWorkedOrder("ORD-BAD"), grossSatang: Number.NaN };

      const rec = reconcilePayouts({
        files: [{
          fileId: "f1",
          fileName: '/Users/example/exports/dec, "final"\nreport.xlsx',
          importedAt: AS_OF_MS,
          orders: [good, mismatch, invalid],
        }],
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
      // Full directory prefix must never reach the CSV; commas, quotes, and newlines are RFC-4180 escaped.
      expect(ordersCsv).not.toContain("/Users/example");
      expect(ordersCsv).toContain('"dec, ""final""\nreport.xlsx"');
      // Verified row includes expected == paid_out == 226.23 and difference 0.00.
      expect(ordersCsv).toContain("shopee,'=ORD-1,verified,290.00,20.00,0.00,0.00,0.00,43.77,226.23,226.23,0.00,");
      // Mismatch row includes net fees, expected payout, actual payout, and exact -0.01 difference.
      expect(ordersCsv).toContain("shopee,ORD-OFF,mismatch,290.00,20.00,0.00,0.00,0.00,43.77,226.23,226.22,-0.01,");
      // Invalid row leaves unreadable numeric cells empty rather than throwing or writing NaN.
      expect(ordersCsv).toContain("shopee,ORD-BAD,invalid_order,,20.00,0.00,0.00,0.00,,,226.23,,");
      expect(ordersCsv).not.toContain("NaN");

      const productsCsv = payoutProductsCsv(rec.products);
      expect(productsCsv).toContain('\'=SKU-1,"\'=HYPERLINK(""https://example.invalid"",""open"")",1,1,270.00,43.77,226.23,cost_not_set,,');
    });
  });

  describe("inferred payout cross-file conflict guard (Lazada fee-only follow-up statements)", () => {
    it("never lets a later fee-only inferred Lazada statement replace a complete earlier sale in verified totals", () => {
      const completeSale: PaidOrder = {
        marketplace: "lazada",
        orderId: "LZD-SPLIT-1",
        paidAt: AS_OF_MS - 10 * DAY_MS,
        grossSatang: 29_000,
        sellerDiscountSatang: 0,
        refundSatang: 0,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [{ kind: "commission", label: "Commission", satang: 2_160, credit: false }],
        paidOutSatang: 26_840,
        hasExplicitPayoutTotal: false,
      };
      const laterFeeOnly: PaidOrder = {
        marketplace: "lazada",
        orderId: "LZD-SPLIT-1",
        paidAt: AS_OF_MS - 2 * DAY_MS,
        grossSatang: 0,
        sellerDiscountSatang: 0,
        refundSatang: 0,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [{ kind: "return_shipping", label: "Return Shipping Fee", satang: 3_500, credit: false }],
        paidOutSatang: -3_500,
        hasExplicitPayoutTotal: false,
      };
      const untouchedOrder: PaidOrder = {
        marketplace: "lazada",
        orderId: "LZD-CLEAN-2",
        paidAt: AS_OF_MS - 5 * DAY_MS,
        grossSatang: 10_000,
        sellerDiscountSatang: 0,
        refundSatang: 0,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [{ kind: "commission", label: "Commission", satang: 500, credit: false }],
        paidOutSatang: 9_500,
        hasExplicitPayoutTotal: false,
      };

      const rec = reconcilePayouts({
        files: [
          {
            fileId: "lzd-nov",
            fileName: "lazada-nov.csv",
            importedAt: AS_OF_MS - 8 * DAY_MS,
            statementAt: AS_OF_MS - 10 * DAY_MS,
            hasExplicitPayoutTotal: false,
            orders: [completeSale, untouchedOrder],
          },
          {
            fileId: "lzd-dec",
            fileName: "lazada-dec.csv",
            importedAt: AS_OF_MS - DAY_MS,
            statementAt: AS_OF_MS - 2 * DAY_MS,
            hasExplicitPayoutTotal: false,
            orders: [laterFeeOnly],
          },
        ],
      });

      // Only LZD-CLEAN-2 stays in verified totals; LZD-SPLIT-1 must NOT be overwritten to -3,500.
      expect(rec.verifiedOrders.map((v) => v.order.orderId)).toEqual(["LZD-CLEAN-2"]);
      expect(rec.summary.paidOutSatang).toBe(9_500);
      expect(rec.doesNotAddUp.filter((m) => m.order.orderId === "LZD-SPLIT-1")).toHaveLength(2);
      expect(
        rec.doesNotAddUp
          .filter((m) => m.order.orderId === "LZD-SPLIT-1")
          .every((m) => m.reason === "inferred_cross_file_conflict"),
      ).toBe(true);
      expect(rec.conflictingRepeats.map((r) => r.key)).toEqual(["lazada:LZD-SPLIT-1"]);

      // Also fails closed when only the later file has an inferred payout (file-level fallback).
      const mixedRec = reconcilePayouts({
        files: [
          {
            fileId: "lzd-exp",
            fileName: "lazada-full.csv",
            importedAt: AS_OF_MS - 8 * DAY_MS,
            hasExplicitPayoutTotal: true,
            orders: [{ ...completeSale, hasExplicitPayoutTotal: true }],
          },
          {
            fileId: "lzd-partial",
            fileName: "lazada-fee-only.csv",
            importedAt: AS_OF_MS - DAY_MS,
            hasExplicitPayoutTotal: false,
            orders: [
              {
                marketplace: "lazada",
                orderId: "LZD-SPLIT-1",
                paidAt: AS_OF_MS - 2 * DAY_MS,
                grossSatang: 0,
                sellerDiscountSatang: 0,
                refundSatang: 0,
                platformSupportSatang: 0,
                buyerShippingSatang: 0,
                fees: [{ kind: "commission", label: "Commission", satang: 500, credit: false }],
                paidOutSatang: -500,
              },
            ],
          },
        ],
      });
      expect(mixedRec.verifiedOrders).toEqual([]);
      expect(mixedRec.doesNotAddUp.every((m) => m.reason === "inferred_cross_file_conflict")).toBe(true);

      // Re-importing an IDENTICAL inferred Lazada file still deduplicates cleanly and counts once.
      const dupIdentical = reconcilePayouts({
        files: [
          {
            fileId: "lzd-1",
            fileName: "lazada-nov.csv",
            importedAt: AS_OF_MS - 2 * DAY_MS,
            hasExplicitPayoutTotal: false,
            orders: [completeSale],
          },
          {
            fileId: "lzd-2",
            fileName: "lazada-nov-copy.csv",
            importedAt: AS_OF_MS - DAY_MS,
            hasExplicitPayoutTotal: false,
            orders: [completeSale],
          },
        ],
      });
      expect(dupIdentical.verifiedOrders).toHaveLength(1);
      expect(dupIdentical.summary.paidOutSatang).toBe(26_840);
      expect(dupIdentical.doesNotAddUp).toEqual([]);
    });
  });
});
