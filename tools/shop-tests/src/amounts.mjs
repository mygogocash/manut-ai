// Pure Thai and Arabic monetary amount parsing and extraction in integer satang.
// Money is always an integer number of satang (100 satang = 1 baht), never a float.
//
// Copied rules and their sources in this repository (not imported, because tools/shop-tests/
// stays outside the pnpm workspace with zero dependencies):
// - `MAX_SPLIT_SATANG`, `splitVat` (half-up integer 7% VAT-inclusive split), and `plainBaht`
//   come from `packages/format/src/index.ts`.
// - Thai digit folding (`๐-๙` to `0-9`) follows `readable()` in `packages/shop-memory/src/private.ts`.

const SATANG_PER_BAHT = 100;
const VAT_PERCENT = 7;
const THAI_ZERO = 0x0e50;
const FULLWIDTH_ZERO = 0xff10;

/** Named scan cap so extraction over untrusted or oversized answers stays linear and bounded. */
export const MAX_AMOUNT_TEXT_CHARS = 50_000;

/** Named token cap for Thai spoken-number word parsing. */
export const MAX_THAI_WORD_CHARS = 120;

/** Largest total `splitVat` accepts in satang (`packages/format/src/index.ts`). */
export const MAX_SPLIT_SATANG = Math.floor(Number.MAX_SAFE_INTEGER / 200);

function assertSatang(satang, what) {
  if (typeof satang !== "number" || !Number.isSafeInteger(satang)) {
    throw new RangeError(`${what} must be a whole number of satang`);
  }
}

/** Splits a 7% VAT-inclusive total in satang into `{ beforeVat, vat }` (`packages/format/src/index.ts`). */
export function splitVat(totalSatang) {
  assertSatang(totalSatang, "total");
  if (totalSatang <= 0) throw new RangeError("total must be more than zero");
  if (totalSatang > MAX_SPLIT_SATANG) throw new RangeError("total is too large");
  const divisor = 100 + VAT_PERCENT;
  const scaled = totalSatang * 100;
  // Rounding half up in integer arithmetic so beforeVat + vat === totalSatang always holds.
  const beforeVat = Math.floor((2 * scaled + divisor) / (2 * divisor));
  return { beforeVat, vat: totalSatang - beforeVat };
}

/** Exact two-decimal baht text made from integer satang (`packages/format/src/index.ts`). */
export function plainBaht(satang) {
  assertSatang(satang, "amount");
  const sign = satang < 0 ? "-" : "";
  const abs = Math.abs(satang);
  return `${sign}${Math.floor(abs / SATANG_PER_BAHT)}.${String(abs % SATANG_PER_BAHT).padStart(2, "0")}`;
}

/** Maps Thai digits (`๐-๙`) and full-width ASCII digits (`０-９`) to `0-9`. */
export function normalizeDigits(text) {
  return String(text)
    .replace(/[\u0E50-\u0E59]/gu, (ch) => String(ch.codePointAt(0) - THAI_ZERO))
    .replace(/[\uFF10-\uFF19]/gu, (ch) => String(ch.codePointAt(0) - FULLWIDTH_ZERO));
}

// Ordered longest-first so multi-character Thai number words match cleanly before shorter prefixes.
const THAI_NUM_TOKENS = [
  { word: "ศูนย์", kind: "zero", value: 0 },
  { word: "หนึ่ง", kind: "digit", value: 1 },
  { word: "เอ็ด", kind: "ed", value: 1 },
  { word: "สอง", kind: "digit", value: 2 },
  { word: "ยี่", kind: "yee", value: 2 },
  { word: "สาม", kind: "digit", value: 3 },
  { word: "สี่", kind: "digit", value: 4 },
  { word: "ห้า", kind: "digit", value: 5 },
  { word: "หก", kind: "digit", value: 6 },
  { word: "เจ็ด", kind: "digit", value: 7 },
  { word: "แปด", kind: "digit", value: 8 },
  { word: "เก้า", kind: "digit", value: 9 },
  { word: "สิบ", kind: "unit", value: 10 },
  { word: "ร้อย", kind: "unit", value: 100 },
  { word: "พัน", kind: "unit", value: 1_000 },
  { word: "หมื่น", kind: "unit", value: 10_000 },
  { word: "แสน", kind: "unit", value: 100_000 },
  { word: "ล้าน", kind: "million", value: 1_000_000 },
];

