import { DurableObject } from "cloudflare:workers";
import { accountDeletionRoute, keepAppleGrant, nextRevokeAt, retryAppleRevokes } from "./account-store";
import { appleRestConfig, exchangeCode, isAuthorizationCode, type AppleRestEnv } from "./apple-tokens";
import { macCodeSource, macEmailCode } from "./approval-link";
import { sha256Hex, verifyAppleToken } from "./auth";
import { readJsonBody } from "./body";
import {
  CODE_DAY_KEY, CODE_KEY_PREFIX, CODE_TTL_SECONDS, codeEmail, codeKey, codeRequestAddress, codeSource, countCodeDay,
  emailAccount, emailExchange, emailSignIn, emailTenant, EMAIL_TENANT_PREFIX, purgeAt, readCodeDay, readCodeRecord,
  RESEND_SECONDS, sendCode, sixDigitCode, tryCode, type EmailSignInEnv,
} from "./email-code";
import { deliver } from "./email-sender";
import { modelAlertsRoute } from "./model-alerts";
import { ownerLineAuthRoute, forgetOwnerLinkCode } from "./owner-line-store";
import { reportsAuthRoute } from "./reports-store";
import { timingSafeEqual } from "./timing-safe";
import { pilotDeletionRoute, pilotRegistryKey, pilotRegistryRoute } from "./pilot-store";
import {
  endTenantChains, sessionIndexKey, sweepSessions, wipeGeneration, wipeTenantSessions, type SessionIndexRow,
} from "./session-index";
import { shopsAuthRoute, wipeShopsTenant } from "./shops-store";
import { testWorker } from "./test-origin";

type AuthEnv = EmailSignInEnv & AppleRestEnv & {
  APPLE_CLIENT_ID?: string;
  APPLE_JWKS_URL?: string;
  /// Test-only JWKS, honoured only on a test Worker (test-origin.ts), so the Apple endpoint is the only key source
  /// anywhere real.
  TEST_JWKS_JSON?: string;
  PUBLIC_API_ORIGIN?: string;
};

type SessionRec = {
  tenant: string;
  deviceId: string;
  exp: number;
  refreshHash: string;
  /// Binds CSRF tokens for company-console writes to this session. Absent on
  /// pre-company records, which fail closed on company writes until refresh.
  csrfHash?: string | undefined;
  /// Absent legacy records belong to generation zero. A tenant wipe advances it.
  wipeGeneration?: number | undefined;
  /// The email this session's chain was signed in with, carried through every refresh: the one Apple verified (auth.ts),
  /// or the address a sign-in code went to (email-code.ts). An email invite checks it (docs/people.md); nothing else
  /// reads it, and it never names the tenant.
  email?: string | undefined;
  /// The chain's own id: random, minted with the chain's first session and carried on by every refresh, so it names one
  /// device's sign-in for as long as that lasts. An owner session keeps it (people-store.ts, `OwnerSession.signIn`), so
  /// signing that device out from Settings ends this sign-in too (`/end-sign-ins`, item 237u2). It is never a credential
  /// and never leaves the API. Absent on a session minted before it existed, until its chain's next refresh.
  chain?: string | undefined;
};

/// One row of the per-tenant membership index: which companies this tenant
/// belongs to and in what role. The CompanyObject stays authoritative for
/// membership and grants; this index only answers "which companies am I in"
/// without scanning every company object.
type MembershipEntry = {
  companyId: string;
  role: string;
};

/// One row of the inbound route index: a tenant vault that holds a
/// connection for a provider account, so a webhook naming only the account
/// (a Linear organization) can find where to look. The vault stays
/// authoritative: the inbound route re-reads the connection's metadata and
/// ignores a row whose connection is revoked, wiped or re-pointed.
type InboundRoute = {
  tenant: string;
  connectionId: string;
};

/// Rows kept per provider account, newest first. One workspace connected by
/// more than a few tenants is outside the sandbox this serves.
const MAX_INBOUND_ROUTES = 20;

type RefreshRec = {
  accessHash: string;
  tenant: string;
  deviceId: string;
  exp: number;
  /// First issuance of the grant chain, bounding rolling refresh to an
  /// absolute lifetime. Absent on pre-lifetime grants, which are treated as
  /// born at first rotation.
  born?: number | undefined;
  wipeGeneration?: number | undefined;
  /// The chain's verified email (`SessionRec.email`), so a refresh hands it to the next session.
  email?: string | undefined;
  /// The chain's id (`SessionRec.chain`), so a refresh hands it to the next session.
  chain?: string | undefined;
};

const ACCESS_TTL_SECONDS = 3600;
const REFRESH_TTL_SECONDS = 30 * 24 * 3600;
/// Absolute cap on a grant chain no matter how often it rotates: 90 days,
/// after which the device signs in again. Bounds the blast radius of a
/// stolen refresh token that keeps rotating ahead of detection.
const REFRESH_ABSOLUTE_TTL_SECONDS = 90 * 24 * 3600;
const MAX_BODY_BYTES = 256 * 1024;
/// Chains one `/end-sign-ins` names at most: Sign out everywhere else names one for each other owner session, of which
/// an account keeps at most `MAX_OWNER_SESSIONS` (10) in a shop (people-store.ts). More is refused whole.
export const MAX_END_SIGN_INS = 16;
/// A chain id as `randomToken` writes it.
const CHAIN_ID = /^[0-9a-f]{64}$/;

