// Unit tests for Thai/Arabic monetary amount parsing, VAT splitting, and BE/CE date extraction.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_SPLIT_SATANG,
  MAX_THAI_WORD_CHARS,
  extractAmountsSatang,
  normalizeDigits,
  parseMoney,
  parseThaiNumberWords,
  plainBaht,
  splitVat,
} from "../src/amounts.mjs";
import { extractDates, isValidIsoDate } from "../src/dates.mjs";

describe("splitVat and plainBaht (copied from packages/format)", () => {
  it("matches packages/format exact VAT-inclusive half-up vectors", () => {
    assert.deepEqual(splitVat(129000), { beforeVat: 120561, vat: 8439 });
    assert.deepEqual(splitVat(78300), { beforeVat: 73178, vat: 5122 });
    assert.deepEqual(splitVat(390000), { beforeVat: 364486, vat: 25514 });
    assert.deepEqual(splitVat(450000), { beforeVat: 420561, vat: 29439 });
  });

  it("refuses zero, negative, non-integer, and limit-plus-one satang", () => {
    assert.throws(() => splitVat(0), RangeError);
    assert.throws(() => splitVat(-100), RangeError);
    assert.throws(() => splitVat(12.5), RangeError);
    assert.doesNotThrow(() => splitVat(MAX_SPLIT_SATANG));
    assert.throws(() => splitVat(MAX_SPLIT_SATANG + 1), RangeError);
  });

  it("formats satang to plain two-decimal baht strings without floats", () => {
    assert.equal(plainBaht(129000), "1290.00");
    assert.equal(plainBaht(40), "0.40");
    assert.equal(plainBaht(-150), "-1.50");
  });
});

describe("parseThaiNumberWords", () => {
  it("parses authentic Thai number words across place values", () => {
    assert.equal(parseThaiNumberWords("ศูนย์"), 0);
    assert.equal(parseThaiNumberWords("หนึ่ง"), 1);
    assert.equal(parseThaiNumberWords("สิบ"), 10);
    assert.equal(parseThaiNumberWords("สิบเอ็ด"), 11);
    assert.equal(parseThaiNumberWords("ยี่สิบ"), 20);
    assert.equal(parseThaiNumberWords("ยี่สิบเอ็ด"), 21);
    assert.equal(parseThaiNumberWords("ร้อยเอ็ด"), 101);
    assert.equal(parseThaiNumberWords("สี่ร้อยห้าสิบ"), 450);
    assert.equal(parseThaiNumberWords("สี่ร้อยเก้าสิบห้า"), 495);
    assert.equal(parseThaiNumberWords("เจ็ดร้อยแปดสิบสาม"), 783);
    assert.equal(parseThaiNumberWords("หนึ่งพันสองร้อยเก้าสิบ"), 1290);
    assert.equal(parseThaiNumberWords("หนึ่งหมื่นสองพันสามร้อยสี่สิบห้า"), 12345);
    assert.equal(parseThaiNumberWords("สองล้านห้าแสน"), 2500000);
  });

  it("refuses malformed Thai number words and strings over MAX_THAI_WORD_CHARS", () => {
    for (const bad of ["", "สิบสิบ", "หนึ่งสิบ", "ยี่ร้อย", "เอ็ด", "เอ็ดร้อย", "สี่ร้อยศูนย์", "บาท"]) {
      assert.equal(parseThaiNumberWords(bad), null, `should refuse "${bad}"`);
    }
    assert.equal(parseThaiNumberWords("หนึ่ง".repeat(MAX_THAI_WORD_CHARS + 1)), null);
  });
});

describe("parseMoney across Thai/Arabic digits, commas, symbols, suffixes and words", () => {
  it("reads every supported money shape into exact integer satang", () => {
    const cases = [
      ["450", 45000],
      ["1290", 129000],
      ["1,290", 129000],
      ["1,290.5", 129050],
      ["1,290.50", 129050],
      ["฿1,290", 129000],
      ["฿ 1,290.50", 129050],
      ["฿450.-", 45000],
      ["450.-", 45000],
      ["1,290.- บาท", 129000],
      ["450 บาท", 45000],
      ["450บาท", 45000],
      ["1,290.50 บาท", 129050],
      ["1,290 บาทถ้วน", 129000],
      ["450 บ.", 45000],
      ["THB 1,290.00", 129000],
      ["๔๕๐", 45000],
      ["฿๑,๒๙๐.๕๐", 129050],
      ["๑,๒๙๐ บาท", 129000],
      ["๔๕๐.-", 45000],
      ["450 บาท 50 สตางค์", 45050],
      ["๔๕๐ บาท ๕๐ สต.", 45050],
      ["50 สตางค์", 50],
      ["ห้าสิบสตางค์", 50],
      ["สี่ร้อยห้าสิบบาท", 45000],
      ["สี่ร้อยเก้าสิบห้าบาทถ้วน", 49500],
      ["หนึ่งร้อยยี่สิบบาทห้าสิบสตางค์", 12050],
      ["0 บาท", 0],
      ["ศูนย์บาท", 0],
    ];
    for (const [input, expected] of cases) {
      assert.equal(parseMoney(input), expected, `parseMoney("${input}")`);
    }
    assert.equal(normalizeDigits("๒๕๗๐"), "2570");
  });

  it("refuses invalid comma groupings, 3 decimals, decimal with .- suffix, and negatives by default", () => {
    for (const bad of ["", "1,23", "1,2345", "12.345", "450.50.-", "-50", "abc"]) {
      assert.equal(parseMoney(bad), null, `should refuse "${bad}"`);
    }
    assert.equal(parseMoney("-50", { allowNegative: true }), -5000);
    assert.equal(parseMoney("0", { allowZero: false }), null);
  });
});

