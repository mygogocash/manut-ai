import { DurableObject } from "cloudflare:workers";
import { verifyStripeSignature } from "./connectors/stripe";
import { keyTag, openSecret, sealSecret, type SealedSecret } from "./cred-crypto";
import { HOOK_INDEX_NAME } from "./hook-index";
import { DELIVERY_ID, HOOK_EVENTS, HOOK_ID, HOOK_KINDS, HOOK_SECRET, type HookKind, hooksEnabled } from "./hooks";
import { RELAY_DIGEST } from "./relay";
import { type ResealCount, resealStore, type ResealStore } from "./reseal";

/// One webhook address (item 109, hooks.ts), named `hook:<id>`. It keeps four things only: `claim` (which Mac the address
/// belongs to, by host id, its kind and its secret, sealed), which only that Mac's relay object writes, over the Mac's
/// authenticated socket; `indexedAt`, when it last wrote itself into the index of addresses (item 109a); `seen:<delivery
/// id>`, the senders' own ids it took, each for SEEN_MS; and `seenCount`, how many of those it holds.
///
/// The secret is sealed with the vault's key (`CRED_KEY`, cred-crypto.ts), as a shop's LINE secrets are, and opened only
/// to check a delivery, so storage alone never shows it (item 109a). After a rotation of that key it is sealed again under
/// the new one at the address's next delivery, at its daily check (`alarm`), or when the operator's re-seal reaches it
/// through the index of addresses that hold a claim (hook-index.ts, hooks-reseal.ts), which says when nothing needs the
/// previous key any more.
///
/// A delivery is checked in this order, and nothing of its body is trusted, or even parsed, before its signature holds:
/// the signature, with the address's secret, compared in constant time; the event (a ping and every event the address
/// does not start on are answered and dropped); the freshness, from a time inside the signed body; and last its id,
/// never taken twice. The id is always signed content: Stripe's event id, or for GitHub the SHA-256 of the signed body,
/// since GitHub signs no header and a replayed body could carry any `X-GitHub-Delivery`. Then the Mac's relay object is
/// handed the address, the delivery's id, its event and the time, and nothing else: no title, no amount, no word of the
/// body. The object logs nothing.
///
/// Every refusal is a bare status: 401 for a missing, malformed or wrong signature, a stale delivery and an address no Mac
/// keeps alike, so none can be told from another; 400 for a signed body this address cannot read; 200 for anything signed
/// that starts nothing (a ping, another event, a repeat); 429 when the address remembers as many ids as it may
/// (`maxSeen`); 503 when the relay could not take it, or the secret cannot be opened, so the sender may try again.

type Claim = { id: string; host: string; kind: HookKind; sealed: SealedSecret; at: number };
/// What storage may hold under `claim`. Item 109's first code kept the secret itself, with no seal (see `isSealedClaim`).
type StoredClaim = Omit<Claim, "sealed"> & { sealed?: unknown; secret?: unknown };

const DAY_MS = 86_400_000;
const HOUR_MS = 60 * 60_000;
/// How long a delivery's id is remembered: longer than either freshness window below with the clock's slack, so a copy
/// that passes a window always meets the record of the first. Four days, since Stripe's window is three and an hour
/// (item 109a).
export const SEEN_MS = 4 * DAY_MS;
/// GitHub signs no time. A pull request's `created_at` is inside the signed body and is when it opened, which for
/// `opened` is seconds before the delivery: one more than a day old is a replay (or a redelivery after the hold). GitHub
/// never retries by itself, so nothing is gained by a longer window.
export const GITHUB_FRESH_MS = DAY_MS;
/// Stripe signs each attempt afresh, its own resends included (from its Dashboard up to 15 days after the event, from its
/// CLI up to 30), so the signature's time says nothing of the event's age. The event's `created`, inside the signed body,
/// does (item 109a). Stripe retries an event by itself for up to three days, and only after this side failed to take it
/// (an outage, a seal no key opens, an address at its cap), so the window covers that whole span with an hour to spare:
/// a payment refused that long is taken at a retry once this side is well again. A resend after it, which could come
/// after its id is forgotten, is refused, so it never starts a second run.
export const STRIPE_FRESH_MS = 3 * DAY_MS + HOUR_MS;
/// How far ahead of this clock a signed time may be.
export const AHEAD_MS = 5 * 60_000;
/// How often an address that holds a claim wakes to seal its secret again, should the vault's key have rotated, and so
/// the longest one that hears nothing goes before it does. The operator need not wait for it: the re-seal walk
/// (hooks-reseal.ts) reaches every address at once and says when none needs the previous key (docs/pilot-api.md,
/// "Re-sealing the vault after a key rotation"). It is also how often the address writes itself into the index of
/// addresses again (item 109a), so one the index lost is back in it within a day.
export const CLAIM_CHECK_MS = DAY_MS;
/// The ids are swept no oftener than this, so a busy address does not list its records at every expiry. An id kept a
/// little past its time only refuses a copy of a delivery that every freshness window above refuses already.
export const SWEEP_GAP_MS = HOUR_MS;

