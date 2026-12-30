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
  redactLongRunsProjected,
  redactPathsProjected,
  redactSpans,
  stripUrlQueryAndHashProjected,
  TOKEN_PREFIX,
  type RedactSpan,
} from "./telemetryScrub";

/** Hard bound on characters read before scrubbing, keeping `@manut/mask-secrets` fast on adversarial inputs. */
export const MAX_SCRUB_INPUT_CHARS = 2_048;
/** Maximum number of known sensitive terms expanded from the caller's context before flagging truncation. */
export const MAX_KNOWN_VALUES = 10_000;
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
  /** True when the caller supplied more expanded known names than `MAX_KNOWN_VALUES` (fail-closed signal). */
  readonly namesTruncated: boolean;
}

const ASCII_WORD_CHAR = /[A-Za-z0-9_]/u;
const DIGIT_OR_LATIN = /[A-Za-z0-9]/u;
const HAS_DIGIT = /\d/u;

/**
 * Whether a BMP UTF-16 code unit is an invisible, control (other than `\n`/`\t`), C1 control, bidi, CGJ,
 * filler, line/paragraph separator, interlinear annotation, or variation-selector char. Mirrors every BMP
 * range of `packages/mask-secrets/src/secrets.json`'s `"hidden"` table.
 */
export function isInvisibleOrControl(code: number): boolean {
  return (
    (code >= 0x0000 && code <= 0x0008) ||
    code === 0x000b ||
    code === 0x000c ||
    (code >= 0x000e && code <= 0x001f) ||
    (code >= 0x007f && code <= 0x009f) ||
    code === 0x00ad ||
    code === 0x034f ||
    code === 0x061c ||
    (code >= 0x115f && code <= 0x1160) ||
    (code >= 0x17b4 && code <= 0x17b5) ||
    (code >= 0x180b && code <= 0x180f) ||
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x2028 && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x206f) ||
    code === 0x3164 ||
    (code >= 0xfe00 && code <= 0xfe0f) ||
    code === 0xfeff ||
    code === 0xffa0 ||
    (code >= 0xfff0 && code <= 0xfffb)
  );
}

const FULLWIDTH_AND_SPACE_MAP: Record<string, string> = {
  "\u00A0": " ",
  "\u2000": " ",
  "\u2001": " ",
  "\u2002": " ",
  "\u2003": " ",
  "\u2004": " ",
  "\u2005": " ",
  "\u2006": " ",
  "\u2007": " ",
  "\u2008": " ",
  "\u2009": " ",
  "\u200A": " ",
  "\u202F": " ",
  "\u205F": " ",
  "\u3000": " ",
  "\uFF01": "!",
  "\uFF02": '"',
  "\uFF03": "#",
  "\uFF04": "$",
  "\uFF05": "%",
  "\uFF06": "&",
  "\uFF07": "'",
  "\uFF08": "(",
  "\uFF09": ")",
  "\uFF0B": "+",
  "\uFF0C": ",",
  "\uFF0D": "-",
  "\uFF0E": ".",
  "\uFF0F": "/",
  "\uFF1A": ":",
  "\uFF1B": ";",
  "\uFF1D": "=",
  "\uFF1F": "?",
  "\uFF20": "@",
  "\uFF3C": "\\",
  "\uFF3E": "^",
  "\uFF3F": "_",
  "\uFF5E": "~",
  "\uFFE5": "\u00A5",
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
 * Whether a UTF-16 surrogate pair encodes an invisible astral code point that cannot be seen in the report preview.
 * Mirrors every astral range of `packages/mask-secrets/src/secrets.json`'s `"hidden"` table: Shorthand Format
 * Controls (`U+1BCA0`–`U+1BCA3`), Musical Format Controls (`U+1D173`–`U+1D17A`), and Plane 14 Tags/Variation
 * Selectors Supplement (`U+E0000`–`U+E0FFF`).
 */
export function isAstralInvisiblePair(high: number, low: number): boolean {
  if (high < 0xd800 || high > 0xdbff || low < 0xdc00 || low > 0xdfff) return false;
  const cp = ((high - 0xd800) << 10) + (low - 0xdc00) + 0x10000;
  return (
    (cp >= 0x1bca0 && cp <= 0x1bca3) ||
    (cp >= 0x1d173 && cp <= 0x1d17a) ||
    (cp >= 0xe0000 && cp <= 0xe0fff)
  );
}

/** Removes unpaired UTF-16 surrogates, astral tag/variation-selector characters, and invisible/control/bidi code units in one pass. */
function stripSurrogatesAndInvisible(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        if (!isAstralInvisiblePair(code, next)) {
          out += text[i]! + text[i + 1]!;
        }
        i += 1;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) continue;
    if (isInvisibleOrControl(code)) continue;
    out += text[i]!;
  }
  return out;
}

/**
 * Normalizes line breaks, strips lone surrogates and invisible/zero-width/bidi/variation-selector/control
 * characters, folds Thai double SARA E (`\u0E40\u0E40` -> `\u0E41`) and decomposed SARA AM (`\u0E4D\u0E32` ->
 * `\u0E33`), and applies NFC normalization.
 */
function normalizeInput(text: string): string {
  return stripSurrogatesAndInvisible(text.replaceAll("\r\n", "\n").replaceAll("\r", "\n"))
    .replaceAll("\u0E40\u0E40", "\u0E41")
    .replaceAll("\u0E4D\u0E32", "\u0E33")
    .normalize("NFC");
}

/**
 * Strictly 1-to-1 UTF-16 length-preserving projection of Thai digits, full-width digits/letters/punctuation,
 * Unicode spaces (NBSP, narrow NBSP, etc.), and Unicode dashes to plain ASCII. Every `[start, end)` span found
 * on the projection maps identically onto `text`.
 */
