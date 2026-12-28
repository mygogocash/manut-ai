// The desktop's session with apps/api, through the sign-in the backend lifted from GoSpark has (apps/api/src/
// auth-object.ts): `POST /v1/auth/exchange` turns a Sign in with Apple identity token into an access token (one hour)
// and a refresh token, `POST /v1/auth/refresh` rotates both, and `DELETE /v1/auth/session` ends them.
//
// The desktop cannot get an Apple identity token by itself yet: that needs the app signed with the owner's Apple
// developer team and `APPLE_CLIENT_ID` set on the Worker (docs/runtime-adapter.md). Until then Settings › Developer
// takes an identity token and its nonce by hand, which is enough to run the whole path against a local API that trusts
// the test key. Everything after the exchange is the real path.
//
// The other way in is a code sent by email (docs/pilot-api.md, "Signing in by email"): `requestCode` asks the API to
// send six digits to an address, and `signInWithCode` gives them back to the same exchange. The session that comes
// back is Apple's in every way, so it is kept, refreshed and ended by the same code below (`keep`). The API answers
// both calls `email_not_configured` until the owner turns the sign-in on, and this module says so plainly.
//
// Rules this module keeps:
// - The session lives in the keychain (`SessionVault`), as one JSON value that names the origin it belongs to. It is
//   never sent to another origin, never put in an address, and never logged or shown.
// - The access token is refreshed five minutes before it expires and is never sent after that. The API's verify step
//   deletes the refresh grant too when it sees an expired access token, so sending one would sign the computer out.
// - Refreshes are one at a time. Each rotates both tokens, so two at once would spend the same refresh token twice and
//   the second would end the session.
// - A 401 gets one refresh and one retry. A second 401, or a refresh the API refuses, ends the session here.
// - The same keychain item keeps the shop sessions (docs/several-shops.md): one token per shop the person acts for, by
//   shop id (shops.ts opens and uses them). Every change to the item, a refresh's new tokens or a shop session kept or
//   dropped, is written in turn and writes everything held at that moment, so no write ever puts back what a later one
//   replaced. Signing out clears the sign-in and every shop session here first, then ends them on the API using the
//   in-memory copies.
// - A sign-in code is never kept, logged or put in an error or an address: it goes once in a request body and nowhere
//   else, and no answer is read for more than its fields. The address it was asked for is not kept either; the session
//   keeps only the tenant the API made of it (`email:` and a hash).
import { LinkDown, VaultUnavailable, type FetchLike, type SessionVault } from "./shell";
import { isSafeKey } from "../../lib/safeKey";

/** How long before expiry the access token is replaced. */
export const REFRESH_EARLY_MS = 5 * 60_000;
/** An identity token or nonce longer than these is not one; the API's own body limit is far above both. */
const MAX_IDENTITY = 16 * 1024;
const MAX_NONCE = 1024;
/** The longest shop id the API makes or takes (`isValidTenant` in apps/api). */
const MAX_SHOP_ID = 256;
/** A sign-in code as the API takes it: exactly six digits (`CODE_SHAPE` in apps/api/src/email-code.ts). */
export const CODE_LENGTH = 6;
const CODE_SHAPE = /^\d{6}$/;
/** The longest address an email can be, and the shape the API accepts, as `normalizeEmail` in apps/api/src/auth.ts has them. */
const EMAIL_MAX = 254;
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+$/;
/** The longest wait or life of a code an answer may name: a day, which is the most the API ever asks (ten codes in 24
 *  hours). An answer that names more is not one this build can read. */
const MAX_SECONDS = 24 * 60 * 60;

/** One shop session as the keychain keeps it: the bearer token the API gave for that one shop, the role that shop's record
 *  gives this person there, and when it ends. It lasts 30 days and has no refresh; the app opens the shop again with the
 *  sign-in after that (shops.ts). */
export interface ShopSessionRecord {
  role: "owner" | "helper";
  accessToken: string;
  /** ms since epoch, on this computer's clock */
  expiresAt: number;
}

/** The keychain's copy of the session. Times are ms since epoch on this computer's clock. */
export interface StoredSession {
  /** 2 since the item keeps the shop sessions too. A value of 1, which keeps none, is still read: as one with none. */
  v: 1 | 2;
  /** the API it belongs to; it is never sent anywhere else */
  origin: string;
  /** the backend's tenant for this identity: `apple:<subject>`, or `email:` and the SHA-256 of the address for a sign-in
   *  by a code sent by email, which is a separate identity even for the same address (docs/decisions.md, 24 Nov 2026) */
  tenant: string;
  /** the device id the grant was issued to; `/refresh` checks it */
  deviceId: string;
  accessToken: string;
  refreshToken: string;
  /** when the access token stops working, counted from when its answer arrived */
  accessExpiresAt: number;
  /** when this computer signed in; the API ends the whole chain 90 days after it */
  signedInAt: number;
  /** the shop sessions this computer holds, by shop id; absent in a value of version 1 */
  shops?: Record<string, ShopSessionRecord>;
}

type SignInFailure = "invalid_identity" | "not_configured" | "rate_limited" | "offline" | "unavailable" | "keychain";

export type SignInState =
  | { kind: "loading" }
  /** this computer's shell keeps no keychain item yet (only macOS does), so Connected cannot sign in */
  | { kind: "no_keychain" }
  | { kind: "signing_in" }
  | { kind: "signed_in"; tenant: string; signedInAt: number }
  /** `failure`: why the last sign-in did not happen; `ended`: the API ended the session */
  | { kind: "signed_out"; failure?: SignInFailure; ended?: "expired" };

/** Why asking for a code, or signing in with one, did not happen, in the words the screen finds for each. `not_configured`
 *  is the API's `email_not_configured`: signing in by email is not turned on there yet. `invalid_request` is the API's
 *  own, or this module's refusal to send what the API would refuse (an address that is not one, a code that is not six
 *  digits). `rate_limited` is the API's limit on how often one computer may ask the route at all, which is not the
 *  limit on codes for an address (that is `wait`). `no_keychain` is a computer whose shell keeps no session, so a code
 *  sent to it could not be used. `busy` is another sign-in still running, which the screen already shows. */