const GITHUB_SIGNATURE = /^sha256=([0-9a-fA-F]{64})$/;
const SEEN_COUNT = "seenCount";
/// When the address last wrote itself into the index (milliseconds), kept with its claim.
const INDEXED_AT = "indexedAt";
/// Storage deletes at most 128 keys a call, so the sweep reads its records 128 at a time.
const SEEN_PAGE = 128;

type HookEnv = {
  RELAY: DurableObjectNamespace;
  HOOK_INDEX?: DurableObjectNamespace;
  HOOKS_ENABLED?: string;
  RELAY_ENABLED?: string;
  CRED_KEY?: string;
  CRED_KEY_PREVIOUS?: string;
};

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

/// A Stripe delivery to an address that starts on `payment_intent.succeeded`, checked by the pilot's own reading of
/// `Stripe-Signature` (connectors/stripe.ts `verifyStripeSignature`, item 109a): any `v1` HMAC-SHA256 of `<t>.<body>`
/// under the endpoint's signing secret, compared in constant time, and `t` within its tolerance (five minutes) either
/// way; a wrong, missing, doubled or stale one is 401. The event's `id` is the delivery's id, which Stripe's retries keep,
/// and its `created` must be fresh (STRIPE_FRESH_MS). Nothing else of the event is read.
export async function checkStripe(secret: string, raw: ArrayBuffer, headers: Headers, nowMs: number): Promise<Checked> {
  if ((await verifyStripeSignature(secret, raw, headers.get("stripe-signature"), nowMs)) !== "valid") return { answer: 401 };
  const payload = readObject(raw);
  if (!payload) return { answer: 400 };
  const delivery = payload.id;
  if (typeof delivery !== "string" || !DELIVERY_ID.test(delivery)) return { answer: 400 };
  if (payload.type !== "payment_intent.succeeded") return { answer: 200 };
  // A stale signed event is a resend after its time, refused as a forged one is.
  const created = payload.created;
  const made = typeof created === "number" && Number.isSafeInteger(created) ? created * 1000 : Number.NaN;
  if (!Number.isFinite(made) || nowMs - made > STRIPE_FRESH_MS || made - nowMs > AHEAD_MS) return { answer: 401 };
  return { delivery };
}

/// Whether a stored claim is one this code wrote: its secret sealed, and no secret beside the seal. Item 109's first code
/// kept the secret itself. No environment ever kept an address with it, since HOOKS_ENABLED was never on and the relay
/// keeps no address while it is off; one found anyway is never read, and the address forgets everything (`forget`), so
/// the secret does not stay in storage. Its person gives it a new secret, or makes a new address.
function isSealedClaim(held: StoredClaim): held is Claim {
  const sealed = held.sealed as Partial<SealedSecret> | null | undefined;
  return !("secret" in held) && typeof sealed === "object" && sealed !== null && typeof sealed.keyTag === "string" &&
    typeof sealed.iv === "string" && typeof sealed.data === "string";
}

/// The address's one sealed record as the vault's re-sealing reaches it (reseal.ts): its claim, while it holds one.
function claimResealStore(storage: DurableObjectStorage): ResealStore<Claim> {
  const held = async (): Promise<Claim | undefined> => {
    const claim = await storage.get<StoredClaim>("claim");
    return claim && isSealedClaim(claim) ? claim : undefined;
  };
  return {
    live: async () => {
      const claim = await held();
      return claim ? [claim] : [];
    },
    reread: async (id) => {
      const claim = await held();
      return claim?.id === id ? claim : undefined;
    },
    write: (claim) => storage.put("claim", claim),
  };
}

