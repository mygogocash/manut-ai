// Local chat-to-screen routing for Money Received (item 405, S3).
//
// Marketplace spreadsheets and money-received requests in chat must NEVER send the
// spreadsheet file to the API or call any AI model. Instead, they open the Money Received
// screen in Library (Artifacts) directly on this computer.

const SPREADSHEET_EXT = /\.(?:xlsx|xlsm|xls)$/i;
const MARKETPLACE_CSV_NAME = /(?:shopee|lazada|tiktok|income|payout|settlement|รายรับ|ยอดโอน).*\.csv$/i;

/** Returns true for spreadsheet files that must never be uploaded through chat. */
export function isMarketplaceSpreadsheetFile(fileName: string): boolean {
  const trimmed = fileName.trim();
  return SPREADSHEET_EXT.test(trimmed) || MARKETPLACE_CSV_NAME.test(trimmed);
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