export type EmailFailure = "not_configured" | "invalid_request" | "rate_limited" | "offline" | "unavailable" | "keychain" | "no_keychain" | "busy";

/** What asking for a code came to. */
export type CodeAsk =
  /** `POST /v1/auth/email/code` answered 200: the code is on its way. `expiresIn` is how long it works and `resendIn` how
   *  long before another may be asked for, both in seconds as the API said them. */
  | { kind: "sent"; expiresIn: number; resendIn: number }
  /** 429 `too_many_codes`: this address had a code in the last minute or ten in the last 24 hours. `retryAfter` is the
   *  seconds until it may have another, as the API said it. */
  | { kind: "wait"; retryAfter: number }
  | { kind: "failed"; failure: EmailFailure };

/** What signing in with a code came to. */
export type CodeTry =
  | { kind: "signed_in"; tenant: string; signedInAt: number }
  /** 401 `wrong_code`: `triesLeft` more tries before the code ends, as the API said it; at 0 it has ended */
  | { kind: "wrong_code"; triesLeft: number }
  /** 401 `code_ended`: no code to try (none asked for, used, ten minutes passed, or five wrong tries): ask for a new one */
  | { kind: "code_ended" }
  | { kind: "failed"; failure: EmailFailure };

/** What an authorised read came back with. `unsent`, on one that got no answer: the request is known never to have been taken, as the API
 *  was never reached, or the session it was to go with could not be renewed or opened first (item 383c3b). Without it the request may have
 *  arrived, so one that writes something is never said to have done nothing. */
export type Answer =
  | { kind: "ok"; status: number; json: unknown }
  /** a 4xx other than 401, with the API's own `error` code ("" when it sent none) */
  | { kind: "refused"; status: number; code: string; json: unknown }
  | { kind: "signed_out" }
  | { kind: "offline"; unsent?: true }
  /** a 5xx, an answer that is not JSON, or a request the shell could not make; `code` is the API's own `error` when a 5xx
   *  carried one (Google's routes answer 503 `google_not_configured` while the owner's OAuth client does not exist), so a
   *  caller that knows the code can tell that answer from an outage, and `json` is then the whole answer, for one that says more
   *  than its code (a job that could not be started says whose work it was, item 383c3c) */
  | { kind: "unavailable"; status?: number; code?: string; json?: unknown; unsent?: true };

type Raw = { kind: "answer"; status: number; text: string } | { kind: "offline"; unsent?: true } | { kind: "unavailable" };
type Refreshed = "ok" | "signed_out" | "offline" | "unavailable";
/** A request whose sign-in could not be renewed for it. It never went, or the API answered it 401, which it does only for a request it did
 *  not carry out: whatever became of the renewal, the request itself did nothing. */
const notTaken = (why: Exclude<Refreshed, "ok">): Answer => (why === "signed_out" ? { kind: why } : { kind: why, unsent: true });

export interface SessionOptions {
  origin: string;
  fetch: FetchLike;
  vault: SessionVault;
  now?: () => number;
  /** a new device id for each sign-in */
  deviceId?: () => string;
  /** Called whenever a session this computer held ends (signed out here, ended by the API) or is replaced by a new
   *  sign-in, so what was read with it, the saved read of the shop, is forgotten with it. It runs before anything
   *  waits on the API. A failure in it never stops a sign-out. */
  onEnd?: () => unknown;
  /** Called when the person ends the session here on purpose: `signOut`, and `deleteAccount` once the API has said the account is gone, while
   *  the sign-in the deletion was asked under is still the one held (an answer that comes after it ended calls nothing).
   *  Never when the API ends the session (`end`), when a new sign-in replaces a session this computer held, or when another origin's
   *  session is ended: what the person left half done on this computer goes with a sign-out they chose, and a session that only ran out
   *  keeps it (item 377). It runs first, before `onEnd` and before anything waits. A failure in it never stops a sign-out. */
  onSignOut?: () => unknown;
  /** Called once a fresh authenticated sign-in has been stored in the keychain (`keep`). Never runs on sign-out,
   *  session expiry, or failed exchanges. A failure in it never blocks sign-in. */
  onSignIn?: () => unknown;
}

const text = (v: unknown, max = 8192): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

function parse(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/** The token pair an exchange or a refresh answers, or null for anything else. */
function decodePair(body: string): { accessToken: string; refreshToken: string; tenant: string; expiresIn: number } | null {
  const v = parse(body) as Record<string, unknown> | undefined;
  if (!v || typeof v !== "object") return null;
  const { accessToken, refreshToken, tenant, expiresIn } = v;
  if (!text(accessToken) || !text(refreshToken) || !text(tenant, 512)) return null;
  if (typeof expiresIn !== "number" || !Number.isFinite(expiresIn) || expiresIn <= 0) return null;
  return { accessToken, refreshToken, tenant, expiresIn };
}

/** The shop sessions of a stored value, each one whole. An entry that is not one is left out rather than failing the whole
 *  value: that shop is opened again with the sign-in, while a value read as nothing would sign the person out. */
function decodeShops(v: unknown): Record<string, ShopSessionRecord> {
  const out: Record<string, ShopSessionRecord> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [shop, s] of Object.entries(v as Record<string, unknown>)) {
    if (!isSafeKey(shop) || !text(shop, MAX_SHOP_ID) || !s || typeof s !== "object") continue;
    const { role, accessToken, expiresAt } = s as Partial<ShopSessionRecord>;
    if ((role !== "owner" && role !== "helper") || !text(accessToken) || typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) continue;
    out[shop] = { role, accessToken, expiresAt };
  }
  return out;
}

/** The keychain's value as a session, or null when it is not one this version or the one before it wrote. */
function decodeStored(raw: string | null): StoredSession | null {
  const v = raw ? (parse(raw) as Partial<StoredSession> | undefined) : undefined;
  if (!v || typeof v !== "object" || (v.v !== 1 && v.v !== 2)) return null;
  const { origin, tenant, deviceId, accessToken, refreshToken, accessExpiresAt, signedInAt } = v;
  if (!text(origin) || !text(tenant, 512) || !text(deviceId, 128) || !text(accessToken) || !text(refreshToken)) return null;
  if (typeof accessExpiresAt !== "number" || typeof signedInAt !== "number") return null;
  return { v: 2, origin, tenant, deviceId, accessToken, refreshToken, accessExpiresAt, signedInAt, shops: v.v === 2 ? decodeShops(v.shops) : {} };
}

