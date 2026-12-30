// Local chat-to-screen routing for Money Received (item 405).
//
// Marketplace spreadsheets and money-received requests in chat must NEVER send the
// spreadsheet file to the API or call any AI model. Instead, they open the Money Received
// screen in Library (Artifacts) directly on this computer.

import { SELLER_COLUMN_MAPS } from "../../../../packages/seller-payout/src/index";

const SPREADSHEET_EXT = /\.(?:xlsx|xlsm|xls|tsv|ods)$/i;
const MARKETPLACE_CSV_NAME =
  /(?:shopee|lazada|tiktok|income|payout|settlement|order|orders|statement|finance|export|transaction|รายรับ|ยอดโอน|คำสั่งซื้อ|รายการสั่งซื้อ|ใบแจ้งยอด).*\.csv$/i;

const MAX_CSV_SCAN_CHARS = 65_536;
const MAX_CSV_SCAN_LINES = 500;

const BUYER_PII_THAI_RE =
  /ชื่อผู้ซื้อ|ชื่อผู้รับ|ชื่อลูกค้า|ผู้รับสินค้า|ชื่อผู้ใช้ผู้ซื้อ|เบอร์โทร|โทรศัพท์|เบอร์มือถือ|มือถือ|หมายเลขโทรศัพท์|ที่อยู่|รหัสไปรษณีย์|อีเมล|อีเมล์|เลขประจำตัวผู้เสียภาษี|เลขผู้เสียภาษี|บัตรประชาชน|หมายเหตุจากผู้ซื้อ|ข้อความจากผู้ซื้อ/;

const BUYER_PII_CELL_RE = new RegExp(
  "^(?:" +
    "e ?mail(?: address)?|" +
    "(?:buyer|customer|recipient|receiver|consignee|contact) e ?mail(?: address)?|" +
    "(?:mobile|cell|contact|buyer|customer|recipient|receiver|consignee|home|work)? ?(?:phone|tel|telephone)(?: number| no)?|" +
    "mobile(?: number| no)?|tel|telephone|" +
    "(?:shipping|delivery|billing|street|mailing|home|postal|full|buyer|customer|recipient|receiver|consignee)? ?address(?: line ?\\d+)?|" +
    "postal code|postcode|zip ?code|" +
    "buyer(?: name| user| username| id| note| remark)?|" +
    "(?:recipient|receiver|consignee|customer)(?: name| id)?|" +
    "full name|contact name|" +
    "tax id|tax number|tin|national id|citizen id|id card|passport(?: number| no)?" +
    ")$|" +
    BUYER_PII_THAI_RE.source,
  "i",
);

const BUYER_PII_LINE_RE = new RegExp(
  "\\b(?:" +
    "e-?mail\\s*address|e-?mail|" +
    "buyer\\s*(?:name|user|username|id|phone|tel|mobile|address|note|remark|e-?mail)|" +
    "recipient(?:\\s*(?:name|phone|mobile|tel|address|e-?mail))?|" +
    "consignee(?:\\s*(?:name|phone|address))?|" +
    "customer\\s*(?:name|phone|mobile|tel|address|e-?mail)|" +
    "phone\\s*number|mobile\\s*(?:phone|number)|telephone\\s*number|" +
    "(?:delivery|shipping|billing|street|mailing|postal)\\s*address|" +
    "postal\\s*code|zip\\s*code|" +
    "tax\\s*id|national\\s*id|citizen\\s*id|id\\s*card" +
    ")\\b|" +
    BUYER_PII_THAI_RE.source,
  "i",
);

function normalizeHeaderToken(raw: string): string {
  return raw
    .replace(/^\uFEFF/, "")
    .replace(/^"+|"+$/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function normalizePiiToken(raw: string): string {
  return normalizeHeaderToken(raw)
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function pickCsvDelimiter(line: string): "," | ";" | "\t" {
  let commas = 0;
  let semis = 0;
  let tabs = 0;
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes) {
      if (ch === ",") commas += 1;
      else if (ch === ";") semis += 1;
      else if (ch === "\t") tabs += 1;
    }
  }
  if (tabs > commas && tabs >= semis) return "\t";
  if (semis > commas) return ";";
  return ",";
}

function splitCsvLine(line: string, delim: "," | ";" | "\t"): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delim && !inQuotes) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

