/// Stripe connector for the shop's ฿499 subscription (docs/pilot-api.md, "Stripe payment links";
/// docs/decisions/2026-12-02-stripe-subscription-payments.md). Three things live here and nothing else: making one
/// Checkout Session, checking a webhook delivery's Stripe-Signature, and reading a paid Checkout Session out of a
/// verified event. Each is a pure function over an injected fetch and clock, so tests run it against stand-ins, as the
/// LINE connector does. There is no Stripe SDK: one form-encoded request and one HMAC run in workerd as they are.
///
/// Every endpoint, field and rule below is taken from Stripe's own documentation, read on 2 Dec 2026 and cited beside
/// it. Where the docs leave a choice, the code takes the reading that can never count a payment twice.

import { timingSafeEqual } from "../timing-safe";
import type { FetchImpl } from "./types";

/// https://docs.stripe.com/api/checkout/sessions/create ("POST /v1/checkout/sessions").
const CHECKOUT_SESSIONS_URL = "https://api.stripe.com/v1/checkout/sessions";
const CREATE_TIMEOUT_MS = 10_000;

/// https://docs.stripe.com/webhooks, "Preventing replay attacks": Stripe's libraries allow five minutes between the
/// signature's timestamp and now. Stripe signs every retry afresh, so a real delivery is never older than that; a copy
/// of an old one replayed later is.
export const SIGNATURE_TOLERANCE_SECONDS = 300;

/// The Checkout events that can carry a paid session (https://docs.stripe.com/api/checkout/sessions, "Events"):
/// `completed` when the session is done, which for a payment confirmed at once (PromptPay and card, as
/// https://docs.stripe.com/payments/promptpay says: "Payment confirmation timing: Immediate") arrives with
/// `payment_status: "paid"`; and `async_payment_succeeded` when a delayed payment finally succeeds.
const PAID_EVENTS: ReadonlySet<string> = new Set(["checkout.session.completed", "checkout.session.async_payment_succeeded"]);

/// Stripe's object ids: a prefix, then letters, digits and underscores (`cs_test_a1…`, `pi_3M…`, `evt_1N…`).
const CHECKOUT_ID = /^cs_[A-Za-z0-9_]{1,250}$/;
const PAYMENT_INTENT_ID = /^pi_[A-Za-z0-9_]{1,250}$/;
const EVENT_ID = /^evt_[A-Za-z0-9_]{1,250}$/;
/// A Stripe error's `code` (https://docs.stripe.com/error-codes), which the console may show. Anything else in an error
/// answer, its message included, is dropped unread.
const ERROR_CODE = /^[a-z][a-z0-9_]{0,63}$/;
/// A `v1` signature: HMAC-SHA256, written in hex.
const V1_SIGNATURE = /^[0-9a-fA-F]{64}$/;
/// The most `v1` entries one header is read for. Stripe sends one per active signing secret, which is two at most while a
/// secret is being rolled; a bound keeps a hostile header's work bounded too.
const MAX_SIGNATURES = 8;
const MAX_HEADER_LENGTH = 4096;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// What the shop's link asks Stripe for: one line, an amount in satang, and where Stripe sends the owner afterwards.
export type CheckoutRequest = {
  tenant: string;
  amountSatang: number;
  /// What Stripe's page calls the line, which the owner reads.
  productName: string;
  successUrl: string;
  /// https://docs.stripe.com/api/idempotent_requests: a fresh V4 UUID per request, so a request Stripe answered once is
  /// never answered with a second session.
  idempotencyKey: string;
};

/// The parameters of one Checkout Session, form-encoded as Stripe's API takes them
/// (https://docs.stripe.com/api/checkout/sessions/create):
/// - `mode=payment`: a one-off payment, not a subscription in Stripe's own sense;
/// - one line with `price_data` in `thb`, whose `unit_amount` is in satang, since THB has two decimals in Stripe;
/// - `payment_method_types`: PromptPay and card, and nothing Stripe would add on its own;
/// - `metadata[tenant]` on the session, which every Checkout event carries back, and `payment_intent_data[metadata]`
///   (https://docs.stripe.com/metadata, "Set metadata indirectly"), so the payment in Stripe's dashboard names the shop too;
/// - `success_url`, which Stripe's hosted page needs.
/// No `expires_at`: Stripe's default is 24 hours, the longest it allows.
export function checkoutForm(request: CheckoutRequest): URLSearchParams {
  return new URLSearchParams([
    ["mode", "payment"],
    ["line_items[0][quantity]", "1"],
    ["line_items[0][price_data][currency]", "thb"],
    ["line_items[0][price_data][unit_amount]", String(request.amountSatang)],
    ["line_items[0][price_data][product_data][name]", request.productName],
    ["payment_method_types[0]", "promptpay"],
    ["payment_method_types[1]", "card"],
    ["metadata[tenant]", request.tenant],
    ["payment_intent_data[metadata][tenant]", request.tenant],
    ["success_url", request.successUrl],
  ]);
}

