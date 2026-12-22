// Ton's request to append a month of the books to the owner's Google Sheet, as the card, Home and Needs you read it
// (docs/pilot-api.md, "Asking for a month, and sending it"). The API's request is of the kind `command`, which only the owner may
// decide, and names its operation `google.sheets.append`. What its detail holds, for the owner: the sheet, the month, how many rows,
// the totals as text from integer satang, the flags, and `earlier` when the month went to the sheet before. For a helper, who may
// pass it on but not decide it, the detail holds only the month and the sheet's title, and says it is the owner's.
//
// Rules this module keeps:
// - The owner approves what is shown, so the whole text is shown: the sheet, the month, how many rows, every total, the flags and,
//   first, a month that was sent before. It is shown whole on every surface, as a browser write's sentence is (view.ts `wholeOf`),
//   and a request whose detail this build cannot read whole is not answerable here (`unreadable`): it says to update the app.
// - Amounts are the API's own words from integer satang ("฿1,290.33"). They are shown as they came and never turned into a number,
//   since a number here would be a float.
// - Nothing else of the detail stays: not the rows themselves, which the detail carries for the owner's app to show and this app
//   does not (the request says how many), and not the payload's hash. What is kept is what the words use, in the API's own shape,
//   so reading it again, after the offline cache has kept it, reads the same.
import { DEFAULT_TIME_ZONE, MAX_SPLIT_SATANG } from "@manut/format";
import { CHANNELS, type Channel, type SalesReceiptInput } from "../../../../../packages/books/src/index";
import { t } from "../../i18n";
import { dayText } from "../../app/time";
import { monthLabel, MONTH, rowsText } from "../google";
import { isObj } from "../../lib/guards";

/** The operation of Ton's append (`SHEETS_APPEND` in apps/api/src/books-detail.ts). */
export const SHEETS_APPEND = "google.sheets.append";

/** The totals, as text from integer satang with their counts (`BooksDetail.totals`). VAT is a VAT-registered shop's only. */
interface BooksTotals {
  sales: string;
  salesCount: number;
  refunds: string;
  refundsCount: number;
  expenses: string;
  expensesCount: number;
  net: string;
  beforeVat?: string;
  vat?: string;
}

/** An earlier send of the month to the same sheet: how many times, and for the latest when, how many rows and how it ended. */
export interface BooksEarlier {
  count: number;
  /** an ISO time */
  at: string;
  rows: number;
  /** `unknown`: Google's answer left it open whether the rows landed, or never came */
  outcome: "confirmed" | "unknown";
}

/** What an owner's request holds, as far as the words use it. */
export interface OwnerBooks {
  operationType: typeof SHEETS_APPEND;
  ownerOnly?: undefined;
  month: string;
  sheet: { title: string; tab: string };
  rows: number;
  totals: BooksTotals;
  flags: number;
  earlier: BooksEarlier | null;
}

/** What a helper's request holds: that it waits for the owner, for which month and which sheet's title. */
interface HelperBooks {
  operationType: typeof SHEETS_APPEND;
  ownerOnly: true;
  month: string;
  sheet: { title: string };
}

export type BooksDetail = OwnerBooks | HelperBooks;

const CONTROL = /[\u0000-\u001f\u007f]/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/** A line of text the API wrote: not empty, not long, with no control character in it (the API's own rule for what it names). */
const plain = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max && !CONTROL.test(v);
const count = (v: unknown, max = 1_000_000): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= max;

/** An amount as the API words it from integer satang: `฿1,290.33`, `฿500`, `-฿20.05`. Short, one line, nothing else is read. */
const amount = (v: unknown): v is string => typeof v === "string" && /^-?฿[0-9][0-9,]*(\.[0-9]{2})?$/.test(v) && v.length <= 32;

