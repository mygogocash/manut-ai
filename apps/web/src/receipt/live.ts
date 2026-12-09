import { MAX_SPLIT_SATANG } from "@manut/format";
import type { PilotApi } from "../api";
import type { ReceiptOutcome, ReceiptView } from "./demo";

/// A live receipt's read (item 331j, docs/decisions/331j-receipt-live.md): `GET /v1/web/receipt?token=`, which answers a
/// receipt to the owner of the workspace it belongs to and one 404 `receipt_not_found` to everyone else and every wrong link,
/// so the page says "not found" for all of them and never whether the receipt exists.
///
/// An answer is one of three things, and they are kept apart: the receipt, not found, or an error (a throw), which the page
/// shows as "could not be read" with a way to try again. A failed request is never shown as not found, and a 200 whose body is
/// not exactly a receipt is an error too, never a half-drawn card. Money is whole satang: an amount that is not a safe
/// integer, or a currency other than baht, is an error.

/// The longest a business name or a reference is read to be, in UTF-16 units. The API's own are shorter; anything longer is not a
/// receipt of this app's.
const MAX_TEXT = 256;

function text(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_TEXT;
}

function receiptOf(body: unknown): ReceiptView | null {
  if (body === null || typeof body !== "object") return null;
  const read = (body as { receipt?: unknown }).receipt;
  if (read === null || typeof read !== "object") return null;
  const r = read as Record<string, unknown>;
  if (r.item !== "subscription" || r.currency !== "thb" || !text(r.business) || !text(r.reference) || !text(r.paidAt)) return null;
  // A paid card splits its total for the VAT line (`splitVat`), which takes only a whole total from 1 satang to
  // MAX_SPLIT_SATANG and throws otherwise. An amount outside that range is refused here, as a read that failed, so it never
  // reaches the drawing and takes the page down with it (CodeRabbit on #867).
  if (typeof r.amountSatang !== "number" || !Number.isSafeInteger(r.amountSatang)) return null;
  if (r.amountSatang < 1 || r.amountSatang > MAX_SPLIT_SATANG) return null;
  if (Number.isNaN(Date.parse(r.paidAt))) return null;
  return {
    status: "paid",
    domain: "",
    years: 0,
    totalSatang: r.amountSatang,
    paidAt: r.paidAt,
    approvedBy: null,
    refundedAt: null,
    live: { business: r.business, reference: r.reference },
  };
}

/// A token's exact shape, the API's (receipt.ts): 32 hex for the workspace, a dot, and the payment's 26-character id, 59 in all.
/// A link of any other shape is not looked up: it is not found, and no request carries it.
export const RECEIPT_TOKEN = /^[0-9a-f]{32}\.sub-[0-9a-z]{9}-[0-9a-z]{3}-[0-9a-f]{8}$/;

export async function loadLiveReceipt(api: PilotApi, token: string): Promise<ReceiptOutcome> {
  if (!RECEIPT_TOKEN.test(token)) return { kind: "notFound" };
  const answer = await api.webReceipt(token);
  // Only the API's own refusal is "not found". Any other 404 (an older API with no such route, a proxy) is a read that failed.
  if (answer.status === 404 && (answer.body as { error?: unknown } | null)?.error === "receipt_not_found") return { kind: "notFound" };
  if (answer.status !== 200) throw new Error(`The receipt could not be read (${answer.status}).`);
  const receipt = receiptOf(answer.body);
  if (!receipt) throw new Error("The receipt's answer was not a receipt.");
  return { kind: "receipt", receipt };
}