/** Why `/v1/auth/exchange` said no, in the words Settings shows. */
function exchangeFailure(status: number, body: string): SignInFailure {
  const code = (parse(body) as { error?: unknown } | undefined)?.error;
  if (status === 400 && code === "identity_not_configured") return "not_configured";
  if (status === 400 || status === 401) return "invalid_identity";
  if (status === 429) return "rate_limited";
  return "unavailable";
}

/** An address as the API takes it, which is how the API reads one (`normalizeEmail` in apps/api/src/auth.ts): trimmed and
 *  lower-cased, at most 254 characters, one `@` between two parts that hold no spaces. Null for anything else. The screen
 *  and this module both use it, so an address is refused here before the API is asked to refuse it. */
export function normalizeEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  return email.length <= EMAIL_MAX && EMAIL_SHAPE.test(email) ? email : null;
}

type Pair = NonNullable<ReturnType<typeof decodePair>>;

/** A JSON object's fields, or null for anything else (an array, a number, text that is not JSON). */
function fields(body: string): Record<string, unknown> | null {
  const v = parse(body);
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** The API's `error` code of a refusal, or "" when it sent none this build can read. */
function codeOf(body: Record<string, unknown> | null): string {
  return typeof body?.error === "string" ? body.error : "";
}

/** A number of seconds an answer names: finite, at least `min`, and no more than a day. */
function secondsOf(v: unknown, min: number): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= MAX_SECONDS;
}

/** What `POST /v1/auth/email/code` answered, read field by field. Anything this build cannot read is `unavailable`, which
 *  the screen words as the API not answering: nothing is guessed from an answer that is not whole. */
function readCodeAsk(res: Raw): CodeAsk {
  if (res.kind !== "answer") return { kind: "failed", failure: res.kind };
  const body = fields(res.text);
  const error = codeOf(body);
  if (res.status === 200) {
    if (body?.sent === true && secondsOf(body.expiresIn, 1) && secondsOf(body.resendIn, 0)) {
      return { kind: "sent", expiresIn: body.expiresIn, resendIn: body.resendIn };
    }
    return { kind: "failed", failure: "unavailable" };
  }
  if (res.status === 429) {
    // Two different 429s: the address's own limits (`too_many_codes`, with the seconds to wait) and the ingress limit on
    // the route (`rate_limited`), which names no seconds in its body.
    if (error === "too_many_codes") {
      return secondsOf(body?.retryAfter, 1) ? { kind: "wait", retryAfter: body.retryAfter } : { kind: "failed", failure: "unavailable" };
    }
    return { kind: "failed", failure: error === "rate_limited" ? "rate_limited" : "unavailable" };
  }
  if (res.status === 400 && error === "email_not_configured") return { kind: "failed", failure: "not_configured" };
  if (res.status === 400 && error === "invalid_request") return { kind: "failed", failure: "invalid_request" };
  return { kind: "failed", failure: "unavailable" };
}

/** What `POST /v1/auth/exchange` with `provider: "email"` answered: the session's tokens, or why not. */
function readCodeTry(res: Raw): { kind: "pair"; pair: Pair } | Exclude<CodeTry, { kind: "signed_in" }> {
  if (res.kind !== "answer") return { kind: "failed", failure: res.kind };
  if (res.status === 200) {
    const pair = decodePair(res.text);
    return pair ? { kind: "pair", pair } : { kind: "failed", failure: "unavailable" };
  }
  const body = fields(res.text);
  const error = codeOf(body);
  if (res.status === 401 && error === "wrong_code") {
    const left = body?.triesLeft;
    return typeof left === "number" && Number.isSafeInteger(left) && left >= 0 ? { kind: "wrong_code", triesLeft: left } : { kind: "failed", failure: "unavailable" };
  }
  if (res.status === 401 && error === "code_ended") return { kind: "code_ended" };
  if (res.status === 400 && error === "email_not_configured") return { kind: "failed", failure: "not_configured" };
  if (res.status === 400 && error === "invalid_request") return { kind: "failed", failure: "invalid_request" };
  // The exchange has no 429 of its own beyond the ingress limit, as Apple's reads it.
  if (res.status === 429) return { kind: "failed", failure: "rate_limited" };
  return { kind: "failed", failure: "unavailable" };
}

export class ApiSession {
  readonly origin: string;
  state: SignInState = { kind: "loading" };
  private readonly fetch: FetchLike;
  private readonly vault: SessionVault;
  private readonly now: () => number;
  private readonly newDeviceId: () => string;
  private readonly onEnd: (() => unknown) | undefined;
  private readonly onSignOut: (() => unknown) | undefined;
  private readonly onSignIn: (() => unknown) | undefined;
  /** The sign-in this computer holds; its shop sessions are kept apart, in `shops`. */
  private record: StoredSession | null = null;
  /** The shop sessions held with the sign-in, by shop id. Only while signed in: a sign-out or an ended sign-in clears it. */
  private shops = new Map<string, ShopSessionRecord>();
  /** Moves on with every sign-in and every end of one, so an answer that arrives later can tell it is for a sign-in that
   *  is over (`keepShopSession`). */
  private chain = 0;
  /** Another origin's session found in the keychain item, which holds one session at a time. It is never sent here;
   *  a sign-in here ends it on its own API first, so overwriting the item never leaves it live there. */
  private foreign: StoredSession | null = null;
  private loading: Promise<void> | null = null;
  private refreshing: Promise<Refreshed> | null = null;
  private signingIn: Promise<SignInState> | null = null;
  /** The sign-in by a code that is being tried. Only one sign-in runs at a time, of either kind: a second press of the
   *  same one gets its answer, and the other kind is turned away while it runs. */
  private trying: Promise<CodeTry> | null = null;
  /** An in-flight sign-out, shared so a second call mid-flight joins it instead of clobbering state or repeating cleanup. */
  private endingHeld: Promise<{ revoked: boolean }> | null = null;
  /** Whether `onSignOut` has already run for the current in-flight sign-out. */
  private purposeNotified = false;
  /** True when a keychain clear failed, so a later `signOut` retries clearing the stored item even after `record` is null. */
  private needsWipe = false;
  /** The keychain item's changes, one after another in the order they were asked (`inTurn`). */
  private vaultTail: Promise<unknown> = Promise.resolve();
  private listeners = new Set<(s: SignInState) => void>();
  private shopListeners = new Set<() => void>();