function totalsOf(v: unknown): BooksTotals | null {
  if (!isObj(v)) return null;
  const { sales, salesCount, refunds, refundsCount, expenses, expensesCount, net, beforeVat, vat } = v;
  if (!amount(sales) || !count(salesCount) || !amount(refunds) || !count(refundsCount) || !amount(expenses) || !count(expensesCount) || !amount(net)) return null;
  // A VAT-registered shop's request names both figures; one without the other is not read.
  if ((beforeVat === undefined) !== (vat === undefined)) return null;
  if (beforeVat !== undefined && (!amount(beforeVat) || !amount(vat))) return null;
  return { sales, salesCount, refunds, refundsCount, expenses, expensesCount, net, ...(beforeVat !== undefined && amount(beforeVat) && amount(vat) ? { beforeVat, vat } : {}) };
}

function earlierOf(v: unknown): BooksEarlier | null | undefined {
  // An API that does not name an earlier send (one before the record of what was sent) says none.
  if (v === null || v === undefined) return null;
  if (!isObj(v)) return undefined;
  const { at, rows, outcome } = v;
  if (!count(v.count, 1000) || v.count < 1 || typeof at !== "string" || !ISO_TIME.test(at) || Number.isNaN(Date.parse(at)) || !count(rows, 1000) || rows < 1) return undefined;
  if (outcome !== "confirmed" && outcome !== "unknown") return undefined;
  return { count: v.count, at, rows, outcome };
}

/** The detail of a books request, read whole, or null when `detail` is not one or this build cannot read it whole. Reads both
 *  shapes: the API's own, and the one `narrowDetail` (approvals.ts) keeps, which is the same. */
export function decodeBooksDetail(detail: unknown): BooksDetail | null {
  if (!isObj(detail) || detail.operationType !== SHEETS_APPEND || typeof detail.month !== "string" || !MONTH.test(detail.month)) return null;
  const sheet = isObj(detail.sheet) ? detail.sheet : null;
  if (!sheet || !plain(sheet.title, 512)) return null;
  if (detail.ownerOnly === true) return { operationType: SHEETS_APPEND, ownerOnly: true, month: detail.month, sheet: { title: sheet.title } };
  const totals = totalsOf(detail.totals);
  const earlier = earlierOf(detail.earlier);
  if (!totals || earlier === undefined || !plain(sheet.tab, 256) || !count(detail.rows, 1000) || !count(detail.flags, 100_000)) return null;
  return { operationType: SHEETS_APPEND, month: detail.month, sheet: { title: sheet.title, tab: sheet.tab }, rows: detail.rows, totals, flags: detail.flags, earlier };
}

/** What a send before says first: that the month went to the sheet, on which day, how many rows, whether Google said it arrived, and
 *  what approving does. */
export function earlierWords(earlier: BooksEarlier, nowMs: number): string {
  const day = dayText(Date.parse(earlier.at) / 1000, nowMs);
  return t(earlier.outcome === "confirmed" ? "rt.books.earlierConfirmed" : "rt.books.earlierUnknown", {
    when: earlier.count === 1 ? t("rt.books.when1", { day }) : t("rt.books.whenN", { n: earlier.count, day }),
    count: rowsText(earlier.rows),
    again: earlier.count === 1 ? t("rt.books.second") : t("rt.books.again"),
  });
}

/** The whole text an owner reads before approving: a month sent before first, then the sheet and the month, how many rows, every
 *  total as the API worded it, VAT for a VAT-registered shop, and the flags. One line each. */
export function booksText(books: BooksDetail, nowMs: number = Date.now()): string {
  const month = monthLabel(books.month);
  if (books.ownerOnly) return t("rt.books.helper", { month });
  const { totals } = books;
  return [
    ...(books.earlier ? [earlierWords(books.earlier, nowMs), ""] : []),
    t("rt.books.add", { month, sheet: books.sheet.title, tab: books.sheet.tab }),
    books.rows === 1 ? t("rt.books.row1") : t("rt.books.rows", { n: books.rows }),
    t("rt.books.sales", { amount: totals.sales, count: totals.salesCount }),
    t("rt.books.refunds", { amount: totals.refunds, count: totals.refundsCount }),
    t("rt.books.expenses", { amount: totals.expenses, count: totals.expensesCount }),
    t("rt.books.net", { amount: totals.net }),
    ...(totals.beforeVat !== undefined && totals.vat !== undefined ? [t("rt.books.vat", { before: totals.beforeVat, vat: totals.vat })] : []),
    ...(books.flags > 0 ? [books.flags === 1 ? t("rt.books.flag1") : t("rt.books.flags", { n: books.flags })] : []),
  ].join("\n");
}

