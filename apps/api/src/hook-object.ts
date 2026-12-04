import { DurableObject } from "cloudflare:workers";
import { verifyStripeSignature } from "./connectors/stripe";
import { keyTag, openSecret, sealSecret, type SealedSecret } from "./cred-crypto";
import { HOOK_INDEX_NAME } from "./hook-index";
import { DELIVERY_ID, HOOK_ASK, HOOK_EVENTS, HOOK_ID, HOOK_KINDS, HOOK_NOT_KEPT, HOOK_SECRET, type HookKind, hooksEnabled } from "./hooks";
import { RELAY_DIGEST } from "./relay";
import { type ResealCount, resealStore, type ResealStore, sameSeal } from "./reseal";

/// One webhook address (item 109, hooks.ts), named `hook:<id>`. It keeps only these: `claim` (which Mac the address
/// belongs to, by host id, its kind and its secret, sealed, the secret before it until the Mac confirms the new one, and
/// the version of the Mac's ask that gave it; see `Claim`),
/// which only that Mac's relay object writes, over the Mac's authenticated socket; `indexedAt`, when it last wrote itself
/// into the index of addresses (item 109a); `seen:<delivery id>`, the senders' own ids it took, each for SEEN_MS;
/// `seenCount`, how many of those it holds; `takenInHour`, how many it took in this clock hour (item 109b); and
/// `sealTold`, set while its relay object was last told that the seal does not open (item 109b).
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
/// that starts nothing (a ping, another event, a repeat); 429 when the address took as many deliveries as it may this
/// clock hour (`perHour`), or remembers as many ids as it may (`maxSeen`); 503 when the relay could not take it, or the
/// secret cannot be opened, so the sender may try again.

/// `before` is the secret the address had before its Mac gave it a new one (item 109b, the reviewers' case 3(d)), kept
/// sealed beside it until the Mac confirms that it holds the new one (`confirm`) or a delivery signed with the new one
/// comes. The Mac shows a new GitHub secret only once the relay's answer reached it in time, and confirms it only once its
/// page showed it, so a new secret whose answer was lost, or came while no page could show it, is one nobody holds, while
/// GitHub still signs with the one before; deliveries signed with that one are taken meanwhile, so the card's Ready stays
/// true. The Mac then reverts it (`revert`, item 109c): the claim goes back to the secret before as its only one, so the
/// rotation does not stay half done with a secret nobody holds.
///
/// `fresh` marks a secret that replaced another and that nothing has shown its sender holds yet (item 109b): set by every
/// claim but an address's first, and gone with `before` at the confirm, the revert or the first delivery signed with it.
/// While it is fresh the secret its sender is known to hold is the one before, so the address tells its relay object, as
/// it tells a seal that does not open, when no `before` is kept beside it (the one it replaced opened under no configured
/// key) or the one kept no longer opens (item 109c), and the Mac's card goes on asking for a secret (`asksFor`). `ask` is
/// the version the Mac's `hook` named (hooks.ts HOOK_ASK), which its `confirm` or `revert` must name.
type Claim = {
  id: string; host: string; kind: HookKind; sealed: SealedSecret; before?: SealedSecret; fresh?: true; ask?: string; at: number;
};
/// What storage may hold under `claim`. Item 109's first code kept the secret itself, with no seal (see `isSealedClaim`).
type StoredClaim = Omit<Claim, "sealed" | "before"> & { sealed?: unknown; before?: unknown; secret?: unknown };
/// A clock hour (hours since 1970) and how many deliveries the address took in it (item 109b).
type HourCount = { hour: number; count: number };
/// One of the claim's two seals as the vault's re-sealing reaches it: the secret now, or the one before it.
type SealRecord = { id: "sealed" | "before"; sealed: SealedSecret };

const DAY_MS = 86_400_000;
const HOUR_MS = 60 * 60_000;
/// How long a delivery's id is remembered: longer than either freshness window below with the clock's slack, so a copy
/// that passes a window always meets the record of the first. Four days, since Stripe's window is three and an hour
/// (item 109a).
export const SEEN_MS = 4 * DAY_MS;
/// GitHub signs no time. A pull request's `created_at` is inside the signed body and is when it opened, which for
/// `opened` is seconds before the first delivery. GitHub never retries by itself, but the person may press Redeliver on
/// the webhook's Recent Deliveries, which sends the same body again, for deliveries of the last three days: after a Mac
/// away longer than the relay holds a delivery (a day), that is how a missed pull request still starts its run (item
/// 274). So the window is Stripe's, three days and an hour, still inside SEEN_MS, so a copy that passes it meets the
/// record of the first unless the relay let the first go untaken (`unseen`). Item 109 held it to one day.
export const GITHUB_FRESH_MS = 3 * DAY_MS + HOUR_MS;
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
const TAKEN_IN_HOUR = "takenInHour";
const SEAL_TOLD = "sealTold";
/// Storage deletes at most 128 keys a call, so the sweep reads its records 128 at a time.
const SEEN_PAGE = 128;

type HookEnv = {
  RELAY: DurableObjectNamespace;
  /// This object's own namespace, to tell that an id the walk names is this address's (`resealNow`).
  HOOK?: DurableObjectNamespace;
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
  return !("secret" in held) && isSeal(held.sealed) && (held.before === undefined || isSeal(held.before));
}

function isSeal(value: unknown): value is SealedSecret {
  const sealed = value as Partial<SealedSecret> | null | undefined;
  return typeof sealed === "object" && sealed !== null && typeof sealed.keyTag === "string" &&
    typeof sealed.iv === "string" && typeof sealed.data === "string";
}

