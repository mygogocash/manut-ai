// Local chat-to-screen routing for Money Received (item 405).
//
// Marketplace spreadsheets and money-received requests in chat must NEVER send the
// spreadsheet file to the API or call any AI model. Instead, they open the Money Received
// screen in Library (Artifacts) directly on this computer.

import { SELLER_COLUMN_MAPS } from "../../../../packages/seller-payout/src/index";

const SPREADSHEET_EXT = /\.(?:xlsx|xlsm|xls|tsv|ods)$/i;
const MARKETPLACE_CSV_NAME =
  /(?:shopee|lazada|tiktok|income|payout|settlement|order|orders|statement|finance|export|transaction|รายรับ|ยอดโอน|คำสั่งซื้อ|รายการสั่งซื้อ|ใบแจ้งยอด).*\.csv$/i;

const BUYER_PII_HEADER_RE =
  /\b(?:buyer\s*(?:name|user|username|id|phone|tel|address|note|remark|email)|recipient|customer\s*name|phone\s*number|delivery\s*address|shipping\s*address|tax\s*id|national\s*id)\b|ชื่อผู้ซื้อ|ชื่อผู้รับ|เบอร์โทร|ที่อยู่|เลขประจำตัวผู้เสียภาษี/i;

function normalizeHeaderToken(raw: string): string {
  return raw
    .replace(/^\uFEFF/, "")
    .replace(/^"+|"+$/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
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
 * Inspect the leading header rows of a `.csv` text attachment so renamed marketplace exports
 * or CSVs containing buyer PII columns are refused BEFORE leaving the computer, while plain
 * non-marketplace CSVs (like a two-column menu/price list) still work.
 */
export function isMarketplaceCsvContent(fileName: string, text: string): boolean {
  if (isMarketplaceSpreadsheetFile(fileName)) return true;
  if (!/\.csv$/i.test(fileName.trim())) return false;
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0).slice(0, 5);
  for (const line of lines) {
    if (BUYER_PII_HEADER_RE.test(line)) return true;
    const delim = (line.match(/;/g)?.length ?? 0) > (line.match(/,/g)?.length ?? 0) ? ";" : ",";
    const tokens = line.split(delim).map(normalizeHeaderToken).filter(Boolean);
    let hits = 0;
    for (const tok of tokens) {
      if (KNOWN_MARKETPLACE_HEADERS.has(tok)) hits += 1;
      if (hits >= 2) return true;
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
