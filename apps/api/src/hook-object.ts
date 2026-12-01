import { DurableObject } from "cloudflare:workers";
import { DELIVERY_ID, HOOK_EVENTS, HOOK_ID, HOOK_KINDS, HOOK_SECRET, type HookKind, hooksEnabled } from "./hooks";
import { RELAY_DIGEST } from "./relay";

/// One webhook address (item 109, hooks.ts), named `hook:<id>`. It keeps two things only: `claim` (which Mac the address
/// belongs to, by host id, its kind and its secret), which only that Mac's relay object writes, over the Mac's
/// authenticated socket; and `seen:<delivery id>`, the senders' own ids it took, each for SEEN_MS.
///
/// A delivery is checked in this order, and nothing of its body is trusted, or even parsed, before its signature holds:
/// the signature, with the address's secret, compared in constant time by `crypto.subtle.verify`; the event (a ping and
/// every event the address does not start on are answered and dropped); the freshness, from a time inside the signed body;
/// and last its id, never taken twice. The id is always signed content: Stripe's event id, or for GitHub the SHA-256 of
/// the signed body, since GitHub signs no header and a replayed body could carry any `X-GitHub-Delivery`. Then the Mac's relay object is handed the address,
/// the delivery's id, its event and the time, and nothing else: no title, no amount, no word of the body. The object logs
/// nothing.
///
/// Every refusal is a bare status: 401 for a missing, malformed or wrong signature, a stale delivery and an address no Mac
/// keeps alike, so none can be told from another; 400 for a signed body this address cannot read; 200 for anything signed
/// that starts nothing (a ping, another event, a repeat); 503 when the relay could not take it, so the sender may try
/// again.

type Claim = { id: string; host: string; kind: HookKind; secret: string; at: number };

const DAY_MS = 86_400_000;
/// How long a delivery's id is remembered: longer than either freshness window below, and than Stripe's retries, so a
/// replayed delivery always meets either its record or the window.
export const SEEN_MS = 3 * DAY_MS;
/// GitHub signs no time. A pull request's `created_at` is inside the signed body and is when it opened, which for
/// `opened` is seconds before the delivery: one more than a day old is a replay (or a redelivery after the hold).
export const GITHUB_FRESH_MS = DAY_MS;
/// How far ahead of this clock a signed time may be.
export const AHEAD_MS = 5 * 60_000;
/// Stripe signs each attempt with its own time, retries included; its libraries' default tolerance.
export const STRIPE_TOLERANCE_S = 300;

const GITHUB_SIGNATURE = /^sha256=([0-9a-fA-F]{64})$/;
const HEX_DIGEST = /^[0-9a-fA-F]{64}$/;
const STRIPE_TIME = /^\d{1,12}$/;
const MAX_STRIPE_HEADER = 2048;
/// Stripe sends one `v1` normally and two while a secret is being rolled.
const MAX_V1 = 8;
/// Storage deletes at most 128 keys a call.
const DELETE_BATCH = 128;

type HookEnv = { RELAY: DurableObjectNamespace; HOOKS_ENABLED?: string; RELAY_ENABLED?: string };

/// What the checks make of one delivery: an answer for the sender, or the sender's id of a delivery to pass on.
export type Checked = { answer: number } | { delivery: string };

const encoder = new TextEncoder();

function empty(status: number): Response {
  return new Response(null, { status });
}

function hexBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
}