  constructor(opts: SessionOptions) {
    this.origin = opts.origin;
    this.fetch = opts.fetch;
    this.vault = opts.vault;
    this.now = opts.now ?? Date.now;
    this.newDeviceId = opts.deviceId ?? (() => crypto.randomUUID());
    this.onEnd = opts.onEnd;
    this.onSignOut = opts.onSignOut;
    this.onSignIn = opts.onSignIn;
  }

  subscribe(fn: (s: SignInState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Called whenever the shop sessions held here change: one kept or dropped, or all of them let go with the sign-in (a
   *  sign-out, or a session the API ended), at once and before anything waits on the API. This Mac's outpost follows them
   *  (outpost.ts): it runs for a shop only while that shop's owner session is held. */
  onShops(fn: () => void): () => void {
    this.shopListeners.add(fn);
    return () => this.shopListeners.delete(fn);
  }

  /** The tenant of the sign-in this computer holds now, or null. A sign-out lets the sign-in go before `state` says so,
   *  so this is what a follower that must stop at once reads. */
  get signedInTenant(): string | null {
    return this.record?.tenant ?? null;
  }

  /** Reads the keychain once. A session for another origin reads as signed out here and is never sent here. */
  load(): Promise<void> {
    return (this.loading ??= this.readVault());
  }

  /** Exchanges an identity token and its raw nonce for a session and keeps it in the keychain. The session the
   *  keychain held before (this origin's or another's) is ended first, so a sign-in never leaves one live on an API.
   *  `authorizationCode` is the code Apple gives the app with the identity token, when the sign-in has it: the API
   *  exchanges it for the token that deleting the account revokes at Apple (docs/pilot-api.md, "Deleting your own
   *  account"). It goes once, in the body, and is never kept here. */
  async signIn(identityToken: string, nonce: string, authorizationCode?: string): Promise<SignInState> {
    await this.load();
    if (this.state.kind === "no_keychain") return this.state;
    if (this.signingIn) return this.signingIn;
    // A code is being tried: that sign-in is the one running, and this one waits for the person to press again.
    if (this.trying) return { kind: "signing_in" };
    const token = identityToken.trim();
    const raw = nonce.trim();
    const code = authorizationCode?.trim() || undefined;
    if (!token || !raw || token.length > MAX_IDENTITY || raw.length > MAX_NONCE) return this.set({ kind: "signed_out", failure: "invalid_identity" });
    if (code !== undefined && !APPLE_CODE.test(code)) return this.set({ kind: "signed_out", failure: "invalid_identity" });
    this.signingIn = (async () => {
      // the session held before ends as a sign-out ends it, but the person asked to sign in, not out: what they half typed stays
      if (this.record) await this.endHeld();
      else if (this.foreign) await this.endForeign(this.foreign);
      return this.exchange(token, raw, code);
    })().finally(() => {
      this.signingIn = null;
    });
    return this.signingIn;
  }

  /** Asks the API to send a code of six digits to `email` (`POST /v1/auth/email/code`, exactly `{ email }`, with no
   *  bearer: nobody is signed in yet). The answer says how long the code works and how long before another may be
   *  asked for, or that this address has had too many. It changes nothing here: the address is not kept, and no state
   *  moves. A computer whose shell keeps no session is not asked: a code sent to it could not be used, and each one
   *  counts against the address's ten a day. */
  async requestCode(email: string): Promise<CodeAsk> {
    await this.load();
    if (this.state.kind === "no_keychain") return { kind: "failed", failure: "no_keychain" };
    const address = normalizeEmail(email);
    // The API refuses what is not an address, and the refusal would cost one of the route's ten requests a minute.
    if (!address) return { kind: "failed", failure: "invalid_request" };
    return readCodeAsk(await this.send("POST", "/v1/auth/email/code", null, { email: address }));
  }

  /** Gives the API the code from the email (`POST /v1/auth/exchange`, exactly `{ provider: "email", email, code,
   *  deviceId }`) and, if it is right, keeps the session it answers exactly as `signIn` keeps Apple's: the one keychain
   *  item, the same shape, refreshed the same way. The session the keychain held before (this origin's or another's) is
   *  ended first, as for Apple's. A wrong code says how many tries are left; the code itself is in no state, no
   *  answer and no error. */
  async signInWithCode(email: string, code: string): Promise<CodeTry> {
    await this.load();
    if (this.state.kind === "no_keychain") return { kind: "failed", failure: "no_keychain" };
    const address = normalizeEmail(email);
    const digits = code.trim();
    // Not six digits cannot be right, and the API would refuse it as a request: it is not asked.
    if (!address || !CODE_SHAPE.test(digits)) return { kind: "failed", failure: "invalid_request" };
    if (this.trying) return this.trying;
    if (this.signingIn) return { kind: "failed", failure: "busy" };
    this.trying = (async () => {
      // as for Apple's sign-in: the session held before ends, and what the person half typed stays
      if (this.record) await this.endHeld();
      else if (this.foreign) await this.endForeign(this.foreign);
      return this.exchangeCode(address, digits);
    })().finally(() => {
      this.trying = null;
    });
    return this.trying;
  }

  /** The person's own Sign out: what they left half done on this computer goes first (`onSignOut`), before anything waits, and then the
   *  session ends as `endHeld` ends it. */
  signOut(): Promise<{ revoked: boolean }> {
    if (!this.purposeNotified) {
      this.purposeNotified = true;
      this.leftOnPurpose();
    }
    return this.endHeld();
  }

  /** Tells whoever clears what a person left half done that they ended the session on purpose. */
  private leftOnPurpose(): void {
    try {
      this.onSignOut?.();
    } catch {
      // Whatever it could not clear, the session still ends.
    }
  }

  /** Clears the locally stored session and shop sessions first, then ends them on the API using the in-memory copies.
   *  `revoked` is false when the API could not be told of one of them; the tokens are gone from this computer before any
   *  network request waits. A sign-out runs it, and so does a new sign-in over a session this computer held. */
  private endHeld(): Promise<{ revoked: boolean }> {
    if (this.endingHeld && !this.needsWipe) return this.endingHeld;
    const run = this.runEndHeld().finally(() => {
      if (this.endingHeld === run) {
        this.endingHeld = null;
        this.purposeNotified = false;
      }
    });
    this.endingHeld = run;
    return run;
  }

  private async runEndHeld(): Promise<{ revoked: boolean }> {
    await this.load();
    const rec = this.record;
    if (!rec) {
      let cleared = true;
      const chain = this.chain;
      if (this.needsWipe) {
        try {
          await this.wipe(chain);
          if (this.chain === chain) this.needsWipe = false;
        } catch {
          cleared = false;
        }
      }
      if (this.chain === chain && this.state.kind !== "no_keychain" && this.state.kind !== "signing_in") {
        this.set(cleared ? { kind: "signed_out" } : { kind: "signed_out", failure: "keychain" });
      }
      // Nothing is held, but a read kept from an earlier session may be: signing out forgets it all the same.
      await this.ended();
      return { revoked: false };
    }
    // Capture the token copies needed for remote revocation, then drop the in-memory session immediately so a refresh
    // answering late cannot bring it back (see `rotate`), and a shop opened while this runs is not kept (`keepShopSession`).
    const accessToken = rec.accessToken;
    const shopTokens = this.letGo().map((s) => s.accessToken);
    const chain = this.chain;
    // Clear what was read with the session and the keychain item itself before waiting on the API, which may be slow or
    // out of reach.
    await this.ended();
    let cleared = true;
    try {
      await this.wipe(chain);
      if (this.chain === chain) this.needsWipe = false;
    } catch {
      cleared = false;
      if (this.chain === chain) this.needsWipe = true;
    }
    if (this.chain === chain && this.state.kind !== "signing_in") {
      this.set(cleared ? { kind: "signed_out" } : { kind: "signed_out", failure: "keychain" });
    }
    // The sign-in and each shop session end on the API together (docs/pilot-api.md, "Ending a shop session"): a shop
    // session does not end with the sign-in there, so leaving one out would leave it working for up to 30 days.
    const [res, ...shopsEnded] = await Promise.all([
      this.send("DELETE", "/v1/auth/session", accessToken),
      ...shopTokens.map((token) => this.endShopSession(token)),
    ]);
    const revoked = res.kind === "answer" && res.status === 200 && shopsEnded.every(Boolean);
    return { revoked };
  }

  /** Deletes the signed-in account (`POST /v1/account/deletion`, exactly `{ owned }`; docs/pilot-api.md, "Deleting your
   *  own account"): every shop it owns, each named with the name the person typed, its places as a helper, and every
   *  session of it. It is sent as an ask is answered (`write`): once, and once more only after a 401, which the API
   *  answers from the session before it reads the body. Once the API says it is done, the session and the shop sessions
   *  are forgotten here as a sign-out forgets them, with no call back: the API ended them all. Any other answer leaves the
   *  session as it is, so the person can press again, which finishes a deletion that stopped part way. An answer that comes
   *  after the sign-in it was sent under ended here (a Sign out, the API ending it, or a sign-out and someone else's sign-in
   *  while it was on its way) still says the account is deleted, and changes nothing here: the sign-in held now, if any, is
   *  not the deleted account's, so its drafts and its session stay. */
  async deleteAccount(owned: readonly { shop: string; name: string }[]): Promise<AccountDeletion> {
    // Before the request: `chain` moves with every sign-in and every end, and a refresh while it is asked does not move it.
    const chain = this.chain;
    const result = readAccountDeletion(await this.write("/v1/account/deletion", { owned: owned.map(({ shop, name }) => ({ shop, name })) }));
    if (result.kind !== "deleted") return result;
    // The sign-in it was asked under ended here before the answer came (Sign out meanwhile, the API ending the session, or another sign-in):
    // the account is gone, but what this computer holds now is not that account's, so the caller is told apart and acts on nothing here
    // (CodeRabbit on #1180), and nothing is ended or cleared.
    if (chain !== this.chain) return { kind: "deleted_after_end", ...(result.apple ? { apple: result.apple } : {}) };
    // The person ended the account on purpose: what they left half done on this computer goes, as with Sign out (item 377).
    this.leftOnPurpose();
    this.letGo();
    const endedChain = this.chain;
    await this.ended();
    let cleared = true;
    try {
      await this.wipe(endedChain);
      if (this.chain === endedChain) this.needsWipe = false;
    } catch {
      cleared = false;
      if (this.chain === endedChain) this.needsWipe = true;
    }
    if (this.chain === endedChain && this.state.kind !== "signing_in") {
      this.set(cleared ? { kind: "signed_out" } : { kind: "signed_out", failure: "keychain" });
    }
    return result;
  }

  /** The shop session this computer holds for `shop`, or null. */
  shopSession(shop: string): ShopSessionRecord | null {
    return this.record ? (this.shops.get(shop) ?? null) : null;
  }

  /** The shops this computer holds a session for. */
  heldShops(): string[] {
    return this.record ? [...this.shops.keys()] : [];
  }

  /** Where the sign-in stands now: `keepShopSession` takes it, so a shop session opened under a sign-in that has ended since
   *  is never kept under the next one. */
  get signInChain(): number {
    return this.chain;
  }

  /** Keeps a shop session with the sign-in, in the keychain item, when the sign-in it was opened under (`chain`) is still
   *  the one held. Otherwise the person signed out, or someone else signed in, while it was being opened: it is ended on
   *  the API at once, so none is left working, and false says it was not kept. A keychain that refuses the write leaves it
   *  working for this run; the next start opens the shop again. */
  async keepShopSession(shop: string, s: ShopSessionRecord, chain: number): Promise<boolean> {
    await this.load();
    if (!this.record || chain !== this.chain) {
      void this.endShopSession(s.accessToken);
      return false;
    }
    this.shops.set(shop, s);
    this.shopsChanged();
    await this.save().catch(() => undefined);
    return true;
  }

  /** Forgets the sessions of these shops here: the shop left the person's list, or the API ended its session. */
  async dropShopSessions(shops: readonly string[]): Promise<void> {
    let changed = false;
    for (const shop of shops) changed = this.shops.delete(shop) || changed;
    if (!changed) return;
    this.shopsChanged();
    await this.save().catch(() => undefined);
  }

  /** A request with `bearer`, a shop session's token, in place of the sign-in's, and with none of the sign-in's rules: a
   *  shop session has no refresh, and what a 401 from it means is shops.ts's to say. The token is sent only as the
   *  bearer, to this session's own origin, through `through` when it is given (registering this Mac for a shop goes
   *  through the shell's own command, as `writeVia` says) and this session's own `fetch` otherwise. */
  async sendAs(bearer: string, method: "GET" | "POST" | "PUT", path: string, body?: unknown, through: FetchLike = this.fetch): Promise<Answer> {
    return answerOf(await this.send(method, path, bearer, body, this.origin, through));
  }

  /** An authorised GET of `path` (`/v1/...`). */
  read(path: string): Promise<Answer> {
    return this.authorised("GET", path);
  }

  /** An authorised POST of `body`, as JSON, to `path` (`/v1/...`): answering an ask. It is sent once, and once more only
   *  after a 401, which the API answers from the session before it reads the body, so the first one decided nothing. A
   *  request that got no answer is never sent again from here: the API may have it. */
  write(path: string, body: unknown): Promise<Answer> {
    return this.authorised("POST", path, body);
  }

  /** `write`, with the same rules, sent through `through` instead of this session's own `fetch`. Registering this Mac as
   *  an outpost goes through the shell's own command, which keeps the credential its answer holds and gives the page the
   *  rest (outpost.ts). A refresh still goes the usual way. */
  writeVia(path: string, body: unknown, through: FetchLike): Promise<Answer> {
    return this.authorised("POST", path, body, through);
  }

  /** `write`, but the body crosses at most once: after a 401 it is not sent again, although the API refused the first one
   *  before reading it. For a body that must never be sent twice, the owner's new password for a site (connections.ts). A
   *  session near its end is still refreshed first, as for every request, so a 401 here means it ended meanwhile; the next
   *  request finds that out and refreshes, or signs out, as usual. */
  writeOnce(path: string, body: unknown): Promise<Answer> {
    return this.authorised("POST", path, body, this.fetch, false);
  }

  // ---- inside ---------------------------------------------------------------------------------------------------

  private async authorised(method: "GET" | "POST", path: string, body?: unknown, through: FetchLike = this.fetch, again = true): Promise<Answer> {
    await this.load();
    let rec = this.record;
    if (!rec) return { kind: "signed_out" };
    if (rec.accessExpiresAt - this.now() < REFRESH_EARLY_MS) {
      const refreshed = await this.refreshFor(rec.accessToken);
      if (refreshed !== "ok") return notTaken(refreshed);
      rec = this.record;
      if (!rec) return { kind: "signed_out" };
    }
    const used = rec.accessToken;
    let res = await this.send(method, path, used, body, this.origin, through);
    if (again && res.kind === "answer" && res.status === 401 && !removed(res)) {
      const refreshed = await this.refreshFor(used);
      if (refreshed !== "ok") return notTaken(refreshed);
      const again = this.record;
      if (!again) return { kind: "signed_out" };
      res = await this.send(method, path, again.accessToken, body, this.origin, through);
      if (res.kind === "answer" && res.status === 401 && !removed(res)) {
        await this.end();
        return { kind: "signed_out" };
      }
    }
    // A helper the owner removed is signed out of the shop on every device at once (docs/people.md); no refresh brings
    // that back. The session ends here too, with what was read with it, and the answer is kept so the card can say when.
    if (removed(res)) await this.end();
    return answerOf(res);
  }

  private set(s: SignInState): SignInState {
    this.state = s;
    for (const fn of [...this.listeners]) fn(s);
    return s;
  }

  private async readVault(): Promise<void> {
    let raw: string | null;
    try {
      raw = await this.vault.read();
    } catch (e) {
      this.set(e instanceof VaultUnavailable ? { kind: "no_keychain" } : { kind: "signed_out", failure: "keychain" });
      return;
    }
    const rec = decodeStored(raw);
    if (rec && rec.origin === this.origin) {
      const { shops, ...signIn } = rec;
      this.record = signIn;
      this.shops = new Map(Object.entries(shops ?? {}));
      this.set({ kind: "signed_in", tenant: rec.tenant, signedInAt: rec.signedInAt });
    } else {
      this.foreign = rec;
      this.set({ kind: "signed_out" });
    }
  }

  private async exchange(identityToken: string, nonce: string, authorizationCode?: string): Promise<SignInState> {
    this.set({ kind: "signing_in" });
    const deviceId = this.newDeviceId();
    const res = await this.send("POST", "/v1/auth/exchange", null, { provider: "apple", identityToken, nonce, deviceId,
      ...(authorizationCode ? { authorizationCode } : {}) });
    if (res.kind !== "answer") return this.set({ kind: "signed_out", failure: res.kind });
    if (res.status !== 200) return this.set({ kind: "signed_out", failure: exchangeFailure(res.status, res.text) });
    const pair = decodePair(res.text);
    if (!pair) return this.set({ kind: "signed_out", failure: "unavailable" });
    return this.keep(pair, deviceId);
  }

  /** The same exchange by a code sent by email. A try that does not sign in leaves the state signed out with no
   *  `failure`: the words for why belong to the screen that asked (a wrong code is no failure of the session), and the
   *  keychain's own failure is the one thing both ways in say the same. */
  private async exchangeCode(address: string, code: string): Promise<CodeTry> {
    this.set({ kind: "signing_in" });
    const deviceId = this.newDeviceId();
    const out = readCodeTry(await this.send("POST", "/v1/auth/exchange", null, { provider: "email", email: address, code, deviceId }));
    if (out.kind !== "pair") {
      this.set({ kind: "signed_out" });
      return out;
    }
    const state = await this.keep(out.pair, deviceId);
    return state.kind === "signed_in" ? { kind: "signed_in", tenant: state.tenant, signedInAt: state.signedInAt } : { kind: "failed", failure: "keychain" };
  }

  /** Keeps the session an exchange answered, whichever way the person signed in: in the keychain first, then here. A
   *  session this computer cannot keep is ended at once, so no live token is left behind. */
  private async keep(pair: Pair, deviceId: string): Promise<SignInState> {
    const now = this.now();
    const rec: StoredSession = {
      v: 2,
      origin: this.origin,
      tenant: pair.tenant,
      deviceId,
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      accessExpiresAt: now + pair.expiresIn * 1000,
      signedInAt: now,
    };
    try {
      // A new sign-in holds no shop session yet: the ones of the session it replaced were ended with it.
      await this.inTurn(() => this.vault.write(JSON.stringify({ ...rec, shops: {} })));
    } catch {
      // A session this computer cannot keep would be lost at the next start while staying live on the API for up to
      // 30 days, so it is ended at once.
      await this.send("DELETE", "/v1/auth/session", rec.accessToken);
      return this.set({ kind: "signed_out", failure: "keychain" });
    }
    this.record = rec;
    this.shops = new Map();
    this.chain += 1;
    this.needsWipe = false;
    this.endingHeld = null;
    this.purposeNotified = false;
    const next = this.set({ kind: "signed_in", tenant: rec.tenant, signedInAt: rec.signedInAt });
    try {
      this.onSignIn?.();
    } catch {
      /* a listener's failure never blocks sign-in */
    }
    return next;
  }

  /** Ends another origin's session, and each shop session held with it, on that origin's own API (best effort: the item
   *  is overwritten either way). */
  private async endForeign(rec: StoredSession): Promise<void> {
    this.foreign = null;
    await this.ended();
    await Promise.all([
      this.send("DELETE", "/v1/auth/session", rec.accessToken, undefined, rec.origin),
      ...Object.values(rec.shops ?? {}).map((s) => this.endShopSession(s.accessToken, rec.origin)),
    ]);
  }

  /** Ends one shop session on the API (`POST /v1/shops/session/end`, the session itself as the bearer, exactly `{}`).
   *  True when it is over there: ended now, or already refused (a 401 says no shop takes it any more). */
  private async endShopSession(token: string, origin = this.origin): Promise<boolean> {
    const res = await this.send("POST", "/v1/shops/session/end", token, {}, origin);
    return res.kind === "answer" && (res.status === 200 || res.status === 401);
  }

  /** Stops holding the sign-in and its shop sessions, in memory, and answers the shop sessions it held. Whoever follows
   *  them hears it at once, so this Mac's outpost stops as the person signs out, not once the API has answered. */
  private letGo(): ShopSessionRecord[] {
    const shops = [...this.shops.values()];
    this.record = null;
    this.shops = new Map();
    this.chain += 1;
    this.refreshing = null;
    this.shopsChanged();
    return shops;
  }

  private shopsChanged(): void {
    for (const fn of [...this.shopListeners]) {
      try {
        fn();
      } catch {
        // A follower that fails never stops a sign-out, or a shop session being kept or dropped.
      }
    }
  }

  /** One change to the keychain item at a time, in the order asked. A change that fails never stops the ones after it. */
  private inTurn<T>(job: () => Promise<T>): Promise<T> {
    const run = this.vaultTail.then(job, job);
    this.vaultTail = run.catch(() => undefined);
    return run;
  }

  /** Writes what is held when the write's turn comes: the sign-in and its shop sessions. Nothing is written once nothing
   *  is held, so a write asked before a sign-out never puts the item back after the sign-out cleared it. */
  private save(): Promise<void> {
    return this.inTurn(async () => {
      if (!this.record) return;
      await this.vault.write(JSON.stringify({ ...this.record, v: 2, shops: Object.fromEntries(this.shops) }));
    });
  }

  private wipe(chain?: number): Promise<void> {
    return this.inTurn(async () => {
      if (chain !== undefined && this.chain !== chain) return;
      await this.vault.clear();
    });
  }

  /** Refreshes unless the token a request used was already replaced (another request's refresh got there first). */
  private refreshFor(used: string): Promise<Refreshed> {
    if (!this.record) return Promise.resolve("signed_out");
    if (this.record.accessToken !== used) return Promise.resolve("ok");
    if (this.refreshing) return this.refreshing;
    const run = this.rotate().finally(() => {
      if (this.refreshing === run) this.refreshing = null;
    });
    this.refreshing = run;
    return run;
  }

  private async rotate(): Promise<Refreshed> {
    const rec = this.record;
    if (!rec) return "signed_out";
    const res = await this.send("POST", "/v1/auth/refresh", null, { refreshToken: rec.refreshToken, deviceId: rec.deviceId });
    if (res.kind !== "answer") return res.kind;
    if (res.status === 401) {
      // invalid_grant or session_expired: the API ended the chain (90 days, a wipe, or a token already spent).
      if (this.record === rec) await this.end();
      return "signed_out";
    }
    const pair = res.status === 200 ? decodePair(res.text) : null;
    if (!pair) return "unavailable";
    const next: StoredSession = {
      ...rec,
      tenant: pair.tenant,
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      accessExpiresAt: this.now() + pair.expiresIn * 1000,
    };
    if (this.record !== rec) {
      // Signed out while this refresh ran: the sign-out ended the old pair, so end the new one too.
      await this.send("DELETE", "/v1/auth/session", next.accessToken);
      return "signed_out";
    }
    this.record = next;
    // In turn with every other change to the item, and with the shop sessions held by then, so a shop kept while this
    // refresh was on its way is written too.
    await this.save().catch(() => {
      // The old pair in the keychain is spent now. The new one keeps this run working; the next start will find the
      // old pair refused and sign in again. Nothing better can be done without a keychain that takes writes.
    });
    return "ok";
  }

  /** The API ended the session: forget it here, with the shop sessions held with it. Those do not end with the sign-in on
   *  the API, so they are ended there as a sign-out ends them; nothing waits on that. */
  private async end(): Promise<void> {
    const shops = this.letGo();
    const chain = this.chain;
    await this.ended();
    try {
      await this.wipe(chain);
      if (this.chain === chain) this.needsWipe = false;
    } catch {
      if (this.chain === chain) this.needsWipe = true;
    }
    if (this.chain === chain && this.state.kind !== "signing_in") {
      this.set({ kind: "signed_out", ended: "expired" });
    }
    for (const s of shops) void this.endShopSession(s.accessToken);
  }

  /** Tells whoever kept something read with the session that it is over. */
  private async ended(): Promise<void> {
    try {
      await this.onEnd?.();
    } catch {
      // Whatever it could not forget, the session still ends.
    }
  }

  private async send(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    bearer: string | null,
    body?: unknown,
    origin = this.origin,
    through: FetchLike = this.fetch,
  ): Promise<Raw> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (bearer) headers.authorization = `Bearer ${bearer}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    try {
      const res = await through(`${origin}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { kind: "answer", status: res.status, text: await res.text() };
    } catch (e) {
      if (!(e instanceof LinkDown) || e.kind !== "offline") return { kind: "unavailable" };
      return { kind: "offline", ...(e.unsent ? { unsent: true as const } : {}) };
    }
  }
}

