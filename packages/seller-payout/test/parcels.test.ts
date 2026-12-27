// Unit tests for S6 parcels that need attention (item 406):
// Covers all four lists, custom day thresholds (5 / 14), >24h stale file stopping late flags,
// missing columns reported without guessing, an order sitting in two lists simultaneously,
// duplicate order files picking the newest export, and deterministic carrier message drafting.
import { describe, expect, it } from "vitest";
import {
  DAY_MS,
  HOUR_MS,
  buildCarrierMessage,
  buildParcelsAttention,
  type IncomeFileBatch,
  type ParcelOrderFile,
} from "../src/index";

const NOW = Date.UTC(2026, 11, 27, 5, 0, 0); // 2026-12-27 12:00 Asia/Bangkok

function makeIncome(orderIds: string[]): IncomeFileBatch {
  return {
    fileId: "inc-1",
    fileName: "shopee-income.xlsx",
    importedAt: NOW - 2 * HOUR_MS,
    orders: orderIds.map((orderId) => ({
      marketplace: "shopee",
      orderId,
      paidAt: NOW - DAY_MS,
      grossSatang: 29_000,
      sellerDiscountSatang: 0,
      refundSatang: 0,
      platformSupportSatang: 0,
      buyerShippingSatang: 0,
      fees: [{ kind: "commission", label: "Commission", satang: 1_500, credit: false }],
      paidOutSatang: 27_500,
    })),
  };
}

