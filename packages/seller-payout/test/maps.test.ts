import { describe, expect, it } from "vitest";
import { FEE_KINDS, MARKETPLACES, SELLER_COLUMN_MAPS, findSellerColumnMap } from "../src/index";

/** Buyer personal-detail header words that must NEVER appear in any mapped column allowlist. */
const BUYER_PII_HEADER =
  /\b(buyer\s*(?:name|user|username|id|phone|tel|address|note|remark|email)|recipient|customer\s*name|user\s*name|username|phone|mobile|tel|address|street|district|province|postal|zip|tax\s*id|national\s*id|note|remark|email)\b|ชื่อผู้ซื้อ|ชื่อผู้รับ|เบอร์โทร|ที่อยู่|เลขประจำตัวผู้เสียภาษี|หมายเหตุ/i;

describe("shared seller column maps", () => {
  it("covers all six marketplace x fileKind combinations with checked: false and source URLs", () => {
    expect(SELLER_COLUMN_MAPS).toHaveLength(6);
    const pairs = new Set<string>();
    const ids = new Set<string>();

    for (const map of SELLER_COLUMN_MAPS) {
      expect(ids.has(map.id)).toBe(false);
      ids.add(map.id);
      expect(findSellerColumnMap(map.id)).toBe(map);
      expect(MARKETPLACES).toContain(map.marketplace);
      expect(["income", "orders"]).toContain(map.fileKind);
      expect(map.version).toBeGreaterThanOrEqual(1);
      // Maps come from accounting manuals and have not yet been verified on real seller files.
      expect(map.checked).toBe(false);
      expect(map.source).toMatch(/^https:\/\//);

      const pair = `${map.marketplace}:${map.fileKind}`;
      expect(pairs.has(pair)).toBe(false);
      pairs.add(pair);

      for (const fee of map.feeColumns) {
        expect(FEE_KINDS).toContain(fee.kind);
      }
    }

    for (const m of MARKETPLACES) {
      expect(pairs.has(`${m}:income`)).toBe(true);
      expect(pairs.has(`${m}:orders`)).toBe(true);
    }
  });

  it("never maps any buyer name, username, phone, address, tax ID, or note header", () => {
    for (const map of SELLER_COLUMN_MAPS) {
      const allHeaders = [
        ...map.columns.flatMap((c) => c.headers),
        ...map.feeColumns.flatMap((f) => f.headers),
      ];
      expect(allHeaders.length).toBeGreaterThan(0);
      for (const header of allHeaders) {
        expect(header.trim()).not.toBe("");
        expect(BUYER_PII_HEADER.test(header), `${map.id}: ${header}`).toBe(false);
      }
    }
  });
});
