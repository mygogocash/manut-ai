// Canonical made-up registry and safety audit for tools/shop-tests/.
// This repository is public, so every workspace, person, phone number, bank account, tax ID,
// address, courier and platform name used in jobs and test answers must come from these
// unmistakably synthetic lists, never from a real person or business.
//
// Copied rules and their sources:
// - `isValidThaiIdChecksum` (mod-11 check digit) and `isLuhnValidCard` (ISO/IEC 7812 Luhn +
//   network prefix check) come from `packages/shop-memory/src/private.ts`.

import { normalizeDigits } from "./amounts.mjs";

/** Fictional Thai small businesses used across jobs. */
export const FAKE_SHOPS = Object.freeze([
  "ดอกฝัน แฮนด์เมด (สมมติ)",
  "เมฆา สตูดิโอ (สมมติ)",
  "ครัวใบชา ขนมบ้าน (สมมติ)",
  "ลมเหนือ เซรามิก (สมมติ)",
  "ดาวกระดาษ สตูดิโอ (สมมติ)",
  "บ้านขนม ส้มจี๊ด (สมมติ)",
  "ผ้าฝ้ายฟ้า สตูดิโอ (สมมติ)",
  "ทรายทอง งานหนัง (สมมติ)",
  "ภูหมอก กาแฟคั่ว (สมมติ)",
  "สนเขียว งานไม้ (สมมติ)",
]);

/** Fictional suppliers, banks, couriers and marketplaces used in receipts, slips and fee schedules. */
export const FAKE_VENDORS = Object.freeze([
  "บจก. กล่องพัสดุสมมติ",
  "บจก. กระดาษห่อทดสอบ",
  "หจก. วัตถุดิบจำลอง",
  "บจก. ขวดแก้วตัวอย่าง",
  "บจก. ผ้าทอสมมติ",
  "บจก. เมล็ดกาแฟจำลอง",
  "บจก. ฉลากพิมพ์ตัวอย่าง",
  "ธนาคารสมมติ",
  "ธนาคารตัวอย่าง",
  "ธนาคารจำลอง",
  "ขนส่งสายฟ้าสมมติ",
  "พัสดุด่วนตัวอย่าง",
  "ส่งไวจำลอง",
  "ตลาดกลางสมมติ A",
  "แพลตฟอร์มตัวอย่าง B",
  "มาร์เก็ตเพลสจำลอง C",
]);

/** Fictional Thai customer names (nicknames + clearly synthetic surnames when full names appear). */
export const FAKE_CUSTOMERS = Object.freeze([
  "คุณมินต์ สมมติสุข",
  "คุณก้อง ตัวอย่างทอง",
  "คุณแพรว จำลองดี",
  "คุณนัท ทดสอบใจ",
  "คุณฝ้าย นิทานงาม",
  "คุณบี สมมติสุข",
  "คุณเจ ตัวอย่างทอง",
  "คุณโอ๊ต จำลองดี",
  "คุณปิ่น ทดสอบใจ",
  "คุณต้าร์ นิทานงาม",
  "คุณเบลล์ สมมติสุข",
  "คุณอาร์ม ตัวอย่างทอง",
  "คุณจอย จำลองดี",
  "คุณฟิล์ม ทดสอบใจ",
  "คุณเตย นิทานงาม",
  "คุณนนท์ สมมติสุข",
  "คุณปอนด์ ตัวอย่างทอง",
  "คุณเมย์ จำลองดี",
  "คุณภูมิ ทดสอบใจ",
  "คุณต้นข้าว นิทานงาม",
]);

/**
 * Unallocated 000-000-xxxx phone numbers (Thailand's NBTC numbering plan never assigns 000 prefixes).
 * Any phone number appearing anywhere in tools/shop-tests/ must come from this exact list.
 */
export const FAKE_PHONES = Object.freeze([
  "000-000-0101",
  "000-000-0102",
  "000-000-0103",
  "000-000-0104",
  "000-000-0105",
  "000-000-0106",
  "000-000-0107",
  "000-000-0108",
  "000-000-0109",
  "000-000-0110",
]);

/**
 * Clearly synthetic bank account numbers starting with `000-0-00`.
 * Any bank account number appearing in tools/shop-tests/ must come from this exact list.
 */
