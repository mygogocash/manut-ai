import { linkLocale, type LinkLocale } from "../ui/locale";
import { ja } from "./strings.ja";
import { ko } from "./strings.ko";
import { th } from "./strings.th";
import { zh } from "./strings.zh";

/// Every word on the receipt page, in one table for each language (strings.th.ts, .ja.ts, .ko.ts and .zh.ts beside this
/// one), all of this type (the other link pages keep theirs the same way). Sentences that hold a name or a date are functions, because other languages put them in other places. Copy rules from
/// the canvas: plain words, sentence case, no exclamation marks, no emoji, no em dashes. The words are the flow's
/// (docs/design/redesign/flows/weblinks.md, "A payment's receipt page"), and the receipt is read by an accountant: it never
/// says the payment is more final than it is, and never names a payment it may not show.

export type ReceiptStrings = {
  /// For dates written by Intl, such as "4 Dec 2026".
  locale: string;
  practiceMode: string;
  loading: string;
  /// The heading of a receipt, and its tab's title. The tab names nothing that was bought, since a tab's title is kept in the
  /// browser's history.
  title: string;
  tagPaid: string;
  tagPending: string;
  tagRefunded: string;
  /// The name a screen reader gives the table of lines.
  tableLabel: string;
  domainLine: (domain: string, years: number) => string;
  vatLine: string;
  totalLine: string;
  refundedLine: (date: string) => string;
  paidLine: (when: string) => string;
  approvedBy: (name: string) => string;
  pendingNote: string;
  download: string;
  /// What pressing Download says in practice, where no file is made.
  noFileInPractice: string;
  errorTitle: string;
  errorBody: string;
  tryAgain: string;
  signInTitle: string;
  signInBody: string;
  signIn: string;
  /// The line of a live receipt for what a receipt is made for so far: the workspace's own subscription to Manut AI.
  subscriptionLine: string;
  /// Who the receipt is made out to, and the payment's own reference, each a whole string so a language can order its words.
  /// `business` is the workspace that paid Manut AI (the API's `business`), never the payee: a subscription is always paid
  /// to Manut AI, which the subscription line already names, so the workspace is written as the one billed (CodeRabbit on
  /// #867, where "From" read as if the workspace had been paid).
  billedToLine: (business: string) => string;
  referenceLine: (reference: string) => string;
  /// What a receipt that cannot be opened says, the same for every reason (it does not exist, it is not this person's, the
  /// link is wrong), so the page never confirms that one exists.
  notFoundTitle: string;
  notFoundBody: string;
};

const en: ReceiptStrings = {
  locale: "en-GB",
  practiceMode: "Practice mode. This page uses sample data and no file is made.",
  loading: "Loading the receipt",
  title: "Receipt",
  tagPaid: "Paid",
  tagPending: "Pending",
  tagRefunded: "Refunded",
  tableLabel: "What was paid for",
  domainLine: (domain, years) => `${domain} · ${years === 1 ? "1 year" : `${years} years`}`,
  vatLine: "VAT 7% (included)",
  totalLine: "Total",
  refundedLine: (date) => `Refunded ${date}`,
  paidLine: (when) => `Paid ${when}`,
  approvedBy: (name) => `approved by ${name}`,
  pendingNote: "The payment is still settling. The PDF is ready when it is final.",
  download: "Download PDF",
  noFileInPractice: "Practice mode: there is no file to download here.",
  errorTitle: "Couldn't load this receipt.",
  errorBody: "Check your internet connection and try again.",
  tryAgain: "Try again",
  signInTitle: "Sign in to see this receipt",
  signInBody: "Receipts are not public.",
  signIn: "Sign in",
  subscriptionLine: "Manut AI subscription",
  billedToLine: (business) => `Billed to ${business}`,
  referenceLine: (reference) => `Payment reference: ${reference}`,
  notFoundTitle: "This receipt can't be opened",
  notFoundBody: "It may not exist, or it may belong to a workspace you do not own. Sign in as that workspace's owner to see it.",
};

const TABLES: Record<LinkLocale, ReceiptStrings> = { en, th, ja, ko, zh };

/// The table for `locale`: the person's own language (`linkLocale`), or the one a caller names.
export function receiptStrings(locale: LinkLocale = linkLocale()): ReceiptStrings {
  return TABLES[locale];
}