/** What deleting the account came to, read from the API's answer (docs/pilot-api.md, "Deleting your own account"). */
export type AccountDeletion =
  /** Done. `shops` were deleted with it and `left` are the shops the person no longer helps at; `apple` is what became of
   *  the Sign in with Apple link, for an account made with Apple only. */
  | { kind: "deleted"; shops: ShopName[]; left: ShopName[]; apple?: AppleEnd }
  /** Deleted, with the answer come after the sign-in it was asked under had ended here (item 377): the account is gone, and nothing on this
   *  computer is changed for it, since what the computer holds now is not that account's. `apple` as for `deleted`. */
  | { kind: "deleted_after_end"; apple?: AppleEnd }
  /** 409 `owned_changed`: the shops the account owns are not the ones sent, which `owned` lists as they now are. Nothing
   *  was deleted. */
  | { kind: "owned_changed"; owned: ShopName[] }
  /** 409 `name_mismatch`: a name typed is not the shop's. Nothing was deleted. */
  | { kind: "name_mismatch"; shop: string }
  /** 409 `deletion_running`: another press is still running. */
  | { kind: "running" }
  /** 500 `deletion_incomplete`: it stopped part way; the same request finishes it. */
  | { kind: "incomplete" }
  | { kind: "signed_out" }
  /** No answer: it may have started. Pressing again finishes one that did, and never deletes twice. */
  | { kind: "offline" }
  /** Any other refusal or outage, which the API answers before it deletes anything. */
  | { kind: "failed" };

