import { describe, expect, it } from "vitest";
import { formatMoney } from "@manut/format";
import {
  explainSalesTotal,
  SALES_EXPLAIN_BOUNDARY,
  type SalesReceiptInput,
  type SalesReportingSource,
} from "../src/index";

/** Helper for Bangkok (UTC+7, no DST) wall-clock timestamps in ms. */
const bkk = (y: number, m: number, d: number, h = 12, mi = 0) => Date.UTC(y, m - 1, d, h - 7, mi);

const ALL_SOURCES: readonly SalesReportingSource[] = [
  { id: "src-line", name: "LINE OA", channel: "line", status: "included" },
  { id: "src-shopee", name: "Shopee", channel: "shopee", status: "included" },
  { id: "src-lazada", name: "Lazada", channel: "lazada", status: "included" },
  { id: "src-pos", name: "Shop POS", channel: "shop", status: "included" },
];

/** Twelve distinct synthetic receipts summing to exactly 414,000 satang (฿4,140.00), including fractional baht
 *  and Asia/Bangkok day-boundary timestamps. */
const TWELVE_RECEIPTS: readonly SalesReceiptInput[] = [
  { id: "RCP-20261221-001", channel: "line", amountSatang: 28_500, at: bkk(2026, 12, 21, 0, 5), sourceId: "src-line" },
  { id: "RCP-20261221-002", channel: "shop", amountSatang: 14_550, at: bkk(2026, 12, 21, 8, 15), sourceId: "src-pos" },
  { id: "RCP-20261221-003", channel: "line", amountSatang: 42_000, at: bkk(2026, 12, 21, 9, 30), sourceId: "src-line" },
  { id: "RCP-20261221-004", channel: "shopee", amountSatang: 36_525, at: bkk(2026, 12, 21, 10, 12), sourceId: "src-shopee" },
  { id: "RCP-20261221-005", channel: "shop", amountSatang: 19_975, at: bkk(2026, 12, 21, 11, 5), sourceId: "src-pos" },
  { id: "RCP-20261221-006", channel: "lazada", amountSatang: 54_000, at: bkk(2026, 12, 21, 12, 40), sourceId: "src-lazada" },
  { id: "RCP-20261221-007", channel: "line", amountSatang: 31_250, at: bkk(2026, 12, 21, 13, 20), sourceId: "src-line" },
  { id: "RCP-20261221-008", channel: "shopee", amountSatang: 48_000, at: bkk(2026, 12, 21, 14, 45), sourceId: "src-shopee" },
  { id: "RCP-20261221-009", channel: "shop", amountSatang: 22_500, at: bkk(2026, 12, 21, 16, 10), sourceId: "src-pos" },
  { id: "RCP-20261221-010", channel: "lazada", amountSatang: 39_700, at: bkk(2026, 12, 21, 18, 5), sourceId: "src-lazada" },
  { id: "RCP-20261221-011", channel: "line", amountSatang: 45_500, at: bkk(2026, 12, 21, 20, 30), sourceId: "src-line" },
  { id: "RCP-20261221-012", channel: "shopee", amountSatang: 31_500, at: bkk(2026, 12, 21, 23, 55), sourceId: "src-shopee" },
];