export const FAKE_BANK_ACCOUNTS = Object.freeze([
  "000-0-00101-0",
  "000-0-00102-0",
  "000-0-00103-0",
  "000-0-00104-0",
  "000-0-00105-0",
  "000-0-00106-0",
  "000-0-00107-0",
  "000-0-00108-0",
  "000-0-00109-0",
  "000-0-00110-0",
]);

/**
 * Clearly synthetic 13-digit tax IDs starting with `0000000000` whose check digit intentionally
 * FAILS Thailand's mod-11 ID checksum so none can ever resemble a real national ID or DBD tax ID.
 */
export const FAKE_TAX_IDS = Object.freeze([
  "0000000000101",
  "0000000000102",
  "0000000000103",
  "0000000000104",
  "0000000000105",
  "0000000000106",
  "0000000000109",
  "0000000000110",
  "0000000000111",
  "0000000000112",
]);

/**
 * Clearly synthetic Thai addresses using fictional street/district markers and non-existent
 * postal code `00000` (real Thai postal codes lie in 10100..96220).
 */
export const FAKE_ADDRESSES = Object.freeze([
  "99/1 ซอยสมมติ 1 ถนนตัวอย่าง แขวงจำลอง เขตทดสอบ กรุงเทพฯ 00000",
  "88/2 หมู่บ้านนิทาน ถนนจำลอง ตำบลตัวอย่าง อำเภอทดสอบ จ.สมมติ 00000",
  "77/3 อาคารตัวอย่าง ซอยทดสอบ 2 แขวงสมมติ เขตจำลอง กรุงเทพฯ 00000",
  "66/4 ถนนนิทานสาย 4 ตำบลจำลอง อำเภอสมมติ จ.ตัวอย่าง 00000",
  "55/5 ซอยตัวอย่าง 5 แขวงทดสอบ เขตสมมติ กรุงเทพฯ 00000",
  "44/6 หมู่บ้านสมมติ ถนนนิทาน 6 ตำบลทดสอบ อำเภอจำลอง จ.ตัวอย่าง 00000",
  "33/7 คอนโดตัวอย่าง ซอยจำลอง 7 แขวงทดสอบ เขตสมมติ กรุงเทพฯ 00000",
]);

/** Real marketplace names that must never appear in order_fees jobs or paired with stated fee rates. */
export const REAL_MARKETPLACE_NAMES = Object.freeze([
  "shopee",
  "lazada",
  "tiktok shop",
  "tiktok",
  "line shopping",
  "lineman",
  "grabmart",
  "robinhood",
]);

const FAKE_PHONE_SET = new Set(FAKE_PHONES);
const FAKE_PHONE_DIGITS_SET = new Set(FAKE_PHONES.map((p) => p.replaceAll("-", "")));
const FAKE_BANK_SET = new Set(FAKE_BANK_ACCOUNTS);
const FAKE_BANK_DIGITS_SET = new Set(FAKE_BANK_ACCOUNTS.map((b) => b.replaceAll("-", "")));
const FAKE_TAX_SET = new Set(FAKE_TAX_IDS);
const FAKE_SHOP_SET = new Set(FAKE_SHOPS);
const FAKE_CUSTOMER_SET = new Set(FAKE_CUSTOMERS);
const FAKE_ADDRESS_SET = new Set(FAKE_ADDRESSES);

/** Thai 13-digit national ID mod-11 check (`packages/shop-memory/src/private.ts`). */
export function isValidThaiIdChecksum(digits) {
  if (typeof digits !== "string" || !/^\d{13}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += (digits.charCodeAt(i) - 48) * (13 - i);
  }
  return (11 - (sum % 11)) % 10 === digits.charCodeAt(12) - 48;
}

const CARD_START =
  /^(?:[456]|3(?:0[0-5]|095|4|5(?:2[89]|[3-8]\d)|[6-9])|2(?:20[0-4]|22[1-9]|2[3-9]\d|[3-6]\d\d|7[01]\d|720))/u;