export type ShopName = { id: string; name: string };
export type AppleEnd = "revoked" | "retrying" | "no_token" | "gave_up";

const APPLE_ENDS: readonly AppleEnd[] = ["revoked", "retrying", "no_token", "gave_up"];
/** Apple's authorization code as the API takes it (`isAuthorizationCode` in apps/api/src/apple-tokens.ts). */
const APPLE_CODE = /^[A-Za-z0-9._-]{1,1024}$/;

function shopNames(value: unknown): ShopName[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((one) => {
    const o = one as { id?: unknown; name?: unknown } | null;
    return o && typeof o.id === "string" && o.id.length <= MAX_SHOP_ID && typeof o.name === "string" ? [{ id: o.id, name: o.name }] : [];
  });
}

/** The API's answer to `POST /v1/account/deletion`, as the page reads it. Only a 200 that says `deleted` is a deletion. */
export function readAccountDeletion(answer: Answer): AccountDeletion {
  switch (answer.kind) {
    case "signed_out":
      return { kind: "signed_out" };
    case "offline":
      return { kind: "offline" };
    case "ok": {
      const json = answer.json as { deleted?: unknown; shops?: unknown; left?: unknown; apple?: unknown } | null;
      if (answer.status !== 200 || json?.deleted !== true) return { kind: "offline" };
      const apple = APPLE_ENDS.find((one) => one === json.apple);
      return { kind: "deleted", shops: shopNames(json.shops), left: shopNames(json.left), ...(apple ? { apple } : {}) };
    }
    case "refused": {
      const json = answer.json as { owned?: unknown; shop?: unknown } | null;
      if (answer.status === 409 && answer.code === "owned_changed") return { kind: "owned_changed", owned: shopNames(json?.owned) };
      if (answer.status === 409 && answer.code === "name_mismatch") return { kind: "name_mismatch", shop: typeof json?.shop === "string" ? json.shop : "" };
      if (answer.status === 409 && answer.code === "deletion_running") return { kind: "running" };
      return { kind: "failed" };
    }
    case "unavailable":
      if (answer.status === 500 && answer.code === "deletion_incomplete") return { kind: "incomplete" };
      // The API's own 503s come before anything is deleted. Anything else (a 2xx that is not JSON, a 5xx it did not word,
      // no status at all) may have come after a deletion started: it is said as no answer.
      return answer.status === 503 && answer.code ? { kind: "failed" } : { kind: "offline" };
  }
}

/** The API's 401 for a helper the owner removed (`removed`, with `removedAt`), as opposed to a session that only needs a
 *  refresh. */
function removed(res: Raw): boolean {
  return res.kind === "answer" && res.status === 401 && (parse(res.text) as { error?: unknown } | undefined)?.error === "removed";
}

/** A raw answer as the runtime reads it: JSON on a 2xx, the API's error code on a 4xx, unavailable otherwise. */
function answerOf(res: Raw): Answer {
  if (res.kind !== "answer") return res;
  const json = parse(res.text);
  const code = json && typeof json === "object" && typeof (json as { error?: unknown }).error === "string" ? (json as { error: string }).error : "";
  if (res.status >= 200 && res.status < 300) return json === undefined ? { kind: "unavailable", status: res.status } : { kind: "ok", status: res.status, json };
  if (res.status >= 400 && res.status < 500) return { kind: "refused", status: res.status, code, json: json ?? null };
  return { kind: "unavailable", status: res.status, ...(res.status >= 500 && code ? { code, json } : {}) };
}