export function projectForMatching(text: string): string {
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
      out += FULLWIDTH_AND_SPACE_MAP[ch] ?? ch;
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
  "ดร",
  "เจ๊",
  "เฮีย",
  "ป้า",
  "ลุง",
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
const PERSON_TITLE_PREFIX = /^(?:คุณ|พี่|น้อง|นาย|นางสาว|นาง|น\.ส\.|ด\.ช\.|ด\.ญ\.|ดร\.|ผศ\.|รศ\.|ศ\.|เจ๊|เฮีย|ป้า|ลุง|mr\.?|mrs\.?|ms\.?|dr\.?|khun|k\.)\s*/iu;
const SHORT_NAME_TITLE_BEFORE = /(?:คุณ|พี่|น้อง|ลูกค้า|นาย|นาง|นางสาว|น\.ส\.|ด\.ช\.|ด\.ญ\.|ดร\.|ผศ\.|รศ\.|ศ\.|เจ๊|เฮีย|ป้า|ลุง|K\.|Khun)[ \t]*$/iu;
const SHORT_NAME_SPACE_BEFORE = /(?:^|[\s.,;:!?()[\]"'/-])$/u;
const SHORT_NAME_AFTER = /^(?:$|[\s.,;:!?()[\]"'/-])/u;

export interface KnownTerm {
  readonly value: string;
  readonly shortName: boolean;
}

export interface NormalizedSensitive {
  readonly terms: readonly KnownTerm[];
  readonly truncated: boolean;
}

/**
 * Expands workspace, people, customer, and extra names into bounded, normalized terms for redaction.
 * Reports `truncated: true` if the caller supplied more unique terms than `MAX_KNOWN_VALUES`.
 */
export function normalizeSensitiveWithMeta(input?: ScrubSensitiveInput): NormalizedSensitive {
  if (!input) return { terms: [], truncated: false };
  const fullSet = new Map<string, KnownTerm>();
  let truncated = false;
  const add = (raw: string, shortName = false) => {
    const cleaned = projectForMatching(normalizeInput(raw)).trim();
    if (!cleaned) return;
    const clipped = Array.from(cleaned).slice(0, MAX_KNOWN_VALUE_CHARS).join("").trim();
    const len = Array.from(clipped).length;
    if (shortName ? len < 2 : len < 3) return;
    const key = clipped.toLowerCase();
    if (GENERIC_NAME_PARTS.has(key)) return;
    const existing = fullSet.get(key);
    if (existing) {
      if (existing.shortName && !shortName) fullSet.set(key, { value: clipped, shortName });
      return;
    }
    if (fullSet.size >= MAX_KNOWN_VALUES) {
      truncated = true;
      return;
    }
    fullSet.set(key, { value: clipped, shortName });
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
  return { terms: [...fullSet.values()], truncated };
}

/** Backwards-compatible wrapper returning only the expanded terms array. */
export function normalizeSensitive(input?: ScrubSensitiveInput): KnownTerm[] {
  return [...normalizeSensitiveWithMeta(input).terms];
}

const KNOWN_CHUNK_SIZE = 250;

/**
 * Matches known terms against `proj` using chunked longest-first alternations grouped by boundary class so
 * 1,000+ customer lists run in a few milliseconds, without RegExp lookbehind. Advances `lastIndex` by 1 on
 * boundary rejection so overlapping occurrences are never skipped.
 */
function matchKnownTerms(proj: string, terms: readonly KnownTerm[]): RedactSpan[] {
  if (terms.length === 0) return [];
  const spans: RedactSpan[] = [];

  // Bucket by boundary rules so one compiled alternation handles up to KNOWN_CHUNK_SIZE terms at once.
  const buckets = new Map<string, KnownTerm[]>();
  for (const term of terms) {
    const asciiStart = ASCII_WORD_CHAR.test(term.value[0]!);
    const asciiEnd = ASCII_WORD_CHAR.test(term.value[term.value.length - 1]!);
    const key = `${asciiStart ? 1 : 0}:${asciiEnd ? 1 : 0}:${term.shortName ? 1 : 0}`;
    const list = buckets.get(key);
    if (list) list.push(term);
    else buckets.set(key, [term]);
  }

  for (const [key, group] of buckets) {
    const asciiStart = key[0] === "1";
    const asciiEnd = key[2] === "1";
    const shortName = key[4] === "1";
    group.sort((a, b) => b.value.length - a.value.length);
    for (let offset = 0; offset < group.length; offset += KNOWN_CHUNK_SIZE) {
      const chunk = group.slice(offset, offset + KNOWN_CHUNK_SIZE);
      const body = chunk.map((t) => escapeRegExp(t.value)).join("|");
      const re = new RegExp(asciiEnd ? `(?:${body})(?![A-Za-z0-9_])` : `(?:${body})`, "giu");
      let match: RegExpExecArray | null = re.exec(proj);
      while (match !== null) {
        const start = match.index;
        const end = start + match[0].length;
        let ok = true;
        if (asciiStart && start > 0 && ASCII_WORD_CHAR.test(proj[start - 1]!)) {
          ok = false;
        }
        if (ok && shortName) {
          const before = proj.slice(Math.max(0, start - 16), start);
          const after = proj.slice(end, end + 2);
          const hasTitle = SHORT_NAME_TITLE_BEFORE.test(before);
          const hasSpaces = SHORT_NAME_SPACE_BEFORE.test(before) && SHORT_NAME_AFTER.test(after);
          if (!hasTitle && !hasSpaces) ok = false;
        }
        if (ok) {
          // If a known value is a path prefix (followed by `/` or `\`), extend through the path tail on the same line.
          if (!shortName && (proj[end] === "/" || proj[end] === "\\")) {
            const nl = proj.indexOf("\n", end);
            spans.push([start, nl === -1 ? proj.length : nl]);
          } else {
            spans.push([start, end]);
          }
        } else {
          re.lastIndex = start + 1;
        }
        match = re.exec(proj);
      }
    }
  }
  return spans;
}

// ---- Phone numbers, 13-digit IDs, cards, and bank accounts (matched against projected ASCII digits) ----

const PHONE_INTL_MOBILE = /(?:\+66|0066)(?:[ \t._/-]*\(?0\)?)?[ \t._/-]*[689](?:[ \t._/-]{0,3}\d){8}(?!\d)/gu;
const PHONE_INTL_LANDLINE = /(?:\+66|0066)(?:[ \t._/-]*\(?0\)?)?[ \t._/-]*[2-57](?:[ \t._/-]{0,3}\d){7}(?!\d)/gu;
const PHONE_BARE_66_MOBILE = /66[ \t._/-]+[689](?:[ \t._/-]{0,3}\d){8}(?!\d)/gu;
const PHONE_LOCAL_MOBILE_PAREN = /\(0[689]\d\)[ \t._/-]{0,3}\d{3}[ \t._/-]{0,3}\d{4}(?!\d)/gu;
const PHONE_LOCAL_MOBILE_SLASH = /0[689]\d\/\d{3}\/\d{4}(?!\d)/gu;
const PHONE_LOCAL_MOBILE_COMMA = /0[689]\d,\d{3},\d{4}(?!\d)/gu;
const PHONE_LOCAL_MOBILE = /0[689](?:[ \t._/-]{0,3}\d){8}(?!\d)/gu;
const PHONE_LOCAL_LANDLINE_PAREN = /\(0(?:2|[3457]\d)\)[ \t._/-]{0,3}\d{3,4}[ \t._/-]{0,3}\d{3,4}(?!\d)/gu;
const PHONE_LOCAL_LANDLINE_SLASH = /0(?:2\/\d{3}\/\d{4}|[3457]\d\/\d{3}\/\d{3})(?!\d)/gu;
const PHONE_LOCAL_LANDLINE = /0[2-57](?:[ \t._/-]{0,3}\d){7}(?!\d)/gu;
const PHONE_LABELED =
  /(?:(?:เบอร์(?:โทรศัพท์|โทร|มือถือ|ติดต่อ|ลูกค้า|ร้าน)?|โทรศัพท์|โทร|ติดต่อ|tel|phone|mobile|cell|hotline)(?:[ \t]*(?:[:=]|ที่|ได้|มา|คือ|ของลูกค้า|ของร้าน)){0,2}[ \t]*)(\+?\(?\d[\d \t().,_/-]{6,18}\d)(?!\d)/giu;

// Any contiguous run of 10 or more digits (unformatted phones, bank accounts, 13-digit IDs, 15-digit e-wallets,
// 16-digit cards, Lazada/TikTok order IDs, concatenated IDs). No upper bound so 20+ digits never escape.
const LONG_DIGIT_RUN = /\d{10,}/gu;

// Grouped numbers separated by spaces, dashes, dots, underscores, or slashes: redacts any grouped numeric run with
// >= 10 total digits unless it is a calendar date + clock prefix (`2026-12-27 10:30` or `27/12/2026 10:30`).
const GROUPED_DIGITS = /\d+(?:[ \t._/-]{1,3}\d+)+/gu;

const BANK_OR_ID_LABELED =
  /(?:(?:เลขที่บัญชี|เลขบัญชี|บัญชีธนาคาร|บัญชี|บช\.?|พร้อมเพย์|promptpay|บัตรประชาชน|เลขบัตรประชาชน|เลขบัตร|เลขประจำตัวประชาชน|เลขประจำตัว|เลขผู้เสียภาษี|เลขที่ผู้เสียภาษี|เลขภาษี|ทะเบียนนิติบุคคล|ธนาคาร|กสิกรไทย|กสิกร|ไทยพาณิชย์|กรุงเทพ|กรุงไทย|กรุงศรี|ทหารไทย|ออมสิน|ธ\.?ก\.?ส\.?|เกียรตินาคิน|ทรูมันนี่|\b(?:kbank|k-?bank|scb|bbl|ktb|bay|ttb|gsb|baac|uob|cimb|kkp|tisco|lhbank|ibank|truemoney|bank\s*account|account|acct|iban|a\/c|tax\s*id|citizen\s*id|national\s*id|id\s*card|card\s*(?:no\.?|number)?)\b)(?:[ \t]*(?:[:=#-]|ที่|เลขที่|เลข|หมายเลข|ธนาคาร|กสิกรไทย|กสิกร|ไทยพาณิชย์|กรุงเทพ|กรุงไทย|กรุงศรี|ออมสิน|ของลูกค้า|ของร้าน|ลูกค้า|ร้าน|คือ|no\.?|number)){0,3}[ \t]*)(\d(?:[ \t._/-]{0,2}\d){7,24})(?!\d)/giu;

const PASSPORT_LABELED =
  /(?:(?:เลขที่พาสปอร์ต|เลขพาสปอร์ต|พาสปอร์ต|หนังสือเดินทาง|\bpassport(?:\s*(?:no\.?|number|id))?\b)(?:[ \t]*(?:[:=#-]|ที่|เลขที่|เลข|หมายเลข|ของลูกค้า|ลูกค้า|คือ|no\.?|number)){0,2}[ \t]*)([A-Za-z0-9](?:[ \t._/-]{0,2}[A-Za-z0-9]){5,19})(?=$|[\s.,;:!?()[\]"'”’\u0E00-\u0E7F])/giu;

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
  /(?:(?:line[ \t]*id|id[ \t]*line|ไลน์[ \t]*ไอดี|ไอดี[ \t]*ไลน์|แอดไลน์|add[ \t]*line|line[ \t]*handle|บัญชีไลน์|ไลน์ลูกค้า|ไลน์ร้าน)(?:[ \t]*(?:[:=]|คือ|มา|ที่|หา|ไป|ของลูกค้า|ของร้าน)){0,3}[ \t]*)(@?[A-Za-z0-9][A-Za-z0-9._-]{1,39})(?=$|[\s.,;:!?()[\]"'”’\u0E00-\u0E7F])/giu;
const LINE_ID_LABELED_COLON =
  /(?:(?:\bline|ไลน์)[ \t]*[:=][ \t]*)(@?[A-Za-z0-9][A-Za-z0-9._-]{1,39})(?=$|[\s.,;:!?()[\]"'”’\u0E00-\u0E7F])/giu;
// Natural Thai and English LINE mentions (`ทักไลน์ somchai99`, `แอดไลน์มาที่ somchai99`, `add my line somchai99`).
// Requires the candidate handle to contain a digit, dot, underscore, or `@` so ordinary English words like
// `LINE Official Account` remain intact.
const LINE_ID_NATURAL =
  /(?:(?:ทักไลน์|แอดไลน์|ไลน์|\badd[ \t]+my[ \t]+line\b|\bmy[ \t]+line\b|\bline\b)(?:[ \t]*(?:มา|ที่|หา|ไป|คือ|is|[:=])){0,3}[ \t]+)(@?[A-Za-z0-9][A-Za-z0-9._-]{2,39})(?=$|[\s.,;:!?()[\]"'”’\u0E00-\u0E7F])/giu;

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
  /(?:[+-][ \t]*)?(?:US\$|HK\$|NT\$|AU\$|NZ\$|S\$|A\$|C\$|CA\$|RM|[\u0E3F$\u20AC\u00A3\u00A5\u20A9\u20B9\u20AB\u20B1])[ \t]*(?:[+-][ \t]*)?(?:\d{1,3}(?:[ ,]\d{3})+(?:[.,]\d{1,4})?|\d+(?:[.,]\d{1,4})?)(?:[ \t]*(?:พัน|หมื่น|แสน|ล้าน)|[KkMm](?![A-Za-z]))?(?:\.-|[ \t]*(?:บาท(?:ถ้วน)?|บ\.|สตางค์|สต\.))?/gu;

const CURRENCY_PREFIX_CODE =
  /(?:[+-][ \t]*)?\b(?:THB|USD|EUR|GBP|JPY|KRW|CNY|RMB|SGD|MYR|VND|IDR|PHP|HKD|TWD|AUD|CAD|CHF|INR|LAK|MMK|KHR)[ \t]*(?:[+-][ \t]*)?(?:\d{1,3}(?:[ ,]\d{3})+(?:[.,]\d{1,4})?|\d+(?:[.,]\d{1,4})?)(?:[ \t]*(?:พัน|หมื่น|แสน|ล้าน)|[KkMm](?![A-Za-z]))?/giu;

const CURRENCY_SUFFIX =
  /(?:[+-][ \t]*)?(?:\d{1,3}(?:,\d{3})+(?:\.\d{1,4})?|\d+(?:\.\d{1,4})?)(?:[ \t]*(?:พัน|หมื่น|แสน|ล้าน)|[KkMm](?![A-Za-z]))?(?:\.-(?!\d)|[ \t]*(?:บาท(?:ถ้วน)?|บ\.|บ(?=$|[\s.,;:!?()[\]/"'”’])|สตางค์|สต\.|ดอลลาร์|ดอล|เยน|หยวน|วอน|ปอนด์|ยูโร|ริงกิต|[\u0E3F$\u20AC\u00A3\u00A5\u20A9\u20B9\u20AB\u20B1]|\b(?:THB|USD|EUR|GBP|JPY|KRW|CNY|RMB|SGD|MYR|VND|IDR|PHP|HKD|TWD|AUD|CAD|CHF|INR|LAK|MMK|KHR)\b))/giu;

const MONEY_LABELED_THAI =
  /(?:(?:ยอดขาย|ยอดรวม|ยอดโอน|ยอดเงิน|ยอดสุทธิ|ยอดค้าง|ยอดคืน|ยอดชำระ|ยอด|ราคาขาย|ราคาทุน|ราคา|ต้นทุน|กำไรสุทธิ|กำไร|ขาดทุน|ค่าส่ง|ค่าขนส่ง|ค่าธรรมเนียม|ค่าคอมมิชชั่น|ค่าคอม|ค่าบริการ|ส่วนลด|เงินทอน|โอนเงิน|โอนมา|โอนไป|โอนผิด|โอน|จ่ายเงิน|จ่าย|ชำระเงิน|ชำระ|คืนเงิน|เก็บเงินปลายทาง|เก็บปลายทาง|เก็บเงิน|มัดจำ|ภาษีมูลค่าเพิ่ม|ภาษี|รายได้|รายรับ|รายจ่าย|เงินเดือน|ค่าแรง|ค่าเช่า|วงเงิน|มูลค่า|ซื้อ|ขาย|เบิก|ถอน|ฝาก|ค้างชำระ|ค้างจ่าย|หักค่า|หัก|รับเงิน|คิดเงิน|รวมเป็น|ทั้งสิ้น|บิลละ|ชิ้นละ|อันละ|ตัวละ|กล่องละ|ใบละ)(?:[ \t]*(?:[:=]|คือ|เป็น|อยู่ที่|ประมาณ|ราว|วันนี้|เดือนนี้|เมื่อวาน|ทั้งหมด|สุทธิ|ผิดเป็น|หักไป|เหลือ|เพิ่ม|ลด|เข้า|ออก|มา|ไป|ให้|ลูกค้า|ร้าน|ละ|อีก)){0,3}[ \t]*)([+-]?[ \t]*(?:\d{1,3}(?:,\d{3})+(?:\.\d{1,4})?|\d+(?:\.\d{1,4})?)(?:[ \t]*(?:พัน|หมื่น|แสน|ล้าน))?)(?![ \t]*%|\d|[A-Za-z])/gu;

const MONEY_LABELED_EN =
  /(?:\b(?:price|total|subtotal|amount|cost|profit|loss|fees?|shipping|discount|refund|paid|pay|transfer(?:red)?|balance|revenue|sales|tax|vat|salary|rent|budget|deposit|cod|charged?)(?:[ \t]*(?:[:=]|is|was|of))?[ \t]+)([+-]?[ \t]*(?:\d{1,3}(?:,\d{3})+(?:\.\d{1,4})?|\d+(?:\.\d{1,4})?)(?:[KkMm](?![A-Za-z]))?)(?![ \t]*%|\d|[A-Za-z])/giu;

// No `\b` after Thai units because Thai letters are not ASCII word characters (`\w`).
const NON_MONEY_UNIT_AFTER =
  /^[ \t]*(?:(?:ชิ้น|รายการ|คน|ครั้ง|วัน|เดือน|ปี|หน้า|แถว|คอลัมน์|บรรทัด|ชั่วโมง|นาที|วินาที|ไฟล์|รูป|ภาพ|ออเดอร์|ออร์เดอร์)|(?:items?|orders?|days?|months?|years?|times?|rows?|cols?|pages?|files?|min|mins|sec|hrs?)(?![A-Za-z0-9_]))/iu;

// Comma-grouped numbers (`1,250.50`, `84,500`) redact unless followed by a non-money count unit (`10,000 แถว`).
const STANDALONE_COMMA_AMOUNT = /(?:[+-][ \t]*)?\d{1,3}(?:,\d{3})+(?:\.\d{1,4})?(?!\d)/gu;

// ---- ID-named keys and Thai/English password/PIN/OTP values ----

const ID_KEY_VALUE =
  /(?:["']?(?:(?:customer|user|shop|workspace|tenant|account|member|order|invoice|receipt|payment|slip|line|client|buyer|seller|staff|employee|tax|citizen|national|passport|bank|card|session|device|chat|thread|message|connection)[_-]?id|(?:customer|user|shop|workspace|tenant|account|member|order|invoice|receipt|payment|slip|line|client|buyer|seller|staff|employee|tax|citizen|national|passport|bank|card|session|device|chat|thread|message|connection)Id|id)["']?[ \t]*[:=][ \t]*)(?:"([^"\n]{1,64})"|'([^'\n]{1,64})'|["']?([^\s"',;)}\]]{1,64}))/gu;

const SAFE_ID_KEY_VALUES: ReadonlySet<string> = new Set(["true", "false", "null", "none", "undefined", REDACTED]);

const PASSWORD_PIN_OTP_LABELED =
  /(?:(?:รหัสผ่าน|พาสเวิร์ด|พาสเวิด|รหัสลับ|รหัสเข้าเครื่อง|รหัสเข้าระบบ|รหัสปลดล็อ[คก]|รหัสไวไฟ|รหัส[ \t]*(?:otp|pin|พิน|เอทีเอ็ม|โอทีพี)|รหัสยืนยัน|รหัส(?=[ \t]*(?:[:=]|คือ))|\b(?:otp|pin(?:[ \t]*code)?|passcode|password|passwd|pwd|cvv2?|cvc2?|csc)\b|\bpass(?=[ \t]*[:=]))(?:[ \t]*(?:[:=]|คือ|เป็น|is|was|are|ของร้าน|ของเครื่อง|ของลูกค้า|ไวไฟ|wi-?fi)){0,2}[ \t]*)(?:"([^"\n]{1,64})"|'([^'\n]{1,64})'|["']?([^\s"',;)}\]]{3,64}))/giu;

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

// ---- Thai street and postal addresses (zero-lookbehind for macOS 11 WKWebView) ----

const THAI_ADDR_HOUSE_LABELED =
  /(?:บ้านเลขที่|เลขที่บ้าน|ที่อยู่(?:จัดส่ง|ลูกค้า|ร้าน)?)[ \t]*(?:[:=]|คือ)?[ \t]*(\d{1,5}(?:\/\d{1,4})?)/giu;

const THAI_ADDR_HOUSE_BEFORE_SEGMENT =
  /\b\d{1,5}\/\d{1,4}(?=[ \t]+(?:หมู่|ม\.|ซอย|ซ\.|ถนน|ถ\.|ตรอก|แขวง|เขต|ตำบล|ต\.|อำเภอ|อ\.))/gu;

const THAI_ADDR_MOO = /(?:หมู่(?:ที่)?|ม\.)[ \t]*\d{1,3}(?!\d)/gu;

const THAI_ADDR_SOI_ROAD =
  /(?:ซอย|ซ\.|ถนน|ถ\.|ตรอก|หมู่บ้าน)[ \t]*((?:[\u0E00-\u0E7FA-Za-z0-9-]{2,32}(?:[ \t]+\d{1,4}(?:\/\d{1,3})?)?|\d{1,4}(?:\/\d{1,3})?))/gu;

const THAI_ADDR_ADMIN =
  /(?:แขวง|เขต|ตำบล|ต\.|อำเภอ|อ\.|จังหวัด|จ\.)[ \t]*([\u0E00-\u0E7FA-Za-z-]{2,32}(?:[ \t]+[1-9]\d{4}(?!\d))?)/gu;

const THAI_ADDR_PROVINCE_POSTAL =
  /(?:กรุงเทพมหานคร|กรุงเทพฯ|กรุงเทพ|กทม\.?|กระบี่|กาญจนบุรี|กาฬสินธุ์|กำแพงเพชร|ขอนแก่น|จันทบุรี|ฉะเชิงเทรา|ชลบุรี|ชัยนาท|ชัยภูมิ|ชุมพร|เชียงราย|เชียงใหม่|ตรัง|ตราด|ตาก|นครนายก|นครปฐม|นครพนม|นครราชสีมา|โคราช|นครศรีธรรมราช|นครสวรรค์|นนทบุรี|นราธิวาส|น่าน|บึงกาฬ|บุรีรัมย์|ปทุมธานี|ประจวบคีรีขันธ์|ปราจีนบุรี|ปัตตานี|พระนครศรีอยุธยา|อยุธยา|พะเยา|พังงา|พัทลุง|พิจิตร|พิษณุโลก|เพชรบุรี|เพชรบูรณ์|แพร่|ภูเก็ต|มหาสารคาม|มุกดาหาร|แม่ฮ่องสอน|ยโสธร|ยะลา|ร้อยเอ็ด|ระนอง|ระยอง|ราชบุรี|ลพบุรี|ลำปาง|ลำพูน|เลย|ศรีสะเกษ|สกลนคร|สงขลา|หาดใหญ่|สตูล|สมุทรปราการ|สมุทรสงคราม|สมุทรสาคร|สระแก้ว|สระบุรี|สิงห์บุรี|สุโขทัย|สุพรรณบุรี|สุราษฎร์ธานี|สุรินทร์|หนองคาย|หนองบัวลำภู|อ่างทอง|อำนาจเจริญ|อุดรธานี|อุตรดิตถ์|อุทัยธานี|อุบลราชธานี|\b(?:bangkok|chiang\s*mai|chiang\s*rai|phuket|chonburi|pattaya|nonthaburi|pathum\s*thani|samut\s*prakan|khon\s*kaen|nakhon\s*ratchasima|hat\s*yai|songkhla|udon\s*thani|surat\s*thani|rayong|ayutthaya|krabi)\b)[ \t]*[1-9]\d{4}(?!\d)/giu;

const THAI_POSTAL_LABELED =
  /(?:รหัสไปรษณีย์|ไปรษณีย์|ปณ\.?|\b(?:postal|zip)(?:[ \t]*code)?\b)[ \t]*[:=]?[ \t]*([1-9]\d{4})(?!\d)/giu;

const THAI_ADDR_DOT_ABBR = /^(?:ซ|ถ|ต|อ|จ|ม)\./u;
const SAFE_ROAD_WORDS: ReadonlySet<string> = new Set(["ย่อย", "แบ่ง", "ละเอียด"]);
const SAFE_ADMIN_WORDS: ReadonlySet<string> = new Set(["เวลา", "พื้นที่", "แดน"]);

/** Collects spans for pattern matches that must not be preceded by a forbidden character class. */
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

/** Collects the first non-empty capture group among `groupIndices` from a label-prefixed pattern. */
function matchCapturedValueSpans(
  proj: string,
  pattern: RegExp,
  groupIndices: readonly number[],
  accept?: (value: string, matchStart: number, valueStart: number, valueEnd: number) => boolean,
): RedactSpan[] {
  const spans: RedactSpan[] = [];
  for (const match of proj.matchAll(pattern)) {
    const matchStart = match.index;
    if (matchStart === undefined) continue;
    let value: string | undefined;
    for (const idx of groupIndices) {
      if (match[idx]) {
        value = match[idx];
        break;
      }
    }
    if (!value) continue;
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

/** Whether a grouped digit run starts like a calendar date (`2026-12-27 10` or `27/12/2026 10`) followed by a time. */
function isDateTimeGrouped(groups: readonly string[], raw: string, proj: string, end: number): boolean {
  if (groups.length === 4 && proj[end] === ":") {
    const [g0 = "", g1 = "", g2 = "", g3 = ""] = groups;
    const hasDateSep = raw.includes("-") || raw.includes("/");
    const isoDate = g0.length === 4 && g1.length === 2 && g2.length === 2 && g3.length <= 2 && hasDateSep;
    const dmyDate = g0.length <= 2 && g1.length <= 2 && g2.length === 4 && g3.length <= 2 && hasDateSep;
    if (isoDate || dmyDate) return true;
  }
  return false;
}

/**
 * Detects grouped numeric identifiers (10+ total digits across space/dash/dot/underscore/slash-separated groups),
 * redacting Thai 13-digit IDs, bank accounts, cards, and unusual grouped digit sequences while preserving date/time strings.
 */
function matchGroupedNumericIds(proj: string): RedactSpan[] {
  const spans: RedactSpan[] = [];
  for (const match of proj.matchAll(GROUPED_DIGITS)) {
    const start = match.index;
    if (start === undefined) continue;
    const raw = match[0];
    if (start > 0 && /\d/u.test(proj[start - 1]!)) continue;
    const end = start + raw.length;
    if (end < proj.length && /\d/u.test(proj[end]!)) continue;

    const groups = raw.split(/[ \t._/-]+/u);
    if (groups.length < 2) continue;
    const totalDigits = groups.reduce((sum, g) => sum + g.length, 0);
    if (totalDigits < 10) continue;
    if (isDateTimeGrouped(groups, raw, proj, end)) continue;

    spans.push([start, end]);
  }
  return spans;
}

/** Collects all Manut-specific private-data spans against `proj` (exact 1-to-1 indices with `text`). */
export function collectManutSpans(proj: string): RedactSpan[] {
  const spans: RedactSpan[] = [];

  // 1. Phone numbers (+66, 0066, local 0 mobile & landline, slash/comma/underscore phones, labeled phones).
  spans.push(...matchPatternSpans(proj, [PHONE_INTL_MOBILE, PHONE_INTL_LANDLINE]));
  spans.push(...matchWithPrefixGuard(proj, PHONE_BARE_66_MOBILE, DIGIT_OR_LATIN));
  spans.push(...matchWithPrefixGuard(proj, PHONE_LOCAL_MOBILE_PAREN, DIGIT_OR_LATIN));
  spans.push(...matchWithPrefixGuard(proj, PHONE_LOCAL_MOBILE_SLASH, /[A-Za-z0-9/]/u));
  spans.push(...matchWithPrefixGuard(proj, PHONE_LOCAL_MOBILE_COMMA, /[A-Za-z0-9/]/u));
  spans.push(...matchWithPrefixGuard(proj, PHONE_LOCAL_MOBILE, /[A-Za-z0-9/]/u));
  spans.push(
    ...matchWithPrefixGuard(proj, PHONE_LOCAL_LANDLINE_PAREN, DIGIT_OR_LATIN).filter(([s, e]) => {
      const digits = proj.slice(s, e).replace(/\D/gu, "");
      return digits.length === 9;
    }),
  );
  spans.push(...matchWithPrefixGuard(proj, PHONE_LOCAL_LANDLINE_SLASH, /[A-Za-z0-9/]/u));
  spans.push(...matchWithPrefixGuard(proj, PHONE_LOCAL_LANDLINE, /[A-Za-z0-9/]/u));
  spans.push(
    ...matchCapturedValueSpans(proj, PHONE_LABELED, [1], (value) => {
      const digits = value.replace(/\D/gu, "");
      return digits.length >= 8 && digits.length <= 15 && !DATE_LIKE.test(value.trim());
    }),
  );

  // 2. Contiguous 10+ digit runs (unformatted phones, bank accounts, 13-digit IDs, cards, order IDs, letter-prefixed IDs).
  spans.push(...matchWithPrefixGuard(proj, LONG_DIGIT_RUN, /\d/u));

  // 3. Grouped 10+ digit identifiers (Thai IDs, bank accounts, cards), labeled bank/ID numbers, and passports.
  spans.push(...matchGroupedNumericIds(proj));
  spans.push(
    ...matchCapturedValueSpans(proj, BANK_OR_ID_LABELED, [1], (value) => {
      const digits = value.replace(/\D/gu, "");
      return digits.length >= 8 && digits.length <= 24 && !DATE_LIKE.test(value.trim());
    }),
  );
  spans.push(
    ...matchCapturedValueSpans(proj, PASSPORT_LABELED, [1], (value) => {
      const digits = value.replace(/\D/gu, "");
      return digits.length >= 4 && !DATE_LIKE.test(value.trim());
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
    ...matchCapturedValueSpans(proj, ORDER_LABELED, [1], (value) => {
      if (value === REDACTED || !HAS_DIGIT.test(value)) return false;
      if (DATE_LIKE.test(value)) return false;
      return true;
    }),
  );

  // 5. LINE URLs, internal Messaging API IDs, @handles, and labeled/natural LINE IDs.
  spans.push(...matchPatternSpans(proj, [LINE_URL, LINE_INTERNAL_ID]));
  spans.push(...matchWithPrefixGuard(proj, AT_HANDLE, /[A-Za-z0-9._%+-]/u));
  spans.push(
    ...matchCapturedValueSpans(proj, LINE_ID_LABELED_STRICT, [1], (value) => {
      const low = value.toLowerCase();
      return low !== REDACTED && !SAFE_LINE_WORDS.has(low);
    }),
  );
  spans.push(
    ...matchCapturedValueSpans(proj, LINE_ID_LABELED_COLON, [1], (value) => {
      const low = value.toLowerCase();
      return low !== REDACTED && !SAFE_LINE_WORDS.has(low);
    }),
  );
  spans.push(
    ...matchCapturedValueSpans(proj, LINE_ID_NATURAL, [1], (value, matchStart, valueStart) => {
      const low = value.toLowerCase();
      if (low === REDACTED || SAFE_LINE_WORDS.has(low)) return false;
      if (value.startsWith("@") || /[\d._]/u.test(value)) return true;
      const prefix = proj.slice(matchStart, valueStart).toLowerCase();
      return /(?:ทักไลน์|แอดไลน์|คือ|\bis\b|my[ \t]+line|[:=])/u.test(prefix);
    }),
  );

  // 6. Amounts of money (currency symbols, ISO codes, Thai baht/satang/scales/`.-`, labeled amounts, comma amounts).
  spans.push(...matchPatternSpans(proj, [CURRENCY_PREFIX_SYMBOL, CURRENCY_PREFIX_CODE]));
  spans.push(...matchWithPrefixGuard(proj, CURRENCY_SUFFIX, /[A-Za-z0-9]/u));
  spans.push(
    ...matchWithPrefixGuard(proj, STANDALONE_COMMA_AMOUNT, /[A-Za-z0-9]/u).filter(([, e]) => {
      return !NON_MONEY_UNIT_AFTER.test(proj.slice(e, e + 24));
    }),
  );
  spans.push(
    ...matchCapturedValueSpans(proj, MONEY_LABELED_THAI, [1], (_value, _ms, _vs, valueEnd) => {
      return !NON_MONEY_UNIT_AFTER.test(proj.slice(valueEnd, valueEnd + 24));
    }),
  );
  spans.push(
    ...matchCapturedValueSpans(proj, MONEY_LABELED_EN, [1], (_value, _ms, _vs, valueEnd) => {
      return !NON_MONEY_UNIT_AFTER.test(proj.slice(valueEnd, valueEnd + 24));
    }),
  );

  // 7. Values under id-named keys (`customer_id=...`, `"shopId": "..."`, including spaces in quotes or unclosed quotes).
  spans.push(
    ...matchCapturedValueSpans(proj, ID_KEY_VALUE, [1, 2, 3], (value, matchStart, valueStart) => {
      if (matchStart > 0 && ASCII_WORD_CHAR.test(proj[matchStart - 1]!)) return false;
      if (proj.startsWith(REDACTED, valueStart)) return false;
      return !SAFE_ID_KEY_VALUES.has(value.toLowerCase());
    }),
  );

  // 8. Thai/English password, PIN, and OTP values.
  spans.push(
    ...matchCapturedValueSpans(proj, PASSWORD_PIN_OTP_LABELED, [1, 2, 3], (value, matchStart, valueStart) => {
      if (matchStart > 0 && ASCII_WORD_CHAR.test(proj[matchStart]!) && ASCII_WORD_CHAR.test(proj[matchStart - 1]!)) {
        return false;
      }
      if (proj.startsWith(REDACTED, valueStart)) return false;
      if (SAFE_PASSWORD_WORDS.has(value.toLowerCase())) return false;
      const labelSlice = proj.slice(matchStart, valueStart).toLowerCase();
      const cvvLabel =
        labelSlice.includes("cvv") || labelSlice.includes("cvc") || labelSlice.includes("csc");
      if (cvvLabel) {
        return value.length >= 3 && value.length <= 4 && /^\d+$/u.test(value);
      }
      const codeLabel =
        labelSlice.includes("otp") ||
        labelSlice.includes("pin") ||
        labelSlice.includes("พิน") ||
        labelSlice.includes("โอทีพี") ||
        labelSlice.includes("เอทีเอ็ม") ||
        labelSlice.includes("รหัสยืนยัน");
      if (codeLabel) {
        return value.length >= 4 && value.length <= 12 && /^[A-Za-z0-9-]+$/u.test(value) && /\d/u.test(value);
      }
      return /[A-Za-z0-9!@#$%^&*_+=?-]/u.test(value);
    }),
  );

  // 9. Thai street and postal addresses (house numbers, moo, soi/road, subdistrict/district/province, postal codes).
  spans.push(
    ...matchCapturedValueSpans(proj, THAI_ADDR_HOUSE_LABELED, [1], (_v, _ms, valueStart) => {
      return !proj.startsWith(REDACTED, valueStart);
    }),
  );
  spans.push(...matchWithPrefixGuard(proj, THAI_ADDR_HOUSE_BEFORE_SEGMENT, /\d/u));
  for (const match of proj.matchAll(THAI_ADDR_MOO)) {
    const start = match.index;
    if (start === undefined) continue;
    if (THAI_ADDR_DOT_ABBR.test(match[0]) && start > 0 && /[\u0E00-\u0E7FA-Za-z0-9.]/u.test(proj[start - 1]!)) {
      continue;
    }
    spans.push([start, start + match[0].length]);
  }
  spans.push(
    ...matchCapturedValueSpans(proj, THAI_ADDR_SOI_ROAD, [1], (value, matchStart, valueStart) => {
      if (proj.startsWith(REDACTED, valueStart)) return false;
      const prefix = proj.slice(matchStart, valueStart);
      if (THAI_ADDR_DOT_ABBR.test(prefix) && matchStart > 0 && /[\u0E00-\u0E7FA-Za-z0-9.]/u.test(proj[matchStart - 1]!)) {
        return false;
      }
      return !SAFE_ROAD_WORDS.has(value.trim());
    }),
  );
  spans.push(
    ...matchCapturedValueSpans(proj, THAI_ADDR_ADMIN, [1], (value, matchStart, valueStart) => {
      if (proj.startsWith(REDACTED, valueStart)) return false;
      const prefix = proj.slice(matchStart, valueStart);
      if (THAI_ADDR_DOT_ABBR.test(prefix) && matchStart > 0 && /[\u0E00-\u0E7FA-Za-z0-9.]/u.test(proj[matchStart - 1]!)) {
        return false;
      }
      return !SAFE_ADMIN_WORDS.has(value.trim());
    }),
  );
  spans.push(...matchPatternSpans(proj, [THAI_ADDR_PROVINCE_POSTAL]));
  spans.push(
    ...matchCapturedValueSpans(proj, THAI_POSTAL_LABELED, [1], (_v, _ms, valueStart) => {
      return !proj.startsWith(REDACTED, valueStart);
    }),
  );

  return spans;
}

/** Cuts `text` to at most `maxChars` code points without leaving a torn `[redacted]` token at the tail. */
export function truncateClean(text: string, maxChars: number): { readonly text: string; readonly truncated: boolean } {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return { text, truncated: false };
  let sliced = chars.slice(0, maxChars).join("");
  const openBracket = sliced.lastIndexOf("[");
  if (openBracket !== -1 && openBracket > sliced.length - REDACTED.length) {
    const tail = sliced.slice(openBracket);
    if (REDACTED.startsWith(tail) && tail !== REDACTED) {
      sliced = sliced.slice(0, openBracket).trimEnd();
    }
  }
  return { text: sliced, truncated: true };
}

function runScrubPasses(working: string, terms: readonly KnownTerm[]): string {
  // Pass 1: run `@manut/mask-secrets` first.
  let scrubbed = maskSecretsPass(working);

  // Pass 2: simultaneous union-span redaction against the 1-to-1 projected string so fullwidth ASCII
  // (`somchai＠example.com`, `ｓｋ－ｐｒｏｊ－...`, `ｅｙＪ...`, `ｈｔｔｐｓ：／／user：pass＠host`) cannot bypass.
  const proj = projectForMatching(scrubbed);
  const spans: RedactSpan[] = [
    ...maskSpans(proj).map((span) => [span.from, span.to] as const),
    ...matchPatternSpans(proj, [CREDENTIAL_URL, TOKEN_PREFIX, JWT, EMAIL]),
    ...matchKnownTerms(proj, terms),
    ...collectManutSpans(proj),
  ];
  scrubbed = redactSpans(scrubbed, spans);

  // Pass 3: T3 Code's URL query/hash, path (without letting `[redacted]/ชิ้น` wipe lines; known path prefixes
  // already extended to end-of-line in `matchKnownTerms`), and long random run passes against `projectForMatching`.
  return redactLongRunsProjected(
    redactPathsProjected(stripUrlQueryAndHashProjected(scrubbed, projectForMatching), false, projectForMatching),
    projectForMatching,
  );
}

/**
 * Scrubs free text before it is shown on the report card or sent to the Manut team.
 *
 * Order of operations (redact before truncating):
 * 1. Normalize line endings, strip lone surrogates and invisible/bidi/control characters, bound input length safely.
 * 2. Run `@manut/mask-secrets` first.
 * 3. Simultaneously redact T3 Code's secret/email/credential-URL patterns, known workspace/people/customer names,
 *    and Thai phone/ID/bank/order/LINE/money/id-key/password patterns via merged union spans.
 * 4. Run T3 Code's URL query/hash, quoted/unquoted path, and high-entropy long-run passes.
 * 5. Cap at `maxChars` code points (default 300), and re-scrub the cut output until stable so truncation can
 *    never turn a kept fragment into a phone-shaped or secret-shaped token.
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

  const { terms, truncated: namesTruncated } = normalizeSensitiveWithMeta(sensitive);
  // Iterate to a fixed point (bounded at 3 passes) so redacting one secret adjacent to another (such as
  // `ทักไลน์ demo99A081-234-5678#`) also catches the newly exposed neighbor and guarantees idempotency.
  let scrubbed = working;
  for (let pass = 0; pass < 3; pass += 1) {
    const nextText = runScrubPasses(scrubbed, terms);
    if (nextText === scrubbed) break;
    scrubbed = nextText;
  }
  let redacted = scrubbed !== working || windowCut;

  // Truncate only AFTER all redactions have finished, then re-scrub until stable (at most 3 passes).
  const initialCut = truncateClean(scrubbed, maxChars);
  let finalText = initialCut.text;
  let cut = windowCut || initialCut.truncated;
  if (initialCut.truncated) {
    for (let pass = 0; pass < 3; pass += 1) {
      const stabilized = runScrubPasses(finalText, terms);
      if (stabilized === finalText) break;
      redacted = true;
      const recut = truncateClean(stabilized, maxChars);
      finalText = recut.text;
      cut = cut || recut.truncated;
    }
  }

  return {
    text: finalText,
    cut,
    redacted,
    namesTruncated,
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
const FIVE_OR_MORE_DIGITS = /\d{5,}/u;

/**
 * Checks whether a structured error code is free of private identifiers (secrets, phones, IDs, order numbers,
 * 5+ digit runs, or known workspace/person names). Shared by `scrubErrorCode` and `parseReport`.
 */
export function isSafeErrorCode(code: string, sensitive?: ScrubSensitiveInput): boolean {
  if (!code || code.length > MAX_ERROR_CODE_CHARS || !ERROR_CODE_SHAPE.test(code)) return false;
  if (FIVE_OR_MORE_DIGITS.test(code)) return false;
  if (maskSpans(code).length > 0) return false;
  if (matchPatternSpans(code, [TOKEN_PREFIX, JWT, EMAIL]).length > 0) return false;
  const proj = projectForMatching(code);
  if (collectManutSpans(proj).length > 0) return false;
  if (sensitive) {
    const { terms } = normalizeSensitiveWithMeta(sensitive);
    // Error codes use `_`, `-`, `.`, and `:` as delimiters, so split on them when checking known names.
    if (matchKnownTerms(proj.replace(/[._:-]+/gu, " "), terms).length > 0) return false;
  }
  return true;
}

/**
 * Validates and scrubs a structured error code for a report, returning `null` if empty, too long, or shaped like
 * a secret, phone, ID, order number, or known name. Free prose is never kept in `errorCode`.
 */
export function scrubErrorCode(code: unknown, sensitive?: ScrubSensitiveInput): string | null {
  if (typeof code !== "string") return null;
  const trimmed = code.trim();
  return isSafeErrorCode(trimmed, sensitive) ? trimmed : null;
}