/// A Checkout Session as this backend keeps it: Stripe's id, the hosted page's address, the amount and currency Stripe
/// says it will take, and when the session expires (milliseconds).
export type CreatedCheckout = { id: string; url: string; amountSatang: number; currency: string; expiresAtMs: number };

/// What Stripe said to one request for a session:
/// - `created`, with the session, which is exactly what was asked for;
/// - `rejected`: Stripe refused the key (401 or 403), so it is wrong, revoked or of another mode;
/// - `refused`: Stripe refused the request (another 4xx), with its error code when it gave one, such as PromptPay not
///   being turned on for the account;
/// - `unexpected`: Stripe answered with a session that is not the one asked for, which is never handed to an owner;
/// - `unavailable`: no answer, a timeout, a rate limit or a failing Stripe, which a later try may fix.
export type CheckoutOutcome =
  | { outcome: "created"; checkout: CreatedCheckout }
  | { outcome: "rejected" }
  | { outcome: "refused"; code?: string }
  | { outcome: "unexpected" }
  | { outcome: "unavailable" };

/// Makes one Checkout Session. The key travels only in the Authorization header, to Stripe; an error answer is read
/// for its code alone and never logged.
export async function createCheckoutSession(fetchImpl: FetchImpl, secretKey: string, request: CheckoutRequest):
  Promise<CheckoutOutcome> {
  let response: Response;
  try {
    response = await fetchImpl(CHECKOUT_SESSIONS_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${secretKey}`,
        "content-type": "application/x-www-form-urlencoded",
        "idempotency-key": request.idempotencyKey,
      },
      body: checkoutForm(request).toString(),
      signal: AbortSignal.timeout(CREATE_TIMEOUT_MS),
    });
  } catch {
    return { outcome: "unavailable" };
  }
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel().catch(() => undefined);
    return { outcome: "rejected" };
  }
  // A rate limit (429) is Stripe being busy, not a refusal of the request: a later try may pass.
  if (response.status >= 400 && response.status < 500 && response.status !== 429) {
    const answer: unknown = await response.json().catch(() => null);
    const code = isRecord(answer) && isRecord(answer.error) ? answer.error.code : undefined;
    return typeof code === "string" && ERROR_CODE.test(code) ? { outcome: "refused", code } : { outcome: "refused" };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return { outcome: "unavailable" };
  }
  const session: unknown = await response.json().catch(() => null);
  const checkout = isRecord(session) ? createdCheckoutOf(session, request) : null;
  return checkout ? { outcome: "created", checkout } : { outcome: "unexpected" };
}

/// The session Stripe answered, only if it is the one asked for: a payment-mode session for the shop, at the amount and
/// currency asked, with an https page to send the owner to. Its fields are the Checkout Session object's
/// (https://docs.stripe.com/api/checkout/sessions/object): `id`, `url`, `mode`, `amount_total`, `currency`,
/// `expires_at` in seconds, and `metadata`.
function createdCheckoutOf(session: Record<string, unknown>, request: CheckoutRequest): CreatedCheckout | null {
  const { id, url, mode, amount_total: amount, currency, expires_at: expiresAt, metadata } = session;
  if (typeof id !== "string" || !CHECKOUT_ID.test(id) || mode !== "payment") return null;
  if (amount !== request.amountSatang || currency !== "thb") return null;
  if (!isRecord(metadata) || metadata.tenant !== request.tenant) return null;
  if (typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt) || expiresAt <= 0) return null;
  if (typeof url !== "string" || !isHttpsUrl(url)) return null;
  return { id, url, amountSatang: amount, currency, expiresAtMs: expiresAt * 1000 };
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/// How a delivery's Stripe-Signature held up: `valid`; `invalid`, no `v1` signature matches (or the header is not one);
/// `stale`, a signature matches but its timestamp is more than the tolerance away from now, as a replayed copy's is.
export type SignatureCheck = "valid" | "invalid" | "stale";

/// Checks a delivery as https://docs.stripe.com/webhooks, "Verify webhook signatures manually", says:
/// 1. the header is `,`-separated entries of `prefix=value`; `t` is the timestamp in seconds and each `v1` a signature,
///    and every other entry (`v0`, debug metadata, anything new) is ignored, in any order;
/// 2. the signed payload is the timestamp, `.`, and the body exactly as received;
/// 3. the expected signature is HMAC-SHA256 of that payload under the endpoint's signing secret, in hex;
/// 4. it is compared with every `v1` in constant time, and only a match has its timestamp checked against the tolerance.
/// The tolerance is applied both ways, so a timestamp from the future is no better than an old one.
export async function verifyStripeSignature(secret: string, raw: ArrayBuffer, header: string | null, nowMs: number):
  Promise<SignatureCheck> {
  if (!secret || header === null || header.length > MAX_HEADER_LENGTH) return "invalid";
  let timestamp: string | null = null;
  const signatures: string[] = [];
  for (const entry of header.split(",")) {
    const at = entry.indexOf("=");
    if (at <= 0) continue;
    const prefix = entry.slice(0, at).trim();
    const value = entry.slice(at + 1).trim();
    if (prefix === "t") {
      // Two timestamps leave it unclear which one was signed: nothing is taken on trust.
      if (timestamp !== null || !/^\d{1,12}$/.test(value)) return "invalid";
      timestamp = value;
    } else if (prefix === "v1" && V1_SIGNATURE.test(value) && signatures.length < MAX_SIGNATURES) {
      signatures.push(value.toLowerCase());
    }
  }
  if (timestamp === null || signatures.length === 0) return "invalid";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" },
    false, ["sign"]);
  const signedPrefix = new TextEncoder().encode(`${timestamp}.`);
  const payload = new Uint8Array(signedPrefix.byteLength + raw.byteLength);
  payload.set(signedPrefix, 0);
  payload.set(new Uint8Array(raw), signedPrefix.byteLength);
  const expected = hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, payload)));
  // Every candidate is compared in full, so the time taken says nothing about how close a guess came.
  let matched = false;
  for (const signature of signatures) matched = timingSafeEqual(expected, signature) || matched;
  if (!matched) return "invalid";
  const ageSeconds = Math.abs(Math.floor(nowMs / 1000) - Number(timestamp));
  return ageSeconds > SIGNATURE_TOLERANCE_SECONDS ? "stale" : "valid";
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/// A paid Checkout Session out of a verified event: the event and session ids, the PaymentIntent that is the payment,
/// the shop the session's metadata names, and the amount and currency as Stripe says them. The shop's object checks
/// these against the checkout it holds; nothing here decides that the payment counts.
export type PaidCheckout = {
  eventId: string;
  checkoutId: string;
  paymentIntent: string;
  tenant: string;
  amountSatang: number;
  currency: string;
};

/// The paid session an event carries, or null for every event that carries none: another type, a session in another
/// mode, one not paid yet (a delayed payment's `completed` arrives `unpaid` and its `async_payment_succeeded` follows), or
/// one with no shop in its metadata, which another integration on the same Stripe account may send here. The event is
/// `{ id, object: "event", type, data: { object } }` (https://docs.stripe.com/api/events/object), and the session's
/// `payment_status` is `paid`, `unpaid` or `no_payment_required` (https://docs.stripe.com/api/checkout/sessions/object).
export function paidCheckoutOf(event: unknown): PaidCheckout | null {
  if (!isRecord(event) || event.object !== "event" || typeof event.type !== "string" || !PAID_EVENTS.has(event.type)) {
    return null;
  }
  if (typeof event.id !== "string" || !EVENT_ID.test(event.id) || !isRecord(event.data)) return null;
  const session = event.data.object;
  if (!isRecord(session) || session.object !== "checkout.session" || session.mode !== "payment") return null;
  if (session.payment_status !== "paid") return null;
  const { id, payment_intent: paymentIntent, amount_total: amount, currency, metadata } = session;
  if (typeof id !== "string" || !CHECKOUT_ID.test(id)) return null;
  if (typeof paymentIntent !== "string" || !PAYMENT_INTENT_ID.test(paymentIntent)) return null;
  if (!isRecord(metadata) || typeof metadata.tenant !== "string" || metadata.tenant.length === 0) return null;
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0) return null;
  if (typeof currency !== "string" || !/^[a-z]{3}$/.test(currency)) return null;
  return { eventId: event.id, checkoutId: id, paymentIntent, tenant: metadata.tenant, amountSatang: amount, currency };
}