function readObject(raw: ArrayBuffer): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(raw));
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/// A GitHub delivery to an address that starts on "a pull request opened". `X-Hub-Signature-256` is `sha256=` and the
/// hex HMAC-SHA256 of the exact body under the secret (GitHub's "Validating webhook deliveries"). It covers the body
/// only, so `X-GitHub-Delivery` is not read: a captured body sent again with a new one would look new. The delivery's id
/// is the SHA-256 of the signed body instead, which a redelivery keeps (it sends the same body) and a replay cannot
/// change. GitHub must send the body as `application/json`.
export async function checkGitHub(secret: string, raw: ArrayBuffer, headers: Headers, nowMs: number): Promise<Checked> {
  const signature = GITHUB_SIGNATURE.exec(headers.get("x-hub-signature-256") ?? "");
  if (!signature || !(await crypto.subtle.verify("HMAC", await hmacKey(secret), hexBytes(signature[1]!), raw))) {
    return { answer: 401 };
  }
  // The ping GitHub sends when the webhook is made, and every other event, start nothing. A signed ping is answered 200,
  // so GitHub's own page shows the person that the address and the secret are right.
  if (headers.get("x-github-event") !== "pull_request") return { answer: 200 };
  const payload = readObject(raw);
  if (!payload) return { answer: 400 };
  if (payload.action !== "opened") return { answer: 200 };
  const pull = payload.pull_request;
  const createdAt = pull !== null && typeof pull === "object" ? (pull as { created_at?: unknown }).created_at : undefined;
  const opened = typeof createdAt === "string" ? Date.parse(createdAt) : Number.NaN;
  // A stale signed delivery is a replay, refused as a forged one is.
  if (!Number.isFinite(opened) || nowMs - opened > GITHUB_FRESH_MS || opened - nowMs > AHEAD_MS) return { answer: 401 };
  return { delivery: await bodyId(raw) };
}

/// The id of a GitHub delivery: the hex SHA-256 of its signed body, 64 characters.
export async function bodyId(raw: ArrayBuffer): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", raw))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/// A Stripe delivery to an address that starts on `payment_intent.succeeded`. `Stripe-Signature` carries `t` (when Stripe
/// signed this attempt, in seconds) and one or more `v1`, each the hex HMAC-SHA256 of `<t>.<body>` under the endpoint's
/// signing secret; every other element (`v0`, the debugging hints) is ignored, as Stripe's "Verify webhook signatures
/// manually" says. The event's `id` is the delivery's id, which Stripe's retries keep. Nothing else of the event is read.
export async function checkStripe(secret: string, raw: ArrayBuffer, headers: Headers, nowMs: number): Promise<Checked> {
  const header = headers.get("stripe-signature") ?? "";
  if (header.length > MAX_STRIPE_HEADER) return { answer: 401 };
  let sent: string | null = null;
  const signatures: string[] = [];
  for (const element of header.split(",")) {
    const at = element.indexOf("=");
    if (at < 0) continue;
    const prefix = element.slice(0, at).trim();
    const value = element.slice(at + 1).trim();
    if (prefix === "t" && sent === null) sent = value;
    else if (prefix === "v1" && HEX_DIGEST.test(value) && signatures.length < MAX_V1) signatures.push(value);
  }
  if (sent === null || !STRIPE_TIME.test(sent) || signatures.length === 0) return { answer: 401 };
  // `t` is digits, so its UTF-8 is one byte a character.
  const signed = new Uint8Array(sent.length + 1 + raw.byteLength);
  signed.set(encoder.encode(`${sent}.`));
  signed.set(new Uint8Array(raw), sent.length + 1);
  const key = await hmacKey(secret);
  let valid = false;
  for (const signature of signatures) {
    if (await crypto.subtle.verify("HMAC", key, hexBytes(signature), signed)) valid = true;
  }
  if (!valid) return { answer: 401 };
  // Read only once the signature holds, so the time is Stripe's own.
  if (Math.abs(nowMs / 1000 - Number(sent)) > STRIPE_TOLERANCE_S) return { answer: 401 };
  const payload = readObject(raw);
  if (!payload) return { answer: 400 };
  const delivery = payload.id;
  if (typeof delivery !== "string" || !DELIVERY_ID.test(delivery)) return { answer: 400 };
  if (payload.type !== "payment_intent.succeeded") return { answer: 200 };
  return { delivery };
}