describe("extractAmountsSatang ignores non-money numbers and extracts real amounts", () => {
  it("extracts currency symbols, Thai digits, Thai words, labeled values and book rows without date/unit false positives", () => {
    const prose = [
      "ออเดอร์ ORD-2027-0109 วันที่ 15 ม.ค. 2570 เวลา 14.30 น. โทร 000-000-0101",
      "สั่ง 3 ชิ้น ขนาด 200 กรัม (VAT 7%) ยอดรวม ฿1,290.- (หนึ่งพันสองร้อยเก้าสิบบาทถ้วน)",
      "ก่อน VAT: 1,205.61 และ VAT 7%: 84.39",
    ].join("\n");
    assert.deepEqual(extractAmountsSatang(prose), [8439, 120561, 129000]);

    const csv = 'date,ref,kind,channel_or_category,amount,before_vat,vat\n2027-02-20,RCP-2027-0110,sale,shop,"1,290.00","1,205.61",84.39';
    assert.deepEqual(extractAmountsSatang(csv), [8439, 120561, 129000]);

    const thaiDigits = "ยอดโอน ๔๓๐ บาท จากยอดออเดอร์ ๔๕๐.- ขาดอีก ๒๐ บาท";
    assert.deepEqual(extractAmountsSatang(thaiDigits), [2000, 43000, 45000]);

    // Units attached directly to Thai words without spaces (`1 ชิ้นคือ`, `48 ชั่วโมงแล้ว`) must stay masked,
    // while `เปลี่ยนไซส์ 50 บาท` and `เปลี่ยนรุ่น 50 บาท` must still extract 50 baht.
    const thaiNoSpaceUnits = "ยอดคืน 1 ชิ้นคือ 230 บาท เกิน 48 ชั่วโมงแล้ว ค่าส่งเปลี่ยนไซส์ 50 บาท ค่าส่งเปลี่ยนรุ่น 80 บาท ไซส์ 38";
    assert.deepEqual(extractAmountsSatang(thaiNoSpaceUnits), [5000, 8000, 23000]);
  });

  it("preserves leading unary minus signs without misreading range dashes or list bullets", () => {
    assert.deepEqual(extractAmountsSatang("-200 บาท"), [-20000]);
    assert.deepEqual(extractAmountsSatang("ส่วนต่าง -20 บาท"), [-2000]);
    assert.deepEqual(extractAmountsSatang("ส่วนต่าง -20"), [-2000]);
    assert.deepEqual(extractAmountsSatang("ยอดสุทธิ (-฿550) และ ฿-120.50 กับ THB -80 และ -THB 40"), [-55000, -12050, -8000, -4000]);
    assert.deepEqual(extractAmountsSatang("-450.- และ -450 บาท 50 สตางค์ และ -50 สตางค์"), [-45050, -45000, -50]);
    assert.equal(parseMoney("THB -200", { allowNegative: true }), -20000);
    assert.equal(parseMoney("-THB 200", { allowNegative: true }), -20000);
    // Range dashes, spaced subtraction, and markdown bullets must remain positive.
    assert.deepEqual(extractAmountsSatang("- 400 บาท\nราคา 200-300 บาท\n450 - 200 บาท"), [20000, 30000, 40000]);
  });
});

describe("BE and CE date extraction", () => {
  it("converts BE 2570 and Thai digits to CE 2027 and records era/format", () => {
    assert.equal(isValidIsoDate("2027-01-15"), true);
    assert.equal(isValidIsoDate("2027-02-29"), false);
    assert.equal(isValidIsoDate("2027-04-31"), false);

    const hits = extractDates("ใบเสร็จ 15 ม.ค. 2570, ๒๐ กุมภาพันธ์ ๒๕๗๐, 05/03/2570, 2027-03-12 และ 2570-01-15");
    assert.deepEqual(
      hits.map((h) => [h.iso, h.era, h.format]),
      [
        ["2027-03-12", "ce", "iso"],
        ["2027-01-15", "be", "iso"],
        ["2027-03-05", "be", "numeric"],
        ["2027-01-15", "be", "thai"],
        ["2027-02-20", "be", "thai"],
      ],
    );
  });
});