const KNOWN_MARKETPLACE_HEADERS: ReadonlySet<string> = (() => {
  const set = new Set<string>();
  for (const map of SELLER_COLUMN_MAPS) {
    for (const col of map.columns) {
      for (const h of col.headers) set.add(normalizeHeaderToken(h));
    }
    for (const fee of map.feeColumns) {
      for (const h of fee.headers) set.add(normalizeHeaderToken(h));
    }
  }
  return set;
})();

/** Returns true for spreadsheet files that must never be uploaded through chat. */
export function isMarketplaceSpreadsheetFile(fileName: string): boolean {
  const trimmed = fileName.trim();
  return SPREADSHEET_EXT.test(trimmed) || MARKETPLACE_CSV_NAME.test(trimmed);
}

/**
 * Inspect bounded candidate header rows across a `.csv` text attachment so renamed marketplace
 * exports (even after multi-line report preambles) or CSVs containing buyer PII columns are
 * refused BEFORE leaving the computer, while plain non-PII CSVs (like a two-column price list)
 * still work.
 */
export function isMarketplaceCsvContent(fileName: string, text: string): boolean {
  if (isMarketplaceSpreadsheetFile(fileName)) return true;
  if (!/\.csv$/i.test(fileName.trim())) return false;
  const bounded = text.length > MAX_CSV_SCAN_CHARS ? text.slice(0, MAX_CSV_SCAN_CHARS) : text;
  const rawLines = bounded.split(/\r?\n/);
  let scanned = 0;
  for (const line of rawLines) {
    if (line.trim().length === 0) continue;
    scanned += 1;
    if (scanned > MAX_CSV_SCAN_LINES) break;
    if (BUYER_PII_LINE_RE.test(line)) return true;
    const delim = pickCsvDelimiter(line);
    const cells = splitCsvLine(line, delim);
    let marketplaceHits = 0;
    for (const cell of cells) {
      const piiTok = normalizePiiToken(cell);
      if (piiTok && BUYER_PII_CELL_RE.test(piiTok)) return true;
      const mktTok = normalizeHeaderToken(cell);
      if (mktTok && KNOWN_MARKETPLACE_HEADERS.has(mktTok)) {
        marketplaceHits += 1;
        if (marketplaceHits >= 2) return true;
      }
    }
  }
  return false;
}

const MONEY_RECEIVED_ASK =
  /(?:\bmoney\s+received\b|\bseller\s+payouts?\b|\bwhat\s+each\s+order\s+(?:really\s+)?paid\b|\b(?:shopee|lazada|tiktok)\s+(?:income|payout|fees?|settlement|reconcil)\b|เงินที่ได้รับจริง|ยอดโอนจริง|เช็คยอดโอน|ตรวจรายรับ\s*(?:shopee|lazada|tiktok)|ค่าธรรมเนียม\s*(?:shopee|lazada|tiktok)|実際の入金額|실제\s*정산|实际收款)/i;

/** Returns true when a chat prompt asks to inspect marketplace money received / payouts. */
export function isMoneyReceivedChatRequest(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return MONEY_RECEIVED_ASK.test(trimmed);
}

export interface MoneyReceivedOpenSignal {
  readonly seq: number;
  readonly fromChat: boolean;
  readonly blockedSpreadsheet: boolean;
}

let openSeq = 0;
let pendingSignal: MoneyReceivedOpenSignal | null = null;
const listeners = new Set<(signal: MoneyReceivedOpenSignal) => void>();

/** Notify the Money Received section (now or once mounted on Library) to focus and show a notice. */
export function signalOpenMoneyReceived(opts: { fromChat: boolean; blockedSpreadsheet: boolean }): void {
  openSeq += 1;
  const signal: MoneyReceivedOpenSignal = {
    seq: openSeq,
    fromChat: opts.fromChat,
    blockedSpreadsheet: opts.blockedSpreadsheet,
  };
  pendingSignal = signal;
  for (const fn of [...listeners]) {
    fn(signal);
  }
}

export function consumePendingMoneyReceivedSignal(): MoneyReceivedOpenSignal | null {
  const s = pendingSignal;
  pendingSignal = null;
  return s;
}

export function subscribeMoneyReceivedOpen(fn: (signal: MoneyReceivedOpenSignal) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
