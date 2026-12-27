// Manut AI's report scrubber (item 401). Runs `@manut/mask-secrets` first, then applies T3 Code's lifted
// `telemetryScrub` passes alongside Thai-specific and financial redactors (Thai phone numbers, 13-digit IDs,
// bank account numbers, order/tracking numbers, LINE IDs, amounts of money, ID-named key values, and known
// workspace/people/customer names). All redactions run before truncation so cutting at 300 characters never
// leaves half of a secret behind, and every pattern avoids RegExp lookbehind for macOS 11 WKWebView.
import { maskSpans } from "@manut/mask-secrets";
import {
  CREDENTIAL_URL,
  EMAIL,
  escapeRegExp,
  FEEDBACK_TEXT_MAX_CHARS,
  JWT,
  matchPatternSpans,
  REDACTED,
  redactLongRuns,
  redactPaths,
  redactSpans,
  stripUrlQueryAndHash,
  TOKEN_PREFIX,
  type RedactSpan,
} from "./telemetryScrub";

/** Hard bound on characters read before scrubbing, so a multi-megabyte accidental paste stays O(n). */
export const MAX_SCRUB_INPUT_CHARS = 16_384;
/** Maximum number of known sensitive terms expanded from the caller's context. */
export const MAX_KNOWN_VALUES = 256;
/** Maximum code points kept per known sensitive term. */
export const MAX_KNOWN_VALUE_CHARS = 120;
/** Maximum length of a structured error code accepted in a report. */
export const MAX_ERROR_CODE_CHARS = 64;

/** Known private names held by the app for the active workspace, passed in so none leave on a report. */
export interface ScrubContext {
  /** Workspace or business names known to the app. */
  readonly workspaces?: readonly string[];
  /** Team member, staff, or owner names known to the app. */
  readonly people?: readonly string[];
  /** Customer names known to the app. */
  readonly customers?: readonly string[];
  /** Extra known private strings (paths, handles, addresses). */
  readonly extra?: readonly string[];
}

export type ScrubSensitiveInput = ScrubContext | readonly string[];

export interface ScrubResult {
  readonly text: string;
  readonly cut: boolean;
  readonly redacted: boolean;
}

const INVISIBLE_OR_CONTROL =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u061C\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/gu;
const ASCII_WORD_CHAR = /[A-Za-z0-9_]/u;
const DIGIT_OR_LATIN = /[A-Za-z0-9]/u;
const HAS_LATIN = /[A-Za-z]/u;
const HAS_DIGIT = /\d/u;

const FULLWIDTH_MAP: Record<string, string> = {
  "\uFF1A": ":",
  "\uFF1D": "=",
  "\uFF0B": "+",
  "\uFF0D": "-",
  "\uFF0C": ",",
  "\uFF0E": ".",
  "\uFF20": "@",
  "\uFF03": "#",
  "\uFF08": "(",
  "\uFF09": ")",
  "\uFF3F": "_",
  "\uFF0F": "/",
  "\uFFE5": "\u00A5",
  "\uFF04": "$",
  "\u3000": " ",
  "\u2010": "-",
  "\u2011": "-",
  "\u2012": "-",
  "\u2013": "-",
  "\u2014": "-",
  "\u2015": "-",
  "\u2212": "-",
  "\u30FC": "-",
};

/**
 * Normalizes line breaks, strips invisible zero-width/bidi/control characters (which could split a phone number or
 * name), and folds decomposed Thai SARA AM (`\u0E4D\u0E32`) to canonical `\u0E33` before NFC normalization.
 */
function normalizeInput(text: string): string {
  return text
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .replaceAll(INVISIBLE_OR_CONTROL, "")
    .replaceAll("\u0E4D\u0E32", "\u0E33")
    .normalize("NFC");
}

/**
 * Strictly 1-to-1 UTF-16 length-preserving projection of Thai digits, full-width digits/letters/punctuation, and
 * Unicode dashes to plain ASCII. Every `[start, end)` span found on the projection maps identically onto `text`.
 */
function projectForMatching(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0x0e50 && code <= 0x0e59) {
      out += String.fromCharCode(0x30 + (code - 0x0e50));
    } else if (code >= 0xff10 && code <= 0xff19) {
      out += String.fromCharCode(0x30 + (code - 0xff10));
    } else if (code >= 0xff21 && code <= 0xff3a) {
      out += String.fromCharCode(0x41 + (code - 0xff21));
    } else if (code >= 0xff41 && code <= 0xff5a) {
      out += String.fromCharCode(0x61 + (code - 0xff41));
    } else {
      const ch = text[i]!;
      out += FULLWIDTH_MAP[ch] ?? ch;
    }
  }
  return out;
}

/** Runs `@manut/mask-secrets` first and replaces its exact masked ranges with `[redacted]`. */
function maskSecretsPass(text: string): string {
  const spans = maskSpans(text);
  if (spans.length === 0) return text;
  return redactSpans(
    text,
    spans.map((span) => [span.from, span.to] as const),
  );
}

