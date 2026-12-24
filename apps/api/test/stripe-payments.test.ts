import { createExecutionContext, env, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/index";
import type { AuditEntry } from "../src/audit-log";
import {
  checkoutForm,
  createCheckoutSession,
  paidCheckoutOf,
  SIGNATURE_TOLERANCE_SECONDS,
  verifyStripeSignature,
  type CheckoutRequest,
} from "../src/connectors/stripe";
import { SUBSCRIPTION_PRICE_SATANG, type PilotGate } from "../src/pilot-gate";
import type { PilotShopRecord, SubscriptionCheckout, SubscriptionPayment } from "../src/pilot-store";
import type { CheckoutLink } from "../src/stripe-payments";
import { tenantExport } from "../src/tenant-data";

// Stripe payment links for the shop's ฿499 subscription (docs/pilot-api.md, "Stripe payment links";
// docs/decisions/2026-12-02-stripe-subscription-payments.md): first the connector's three pure parts against Stripe's
// documented shapes, then the operator's route and Stripe's webhook through the real Worker and objects.
//
// Stripe is a stand-in on the global fetch: nothing leaves the test. The key and the signing secret below are made up,
// and deliberately not shaped like Stripe's own (`sk_…`, `whsec_…`), so no scanner takes them for real ones.

const API_KEY = "fixture-stripe-api-key-not-real-0001";
const SIGNING_SECRET = "fixture-stripe-signing-secret-not-real";
const STRIPE_API = "https://api.stripe.com/v1/checkout/sessions";

const bindings = env as unknown as Env;
const OPERATOR = { authorization: "Bearer test-key", "content-type": "application/json" };
const EMAIL = "ops@manut.test";
const DAY_MS = 24 * 60 * 60 * 1000;
const BOT = `U${"d".repeat(32)}`;

/// The switch on (its default, as an environment that sets STRIPE_PAYMENTS has it), with both secrets.
const ON: Env = { ...bindings, STRIPE_PAYMENTS: "1", STRIPE_SECRET_KEY: API_KEY, STRIPE_WEBHOOK_SECRET: SIGNING_SECRET };
/// The switch off, as every environment has it, with both secrets set all the same.
const OFF: Env = { ...bindings, STRIPE_SECRET_KEY: API_KEY, STRIPE_WEBHOOK_SECRET: SIGNING_SECRET };

/// `ON` without one of its settings, as an environment that never set it.
function onWithout(setting: "STRIPE_SECRET_KEY" | "STRIPE_WEBHOOK_SECRET" | "WEB_ORIGIN"): Env {
  const target: Env = { ...ON };
  delete target[setting];
  return target;
}

const encode = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const uid = () => crypto.randomUUID().replaceAll("-", "");

/// A signature as Stripe makes one (https://docs.stripe.com/webhooks, "Verify webhook signatures manually"): HMAC-SHA256
/// of `timestamp.body` under the endpoint's secret, in hex.
async function signed(payload: string, timestamp = Math.floor(Date.now() / 1000), secret = SIGNING_SECRET) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" },
    false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${payload}`));
  return [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function header(payload: string, timestamp = Math.floor(Date.now() / 1000), secret = SIGNING_SECRET) {
  return `t=${timestamp},v1=${await signed(payload, timestamp, secret)}`;
}

// ---------------------------------------------------------------------------
// The connector
// ---------------------------------------------------------------------------

describe("Stripe's signature, checked as Stripe's docs say", () => {
  // A vector made outside this code, with Node's own crypto: createHmac("sha256", secret).update(`${t}.${payload}`)
  // .digest("hex"). It holds the encoding (hex, not base64) and the signed payload's shape, not only agreement with the
  // test's own helper above.
  const VECTOR_TIME = 1796169600; // 2026-12-02T00:00:00Z
  const VECTOR_PAYLOAD = '{"id":"evt_fixture_vector","object":"event","type":"checkout.session.completed"}';
  const VECTOR_V1 = "c6935b200c52b01bd923634785647c20c810ad429cc8b9ede03f5291bda2cabc";
  const at = (seconds: number) => seconds * 1000;

  it("accepts the signature of the exact body at its own time, and within the tolerance either side", async () => {
    const body = encode(VECTOR_PAYLOAD);
    expect(SIGNATURE_TOLERANCE_SECONDS).toBe(300);
    expect(await verifyStripeSignature(SIGNING_SECRET, body, `t=${VECTOR_TIME},v1=${VECTOR_V1}`, at(VECTOR_TIME)))
      .toBe("valid");
    expect(await signed(VECTOR_PAYLOAD, VECTOR_TIME)).toBe(VECTOR_V1);
    for (const now of [VECTOR_TIME + 300, VECTOR_TIME - 300]) {
      expect(await verifyStripeSignature(SIGNING_SECRET, body, `t=${VECTOR_TIME},v1=${VECTOR_V1}`, at(now))).toBe("valid");
    }
  });

  it("calls a matching signature stale once its time is more than five minutes off, a replay's or one from the future",
    async () => {
      const body = encode(VECTOR_PAYLOAD);
      for (const now of [VECTOR_TIME + 301, VECTOR_TIME + 86_400, VECTOR_TIME - 301]) {
        expect(await verifyStripeSignature(SIGNING_SECRET, body, `t=${VECTOR_TIME},v1=${VECTOR_V1}`, at(now)))
          .toBe("stale");
      }
      // A signature that does not match is invalid whatever its time: staleness is only judged for a real one.
      expect(await verifyStripeSignature(SIGNING_SECRET, body, `t=${VECTOR_TIME},v1=${"0".repeat(64)}`,
        at(VECTOR_TIME + 86_400))).toBe("invalid");
    });

  it("refuses another secret, a changed byte, another timestamp, and a header that is not one", async () => {
    const body = encode(VECTOR_PAYLOAD);
    const now = at(VECTOR_TIME);
    const good = `t=${VECTOR_TIME},v1=${VECTOR_V1}`;
    expect(await verifyStripeSignature("fixture-another-signing-secret", body, good, now)).toBe("invalid");
    expect(await verifyStripeSignature(SIGNING_SECRET, encode(`${VECTOR_PAYLOAD} `), good, now)).toBe("invalid");
    expect(await verifyStripeSignature(SIGNING_SECRET, encode(VECTOR_PAYLOAD.replace("completed", "expired")), good, now))
      .toBe("invalid");
    // The timestamp is signed: moving it to now makes the signature wrong, not fresh.
    expect(await verifyStripeSignature(SIGNING_SECRET, body, `t=${VECTOR_TIME + 600},v1=${VECTOR_V1}`,
      at(VECTOR_TIME + 600))).toBe("invalid");
    for (const bad of [
      null, "", `v1=${VECTOR_V1}`, `t=${VECTOR_TIME}`, `t=${VECTOR_TIME},v0=${VECTOR_V1}`,
      `t=${VECTOR_TIME},t=${VECTOR_TIME},v1=${VECTOR_V1}`, `t=${VECTOR_TIME}.5,v1=${VECTOR_V1}`, `t=-1,v1=${VECTOR_V1}`,
      `t=${VECTOR_TIME},v1=${VECTOR_V1.slice(1)}`, `t=${VECTOR_TIME},v1=${VECTOR_V1}00`,
      `t=${VECTOR_TIME},v1=${btoa(VECTOR_V1)}`, `t=${VECTOR_TIME};v1=${VECTOR_V1}`,
      `t=${VECTOR_TIME},${"x=y,".repeat(1100)}v1=${VECTOR_V1}`,
    ]) {
      expect(await verifyStripeSignature(SIGNING_SECRET, body, bad, now)).toBe("invalid");
    }
    expect(await verifyStripeSignature("", body, good, now)).toBe("invalid");
  });

  it("finds a match among several v1 signatures in any order, ignoring v0 and entries it does not know", async () => {
    const body = encode(VECTOR_PAYLOAD);
    const now = at(VECTOR_TIME);
    const other = "f".repeat(64);
    for (const good of [
      `t=${VECTOR_TIME},v1=${other},v1=${VECTOR_V1}`,
      `v1=${VECTOR_V1},t=${VECTOR_TIME},v0=${other}`,
      `t=${VECTOR_TIME}, v1=${VECTOR_V1}, scheme=new`,
      `t=${VECTOR_TIME},v1=${VECTOR_V1.toUpperCase()}`,
    ]) {
      expect(await verifyStripeSignature(SIGNING_SECRET, body, good, now)).toBe("valid");
    }
  });
});

describe("the Checkout Session the connector asks for", () => {
  const request: CheckoutRequest = { tenant: "pilot:fixture-shop", amountSatang: 49900, productName: "Manut AI subscription",
    successUrl: "https://web.manut.test/paid", idempotencyKey: "4e7a0a43-9d1b-4f0e-8a51-1c5a3f7b2d10" };

  function session(overrides: Record<string, unknown> = {}) {
    return { id: `cs_test_${uid()}`, object: "checkout.session", mode: "payment", amount_total: 49900, currency: "thb",
      metadata: { tenant: "pilot:fixture-shop" }, expires_at: 1796256000, url: "https://checkout.stripe.com/c/pay/cs_test_x",
      payment_status: "unpaid", payment_intent: null, ...overrides };
  }

  function answering(response: () => Response) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      return response();
    }) as typeof fetch;
    return { fetchImpl, calls };
  }

  it("is one line in THB satang, paid by PromptPay or card, naming the shop, form-encoded as Stripe takes it", () => {
    expect([...checkoutForm(request)]).toEqual([
      ["mode", "payment"],
      ["line_items[0][quantity]", "1"],
      ["line_items[0][price_data][currency]", "thb"],
      ["line_items[0][price_data][unit_amount]", "49900"],
      ["line_items[0][price_data][product_data][name]", "Manut AI subscription"],
      ["payment_method_types[0]", "promptpay"],
      ["payment_method_types[1]", "card"],
      ["metadata[tenant]", "pilot:fixture-shop"],
      ["payment_intent_data[metadata][tenant]", "pilot:fixture-shop"],
      ["success_url", "https://web.manut.test/paid"],
    ]);
  });

  it("sends the key only in the Authorization header, with an idempotency key, and keeps the session it asked for",
    async () => {
      const made = session();
      const stripe = answering(() => Response.json(made));
      expect(await createCheckoutSession(stripe.fetchImpl, API_KEY, request)).toEqual({ outcome: "created",
        checkout: { id: made.id, url: made.url, amountSatang: 49900, currency: "thb", expiresAtMs: 1796256000 * 1000 } });
      expect(stripe.calls).toHaveLength(1);
      const [{ url, init }] = stripe.calls as [{ url: string; init: RequestInit }];
      expect(url).toBe(STRIPE_API);
      expect(url).not.toContain(API_KEY);
      expect(init.method).toBe("POST");
      expect(Object.fromEntries(new Headers(init.headers).entries())).toEqual({
        authorization: `Bearer ${API_KEY}`,
        "content-type": "application/x-www-form-urlencoded",
        "idempotency-key": request.idempotencyKey,
      });
      expect(String(init.body)).toBe(checkoutForm(request).toString());
      expect(String(init.body)).not.toContain(API_KEY);
      expect(init.signal).toBeInstanceOf(AbortSignal);
    });

  it("never hands on a session other than the one asked for", async () => {
    for (const changed of [
      { amount_total: 50000 }, { amount_total: 499 }, { currency: "usd" }, { currency: "THB" }, { mode: "subscription" },
      { metadata: { tenant: "pilot:another-shop" } }, { metadata: null }, { id: "pi_123" }, { id: 7 },
      { url: "http://checkout.stripe.com/c/pay/x" }, { url: "not a url" }, { url: null }, { expires_at: 1.5 },
      { expires_at: "1796256000" }, { expires_at: 0 },
    ]) {
      const stripe = answering(() => Response.json(session(changed)));
      expect(await createCheckoutSession(stripe.fetchImpl, API_KEY, request)).toEqual({ outcome: "unexpected" });
    }
    const notJson = answering(() => new Response("<html>", { status: 200 }));
    expect(await createCheckoutSession(notJson.fetchImpl, API_KEY, request)).toEqual({ outcome: "unexpected" });
  });

  it("tells a refused key, a refused request, and a Stripe that cannot answer apart, passing on only an error code",
    async () => {
      const outcome = async (response: () => Response) =>
        createCheckoutSession(answering(response).fetchImpl, API_KEY, request);
      const error = (status: number, code: unknown) => () => Response.json({ error: { type: "invalid_request_error", code,
        message: `Message that may name ${API_KEY}` } }, { status });
      expect(await outcome(error(401, undefined))).toEqual({ outcome: "rejected" });
      expect(await outcome(error(403, undefined))).toEqual({ outcome: "rejected" });
      expect(await outcome(error(400, "amount_too_small"))).toEqual({ outcome: "refused", code: "amount_too_small" });
      expect(await outcome(error(400, "Not A Code!"))).toEqual({ outcome: "refused" });
      expect(await outcome(error(404, 7))).toEqual({ outcome: "refused" });
      expect(await outcome(() => new Response("bad", { status: 400 }))).toEqual({ outcome: "refused" });
      expect(await outcome(error(429, "rate_limit"))).toEqual({ outcome: "unavailable" });
      expect(await outcome(() => new Response("down", { status: 500 }))).toEqual({ outcome: "unavailable" });
      expect(await outcome(() => new Response("down", { status: 503 }))).toEqual({ outcome: "unavailable" });
      const failing = (async () => { throw new TypeError("network"); }) as typeof fetch;
      expect(await createCheckoutSession(failing, API_KEY, request)).toEqual({ outcome: "unavailable" });
    });
});

describe("a paid Checkout Session out of an event", () => {
  const paid = { id: "cs_test_a1", object: "checkout.session", mode: "payment", payment_status: "paid",
    payment_intent: "pi_3Mfixture", amount_total: 49900, currency: "thb", metadata: { tenant: "pilot:fixture-shop" } };
  const event = (type: string, object: Record<string, unknown> = paid, extra: Record<string, unknown> = {}) =>
    ({ id: "evt_1Nfixture", object: "event", type, data: { object }, ...extra });

  it("reads completed and async_payment_succeeded, paid, as the payment Stripe took", () => {
    const read = { eventId: "evt_1Nfixture", checkoutId: "cs_test_a1", paymentIntent: "pi_3Mfixture",
      tenant: "pilot:fixture-shop", amountSatang: 49900, currency: "thb" };
    expect(paidCheckoutOf(event("checkout.session.completed"))).toEqual(read);
    expect(paidCheckoutOf(event("checkout.session.async_payment_succeeded"))).toEqual(read);
  });

  it("reads nothing from any other event, a session not paid yet, or one that is not a shop's payment", () => {
    for (const type of ["checkout.session.async_payment_failed", "checkout.session.expired", "payment_intent.succeeded",
      "charge.refunded", "checkout.session.Completed"]) {
      expect(paidCheckoutOf(event(type))).toBeNull();
    }
    for (const changed of [
      { payment_status: "unpaid" }, { payment_status: "no_payment_required" }, { mode: "subscription" },
      { mode: "setup" }, { object: "payment_intent" }, { id: "evt_x" }, { payment_intent: null },
      { payment_intent: { id: "pi_3Mfixture" } }, { metadata: {} }, { metadata: { tenant: "" } }, { metadata: null },
      { amount_total: 499.5 }, { amount_total: "49900" }, { amount_total: -1 }, { currency: "THB" }, { currency: null },
    ]) {
      expect(paidCheckoutOf(event("checkout.session.completed", { ...paid, ...changed }))).toBeNull();
    }
    for (const notEvent of [null, [], "event", { ...event("checkout.session.completed"), object: "list" },
      { ...event("checkout.session.completed"), id: "cs_test_a1" }, { ...event("checkout.session.completed"), data: [] }]) {
      expect(paidCheckoutOf(notEvent)).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------
// The routes, through the real Worker and objects
// ---------------------------------------------------------------------------

type StripeCall = { url: string; headers: Headers; form: URLSearchParams };
let stripeCalls: StripeCall[] = [];
/// What the stand-in Stripe answers to the next request for a session; by default, the session asked for.
let stripeAnswer: (form: URLSearchParams) => Response;
const sessionFor = (form: URLSearchParams, overrides: Record<string, unknown> = {}) => {
  const id = `cs_test_${uid()}`;
  return { id, object: "checkout.session", mode: "payment", payment_status: "unpaid", payment_intent: null,
    amount_total: Number(form.get("line_items[0][price_data][unit_amount]")),
    currency: form.get("line_items[0][price_data][currency]"), metadata: { tenant: form.get("metadata[tenant]") },
    expires_at: Math.floor(Date.now() / 1000) + 24 * 60 * 60, url: `https://checkout.stripe.com/c/pay/${id}`,
    ...overrides };
};
let logged: unknown[][] = [];

