/// Stripe payment links for the shop's ฿499 subscription (docs/pilot-api.md, "Stripe payment links";
/// docs/decisions/2026-12-02-stripe-subscription-payments.md). Behind the `stripePayments` switch, off in every
/// environment until the owner turns it on.
///
/// - An operator makes a link for one shop: one Stripe Checkout Session for ฿499 by PromptPay or card. The shop's object
///   keeps the checkout before the link is answered. Making a link sends nothing to anyone: the operator, or Buddy, hands
///   it to the owner, who pays on Stripe's own page.
/// - Stripe's webhook says when a session was paid. Its signature is checked against the raw body before a byte of it is
///   read, and the shop's object records the payment as a subscription payment exactly once, only for a checkout it holds,
///   at that checkout's amount and currency (pilot-store.ts). The pilot gate then counts it as it counts a slip.
///
/// The operator's slip form (pilot.ts) stays as it was, the fallback. Nothing here moves money: there is no refund and no
/// charge Manut AI starts. One built later is an owner's approval through packages/approval-core, and the owner's call.

import { readBodyBytes, readJsonBody } from "./body";
import { isValidTenant } from "./companies";
import { createCheckoutSession, paidCheckoutOf, verifyStripeSignature, type CheckoutOutcome } from "./connectors/stripe";
import type { FeatureFlags } from "./index";
import { noShop, operatorIdentity, originOf, pilotWrite, readShop, type PilotEnv } from "./pilot";
import { SUBSCRIPTION_PRICE_SATANG } from "./pilot-gate";
import type { SubscriptionCheckout } from "./pilot-store";

/// Stripe's webhook: one endpoint for every shop, since each event names its shop in the session's metadata.
export const STRIPE_WEBHOOK = "/v1/inbound/stripe";
const CHECKOUTS = "/v1/admin/pilot/subscription-checkouts";
const MAX_BODY_BYTES = 256 * 1024;
/// What Stripe's page calls the one line the owner pays for.
const PRODUCT_NAME = "Manut AI subscription";
/// Where Stripe sends the owner once they have paid: a page of the web app that thanks them (apps/web/src/paid/).
const PAID_PAGE = "/paid";
/// A shop's tenant, as `newShopTenant` in pilot.ts makes every one. A session whose metadata names anything else is not
/// one of this backend's, and wakes no object.
const SHOP_TENANT = /^pilot:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type StripeEnv = PilotEnv & {
  /// Stripe's secret API key (`wrangler secret put STRIPE_SECRET_KEY`), test mode first. Never in config, a log or a URL;
  /// it travels only in the Authorization header to api.stripe.com. Unset, making a link answers 503 not_configured.
  STRIPE_SECRET_KEY?: string;
  /// The webhook endpoint's signing secret (`wrangler secret put STRIPE_WEBHOOK_SECRET`), from the endpoint made in
  /// Stripe's dashboard for this Worker. Unset, every delivery answers 503 and Stripe tries again later.
  STRIPE_WEBHOOK_SECRET?: string;
};

type StripeFlags = () => Promise<Pick<FeatureFlags, "stripePayments">>;

/// What the console gets for a link it made: Stripe's hosted page for the owner, and what it asks for until when.
export type CheckoutLink = {
  checkoutId: string;
  tenant: string;
  url: string;
  amountSatang: number;
  currency: string;
  createdAt: string;
  expiresAt: string;
};