function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/// A new device session before it is stored: the tokens the device gets, and the records that keep only their hashes.
/// Every sign-in mints through here, Apple's and a code's by email alike, so a session is the same whatever proved who
/// the person is: the same tokens, lifetimes, refresh chain and answer.
type Minted = { access: string; refresh: string; csrf: string; session: SessionRec; grant: RefreshRec };

async function mintSession(tenant: string, deviceId: string, email: string | undefined): Promise<Minted> {
  const now = Date.now() / 1000;
  const access = randomToken();
  const refresh = randomToken();
  const csrf = randomToken();
  const kept = { ...(email ? { email } : {}), chain: randomToken() };
  const [accessHash, refreshHash, csrfHash] = await Promise.all([
    sha256Hex(access),
    sha256Hex(refresh),
    sha256Hex(csrf),
  ]);
  return {
    access, refresh, csrf,
    session: { tenant, deviceId, exp: now + ACCESS_TTL_SECONDS, refreshHash, csrfHash, ...kept },
    grant: { accessHash, tenant, deviceId, exp: now + REFRESH_TTL_SECONDS, born: now, ...kept },
  };
}

/// The storage writes that make a minted session real, at the tenant's wipe generation read in the same transaction: its
/// two records, and its row in the tenant's index, so a wipe finds it without reading anyone else's (session-index.ts).
function sessionWrites(minted: Minted, generation: number): Record<string, SessionRec | RefreshRec | SessionIndexRow> {
  return {
    [`sat:${minted.grant.accessHash}`]: { ...minted.session, wipeGeneration: generation },
    [`srt:${minted.session.refreshHash}`]: { ...minted.grant, wipeGeneration: generation },
    [sessionIndexKey(minted.session.tenant, minted.session.refreshHash)]: { accessHash: minted.grant.accessHash, generation,
      ...(minted.session.chain ? { chain: minted.session.chain } : {}) },
  };
}

/// Every client-facing auth response sets `cache-control: no-store` so access tokens, refresh tokens, CSRF tokens, and
/// sign-in outcomes are never retained by shared or browser caches.
function noStoreJson(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store", ...extra } });
}

function sessionAnswer(minted: Minted): Response {
  return noStoreJson({
    accessToken: minted.access,
    refreshToken: minted.refresh,
    csrf: minted.csrf,
    expiresIn: ACCESS_TTL_SECONDS,
    tenant: minted.session.tenant,
  });
}

/// Brings the object's one alarm forward to `seconds` (since the epoch) when it is set later, or not at all.
async function alarmBy(storage: DurableObjectTransaction, seconds: number): Promise<void> {
  const alarm = await storage.getAlarm();
  const at = Math.ceil(seconds * 1_000);
  if (alarm === null || at < alarm) await storage.setAlarm(at);
}