/** The request in one line, as its card is titled and a notification says it: that Ton asks to add the month's books to Google
 *  Sheets. The same for a helper, whose card says in its text that the books are the owner's. */
export function booksTitle(books: BooksDetail): string {
  return t("rt.books.title", { month: monthLabel(books.month) });
}

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function bangkokNoonMs(date: string): number | null {
  const match = ISO_DAY.exec(date);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return null;
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > maxDay) return null;
  // 12:00 Asia/Bangkok (UTC+7) is 05:00 UTC, keeping the calendar day stable in Asia/Bangkok.
  return Date.UTC(year, month - 1, day, 5, 0, 0);
}

/** Decode validated integer-satang sales receipt lines from an API books payload (`BooksDetail.lines`) without
 *  persisting raw lines into approval caches. Non-sale rows (refunds, expenses) are skipped; malformed or
 *  floating-point sale rows are rejected and counted in `invalidCount` so the total is explicitly qualified. */
export function decodeSalesReceiptLines(
  rawLines: unknown,
  sourceByChannel: Readonly<Record<Channel, { readonly id: string; readonly name: string }>>,
  options: { readonly timeZone?: string } = {},
): { readonly receipts: SalesReceiptInput[]; readonly invalidCount: number; readonly timeZone: string } {
  const timeZone = options.timeZone ?? DEFAULT_TIME_ZONE;
  if (!Array.isArray(rawLines)) {
    return { receipts: [], invalidCount: rawLines === undefined || rawLines === null ? 0 : 1, timeZone };
  }
  const receipts: SalesReceiptInput[] = [];
  let invalidCount = 0;

  for (const row of rawLines) {
    if (!isObj(row)) {
      invalidCount += 1;
      continue;
    }
    if (row.kind === "refund" || row.kind === "expense") continue;
    if (row.kind !== "sale") {
      invalidCount += 1;
      continue;
    }
    const ref = typeof row.ref === "string" ? row.ref.trim() : "";
    const channelRaw = typeof row.channelOrCategory === "string" ? row.channelOrCategory : row.channel;
    const channelOk = typeof channelRaw === "string" && (CHANNELS as readonly string[]).includes(channelRaw);
    const amountOk =
      typeof row.amountSatang === "number" &&
      Number.isSafeInteger(row.amountSatang) &&
      row.amountSatang > 0 &&
      row.amountSatang <= MAX_SPLIT_SATANG;
    const explicitAt =
      typeof row.at === "number" && Number.isFinite(row.at) && Math.abs(row.at) <= 8.64e15 ? row.at : null;
    const dateStr = typeof row.date === "string" ? row.date : "";
    const dateAt = dateStr ? bangkokNoonMs(dateStr) : null;
    const at = explicitAt ?? dateAt;

    if (!plain(ref, 128) || !channelOk || !amountOk || at === null) {
      invalidCount += 1;
      continue;
    }
    const channel = channelRaw as Channel;
    const source = sourceByChannel[channel];
    receipts.push({
      id: ref,
      channel,
      amountSatang: row.amountSatang as number,
      at,
      sourceId: source.id,
      sourceName: source.name,
      summary: typeof row.summary === "string" && plain(row.summary, 200) ? row.summary : `${source.name} ${ref}`,
      sourceExcerpt:
        typeof row.sourceExcerpt === "string" && plain(row.sourceExcerpt, 280)
          ? row.sourceExcerpt
          : `${dateStr} · ${ref} · ${source.name}`,
    });
  }

  return { receipts, invalidCount, timeZone };
}