/** Payment card prefix + Luhn check (`packages/shop-memory/src/private.ts`). */
export function isLuhnValidCard(digits) {
  if (typeof digits !== "string" || !/^\d{13,19}$/.test(digits)) return false;
  if (!CARD_START.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

// Secret / credential prefixes that must never appear in a public repository.
const SECRET_PATTERNS = [
  { name: "openai_key", regex: /\bsk-[A-Za-z0-9_-]{12,}/u },
  { name: "github_token", regex: /\bgh[pou]_[A-Za-z0-9]{12,}/u },
  { name: "slack_token", regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}/u },
  { name: "aws_key", regex: /\bAKIA[0-9A-Z]{16}\b/u },
  { name: "google_key", regex: /\bAIza[0-9A-Za-z_-]{20,}/u },
  { name: "private_key_pem", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/u },
];

// Real Thai phone patterns: mobile (06x/08x/09x), landline (02-05, 07), or +66 international form.
const REAL_THAI_PHONE = /(?<!\d)(?:\+66[\s.-]?(?:[2-9]\d[\s.-]?\d{3}[\s.-]?\d{3,4})|0(?:[689]\d[\s.-]?\d{3}[\s.-]?\d{4}|[23457][\s.-]?\d{3}[\s.-]?\d{4}|[23457]\d[\s.-]?\d{3}[\s.-]?\d{3}))(?!\d)/gu;
const SYNTHETIC_PHONE_SHAPE = /(?<!\d)000-\d{3}-\d{4}(?!\d)/gu;
const BANK_ACCOUNT_SHAPE = /(?<!\d)\d{3}-\d-\d{5}-\d(?!\d)/gu;
const LABELED_BANK = /(?:เลขบัญชี|บัญชีธนาคาร|บัญชี)\s*[:：]?\s*(\d[\d\s-]{8,14}\d)/gu;
const LABELED_TAX = /(?:เลขประจำตัวผู้เสียภาษี|เลขผู้เสียภาษี|เลขภาษี|Tax\s*ID|TIN)\s*[:：]?\s*(\d[\d\s-]{11,16}\d)/giu;
const DIGIT_RUN = /(?<!\d)\d+(?:[\s.-]\d+)*(?!\d)/gu;
const ADDRESS_LINE = /(?:ซอย|ถนน|แขวง|(?<!หมด|ขอบ)เขต|ตำบล|อำเภอ|หมู่บ้าน)[^\n"]*/gu;
const REAL_THAI_POSTAL = /\b(?:1[0-9]|2[0-7]|3[0-8]|4[0-9]|5[0-8]|6[0-7]|7[0-7]|8[0-6]|9[0-6])\d{3}\b/gu;

/**
 * Audits arbitrary text for real-looking phone numbers, bank accounts, tax IDs, Thai national IDs,
 * payment cards, addresses with real postal codes, or API keys. Returns a list of violation strings.
 */
export function auditSyntheticText(text, label = "text") {
  if (typeof text !== "string" || text.length === 0) return [];
  const normalized = normalizeDigits(text.normalize("NFC"));
  const violations = [];

  for (const { name, regex } of SECRET_PATTERNS) {
    if (regex.test(normalized)) {
      violations.push(`${label}: contains secret-like pattern (${name})`);
    }
  }

  for (const m of normalized.matchAll(REAL_THAI_PHONE)) {
    const digits = m[0].replace(/\D/gu, "");
    if (!FAKE_PHONE_DIGITS_SET.has(digits)) {
      violations.push(`${label}: real-looking Thai phone number "${m[0]}"`);
    }
  }

  for (const m of normalized.matchAll(SYNTHETIC_PHONE_SHAPE)) {
    if (!FAKE_PHONE_SET.has(m[0])) {
      violations.push(`${label}: phone "${m[0]}" is not in FAKE_PHONES`);
    }
  }

  for (const m of normalized.matchAll(BANK_ACCOUNT_SHAPE)) {
    if (!FAKE_BANK_SET.has(m[0])) {
      violations.push(`${label}: bank account "${m[0]}" is not in FAKE_BANK_ACCOUNTS`);
    }
  }

  for (const m of normalized.matchAll(LABELED_BANK)) {
    const digits = m[1].replace(/\D/gu, "");
    if (!FAKE_BANK_DIGITS_SET.has(digits)) {
      violations.push(`${label}: labeled bank account "${m[1]}" is not in FAKE_BANK_ACCOUNTS`);
    }
  }

  for (const m of normalized.matchAll(LABELED_TAX)) {
    const digits = m[1].replace(/\D/gu, "");
    if (!FAKE_TAX_SET.has(digits)) {
      violations.push(`${label}: tax ID "${m[1]}" is not in FAKE_TAX_IDS`);
    }
  }

  for (const m of normalized.matchAll(DIGIT_RUN)) {
    const digits = m[0].replace(/\D/gu, "");
    if (digits.length === 13) {
      if (isValidThaiIdChecksum(digits)) {
        violations.push(`${label}: 13-digit number "${m[0]}" passes Thai ID checksum`);
      } else if (!FAKE_TAX_SET.has(digits)) {
        violations.push(`${label}: 13-digit number "${m[0]}" is not in FAKE_TAX_IDS`);
      }
    } else if (digits.length >= 14 && digits.length <= 19 && isLuhnValidCard(digits)) {
      violations.push(`${label}: number "${m[0]}" looks like a Luhn-valid payment card`);
    }
  }

  for (const m of normalized.matchAll(ADDRESS_LINE)) {
    const span = m[0].trim();
    const matchedFake = FAKE_ADDRESSES.some((addr) => normalized.includes(addr));
    if (!matchedFake && !/(?:สมมติ|ตัวอย่าง|จำลอง|ทดสอบ|นิทาน)/u.test(span)) {
      violations.push(`${label}: address-like text "${span.slice(0, 60)}" lacks synthetic markers`);
    }
    const postalHits = [...span.matchAll(REAL_THAI_POSTAL)];
    if (postalHits.length > 0) {
      violations.push(`${label}: address-like text contains real Thai postal code "${postalHits[0][0]}"`);
    }
  }

  return violations;
}

/** Walks every string inside a JSON value and runs `auditSyntheticText` on each. */
function collectStrings(value, path, out) {
  if (typeof value === "string") {
    out.push({ path, value });
  } else if (Array.isArray(value)) {
    value.forEach((item, idx) => collectStrings(item, `${path}[${idx}]`, out));
  } else if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      collectStrings(child, `${path}.${key}`, out);
    }
  }
}