const decoder = new TextDecoder();

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function empty(status: number): Response {
  return new Response(null, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function disabled(): Response {
  return json({ error: "feature_disabled", feature: "stripePayments" }, 403);
}

/// Entry point from the Worker, after the ingress rate gate and the admin gate. Answers null for any other path.
export async function stripePaymentsRoute(request: Request, url: URL, env: StripeEnv, ctx: ExecutionContext,
  flags: StripeFlags): Promise<Response | null> {
  if (url.pathname === STRIPE_WEBHOOK && request.method === "POST") return receiveStripeWebhook(request, env, flags);
  if (url.pathname === CHECKOUTS && request.method === "POST") return createSubscriptionCheckout(request, env, ctx, flags);
  return null;
}

// ---------------------------------------------------------------------------
// The operator's link (behind the admin gate: Access audience, operator bearer, and an exact ADMIN_METHODS entry, all
// checked before this runs)
// ---------------------------------------------------------------------------

/// `POST /v1/admin/pilot/subscription-checkouts` with exactly `{ tenant }`: one Stripe Checkout Session for the shop's
/// subscription, at the gate's price. The price, the currency and what the owner pays for are this backend's, never the
/// request's. Order matters: the switch first, so nothing is read or asked while it is off; Stripe is asked only for a
/// shop that exists; and the checkout is kept in the shop's object before its link is answered, so a payment can never
/// arrive for a checkout this backend does not hold. When keeping it fails, no link is answered: the session Stripe made
/// expires unseen, since nobody has its address.
async function createSubscriptionCheckout(request: Request, env: StripeEnv, ctx: ExecutionContext, flags: StripeFlags):
  Promise<Response> {
  if (!(await flags()).stripePayments) return disabled();
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body)) return json({ error: "invalid_request" }, 400);
  if (!isValidTenant(body.tenant)) return json({ error: "tenant_required" }, 400);
  if (Object.keys(body).length !== 1) return json({ error: "invalid_request" }, 400);
  const secretKey = env.STRIPE_SECRET_KEY;
  if (!secretKey) return json({ error: "not_configured", setting: "STRIPE_SECRET_KEY" }, 503);
  const origin = originOf(env.WEB_ORIGIN);
  if (!origin) return json({ error: "not_configured", setting: "WEB_ORIGIN" }, 503);
  const shop = await readShop(env, body.tenant);
  if (!shop) return noShop(env, body.tenant);

  const created = await createCheckoutSession(fetch, secretKey, {
    tenant: shop.tenant,
    amountSatang: SUBSCRIPTION_PRICE_SATANG,
    productName: PRODUCT_NAME,
    successUrl: `${origin}${PAID_PAGE}`,
    idempotencyKey: crypto.randomUUID(),
  });
  if (created.outcome !== "created") return stripeFailure(created);
  const { checkout } = created;
  const expiresAt = new Date(checkout.expiresAtMs).toISOString();
  const kept = await pilotWrite(env, shop.tenant, "/pilot/subscription-checkouts", {
    checkoutId: checkout.id,
    amountSatang: checkout.amountSatang,
    currency: checkout.currency,
    expiresAt,
    actor: { kind: "operator", email: await operatorIdentity(ctx) },
  }).catch(() => null);
  if (!kept?.ok) {
    await kept?.body?.cancel();
    return json({ error: "checkout_unavailable" }, 503);
  }
  const { checkout: stored } = (await kept.json()) as { checkout: SubscriptionCheckout };
  const link: CheckoutLink = {
    checkoutId: stored.id,
    tenant: stored.tenant,
    url: checkout.url,
    amountSatang: stored.amountSatang,
    currency: stored.currency,
    createdAt: stored.createdAt,
    expiresAt: stored.expiresAt,
  };
  return json(link);
}

/// What the console hears when Stripe made no usable session. None of it names the key, and Stripe's own message is
/// never passed on: only its error code, which says what to change (PromptPay not turned on for the account, say).
function stripeFailure(created: Exclude<CheckoutOutcome, { outcome: "created" }>): Response {
  switch (created.outcome) {
    case "rejected":
      return json({ error: "stripe_key_rejected" }, 502);
    case "refused":
      return json({ error: "stripe_refused", ...(created.code ? { stripeCode: created.code } : {}) }, 502);
    case "unexpected":
      return json({ error: "stripe_unexpected" }, 502);
    case "unavailable":
      return json({ error: "stripe_unavailable" }, 503);
  }
}

// ---------------------------------------------------------------------------
// Stripe's webhook
// ---------------------------------------------------------------------------

/// `POST /v1/inbound/stripe`. Public, because Stripe holds no session: the endpoint's signing secret is the credential.
/// Answers carry no body. In order:
/// - the ingress limit already counted it (index.ts), before any object woke;
/// - a closed switch answers an empty 404, what a path that does not exist answers, and reads nothing. Stripe retries a
///   delivery that is not answered 2xx for days, so a payment made just before the switch went off counts once it is on;
/// - no signing secret answers 503, so Stripe tries again once it is set;
/// - the signature is checked over the raw body before the body is parsed: a bad, missing or stale one answers 401;
/// - a signed event that carries no paid session of a shop's answers 200 and records nothing (another integration on the
///   same Stripe account, another type of event, a session not paid yet);
/// - a paid one goes to the shop's object, which records it once or refuses it into the shop's log, and either way it
///   answers 200, since a retry cannot change a signed event. Only a failure a retry can fix answers 503.
async function receiveStripeWebhook(request: Request, env: StripeEnv, flags: StripeFlags): Promise<Response> {
  if (!(await flags()).stripePayments) return empty(404);
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return empty(503);
  const length = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) return empty(413);
  const body = await readBodyBytes(request, MAX_BODY_BYTES);
  if (!body.ok) return empty(body.status);
  const checked = await verifyStripeSignature(secret, body.value, request.headers.get("stripe-signature"), Date.now());
  if (checked !== "valid") return empty(401);

  let event: unknown;
  try {
    event = JSON.parse(decoder.decode(body.value));
  } catch {
    return empty(200);
  }
  const paid = paidCheckoutOf(event);
  if (!paid || !SHOP_TENANT.test(paid.tenant)) return empty(200);
  const recorded = await pilotWrite(env, paid.tenant, "/pilot/stripe-payments", {
    checkoutId: paid.checkoutId,
    paymentIntent: paid.paymentIntent,
    amountSatang: paid.amountSatang,
    currency: paid.currency,
  }).catch(() => null);
  if (!recorded) {
    console.error("stripe payment not recorded", "shop_unavailable", paid.eventId);
    return empty(503);
  }
  await recorded.body?.cancel();
  // A shop that is gone has nothing to record a payment on, and a retry cannot bring it back.
  if (recorded.ok || recorded.status === 404) return empty(200);
  console.error("stripe payment not recorded", `shop_answered_${recorded.status}`, paid.eventId);
  return empty(recorded.status >= 500 ? 503 : 500);
}