beforeEach(() => {
  stripeCalls = [];
  logged = [];
  stripeAnswer = (form) => Response.json(sessionFor(form));
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url !== STRIPE_API) throw new Error(`unexpected outbound fetch to ${request.url}`);
    const form = new URLSearchParams(new TextDecoder().decode(await request.arrayBuffer()));
    stripeCalls.push({ url: request.url, headers: request.headers, form });
    return stripeAnswer(form);
  });
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logged.push(args); });
  }
});

afterEach(() => {
  // Neither secret is ever written to a log, whatever a test did.
  const said = JSON.stringify(logged);
  expect(said).not.toContain(API_KEY);
  expect(said).not.toContain(SIGNING_SECRET);
  vi.restoreAllMocks();
});

function sourceIp(): string {
  return `2001:db8:${uid().slice(0, 8).match(/.{4}/g)!.join(":")}::1`;
}

async function admin<T = Record<string, unknown>>(method: string, path: string, body?: unknown, target: Env = bindings) {
  const context = createExecutionContext();
  Object.defineProperty(context, "access", { value: { aud: bindings.ADMIN_ACCESS_AUD,
    getIdentity: async () => ({ email: EMAIL }) }, configurable: true });
  const response = await worker.fetch(new Request(`https://api.manut.test${path}`, {
    method, headers: OPERATOR, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), target, context);
  await waitOnExecutionContext(context);
  const text = await response.text();
  // No answer to the operator ever carries either secret.
  expect(text).not.toContain(API_KEY);
  expect(text).not.toContain(SIGNING_SECRET);
  return { status: response.status, body: JSON.parse(text) as T };
}

async function newShop(name: string): Promise<string> {
  const created = await admin<{ tenant: string }>("POST", "/v1/admin/pilot/shops", { name, ownerName: "Khun Fon" });
  expect(created.status).toBe(200);
  return created.body.tenant;
}

async function makeLink(tenant: string, target: Env = ON) {
  return admin<CheckoutLink & { error?: string }>("POST", "/v1/admin/pilot/subscription-checkouts", { tenant }, target);
}

async function linkFor(tenant: string): Promise<CheckoutLink> {
  const made = await makeLink(tenant);
  expect(made.status).toBe(200);
  return made.body;
}

type Exported = { subscriptionPayments: SubscriptionPayment[]; subscriptionCheckouts: SubscriptionCheckout[];
  shop: PilotShopRecord };

async function records(tenant: string): Promise<Exported> {
  const exportedRes = await tenantExport(bindings, tenant);
  expect(exportedRes.status).toBe(200);
  return ((await exportedRes.json()) as { pilot: Exported }).pilot;
}

async function trail(tenant: string) {
  const page = await admin<{ entries: AuditEntry[] }>("GET", `/v1/admin/audit?tenant=${encodeURIComponent(tenant)}&limit=200`);
  expect(page.status).toBe(200);
  return page.body.entries.reverse().map(({ id: _id, at: _at, ...said }) => said);
}

/// One delivery to Stripe's webhook, from an address of its own, as Stripe sends it: JSON, signed over the exact bytes.
async function deliver(payload: string, signature: string | null, target: Env = ON): Promise<Response> {
  const headers = new Headers({ "content-type": "application/json; charset=utf-8", "cf-connecting-ip": sourceIp(),
    "user-agent": "Stripe/1.0 (+https://stripe.com/docs/webhooks)" });
  if (signature !== null) headers.set("stripe-signature", signature);
  const context = createExecutionContext();
  const response = await worker.fetch(new Request("https://api.manut.test/v1/inbound/stripe", { method: "POST", headers,
    body: payload }), target, context);
  await waitOnExecutionContext(context);
  return response;
}

/// Delivers a payload signed now, as each of Stripe's tries is.
async function deliverSigned(payload: string, target: Env = ON): Promise<Response> {
  return deliver(payload, await header(payload), target);
}

/// A Checkout event as Stripe sends it (https://docs.stripe.com/api/events/object), with a fresh event id.
function checkoutEvent(type: string, session: Record<string, unknown>, eventId = `evt_${uid()}`): string {
  return JSON.stringify({ id: eventId, object: "event", created: Math.floor(Date.now() / 1000), livemode: false, type,
    data: { object: { object: "checkout.session", ...session } } });
}

/// The session of `link` as Stripe reports it paid, by a PaymentIntent of its own unless one is given.
function paidSession(link: CheckoutLink, overrides: Record<string, unknown> = {}) {
  return { id: link.checkoutId, mode: "payment", payment_status: "paid", payment_intent: `pi_${uid()}`,
    amount_total: link.amountSatang, currency: link.currency, metadata: { tenant: link.tenant }, ...overrides };
}

async function expectEmpty(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(await response.text()).toBe("");
}

describe("an operator's payment link", () => {
  it("is refused while the switch is off, and asks Stripe nothing", async () => {
    const tenant = await newShop("Northlight Studio");
    expect(await makeLink(tenant, OFF)).toEqual({ status: 403,
      body: { error: "feature_disabled", feature: "stripePayments" } });
    // The test Worker's own environment sets no STRIPE_PAYMENTS either.
    expect((await makeLink(tenant, bindings)).body).toEqual({ error: "feature_disabled", feature: "stripePayments" });
    expect(stripeCalls).toEqual([]);
    expect((await records(tenant)).subscriptionCheckouts).toEqual([]);
  });

  it("follows the operator's switch, which wins over the environment's default", async () => {
    const tenant = await newShop("Northlight Studio");
    const flags = (body: Record<string, boolean>) => admin("PUT", "/v1/admin/flags", body);
    try {
      expect((await flags({ stripePayments: true })).status).toBe(200);
      expect((await makeLink(tenant, OFF)).status).toBe(200);
      expect(stripeCalls).toHaveLength(1);
    } finally {
      expect((await flags({ stripePayments: false })).status).toBe(200);
    }
    try {
      // Off again, even where the environment's default is on.
      expect((await makeLink(tenant, ON)).body).toEqual({ error: "feature_disabled", feature: "stripePayments" });
      expect(stripeCalls).toHaveLength(1);
    } finally {
      // The operator's choice is kept until changed, and would win over ON in the tests after this one: so it is taken
      // out again, leaving the environment's default to decide, as it did before.
      await runInDurableObject(bindings.AUTH.get(bindings.AUTH.idFromName("auth")), async (_instance, state) => {
        const stored = (await state.storage.get<Record<string, boolean>>("flags")) ?? {};
        delete stored.stripePayments;
        await state.storage.put("flags", stored);
      });
    }
    expect((await makeLink(tenant, ON)).status).toBe(200);
  });

  it("makes one ฿499 Checkout Session for the shop, keeps it, and answers Stripe's page without sending it anywhere",
    async () => {
      const tenant = await newShop("Northlight Studio");
      const made = await makeLink(tenant);
      expect(made.status).toBe(200);
      const link = made.body;
      expect(link).toEqual({ checkoutId: expect.stringMatching(/^cs_test_/), tenant,
        url: `https://checkout.stripe.com/c/pay/${link.checkoutId}`, amountSatang: SUBSCRIPTION_PRICE_SATANG,
        currency: "thb", createdAt: expect.any(String), expiresAt: expect.any(String) });
      expect(Date.parse(link.expiresAt) - Date.parse(link.createdAt)).toBeGreaterThan(23 * 60 * 60 * 1000);

      // One request, to Stripe alone, for exactly the gate's price, PromptPay and card, and the shop in the metadata.
      expect(stripeCalls).toHaveLength(1);
      const [call] = stripeCalls as [StripeCall];
      expect(call.headers.get("authorization")).toBe(`Bearer ${API_KEY}`);
      expect(call.headers.get("idempotency-key")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(Object.fromEntries(call.form)).toEqual({
        mode: "payment",
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": "thb",
        "line_items[0][price_data][unit_amount]": "49900",
        "line_items[0][price_data][product_data][name]": "Manut AI subscription",
        "payment_method_types[0]": "promptpay",
        "payment_method_types[1]": "card",
        "metadata[tenant]": tenant,
        "payment_intent_data[metadata][tenant]": tenant,
        success_url: "https://web.manut.test/paid",
      });

      // The shop keeps the checkout, not the link, and has been paid nothing.
      const kept = await records(tenant);
      expect(kept.subscriptionCheckouts).toEqual([{ id: link.checkoutId, tenant, amountSatang: 49900, currency: "thb",
        createdAt: link.createdAt, expiresAt: link.expiresAt }]);
      expect(JSON.stringify(kept)).not.toContain(link.url);
      expect(kept.subscriptionPayments).toEqual([]);
      expect(await trail(tenant)).toEqual([
        { actor: { kind: "operator", email: EMAIL }, action: "shop.created", subject: {}, outcome: "ok" },
        { actor: { kind: "operator", email: EMAIL }, action: "subscription_checkout.created",
          subject: { checkoutId: link.checkoutId }, outcome: "ok", amountSatang: 49900 },
      ]);
      // A second link is a second session, each kept.
      const again = await linkFor(tenant);
      expect(again.checkoutId).not.toBe(link.checkoutId);
      expect((await records(tenant)).subscriptionCheckouts).toHaveLength(2);
      expect(stripeCalls[1]!.headers.get("idempotency-key")).not.toBe(call.headers.get("idempotency-key"));
    });

  it("takes exactly a shop's tenant, never a price, and asks Stripe nothing for a shop that does not exist", async () => {
    const tenant = await newShop("Northlight Studio");
    expect(await makeLink(undefined as unknown as string)).toEqual({ status: 400, body: { error: "tenant_required" } });
    for (const extra of [{ amountSatang: 100 }, { currency: "usd" }, { url: "https://evil.test" }]) {
      expect(await admin("POST", "/v1/admin/pilot/subscription-checkouts", { tenant, ...extra }, ON))
        .toEqual({ status: 400, body: { error: "invalid_request" } });
    }
    for (const notObject of [[tenant], "x", 7]) {
      expect((await admin("POST", "/v1/admin/pilot/subscription-checkouts", notObject, ON)).status).toBe(400);
    }
    expect(await makeLink(`pilot:${crypto.randomUUID()}`)).toEqual({ status: 404, body: { error: "shop_not_found" } });
    expect(stripeCalls).toEqual([]);
  });

  it("answers not_configured, and asks Stripe nothing, until the key and the web origin are set", async () => {
    const tenant = await newShop("Northlight Studio");
    expect(await makeLink(tenant, onWithout("STRIPE_SECRET_KEY"))).toEqual({ status: 503,
      body: { error: "not_configured", setting: "STRIPE_SECRET_KEY" } });
    expect(await makeLink(tenant, onWithout("WEB_ORIGIN"))).toEqual({ status: 503,
      body: { error: "not_configured", setting: "WEB_ORIGIN" } });
    expect(stripeCalls).toEqual([]);
  });

  it("keeps nothing and answers no link when Stripe refuses, fails or answers another session", async () => {
    const tenant = await newShop("Northlight Studio");
    const cases: [(form: URLSearchParams) => Response, number, Record<string, unknown>][] = [
      [() => Response.json({ error: { type: "invalid_request_error" } }, { status: 401 }), 502,
        { error: "stripe_key_rejected" }],
      [() => Response.json({ error: { code: "amount_too_small", message: `about ${API_KEY}` } }, { status: 400 }), 502,
        { error: "stripe_refused", stripeCode: "amount_too_small" }],
      [() => Response.json({ error: {} }, { status: 400 }), 502, { error: "stripe_refused" }],
      [(form) => Response.json(sessionFor(form, { amount_total: 100 })), 502, { error: "stripe_unexpected" }],
      [(form) => Response.json(sessionFor(form, { currency: "usd" })), 502, { error: "stripe_unexpected" }],
      [() => new Response("busy", { status: 429 }), 503, { error: "stripe_unavailable" }],
      [() => new Response("down", { status: 500 }), 503, { error: "stripe_unavailable" }],
    ];
    for (const [answer, status, body] of cases) {
      stripeAnswer = answer;
      expect(await makeLink(tenant)).toEqual({ status, body });
    }
    expect(stripeCalls).toHaveLength(cases.length);
    expect((await records(tenant)).subscriptionCheckouts).toEqual([]);
  });

  it("answers no link when the shop cannot keep the checkout", async () => {
    const tenant = await newShop("Northlight Studio");
    const made = await makeLink(tenant, failingTenant("/pilot/subscription-checkouts"));
    expect(made).toEqual({ status: 503, body: { error: "checkout_unavailable" } });
    expect((await records(tenant)).subscriptionCheckouts).toEqual([]);
  });
});

/// The switch on and the shop's object answering 500 to every call to `path`, as when it cannot be reached. Every other
/// call reaches the real objects.
function failingTenant(path: string, times = Number.POSITIVE_INFINITY): Env {
  let failures = 0;
  const namespace = bindings.TENANT;
  const wrapped = {
    idFromName: (name: string) => namespace.idFromName(name),
    get: (id: DurableObjectId) => {
      const stub = namespace.get(id);
      return {
        fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
          const request = new Request(input, init);
          if (new URL(request.url).pathname === path && failures < times) {
            failures++;
            return Response.json({ error: "fixture_unavailable" }, { status: 500 });
          }
          return stub.fetch(request);
        },
      };
    },
  };
  return { ...ON, TENANT: wrapped as unknown as DurableObjectNamespace };
}

describe("Stripe's webhook", () => {
  it("records a paid checkout once as the shop's subscription payment, its slip the PaymentIntent", async () => {
    const tenant = await newShop("Northlight Studio");
    const link = await linkFor(tenant);
    const session = paidSession(link);
    await expectEmpty(await deliverSigned(checkoutEvent("checkout.session.completed", session)), 200);

    const kept = await records(tenant);
    expect(kept.subscriptionPayments).toEqual([{ id: expect.stringMatching(/^sub-/), tenant, amountSatang: 49900,
      slipRef: session.payment_intent, source: "stripe", checkoutId: link.checkoutId, confirmedAt: expect.any(String) }]);
    const [payment] = kept.subscriptionPayments as [SubscriptionPayment];
    expect(kept.subscriptionCheckouts).toEqual([expect.objectContaining({ id: link.checkoutId, paymentId: payment.id,
      paidAt: payment.confirmedAt })]);
    expect((await trail(tenant)).slice(-1)).toEqual([{ actor: { kind: "system" }, action: "subscription_payment.recorded",
      subject: { paymentId: payment.id, checkoutId: link.checkoutId }, outcome: "ok", amountSatang: 49900 }]);
    // The operator's list shows it beside the slips.
    const listed = await admin<{ payments: SubscriptionPayment[] }>("GET",
      `/v1/admin/pilot/subscription-payments?tenant=${encodeURIComponent(tenant)}`);
    expect(listed.body.payments).toEqual([payment]);
  });

  it("records nothing more for Stripe's retries, a replayed copy, or a second event about the same payment", async () => {
    const tenant = await newShop("Northlight Studio");
    const link = await linkFor(tenant);
    const session = paidSession(link);
    const eventId = `evt_${uid()}`;
    const payload = checkoutEvent("checkout.session.completed", session, eventId);
    const first = await header(payload);
    await expectEmpty(await deliver(payload, first), 200);
    // The same bytes and signature again, inside the five minutes, as a copy replayed at once would be.
    await expectEmpty(await deliver(payload, first), 200);
    // Stripe's own retry: the same event, signed afresh.
    await expectEmpty(await deliverSigned(payload), 200);
    // Another event about the same session, and the same PaymentIntent reported for another of the shop's checkouts.
    await expectEmpty(await deliverSigned(checkoutEvent("checkout.session.async_payment_succeeded", session)), 200);
    const second = await linkFor(tenant);
    await expectEmpty(await deliverSigned(checkoutEvent("checkout.session.completed",
      paidSession(second, { payment_intent: session.payment_intent }))), 200);
    // The same checkout reported paid by another PaymentIntent, which Stripe never sends: a checkout pays once.
    await expectEmpty(await deliverSigned(checkoutEvent("checkout.session.completed", paidSession(link))), 200);

    const kept = await records(tenant);
    expect(kept.subscriptionPayments).toHaveLength(1);
    expect(kept.subscriptionPayments[0]!.slipRef).toBe(session.payment_intent);
    expect(kept.subscriptionCheckouts.find((checkout) => checkout.id === second.checkoutId)?.paymentId).toBeUndefined();
    expect((await trail(tenant)).filter((entry) => entry.action === "subscription_payment.recorded")).toHaveLength(1);
  });

  it("waits for a delayed payment: completed and unpaid records nothing, async_payment_succeeded records it once",
    async () => {
      const tenant = await newShop("Northlight Studio");
      const link = await linkFor(tenant);
      const session = paidSession(link);
      await expectEmpty(await deliverSigned(checkoutEvent("checkout.session.completed",
        { ...session, payment_status: "unpaid" })), 200);
      expect((await records(tenant)).subscriptionPayments).toEqual([]);
      await expectEmpty(await deliverSigned(checkoutEvent("checkout.session.async_payment_failed",
        { ...session, payment_status: "unpaid" })), 200);
      expect((await records(tenant)).subscriptionPayments).toEqual([]);

      const succeeded = checkoutEvent("checkout.session.async_payment_succeeded", session);
      await expectEmpty(await deliverSigned(succeeded), 200);
      await expectEmpty(await deliverSigned(succeeded), 200);
      const kept = await records(tenant);
      expect(kept.subscriptionPayments).toEqual([expect.objectContaining({ slipRef: session.payment_intent,
        amountSatang: 49900, source: "stripe", checkoutId: link.checkoutId })]);
    });

  it("refuses another currency or amount, and a checkout the shop never made, into the shop's log", async () => {
    const tenant = await newShop("Northlight Studio");
    const link = await linkFor(tenant);
    const unknown = `cs_test_${uid()}`;
    for (const session of [
      paidSession(link, { currency: "usd" }),
      paidSession(link, { amount_total: 49800 }),
      paidSession(link, { amount_total: 4990000 }),
      paidSession(link, { amount_total: 0 }),
      paidSession({ ...link, checkoutId: unknown }),
    ]) {
      await expectEmpty(await deliverSigned(checkoutEvent("checkout.session.completed", session)), 200);
    }
    const kept = await records(tenant);
    expect(kept.subscriptionPayments).toEqual([]);
    expect(kept.subscriptionCheckouts).toEqual([expect.not.objectContaining({ paymentId: expect.anything() })]);
    const refused = (await trail(tenant)).filter((entry) => entry.action === "subscription_payment.refused");
    expect(refused).toEqual([
      { actor: { kind: "system" }, action: "subscription_payment.refused", subject: { checkoutId: link.checkoutId },
        outcome: "refused", reason: "wrong_currency", amountSatang: 49900 },
      { actor: { kind: "system" }, action: "subscription_payment.refused", subject: { checkoutId: link.checkoutId },
        outcome: "refused", reason: "wrong_amount", amountSatang: 49800 },
      { actor: { kind: "system" }, action: "subscription_payment.refused", subject: { checkoutId: link.checkoutId },
        outcome: "refused", reason: "wrong_amount", amountSatang: 4990000 },
      { actor: { kind: "system" }, action: "subscription_payment.refused", subject: { checkoutId: link.checkoutId },
        outcome: "refused", reason: "wrong_amount", amountSatang: 0 },
      { actor: { kind: "system" }, action: "subscription_payment.refused", subject: { checkoutId: unknown },
        outcome: "refused", reason: "unknown_checkout", amountSatang: 49900 },
    ]);
    // The checkout still takes its own payment afterwards.
    await expectEmpty(await deliverSigned(checkoutEvent("checkout.session.completed", paidSession(link))), 200);
    expect((await records(tenant)).subscriptionPayments).toHaveLength(1);
  });

  it("answers 401 to a bad, missing or stale signature, and records nothing", async () => {
    const tenant = await newShop("Northlight Studio");
    const link = await linkFor(tenant);
    const payload = checkoutEvent("checkout.session.completed", paidSession(link));
    const now = Math.floor(Date.now() / 1000);
    for (const signature of [
      null,
      "",
      await header(payload, now, "fixture-another-signing-secret"),
      // Signed over other bytes than those sent.
      await header(`${payload} `),
      // Stale: a delivery of eleven minutes ago, replayed now; and one dated ahead of the clock.
      await header(payload, now - 660),
      await header(payload, now + 660),
      `t=${now},v0=${await signed(payload, now)}`,
    ]) {
      await expectEmpty(await deliver(payload, signature), 401);
    }
    expect((await records(tenant)).subscriptionPayments).toEqual([]);
  });

  it("answers an empty 404 while the switch is off, and the same payment counts once it is on", async () => {
    const tenant = await newShop("Northlight Studio");
    const link = await linkFor(tenant);
    const payload = checkoutEvent("checkout.session.completed", paidSession(link));
    await expectEmpty(await deliverSigned(payload, OFF), 404);
    await expectEmpty(await deliverSigned(payload, bindings), 404);
    // Unsigned, it is the same 404: nothing about the switch's state is checked before it.
    await expectEmpty(await deliver(payload, null, OFF), 404);
    expect((await records(tenant)).subscriptionPayments).toEqual([]);
    // Stripe retries what was not answered 2xx; once the switch is on the retry records it.
    await expectEmpty(await deliverSigned(payload), 200);
    expect((await records(tenant)).subscriptionPayments).toHaveLength(1);
  });

  it("answers 503 until its signing secret is set, so Stripe tries again", async () => {
    const tenant = await newShop("Northlight Studio");
    const link = await linkFor(tenant);
    const payload = checkoutEvent("checkout.session.completed", paidSession(link));
    await expectEmpty(await deliverSigned(payload, onWithout("STRIPE_WEBHOOK_SECRET")), 503);
    await expectEmpty(await deliverSigned(payload, { ...ON, STRIPE_WEBHOOK_SECRET: "" }), 503);
    expect((await records(tenant)).subscriptionPayments).toEqual([]);
  });

  it("answers 200 and records nothing for what is not a paid checkout of one of these shops", async () => {
    const tenant = await newShop("Northlight Studio");
    const link = await linkFor(tenant);
    const session = paidSession(link);
    for (const payload of [
      // Another integration on the same Stripe account: no tenant, or one not shaped as a shop's.
      checkoutEvent("checkout.session.completed", { ...session, metadata: {} }),
      checkoutEvent("checkout.session.completed", { ...session, metadata: { tenant: "acme-invoice-42" } }),
      checkoutEvent("checkout.session.completed", { ...session, metadata: { tenant: `${tenant}x` } }),
      // Other events, and other objects.
      checkoutEvent("checkout.session.expired", { ...session, payment_status: "unpaid" }),
      JSON.stringify({ id: `evt_${uid()}`, object: "event", type: "payment_intent.succeeded",
        data: { object: { id: session.payment_intent, object: "payment_intent", amount: 49900, currency: "thb",
          metadata: { tenant } } } }),
      JSON.stringify({ id: `evt_${uid()}`, object: "event", type: "charge.refunded", data: { object: { id: "ch_1" } } }),
      // Signed bytes that are not JSON.
      "not json",
      "",
    ]) {
      await expectEmpty(await deliverSigned(payload), 200);
    }
    expect((await records(tenant)).subscriptionPayments).toEqual([]);
    // A shop that does not exist has nothing to record a payment on, and a retry cannot change that.
    await expectEmpty(await deliverSigned(checkoutEvent("checkout.session.completed",
      paidSession({ ...link, tenant: `pilot:${crypto.randomUUID()}` }))), 200);
  });

  it("answers 503 when the shop cannot record it, so Stripe's retry records it once", async () => {
    const tenant = await newShop("Northlight Studio");
    const link = await linkFor(tenant);
    const payload = checkoutEvent("checkout.session.completed", paidSession(link));
    await expectEmpty(await deliverSigned(payload, failingTenant("/pilot/stripe-payments")), 503);
    expect((await records(tenant)).subscriptionPayments).toEqual([]);
    expect(JSON.stringify(logged)).toContain("stripe payment not recorded");
    await expectEmpty(await deliverSigned(payload), 200);
    await expectEmpty(await deliverSigned(payload), 200);
    expect((await records(tenant)).subscriptionPayments).toHaveLength(1);
  });

  it("refuses a body over 256 KiB before checking anything", async () => {
    const big = "x".repeat(256 * 1024 + 1);
    await expectEmpty(await deliver(big, await header(big)), 413);
  });
});

describe("a Stripe payment, the slip path and the gate", () => {
  const tenantObject = (tenant: string) => bindings.TENANT.get(bindings.TENANT.idFromName(`t:${tenant}`));
  const shopKey = (tenant: string) => `pilot-shop:${encodeURIComponent(tenant)}`;

  async function connectLine(tenant: string) {
    const connected = await admin("POST", "/v1/admin/pilot/line-connections", {
      tenant, channelId: "2000000001", botUserId: BOT, channelSecret: "fixture-line-channel-secret-0003",
      channelAccessToken: `fixture-token-${uid()}`,
    });
    expect(connected.status).toBe(200);
  }

  async function startedDaysAgo(tenant: string, days: number) {
    await runInDurableObject(tenantObject(tenant), async (_instance, state) => {
      const shop = await state.storage.get<PilotShopRecord>(shopKey(tenant));
      expect(shop).toBeDefined();
      await state.storage.put(shopKey(tenant), { ...shop!, trialStartedAt: new Date(Date.now() - days * DAY_MS).toISOString() });
    });
  }

  async function readGate(): Promise<PilotGate> {
    const answer = await admin<PilotGate>("GET", "/v1/admin/pilot/gate");
    expect(answer.status).toBe(200);
    return answer.body;
  }

  it("counts a shop paid by Stripe as paid, as a slip of ฿499 is counted", async () => {
    const tenant = await newShop("Sabai Tea");
    await connectLine(tenant);
    await startedDaysAgo(tenant, 20);
    const before = await readGate();
    expect(before.shops.find((shop) => shop.tenant === tenant)).toMatchObject({ trialEnded: true, paid: false,
      paidSatang: 0 });

    const link = await linkFor(tenant);
    // A link made is not a payment.
    expect((await readGate()).shops.find((shop) => shop.tenant === tenant)).toMatchObject({ paid: false, paidSatang: 0 });
    await expectEmpty(await deliverSigned(checkoutEvent("checkout.session.completed", paidSession(link))), 200);
    const [payment] = (await records(tenant)).subscriptionPayments as [SubscriptionPayment];

    const after = await readGate();
    expect(after.shops.find((shop) => shop.tenant === tenant)).toMatchObject({ trialEnded: true, paid: true,
      paidAt: payment.confirmedAt, paidSatang: 49900, inCohort: true });
    expect(after.cohort.paid.count - before.cohort.paid.count).toBe(1);
  });

  it("keeps the operator's slip form working beside it, with one slip counted once across both", async () => {
    const tenant = await newShop("Northlight Studio");
    const slip = await admin<SubscriptionPayment>("POST", "/v1/admin/pilot/subscription-payments",
      { tenant, amountSatang: 24900, slipRef: "KB-20261221-0001" }, ON);
    expect(slip.status).toBe(200);
    expect(slip.body).not.toHaveProperty("source");

    const link = await linkFor(tenant);
    const session = paidSession(link);
    await expectEmpty(await deliverSigned(checkoutEvent("checkout.session.completed", session)), 200);
    // The PaymentIntent is now a slip of this shop's: the form refuses it, however it is typed.
    for (const slipRef of [session.payment_intent, ` ${session.payment_intent.toUpperCase()} `]) {
      expect(await admin("POST", "/v1/admin/pilot/subscription-payments", { tenant, amountSatang: 49900, slipRef }, ON))
        .toEqual({ status: 409, body: { error: "slip_already_recorded" } });
    }
    // And a PaymentIntent the operator recorded by hand first is not counted again when Stripe reports it.
    const second = await linkFor(tenant);
    const handTyped = `pi_${uid()}`;
    expect((await admin("POST", "/v1/admin/pilot/subscription-payments", { tenant, amountSatang: 49900,
      slipRef: handTyped }, ON)).status).toBe(200);
    await expectEmpty(await deliverSigned(checkoutEvent("checkout.session.completed",
      paidSession(second, { payment_intent: handTyped }))), 200);

    const kept = await records(tenant);
    expect(kept.subscriptionPayments.map((payment) => [payment.slipRef, payment.source ?? "slip"]).sort()).toEqual([
      ["KB-20261221-0001", "slip"], [handTyped, "slip"], [session.payment_intent, "stripe"],
    ].sort());
  });

  it("exports the shop's checkouts with its payments, and deletes them with the shop", async () => {
    const tenant = await newShop("Kanom Jeen");
    const link = await linkFor(tenant);
    await expectEmpty(await deliverSigned(checkoutEvent("checkout.session.completed", paidSession(link))), 200);
    const kept = await records(tenant);
    expect(kept.subscriptionCheckouts).toEqual([expect.objectContaining({ id: link.checkoutId })]);
    expect(kept.subscriptionPayments).toEqual([expect.objectContaining({ checkoutId: link.checkoutId })]);

    // Never connected and never consented, so the operator's request deletes it at once.
    expect((await admin("POST", "/v1/admin/pilot/deletions", { tenant, confirmName: "Kanom Jeen" })).status).toBe(200);
    await runInDurableObject(tenantObject(tenant), async (_instance, state) => {
      expect([...(await state.storage.list({ prefix: "pilot-" })).keys()]).toEqual([]);
    });
    // A payment Stripe reports afterwards has no shop to land on.
    await expectEmpty(await deliverSigned(checkoutEvent("checkout.session.completed", paidSession(link))), 200);
    await runInDurableObject(tenantObject(tenant), async (_instance, state) => {
      expect([...(await state.storage.list({ prefix: "pilot-" })).keys()]).toEqual([]);
    });
  });
});