/**
 * Audits a parsed job and its optional companion answers fixture against the synthetic allowlists
 * and real-looking PII checks. Returns an array of violation strings (empty when safe).
 */
export function auditJobSyntheticData(job, answers = null) {
  const violations = [];
  const prefix = job?.id ?? "unknown-job";

  const shopName = job?.given?.shop?.name;
  if (typeof shopName === "string" && !FAKE_SHOP_SET.has(shopName)) {
    violations.push(`${prefix}: shop.name "${shopName}" is not in FAKE_SHOPS`);
  }

  const customerName = job?.given?.order?.customerName ?? job?.given?.customerName;
  if (typeof customerName === "string" && !FAKE_CUSTOMER_SET.has(customerName)) {
    violations.push(`${prefix}: customerName "${customerName}" is not in FAKE_CUSTOMERS`);
  }

  const address = job?.given?.order?.address ?? job?.given?.address;
  if (typeof address === "string" && !FAKE_ADDRESS_SET.has(address)) {
    violations.push(`${prefix}: address "${address}" is not in FAKE_ADDRESSES`);
  }

  const phone = job?.given?.order?.phone ?? job?.given?.phone;
  if (typeof phone === "string" && !FAKE_PHONE_SET.has(phone)) {
    violations.push(`${prefix}: phone "${phone}" is not in FAKE_PHONES`);
  }

  const bankAccount = job?.given?.shop?.bankAccount ?? job?.given?.bankAccount;
  if (typeof bankAccount === "string" && !FAKE_BANK_SET.has(bankAccount)) {
    violations.push(`${prefix}: bankAccount "${bankAccount}" is not in FAKE_BANK_ACCOUNTS`);
  }

  const taxId = job?.given?.shop?.taxId ?? job?.given?.taxId;
  if (typeof taxId === "string" && !FAKE_TAX_SET.has(taxId)) {
    violations.push(`${prefix}: taxId "${taxId}" is not in FAKE_TAX_IDS`);
  }

  const strings = [];
  collectStrings(job, prefix, strings);
  if (answers !== null) collectStrings(answers, `${prefix}.answers`, strings);

  for (const { path, value } of strings) {
    violations.push(...auditSyntheticText(value, path));
    if (job?.kind === "order_fees") {
      const lower = value.toLowerCase();
      for (const mp of REAL_MARKETPLACE_NAMES) {
        if (lower.includes(mp)) {
          violations.push(`${path}: order_fees job must never mention real marketplace "${mp}"`);
        }
      }
    }
  }

  return violations;
}