/// Device sessions for cloud identity. Sign in with Apple mints them, and so
/// does a code sent by email once the owner turns that on (email-code.ts);
/// refresh rotates them; revoke ends them. Every method takes its inputs
/// from the worker, which only forwards allowlisted fields, so a client can
/// never declare its own tenant: the tenant always comes from a verified
/// provider subject, or from an address a code proved.
export class AuthObject extends DurableObject {
  private get authEnv(): AuthEnv {
    return this.env;
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/exchange") {
      return this.exchange(request);
    }
    // Signing in by email: a code sent to an address (email-code.ts). Its exchange is `/exchange` above.
    if (request.method === "POST" && url.pathname === "/email-code") {
      return this.emailCode(request);
    }
    if (request.method === "POST" && url.pathname === "/refresh") {
      return this.refresh(request);
    }
    if (request.method === "DELETE" && url.pathname === "/session") {
      return this.revoke(request);
    }
    if (request.method === "POST" && url.pathname === "/verify") {
      return this.verify(request);
    }
    if (request.method === "POST" && url.pathname === "/end-sign-ins") {
      return this.endSignIns(request);
    }
    if (request.method === "POST" && url.pathname === "/tenant-wipe") {
      return this.tenantWipe(request);
    }
    if (request.method === "POST" && url.pathname === "/csrf-check") {
      return this.csrfCheck(request);
    }
    if (url.pathname === "/entitlement") {
      if (request.method === "GET") return this.readEntitlement(url);
      if (request.method === "POST") return this.writeEntitlement(request);
    }
    if (url.pathname === "/memberships") {
      if (request.method === "GET") return this.readMemberships(url);
      if (request.method === "POST") return this.writeMembership(request);
    }
    if (request.method === "POST" && url.pathname === "/memberships-remove") {
      return this.removeMembership(request);
    }
    if (url.pathname === "/inbound-routes") {
      if (request.method === "GET") return this.readInboundRoutes(url);
      if (request.method === "POST") return this.writeInboundRoute(request);
    }
    // The Manut AI pilot's shop registry (pilot-store.ts).
    if (url.pathname === "/pilot-shops") {
      return pilotRegistryRoute(this.ctx.storage, request);
    }
    // Alerts near the cap (model-alerts.ts): the listed shops whose model spend reached 80% or 100% of their cap, kept
    // beside the registry, which says in the same transaction whether a shop is listed.
    if (url.pathname === "/model-alerts") {
      return modelAlertsRoute(this.ctx.storage, request, url,
        (kv, tenant) => kv.get(pilotRegistryKey(tenant)) !== undefined);
    }
    // A person's own account deletion (account-store.ts): its record, which outlives the account, and the Apple token a
    // sign-in kept until the deletion revokes it.
    if (url.pathname === "/account-deletion" || url.pathname.startsWith("/account-deletion/")) {
      return accountDeletionRoute(this.ctx.storage, request, url, { env: this.authEnv,
        alarmBy: (ms) => this.ctx.storage.transaction((storage) => alarmBy(storage, ms / 1_000)) });
    }
    // Pilot shop deletions and the owners' confirmations of them, kept here so
    // both outlive the shop's own objects.
    if (url.pathname === "/pilot-deletions" || url.pathname.startsWith("/pilot-deletions/")) {
      return pilotDeletionRoute(this.ctx.storage, request);
    }
    // Several shops (shops-store.ts): which shops each signed-in person is in, owners' one-use link codes, the shops each
    // person made themselves (self-serve.ts), and the journal of makes that have begun and are not yet listed.
    if (url.pathname === "/identity-shops" || url.pathname.startsWith("/identity-shops/") ||
        url.pathname === "/owner-codes" || url.pathname.startsWith("/owner-codes/") ||
        url.pathname.startsWith("/shops-made/") || url.pathname.startsWith("/pilot-making/")) {
      return shopsAuthRoute(this.ctx.storage, request, url);
    }
    // Owner messages on LINE (owner-line-store.ts): Manut AI's own account, link codes and wrong guesses, kept here
    // because a code arrives naming no shop.
    if (url.pathname.startsWith("/owner-line/")) {
      return ownerLineAuthRoute(this.ctx.storage, request);
    }
    // Anonymous problem reports to the Manut team (reports-store.ts, item 402): kept here with no IP, workspace id,
    // or device id; texts expire after 90 days while aggregate counts remain.
    if (url.pathname.startsWith("/reports/")) {
      return reportsAuthRoute(this.ctx.storage, request, url);
    }
    if (url.pathname === "/flags") {
      if (request.method === "GET") {
        const flags = (await this.ctx.storage.get<Record<string, boolean>>("flags")) ?? {};
        return Response.json(flags);
      }
      if (request.method === "POST") {
        let body: Record<string, unknown>;
        try {
          body = await request.json<Record<string, unknown>>();
        } catch {
          return Response.json({ error: "invalid_json" }, { status: 400 });
        }
        const next = (await this.ctx.storage.get<Record<string, boolean>>("flags")) ?? {};
        for (const key of ["officeCloud", "officeRoutines", "officeExternalWrites", "officeInbound", "officeSharing", "shopFeed",
          "artifactLinks", "skillLinks", "chatLinks", "buddyChat", "chatJobs", "ownerLine", "stripePayments", "reports"]) {
          if (body[key] === undefined) continue;
          if (typeof body[key] !== "boolean") {
            return Response.json({ error: "invalid_request" }, { status: 400 });
          }
          next[key] = body[key];
        }
        await this.ctx.storage.put("flags", next);
        return Response.json(next);
      }
    }
    return new Response("Method Not Allowed", { status: 405 });
  }

  private async exchange(request: Request): Promise<Response> {
    let body: { provider?: unknown; identityToken?: unknown; nonce?: unknown; deviceId?: unknown; authorizationCode?: unknown };
    const exchanged = await readJsonBody<typeof body>(request, MAX_BODY_BYTES);
    if (!exchanged.ok) return noStoreJson({ error: exchanged.error }, exchanged.status);
    body = exchanged.value;
    if (body !== null && typeof body === "object" && body.provider === "email") return this.exchangeEmail(body);
    if (
      body.provider !== "apple" ||
      typeof body.identityToken !== "string" ||
      typeof body.nonce !== "string" ||
      typeof body.deviceId !== "string" ||
      body.deviceId.length === 0 ||
      body.deviceId.length > 128 ||
      // The authorization code Apple gave the app with the identity token, when the app sends it (item 124): it is
      // exchanged for the refresh token that deleting the account revokes (apple-tokens.ts). Any other value is refused
      // rather than dropped.
      (body.authorizationCode !== undefined && !isAuthorizationCode(body.authorizationCode))
    ) {
      return noStoreJson({ error: "invalid_request" }, 400);
    }
    // The test key's private half is committed, so it is honoured only on a test Worker (test-origin.ts).
    const testKeys = testWorker(this.authEnv) ? this.authEnv.TEST_JWKS_JSON : undefined;
    if (!this.authEnv.APPLE_CLIENT_ID && !testKeys) {
      return noStoreJson({ error: "identity_not_configured" }, 400);
    }
    let tenant: string;
    let identityExpiry: number;
    let email: string | undefined;
    try {
      const identity = await verifyAppleToken(body.identityToken, body.nonce, {
        clientId: this.authEnv.APPLE_CLIENT_ID ?? "test-client",
        jwksJson: testKeys,
        jwksUrl: this.authEnv.APPLE_JWKS_URL,
      });
      tenant = identity.tenant;
      identityExpiry = identity.exp;
      email = identity.email;
    } catch {
      return noStoreJson({ error: "invalid_identity" }, 401);
    }
    const [minted, usedHash] = await Promise.all([
      mintSession(tenant, body.deviceId, email),
      sha256Hex(body.identityToken),
    ]);
    const usedKey = `used:${usedHash}`;
    // Verification can suspend; consuming the token and issuing its session are one
    // transaction, so concurrent devices cannot both exchange the same signed identity.
    const issued = await this.ctx.storage.transaction(async (storage) => {
      if (await storage.get(usedKey) !== undefined) return false;
      const generation = wipeGeneration(await storage.get(`wiped:${tenant}`));
      if (identityExpiry <= Date.now() / 1_000) return false;
      await storage.put({ ...sessionWrites(minted, generation), [usedKey]: identityExpiry });
      await alarmBy(storage, identityExpiry);
      return true;
    });
    if (!issued) return noStoreJson({ error: "invalid_identity" }, 401);
    if (isAuthorizationCode(body.authorizationCode)) await this.keepAppleToken(tenant, body.authorizationCode);
    return sessionAnswer(minted);
  }

  /// Exchanges the sign-in's authorization code for the person's Apple refresh token and keeps it sealed, so deleting the
  /// account can revoke it (apple-tokens.ts, account-store.ts). The sign-in stands whatever happens here: without Apple's
  /// REST settings, or if Apple refuses the code, does not answer, or answers for someone else, nothing is kept, and a
  /// deletion then says the token could not be ended by us. Nothing of Apple's answer is logged or returned.
  private async keepAppleToken(tenant: string, code: string): Promise<void> {
    const config = appleRestConfig(this.authEnv);
    if (!config) return;
    try {
      const token = await exchangeCode(config, code, tenant.slice("apple:".length));
      if (token) await keepAppleGrant(this.ctx.storage, config, tenant, token);
    } catch {
      // Not kept: the sign-in is unaffected.
    }
  }

  /// Sends a sign-in code to an address (email-code.ts; docs/pilot-api.md, "Signing in by email"). Only the code's HMAC
  /// is kept, never the code, and the address names nothing stored: the record is keyed by its SHA-256. The answer is
  /// the same for every address, whether or not Manut AI or any shop knows it, since nothing here looks the address up,
  /// and it does not wait for the email: the object stays up while the send is pending, and whatever the email service
  /// says goes to the log as an error code alone (email-sender.ts).
  ///
  /// Every ask is counted against where it came from: the Worker names the source group its ingress limit counted
  /// (`x-code-source`), which is kept only as tags under the secret (approval-link.ts, `macCodeSource`), and an ask
  /// without one is refused before anything is kept.
  private async emailCode(request: Request): Promise<Response> {
    const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return noStoreJson({ error: parsed.error }, parsed.status);
    const address = codeRequestAddress(parsed.value);
    if (!address) return noStoreJson({ error: "invalid_request" }, 400);
    const sender = emailSignIn(this.authEnv);
    if (!sender) return noStoreJson({ error: "email_not_configured" }, 400);
    const source = codeSource(request.headers.get("x-code-source"));
    if (!source) return noStoreJson({ error: "invalid_request" }, 400);
    const secret = this.authEnv.APPROVAL_LINK_SECRET;
    const account = await emailAccount(address);
    const code = sixDigitCode();
    const [mac, fromHere, fromAnywhere] = await Promise.all([
      macEmailCode(secret, account, code),
      macCodeSource(secret, source, account),
      macCodeSource(secret, source),
    ]);
    const key = codeKey(account);
    // The limits are read and the new code stored and counted in one transaction, so two requests for one address at
    // once send one code, and the day's count never misses a send. The day's limits come first: they are the same for
    // every address. A new code replaces the one before it.
    const decided = await this.ctx.storage.transaction(async (storage) => {
      const now = Date.now() / 1_000;
      const today = countCodeDay(readCodeDay(await storage.get(CODE_DAY_KEY), now), fromAnywhere, now);
      if (!today.ok) return today;
      const decision = sendCode(readCodeRecord(await storage.get(key)), mac, now, fromHere);
      if (!decision.ok) return { ...decision, status: 429, error: "too_many_codes" } as const;
      await storage.put({ [key]: decision.record, [CODE_DAY_KEY]: today.today });
      await alarmBy(storage, purgeAt(decision.record));
      return decision;
    });
    if (!decided.ok) {
      return noStoreJson({ error: decided.error, retryAfter: decided.retryAfter },
        decided.status, { "retry-after": String(decided.retryAfter) });
    }
    this.ctx.waitUntil(deliver(sender, codeEmail(address, code)));
    return noStoreJson({ sent: true, expiresIn: CODE_TTL_SECONDS, resendIn: RESEND_SECONDS });
  }

  /// Signs in with a code sent by email (email-code.ts). The tenant is `email:` and the SHA-256 of the address, and the
  /// session is minted, stored and answered by the same code as Apple's, with the address as its email, so an email
  /// invite matches it (docs/people.md). The try's HMAC is made before the transaction, which compares it with the
  /// stored one with no await between the read and the write: a right code is used up in the same transaction that
  /// stores the session, so of two devices racing with one code, exactly one is signed in.
  private async exchangeEmail(body: unknown): Promise<Response> {
    const asked = emailExchange(body);
    if (!asked) return noStoreJson({ error: "invalid_request" }, 400);
    if (!emailSignIn(this.authEnv)) return noStoreJson({ error: "email_not_configured" }, 400);
    const account = await emailAccount(asked.address);
    const tenant = emailTenant(account);
    const [tried, minted] = await Promise.all([
      macEmailCode(this.authEnv.APPROVAL_LINK_SECRET, account, asked.code),
      mintSession(tenant, asked.deviceId, asked.address),
    ]);
    const key = codeKey(account);
    const outcome = await this.ctx.storage.transaction(async (storage) => {
      const result = tryCode(readCodeRecord(await storage.get(key)), (mac) => timingSafeEqual(mac, tried),
        Date.now() / 1_000);
      if (result.kind === "wrong") await storage.put(key, result.record);
      if (result.kind !== "right") return result;
      const generation = wipeGeneration(await storage.get(`wiped:${tenant}`));
      await storage.put({ [key]: result.record, ...sessionWrites(minted, generation) });
      // The alarm sweeps sessions too (session-index.ts), so one is due by the time this access record ends.
      await alarmBy(storage, minted.session.exp);
      return result;
    });
    if (outcome.kind === "right") return sessionAnswer(minted);
    if (outcome.kind === "wrong") {
      return noStoreJson({ error: "wrong_code", triesLeft: outcome.triesLeft }, 401);
    }
    return noStoreJson({ error: "code_ended" }, 401);
  }

  /// One alarm covers consumed identities and email sign-in records together; no token, code or claim body is stored.
  /// Unknown consumption records stay fail-closed rather than forgetting an unexpired consumption. An email sign-in
  /// record goes a day after its last send (email-code.ts, `purgeAt`); one this code did not write holds no code anyone
  /// can use, so it goes at once. The same alarm sweeps ended sessions, a bounded page a run (session-index.ts).
  override async alarm(): Promise<void> {
    // A deleted account's Apple token whose revoke failed is tried again first, outside the transaction below, since each
    // try waits on Apple (account-store.ts). Its next try is counted with the rest of the alarm's work in that transaction.
    await retryAppleRevokes(this.ctx.storage, this.authEnv);
    const now = Date.now() / 1_000;
    await this.ctx.storage.transaction(async (storage) => {
      let next = Infinity;
      let startAfter: string | undefined;
      // Bound memory and each delete batch to the storage API's 128-key limit.
      // The cursor advances over retained and removed keys alike.
      while (true) {
        const consumed = await storage.list<number>({ prefix: "used:", limit: 128,
          ...(startAfter === undefined ? {} : { startAfter }) });
        const expired: string[] = [];
        for (const [key, expiry] of consumed) {
          startAfter = key;
          if (!Number.isFinite(expiry)) continue;
          if (expiry <= now) expired.push(key);
          else next = Math.min(next, expiry);
        }
        if (expired.length) await storage.delete(expired);
        if (consumed.size < 128) break;
      }
      startAfter = undefined;
      while (true) {
        const records: Map<string, unknown> = await storage.list({ prefix: CODE_KEY_PREFIX, limit: 128,
          ...(startAfter === undefined ? {} : { startAfter }) });
        const done: string[] = [];
        for (const [key, value] of records) {
          startAfter = key;
          const record = readCodeRecord(value);
          const until = record ? purgeAt(record) : -Infinity;
          if (until <= now) done.push(key);
          else next = Math.min(next, until);
        }
        if (done.length) await storage.delete(done);
        if (records.size < 128) break;
      }
      // Sessions too, a bounded page a run from where the last run stopped (session-index.ts).
      next = Math.min(next, await sweepSessions(storage, now), (await nextRevokeAt(storage)) / 1_000);
      if (Number.isFinite(next)) await storage.setAlarm(Math.ceil(next * 1_000));
      else await storage.deleteAlarm();
    });
  }

  private async refresh(request: Request): Promise<Response> {
    let body: { refreshToken?: unknown; deviceId?: unknown };
    const refreshed = await readJsonBody<typeof body>(request, MAX_BODY_BYTES);
    if (!refreshed.ok) return noStoreJson({ error: refreshed.error }, refreshed.status);
    body = refreshed.value;
    if (typeof body.refreshToken !== "string" || typeof body.deviceId !== "string") {
      return noStoreJson({ error: "invalid_request" }, 400);
    }
    const access = randomToken();
    const refresh = randomToken();
    const csrf = randomToken();
    const [presentedHash, accessHash, refreshHash, csrfHash] = await Promise.all([
      sha256Hex(body.refreshToken),
      sha256Hex(access),
      sha256Hex(refresh),
      sha256Hex(csrf),
    ]);
    // Reading the grant, checking the wipe and rotating both credentials must
    // commit together. A wipe racing this call either invalidates its new pair
    // or makes this transaction refuse the old generation.
    return this.ctx.storage.transaction(async (storage) => {
      const grant = await storage.get<RefreshRec>(`srt:${presentedHash}`);
      if (!grant || grant.deviceId !== body.deviceId) {
        return noStoreJson({ error: "invalid_grant" }, 401);
      }
      const now = Date.now() / 1000;
      const generation = wipeGeneration(await storage.get(`wiped:${grant.tenant}`));
      await storage.delete([`sat:${grant.accessHash}`, `srt:${presentedHash}`, sessionIndexKey(grant.tenant, presentedHash)]);
      if (grant.exp <= now || wipeGeneration(grant.wipeGeneration) !== generation) {
        return noStoreJson({ error: "invalid_grant" }, 401);
      }
      const born = grant.born ?? now;
      if (now - born > REFRESH_ABSOLUTE_TTL_SECONDS) {
        return noStoreJson({ error: "session_expired" }, 401);
      }
      // The chain keeps its id through every refresh. A grant minted before ids existed gets one now, so the owner
      // sessions this device opens from here on can name its sign-in (item 237u2).
      const kept = { ...(grant.email ? { email: grant.email } : {}),
        chain: typeof grant.chain === "string" && CHAIN_ID.test(grant.chain) ? grant.chain : randomToken() };
      const session: SessionRec = { tenant: grant.tenant, deviceId: grant.deviceId,
        exp: now + ACCESS_TTL_SECONDS, refreshHash, csrfHash, wipeGeneration: generation, ...kept };
      const next: RefreshRec = { accessHash, tenant: grant.tenant, deviceId: grant.deviceId,
        exp: now + REFRESH_TTL_SECONDS, born, wipeGeneration: generation, ...kept };
      const row: SessionIndexRow = { accessHash, generation, chain: kept.chain };
      await storage.put({ [`sat:${accessHash}`]: session, [`srt:${refreshHash}`]: next,
        [sessionIndexKey(grant.tenant, refreshHash)]: row });
      await alarmBy(storage, session.exp);
      return noStoreJson({ accessToken: access, refreshToken: refresh, csrf,
        expiresIn: ACCESS_TTL_SECONDS, tenant: grant.tenant });
    });
  }

  private async revoke(request: Request): Promise<Response> {
    const header = request.headers.get("authorization") ?? "";
    if (!header.startsWith("Bearer ")) return noStoreJson({ error: "unauthorized" }, 401);
    const accessHash = await sha256Hex(header.slice("Bearer ".length));
    const session = await this.ctx.storage.get<SessionRec>(`sat:${accessHash}`);
    if (!session) return noStoreJson({ error: "invalid_session" }, 401);
    await this.forget(accessHash, session.refreshHash, session.tenant);
    return noStoreJson({ revoked: true });
  }

  private async verify(request: Request): Promise<Response> {
    let body: { token?: unknown };
    try {
      body = await request.json<typeof body>();
    } catch {
      return Response.json({ ok: false });
    }
    if (typeof body.token !== "string") return Response.json({ ok: false });
    const accessHash = await sha256Hex(body.token);
    return this.ctx.storage.transaction(async (storage) => {
      const session = await storage.get<SessionRec>(`sat:${accessHash}`);
      if (!session) return Response.json({ ok: false });
      const generation = wipeGeneration(await storage.get(`wiped:${session.tenant}`));
      if (wipeGeneration(session.wipeGeneration) !== generation) {
        await storage.delete([`sat:${accessHash}`, `srt:${session.refreshHash}`,
          sessionIndexKey(session.tenant, session.refreshHash)]);
        return Response.json({ ok: false });
      }
      // An access token past its hour removes itself only. Its refresh grant lives 30 days and is what renews the person,
      // so deleting it here signed out anyone whose request arrived a moment after the hour (a retry after a 401 presents it).
      if (session.exp <= Date.now() / 1000) {
        await storage.delete(`sat:${accessHash}`);
        return Response.json({ ok: false });
      }
      // The verified email and the chain's id ride along only for the routes that check who is signed in (people.ts);
      // every other route reads the tenant alone.
      return Response.json({ ok: true, tenant: session.tenant, ...(session.email ? { email: session.email } : {}),
        ...(session.chain ? { chain: session.chain } : {}) });
    });
  }

  /// `{ tenant, chains }` from the Worker alone (`x-admin`): ends each named sign-in of `tenant`, its access token and its
  /// refresh token both, in one transaction (session-index.ts, `endTenantChains`), for an owner signing one of their devices
  /// out from Settings (people.ts, item 237u2). Answers `{ ended }`, how many it found to end; a chain already gone counts
  /// nothing, so asking again is safe. 1 to `MAX_END_SIGN_INS` well-formed ids, or 400 and nothing ended; a tenant with
  /// more sessions than one call reads is 503 `too_many_sessions` and nothing ended.
  private async endSignIns(request: Request): Promise<Response> {
    if (request.headers.get("x-admin") !== "1") return Response.json({ error: "forbidden" }, { status: 403 });
    const parsed = await readJsonBody<{ tenant?: unknown; chains?: unknown }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const { tenant, chains } = parsed.value ?? {};
    if (typeof tenant !== "string" || !tenant || !Array.isArray(chains) || chains.length === 0 ||
      chains.length > MAX_END_SIGN_INS || !chains.every((one) => typeof one === "string" && CHAIN_ID.test(one))) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const ended = await this.ctx.storage.transaction((storage) =>
      endTenantChains(storage, tenant, new Set(chains as string[])));
    if (ended === null) return Response.json({ error: "too_many_sessions" }, { status: 503 });
    return Response.json({ ended });
  }

  private async forget(accessHash: string, refreshHash: string | null, tenant: string): Promise<void> {
    await this.ctx.storage.delete(`sat:${accessHash}`);
    if (refreshHash) await this.ctx.storage.delete([`srt:${refreshHash}`, sessionIndexKey(tenant, refreshHash)]);
  }

  /// Verifies a session-bound CSRF token for company-console writes. The
  /// session's access token arrives in the Authorization header (never
  /// ambient), so this is defense in depth plus the contract the web console
  /// codes against. Sessions minted before CSRF existed have no hash and
  /// fail closed here until they refresh.
  private async csrfCheck(request: Request): Promise<Response> {
    let body: { token?: unknown; csrf?: unknown };
    try {
      body = await request.json<typeof body>();
    } catch {
      return Response.json({ ok: false });
    }
    if (typeof body.token !== "string" || typeof body.csrf !== "string") {
      return Response.json({ ok: false });
    }
    const accessHash = await sha256Hex(body.token);
    const session = await this.ctx.storage.get<SessionRec>(`sat:${accessHash}`);
    if (!session || session.exp <= Date.now() / 1000) return Response.json({ ok: false });
    if (!session.csrfHash) return Response.json({ ok: false });
    return Response.json({ ok: timingSafeEqual(await sha256Hex(body.csrf), session.csrfHash) });
  }

  /// Account-level company-creation entitlement. Absent means not entitled:
  /// fail closed, so tenant membership never implies a right to mint new
  /// companies. Only the worker writes this, on the operator-authed admin
  /// route, carrying `x-admin`.
  private async readEntitlement(url: URL): Promise<Response> {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!tenant) return Response.json({ error: "invalid_request" }, { status: 400 });
    const record = await this.ctx.storage.get<{ canCreateCompany: boolean }>(`entitlement:${tenant}`);
    return Response.json({ canCreateCompany: record?.canCreateCompany === true });
  }

  private async writeEntitlement(request: Request): Promise<Response> {
    if (request.headers.get("x-admin") !== "1") {
      return Response.json({ error: "forbidden" }, { status: 403 });
    }
    const parsed = await readJsonBody<{ tenant?: unknown; canCreateCompany?: unknown }>(
      request,
      MAX_BODY_BYTES,
    );
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const body = parsed.value;
    if (typeof body.tenant !== "string" || !body.tenant || typeof body.canCreateCompany !== "boolean") {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    await this.ctx.storage.put(`entitlement:${body.tenant}`, { canCreateCompany: body.canCreateCompany });
    return Response.json({ tenant: body.tenant, canCreateCompany: body.canCreateCompany });
  }

  /// Per-tenant membership index. The CompanyObject stays authoritative;
  /// these rows only answer "which companies am I in". Writes come from the
  /// worker after the company authority confirms the change, carrying
  /// `x-admin` like other worker-internal calls.
  private async readMemberships(url: URL): Promise<Response> {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!tenant) return Response.json({ error: "invalid_request" }, { status: 400 });
    const entries = (await this.ctx.storage.get<MembershipEntry[]>(`memberships:${tenant}`)) ?? [];
    return Response.json({ memberships: entries });
  }

  private async writeMembership(request: Request): Promise<Response> {
    if (request.headers.get("x-admin") !== "1") {
      return Response.json({ error: "forbidden" }, { status: 403 });
    }
    const parsed = await readJsonBody<{ tenant?: unknown; companyId?: unknown; role?: unknown }>(
      request,
      MAX_BODY_BYTES,
    );
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const body = parsed.value;
    if (typeof body.tenant !== "string" || !body.tenant || typeof body.companyId !== "string" || !body.companyId) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    if (typeof body.role !== "string" || !body.role) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const entries = (await this.ctx.storage.get<MembershipEntry[]>(`memberships:${body.tenant}`)) ?? [];
    const next = entries.filter((entry) => entry.companyId !== body.companyId);
    next.push({ companyId: body.companyId, role: body.role });
    await this.ctx.storage.put(`memberships:${body.tenant}`, next);
    return Response.json({ memberships: next });
  }

  private async removeMembership(request: Request): Promise<Response> {
    if (request.headers.get("x-admin") !== "1") {
      return Response.json({ error: "forbidden" }, { status: 403 });
    }
    const parsed = await readJsonBody<{ tenant?: unknown; companyId?: unknown }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const body = parsed.value;
    if (typeof body.tenant !== "string" || !body.tenant || typeof body.companyId !== "string" || !body.companyId) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const entries = (await this.ctx.storage.get<MembershipEntry[]>(`memberships:${body.tenant}`)) ?? [];
    const next = entries.filter((entry) => entry.companyId !== body.companyId);
    await this.ctx.storage.put(`memberships:${body.tenant}`, next);
    return Response.json({ memberships: next });
  }

  private async readInboundRoutes(url: URL): Promise<Response> {
    const provider = url.searchParams.get("provider") ?? "";
    const account = url.searchParams.get("account") ?? "";
    if (!provider || !account) return Response.json({ error: "invalid_request" }, { status: 400 });
    const key = `inbound-route:${provider}:${encodeURIComponent(account)}`;
    const routes = (await this.ctx.storage.get<InboundRoute[]>(key)) ?? [];
    return Response.json({ routes });
  }

  /// Written by the worker when a connection is stored, never by a client:
  /// only the connections route sends `x-admin` here.
  private async writeInboundRoute(request: Request): Promise<Response> {
    if (request.headers.get("x-admin") !== "1") {
      return Response.json({ error: "forbidden" }, { status: 403 });
    }
    const parsed = await readJsonBody<{
      provider?: unknown;
      accountId?: unknown;
      tenant?: unknown;
      connectionId?: unknown;
    }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const body = parsed.value;
    const bounded = (value: unknown): value is string =>
      typeof value === "string" && value.length > 0 && value.length <= 256;
    if (!bounded(body.provider) || !bounded(body.accountId) || !bounded(body.tenant) || !bounded(body.connectionId)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const key = `inbound-route:${body.provider}:${encodeURIComponent(body.accountId)}`;
    const routes = (await this.ctx.storage.get<InboundRoute[]>(key)) ?? [];
    const route: InboundRoute = { tenant: body.tenant, connectionId: body.connectionId };
    const next = [route, ...routes.filter((entry) => entry.connectionId !== route.connectionId)].slice(
      0,
      MAX_INBOUND_ROUTES,
    );
    await this.ctx.storage.put(key, next);
    return Response.json({ routes: next.length });
  }

  /// Wipes a tenant's sessions and the global index rows that name it, all
  /// but a pilot shop's registry row, which the tenant deletion removes last
  /// of all (tenant-data.ts). Consent, the task index, attention items and
  /// the tombstone live in the per-tenant TenantObject (M4 phase 1) and are
  /// wiped through the worker alongside tasks, connections, and schedules.
  private async tenantWipe(request: Request): Promise<Response> {
    if (request.headers.get("x-wipe") !== "1") {
      return Response.json({ error: "forbidden" }, { status: 403 });
    }
    let body: { tenant?: unknown };
    try {
      body = await request.json<typeof body>();
    } catch {
      return Response.json({ error: "invalid_json" }, { status: 400 });
    }
    if (typeof body.tenant !== "string" || !body.tenant) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const tenant = body.tenant;
    // A durable generation invalidates orphaned grants too. This counter avoids
    // wall-clock ties: a new sign-in immediately after a wipe remains usable.
    const generation = await this.ctx.storage.transaction(async (storage) => {
      const next = wipeGeneration(await storage.get(`wiped:${tenant}`)) + 1;
      if (!Number.isSafeInteger(next)) throw new Error("invalid_wipe_generation");
      await storage.put(`wiped:${tenant}`, next);
      return next;
    });
    // The tenant's own sessions, found through its own index rows: nobody else's session is read (session-index.ts).
    const sessionsWiped = await wipeTenantSessions(this.ctx.storage, tenant, generation);
    // Company-console state for this tenant goes with the sessions: the
    // account entitlement and the membership index. Company records
    // themselves are owned by their companies, not by any one member.
    // A pilot shop's registry row stays until the shop's own data is gone,
    // so a deletion that stops part way never takes the shop off the
    // operator console's list while data is left.
    await this.ctx.storage.delete([`entitlement:${body.tenant}`, `memberships:${body.tenant}`]);
    // An email identity's sign-in record (email-code.ts) is keyed by the same hash its tenant carries, so it goes with
    // the sessions: a live code, and when codes were sent.
    if (tenant.startsWith(EMAIL_TENANT_PREFIX)) {
      await this.ctx.storage.delete(codeKey(tenant.slice(EMAIL_TENANT_PREFIX.length)));
    }
    // A pilot shop's live LINE link code goes too (owner-line-store.ts), so no code outlives the shop it would link.
    await forgetOwnerLinkCode(this.ctx.storage, body.tenant);
    // Inbound routes name the tenant, so they go too. The index is keyed by
    // provider account, not tenant, so this scans it; it holds one row per
    // connected workspace and stays small.
    for (const [key, routes] of await this.ctx.storage.list<InboundRoute[]>({ prefix: "inbound-route:" })) {
      const kept = routes.filter((route) => route.tenant !== body.tenant);
      if (kept.length === routes.length) continue;
      if (kept.length === 0) await this.ctx.storage.delete(key);
      else await this.ctx.storage.put(key, kept);
    }
    // Every person's index rows that name a deleted shop go too, and a person's own waiting link code (shops-store.ts).
    wipeShopsTenant(this.ctx.storage, body.tenant);
    return Response.json({ sessionsWiped });
  }
}
