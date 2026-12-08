/// The receipts the practice pages show (item 331, docs/design/redesign/flows/weblinks.md, "A payment's receipt page").
///
/// This is the practice page's data. A live environment reads a receipt from the API instead (receipt/live.ts, item 331j),
/// for the one payment a receipt exists for there: the workspace's subscription. The one-origin Worker's rules for a path that
/// carries a token (no-store, no other origin; apps/api/scripts/one-origin-contract.mjs) already cover `/receipt/`.

export type ReceiptStatus = "paid" | "pending" | "refunded";

export type ReceiptView = {
  status: ReceiptStatus;
  /// What was bought: a domain for some years, the one purchase a receipt exists for so far. A name is never translated.
  domain: string;
  years: number;
  /// The price in whole satang, VAT included, as a Thai shop's prices are. Never a float.
  totalSatang: number;
  /// When it settled, and who approved it. Null while the payment is pending.
  paidAt: string | null;
  approvedBy: string | null;
  /// When it was refunded, for a refunded receipt.
  refundedAt: string | null;
  /// Only on a live receipt (receipt/live.ts): the receipt is for the workspace's subscription, not a domain, and says who was
  /// paid and its own reference. No PDF is made for it, so the page offers no download.
  live?: { business: string; reference: string };
};

/// What a visitor is shown: the receipt; in practice only a sign-in, which is all a visitor with no right to a receipt may see (a
/// missing receipt looks the same, so the page confirms nothing); and live, one "not found" for every refusal, which also
/// leads to the sign-in.
export type ReceiptOutcome = { kind: "receipt"; receipt: ReceiptView } | { kind: "signIn" } | { kind: "notFound" };

/// The practice links, one for each state the flow draws. `loading` never answers and `error` always fails, as the other
/// pages' practice links do, so each state is there to open. `refundedNextYear` is the one the flow does not draw and the Home
/// page does not list: a refund after New Year, which is the only receipt whose refund line has to say its year, so the page's
/// rule for that (in the shop's calendar, in every language) has a receipt to be tested on.
export const DEMO_RECEIPT_TOKENS = {
  paid: "demo-receipt",
  pending: "demo-receipt-pending",
  refunded: "demo-receipt-refunded",
  refundedNextYear: "demo-receipt-refunded-next-year",
  signedOut: "demo-receipt-signed-out",
  error: "demo-receipt-error",
  loading: "demo-receipt-loading",
} as const;

const DOMAIN = { domain: "baandang.co", years: 1, totalSatang: 34900 };

const PAID: ReceiptView = {
  status: "paid",
  ...DOMAIN,
  paidAt: "2026-12-04T07:05:00Z",
  approvedBy: "Fon",
  refundedAt: null,
};

/// A map, not an object, so a token such as `constructor` is not found among an object's own inherited names.
const RECEIPTS = new Map<string, ReceiptView>([
  [DEMO_RECEIPT_TOKENS.paid, PAID],
  [DEMO_RECEIPT_TOKENS.pending, { ...PAID, status: "pending", paidAt: null }],
  [DEMO_RECEIPT_TOKENS.refunded, { ...PAID, status: "refunded", refundedAt: "2026-12-05T03:10:00Z" }],
  [DEMO_RECEIPT_TOKENS.refundedNextYear, { ...PAID, status: "refunded", refundedAt: "2027-01-03T03:10:00Z" }],
]);

/// The practice answer for a link: a receipt for a known demo link and the sign-in for anything else, so a link that does
/// not exist answers exactly as one the visitor may not see does.
export function loadDemoReceipt(token: string): Promise<ReceiptOutcome> {
  if (token === DEMO_RECEIPT_TOKENS.loading) return new Promise(() => undefined);
  if (token === DEMO_RECEIPT_TOKENS.error) return Promise.reject(new Error("The practice receipt cannot be reached."));
  const receipt = RECEIPTS.get(token);
  return Promise.resolve(receipt ? { kind: "receipt", receipt } : { kind: "signIn" });
}