export class HookObject extends DurableObject {
  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
  }

  private get hookEnv(): HookEnv {
    return this.env as unknown as HookEnv;
  }

  /// Three internal routes, which only this Worker's own code can reach (a Durable Object has no public address): the
  /// relay object's claim and release, and the Worker's delivery.
  override async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/claim" && request.method === "PUT") return this.claim(request);
    if (pathname === "/claim" && request.method === "DELETE") return this.release(request);
    if (pathname === "/delivery" && request.method === "POST") return this.deliver(request);
    return empty(404);
  }

  /// Forgets the ids remembered longer than SEEN_MS, and wakes again for the next one to go.
  override async alarm(): Promise<void> {
    const now = Date.now();
    const seen = await this.ctx.storage.list<number>({ prefix: "seen:" });
    const stale: string[] = [];
    let next: number | null = null;
    for (const [key, until] of seen) {
      if (until <= now) stale.push(key);
      else next = Math.min(next ?? until, until);
    }
    for (let i = 0; i < stale.length; i += DELETE_BATCH) await this.ctx.storage.delete(stale.slice(i, i + DELETE_BATCH));
    if (next !== null) await this.ctx.storage.setAlarm(next);
  }

  /// The relay object of the Mac that made the address keeps it for that Mac: a new address, a new secret for it, or (from
  /// the same Mac only) another kind. An address another Mac holds is refused with 409; with 256 random bits that is
  /// never chance.
  private async claim(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => null)) as Partial<Record<keyof Claim, unknown>> | null;
    if (body === null || typeof body !== "object" || typeof body.id !== "string" || !HOOK_ID.test(body.id) ||
        typeof body.host !== "string" || !RELAY_DIGEST.test(body.host) || typeof body.kind !== "string" ||
        !HOOK_KINDS.has(body.kind) || typeof body.secret !== "string" || !HOOK_SECRET.test(body.secret)) {
      return empty(400);
    }
    const held = await this.ctx.storage.get<Claim>("claim");
    if (held && (held.host !== body.host || held.id !== body.id)) return empty(409);
    await this.ctx.storage.put("claim", {
      id: body.id, host: body.host, kind: body.kind as HookKind, secret: body.secret, at: Math.floor(Date.now() / 1000),
    } satisfies Claim);
    return empty(200);
  }

  /// The Mac stopped the address (or its relay object forgot the Mac): everything goes, the secret with it.
  private async release(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => null)) as { host?: unknown } | null;
    if (typeof body?.host !== "string" || !RELAY_DIGEST.test(body.host)) return empty(400);
    const held = await this.ctx.storage.get<Claim>("claim");
    if (held && held.host !== body.host) return empty(409);
    await this.forget();
    return empty(200);
  }

  private async forget(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  private async alarmBy(time: number): Promise<void> {
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm === null || alarm > time) await this.ctx.storage.setAlarm(time);
  }

  private async deliver(request: Request): Promise<Response> {
    const env = this.hookEnv;
    // The Worker asked already; this keeps the address shut on its own.
    if (!hooksEnabled(env)) return empty(503);
    const claim = await this.ctx.storage.get<Claim>("claim");
    // An address nobody keeps answers what a wrong signature answers.
    if (!claim) return empty(401);
    const raw = await request.arrayBuffer();
    const now = Date.now();
    const checked = claim.kind === "github"
      ? await checkGitHub(claim.secret, raw, request.headers, now)
      : await checkStripe(claim.secret, raw, request.headers, now);
    if ("answer" in checked) return empty(checked.answer);
    const seen = `seen:${checked.delivery}`;
    if ((await this.ctx.storage.get(seen)) !== undefined) return empty(200);
    // Written before anything outside storage is awaited, so a second copy arriving meanwhile finds it.
    await this.ctx.storage.put(seen, now + SEEN_MS);
    await this.alarmBy(now + SEEN_MS);
    let answer: Response | null = null;
    try {
      answer = await env.RELAY.get(env.RELAY.idFromName(`relay:${claim.host}`)).fetch(new Request("https://relay/hook-delivery", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hook: claim.id, id: checked.delivery, event: HOOK_EVENTS[claim.kind], at: Math.floor(now / 1000) }),
      }));
    } catch {
      answer = null;
    }
    if (answer?.status === 404) {
      // The Mac no longer keeps this address, and its release never arrived: it is forgotten now, and from now on
      // answers as an address nobody keeps.
      await this.forget();
      return empty(401);
    }
    if (!answer?.ok) {
      // Not held, so not taken: a retry (Stripe's) or a redelivery (GitHub's) is taken then.
      await this.ctx.storage.delete(seen);
      return empty(503);
    }
    return empty(200);
  }
}