/// The address's sealed records as the vault's re-sealing reaches them (reseal.ts): its claim's secret, and the one before
/// it while that is kept (item 109b), so a rotation of the key leaves neither under a key about to be retired. Each is
/// written back into the claim as it stands then, which only storage is awaited for.
function claimResealStore(storage: DurableObjectStorage): ResealStore<SealRecord> {
  const held = async (): Promise<Claim | undefined> => {
    const claim = await storage.get<StoredClaim>("claim");
    return claim && isSealedClaim(claim) ? claim : undefined;
  };
  const recordsOf = (claim: Claim): SealRecord[] =>
    [{ id: "sealed", sealed: claim.sealed }, ...(claim.before ? [{ id: "before" as const, sealed: claim.before }] : [])];
  return {
    live: async () => {
      const claim = await held();
      return claim ? recordsOf(claim) : [];
    },
    reread: async (id) => {
      const claim = await held();
      return claim ? recordsOf(claim).find((record) => record.id === id) : undefined;
    },
    write: async (record) => {
      const claim = await held();
      if (claim) await storage.put("claim", { ...claim, [record.id]: record.sealed });
    },
  };
}

/// The seal a new secret keeps beside it (item 109b): the last its sender held for certain, which is the one kept already
/// while the secret being replaced is still fresh, else that secret; and only one a configured key opens (`open`, their
/// tags), since one no key opens could check nothing. A secret nothing showed its sender holds is never kept, so a secret
/// given after one whose answer was lost replaces that one, never the one before it.
function keptBefore(held: Claim, open: ReadonlySet<string>): SealedSecret | undefined {
  const last = held.fresh ? held.before : held.sealed;
  return last !== undefined && open.has(last.keyTag) ? last : undefined;
}

/// The claim's secrets as the configured keys open them (item 109c): the secret now, and the one before it while that is
/// kept, each null when no configured key opens its seal.
type Opened = { secret: string | null; previous: string | null };

/// Whether the Mac's card should ask for a secret (items 109b, 109c): the secret the address's sender is known to hold does
/// not open. Once the secret is settled that is the secret itself. While it is fresh nothing has shown that the sender
/// holds it, so it is the secret before: a fresh secret with no secret before kept, or with one no configured key opens
/// any more, asks, as a settled secret whose seal does not open does. A fresh secret whose own seal does not open while the
/// one before does asks nothing (a vault rolled back past the key the new one was sealed under): deliveries signed with
/// the one before are taken meanwhile (`take`).
function asksFor(claim: Claim, opened: Opened): boolean {
  return claim.fresh === true ? opened.previous === null : opened.secret === null;
}

/// Whether a check found the delivery signed with the secret it was given: every answer but 401 comes after the
/// signature held (`checkGitHub`, `checkStripe`).
function signedWith(checked: Checked): boolean {
  return !("answer" in checked) || checked.answer !== 401;
}

/// Where a claim keeps the secret a delivery was signed with (`keeps`): as its secret now, or as the one before it.
type Kept = { claim: Claim; slot: "sealed" | "before" };

export class HookObject extends DurableObject {
  /// At most this many deliveries taken by one address in a clock hour (item 109b), static so tests can shorten it. A host
  /// id needs no account (threat model RT-1), so anyone can own an address with a secret they chose and sign unique
  /// deliveries to it, and a real burst (a sale) can come as fast. Past it a new delivery is answered 429 and remembered
  /// nowhere, and the next clock hour takes it: Stripe tries again by itself for three days. A hundred an hour is more
  /// runs than one person can follow, and the relay holds only the newest ten of an address while its Mac is away
  /// (relay-object.ts).
  static perHour = 100;
  /// At most this many ids remembered at once by one address (item 109a), static so tests can shorten it; without a bound
  /// its records would grow with every delivery. It is above what `perHour` lets in while an id is remembered: an id is
  /// kept SEEN_MS, 96 hours, and the sweep may leave it up to SWEEP_GAP_MS longer, so the ids remembered at once came in
  /// over at most 97 hours, which touch at most 98 clock hours of 100 each, 9,800 (CodeRabbit on #161). So an address
  /// that keeps within the hour's allowance never reaches it, and a burst is refused for the rest of its hour, not for
  /// the days until its ids are forgotten (item 109b). Ten thousand
  /// ids are under a megabyte, and the hourly sweep reads them in at most 79 pages. Past it a new delivery is answered
  /// 429 too. No id is ever forgotten early to make room, so every copy of a delivery that was taken still meets its
  /// record, and the one refused started nothing: a delivery still starts at most one run.
  static maxSeen = 10_000;
  /// The time a delivery is checked and counted at, static so a test can hold it: one that fills an hour's allowance must
  /// see a single clock hour throughout, which a real clock turning between its deliveries would not give (CodeRabbit on
  /// #161).
  static clock: () => number = () => Date.now();

  /// How many claims are between their start and their write (item 109b). An address whose first claim is still out holds
  /// no claim yet, so the operator's walk must not take it for one that holds none (`resealNow`). It goes with the
  /// instance, and so do the claims it counts.
  private claimsOut = 0;
  /// Bumped by every `forget` (item 109b). A claim notes it as it starts and is not written if it moved meanwhile: a release
  /// that came while the claim waited (on the index, or past the relay's deadline) let the address go after the claim was
  /// asked, and writing it then would leave a claim nobody keeps, with no daily check (`forget` deleted it).
  private forgets = 0;
  /// The address's writes into the index of addresses, one at a time in the order they were asked (item 109b), so a
  /// removal (`resealNow`, `forget`) and a claim's addition cannot cross on the way and leave a held claim out of it.
  private indexTurn: Promise<unknown> = Promise.resolve();
  /// By id remembered, the delivery now waiting on the relay that wrote it (CodeRabbit on #161), so a delivery the relay did
  /// not take gives back only its own: a release while the relay was asked forgets every id, and a retry signed with a
  /// secret given since may write the same id again, which the first must then leave as it is. It goes with the instance,
  /// and so do the deliveries it names.
  private readonly holders = new Map<string, object>();