const THAI_NUM_WORD_ALT = THAI_NUM_TOKENS.map((t) => t.word).join("|");

/**
 * Parses a Thai spoken/written non-negative integer phrase (such as `สี่ร้อยห้าสิบ` or `หนึ่งพันสองร้อยเอ็ด`)
 * into a safe integer, or `null` if the phrase is malformed or contains non-number words.
 */
export function parseThaiNumberWords(raw) {
  if (typeof raw !== "string") return null;
  const compact = raw.normalize("NFC").replace(/\s+/gu, "");
  if (compact.length === 0 || compact.length > MAX_THAI_WORD_CHARS) return null;

  const tokens = [];
  let pos = 0;
  while (pos < compact.length) {
    let matched = null;
    for (const token of THAI_NUM_TOKENS) {
      if (compact.startsWith(token.word, pos)) {
        matched = token;
        break;
      }
    }
    if (!matched) return null;
    tokens.push(matched);
    pos += matched.word.length;
  }

  if (tokens.length === 0) return null;
  if (tokens.length === 1 && tokens[0].kind === "zero") return 0;
  if (tokens.some((t) => t.kind === "zero")) return null;

  // Split by `ล้าน` groups (supporting multi-million Thai compounds) and parse each < 1,000,000 chunk.
  let total = 0n;
  let chunk = [];
  const parseChunk = (items) => {
    if (items.length === 0) return null;
    let chunkVal = 0n;
    let pendingDigit = null;
    let lastPlace = Infinity;
    let seenHigherThanOne = false;

    for (let i = 0; i < items.length; i += 1) {
      const tok = items[i];
      if (tok.kind === "digit") {
        if (pendingDigit !== null) return null;
        pendingDigit = tok;
      } else if (tok.kind === "yee") {
        // `ยี่` is valid only directly before `สิบ` (`ยี่สิบ` = 20).
        const next = items[i + 1];
        if (pendingDigit !== null || !next || next.value !== 10) return null;
        pendingDigit = tok;
      } else if (tok.kind === "ed") {
        // `เอ็ด` is valid only as the trailing ones digit after a higher place (`สิบเอ็ด`, `ร้อยเอ็ด`, `ยี่สิบเอ็ด`).
        if (pendingDigit !== null || !seenHigherThanOne || i !== items.length - 1) return null;
        chunkVal += 1n;
        lastPlace = 1;
      } else if (tok.kind === "unit") {
        // Place values inside one chunk must strictly descend (`แสน` > `หมื่น` > `พัน` > `ร้อย` > `สิบ`).
        if (tok.value >= lastPlace) return null;
        // `หนึ่งสิบ` is ungrammatical in Thai (standard Thai says `สิบ`).
        if (tok.value === 10 && pendingDigit !== null && pendingDigit.kind === "digit" && pendingDigit.value === 1) {
          return null;
        }
        const mult = pendingDigit === null ? 1n : BigInt(pendingDigit.value);
        chunkVal += mult * BigInt(tok.value);
        pendingDigit = null;
        lastPlace = tok.value;
        seenHigherThanOne = true;
      } else {
        return null;
      }
    }

    if (pendingDigit !== null) {
      if (lastPlace <= 1) return null;
      chunkVal += BigInt(pendingDigit.value);
    }
    return chunkVal;
  };

  for (const tok of tokens) {
    if (tok.kind === "million") {
      // Bare `ล้าน` with no preceding digits means 1,000,000 unless preceded by a chunk.
      const before = chunk.length === 0 ? (total === 0n ? 1n : null) : parseChunk(chunk);
      if (before === null) return null;
      total = (total + before) * 1_000_000n;
      chunk = [];
    } else {
      chunk.push(tok);
    }
  }
  if (chunk.length > 0) {
    const tail = parseChunk(chunk);
    if (tail === null) return null;
    total += tail;
  }

  if (total > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(total);
}

// Strict numeric form: properly grouped thousands (`1,290`) or ungrouped (`1290`), optional 1 or 2 decimal places.
const STRICT_NUMBER = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

function numericPartsToSatang(intPart, decPart, negative) {
  const cleanInt = intPart.replaceAll(",", "");
  if (!/^\d+$/.test(cleanInt)) return null;
  const baht = BigInt(cleanInt);
  const satangPart = decPart ? BigInt(decPart.padEnd(2, "0")) : 0n;
  const mag = baht * 100n + satangPart;
  const signed = negative ? -mag : mag;
  if (signed > BigInt(Number.MAX_SAFE_INTEGER) || signed < BigInt(Number.MIN_SAFE_INTEGER)) {
    return null;
  }
  return Number(signed);
}

/**
 * Parses a single monetary expression into integer satang, or `null` if invalid.
 * Supports Arabic digits, Thai digits (`๐-๙`), commas, `฿`, `THB`, `บาท`, `บาทถ้วน`, `บ.`, `.-`,
 * `สตางค์`/`สต.`, and Thai spoken/written number words.
 */
export function parseMoney(raw, options = {}) {
  if (typeof raw !== "string") return null;
  const { allowNegative = false, allowZero = true } = options;
  const text = normalizeDigits(raw.normalize("NFC")).trim();
  if (text.length === 0 || text.length > MAX_THAI_WORD_CHARS * 2) return null;

  let negative = false;
  let body = text;
  if (body.startsWith("-")) {
    if (!allowNegative) return null;
    negative = true;
    body = body.slice(1).trim();
  } else if (body.startsWith("฿-")) {
    if (!allowNegative) return null;
    negative = true;
    body = `฿${body.slice(2).trim()}`;
  } else if (/^THB\s*-(?!\s)/i.test(body)) {
    if (!allowNegative) return null;
    negative = true;
    body = `THB ${body.replace(/^THB\s*-/i, "").trim()}`;
  }

  const finish = (satang) => {
    if (satang === null || !Number.isSafeInteger(satang)) return null;
    if (!allowZero && satang === 0) return null;
    if (!allowNegative && satang < 0) return null;
    return satang;
  };

  // Strip optional leading currency symbol (`฿` or `THB`).
  let hadPrefix = false;
  if (body.startsWith("฿")) {
    hadPrefix = true;
    body = body.slice(1).trim();
  } else if (/^THB\b/i.test(body)) {
    hadPrefix = true;
    body = body.slice(3).trim();
  }

  // Case 1: "<baht> บาท <satang> สตางค์" (digits or Thai words on either side).
  const bahtSatangMatch = /^(.+?)\s*บาท\s*(.+?)\s*(?:สตางค์|สต\.)$/u.exec(body);
  if (bahtSatangMatch) {
    const left = bahtSatangMatch[1].trim();
    const right = bahtSatangMatch[2].trim();
    let bahtVal = null;
    if (STRICT_NUMBER.test(left) && !left.includes(".")) {
      const n = BigInt(left.replaceAll(",", ""));
      if (n <= BigInt(Number.MAX_SAFE_INTEGER)) bahtVal = n;
    } else {
      const parsed = parseThaiNumberWords(left);
      if (parsed !== null) bahtVal = BigInt(parsed);
    }
    let stVal = null;
    if (/^\d{1,2}$/.test(right)) {
      stVal = BigInt(right);
    } else {
      const parsed = parseThaiNumberWords(right);
      if (parsed !== null && parsed >= 0 && parsed < 100) stVal = BigInt(parsed);
    }
    if (bahtVal === null || stVal === null) return null;
    const total = (bahtVal * 100n + stVal) * (negative ? -1n : 1n);
    if (total > BigInt(Number.MAX_SAFE_INTEGER) || total < BigInt(Number.MIN_SAFE_INTEGER)) return null;
    return finish(Number(total));
  }

  // Case 2: "<satang> สตางค์" alone (digits or Thai words).
  const onlySatangMatch = /^(.+?)\s*(?:สตางค์|สต\.)$/u.exec(body);
  if (onlySatangMatch && !hadPrefix) {
    const inner = onlySatangMatch[1].trim();
    let stVal = null;
    if (/^\d{1,4}$/.test(inner)) {
      stVal = Number(inner);
    } else {
      stVal = parseThaiNumberWords(inner);
    }
    if (stVal === null) return null;
    return finish(negative ? -stVal : stVal);
  }

  // Strip optional trailing Thai currency marks: `.- บาท`, `.-`, `บาทถ้วน`, `บาท`, `บ.`.
  let hadDotDash = false;
  if (/\.-(?:\s*บาท(?:ถ้วน)?)?$/u.test(body)) {
    hadDotDash = true;
    body = body.replace(/\.-(?:\s*บาท(?:ถ้วน)?)?$/u, "").trim();
  } else {
    body = body.replace(/\s*(?:บาทถ้วน|บาท|บ\.)$/u, "").trim();
  }

  // Case 3: numeric value (`1,290`, `1290.50`, `450`). A `.-` suffix forbids decimals (`450.50.-` is malformed).
  const numMatch = STRICT_NUMBER.exec(body);
  if (numMatch) {
    if (hadDotDash && numMatch[2] !== undefined) return null;
    return finish(numericPartsToSatang(numMatch[1], numMatch[2], negative));
  }

  // Case 4: Thai spoken/written integer words (`สี่ร้อยห้าสิบ`, `หนึ่งพันสองร้อย`).
  if (!hadPrefix && !hadDotDash) {
    const wordVal = parseThaiNumberWords(body);
    if (wordVal !== null) {
      const scaled = BigInt(wordVal) * 100n * (negative ? -1n : 1n);
      if (scaled > BigInt(Number.MAX_SAFE_INTEGER) || scaled < BigInt(Number.MIN_SAFE_INTEGER)) return null;
      return finish(Number(scaled));
    }
  }

  return null;
}

const THAI_MONTH_ALT =
  "มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม|ม\\.ค\\.|ก\\.พ\\.|มี\\.ค\\.|เม\\.ย\\.|พ\\.ค\\.|มิ\\.ย\\.|ก\\.ค\\.|ส\\.ค\\.|ก\\.ย\\.|ต\\.ค\\.|พ\\.ย\\.|ธ\\.ค\\.";
const EN_MONTH_ALT =
  "January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec";

// Patterns that look like numbers in Thai business answers but are NOT money amounts.
const NON_MONEY_PATTERNS = [
  // ISO dates and numeric dates (`2027-01-15`, `15/01/2570`, `15-01-2027`).
  /\b\d{4}-\d{2}-\d{2}\b/gu,
  /\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/gu,
  // Thai and English written dates (`15 ม.ค. 2570`, `พ.ศ. 2570`, `15 Jan 2027`).
  new RegExp(`\\b\\d{1,2}\\s*(?:${THAI_MONTH_ALT})\\s*(?:พ\\.ศ\\.\\s*)?\\d{2,4}\\b`, "gu"),
  new RegExp(`\\b\\d{1,2}\\s+(?:${EN_MONTH_ALT})\\s+\\d{4}\\b`, "giu"),
  /(?:พ\.ศ\.|ค\.ศ\.)\s*\d{2,4}/gu,
  // 24-hour clock times (`09:30`, `14.30 น.`).
  /\b\d{1,2}:\d{2}(?::\d{2})?\b/gu,
  /\b\d{1,2}\.\d{2}\s*น\./gu,
  // Alphanumeric reference codes (`ORD-2027-0105`, `SLIP-DEMO-0101`, `SKU-01`, `#401`).
  /\b[A-Za-z]{2,8}-[A-Za-z0-9-]+\b/gu,
  /#\d+\b/gu,
  // Synthetic or real-shaped phone / bank / tax IDs (`000-000-0101`, `000-0-00101-0`, 10+ digit IDs).
  /\b\d{3}-\d{3}-\d{4}\b/gu,
  /\b\d{3}-\d-\d{5}-\d\b/gu,
  /\b\d{10,19}\b/gu,
  // Percentages (`7%`, `3.21%`, `20 เปอร์เซ็นต์`).
  /\b\d+(?:\.\d+)?\s*(?:%|เปอร์เซ็นต์)/gu,
  // Quantities, sizes and physical units (`2 ชิ้น`, `200 กรัม`, `300 มล.`, `7 วัน`, `ไซส์ 38`).
  // Thai prose commonly attaches words directly after a unit (`1 ชิ้นคือ`, `48 ชั่วโมงแล้ว`) with no space,
  // and none of these units share a prefix with currency words (`บาท`, `สตางค์`).
  /(?<!\d)\d+(?:\.\d+)?\s*(?:ชิ้น|กล่อง|ใบ|ตัว|ถุง|ขวด|ก้อน|แก้ว|คู่|ชุด|เล่ม|ห่อ|กระปุก|ซอง|แผ่น|อัน|รายการ|ออเดอร์|ออร์เดอร์|คำสั่งซื้อ|บิล|แถว|วัน|ชั่วโมง|ชม\.|นาที|สัปดาห์|เดือน|ปี|กรัม|กก\.|กิโลกรัม|มล\.|ลิตร|ซม\.|มม\.)/gu,
  /(?<!\d)\d+(?:\.\d+)?\s*(?:ml|g|kg|cm|mm|pcs|box(?:es)?)\b/giu,
  // Size/model numbers (`ไซส์ 38`, `รุ่น 2`), never swallowing currency amounts after `เปลี่ยนไซส์ 50 บาท` / `เปลี่ยนรุ่น 50 บาท`.
  /(?<!เปลี่ยน)(?:ไซส์|ขนาด|รุ่น|เบอร์)\s*\d+(?:\.\d+)?(?!\s*(?:บาท|บ\.|\.-|สตางค์|สต\.))/gu,
];

function maskSpan(text, start, end) {
  return `${text.slice(0, start)}${" ".repeat(end - start)}${text.slice(end)}`;
}

function maskNonMoney(normalized) {
  let masked = normalized;
  for (const pattern of NON_MONEY_PATTERNS) {
    masked = masked.replace(pattern, (match) => " ".repeat(match.length));
  }
  return masked;
}

const NUM_CAPTURE = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?`;
// Leading unary minus directly before a number or currency symbol, never matching range dashes (`200-300 บาท`)
// or spaced subtraction / list bullets (`450 - 200 บาท`, `- 400 บาท`).
const OPT_UNARY_MINUS = String.raw`(?:(?<![\d.,])(-)(?!\s))?`;
const THAI_WORDS_RUN = `(?:${THAI_NUM_WORD_ALT})(?:\\s*(?:${THAI_NUM_WORD_ALT}))*`;

// Currency-marked patterns checked in order so `<baht> บาท <satang> สตางค์` consumes both parts once.
const CURRENCY_PATTERNS = [
  // `450 บาท 50 สตางค์`, `-450 บาท 50 สตางค์`, or `450 บาท ห้าสิบสตางค์`
  {
    source: "baht_satang",
    regex: new RegExp(
      `(?:${OPT_UNARY_MINUS}(?:฿\\s*)?|฿\\s*(?:(-)(?!\\s))?)(?<![\\d,])${NUM_CAPTURE}\\s*บาท\\s*(?:(\\d{1,2})|(${THAI_WORDS_RUN}))\\s*(?:สตางค์|สต\\.)`,
      "gu",
    ),
    parse: (m) => {
      const negative = m[1] === "-" || m[2] === "-";
      const baht = numericPartsToSatang(m[3], m[4], false);
      if (baht === null || m[4] !== undefined) return null;
      const st = m[5] !== undefined ? Number(m[5]) : parseThaiNumberWords(m[6]);
      if (st === null || st < 0 || st >= 100) return null;
      const mag = baht + st;
      return negative && mag !== 0 ? -mag : mag;
    },
  },
  // Thai-word `<words> บาท <words|digits> สตางค์`
  {
    source: "thai_words_baht_satang",
    regex: new RegExp(`(${THAI_WORDS_RUN})\\s*บาท\\s*(?:(\\d{1,2})|(${THAI_WORDS_RUN}))\\s*(?:สตางค์|สต\\.)`, "gu"),
    parse: (m) => {
      const baht = parseThaiNumberWords(m[1]);
      const st = m[2] !== undefined ? Number(m[2]) : parseThaiNumberWords(m[3]);
      if (baht === null || st === null || st < 0 || st >= 100) return null;
      const total = BigInt(baht) * 100n + BigInt(st);
      return total <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(total) : null;
    },
  },
  // `฿1,290.50`, `-฿550`, `฿-550`, `฿ 1,290.-`, `THB 1,290.00`, `-THB 200`, `THB -200` (with optional trailing `บาท`/`.-`)
  {
    source: "symbol_prefix",
    regex: new RegExp(
      `(?:${OPT_UNARY_MINUS}(?:฿|(?<![A-Za-z])THB)\\s*|(?:฿|(?<![A-Za-z])THB)\\s*(-)(?!\\s))${NUM_CAPTURE}(?:\\.-)?(?:\\s*(?:บาทถ้วน|บาท|บ\\.))?`,
      "giu",
    ),
    parse: (m) => numericPartsToSatang(m[3], m[4], m[1] === "-" || m[2] === "-"),
  },
  // `1,290.50 บาท`, `-200 บาท`, `450 บาทถ้วน`, `450 บ.`
  {
    source: "baht_suffix",
    regex: new RegExp(`${OPT_UNARY_MINUS}(?<![\\d,])${NUM_CAPTURE}(?:\\.-)?\\s*(?:บาทถ้วน|บาท|บ\\.)`, "gu"),
    parse: (m) => numericPartsToSatang(m[2], m[3], m[1] === "-"),
  },
  // `450.-`, `-450.-`, `1,290.-` (flat baht suffix; never followed by another digit)
  {
    source: "dot_dash",
    regex: new RegExp(`${OPT_UNARY_MINUS}(?<![\\d,])(\\d{1,3}(?:,\\d{3})+|\\d+)\\.-(?![\\d])`, "gu"),
    parse: (m) => numericPartsToSatang(m[2], undefined, m[1] === "-"),
  },
  // Thai-word `<words> บาท` / `<words> บาทถ้วน`
  {
    source: "thai_words_baht",
    regex: new RegExp(`(${THAI_WORDS_RUN})\\s*(?:บาทถ้วน|บาท)`, "gu"),
    parse: (m) => {
      const baht = parseThaiNumberWords(m[1]);
      if (baht === null) return null;
      const scaled = BigInt(baht) * 100n;
      return scaled <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(scaled) : null;
    },
  },
  // Standalone `<digits|words> สตางค์` / `สต.` (including `-50 สตางค์`)
  {
    source: "satang_only",
    regex: new RegExp(`(?:${OPT_UNARY_MINUS}(?<![\\d,])(\\d{1,4})|(${THAI_WORDS_RUN}))\\s*(?:สตางค์|สต\\.)`, "gu"),
    parse: (m) => {
      const st = m[2] !== undefined ? Number(m[2]) : parseThaiNumberWords(m[3]);
      if (st === null || !Number.isSafeInteger(st)) return null;
      return m[1] === "-" && st !== 0 ? -st : st;
    },
  },
];

// Labeled plain amounts without currency symbols (e.g. `ก่อน VAT: 1,205.61`, `VAT 7%: 84.39`, `สุทธิ = 1,650`, `ส่วนต่าง -20`).
const LABELED_AMOUNT = new RegExp(
  `(?:ราคา(?:ใหม่|เดิม|ขาย|ปลีก|ส่ง)?|ยอด(?:รวม|สุทธิ|ขาย|โอน|คืน|ชำระ|ก่อน\\s*VAT|ก่อนภาษี|หัก)?|ก่อน\\s*VAT|ก่อนภาษี|ภาษีมูลค่าเพิ่ม|ภาษี|VAT(?:\\s*7%)?|สุทธิ|ขาด(?:อีก)?|เกิน(?:มา)?|ส่วนต่าง|ส่วนลด|ค่าส่ง|ค่าจัดส่ง|ค่าธรรมเนียม|ค่าบริการ|ค่าคอมมิชชัน|ค่าคอม|ค่าชำระ|หักรวม|รับสุทธิ|คืนเงิน|amount|before_vat|vat|total|net|fee|shortfall)(?:\\s*\\([^)]{0,24}\\))?\\s*(?:[:=]|อยู่(?:ที่)?|เป็น|คือ)?\\s*${OPT_UNARY_MINUS}${NUM_CAPTURE}(?!\\s*(?:%|เปอร์เซ็นต์|\\d))`,
  "giu",
);

/** Splits one RFC 4180 CSV line without breaking quoted commas (such as `"1,290.00"`). */
export function splitCsvLine(line) {
  const cells = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (inQuotes) return null;
  cells.push(cur.trim());
  return cells;
}

/**
 * Extracts monetary values from CSV or Markdown book-row lines (`date,ref,kind,channel,amount,before_vat,vat`),
 * matching `packages/books/src/index.ts` and `packages/sheets-rows/src/index.ts`.
 */
function extractBookRowAmounts(normalized) {
  const found = [];
  for (const rawLine of normalized.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line) continue;
    let cells = null;
    if (line.includes("|")) {
      const parts = line.replace(/^\|/u, "").replace(/\|$/u, "").split("|").map((c) => c.trim());
      if (parts.length >= 5) cells = parts;
    } else if (line.includes(",")) {
      const parts = splitCsvLine(line);
      if (parts && parts.length >= 5) cells = parts;
    }
    if (!cells) continue;
    // Recognize rows whose first cell is a date (`YYYY-MM-DD`) and third cell is a book entry kind.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cells[0])) continue;
    if (!/^(?:sale|refund|expense)$/i.test(cells[2])) continue;
    for (const idx of [4, 5, 6]) {
      const cell = cells[idx];
      if (!cell || cell === "-" || cell === '""') continue;
      const satang = parseMoney(cell, { allowZero: true });
      if (satang !== null) {
        found.push({ satang, raw: cell, source: "book_row" });
      }
    }
  }
  return found;
}

/**
 * Extracts every monetary amount mentioned in `text`, returning `{ satang, raw, source }` entries.
 * Non-money numbers (dates, references, percentages, quantities, phone/bank/tax IDs) are excluded.
 */
export function extractAmountMatches(text) {
  if (typeof text !== "string" || text.length === 0) return [];
  const bounded = text.length > MAX_AMOUNT_TEXT_CHARS ? text.slice(0, MAX_AMOUNT_TEXT_CHARS) : text;
  const normalized = normalizeDigits(bounded.normalize("NFC"));
  const results = [];

  // Extract book-row numeric columns before masking dates and commas in free prose.
  results.push(...extractBookRowAmounts(normalized));

  let work = maskNonMoney(normalized);
  for (const { source, regex, parse } of CURRENCY_PATTERNS) {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(work)) !== null) {
      const satang = parse(match);
      if (satang !== null) {
        results.push({ satang, raw: match[0].trim(), source });
        work = maskSpan(work, match.index, match.index + match[0].length);
      }
    }
  }

  LABELED_AMOUNT.lastIndex = 0;
  let labeled;
  while ((labeled = LABELED_AMOUNT.exec(work)) !== null) {
    const satang = numericPartsToSatang(labeled[2], labeled[3], labeled[1] === "-");
    if (satang !== null) {
      results.push({ satang, raw: labeled[0].trim(), source: "labeled" });
      work = maskSpan(work, labeled.index, labeled.index + labeled[0].length);
    }
  }

  return results;
}

/** Returns sorted unique integer satang amounts extracted from `text`. */
export function extractAmountsSatang(text) {
  const unique = new Set(extractAmountMatches(text).map((m) => m.satang));
  return [...unique].sort((a, b) => a - b);
}