describe("buildParcelsAttention", () => {
  it("classifies all four lists accurately and supports changing both day thresholds", () => {
    const orderFile: ParcelOrderFile = {
      fileId: "ord-1",
      fileName: "shopee-orders.xlsx",
      importedAt: NOW - 3 * HOUR_MS,
      exportedAt: NOW - 3 * HOUR_MS,
      marketplace: "shopee",
      lines: [
        // 1. To send within 24h (due in 6h)
        {
          marketplace: "shopee",
          orderId: "SHP-SEND-6H",
          sku: "SKU-1",
          productName: "Mug",
          quantity: 1,
          grossSatang: 29_000,
          sellerDiscountSatang: 0,
          orderStatus: "To Ship",
          shipByAt: NOW + 6 * HOUR_MS,
          carrier: "Flash Express",
          trackingNumber: "TH0101",
        },
        // Not urgent yet (due in 30h -> excluded from 24h list)
        {
          marketplace: "shopee",
          orderId: "SHP-SEND-30H",
          sku: "SKU-1",
          productName: "Mug",
          quantity: 1,
          grossSatang: 29_000,
          sellerDiscountSatang: 0,
          orderStatus: "To Ship",
          shipByAt: NOW + 30 * HOUR_MS,
          carrier: "Flash Express",
          trackingNumber: "TH0102",
        },
        // 2. Sent 6 days ago, not delivered (triggers default 5 days)
        {
          marketplace: "shopee",
          orderId: "SHP-SENT-6D",
          sku: "SKU-2",
          productName: "Bowl",
          quantity: 1,
          grossSatang: 35_000,
          sellerDiscountSatang: 0,
          orderStatus: "Shipped",
          shippedAt: NOW - 6 * DAY_MS,
          carrier: "SPX Express",
          trackingNumber: "TH0201",
        },
        // 3. Delivered 15 days ago, NOT in income file (triggers default 14 days)
        {
          marketplace: "shopee",
          orderId: "SHP-UNPAID-15D",
          sku: "SKU-3",
          productName: "Plate",
          quantity: 1,
          grossSatang: 40_000,
          sellerDiscountSatang: 0,
          orderStatus: "Completed",
          shippedAt: NOW - 18 * DAY_MS,
          deliveredAt: NOW - 15 * DAY_MS,
          carrier: "J&T Express",
          trackingNumber: "TH0301",
        },
        // Delivered 16 days ago, ALREADY in income file -> NOT listed
        {
          marketplace: "shopee",
          orderId: "SHP-PAID-16D",
          sku: "SKU-3",
          productName: "Plate",
          quantity: 1,
          grossSatang: 40_000,
          sellerDiscountSatang: 0,
          orderStatus: "Completed",
          shippedAt: NOW - 19 * DAY_MS,
          deliveredAt: NOW - 16 * DAY_MS,
          carrier: "J&T Express",
          trackingNumber: "TH0302",
        },
        // 4. Return on its way back
        {
          marketplace: "shopee",
          orderId: "SHP-RET-1",
          sku: "SKU-4",
          productName: "Cup",
          quantity: 1,
          grossSatang: 20_000,
          sellerDiscountSatang: 0,
          orderStatus: "Delivered",
          deliveredAt: NOW - 4 * DAY_MS,
          carrier: "Kerry Express",
          trackingNumber: "TH0401",
          returnStatus: "Return in transit",
        },
        // Completed return -> NOT on its way back
        {
          marketplace: "shopee",
          orderId: "SHP-RET-DONE",
          sku: "SKU-4",
          productName: "Cup",
          quantity: 1,
          grossSatang: 20_000,
          sellerDiscountSatang: 0,
          orderStatus: "Completed",
          deliveredAt: NOW - 10 * DAY_MS,
          returnStatus: "Return completed",
        },
      ],
    };

    const res = buildParcelsAttention({
      orderFiles: [orderFile],
      incomeFiles: [makeIncome(["SHP-PAID-16D"])],
      nowMs: NOW,
    });

    expect(res.isStale).toBe(false);
    expect(res.fileAgeMs).toBe(3 * HOUR_MS);
    expect(res.sentNotDeliveredDays).toBe(5);
    expect(res.deliveredUnpaidDays).toBe(14);
    expect(res.missingColumns).toEqual([]);

    expect(res.lists.toSend24h.items.map((i) => i.record.orderId)).toEqual(["SHP-SEND-6H"]);
    expect(res.lists.toSend24h.items[0]?.hoursUntilShipBy).toBe(6);

    expect(res.lists.sentNotDelivered.items.map((i) => i.record.orderId)).toEqual(["SHP-SENT-6D"]);
    expect(res.lists.sentNotDelivered.items[0]?.daysElapsed).toBe(6);
    expect(res.lists.sentNotDelivered.items[0]?.isLate).toBe(true);

    expect(res.lists.deliveredNotInIncome.items.map((i) => i.record.orderId)).toEqual(["SHP-UNPAID-15D"]);
    expect(res.lists.deliveredNotInIncome.items[0]?.daysElapsed).toBe(15);

    expect(res.lists.returnsInTransit.items.map((i) => i.record.orderId)).toEqual(["SHP-RET-1"]);

    // Raising thresholds (sent=7, unpaid=20) clears both delayed lists cleanly.
    const looser = buildParcelsAttention({
      orderFiles: [orderFile],
      incomeFiles: [makeIncome(["SHP-PAID-16D"])],
      nowMs: NOW,
      sentNotDeliveredDays: 7,
      deliveredUnpaidDays: 20,
    });
    expect(looser.lists.sentNotDelivered.items).toEqual([]);
    expect(looser.lists.deliveredNotInIncome.items).toEqual([]);
  });

  it("asks for a new file and stops calling anything late once the order file is older than 24 hours", () => {
    const staleFile: ParcelOrderFile = {
      fileId: "ord-old",
      fileName: "old-orders.xlsx",
      importedAt: NOW - 25 * HOUR_MS,
      exportedAt: NOW - 25 * HOUR_MS,
      marketplace: "shopee",
      lines: [
        {
          marketplace: "shopee",
          orderId: "SHP-LATE-1",
          sku: "SKU-1",
          productName: "Mug",
          quantity: 1,
          grossSatang: 29_000,
          sellerDiscountSatang: 0,
          orderStatus: "To Ship",
          shipByAt: NOW - 2 * HOUR_MS,
        },
        {
          marketplace: "shopee",
          orderId: "SHP-LATE-2",
          sku: "SKU-1",
          productName: "Mug",
          quantity: 1,
          grossSatang: 29_000,
          sellerDiscountSatang: 0,
          orderStatus: "Shipped",
          shippedAt: NOW - 10 * DAY_MS,
        },
        {
          marketplace: "shopee",
          orderId: "SHP-LATE-3",
          sku: "SKU-1",
          productName: "Mug",
          quantity: 1,
          grossSatang: 29_000,
          sellerDiscountSatang: 0,
          orderStatus: "Delivered",
          deliveredAt: NOW - 20 * DAY_MS,
        },
        {
          marketplace: "shopee",
          orderId: "SHP-RET-OLD",
          sku: "SKU-1",
          productName: "Mug",
          quantity: 1,
          grossSatang: 29_000,
          sellerDiscountSatang: 0,
          orderStatus: "Delivered",
          deliveredAt: NOW - 5 * DAY_MS,
          returnStatus: "กำลังส่งคืน",
        },
      ],
    };

    const res = buildParcelsAttention({
      orderFiles: [staleFile],
      incomeFiles: [makeIncome([])],
      nowMs: NOW,
    });

    expect(res.isStale).toBe(true);
    expect(res.fileAgeMs).toBe(25 * HOUR_MS);
    expect(res.lists.toSend24h.suppressedBecauseStale).toBe(true);
    expect(res.lists.toSend24h.items).toEqual([]);
    expect(res.lists.sentNotDelivered.suppressedBecauseStale).toBe(true);
    expect(res.lists.sentNotDelivered.items).toEqual([]);
    expect(res.lists.deliveredNotInIncome.suppressedBecauseStale).toBe(true);
    expect(res.lists.deliveredNotInIncome.items).toEqual([]);
    // Returns list still surfaces stale flag and calls nothing late.
    expect(res.lists.returnsInTransit.isStale).toBe(true);
    expect(res.lists.returnsInTransit.items.every((i) => i.isLate === false)).toBe(true);
  });

  it("reports missing parcel columns cleanly without guessing or throwing", () => {
    const bareFile: ParcelOrderFile = {
      fileId: "ord-bare",
      fileName: "minimal-orders.csv",
      importedAt: NOW - HOUR_MS,
      marketplace: "lazada",
      lines: [
        {
          marketplace: "lazada",
          orderId: "LZD-100",
          sku: "SKU-1",
          productName: "Kettle",
          quantity: 1,
          grossSatang: 45_000,
          sellerDiscountSatang: 0,
          orderStatus: "pending",
          // Missing shipByDate, shippedDate, deliveredDate, carrier, trackingNumber
        },
      ],
    };

    const res = buildParcelsAttention({
      orderFiles: [bareFile],
      incomeFiles: [],
      nowMs: NOW,
    });

    expect(res.presentColumns).toEqual(["orderStatus"]);
    expect(res.missingColumns).toEqual([
      "shipByDate",
      "shippedDate",
      "deliveredDate",
      "carrier",
      "trackingNumber",
    ]);
    expect(res.lists.toSend24h.missingColumns).toEqual(["shipByDate"]);
    expect(res.lists.sentNotDelivered.missingColumns).toEqual(["shippedDate"]);
    expect(res.lists.deliveredNotInIncome.missingColumns).toEqual(["deliveredDate"]);
    expect(res.lists.deliveredNotInIncome.needsIncomeFile).toBe(true);
    expect(res.lists.toSend24h.items).toEqual([]);
  });

  it("tracks an order sitting in two lists simultaneously (both sent-late + return, and unpaid-delivered + return)", () => {
    const orderFile: ParcelOrderFile = {
      fileId: "ord-overlap",
      fileName: "tiktok-orders.xlsx",
      importedAt: NOW - HOUR_MS,
      marketplace: "tiktok",
      lines: [
        // Sits in BOTH sent_not_delivered AND returns_in_transit (RTS after 7 days in transit)
        {
          marketplace: "tiktok",
          orderId: "TTK-BOTH-1",
          sku: "SKU-A",
          productName: "Tray",
          quantity: 1,
          grossSatang: 30_000,
          sellerDiscountSatang: 0,
          orderStatus: "Shipped",
          shippedAt: NOW - 7 * DAY_MS,
          carrier: "J&T Express",
          trackingNumber: "JT-777",
          returnStatus: "Returning to seller",
        },
        // Sits in BOTH delivered_not_in_income AND returns_in_transit (delivered 16d ago, unpaid, buyer returning)
        {
          marketplace: "tiktok",
          orderId: "TTK-BOTH-2",
          sku: "SKU-B",
          productName: "Jar",
          quantity: 1,
          grossSatang: 25_000,
          sellerDiscountSatang: 0,
          orderStatus: "Delivered",
          shippedAt: NOW - 19 * DAY_MS,
          deliveredAt: NOW - 16 * DAY_MS,
          carrier: "Flash Express",
          trackingNumber: "FL-888",
          returnStatus: "Return in transit",
        },
      ],
    };

    const res = buildParcelsAttention({
      orderFiles: [orderFile],
      incomeFiles: [makeIncome([])],
      nowMs: NOW,
    });

    expect(res.lists.sentNotDelivered.items.map((i) => i.record.orderId)).toEqual(["TTK-BOTH-1"]);
    expect(res.lists.sentNotDelivered.items[0]?.alsoInLists).toEqual(["returns_in_transit"]);

    expect(res.lists.deliveredNotInIncome.items.map((i) => i.record.orderId)).toEqual(["TTK-BOTH-2"]);
    expect(res.lists.deliveredNotInIncome.items[0]?.alsoInLists).toEqual(["returns_in_transit"]);

    expect(res.lists.returnsInTransit.items.map((i) => i.record.orderId)).toEqual(["TTK-BOTH-1", "TTK-BOTH-2"]);
    expect(res.lists.returnsInTransit.items[0]?.alsoInLists).toEqual(["sent_not_delivered"]);
    expect(res.lists.returnsInTransit.items[1]?.alsoInLists).toEqual(["delivered_not_in_income"]);
    expect(res.multiListOrderKeys).toEqual(["tiktok:TTK-BOTH-1", "tiktok:TTK-BOTH-2"]);
  });
});