  private get hookEnv(): HookEnv {
    return this.env as unknown as HookEnv;
  }

  /// Seven internal routes, which only this Worker's own code can reach (a Durable Object has no public address): the relay
  /// object's claim, confirmation, revert (item 109c), release and letting go of a delivery the Mac never took (item
  /// 274), the Worker's delivery, and the operator's re-seal (hooks-reseal.ts).
  override async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/claim" && request.method === "PUT") return this.claim(request);
    if (pathname === "/claim" && request.method === "DELETE") return this.release(request);
    if (pathname === "/confirm" && request.method === "POST") return this.confirm(request);
    if (pathname === "/revert" && request.method === "POST") return this.revert(request);
    if (pathname === "/delivery" && request.method === "POST") return this.deliver(request);
    if (pathname === "/reseal" && request.method === "POST") return this.resealNow(request);
    if (pathname === "/unseen" && request.method === "POST") return this.unseen(request);
    return empty(404);
  }

  /// Forgets the ids remembered longer than SEEN_MS, a page at a time, and counts those left; forgets everything when the
  /// claim keeps its secret plain (`isSealedClaim`); seals the secret again when the vault's key has rotated; once a day
  /// (the daily check) asks the Mac's relay object whether it still keeps the address, telling it whether the seal opens,
  /// and forgets the address if it does not (item 109b), or else writes it into the index again; and wakes again, for
  /// the ids no sooner than SWEEP_GAP_MS, and while it holds a claim at least every CLAIM_CHECK_MS and when the next
  /// daily check is due, which a sweep in between does not put off.
  override async alarm(): Promise<void> {
    // Noted first (CodeRabbit on #161): a release while the daily check waits on the relay queues the address's removal
    // from the index, and the check's own write there must not be queued after it (`dailyCheck`).
    const forgets = this.forgets;
    const now = Date.now();
    const next = await this.sweepSeen(now);
    const claim = await this.ctx.storage.get<StoredClaim>("claim");
    if (claim && !isSealedClaim(claim)) return this.forget();
    const indexedAt = await this.ctx.storage.get<number>(INDEXED_AT);
    const due = claim !== undefined && (indexedAt === undefined || now - indexedAt >= CLAIM_CHECK_MS);
    let wake = next === null ? null : Math.max(next, now + SWEEP_GAP_MS);
    if (claim) {
      // Not due, the last write was less than a day ago, so its day ends after now. Due, it is now, so the next is in a
      // day; one that fails now is tried again then.
      const daily = due || indexedAt === undefined ? now + CLAIM_CHECK_MS : indexedAt + CLAIM_CHECK_MS;
      wake = Math.min(wake ?? Number.POSITIVE_INFINITY, daily);
    }
    if (wake !== null) await this.ctx.storage.setAlarm(wake);
    if (!claim) return;
    // After the sweep, since opening, sealing, the relay and the index let other requests in: the sweep's pages and its
    // count are storage's alone. The re-seal comes before the relay and the index (item 109b): retiring the previous key
    // waits on it, and either of those may be slow.
    const count = await this.reseal();
    if (!due) return;
    // Read again: the re-seal may have written the claim under the new key, and the daily check's guards compare seals with
    // the claim as it is stored now (CodeRabbit on #161). One let go meanwhile is not checked.
    const held = await this.ctx.storage.get<StoredClaim>("claim");
    if (held && isSealedClaim(held)) await this.dailyCheck(held, count, now, forgets);
  }

  /// The daily check's calls out (items 109a and 109b). The relay object of the address's Mac says whether it still keeps
  /// the address: an address whose release never arrived (the relay forgot the Mac, or the release failed) is forgotten
  /// within a day, so none wakes daily for ever or stays in the index (threat model RT-1). It hears too whether the card
  /// should ask for the secret again: the secret its sender is known to hold does not open (`asksFor`). A relay that does
  /// not answer leaves the address as it is, to ask again the next day. Then the address writes itself into the index of
  /// addresses again, unless it was let go since the alarm began (`forgets`, the count it noted then).
  private async dailyCheck(claim: Claim, count: ResealCount | null, now: number, forgets: number): Promise<void> {
    // With no key to seal under, the vault cannot say whether a seal opens, so the relay is told what it was told last.
    // Otherwise the claim as it is stored now is opened (item 109c), not read from the re-seal's count, which names only a
    // seal under another key than the current one, and was taken before the claim was read again.
    const asks = count === null ? null : asksFor(claim, await this.openClaim(claim));
    const heard = await this.tellRelay(claim, asks, true);
    if (heard === "gone") {
      await this.forgetIfStill(claim);
      return;
    }
    // Let go while the relay answered (CodeRabbit on #161): the release queued the address's removal from the index, and a
    // write queued after it would put back an address that holds no claim. Nothing is awaited between this and the write
    // being queued, so a release that comes later queues its removal after the write.
    if (this.forgets !== forgets) return;
    await this.reindex(claim.id, now);
  }

  /// The daily check's write into the index (item 109a). An address writes itself there at its first claim only, not at
  /// every new secret, since every Mac's claims would otherwise wait on the one index; this puts back, within a day, an
  /// address the index lost meanwhile. The time is kept only if the claim is still there after the index answered, so a
  /// release meanwhile leaves nothing behind.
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

  /// Seals the secret, and the one before it while that is kept, again under the vault's current key when either is sealed
  /// under another, through the vault's own re-sealing (reseal.ts), which writes only if the claim still holds the seal
  /// it opened: a new secret the Mac sent meanwhile, or a release, is left as it is. A seal neither configured key opens
  /// is left too, since a key put back opens it; its deliveries are answered 503 until then, or until the Mac gives the
  /// address a new secret. Says what it did, by seal (`unreadable` names `sealed` or `before`), or null when there is no
  /// current key to seal under.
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

  /// The operator's re-seal reaching this address through the index (hooks-reseal.ts, item 109a), with `{ id }`, the id the
  /// index holds for it: the secret sealed again under the current key now, not at the daily check, and that check set
  /// again should it have been lost. Answers `{ held: true }` with the counts, by seal: what the re-seal did (`resealed`,
  /// `current`), and, from the claim as it is stored once it is done, how many seals still need the previous key
  /// (`remaining`) and how many no configured key opens (`unreadable`), which need no key that is set. Both come from
  /// storage then, not from what the re-seal found as it began (item 109b, CodeRabbit on #161): a new secret written while
  /// it worked can move a seal from one slot to the other, and a count taken from both could cancel a seal that still
  /// needs the previous key. A count is all the operator needs, and nothing here names the Mac. 503 when the vault has no
  /// usable key.
  ///
  /// An address that holds no claim takes itself out of the index and answers `{ held: false }` (item 109b). The walk used
  /// to take such an id out itself, after its whole page had answered, which could remove a claim written meanwhile (the
  /// reviewers' race): here the removal is queued with the address's own writes into the index (`indexAs`), so a claim
  /// that starts after it adds itself back after it. One whose first claim is still out holds no claim yet and answers
  /// 503, as an address that did not answer, so the walk counts it as remaining and keeps it. A claim kept plain is
  /// forgotten here, as at a delivery.
  private async resealNow(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
    const id = typeof body?.id === "string" && HOOK_ID.test(body.id) ? body.id : null;
    const claim = await this.ctx.storage.get<StoredClaim>("claim");
    if (claim && !isSealedClaim(claim)) {
      await this.forget();
      return Response.json({ held: false });
    }
    if (!claim) {
      if (this.claimsOut > 0) return Response.json({ error: "claim_out" }, { status: 503 });
      if (id !== null && this.isMine(id)) await this.indexAs("DELETE", id);
      return Response.json({ held: false });
    }
    await this.alarmBy(Date.now() + CLAIM_CHECK_MS);
    const count = await this.reseal();
    if (count === null) return Response.json({ error: "vault_not_configured" }, { status: 503 });
    const tags = await this.openTags();
    const now = await keyTag(this.hookEnv.CRED_KEY ?? "").catch(() => null);
    let remaining = 0;
    let unreadable = 0;
    for (const record of await claimResealStore(this.ctx.storage).live()) {
      if (record.sealed.keyTag === now) continue;
      if (tags.has(record.sealed.keyTag)) remaining++;
      else unreadable++;
    }
    return Response.json({ held: true, resealed: count.resealed, current: count.current, unreadable, remaining });
  }

  /// Whether `id` is this address's own, so the walk's id can never take another address out of the index.
  private isMine(id: string): boolean {
    const namespace = this.hookEnv.HOOK;
    return namespace !== undefined && namespace.idFromName(`hook:${id}`).equals(this.ctx.id);
  }

  /// The relay object of the Mac that made the address keeps it for that Mac: a new address, a new secret for it, or (from
  /// the same Mac only) another kind. An address another Mac holds is refused with 409; with 256 random bits that is
  /// never chance. The secret is kept only sealed: with no vault key, or a setting that is not one, nothing is kept and
  /// the answer is 503 (the Mac hears `hook_failed`). The address's first claim writes it into the index of addresses
  /// before the claim is kept; a later one does not write there (item 109a), and the daily check (`reindex`) puts back
  /// one the index lost. A new secret of the same kind keeps the one before it beside it (`before`, item 109b) until the
  /// Mac confirms the new one, under the version its `hook` named (`ask`, optional for a Mac that names none). A claim
  /// during which the address was let go is not written (`forgets`, item 109b).
  private async claim(request: Request): Promise<Response> {
    // Counted, and the releases noted, before the body is read (item 109b): reading it lets other requests in, and a
    // release that comes then let the address go after this claim was asked.
    const forgets = this.forgets;
    this.claimsOut++;
    try {
      const body = (await request.json().catch(() => null)) as Partial<Record<keyof StoredClaim, unknown>> | null;
      if (body === null || typeof body !== "object" || typeof body.id !== "string" || !HOOK_ID.test(body.id) ||
          typeof body.host !== "string" || !RELAY_DIGEST.test(body.host) || typeof body.kind !== "string" ||
          !HOOK_KINDS.has(body.kind) || typeof body.secret !== "string" || !HOOK_SECRET.test(body.secret) ||
          (body.ask !== undefined && (typeof body.ask !== "string" || !HOOK_ASK.test(body.ask)))) {
        return empty(400);
      }
      return await this.claimAs(forgets, body.id, body.host, body.kind as HookKind, body.secret, body.ask);
    } finally {
      this.claimsOut--;
    }
  }

  private async claimAs(forgets: number, id: string, host: string, kind: HookKind, secret: string, ask: string | undefined):
    Promise<Response> {
    let sealed: SealedSecret;
    try {
      sealed = await sealSecret(secret, this.hookEnv.CRED_KEY ?? "");
    } catch {
      return empty(503);
    }
    const now = Date.now();
    // Both before the claim is written, so a failure of either leaves the claim held before exactly as it was, its secret
    // included, and the Mac hears `hook_failed` (item 109a): the address's daily check, and, at its first claim, its place
    // in the index the operator's re-seal walks. Neither does harm if the write then does not happen: the check finds
    // nothing to do, and an address that holds no claim takes itself out of the index when the walk reaches it (item
    // 109b). An address that never wrote itself there is the
    // one with no `indexedAt`: every claim this code kept wrote one with it, and a release forgets both.
    try {
      await this.alarmBy(now + CLAIM_CHECK_MS);
    } catch {
      return empty(503);
    }
    const first = (await this.ctx.storage.get<number>(INDEXED_AT)) === undefined;
    if (first && !(await this.indexAs("PUT", id))) return empty(503);
    const open = await this.openTags();
    // Sealing, the index and the keys' tags let other requests in, so what is held is read only now: from here to the
    // write only storage is awaited.
    const held = await this.ctx.storage.get<StoredClaim>("claim");
    // Let go meanwhile: the relay gave up on this claim and released the address (its deadline), or its Mac stopped it.
    if (this.forgets !== forgets) return empty(503);
    if (held && (held.host !== host || held.id !== id)) return empty(409);
    const before = held && isSealedClaim(held) && held.kind === kind ? keptBefore(held, open) : undefined;
    const claim = {
      id, host, kind, sealed, ...(before ? { before } : {}), ...(held ? { fresh: true as const } : {}), ...(ask ? { ask } : {}),
      at: Math.floor(now / 1000),
    } satisfies Claim;
    await this.ctx.storage.put(first ? { claim, [INDEXED_AT]: now } : { claim });
    return empty(200);
  }

  /// The claim's secrets, each opened with the configured keys, or null where none opens it (item 109c).
  private async openClaim(claim: Claim): Promise<Opened> {
    const env = this.hookEnv;
    const open = (seal: SealedSecret | undefined): Promise<string | null> => seal === undefined
      ? Promise.resolve(null)
      : openSecret(seal, env.CRED_KEY ?? "", env.CRED_KEY_PREVIOUS).catch(() => null);
    return { secret: await open(claim.sealed), previous: await open(claim.before) };
  }

  /// The tags of the configured keys, current and previous: the seals the vault can open now.
  private async openTags(): Promise<Set<string>> {
    const tags = new Set<string>();
    for (const key of [this.hookEnv.CRED_KEY, this.hookEnv.CRED_KEY_PREVIOUS]) {
      if (key) tags.add(await keyTag(key).catch(() => ""));
    }
    tags.delete("");
    return tags;
  }

  /// The Mac holds the secret its `hook` `ask` gave (item 109b): its relay object passes on the Mac's `confirm`, sent once
  /// its page showed the secret, so the secret is no longer fresh and the one before it is no longer taken. 200 once the
  /// claim holds that secret settled, and its seal opens; 404 for an address that holds no claim; 409 for another Mac's,
  /// when the claim now holds another secret, which its own `confirm` settles, or when its seal does not open. The relay
  /// object takes the 200 as saying the seal opens, and stops the card asking for a secret, so a seal that does not open
  /// is never answered 200: a confirm sent again after a key was lost (its first acknowledgement lost on the way) would
  /// otherwise stop a card that must go on asking (CodeRabbit on #161). The seal is opened, not only matched by the tag
  /// of its key (CodeRabbit's third review): one whose stored bytes no longer open under the key its tag names fails every
  /// delivery just the same. Nor is a seal that does not open settled, so the secret before it stays while it may be the
  /// only one that opens; that confirm is answered 503 rather than 409 (item 109c), since a key put back opens the seal,
  /// and the relay acknowledges no 503, so the Mac sends it again later and it settles then. A claim settled already has
  /// nothing left to settle, so a confirm sent again to one whose seal does not open is still 409.
  private async confirm(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => null)) as { host?: unknown; ask?: unknown } | null;
    if (typeof body?.host !== "string" || !RELAY_DIGEST.test(body.host) || typeof body.ask !== "string" ||
        !HOOK_ASK.test(body.ask)) {
      return empty(400);
    }
    const env = this.hookEnv;
    const held = await this.ctx.storage.get<StoredClaim>("claim");
    if (!held || !isSealedClaim(held)) return empty(404);
    if (held.host !== body.host || held.ask !== body.ask) return empty(409);
    const opens = await openSecret(held.sealed, env.CRED_KEY ?? "", env.CRED_KEY_PREVIOUS).then(() => true, () => false);
    // Opening lets other requests in, so the claim is read again, and from here to the write only storage is awaited. A
    // claim that still names this version holds the secret just opened: every new secret comes with a version of its
    // own, and a re-seal meanwhile keeps both the version and the secret.
    const now = await this.ctx.storage.get<StoredClaim>("claim");
    if (!now || !isSealedClaim(now)) return empty(404);
    if (now.host !== body.host || now.ask !== body.ask) return empty(409);
    const unsettled = now.before !== undefined || now.fresh === true;
    if (!opens) return empty(unsettled ? 503 : 409);
    if (unsettled) await this.ctx.storage.put("claim", settled(now));
    // The relay object lifts its mark at this 200, so what it was last told goes too: a seal that stops opening later is
    // told again at its next delivery.
    await this.ctx.storage.delete(SEAL_TOLD);
    return empty(200);
  }

  /// The Mac gave the address a new secret that no page showed (item 109c): the relay's answer to its `hook` was lost, or
  /// came after the Mac stopped waiting, or the page that asked closed before it could show it, or the app quit first.
  /// Nobody holds that secret, so no delivery will ever be signed with it to settle it, while GitHub goes on signing with
  /// the one before. The Mac's relay object passes on the Mac's `revert`, and the claim goes back to the secret before as
  /// its one secret, settled, so the rotation does not stay half done: the secret nobody holds is no longer kept, nor is
  /// the one before kept beside it for ever. Answers 200 once nothing of that `ask` is left to undo: put back now, or none
  /// there to begin with (no claim, a claim settled already, or one a newer `hook` gave, whose own confirm or revert
  /// settles it). 409 for another Mac's address, and for a fresh secret of that ask with no secret before kept to go back
  /// to (it opened under no configured key when the new one came): the card asks for a secret then (`asksFor`). 400 for a
  /// body it cannot read. Nothing is opened: the secret before goes back as it is sealed, and one that no longer opens is
  /// told to the relay at the address's next delivery or daily check, as any seal is. The version goes with the new
  /// secret, so a confirm of it sent later settles nothing.
  private async revert(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => null)) as { host?: unknown; ask?: unknown } | null;
    if (typeof body?.host !== "string" || !RELAY_DIGEST.test(body.host) || typeof body.ask !== "string" ||
        !HOOK_ASK.test(body.ask)) {
      return empty(400);
    }
    // From this read to the write only storage is awaited, so nothing changes the claim in between.
    const held = await this.ctx.storage.get<StoredClaim>("claim");
    if (!held || !isSealedClaim(held)) return empty(200);
    if (held.host !== body.host) return empty(409);
    if (held.ask !== body.ask || held.fresh !== true) return empty(200);
    if (held.before === undefined) return empty(409);
    const { before, fresh: _fresh, ask: _ask, ...rest } = held;
    await this.ctx.storage.put("claim", { ...rest, sealed: before } satisfies Claim);
    return empty(200);
  }

  /// Adds this address to the index of addresses that hold a claim (hook-index.ts), or takes it out, after every earlier
  /// write of this address there has answered (`indexTurn`). Says whether the index took it.
  private indexAs(method: "PUT" | "DELETE", id: string): Promise<boolean> {
    const index = this.hookEnv.HOOK_INDEX;
    if (!index) return Promise.resolve(false);
    const write = this.indexTurn.then(async () => {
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
    });
    this.indexTurn = write;
    return write;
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

  /// Item 274: the Mac's relay object let go a delivery the Mac never took (`letGoUntaken` in relay-object.ts), handed
  /// over at `at` (seconds). Its id is forgotten, with its place in the count of ids (not in the hour's allowance, which it
  /// used), so a redelivery inside the freshness window is taken and reaches the Mac. Only the record that hand-over
  /// wrote is forgotten: one written in another second is a later copy's, taken since, and one whose delivery is being
  /// handed over now is that copy's. Asked by any but the claim's own Mac's relay object, it forgets nothing (409).
  private async unseen(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => null)) as { host?: unknown; id?: unknown; at?: unknown } | null;
    if (typeof body?.host !== "string" || !RELAY_DIGEST.test(body.host) || typeof body.id !== "string" ||
        !DELIVERY_ID.test(body.id) || typeof body.at !== "number" || !Number.isSafeInteger(body.at)) {
      return empty(400);
    }
    const claim = await this.ctx.storage.get<StoredClaim>("claim");
    if (!claim || claim.host !== body.host) return empty(409);
    // Only GitHub's: its Redeliver, pressed by hand days later, is what this is for. A Stripe event resent from its
    // Dashboard (a payment that succeeded, say) keeps meeting its record, so a Mac whose own record of it is gone does
    // not run its workflow a second time (the review of #387, 4 Dec 2026).
    if (claim.kind !== "github") return empty(200);
    const seen = `seen:${body.id}`;
    if (this.holders.has(seen)) return empty(200);
    const until = await this.ctx.storage.get<number>(seen);
    if (typeof until !== "number" || Math.floor((until - SEEN_MS) / 1000) !== body.at) return empty(200);
    const count = (await this.ctx.storage.get<number>(SEEN_COUNT)) ?? 1;
    await Promise.all([this.ctx.storage.delete(seen), this.ctx.storage.put(SEEN_COUNT, Math.max(0, count - 1))]);
    return empty(200);
  }

  private async forget(): Promise<void> {
    // First, before anything is awaited, so a claim out meanwhile sees it however this goes.
    this.forgets++;
    const claim = await this.ctx.storage.get<StoredClaim>("claim");
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    // Out of the index too, at best effort: an address left in it holds no claim, and takes itself out when the
    // operator's walk reaches it (`resealNow`).
    if (typeof claim?.id === "string") await this.indexAs("DELETE", claim.id);
  }

  /// Forgets the address only if it still holds `claim`'s secret: a new claim written while the relay was asked is one
  /// the Mac's relay object keeps now. Says whether it forgot it.
  private async forgetIfStill(claim: Claim): Promise<boolean> {
    const now = await this.ctx.storage.get<StoredClaim>("claim");
    if (!now || !isSealedClaim(now) || !sameSeal(now.sealed, claim.sealed)) return false;
    await this.forget();
    return true;
  }

  /// Tells the Mac's relay object whether the address's card should ask for a secret (items 109b, 109c): the secret its
  /// sender is known to hold opens under no configured key (`asksFor`). It hears back whether the relay still keeps the
  /// address: `listed`, `gone` (410, the relay's own word that the Mac no longer keeps it), or `unknown` (no answer, 503
  /// while webhooks are off there, or any other answer, such as the 404 a relay object answers for a path it does not
  /// know, which one still running code from before `/hook-check` gives: it says nothing of the address, so it never lets
  /// one go). It calls only when what the relay was last told (`sealTold`) differs, or `always` (the daily check, which
  /// asks whether the address is kept as well); `unreadable` null tells it what it was told last.
  private async tellRelay(claim: Claim, unreadable: boolean | null, always = false): Promise<"listed" | "gone" | "unknown"> {
    const told = (await this.ctx.storage.get<boolean>(SEAL_TOLD)) === true;
    const now = unreadable ?? told;
    if (!always && now === told) return "listed";
    const env = this.hookEnv;
    let status = 0;
    try {
      const answer = await env.RELAY.get(env.RELAY.idFromName(`relay:${claim.host}`)).fetch(new Request("https://relay/hook-check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hook: claim.id, unreadable: now }),
      }));
      status = answer.status;
    } catch {
      return "unknown";
    }
    if (status === HOOK_NOT_KEPT) return "gone";
    if (status !== 200) return "unknown";
    // Kept only for the claim it was about: one written meanwhile is told at its own first delivery or daily check.
    const held = await this.ctx.storage.get<StoredClaim>("claim");
    if (held && isSealedClaim(held) && sameSeal(held.sealed, claim.sealed) && now !== told) {
      if (now) await this.ctx.storage.put(SEAL_TOLD, true);
      else await this.ctx.storage.delete(SEAL_TOLD);
    }
    return "listed";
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
    // Both secrets are opened first (item 109c): the one before is checked too when the secret now does not open (a vault
    // rolled back past the key the new one was sealed under), and whether the card asks depends on both (`asksFor`).
    const opened = await this.openClaim(claim);
    if (opened.secret === null && opened.previous === null) {
      // No vault key, or seals neither configured key opens: nothing can be checked now. The claim stays as it is (a key
      // put back opens it), and the sender tries again. A seal no configured key opens is told to the Mac's relay object
      // once (item 109b), so the Mac's card asks for the secret again rather than saying Ready while every delivery is
      // refused; with no vault key at all the person can do nothing, so nothing is told.
      if (env.CRED_KEY && (await keyTag(env.CRED_KEY).then(() => true, () => false)) &&
          (await this.tellRelay(claim, true)) === "gone") {
        await this.forgetIfStill(claim);
        return empty(401);
      }
      return empty(503);
    }
    // A seal that opens again (a key put back) is told too, so the card stops asking; but not while the secret its sender
    // is known to hold does not open (`asksFor`): a fresh secret goes on asking while the one before is missing or shut,
    // until the Mac confirms it or a delivery signed with it comes, which the next delivery tells.
    if ((await this.tellRelay(claim, asksFor(claim, opened))) === "gone") {
      await this.forgetIfStill(claim);
      return empty(401);
    }
    const answer = await this.take(claim, opened.secret, opened.previous, request);
    // A seal that opened only under the previous key is sealed again under the current one now (item 109a), so every
    // address that hears anything after a rotation is mended at once, not only at its daily check; the secret before it
    // too, while that is kept (item 109b).
    const current = await keyTag(env.CRED_KEY ?? "").catch(() => null);
    if ([claim.sealed, claim.before].some((seal) => seal !== undefined && seal.keyTag !== current)) await this.reseal();
    return answer;
  }

  /// Checks one delivery with the address's open secret, or with the one before it while that is kept (`previous`), and
  /// hands it to the Mac's relay object. A delivery signed with the secret now shows that its sender holds it, so the
  /// secret is settled: no longer fresh, and the one before it no longer kept (item 109b). The secret now is null when no
  /// configured key opens it (item 109c, a vault rolled back past the key the new secret was sealed under): a delivery
  /// signed with the one before is still taken then, and one signed with neither is answered 503, as when nothing opens,
  /// since it may be signed with the secret that could not be opened, and its sender tries again once a key opens it.
  private async take(claim: Claim, secret: string | null, previous: string | null, request: Request): Promise<Response> {
    const env = this.hookEnv;
    const raw = await request.arrayBuffer();
    const now = HookObject.clock();
    const check = (key: string) => claim.kind === "github"
      ? checkGitHub(key, raw, request.headers, now)
      : checkStripe(key, raw, request.headers, now);
    let checked = secret === null ? null : await check(secret);
    const current = checked !== null && signedWith(checked);
    // The secret the delivery was signed with, and the seal it was opened from, which the claim must still keep when the
    // delivery is taken.
    let signed = secret;
    let matched: SealedSecret = claim.sealed;
    if (!current && previous !== null && claim.before !== undefined) {
      checked = await check(previous);
      signed = previous;
      matched = claim.before;
    }
    // Neither secret opened, which `deliver` answers before it gets here.
    if (checked === null || signed === null) return empty(503);
    // Signed with neither secret, or with the one before and answered without being taken: nothing to settle or take.
    if ("answer" in checked && !current) return empty(secret === null && !signedWith(checked) ? 503 : checked.answer);
    const kept = await this.keeps(matched, signed);
    // Signed with the secret the claim holds now, which settles it, however the delivery is answered (GitHub's ping too).
    // The secret is followed, not its seal, so one sealed again while the delivery was checked is settled as well
    // (CodeRabbit on #161). One signed with the secret before settles nothing, nor one whose secret a new one replaced
    // meanwhile: the new one is not shown to be held.
    if (typeof kept === "object" && kept.slot === "sealed" && (kept.claim.before !== undefined || kept.claim.fresh)) {
      await this.ctx.storage.put("claim", settled(kept.claim));
    }
    if ("answer" in checked) return empty(checked.answer);
    const seen = `seen:${checked.delivery}`;
    if (typeof kept !== "object") {
      // A copy of a delivery taken is a repeat, whatever became of the secret it was signed with since. Otherwise an
      // address let go meanwhile answers as one nobody keeps, and a secret no longer kept 503 rather than 401: the sender
      // signed with what the address held when the delivery came.
      if ((await this.ctx.storage.get(seen)) !== undefined) return empty(200);
      return empty(kept === "gone" ? 401 : 503);
    }
    // Only storage is awaited from the claim's last read in `keeps` to the write below, so a copy taken meanwhile is
    // found, and the id is written against the claim as it was read there.
    if ((await this.ctx.storage.get(seen)) !== undefined) return empty(200);
    const count = (await this.ctx.storage.get<number>(SEEN_COUNT)) ?? 0;
    if (count >= HookObject.maxSeen) return empty(429);
    const hour = Math.floor(now / HOUR_MS);
    const spent = await this.ctx.storage.get<HourCount>(TAKEN_IN_HOUR);
    const taken = spent?.hour === hour ? spent.count : 0;
    if (taken >= HookObject.perHour) return empty(429);
    // Written before anything outside storage is awaited, so a second copy arriving meanwhile finds it, and in one write
    // with the counts.
    await this.ctx.storage.put({ [seen]: now + SEEN_MS, [SEEN_COUNT]: count + 1, [TAKEN_IN_HOUR]: { hour, count: taken + 1 } satisfies HourCount });
    const mine = {};
    this.holders.set(seen, mine);
    try {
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
      if (answer?.status === HOOK_NOT_KEPT) {
        // The Mac no longer keeps this address, and its release never arrived: it is forgotten now, and from now on answers
        // as an address nobody keeps; unless its Mac kept it again with a new secret while the relay was asked (item 109b).
        if (await this.forgetIfStill(claim)) return empty(401);
        // Kept again, so this delivery was taken by nobody: its id and its place in the hour go back, as for any delivery
        // the relay did not take, or the sender's retry would meet the id and be answered 200 with nothing sent on
        // (CodeRabbit on #161).
        await this.unsee(seen, hour, mine);
        return empty(503);
      }
      if (!answer?.ok) {
        // Not held, so not taken: a retry (Stripe's) or a redelivery (GitHub's) is taken then.
        await this.unsee(seen, hour, mine);
        return empty(503);
      }
      return empty(200);
    } finally {
      if (this.holders.get(seen) === mine) this.holders.delete(seen);
    }
  }

  /// Where the claim as it is now keeps `secret`, which `seal` held when a delivery was checked with it, and the claim as
  /// read then: "gone" when the address was let go meanwhile, "dropped" when the claim no longer keeps that secret
  /// (CodeRabbit on #161). Opening the secrets and checking the signature let other requests in. A confirm or a new
  /// secret meanwhile drops a secret; a re-seal (the operator's walk, the daily check, or another delivery mending a seal
  /// under the previous key) seals the same secret again, and only opening the claim's seals tells the two apart. So a
  /// seal that changed is opened, and the claim read again: the secret is kept if the claim still holds the seal it was
  /// found under. A claim that changes under every try is taken as one that dropped it. A claim it hands back was read
  /// with nothing awaited after it.
  private async keeps(seal: SealedSecret, secret: string): Promise<Kept | "gone" | "dropped"> {
    const env = this.hookEnv;
    let held = seal;
    for (let tries = 0; tries < 3; tries++) {
      const live = await this.ctx.storage.get<StoredClaim>("claim");
      if (!live || !isSealedClaim(live)) return "gone";
      const seals: Array<[Kept["slot"], SealedSecret]> = [["sealed", live.sealed]];
      if (live.before !== undefined) seals.push(["before", live.before]);
      const same = seals.find(([, kept]) => sameSeal(kept, held));
      if (same !== undefined) return { claim: live, slot: same[0] };
      const opened = await Promise.all(seals.map(([, kept]) => openSecret(kept, env.CRED_KEY ?? "", env.CRED_KEY_PREVIOUS).catch(() => null)));
      const found = seals[opened.indexOf(secret)];
      if (found === undefined) return "dropped";
      held = found[1];
    }
    return "dropped";
  }

  /// Forgets one id this delivery wrote a moment ago (`mine`, its mark in `holders`), with its counts, in one write, so a
  /// delivery the relay did not take uses none of the hour's allowance. An address released while the relay was asked has
  /// forgotten all of them already, and is left empty; and an id another delivery wrote since is left as it is (CodeRabbit
  /// on #161), or a later copy of that delivery would be taken a second time, and charged again.
  private async unsee(seen: string, hour: number, mine: object): Promise<void> {
    if (this.holders.get(seen) !== mine) return;
    if ((await this.ctx.storage.get(seen)) === undefined) return;
    const count = (await this.ctx.storage.get<number>(SEEN_COUNT)) ?? 1;
    const spent = await this.ctx.storage.get<HourCount>(TAKEN_IN_HOUR);
    await Promise.all([
      this.ctx.storage.delete(seen),
      this.ctx.storage.put(SEEN_COUNT, Math.max(0, count - 1)),
      ...(spent?.hour === hour ? [this.ctx.storage.put(TAKEN_IN_HOUR, { hour, count: Math.max(0, spent.count - 1) } satisfies HourCount)] : []),
    ]);
  }
}

/// A claim whose secret is settled: not fresh, and without the secret before its own.
function settled(claim: Claim): Claim {
  const { before: _before, fresh: _fresh, ...rest } = claim;
  return rest;
}