export class HookObject extends DurableObject {
  /// At most this many ids remembered at once by one address (item 109a), static so tests can shorten it. A host id needs
  /// no account (threat model RT-1), so anyone can own an address with a secret they chose and sign unique deliveries to
  /// it; without a bound its records would grow with every one. Each id lives SEEN_MS, so this is about 250 a day, more
  /// than one run at a time can use. Past it a new delivery is answered 429 and remembered nowhere. No id is ever
  /// forgotten early to make room, so every copy of a delivery that was taken still meets its record, and the one refused
  /// started nothing: a delivery still starts at most one run. The refused one is taken only if its sender tries again
  /// while it is still fresh and the address has room again (Stripe tries by itself for up to three days, GitHub only
  /// when its Redeliver is pressed), so an address kept full longer than that loses it.
  static maxSeen = 1_000;

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
  }

  private get hookEnv(): HookEnv {
    return this.env as unknown as HookEnv;
  }

  /// Four internal routes, which only this Worker's own code can reach (a Durable Object has no public address): the
  /// relay object's claim and release, the Worker's delivery, and the operator's re-seal (hooks-reseal.ts).
  override async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/claim" && request.method === "PUT") return this.claim(request);
    if (pathname === "/claim" && request.method === "DELETE") return this.release(request);
    if (pathname === "/delivery" && request.method === "POST") return this.deliver(request);
    if (pathname === "/reseal" && request.method === "POST") return this.resealNow();
    return empty(404);
  }

  /// Forgets the ids remembered longer than SEEN_MS, a page at a time, and counts those left; forgets everything when the
  /// claim keeps its secret plain (`isSealedClaim`); writes the address into the index again once its last write there is
  /// a day old (the daily check); seals the secret again when the vault's key has rotated; and wakes again, for the ids
  /// no sooner than SWEEP_GAP_MS, and while it holds a claim at least every CLAIM_CHECK_MS and when the next daily check
  /// is due, which a sweep in between does not put off.
  override async alarm(): Promise<void> {
    const now = Date.now();
    const next = await this.sweepSeen(now);
    const claim = await this.ctx.storage.get<StoredClaim>("claim");
    if (claim && !isSealedClaim(claim)) return this.forget();
    const indexedAt = await this.ctx.storage.get<number>(INDEXED_AT);
    const reindex = claim !== undefined && (indexedAt === undefined || now - indexedAt >= CLAIM_CHECK_MS);
    let wake = next === null ? null : Math.max(next, now + SWEEP_GAP_MS);
    if (claim) {
      // Not due, the last write was less than a day ago, so its day ends after now. Due, it is now, so the next is in a
      // day; one that fails now is tried again then.
      const daily = reindex || indexedAt === undefined ? now + CLAIM_CHECK_MS : indexedAt + CLAIM_CHECK_MS;
      wake = Math.min(wake ?? Number.POSITIVE_INFINITY, daily);
    }
    if (wake !== null) await this.ctx.storage.setAlarm(wake);
    // Last, since the index, opening and sealing let other requests in: the sweep's pages and its count are storage's
    // alone.
    if (claim && reindex) await this.reindex(claim.id, now);
    if (claim) await this.reseal();
  }

  /// The daily check's write into the index (item 109a). An address writes itself there at its first claim only, not at
  /// every new secret, since every Mac's claims would otherwise wait on the one index; this puts back, within a day, an
  /// address the index lost meanwhile (the operator's walk can drop one whose first claim was still out). The time is kept
  /// only if the claim is still there after the index answered, so a release meanwhile leaves nothing behind.
  private async reindex(id: string, now: number): Promise<void> {
    if (!(await this.indexAs("PUT", id))) return;
    const claim = await this.ctx.storage.get<StoredClaim>("claim");
    if (claim?.id === id) await this.ctx.storage.put(INDEXED_AT, now);
  }

  /// Every id still remembered is read 128 at a time, never all at once: those past their time are deleted page by page,
  /// and the rest are counted, which mends `seenCount` should it ever have drifted. Says when the next one is due.
  private async sweepSeen(now: number): Promise<number | null> {
    let live = 0;
    let next: number | null = null;
    let after: string | undefined;
    for (;;) {
      const page = await this.ctx.storage.list<number>({ prefix: "seen:", limit: SEEN_PAGE, ...(after === undefined ? {} : { startAfter: after }) });
      const stale: string[] = [];
      for (const [key, until] of page) {
        after = key;
        if (until <= now) stale.push(key);
        else {
          live++;
          next = Math.min(next ?? until, until);
        }
      }
      if (stale.length > 0) await this.ctx.storage.delete(stale);
      if (page.size < SEEN_PAGE) break;
    }
    if (live > 0) await this.ctx.storage.put(SEEN_COUNT, live);
    else await this.ctx.storage.delete(SEEN_COUNT);
    return next;
  }

  /// Seals the secret again under the vault's current key when it is sealed under another, through the vault's own
  /// re-sealing (reseal.ts), which writes only if the claim still holds the seal it opened: a new secret the Mac sent
  /// meanwhile, or a release, is left as it is. A seal neither configured key opens is left too, since a key put back
  /// opens it; its deliveries are answered 503 until then, or until the Mac gives the address a new secret. Says what it
  /// did, or null when there is no current key to seal under.
  private async reseal(): Promise<ResealCount | null> {
    const key = this.hookEnv.CRED_KEY;
    if (!key) return null;
    try {
      return await resealStore(claimResealStore(this.ctx.storage), { CRED_KEY: key, CRED_KEY_PREVIOUS: this.hookEnv.CRED_KEY_PREVIOUS });
    } catch {
      // A setting that is not a key: nothing was written, and the next check tries again.
      return null;
    }
  }

  /// The operator's re-seal reaching this address through the index (hooks-reseal.ts, item 109a): the secret sealed again
  /// under the current key now, not at the daily check, and that check set again should it have been lost. Answers
  /// `{ held: false }` for an address that holds no claim, which the walk then drops from the index (a claim kept plain is
  /// forgotten here, as at a delivery), or `{ held: true }` with the vault's counts, the unreadable ones as a number: a
  /// count is all the operator needs, and nothing here names the Mac. 503 when the vault has no usable key.
  private async resealNow(): Promise<Response> {
    const claim = await this.ctx.storage.get<StoredClaim>("claim");
    if (claim && !isSealedClaim(claim)) await this.forget();
    if (!claim || !isSealedClaim(claim)) return Response.json({ held: false });
    await this.alarmBy(Date.now() + CLAIM_CHECK_MS);
    const count = await this.reseal();
    if (count === null) return Response.json({ error: "vault_not_configured" }, { status: 503 });
    const { resealed, current, unreadable, remaining } = count;
    return Response.json({ held: true, resealed, current, unreadable: unreadable.length, remaining });
  }

  /// The relay object of the Mac that made the address keeps it for that Mac: a new address, a new secret for it, or (from
  /// the same Mac only) another kind. An address another Mac holds is refused with 409; with 256 random bits that is
  /// never chance. The secret is kept only sealed: with no vault key, or a setting that is not one, nothing is kept and
  /// the answer is 503 (the Mac hears `hook_failed`). The address's first claim writes it into the index of addresses
  /// before the claim is kept; a later one does not write there (item 109a), and the daily check (`reindex`) puts back
  /// one the index lost.
  private async claim(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => null)) as Partial<Record<keyof StoredClaim, unknown>> | null;
    if (body === null || typeof body !== "object" || typeof body.id !== "string" || !HOOK_ID.test(body.id) ||
        typeof body.host !== "string" || !RELAY_DIGEST.test(body.host) || typeof body.kind !== "string" ||
        !HOOK_KINDS.has(body.kind) || typeof body.secret !== "string" || !HOOK_SECRET.test(body.secret)) {
      return empty(400);
    }
    let sealed: SealedSecret;
    try {
      sealed = await sealSecret(body.secret, this.hookEnv.CRED_KEY ?? "");
    } catch {
      return empty(503);
    }
    const now = Date.now();
    // Both before the claim is written, so a failure of either leaves the claim held before exactly as it was, its secret
    // included, and the Mac hears `hook_failed` (item 109a): the address's daily check, and, at its first claim, its place
    // in the index the operator's re-seal walks. Neither does harm if the write then does not happen: the check finds
    // nothing to do, and the walk drops an address that holds no claim. An address that never wrote itself there is the
    // one with no `indexedAt`: every claim this code kept wrote one with it, and a release forgets both.
    try {
      await this.alarmBy(now + CLAIM_CHECK_MS);
    } catch {
      return empty(503);
    }
    const first = (await this.ctx.storage.get<number>(INDEXED_AT)) === undefined;
    if (first && !(await this.indexAs("PUT", body.id))) return empty(503);
    // Sealing and the index let other requests in, so what is held is read only now: from here to the write only storage
    // is awaited.
    const held = await this.ctx.storage.get<StoredClaim>("claim");
    if (held && (held.host !== body.host || held.id !== body.id)) return empty(409);
    const claim = { id: body.id, host: body.host, kind: body.kind as HookKind, sealed, at: Math.floor(now / 1000) } satisfies Claim;
    await this.ctx.storage.put(first ? { claim, [INDEXED_AT]: now } : { claim });
    return empty(200);
  }

  /// Adds this address to the index of addresses that hold a claim (hook-index.ts), or takes it out. Says whether the
  /// index took it.
  private async indexAs(method: "PUT" | "DELETE", id: string): Promise<boolean> {
    const index = this.hookEnv.HOOK_INDEX;
    if (!index) return false;
    try {
      const answer = await index.get(index.idFromName(HOOK_INDEX_NAME)).fetch(new Request("https://hook-index/addresses", {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: [id] }),
      }));
      return answer.status === 200;
    } catch {
      return false;
    }
  }

  /// The Mac stopped the address (or its relay object forgot the Mac): everything goes, the secret with it.
  private async release(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => null)) as { host?: unknown } | null;
    if (typeof body?.host !== "string" || !RELAY_DIGEST.test(body.host)) return empty(400);
    const held = await this.ctx.storage.get<StoredClaim>("claim");
    if (held && held.host !== body.host) return empty(409);
    await this.forget();
    return empty(200);
  }

  private async forget(): Promise<void> {
    const claim = await this.ctx.storage.get<StoredClaim>("claim");
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    // Out of the index too, at best effort: an address left in it holds no claim, which the operator's walk finds and
    // drops.
    if (typeof claim?.id === "string") await this.indexAs("DELETE", claim.id);
  }

  private async alarmBy(time: number): Promise<void> {
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm === null || alarm > time) await this.ctx.storage.setAlarm(time);
  }

  private async deliver(request: Request): Promise<Response> {
    const env = this.hookEnv;
    // The Worker asked already; this keeps the address shut on its own.
    if (!hooksEnabled(env)) return empty(503);
    const claim = await this.ctx.storage.get<StoredClaim>("claim");
    // An address nobody keeps answers what a wrong signature answers.
    if (!claim) return empty(401);
    if (!isSealedClaim(claim)) {
      // A secret kept plain is never used: the address forgets it, and answers as one nobody keeps.
      await this.forget();
      return empty(401);
    }
    let secret: string;
    try {
      secret = await openSecret(claim.sealed, env.CRED_KEY ?? "", env.CRED_KEY_PREVIOUS);
    } catch {
      // No vault key, or a seal neither configured key opens: nothing can be checked now. The claim stays as it is (a key
      // put back opens it), and the sender tries again.
      return empty(503);
    }
    const answer = await this.take(claim, secret, request);
    // A seal that opened only under the previous key is sealed again under the current one now (item 109a), so every
    // address that hears anything after a rotation is mended at once, not only at its daily check.
    if (claim.sealed.keyTag !== (await keyTag(env.CRED_KEY ?? "").catch(() => null))) await this.reseal();
    return answer;
  }

  /// Checks one delivery with the address's open secret and hands it to the Mac's relay object.
  private async take(claim: Claim, secret: string, request: Request): Promise<Response> {
    const env = this.hookEnv;
    const raw = await request.arrayBuffer();
    const now = Date.now();
    const checked = claim.kind === "github"
      ? await checkGitHub(secret, raw, request.headers, now)
      : await checkStripe(secret, raw, request.headers, now);
    if ("answer" in checked) return empty(checked.answer);
    const seen = `seen:${checked.delivery}`;
    if ((await this.ctx.storage.get(seen)) !== undefined) return empty(200);
    const count = (await this.ctx.storage.get<number>(SEEN_COUNT)) ?? 0;
    if (count >= HookObject.maxSeen) return empty(429);
    // Written before anything outside storage is awaited, so a second copy arriving meanwhile finds it, and in one write
    // with the count.
    await this.ctx.storage.put({ [seen]: now + SEEN_MS, [SEEN_COUNT]: count + 1 });
    // The daily check, not the id's own time, so a delivery also mends a check that was lost (item 109a).
    await this.alarmBy(now + CLAIM_CHECK_MS);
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
      await this.unsee(seen);
      return empty(503);
    }
    return empty(200);
  }

  /// Forgets one id written a moment ago, with its count, in one write. An address released while the relay was asked has
  /// forgotten both already, and is left empty.
  private async unsee(seen: string): Promise<void> {
    if ((await this.ctx.storage.get(seen)) === undefined) return;
    const count = (await this.ctx.storage.get<number>(SEEN_COUNT)) ?? 1;
    await Promise.all([this.ctx.storage.delete(seen), this.ctx.storage.put(SEEN_COUNT, Math.max(0, count - 1))]);
  }
}