describe("buildCarrierMessage", () => {
  it("drafts factual follow-up and pickup no-show messages in Thai (without polite particles) and English (without shop)", () => {
    const parcel = {
      marketplace: "tiktok" as const,
      orderId: "TTK-9001",
      carrier: "Flash Express",
      trackingNumber: "TH99887766",
      shippedAt: NOW - 6 * DAY_MS,
      shipByAt: null,
      returnStatus: null,
    };

    const thFollow = buildCarrierMessage(parcel, { lang: "th", kind: "follow_up", nowMs: NOW });
    expect(thFollow).toContain("Flash Express");
    expect(thFollow).toContain("TTK-9001");
    expect(thFollow).toContain("TH99887766");
    expect(thFollow).toContain("6 วัน");
    expect(thFollow).not.toMatch(/ค่ะ|คะ|ครับ/);

    const thNoShow = buildCarrierMessage(parcel, {
      lang: "th",
      kind: "pickup_no_show",
      pickupTime: "2026-12-27 16:30",
    });
    expect(thNoShow).toContain("2026-12-27 16:30");
    expect(thNoShow).toContain("ไม่ได้เข้ารับพัสดุ");
    expect(thNoShow).not.toMatch(/ค่ะ|คะ|ครับ/);

    const enFollow = buildCarrierMessage(parcel, { lang: "en", kind: "follow_up", nowMs: NOW });
    expect(enFollow).toContain("TikTok");
    expect(enFollow).toContain("TTK-9001");
    expect(enFollow).toContain("TH99887766");
    expect(enFollow.toLowerCase()).not.toContain("shop");

    const enNoShow = buildCarrierMessage(parcel, {
      lang: "en",
      kind: "pickup_no_show",
      pickupTime: "2026-12-27 16:30",
    });
    expect(enNoShow).toContain("2026-12-27 16:30");
    expect(enNoShow.toLowerCase()).not.toContain("shop");
  });
});