describe("explainSalesTotal (UX D03, #1160)", () => {
  it("sums twelve distinct synthetic receipts to exactly 414,000 satang (฿4,140.00) with matching channel breakdown", () => {
    const res = explainSalesTotal(TWELVE_RECEIPTS, {
      shopId: "pilot:shop-a",
      shopName: "Northlight Studio",
      fromDate: "2026-12-21",
      sources: ALL_SOURCES,
    });

    expect(res.status).toBe("complete");
    expect(res.qualified).toBe(false);
    expect(res.totalSatang).toBe(414_000);
    expect(formatMoney(res.totalSatang!, { always: true })).toBe("฿4,140.00");
    expect(res.receiptCount).toBe(12);
    expect(res.includedSourceCount).toBe(4);
    expect(res.totalSourceCount).toBe(4);
    expect(res.timeZone).toBe("Asia/Bangkok");
    expect(res.boundary).toEqual(SALES_EXPLAIN_BOUNDARY);

    // Channel breakdown strictly sums back to the exact same integer satang total and count.
    const channelSum = res.byChannel.reduce((sum, ch) => sum + ch.totalSatang, 0);
    const channelCount = res.byChannel.reduce((sum, ch) => sum + ch.count, 0);
    expect(channelSum).toBe(414_000);
    expect(channelCount).toBe(12);
    expect(res.byChannel.find((c) => c.channel === "line")?.totalSatang).toBe(147_250);
    expect(res.byChannel.find((c) => c.channel === "shopee")?.totalSatang).toBe(116_025);
    expect(res.byChannel.find((c) => c.channel === "lazada")?.totalSatang).toBe(93_700);
    expect(res.byChannel.find((c) => c.channel === "shop")?.totalSatang).toBe(57_025);
  });

  it("counts a repeated receipt ID strictly once and surfaces the duplicate note", () => {
    const withDuplicates: SalesReceiptInput[] = [
      ...TWELVE_RECEIPTS,
      // Exact replay of receipt 3 later in the feed, plus a whitespace-padded replay.
      { ...TWELVE_RECEIPTS[2]!, at: bkk(2026, 12, 21, 9, 31) },
      { ...TWELVE_RECEIPTS[2]!, id: "  RCP-20261221-003  ", at: bkk(2026, 12, 21, 9, 32) },
    ];

    const res = explainSalesTotal(withDuplicates, {
      shopId: "pilot:shop-a",
      shopName: "Northlight Studio",
      fromDate: "2026-12-21",
      sources: ALL_SOURCES,
    });

    expect(res.totalSatang).toBe(414_000);
    expect(res.receiptCount).toBe(12);
    expect(res.duplicateOccurrencesIgnored).toBe(2);
    expect(res.duplicates).toEqual([
      {
        id: "RCP-20261221-003",
        firstAt: bkk(2026, 12, 21, 9, 30),
        duplicateAt: bkk(2026, 12, 21, 9, 32),
        ignoredCount: 2,
      },
    ]);
    expect(res.receipts.find((r) => r.id === "RCP-20261221-003")?.occurrences).toBe(3);
  });

  it("respects exact Asia/Bangkok midnight boundaries versus UTC", () => {
    const boundaryReceipts: SalesReceiptInput[] = [
      // 2026-12-20 23:59 BKK (= 16:59Z) -> belongs to 2026-12-20, excluded from 2026-12-21.
      { id: "BEFORE", channel: "line", amountSatang: 10_000, at: Date.UTC(2026, 11, 20, 16, 59), sourceId: "src-line" },
      // 2026-12-21 00:00 BKK (= 2026-12-20 17:00Z) -> included in 2026-12-21 in Bangkok, excluded in UTC.
      { id: "START", channel: "line", amountSatang: 25_050, at: Date.UTC(2026, 11, 20, 17, 0), sourceId: "src-line" },
      // 2026-12-21 23:59 BKK (= 2026-12-21 16:59Z) -> included in 2026-12-21 in Bangkok.
      { id: "END", channel: "shop", amountSatang: 14_950, at: Date.UTC(2026, 11, 21, 16, 59), sourceId: "src-pos" },
      // 2026-12-22 00:00 BKK (= 2026-12-21 17:00Z) -> excluded from 2026-12-21 in Bangkok.
      { id: "AFTER", channel: "shop", amountSatang: 99_900, at: Date.UTC(2026, 11, 21, 17, 0), sourceId: "src-pos" },
    ];

    const bkkRes = explainSalesTotal(boundaryReceipts, {
      shopId: "pilot:shop-a",
      shopName: "Northlight Studio",
      fromDate: "2026-12-21",
      timeZone: "Asia/Bangkok",
      sources: ALL_SOURCES,
    });
    expect(bkkRes.receipts.map((r) => [r.id, r.day, r.clock])).toEqual([
      ["START", "2026-12-21", "00:00"],
      ["END", "2026-12-21", "23:59"],
    ]);
    expect(bkkRes.totalSatang).toBe(40_000);
    expect(bkkRes.outsideWindowCount).toBe(2);

    const utcRes = explainSalesTotal(boundaryReceipts, {
      shopId: "pilot:shop-a",
      shopName: "Northlight Studio",
      fromDate: "2026-12-21",
      timeZone: "UTC",
      sources: ALL_SOURCES,
    });
    expect(utcRes.receipts.map((r) => r.id)).toEqual(["END", "AFTER"]);
    expect(utcRes.totalSatang).toBe(114_850);
  });

  it("distinguishes verified zero sales, incomplete/qualified sources, and retrieval failure (never ฿0.00 on failure)", () => {
    // 1. Verified zero sales: all sources checked and included, 0 receipts.
    const zero = explainSalesTotal([], {
      shopId: "pilot:shop-a",
      shopName: "Northlight Studio",
      fromDate: "2026-12-21",
      sources: ALL_SOURCES,
    });
    expect(zero.status).toBe("zero_sales");
    expect(zero.qualified).toBe(false);
    expect(zero.totalSatang).toBe(0);
    expect(formatMoney(zero.totalSatang!, { always: true })).toBe("฿0.00");

    // 2. Incomplete data: missing and restricted sources qualify the total and withhold restricted rows fail-closed.
    const partialSources: SalesReportingSource[] = [
      { id: "src-line", name: "LINE OA", channel: "line", status: "included" },
      { id: "src-shopee", name: "Shopee", channel: "shopee", status: "restricted" },
      { id: "src-lazada", name: "Lazada", channel: "lazada", status: "missing" },
      { id: "src-pos", name: "Shop POS", channel: "shop", status: "included" },
    ];
    const incomplete = explainSalesTotal(TWELVE_RECEIPTS, {
      shopId: "pilot:shop-a",
      shopName: "Northlight Studio",
      fromDate: "2026-12-21",
      sources: partialSources,
    });
    expect(incomplete.status).toBe("incomplete");
    expect(incomplete.qualified).toBe(true);
    expect(incomplete.includedSourceCount).toBe(2);
    expect(incomplete.restrictedSources.map((s) => s.id)).toEqual(["src-shopee"]);
    expect(incomplete.missingSources.map((s) => s.id)).toEqual(["src-lazada"]);
    // Restricted (shopee) and missing (lazada) receipts are NEVER leaked into rows or totalSatang.
    expect(incomplete.receipts.some((r) => r.channel === "shopee" || r.channel === "lazada")).toBe(false);
    expect(incomplete.totalSatang).toBe(147_250 + 57_025);

    // 2b. Even with 0 included receipts, a missing/restricted source stays incomplete (never false zero_sales).
    const emptyRestricted = explainSalesTotal([], {
      shopId: "pilot:shop-b",
      shopName: "Noi Photography",
      fromDate: "2026-12-21",
      sources: [{ id: "src-line", name: "LINE OA", channel: "line", status: "restricted" }],
    });
    expect(emptyRestricted.status).toBe("incomplete");
    expect(emptyRestricted.qualified).toBe(true);

    // 3. Retrieval failure: totalSatang is strictly null so nothing can render ฿0.00.
    const failed = explainSalesTotal([], {
      shopId: "pilot:shop-a",
      shopName: "Northlight Studio",
      fromDate: "2026-12-21",
      sources: ALL_SOURCES,
      retrievalFailed: true,
      retrievalError: "offline",
    });
    expect(failed.status).toBe("failed");
    expect(failed.totalSatang).toBeNull();
    expect(failed.receiptCount).toBe(0);
    expect(failed.retrievalError).toBe("offline");
  });

  it("rejects float/invalid satang rows and qualifies the total without throwing", () => {
    const mixed: SalesReceiptInput[] = [
      TWELVE_RECEIPTS[0]!,
      { id: "FLOAT", channel: "line", amountSatang: 123.45, at: bkk(2026, 12, 21, 10, 0), sourceId: "src-line" },
      { id: "ZERO", channel: "line", amountSatang: 0, at: bkk(2026, 12, 21, 10, 1), sourceId: "src-line" },
      { id: "NEG", channel: "line", amountSatang: -500, at: bkk(2026, 12, 21, 10, 2), sourceId: "src-line" },
      { id: "UNDECLARED", channel: "line", amountSatang: 500, at: bkk(2026, 12, 21, 10, 3), sourceId: "src-unknown" },
    ];
    const res = explainSalesTotal(mixed, {
      shopId: "pilot:shop-a",
      shopName: "Northlight Studio",
      fromDate: "2026-12-21",
      sources: ALL_SOURCES,
    });
    expect(res.status).toBe("incomplete");
    expect(res.qualified).toBe(true);
    expect(res.invalidRowsExcluded).toBe(4);
    expect(res.totalSatang).toBe(28_500);
    expect(res.receiptCount).toBe(1);
  });

  it("throws RangeError for invalid dates, reversed ranges, or invalid time zones", () => {
    expect(() =>
      explainSalesTotal([], { shopId: "s", shopName: "Shop", fromDate: "2026-02-29", sources: ALL_SOURCES }),
    ).toThrow(RangeError);
    expect(() =>
      explainSalesTotal([], {
        shopId: "s",
        shopName: "Shop",
        fromDate: "2026-12-22",
        toDate: "2026-12-21",
        sources: ALL_SOURCES,
      }),
    ).toThrow(RangeError);
    expect(() =>
      explainSalesTotal([], {
        shopId: "s",
        shopName: "Shop",
        fromDate: "2026-12-21",
        timeZone: "Not/A_Zone",
        sources: ALL_SOURCES,
      }),
    ).toThrow(RangeError);
  });
});