/** Generic Thai/English business words never split out as standalone known-name tokens. */
const GENERIC_NAME_PARTS: ReadonlySet<string> = new Set([
  "ร้าน",
  "บริษัท",
  "จำกัด",
  "มหาชน",
  "หจก",
  "ห้างหุ้นส่วน",
  "สาขา",
  "คุณ",
  "พี่",
  "น้อง",
  "นาย",
  "นาง",
  "นางสาว",
  "ลูกค้า",
  "ทีม",
  "shop",
  "store",
  "company",
  "co",
  "ltd",
  "inc",
  "llc",
  "studio",
  "team",
  "workspace",
  "official",
  "thailand",
  "thai",
  "group",
  "khun",
  "mrs",
  "miss",
  "manut",
  "line",
  "google",
]);

const WORKSPACE_PREFIX = /^(?:ร้าน|บริษัท|ห้างหุ้นส่วนจำกัด|หจก\.?|บจก\.?)\s*/u;
const WORKSPACE_SUFFIX = /\s*(?:จำกัด(?:\s*\(มหาชน\))?|co\.?,?\s*ltd\.?|ltd\.?|inc\.?)$/iu;
const PERSON_TITLE_PREFIX = /^(?:คุณ|พี่|น้อง|นาย|นางสาว|นาง|น\.ส\.|mr\.?|mrs\.?|ms\.?|khun|k\.)\s*/iu;
const SHORT_NAME_TITLE_BEFORE = /(?:คุณ|พี่|น้อง|ลูกค้า|นาย|นาง|นางสาว|น\.ส\.|K\.|Khun)[ \t]*$/iu;
const SHORT_NAME_SPACE_BEFORE = /(?:^|[\s.,;:!?()[\]"'/-])$/u;
const SHORT_NAME_AFTER = /^(?:$|[\s.,;:!?()[\]"'/-])/u;

interface KnownTerm {
  readonly value: string;
  readonly shortName: boolean;
}

/** Expands workspace, people, customer, and extra names into bounded, normalized terms for redaction. */
export function normalizeSensitive(input?: ScrubSensitiveInput): KnownTerm[] {
  if (!input) return [];
  const fullSet = new Map<string, KnownTerm>();
  const add = (raw: string, shortName = false) => {
    if (fullSet.size >= MAX_KNOWN_VALUES) return;
    const cleaned = normalizeInput(raw).trim();
    if (!cleaned) return;
    const clipped = Array.from(cleaned).slice(0, MAX_KNOWN_VALUE_CHARS).join("").trim();
    const len = Array.from(clipped).length;
    if (shortName ? len < 2 : len < 3) return;
    const key = clipped.toLowerCase();
    if (GENERIC_NAME_PARTS.has(key)) return;
    const existing = fullSet.get(key);
    if (!existing || (existing.shortName && !shortName)) {
      fullSet.set(key, { value: clipped, shortName });
    }
  };

  const addLines = (values: readonly string[] | undefined, kind: "workspace" | "person" | "extra") => {
    if (!values) return;
    for (const raw of values) {
      const normalized = normalizeInput(raw);
      for (const line of normalized.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const len = Array.from(trimmed).length;
        if (len >= 3) {
          add(trimmed, false);
        } else if (len === 2 && kind === "person") {
          add(trimmed, true);
        }
        if (kind === "workspace") {
          const core = trimmed.replace(WORKSPACE_PREFIX, "").replace(WORKSPACE_SUFFIX, "").trim();
          if (Array.from(core).length >= 3) add(core, false);
        } else if (kind === "person") {
          const withoutTitle = trimmed.replace(PERSON_TITLE_PREFIX, "").trim();
          if (Array.from(withoutTitle).length >= 3) {
            add(withoutTitle, false);
          } else if (Array.from(withoutTitle).length === 2) {
            add(withoutTitle, true);
          }
          // Multi-word personal and customer names: redact each name part (first/last) when written alone.
          for (const part of withoutTitle.split(/[\s,()]+/u)) {
            const cleanedPart = part.replace(/^[."'/-]+|[."'/-]+$/gu, "");
            const partLen = Array.from(cleanedPart).length;
            if (partLen >= 3) add(cleanedPart, false);
            else if (partLen === 2) add(cleanedPart, true);
          }
        }
      }
    }
  };

  if (Array.isArray(input)) {
    addLines(input, "extra");
  } else {
    const ctx = input as ScrubContext;
    addLines(ctx.workspaces, "workspace");
    addLines(ctx.people, "person");
    addLines(ctx.customers, "person");
    addLines(ctx.extra, "extra");
  }
  return [...fullSet.values()];
}

/** Collects spans for known workspace, people, customer, and extra terms without RegExp lookbehind. */
function matchKnownTerms(text: string, terms: readonly KnownTerm[]): RedactSpan[] {
  const spans: RedactSpan[] = [];
  for (const term of terms) {
    const flags = HAS_LATIN.test(term.value) ? "giu" : "gu";
    const re = new RegExp(escapeRegExp(term.value), flags);
    const asciiStart = ASCII_WORD_CHAR.test(term.value[0]!);
    const asciiEnd = ASCII_WORD_CHAR.test(term.value[term.value.length - 1]!);
    for (const match of text.matchAll(re)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (asciiStart && start > 0 && ASCII_WORD_CHAR.test(text[start - 1]!)) continue;
      if (asciiEnd && end < text.length && ASCII_WORD_CHAR.test(text[end]!)) continue;
      if (term.shortName) {
        const before = text.slice(Math.max(0, start - 16), start);
        const after = text.slice(end, end + 2);
        const hasTitle = SHORT_NAME_TITLE_BEFORE.test(before);
        const hasSpaces = SHORT_NAME_SPACE_BEFORE.test(before) && SHORT_NAME_AFTER.test(after);
        if (!hasTitle && !hasSpaces) continue;
      }
      spans.push([start, end]);
    }
  }
  return spans;
}

// ---- Phone numbers, 13-digit IDs, cards, and bank accounts (matched against projected ASCII digits) ----

const PHONE_INTL_MOBILE = /(?:\+66|0066)(?:[ \t.-]*\(?0\)?)?[ \t.-]*[689](?:[ \t.-]{0,3}\d){8}(?!\d)/gu;
const PHONE_INTL_LANDLINE = /(?:\+66|0066)(?:[ \t.-]*\(?0\)?)?[ \t.-]*[2-57](?:[ \t.-]{0,3}\d){7}(?!\d)/gu;
const PHONE_BARE_66_MOBILE = /66[ \t.-]+[689](?:[ \t.-]{0,3}\d){8}(?!\d)/gu;
const PHONE_LOCAL_MOBILE_PAREN = /\(0[689]\d\)[ \t.-]{0,3}\d{3}[ \t.-]{0,3}\d{4}(?!\d)/gu;
const PHONE_LOCAL_MOBILE = /0[689](?:[ \t.-]{0,3}\d){8}(?!\d)/gu;
const PHONE_LOCAL_LANDLINE_PAREN = /\(0(?:2|[3457]\d)\)[ \t.-]{0,3}\d{3,4}[ \t.-]{0,3}\d{3,4}(?!\d)/gu;
const PHONE_LOCAL_LANDLINE = /0[2-57](?:[ \t.-]{0,3}\d){7}(?!\d)/gu;
const PHONE_LABELED =
  /(?:(?:เบอร์(?:โทรศัพท์|โทร|มือถือ|ติดต่อ|ลูกค้า|ร้าน)?|โทรศัพท์|โทร|ติดต่อ|tel|phone|mobile|cell|hotline)(?:[ \t]*(?:[:=]|ที่|ได้|มา|คือ|ของลูกค้า|ของร้าน)){0,2}[ \t]*)(\+?\(?\d[\d \t().-]{6,18}\d)(?!\d)/giu;

// Contiguous 10 to 19 digit runs catch unformatted 10-digit phones/bank accounts, 12-digit GSB/BAAC accounts,
// 13-digit Thai national/tax IDs, 15-digit PromptPay e-wallets, Lazada/TikTok order IDs, and 16-digit cards.
const LONG_DIGIT_RUN = /\d{10,19}(?!\d)/gu;

// Grouped numbers separated by spaces, dashes, or dots: classified by group structure so dates (`2026-12-27 10:30`)
// are never touched while Thai IDs, cards, and Thai bank account formats are always caught.
const GROUPED_DIGITS = /\d+(?:[ \t.-]{1,3}\d+)+/gu;

const THAI_ID_SPLITS: ReadonlySet<number> = new Set([1, 5, 10, 12]);
const BANK_GROUP_SHAPES: ReadonlySet<string> = new Set([
  // 10-digit Thai bank formats (KBANK, SCB, BBL, KTB, BAY, TTB, UOB, CIMB, KKP, LH).
  "3-1-5-1",
  "3-3-4",
  "3-1-6",
  "3-6-1",
  "3-7",
  "4-3-3",
  "4-4-2",
  "2-4-4",
  "3-2-5",
  "3-4-3",
  // 11- and 12-digit Thai bank formats (GSB, BAAC, savings accounts).
  "3-1-5-2",
  "3-1-5-3",
  "3-4-5",
  "4-4-4",
  "3-3-3-3",
  "3-1-4-4",
  "3-2-4-3",
  "4-3-5",
  "3-5-4",
  // 13-digit grouped IDs written in non-standard groups (e.g., 4-4-4-1, 1-4-5-3).
  "1-4-5-2-1",
  "1-4-5-3",
  "4-4-4-1",
]);

const BANK_OR_ID_LABELED =
  /(?:(?:เลขที่บัญชี|เลขบัญชี|บัญชีธนาคาร|บัญชี|บช\.?|พร้อมเพย์|promptpay|บัตรประชาชน|เลขบัตรประชาชน|เลขบัตร|เลขประจำตัวประชาชน|เลขประจำตัว|เลขผู้เสียภาษี|เลขที่ผู้เสียภาษี|เลขภาษี|ทะเบียนนิติบุคคล|ธนาคาร|กสิกรไทย|กสิกร|ไทยพาณิชย์|กรุงเทพ|กรุงไทย|กรุงศรี|ทหารไทย|ออมสิน|ธ\.?ก\.?ส\.?|เกียรตินาคิน|ทรูมันนี่|\b(?:kbank|k-?bank|scb|bbl|ktb|bay|ttb|gsb|baac|uob|cimb|kkp|tisco|lhbank|ibank|truemoney|bank\s*account|account|acct|iban|a\/c|tax\s*id|citizen\s*id|national\s*id|id\s*card|card\s*(?:no\.?|number)?)\b)(?:[ \t]*(?:[:=#-]|ที่|เลขที่|เลข|หมายเลข|ธนาคาร|กสิกรไทย|กสิกร|ไทยพาณิชย์|กรุงเทพ|กรุงไทย|กรุงศรี|ออมสิน|ของลูกค้า|ของร้าน|ลูกค้า|ร้าน|คือ|no\.?|number)){0,3}[ \t]*)(\d(?:[ \t.-]{0,2}\d){7,18})(?!\d)/giu;

// ---- Order, invoice, receipt, slip, and parcel tracking numbers ----

const SHOPEE_ORDER_SN = /\b2[0-9](?:0[1-9]|1[0-2])(?:0[1-9]|[12][0-9]|3[01])[0-9A-Z]{6,10}\b/gu;
const COURIER_TRACKING =
  /\b(?:(?:SPXTH|LEXTH|NVTH|KEX|SDOF|SHP|JNT|KER|FLASH)[0-9A-Za-z]{5,18}|TH\d{2}[0-9A-Za-z]{7,16}|[A-Z]{2}\d{9}TH)\b/gu;
const PREFIXED_ORDER_CODE =
  /\b(?:ORD|ORDER|INV|INVOICE|PO|SO|DO|QT|REC|RCP|TAX|REF|TXN|SLIP|BIL|BILL|BKG|AWB)(?:[-_#][A-Za-z0-9-]{3,20}|[A-Za-z]{0,2}\d[A-Za-z0-9-]{3,18})\b/giu;
const HASH_ORDER_CODE = /#(?:[A-Za-z]{1,6}[-_]?)?\d{3,16}(?:[-_][A-Za-z0-9]{1,8})?/gu;
const ORDER_LABELED =
  /(?:(?:(?:เลขที่|เลข|หมายเลข|รหัส)?(?:ออเดอร์|ออร์เดอร์|คำสั่งซื้อ|ใบสั่งซื้อ|พัสดุ|แทร็กกิ้ง|แทร็ก|ใบกำกับภาษี|ใบกำกับ|ใบเสร็จ|ใบแจ้งหนี้|บิล|อ้างอิง|สลิป|ธุรกรรม|รายการโอน|การจอง)(?:ที่|เลขที่|เลข|หมายเลข|รหัส)?|\b(?:orders?|po|invoices?|inv|receipts?|tracking|parcel|shipment|waybill|awb|booking|reservation|transaction|txn|slip|bill|ref|reference)(?:[ \t]*(?:no\.?|number|num|id|code|sn))?)(?:[ \t]*(?:[:=#-]|ที่|คือ|ไทย|ของลูกค้า|ของร้าน|Shopee|Lazada|TikTok|Flash|Kerry|ไปรษณีย์)){0,2}[ \t]*)(#?[A-Za-z0-9][A-Za-z0-9_./-]{2,28})(?=$|[\s.,;:!?()[\]"'”’\u0E00-\u0E7F])/giu;

const DATE_LIKE = /^(?:\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}-\d{1,2}-\d{2,4})$/u;

// ---- LINE IDs and handles ----

const LINE_URL = /(?:https?:\/\/)?(?:www\.)?(?:line\.me|lin\.ee)\/[^\s"'`<>()[\]]+/giu;
const LINE_INTERNAL_ID = /\b[UCR][0-9a-f]{32}\b/giu;
const AT_HANDLE = /@[A-Za-z0-9][A-Za-z0-9._-]{1,39}(?![A-Za-z0-9._-])/gu;
const LINE_ID_LABELED_STRICT =
  /(?:(?:line[ \t]*id|id[ \t]*line|ไลน์[ \t]*ไอดี|ไอดี[ \t]*ไลน์|แอดไลน์|add[ \t]*line|line[ \t]*handle|บัญชีไลน์|ไลน์ลูกค้า|ไลน์ร้าน)(?:[ \t]*(?:[:=]|คือ|ของลูกค้า|ของร้าน|ที่)){0,2}[ \t]*)(@?[A-Za-z0-9][A-Za-z0-9._-]{1,39})(?=$|[\s.,;:!?()[\]"'”’\u0E00-\u0E7F])/giu;
const LINE_ID_LABELED_COLON =
  /(?:(?:\bline|ไลน์)[ \t]*[:=][ \t]*)(@?[A-Za-z0-9][A-Za-z0-9._-]{1,39})(?=$|[\s.,;:!?()[\]"'”’\u0E00-\u0E7F])/giu;

const SAFE_LINE_WORDS: ReadonlySet<string> = new Set([
  "oa",
  "official",
  "login",
  "bot",
  "api",
  "webhook",
  "chat",
  "app",
  "pay",
  "man",
  "shopping",
  "myshop",
  "notify",
  "messaging",
  "error",
  "ok",
  "on",
  "off",
  "true",
  "false",
]);

// ---- Amounts of money ----

const CURRENCY_PREFIX_SYMBOL =
  /(?:[+-][ \t]*)?(?:US\$|HK\$|NT\$|AU\$|NZ\$|S\$|A\$|C\$|CA\$|RM|[\u0E3F$\u20AC\u00A3\u00A5\u20A9\u20B9\u20AB\u20B1])[ \t]*(?:[+-][ \t]*)?(?:\d{1,3}(?:[ ,]\d{3})+(?:[.,]\d{1,4})?|\d+(?:[.,]\d{1,4})?)(?:[ \t]*(?:พัน|หมื่น|แสน|ล้าน)|[KkMm](?![A-Za-z]))?(?:[ \t]*(?:บาท(?:ถ้วน)?|บ\.|สตางค์|สต\.))?/gu;

const CURRENCY_PREFIX_CODE =
  /(?:[+-][ \t]*)?\b(?:THB|USD|EUR|GBP|JPY|KRW|CNY|RMB|SGD|MYR|VND|IDR|PHP|HKD|TWD|AUD|CAD|CHF|INR|LAK|MMK|KHR)[ \t]*(?:[+-][ \t]*)?(?:\d{1,3}(?:[ ,]\d{3})+(?:[.,]\d{1,4})?|\d+(?:[.,]\d{1,4})?)(?:[ \t]*(?:พัน|หมื่น|แสน|ล้าน)|[KkMm](?![A-Za-z]))?/giu;

const CURRENCY_SUFFIX =
  /(?:[+-][ \t]*)?(?:\d{1,3}(?:,\d{3})+(?:\.\d{1,4})?|\d+(?:\.\d{1,4})?)(?:[ \t]*(?:พัน|หมื่น|แสน|ล้าน)|[KkMm](?![A-Za-z]))?[ \t]*(?:บาท(?:ถ้วน)?|บ\.|บ(?=$|[\s.,;:!?()[\]/"'”’])|สตางค์|สต\.|ดอลลาร์|ดอล|เยน|หยวน|วอน|ปอนด์|ยูโร|ริงกิต|[\u0E3F$\u20AC\u00A3\u00A5\u20A9\u20B9\u20AB\u20B1]|\b(?:THB|USD|EUR|GBP|JPY|KRW|CNY|RMB|SGD|MYR|VND|IDR|PHP|HKD|TWD|AUD|CAD|CHF|INR|LAK|MMK|KHR)\b)/giu;

const MONEY_LABELED_THAI =
  /(?:(?:ยอดขาย|ยอดรวม|ยอดโอน|ยอดเงิน|ยอดสุทธิ|ยอดค้าง|ยอดคืน|ยอดชำระ|ยอด|ราคาขาย|ราคาทุน|ราคา|ต้นทุน|กำไรสุทธิ|กำไร|ขาดทุน|ค่าส่ง|ค่าขนส่ง|ค่าธรรมเนียม|ค่าคอมมิชชั่น|ค่าคอม|ค่าบริการ|ส่วนลด|เงินทอน|โอนเงิน|โอนมา|โอนไป|โอนผิด|โอน|จ่ายเงิน|จ่าย|ชำระเงิน|ชำระ|คืนเงิน|เก็บเงินปลายทาง|เก็บปลายทาง|เก็บเงิน|มัดจำ|ภาษีมูลค่าเพิ่ม|ภาษี|รายได้|รายรับ|รายจ่าย|เงินเดือน|ค่าแรง|ค่าเช่า|วงเงิน|มูลค่า|ซื้อ|ขาย|เบิก|ถอน|ฝาก|ค้างชำระ|ค้างจ่าย|หักค่า|หัก|รับเงิน|คิดเงิน|รวมเป็น|ทั้งสิ้น|บิลละ|ชิ้นละ|อันละ|ตัวละ|กล่องละ|ใบละ)(?:[ \t]*(?:[:=]|คือ|เป็น|อยู่ที่|ประมาณ|ราว|วันนี้|เดือนนี้|เมื่อวาน|ทั้งหมด|สุทธิ|ผิดเป็น|หักไป|เหลือ|เพิ่ม|ลด|เข้า|ออก|มา|ไป|ให้|ลูกค้า|ร้าน|ละ|อีก)){0,3}[ \t]*)([+-]?[ \t]*(?:\d{1,3}(?:,\d{3})+(?:\.\d{1,4})?|\d+(?:\.\d{1,4})?)(?:[ \t]*(?:พัน|หมื่น|แสน|ล้าน))?)(?![ \t]*%|\d|[A-Za-z])/gu;

const MONEY_LABELED_EN =
  /(?:\b(?:price|total|subtotal|amount|cost|profit|loss|fees?|shipping|discount|refund|paid|pay|transfer(?:red)?|balance|revenue|sales|tax|vat|salary|rent|budget|deposit|cod|charged?)(?:[ \t]*(?:[:=]|is|was|of))?[ \t]+)([+-]?[ \t]*(?:\d{1,3}(?:,\d{3})+(?:\.\d{1,4})?|\d+(?:\.\d{1,4})?)(?:[KkMm](?![A-Za-z]))?)(?![ \t]*%|\d|[A-Za-z])/giu;

const NON_MONEY_UNIT_AFTER =
  /^[ \t]*(?:ชิ้น|รายการ|คน|ครั้ง|วัน|เดือน|ปี|หน้า|แถว|คอลัมน์|บรรทัด|ชั่วโมง|นาที|วินาที|ไฟล์|รูป|ภาพ|ออเดอร์|ออร์เดอร์|items?|orders?|days?|months?|years?|times?|rows?|cols?|pages?|files?|min|mins|sec|hrs?)\b/iu;

const STANDALONE_CURRENCY_DECIMAL = /(?:[+-][ \t]*)?\d{1,3}(?:,\d{3})+\.\d{2}(?!\d)/gu;

// ---- ID-named keys and Thai/English password/PIN/OTP values ----

const ID_KEY_VALUE =
  /(?:["']?(?:(?:customer|user|shop|workspace|tenant|account|member|order|invoice|receipt|payment|slip|line|client|buyer|seller|staff|employee|tax|citizen|national|passport|bank|card|session|device|chat|thread|message|connection)[_-]?id|(?:customer|user|shop|workspace|tenant|account|member|order|invoice|receipt|payment|slip|line|client|buyer|seller|staff|employee|tax|citizen|national|passport|bank|card|session|device|chat|thread|message|connection)Id|id)["']?[ \t]*[:=][ \t]*)(["']?)([^\s"',;)}\]]+)\1/gu;

const SAFE_ID_KEY_VALUES: ReadonlySet<string> = new Set(["true", "false", "null", "none", "undefined", REDACTED]);

const PASSWORD_PIN_OTP_LABELED =
  /(?:(?:รหัสผ่าน|พาสเวิร์ด|พาสเวิด|รหัสลับ|รหัสเข้าเครื่อง|รหัสเข้าระบบ|รหัสปลดล็อ[คก]|รหัสไวไฟ|รหัส[ \t]*(?:otp|pin|พิน|เอทีเอ็ม|โอทีพี)|รหัสยืนยัน|\b(?:otp|pin(?:[ \t]*code)?|passcode|password|passwd|pwd)\b)(?:[ \t]*(?:[:=]|คือ|เป็น|ของร้าน|ของเครื่อง|ของลูกค้า|ไวไฟ|wi-?fi)){0,2}[ \t]*)(["']?)([^\s"',;)}\]]{3,64})\1/giu;

const SAFE_PASSWORD_WORDS: ReadonlySet<string> = new Set([
  "ผิด",
  "ไม่ผ่าน",
  "ไม่ได้",
  "หาย",
  "ลืม",
  "ใหม่",
  "เดิม",
  "หมดอายุ",
  "ซ้ำ",
  "ไม่ตรง",
  "error",
  "failed",
  "invalid",
  "expired",
  "missing",
  "none",
  "reset",
  REDACTED,
]);

/** Collects spans for pattern matches that must not be preceded by a Latin letter or digit. */
function matchWithPrefixGuard(
  proj: string,
  pattern: RegExp,
  forbidBefore: RegExp,
): RedactSpan[] {
  const spans: RedactSpan[] = [];
  for (const match of proj.matchAll(pattern)) {
    const start = match.index;
    if (start === undefined || match[0].length === 0) continue;
    if (start > 0 && forbidBefore.test(proj[start - 1]!)) continue;
    spans.push([start, start + match[0].length]);
  }
  return spans;
}

/** Collects the value span (capture group `groupIndex`) from a label-prefixed pattern. */
function matchCapturedValueSpans(
  proj: string,
  pattern: RegExp,
  groupIndex: number,
  accept?: (value: string, matchStart: number, valueStart: number, valueEnd: number) => boolean,
): RedactSpan[] {
  const spans: RedactSpan[] = [];
  for (const match of proj.matchAll(pattern)) {
    const matchStart = match.index;
    const value = match[groupIndex];
    if (matchStart === undefined || !value) continue;
    // Locate the captured group at the end of the match (before any trailing quote) so repeated substrings in the
    // label cannot shift the value offset.
    const full = match[0];
    const valueOffset = full.lastIndexOf(value);
    if (valueOffset < 0) continue;
    const valueStart = matchStart + valueOffset;
    const valueEnd = valueStart + value.length;
    if (accept && !accept(value, matchStart, valueStart, valueEnd)) continue;
    spans.push([valueStart, valueEnd]);
  }
  return spans;
}

/** Detects grouped Thai ID numbers, bank accounts, and card numbers without matching dates or timestamps. */
function matchGroupedNumericIds(proj: string): RedactSpan[] {
  const spans: RedactSpan[] = [];
  for (const match of proj.matchAll(GROUPED_DIGITS)) {
    const start = match.index;
    if (start === undefined) continue;
    const raw = match[0];
    if (start > 0 && DIGIT_OR_LATIN.test(proj[start - 1]!)) continue;
    const end = start + raw.length;
    if (end < proj.length && DIGIT_OR_LATIN.test(proj[end]!)) continue;

    const groups = raw.split(/[ \t.-]+/u);
    if (groups.length < 2) continue;
    const lengths = groups.map((g) => g.length);
    const totalDigits = lengths.reduce((sum, n) => sum + n, 0);
    const shape = lengths.join("-");

    // Splits cumulative positions for Thai ID check (1-4-5-2-1 and any run-together subset of those split points).
    const splits: number[] = [];
    let acc = 0;
    for (let i = 0; i < lengths.length - 1; i += 1) {
      acc += lengths[i]!;
      splits.push(acc);
    }

    const isThaiIdShape = totalDigits === 13 && splits.every((pos) => THAI_ID_SPLITS.has(pos));
    const isCardShape =
      totalDigits >= 13 &&
      totalDigits <= 19 &&
      (splits.every((pos) => pos % 4 === 0) || splits.every((pos) => pos === 4 || pos === 10));
    const isBankShape = BANK_GROUP_SHAPES.has(shape);

    if (isThaiIdShape || isCardShape || isBankShape) {
      spans.push([start, end]);
    }
  }
  return spans;
}

/** Collects all Manut-specific private-data spans against `proj` (exact 1-to-1 indices with `text`). */
function collectManutSpans(proj: string): RedactSpan[] {
  const spans: RedactSpan[] = [];

  // 1. Phone numbers (+66, 0066, local 0 mobile & landline, labeled phones).
  spans.push(...matchPatternSpans(proj, [PHONE_INTL_MOBILE, PHONE_INTL_LANDLINE]));
  spans.push(...matchWithPrefixGuard(proj, PHONE_BARE_66_MOBILE, DIGIT_OR_LATIN));
  spans.push(...matchWithPrefixGuard(proj, PHONE_LOCAL_MOBILE_PAREN, DIGIT_OR_LATIN));
  spans.push(...matchWithPrefixGuard(proj, PHONE_LOCAL_MOBILE, /[A-Za-z0-9/]/u));
  spans.push(
    ...matchWithPrefixGuard(proj, PHONE_LOCAL_LANDLINE_PAREN, DIGIT_OR_LATIN).filter(([s, e]) => {
      const digits = proj.slice(s, e).replace(/\D/gu, "");
      return digits.length === 9;
    }),
  );
  spans.push(...matchWithPrefixGuard(proj, PHONE_LOCAL_LANDLINE, /[A-Za-z0-9/]/u));
  spans.push(
    ...matchCapturedValueSpans(proj, PHONE_LABELED, 1, (value) => {
      const digits = value.replace(/\D/gu, "");
      return digits.length >= 8 && digits.length <= 15 && !DATE_LIKE.test(value.trim());
    }),
  );

  // 2. Contiguous 10-19 digit runs (13-digit IDs, unformatted bank accounts, cards, Lazada/TikTok order IDs).
  spans.push(...matchWithPrefixGuard(proj, LONG_DIGIT_RUN, /[A-Za-z0-9]/u));

  // 3. Grouped 13-digit IDs, card numbers, and Thai bank account numbers.
  spans.push(...matchGroupedNumericIds(proj));
  spans.push(
    ...matchCapturedValueSpans(proj, BANK_OR_ID_LABELED, 1, (value) => {
      const digits = value.replace(/\D/gu, "");
      return digits.length >= 8 && digits.length <= 19 && !DATE_LIKE.test(value.trim());
    }),
  );

  // 4. Order, invoice, receipt, slip, and parcel tracking numbers.
  spans.push(
    ...matchPatternSpans(proj, [SHOPEE_ORDER_SN, COURIER_TRACKING, PREFIXED_ORDER_CODE]).filter(([s, e]) =>
      HAS_DIGIT.test(proj.slice(s, e)),
    ),
  );
  spans.push(...matchWithPrefixGuard(proj, HASH_ORDER_CODE, /[A-Za-z0-9/_.-]/u));
  spans.push(
    ...matchCapturedValueSpans(proj, ORDER_LABELED, 1, (value) => {
      if (value === REDACTED || !HAS_DIGIT.test(value)) return false;
      if (DATE_LIKE.test(value)) return false;
      return true;
    }),
  );

  // 5. LINE URLs, internal Messaging API IDs, @handles, and labeled LINE IDs.
  spans.push(...matchPatternSpans(proj, [LINE_URL, LINE_INTERNAL_ID]));
  spans.push(...matchWithPrefixGuard(proj, AT_HANDLE, /[A-Za-z0-9._%+-]/u));
  spans.push(
    ...matchCapturedValueSpans(proj, LINE_ID_LABELED_STRICT, 1, (value) => {
      const low = value.toLowerCase();
      if (low === REDACTED) return false;
      return !SAFE_LINE_WORDS.has(low);
    }),
  );
  spans.push(
    ...matchCapturedValueSpans(proj, LINE_ID_LABELED_COLON, 1, (value) => {
      const low = value.toLowerCase();
      if (low === REDACTED) return false;
      if (SAFE_LINE_WORDS.has(low)) return false;
      return true;
    }),
  );

  // 6. Amounts of money (currency symbols, ISO codes, Thai baht/satang/scales, labeled amounts, comma decimals).
  spans.push(...matchPatternSpans(proj, [CURRENCY_PREFIX_SYMBOL, CURRENCY_PREFIX_CODE]));
  spans.push(...matchWithPrefixGuard(proj, CURRENCY_SUFFIX, /[A-Za-z0-9]/u));
  spans.push(...matchWithPrefixGuard(proj, STANDALONE_CURRENCY_DECIMAL, /[A-Za-z0-9]/u));
  spans.push(
    ...matchCapturedValueSpans(proj, MONEY_LABELED_THAI, 1, (_value, _ms, _vs, valueEnd) => {
      return !NON_MONEY_UNIT_AFTER.test(proj.slice(valueEnd, valueEnd + 24));
    }),
  );
  spans.push(
    ...matchCapturedValueSpans(proj, MONEY_LABELED_EN, 1, (_value, _ms, _vs, valueEnd) => {
      return !NON_MONEY_UNIT_AFTER.test(proj.slice(valueEnd, valueEnd + 24));
    }),
  );

  // 7. Values under id-named keys (`customer_id=...`, `"shopId": "..."`).
  spans.push(
    ...matchCapturedValueSpans(proj, ID_KEY_VALUE, 2, (value, matchStart, valueStart) => {
      if (matchStart > 0 && ASCII_WORD_CHAR.test(proj[matchStart - 1]!)) return false;
      if (proj.startsWith(REDACTED, valueStart)) return false;
      return !SAFE_ID_KEY_VALUES.has(value.toLowerCase());
    }),
  );

  // 8. Thai/English password, PIN, and OTP values.
  spans.push(
    ...matchCapturedValueSpans(proj, PASSWORD_PIN_OTP_LABELED, 2, (value, matchStart, valueStart) => {
      if (matchStart > 0 && ASCII_WORD_CHAR.test(proj[matchStart - 1]!)) return false;
      if (proj.startsWith(REDACTED, valueStart)) return false;
      if (SAFE_PASSWORD_WORDS.has(value.toLowerCase())) return false;
      const labelSlice = proj.slice(matchStart, valueStart).toLowerCase();
      const digitsOnlyLabel =
        labelSlice.includes("otp") ||
        labelSlice.includes("pin") ||
        labelSlice.includes("พิน") ||
        labelSlice.includes("โอทีพี") ||
        labelSlice.includes("เอทีเอ็ม") ||
        labelSlice.includes("รหัสยืนยัน");
      if (digitsOnlyLabel) {
        const digits = value.replace(/\D/gu, "");
        return digits.length >= 4 && digits.length <= 12 && /^[\d-]+$/u.test(value);
      }
      // For general password labels, require a Latin/digit/symbol token (Thai words like "ไม่ทำงาน" are prose).
      return /[A-Za-z0-9!@#$%^&*_+=?-]/u.test(value);
    }),
  );

  return spans;
}

/** Cuts `text` to at most `maxChars` code points without leaving a torn `[redacted]` token at the tail. */
function truncateClean(text: string, maxChars: number): { readonly text: string; readonly truncated: boolean } {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return { text, truncated: false };
  let sliced = chars.slice(0, maxChars).join("");
  // If the cut fell inside `[redacted]`, drop the partial tag so the output never ends with `[reda`.
  const openBracket = sliced.lastIndexOf("[");
  if (openBracket !== -1 && openBracket > sliced.length - REDACTED.length) {
    const tail = sliced.slice(openBracket);
    if (REDACTED.startsWith(tail) && tail !== REDACTED) {
      sliced = sliced.slice(0, openBracket).trimEnd();
    }
  }
  return { text: sliced, truncated: true };
}

/**
 * Scrubs free text before it is shown on the report card or sent to the Manut team.
 *
 * Order of operations (redact before truncating):
 * 1. Normalize line endings, strip invisible/bidi/control characters, bound input length safely on a line boundary.
 * 2. Run `@manut/mask-secrets` first.
 * 3. Simultaneously redact T3 Code's secret/email/credential-URL patterns, known workspace/people/customer names,
 *    and Thai phone/ID/bank/order/LINE/money/id-key/password patterns via merged union spans.
 * 4. Run T3 Code's URL query/hash, quoted/unquoted path, and high-entropy long-run passes.
 * 5. Cap the final scrubbed result at `maxChars` code points (default 300).
 */
export function scrubReportText(
  text: string,
  sensitive?: ScrubSensitiveInput,
  maxChars = FEEDBACK_TEXT_MAX_CHARS,
): ScrubResult {
  const normalized = normalizeInput(text);
  const inputChars = Array.from(normalized);
  let working = normalized;
  let windowCut = false;
  if (inputChars.length > MAX_SCRUB_INPUT_CHARS) {
    working = inputChars.slice(0, MAX_SCRUB_INPUT_CHARS).join("");
    const next = inputChars[MAX_SCRUB_INPUT_CHARS];
    if (next !== "\n") {
      working = `${working.slice(0, working.lastIndexOf("\n") + 1)}${REDACTED}`;
    }
    windowCut = true;
  }

  // Pass 1: run `@manut/mask-secrets` first.
  let scrubbed = maskSecretsPass(working);

  // Pass 2: simultaneous union-span redaction so overlapping matches (e.g. a 13-digit ID starting with 0) redact whole.
  const proj = projectForMatching(scrubbed);
  const terms = normalizeSensitive(sensitive);
  const spans: RedactSpan[] = [
    ...matchPatternSpans(scrubbed, [CREDENTIAL_URL, TOKEN_PREFIX, JWT, EMAIL]),
    ...matchKnownTerms(scrubbed, terms),
    ...collectManutSpans(proj),
  ];
  scrubbed = redactSpans(scrubbed, spans);

  // Pass 3: T3 Code's URL query/hash, path, and long random run passes.
  scrubbed = redactLongRuns(redactPaths(stripUrlQueryAndHash(scrubbed)));

  const redacted = scrubbed !== working || windowCut;

  // Pass 4: truncate only AFTER all redactions have finished.
  const { text: capped, truncated } = truncateClean(scrubbed, maxChars);
  return {
    text: capped,
    cut: windowCut || truncated,
    redacted,
  };
}

/** Convenience wrapper returning only the scrubbed text, capped at 300 code points. */
export function scrubReportField(
  text: string,
  sensitive?: ScrubSensitiveInput,
  maxChars = FEEDBACK_TEXT_MAX_CHARS,
): string {
  return scrubReportText(text, sensitive, maxChars).text;
}

const ERROR_CODE_SHAPE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/u;

/**
 * Validates and scrubs a structured error code for a report, returning `null` if empty, too long, or secret-shaped.
 * Free prose is never kept in `errorCode`.
 */
export function scrubErrorCode(code: unknown): string | null {
  if (typeof code !== "string") return null;
  const trimmed = code.trim();
  if (!trimmed || trimmed.length > MAX_ERROR_CODE_CHARS || !ERROR_CODE_SHAPE.test(trimmed)) return null;
  if (maskSpans(trimmed).length > 0) return null;
  if (matchPatternSpans(trimmed, [TOKEN_PREFIX, JWT, EMAIL]).length > 0) return null;
  return trimmed;
}
