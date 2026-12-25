/// The people around a shop, from the Worker's side (docs/people.md; docs/pilot-api.md, "Helpers"). The rules are
/// `@manut/people-rules`'; the shop's record, its one transaction per change and its audit entry are people-store.ts's,
/// in the shop's TenantObject. This file has four parts:
///
/// - The operator routes, under the admin gate as exact `ADMIN_METHODS` entries: the operator invites, removes and sets
///   cover on the owner's word, whether or not the owner has an account linked (an owner without one, or one who lost
///   their phone, still asks the operator).
/// - The owner's own routes for the same changes, from their shop session (docs/several-shops.md, slice 4). Both kinds
///   of route make each change through the same operation of the shop's record, so there is one way to make it. One more
///   is theirs alone: the sign-ins helpers made lately (`GET /v1/people/devices`), which the owner's app reads to tell
///   them once of a new device (docs/people.md, "A helper's new device").
/// - A helper's own two routes, which need a signed-in session of the lifted auth: joining through an invite, and opening
///   the shop on another device. Each gives that device a helper session for the one shop.
/// - `callerOf`, who is calling a shop's session routes (approvals.ts, routines.ts, memory.ts, shops.ts and the owner's
///   routes here): the shop's own session is its owner, a helper session is a helper of the shop it names, and an owner
///   session is the owner of the shop it names. The role is never read from a request.
///
/// A helper session is a bearer token, `mhs1.<shop, base64url>.<64 hex characters>`. The shop's record keeps only its
/// SHA-256. The lifted AuthObject has no record of it, so every lifted session route answers 401 to it: a helper can
/// never act as the shop. An owner session (docs/several-shops.md) is the same shape under `mos1.`, given to the account
/// the operator linked to the shop as its owner, and kept the same way under that account. Nothing here sends anything:
/// an invite is a link the operator copies (LINE and email are parked).

import { maskSecrets } from "@manut/mask-secrets";
import {
  coverAt,
  HELPER_ACCESS,
  helperSees,
  type HelperAccess,
  type HelperSees,
  type Identity,
  type Invite,
  type PeopleState,
} from "@manut/people-rules";
import { mintInviteToken, openInviteToken } from "./approval-link";
import type { AuditActor } from "./audit-log";
import { sha256Hex } from "./auth";
import { readJsonBody } from "./body";
import { isValidTenant } from "./companies";
import { OWNER_SESSION } from "./owner-session";
import { operatorIdentity } from "./pilot";
import { keptIdentity, keptName, OWN_SIGN_OUT_ROUNDS, type DeviceKind, type OwnerDevice, type OwnerSessionCheck, type PeopleView, type SessionCheck,
  type UsualHours } from "./people-store";
export { OWNER_SESSION };
import type { PilotShopRecord } from "./pilot-store";
import { sessionOpenRefusal, type SessionLimitEnv } from "./session-limits";
import { indexShop } from "./shops-store";
import { authCall, tenantCall, type TenantDataEnv } from "./tenant-data";
import { timingSafeEqual } from "./timing-safe";

export type PeopleEnv = Pick<TenantDataEnv, "AUTH" | "TENANT"> & SessionLimitEnv & {
  /// Where the web app lives: an invite's link is `${WEB_ORIGIN}/join/{token}`.
  WEB_ORIGIN?: string;
  /// Signs invite links, as it signs the owner's links (approval-link.ts).
  APPROVAL_LINK_SECRET?: string;
  /// The operator key, which is never a session.
  CLOUD_API_KEY?: string;
};

const MAX_BODY_BYTES = 16 * 1024;
/// How long a helper session lasts, and an owner session as well. There is no refresh: the person opens the shop again
/// with their signed-in session, which the lifted auth keeps alive for up to 90 days. Removal, or unlinking the owner's
/// account, ends a session at once, whatever is left of it.
export const HELPER_SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const HELPER_TOKEN = /^mhs1\.([A-Za-z0-9_-]{1,512})\.([0-9a-f]{64})$/;
/// An owner session: the same shape under its own prefix, so the token says which of the shop's records holds it.
const OWNER_TOKEN = /^mos1\.([A-Za-z0-9_-]{1,512})\.([0-9a-f]{64})$/;
/// A sign-in's id as AuthObject writes it (`SessionRec.chain`).
const SIGN_IN_ID = /^[0-9a-f]{64}$/;
/// What the shop's object answers to a change it understood: the change, or a refusal of the rules'. Anything else is
/// the object failing, and is not passed on as if it were an answer.
const ANSWERED = new Set([200, 400, 403, 404, 409, 410]);

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// Whether `value` holds exactly the keys a route reads. Anything else, a `role` above all, is refused rather than
/// dropped, so a client's claim never even looks as if it were read.
export function hasExactly(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const present = Object.keys(value);
  return present.length === keys.length && present.every((key) => keys.includes(key));
}

const iso = (ms: number) => new Date(ms).toISOString();

export function bearer(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
}

function base64url(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/// The text a base64url segment spells, or null unless the segment is that text's one canonical spelling. The live feed's
/// tickets name their shop the same way (feed.ts).
export function fromBase64url(segment: string): string | null {
  try {
    const binary = atob(segment.replace(/-/g, "+").replace(/_/g, "/"));
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
      .decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
    return base64url(text) === segment ? text : null;
  } catch {
    return null;
  }
}

function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

function usableSecret(secret: string | undefined): secret is string {
  return typeof secret === "string" && secret.length >= 32;
}

// ---------------------------------------------------------------------------
// Who is calling
// ---------------------------------------------------------------------------

/// A person signed in with the lifted auth: their tenant, which is the verified provider subject (or, signed in by email,
/// `email:` and the address's hash), and the email the sign-in verified when the session has one. `signIn` is the id of
/// the device's sign-in (auth-object.ts, `SessionRec.chain`), which an owner session it opens keeps, so signing that device
/// out from Settings ends this sign-in too (item 237u2); absent for a session minted before it existed.
export type SignedInPerson = { tenant: string; email?: string; signIn?: string };

/// Who is signed in with the lifted auth: the tenant, and the email the sign-in verified when the session has one: the
/// one Apple verified, or the address a sign-in code went to (auth-object.ts, email-code.ts). Null for no session, an
/// ended one, a shop session and the operator key, which is never a session.
export async function signedInPerson(token: string, env: PeopleEnv): Promise<SignedInPerson | null> {
  if (!token || (env.CLOUD_API_KEY && timingSafeEqual(token, env.CLOUD_API_KEY))) return null;
  const response = await authCall(env, "/verify", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ token }) });
  if (!response.ok) return null;
  const result = (await response.json().catch(() => null)) as
    { ok?: unknown; tenant?: unknown; email?: unknown; chain?: unknown } | null;
  if (result?.ok !== true || typeof result.tenant !== "string" || !result.tenant) return null;
  return { tenant: result.tenant, ...(typeof result.email === "string" ? { email: result.email } : {}),
    ...(typeof result.chain === "string" && SIGN_IN_ID.test(result.chain) ? { signIn: result.chain } : {}) };
}

/// The identity a signed-in person can show an invite: the email their sign-in verified, or none. A helper is known in
/// the shop by that address, so either sign-in that verified it opens their helper sessions. Nothing signs in as a LINE
/// account yet (docs/people.md, "What needs the owner").
function accountOf(person: { email?: string }): Identity | null {
  return person.email ? { kind: "email", address: person.email } : null;
}

/// The kind of device a request came from, for the owner's Security page (item 237k), read from its User-Agent. A label
/// to recognise a device by, never a check: nothing decides anything by it. The desktop app's shell sends `ManutAI-App`
/// (apps/desktop/src-tauri/src/api_link.rs), and a request with no User-Agent at all is listed as the app too; anything
/// else this does not know is `other`.
export function deviceKindOf(request: Request): DeviceKind {
  const agent = request.headers.get("user-agent") ?? "";
  if (!agent.trim() || agent.startsWith("ManutAI-App")) return "app";
  if (/iPhone|iPod/.test(agent)) return "iphone";
  if (/iPad/.test(agent)) return "ipad";
  if (/Android/.test(agent)) return "android";
  if (/Macintosh|Mac OS X/.test(agent)) return "mac";
  if (/Windows/.test(agent)) return "windows";
  if (/Linux|X11|CrOS/.test(agent)) return "linux";
  return "other";
}

/// A new shop session token for `shop`: a helper's under `mhs1`, an owner's under `mos1`.
function mintToken(prefix: "mhs1" | "mos1", shop: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `${prefix}.${base64url(shop)}.${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/// The shop a shop session token of `pattern`'s kind names, or null when the token is not one. Naming a shop proves
/// nothing: only that shop's record holding the token's hash does.
function tokenShop(pattern: RegExp, token: string): string | null {
  const match = pattern.exec(token);
  const shop = match?.[1] ? fromBase64url(match[1]) : null;
  return shop !== null && isValidTenant(shop) ? shop : null;
}

/// Who is calling a shop's session routes: its approvals, and for its owner its routines, memory, consent, export and
/// people. The role comes from the credential alone:
/// - an owner session is the `owner` of the shop it names, while that shop's record holds it under the account linked
///   now, unended and unexpired (docs/several-shops.md); the decision names that account (`accountId`);
/// - a helper session is a `helper` of the shop it names, while that shop's record holds it, unended and unexpired;
/// - any other bearer is the lifted auth's session, whose tenant is the shop and its `owner` (the shop's own session).
///
/// A helper's `sees` is what the owner lets them see now (item 237i), read from the shop's record in the same check as
/// the session, never from the request.
export type Caller =
  | { role: "owner"; shop: string; accountId?: string; email?: string }
  | { role: "helper"; shop: string; helperId: string; name: string; sees: HelperSees };

/// Whether `caller` may read what `access` opens: the owner always, a helper only once the owner turned that switch on
/// for them. The one test every read route a switch opens makes (shops.ts, shop-budget.ts), so a switch cannot open
/// more on one route than on another; every other owner route still answers a helper 403 `owner_only` whatever is set.
export function callerSees(caller: Caller, access: HelperAccess): boolean {
  return caller.role === "owner" || caller.sees[access] === true;
}

/// Who the shop's audit log names for a change its owner makes from a session: the linked account by its id for an
/// owner session, and `owner-session` for the shop's own session, as their decisions name them (approvals.ts). Never
/// the account's subject, an email or a name.
export function ownerActor(caller: Extract<Caller, { role: "owner" }>): AuditActor {
  return { kind: "owner", id: caller.accountId ?? OWNER_SESSION };
}

/// Whether a bearer token has the shape of a shop session, an owner's (`mos1.`) or a helper's (`mhs1.`). The shape only
/// says which check to make: a session works only while its shop's record holds its hash (`callerOf`).
export function isShopSession(token: string): boolean {
  return tokenShop(OWNER_TOKEN, token) !== null || tokenShop(HELPER_TOKEN, token) !== null;
}

/// What only the session decides. A request that names any of these in its query is refused rather than read, so a
/// client's claim never even looks as if it were read.
const SESSION_DECIDES = ["shop", "tenant", "role"] as const;

export function queryNamesSession(url: URL): boolean {
  return SESSION_DECIDES.some((name) => url.searchParams.has(name));
}

/// The caller, or the refusal to send: 401 `unauthorized` for no session, 401 `removed` with the time for a session
/// whose helper the owner removed, and 401 `unlinked` with the time for an owner session whose account the operator
/// unlinked, so the app can say which.
export async function callerOf(request: Request, env: PeopleEnv): Promise<Caller | Response> {
  const token = bearer(request);
  const owned = tokenShop(OWNER_TOKEN, token);
  if (owned !== null) return ownerCallerOf(env, owned, token);
  const shop = tokenShop(HELPER_TOKEN, token);
  if (shop !== null) {
    const checked = await peopleCall(env, shop, "/people/session-check", { tokenHash: await sha256Hex(token) })
      .catch(() => null);
    if (!checked?.ok) return json({ error: "people_unavailable" }, 503);
    const session = await checked.json<SessionCheck>();
    if (session.ok) {
      return { role: "helper", shop, helperId: session.helperId, name: session.name, sees: helperSees(session) };
    }
    if (session.error === "removed") return json({ error: "removed", removedAt: iso(session.removedAt) }, 401);
    return json({ error: "unauthorized" }, 401);
  }
  const person = await signedInPerson(token, env);
  return person ? { role: "owner", shop: person.tenant, ...(person.email ? { email: person.email } : {}) }
    : json({ error: "unauthorized" }, 401);
}

/// The owner of `shop`, for an owner session the shop's record holds under its linked account, or the refusal to send.
async function ownerCallerOf(env: PeopleEnv, shop: string, token: string): Promise<Caller | Response> {
  const checked = await peopleCall(env, shop, "/people/owner-session-check", { tokenHash: await sha256Hex(token) })
    .catch(() => null);
  if (!checked?.ok) return json({ error: "people_unavailable" }, 503);
  const session = await checked.json<OwnerSessionCheck>();
  if (session.ok) return { role: "owner", shop, accountId: session.accountId };
  if (session.error === "unlinked") return json({ error: "unlinked", unlinkedAt: iso(session.unlinkedAt) }, 401);
  return json({ error: "unauthorized" }, 401);
}

// ---------------------------------------------------------------------------
// The shop's record
// ---------------------------------------------------------------------------

/// A change to the shop's people record, with the Worker's `x-people` header (people-store.ts).
export function peopleCall(env: Pick<TenantDataEnv, "TENANT">, tenant: string, path: string, body: Record<string, unknown>) {
  return tenantCall(env, tenant, path, { method: "POST", headers: { "content-type": "application/json", "x-people": "1" },
    body: JSON.stringify({ tenant, ...body }) });
}

/// The shop's people, or null when its object cannot be read.
export async function readPeople(env: Pick<TenantDataEnv, "TENANT">, tenant: string): Promise<PeopleView | null> {
  try {
    const response = await tenantCall(env, tenant, `/people?tenant=${encodeURIComponent(tenant)}`);
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    return await response.json<PeopleView>();
  } catch {
    return null;
  }
}

/// The pilot shop, or null when the tenant is not one. Throws when the shop's object cannot be read, so no route takes
/// a failed read for a missing shop.
export async function readShop(env: Pick<TenantDataEnv, "TENANT">, tenant: string): Promise<PilotShopRecord | null> {
  const response = await tenantCall(env, tenant, `/pilot/shop?tenant=${encodeURIComponent(tenant)}`);
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  if (!response.ok) throw new Error(`shop_read_${response.status}`);
  return (await response.json<{ shop: PilotShopRecord }>()).shop;
}

// ---------------------------------------------------------------------------
// What the console reads
// ---------------------------------------------------------------------------

type InviteView = { id: string; name: string; identity: Identity; status: "pending" | "used" | "revoked" | "expired";
  createdAt: string; expiresAt: string; inviteUrl?: string };

function inviteView(invite: Invite, name: string, nowMs: number): InviteView {
  return {
    id: invite.id,
    name,
    identity: invite.identity,
    // An invite past its 7 days is never used, so it reads as expired whatever the record still says.
    status: invite.status === "pending" && nowMs >= invite.expiresAt ? "expired" : invite.status,
    createdAt: iso(invite.createdAt),
    expiresAt: iso(invite.expiresAt),
  };
}

/// The invite's link, minted again at the same expiry, or null when links cannot be made in this environment.
async function inviteUrl(env: PeopleEnv, tenant: string, invite: Invite): Promise<string | null> {
  const webOrigin = originOf(env.WEB_ORIGIN);
  if (!webOrigin || !usableSecret(env.APPROVAL_LINK_SECRET)) return null;
  const token = await mintInviteToken(env.APPROVAL_LINK_SECRET, { tenant, inviteId: invite.id,
    expiresAtMs: invite.expiresAt });
  return `${webOrigin}/join/${token}`;
}

function awayView(state: PeopleState, names: Record<string, string>, nowMs: number) {
  if (!state.away) return null;
  return { helperId: state.away.helperId, name: names[state.away.helperId] ?? "", until: iso(state.away.until),
    inForce: coverAt(state, nowMs) !== null };
}

/// `GET /v1/admin/people` for the operator and `GET /v1/people` for the owner's session: the owner, with the account the
/// operator linked and how many devices have it open, every helper with how many devices they have open, every invite (a
/// pending one with its link to copy), the cover, the notes helpers passed on, and the helpers who were removed, by
/// name, so what they did can still be read with their name. The owner's account is shown by its link's id, never by
/// the subject it signs in as. On the owner's own route (`authority` present), `owner.identity` carries the owner's
/// verified email when known so the invite form can warn live against self-invites (item 359b); admin views omit it and
/// pass `{ redactNotes: true }` so helper pass-on notes never leave the server to the console.
async function peopleList(
  env: PeopleEnv,
  shop: PilotShopRecord,
  view: PeopleView,
  authority?: OwnerAuthority,
  options: { redactNotes?: boolean } = {},
) {
  const { state, names, devices, ownerAccount } = view;
  const nowMs = Date.now();
  const invites = await Promise.all(state.invites.map(async (invite) => {
    const shown = inviteView(invite, names[invite.id] ?? "", nowMs);
    const url = shown.status === "pending" ? await inviteUrl(env, shop.tenant, invite) : null;
    return url ? { ...shown, inviteUrl: url } : shown;
  }));
  const ownerEmail = authority ? (ownerAccount?.email ?? authority.ownerEmail) : undefined;
  const ownerIdentity: Identity | undefined = ownerEmail ? { kind: "email", address: ownerEmail } : undefined;
  return {
    tenant: shop.tenant,
    owner: {
      name: shop.ownerName,
      account: ownerAccount ? { id: ownerAccount.id, linkedAt: iso(ownerAccount.linkedAt),
        devices: view.ownerDevices } : null,
      ...(ownerIdentity ? { identity: ownerIdentity } : {}),
    },
    helpers: state.helpers.map((helper) => {
      let latestSeen = 0;
      for (const device of view.helperDevices) {
        if (device.helperId === helper.id && device.seenAt > latestSeen) latestSeen = device.seenAt;
      }
      return {
        id: helper.id,
        name: names[helper.id] ?? "",
        identity: helper.identity,
        joinedAt: iso(helper.joinedAt),
        devices: devices[helper.id] ?? 0,
        lastSeenAt: latestSeen > 0 ? iso(latestSeen) : null,
        ...helperExtras(view, helper.id),
        sees: helperSees(helper),
      };
    }),
    invites,
    away: awayView(state, names, nowMs),
    passedOn: state.passedOn.map((passed) => ({
      requestId: passed.requestId,
      kind: passed.kind,
      by: passed.by,
      name: names[passed.by] ?? "",
      // Operator views blank helper pass-on notes because those notes frequently quote customer requests.
      note: options.redactNotes ? "" : passed.note,
      at: iso(passed.at),
    })),
    removed: state.removed.map((id) => ({ id, name: names[id] ?? "" })),
  };
}

/// What item 237k adds to a helper as the owner and the helper read them: their usual hours, words only, or null, and the
/// grants the owner gave them, each named, true or false.
function helperExtras(view: PeopleView, helperId: string): { hours: UsualHours | null; grants: { hours: boolean } } {
  const hours = Object.hasOwn(view.hours, helperId) ? view.hours[helperId] ?? null : null;
  const grants = Object.hasOwn(view.grants, helperId) ? view.grants[helperId] ?? [] : [];
  return { hours, grants: { hours: grants.includes("hours") } };
}

/// `GET /v1/people/security` for the owner's session (item 237k): every helper with each device they are signed in on now,
/// last seen first: the session's id (no credential: a session is its token, which only its device holds), the kind of
/// device, when it signed in and when it was last seen. Never a token, a hash, an email or an account.
///
/// Item 237u adds `owner`: the owner's own devices of this workspace, for an owner session, each its session's id, kind and
/// times, with `current: true` on the session that asked, this device first. The workspace's own lifted session has no owner
/// devices, and gets `owner: null`. A read of those devices that fails fails the whole answer (503), so the page never shows
/// "only this device" for a read that did not happen.
async function securityList(env: PeopleEnv, shop: PilotShopRecord, view: PeopleView, authority?: OwnerAuthority) {
  const helpers = view.state.helpers.map((helper) => ({ id: helper.id, name: view.names[helper.id] ?? "",
    devices: view.helperDevices.filter((one) => one.helperId === helper.id).map((one) => ({ id: one.sessionId,
      kind: one.device, signedInAt: iso(one.openedAt), lastSeenAt: iso(one.seenAt) })) }));
  if (!authority?.ownerSessionHash) return { helpers, owner: null };
  const response = await peopleCall(env, shop.tenant, "/people/owner-devices", { tokenHash: authority.ownerSessionHash });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`owner_devices_${response.status}`);
  }
  const { devices } = await response.json<{ devices: OwnerDevice[] }>();
  return { helpers, owner: { devices: devices.map((one) => ({ id: one.sessionId, kind: one.device,
    signedInAt: iso(one.openedAt), lastSeenAt: iso(one.seenAt), current: one.current })) } };
}

/// `GET /v1/people/devices` for the owner's session: each sign-in a helper made lately, newest first, so the owner's app
/// can tell them once of a new device (docs/people.md, "A helper's new device"). Only the helper's id and the name the
/// owner gave them, when the session was opened, and the session's own id, which the app keeps to know it has already said
/// so. That id is no credential: a session is its token, which only its device holds, and the shop's record keeps only the
/// token's hash. Never a token, a hash, an email, a LINE id or the account a helper signed in with.
function deviceList(_env: PeopleEnv, _shop: PilotShopRecord, view: PeopleView) {
  return { devices: view.signIns.map((signIn) => ({ id: signIn.sessionId, helperId: signIn.helperId,
    name: view.names[signIn.helperId] ?? "", openedAt: iso(signIn.at) })) };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/// `/v1/admin/people*` (after the admin gate), the owner's own `/v1/people`, its devices and its changes, and a helper's
/// own `/v1/people/accept` and `/v1/people/session`. Answers null for any other path.
export async function peopleRoute(request: Request, url: URL, env: PeopleEnv, ctx: ExecutionContext):
  Promise<Response | null> {
  if (url.pathname === "/v1/admin/people" || url.pathname.startsWith("/v1/admin/people/")) {
    return operatorRoute(request, url, env, ctx);
  }
  if (url.pathname === "/v1/people/accept" || url.pathname === "/v1/people/session") {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    return url.pathname === "/v1/people/accept" ? acceptInvite(request, env) : openSession(request, env);
  }
  if (url.pathname === "/v1/people") return ownerRoute(request, url, env, null);
  if (url.pathname === "/v1/people/devices") return ownerRoute(request, url, env, null, deviceList);
  if (url.pathname === "/v1/people/security") return ownerRoute(request, url, env, null, securityList);
  if (url.pathname === "/v1/people/me" || url.pathname === "/v1/people/me/hours") return helperOwnRoute(request, url, env);
  const change = url.pathname.startsWith("/v1/people/") ? changeAt(url.pathname.slice("/v1/people/".length)) : null;
  return change ? ownerRoute(request, url, env, change) : null;
}

type OwnerAuthority = { owner: string; ownerSessionHash?: string; ownerEmail?: string };
type Write = (env: PeopleEnv, shop: PilotShopRecord, body: Record<string, unknown>, actor: AuditActor,
  authority?: OwnerAuthority) => Promise<Response>;

/// One change to the shop's people: `keys` is the exact body the owner's session sends for it (the operator's also names
/// the shop's `tenant`), `optional` lists optional keys the owner's session may also carry, `exact` checks what must be
/// exact inside it, and `write` makes the change through its one operation of the shop's record (people-store.ts),
/// whoever asks, so there is one way to make each change.
///
/// `ownerOnly` marks a change only the owner's own session makes: the operator has no route for it, even on the owner's
/// word, because what a helper may see or approve is the owner's alone (item 237i, item 327b).
type Change = { keys: readonly string[]; optional?: readonly string[]; exact?: (body: Record<string, unknown>) => boolean;
  write: Write; ownerOnly?: true };

/// Whether `value` holds all required `keys` and only keys in `keys` plus `optional`.
function hasAllowed(value: Record<string, unknown>, keys: readonly string[], optional: readonly string[] = []): boolean {
  const allowed = [...keys, ...optional];
  const present = Object.keys(value);
  return keys.every((key) => Object.hasOwn(value, key)) && present.every((key) => allowed.includes(key));
}

/// The changes, by the last part of their path: `/v1/admin/people/<path>` for the operator, on the owner's word, and
/// `/v1/people/<path>` for the owner's own session.
const CHANGES: Readonly<Record<string, Change>> = {
  invites: { keys: ["name", "identity"], optional: ["approval"],
    exact: (body) => isExactIdentity(body.identity) && (body.approval === undefined || typeof body.approval === "string"),
    write: createInvite },
  // Item 327b: owner-only approval-core flow before creating an invite (`invites/approval` -> `invites/approval/decision`
  // -> `invites` with `{ name, identity, approval }`).
  "invites/approval": { keys: ["name", "identity"], ownerOnly: true, exact: (body) => isExactIdentity(body.identity),
    write: async (env, shop, body, _actor, authority) => {
      const name = keptName(body.name);
      const identity = keptIdentity(body.identity);
      if (!name || !identity || !authority) return json({ error: "invalid_request" }, 400);
      return answered(await peopleCall(env, shop.tenant, "/people/invite/approval", {
        name, identity, shopName: maskSecrets(shop.name), ...authority,
      }));
    } },
  "invites/approval/decision": { keys: ["approval", "seenRevision", "approve"], ownerOnly: true,
    exact: (body) => typeof body.approval === "string" && typeof body.approve === "boolean" &&
      Number.isSafeInteger(body.seenRevision) && Number(body.seenRevision) >= 1,
    write: async (env, shop, body, _actor, authority) => {
      if (!authority) return json({ error: "invalid_request" }, 400);
      return answered(await peopleCall(env, shop.tenant, "/people/invite/approval/decision", {
        approval: body.approval, seenRevision: body.seenRevision, approve: body.approve, ...authority,
      }));
    } },
  "invites/revoke": { keys: ["inviteId"], write: async (env, shop, body, actor) => {
    if (typeof body.inviteId !== "string") return json({ error: "invalid_request" }, 400);
    const response = await peopleCall(env, shop.tenant, "/people/revoke-invite", { inviteId: body.inviteId, actor });
    const answer = await answered(response);
    if (response.status !== 200) return answer;
    const { invite } = await answer.json<{ invite: Invite }>();
    const people = await readPeople(env, shop.tenant);
    return json({ invite: inviteView(invite, people?.names[invite.id] ?? "", Date.now()) });
  } },
  remove: { keys: ["helperId"], write: async (env, shop, body, actor) => {
    if (typeof body.helperId !== "string") return json({ error: "invalid_request" }, 400);
    return answered(await peopleCall(env, shop.tenant, "/people/remove", { helperId: body.helperId, actor }));
  } },
  away: { keys: ["helperId", "until"], write: async (env, shop, body, actor) => {
    if (typeof body.helperId !== "string") return json({ error: "invalid_request" }, 400);
    // A date the rules can compare, or `bad_date`, as the rules answer a date that is not in the future.
    const until = typeof body.until === "string" ? Date.parse(body.until) : Number.NaN;
    if (!Number.isFinite(until)) return json({ error: "bad_date" }, 400);
    const response = await peopleCall(env, shop.tenant, "/people/away", { helperId: body.helperId, until, actor });
    if (response.status !== 200) return answered(response);
    await response.body?.cancel();
    const people = await readPeople(env, shop.tenant);
    if (!people) return json({ error: "people_unavailable" }, 503);
    return json({ away: awayView(people.state, people.names, Date.now()) });
  } },
  "away/clear": { keys: [], write: async (env, shop, _body, actor) =>
    answered(await peopleCall(env, shop.tenant, "/people/away-clear", { actor })) },
  // The owner turns one grant on or off for one helper (item 237k): `{ helperId, grant, allowed }`, with `grant` one the
  // record knows (`HELPER_GRANTS`, people-store.ts) and `allowed` exactly true or false. The answer is the helper's grants.
  // Owner-only, as what a helper may see is (item 237i): what a helper may do is the owner's to grant, so the operator has
  // no route for it even on the owner's word (the lead's ruling on #425).
  grants: { keys: ["helperId", "grant", "allowed"], ownerOnly: true, exact: (body) => typeof body.allowed === "boolean",
    write: async (env, shop, body, actor) => {
      if (typeof body.helperId !== "string" || typeof body.grant !== "string") return json({ error: "invalid_request" }, 400);
      const response = await peopleCall(env, shop.tenant, "/people/grant", { helperId: body.helperId, grant: body.grant,
        allowed: body.allowed, actor });
      if (response.status !== 200) return answered(response);
      const done = await response.json<{ helperId: string; grants: string[] }>();
      return json({ helperId: done.helperId, grants: { hours: done.grants.includes("hours") } });
    } },
  // The owner signs one of a helper's devices out from the Security page (item 237k): `{ helperId, deviceId }`, the device
  // as `GET /v1/people/security` named it. It ends that session as the device's own sign-out would, and no other. It is the
  // Security page's action, so it is owner-only too (the lead's ruling on #425).
  "devices/sign-out": { keys: ["helperId", "deviceId"], ownerOnly: true, write: async (env, shop, body, actor) => {
    if (typeof body.helperId !== "string" || typeof body.deviceId !== "string") return json({ error: "invalid_request" }, 400);
    const response = await peopleCall(env, shop.tenant, "/people/end-helper-device", { helperId: body.helperId,
      sessionId: body.deviceId, actor });
    if (response.status !== 200) return answered(response);
    const done = await response.json<{ helperId: string; signedOut: string }>();
    return json({ helperId: done.helperId, signedOut: done.signedOut });
  } },
  // The owner signs one of their own other devices out of this workspace from the Security page (item 237u): `{ deviceId }`,
  // the device as `GET /v1/people/security` named it under `owner`. Only an owner session has devices of its own, so the
  // workspace's own lifted session is 403 `owner_session_only`. The asking session is the one the store checks again in the
  // same write, so a session ended in the meantime ends nothing.
  "devices/mine/sign-out": { keys: ["deviceId"], ownerOnly: true, exact: (body) => typeof body.deviceId === "string",
    write: async (env, shop, body, actor, authority) => {
      if (!authority?.ownerSessionHash) return json({ error: "owner_session_only" }, 403);
      return ownSignOut(env, shop.tenant, authority.ownerSessionHash, actor, body.deviceId as string);
    } },
  // Sign out everywhere else (item 237u): `{}`. Every other live owner session of the account ends, with each one's
  // account sign-in (item 237u2); this one stays, with its own.
  "devices/mine/sign-out-others": { keys: [], ownerOnly: true, write: async (env, shop, _body, actor, authority) => {
    if (!authority?.ownerSessionHash) return json({ error: "owner_session_only" }, 403);
    return ownSignOut(env, shop.tenant, authority.ownerSessionHash, actor, null);
  } },
  // `{ helperId, access, on }`, one switch at a time (`access` is `sales` or `chats`): what one helper may see beyond the
  // requests that wait. The other switch is never sent, so the API keeps what it holds. Each grant and each revoke is its
  // own entry in the shop's audit log (people-store.ts). It changes nothing a helper may
  // approve, which is approval-core's `mayDecide` alone.
  access: { keys: ["helperId", "access", "on"], ownerOnly: true,
    exact: (body) => typeof body.helperId === "string" && HELPER_ACCESS.some((access) => access === body.access) &&
      typeof body.on === "boolean",
    write: async (env, shop, body, actor) =>
      answered(await peopleCall(env, shop.tenant, "/people/access", { helperId: body.helperId, access: body.access,
        on: body.on, actor })) },
};

/// The change at `path`, or null. Only a path the table names as its own: never a name every object inherits.
function changeAt(path: string): Change | null {
  return Object.hasOwn(CHANGES, path) ? CHANGES[path] ?? null : null;
}

/// Whether an invite's identity is exactly a LINE account (`{ kind, id }`) or an email (`{ kind, address }`). The shop's
/// record keeps only those fields anyway (`keptIdentity`); a session's invite refuses anything more rather than drop it.
function isExactIdentity(value: unknown): boolean {
  return isRecord(value) && ((value.kind === "line" && hasExactly(value, ["kind", "id"])) ||
    (value.kind === "email" && hasExactly(value, ["kind", "address"])));
}

/// What the shop's object answered, passed on when it is an answer, or 503 when the object failed.
async function answered(response: Response): Promise<Response> {
  if (!ANSWERED.has(response.status)) {
    await response.body?.cancel();
    return json({ error: "people_unavailable" }, 503);
  }
  return json(await response.json(), response.status);
}

/// `answered`, and also a 401 from the store: the asking session stopped working between the Worker's check and the write
/// (signed out on that device, or the account unlinked), which is answered as every session route answers it.
async function answeredOrSignedOut(response: Response): Promise<Response> {
  if (response.status !== 401) return answered(response);
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return json({ error: body?.error === "unlinked" ? "unlinked" : "unauthorized" }, 401);
}

/// The owner signs one of their own other devices out (`deviceId`), or every other one (null), from Settings › Security
/// (items 237u and 237u2): each such device's owner session here ends, and so does the account sign-in it was opened with,
/// its access token and its refresh token, so it must sign in again. Three steps, since the sign-ins live in AuthObject
/// and the sessions in the shop's object, and no transaction holds both:
///
/// 1. The plan (`owner-sign-out-plan`): what would end, checked as the write checks it, and claimed, so a device this
///    sign-out will end, signing this one out at the same moment, is refused 409 `sign_out_busy` before it ends any
///    sign-in (CodeRabbit on #921). The claim changes no session and lapses within `SIGN_OUT_CLAIM_MS`.
/// 2. Its account sign-ins end in AuthObject (`/end-sign-ins`), only under the linked account's own tenant. If that does
///    not answer that it is done, no session has been ended in the shop and the answer is 503 `sign_out_unavailable`: the
///    devices are signed in here as they were, and the page says it could not sign them out. The sign-ins may or may not
///    have ended; asking again ends them, or finds them gone.
/// 3. The write (`end-owner-device`, `end-owner-others`) checks the asking session, the device and the plan again and
///    ends the sessions. A device that opened a session between 1 and 3 makes it refuse 409 `devices_changed`, and the
///    plan is read again, up to `OWN_SIGN_OUT_ROUNDS` times. Once any sign-in has ended, a failure is 503
///    `sign_out_unconfirmed`, which the page says it could not confirm and reads the list again.
///
/// A refresh racing step 2 cannot keep the device signed in: AuthObject's refresh and its ending are each one transaction on
/// the same object, so a refresh either commits first and its new tokens are ended, or after and finds its grant gone. A
/// request that checked the sign-in just before step 2 and opens an owner session after it is refused by the shop, which
/// keeps the ended sign-ins for a day (people-store.ts, `endedSignIns`), or its session is ended by step 3.
async function ownSignOut(env: PeopleEnv, tenant: string, tokenHash: string, actor: AuditActor, deviceId: string | null):
  Promise<Response> {
  const one = deviceId === null ? {} : { sessionId: deviceId };
  const ended = new Set<string>();
  // Once a sign-in has ended, a call to the shop that throws is not "unavailable, nothing changed" but unconfirmed, since
  // the account was changed (CodeRabbit on #921). Before that, the throw goes on to `ownerRoute`, which answers 503
  // `people_unavailable` as every route does.
  const shopCall = async (path: string, body: Record<string, unknown>): Promise<Response | null> => {
    try {
      return await peopleCall(env, tenant, path, body);
    } catch (error) {
      if (ended.size > 0) return null;
      throw error;
    }
  };
  for (let round = 0; round < OWN_SIGN_OUT_ROUNDS; round++) {
    const planned = await shopCall("/people/owner-sign-out-plan", { tokenHash, ...one });
    if (!planned) return json({ error: "sign_out_unconfirmed" }, 503);
    // The device named closed after its sign-in ended (it signed out on its own, or ran out): the write still ends its
    // other sessions opened with that sign-in and keeps it as ended, so nothing it opened with it stays working
    // (CodeRabbit on #921). The plan's 404 is only for a device never valid when no sign-in has ended yet.
    const closed = planned.status === 404 && deviceId !== null && ended.size > 0;
    // A plan that refuses busy on a retry (another device claimed meanwhile) after a sign-in ended is no "nothing changed"
    // either (CodeRabbit on #956): that sign-in is gone, so it is unconfirmed, as any other failure after one ended.
    if (planned.status !== 200 && !closed) return ended.size > 0 && planned.status !== 401 &&
      (!ANSWERED.has(planned.status) || planned.status === 409) ? signOutUnconfirmed(planned) : answeredOrSignedOut(planned);
    if (closed) {
      await planned.body?.cancel();
    } else {
      const plan = (await planned.json().catch(() => null)) as { subject?: unknown; signIns?: unknown } | null;
      const named = Array.isArray(plan?.signIns) && plan.signIns.every((one) => typeof one === "string")
        ? plan.signIns : null;
      if (typeof plan?.subject !== "string" || !named) {
        return ended.size > 0 ? json({ error: "sign_out_unconfirmed" }, 503) : json({ error: "sign_out_unavailable" }, 503);
      }
      const fresh = named.filter((signIn) => !ended.has(signIn));
      if (fresh.length > 0) {
        if (!(await endSignIns(env, plan.subject, fresh))) {
          return json({ error: ended.size > 0 ? "sign_out_unconfirmed" : "sign_out_unavailable" }, 503);
        }
        for (const signIn of fresh) ended.add(signIn);
      }
    }
    const response = await shopCall(deviceId === null ? "/people/end-owner-others" : "/people/end-owner-device",
      { tokenHash, ...one, signIns: [...ended], actor });
    if (!response) return json({ error: "sign_out_unconfirmed" }, 503);
    if (response.status === 409) {
      const refusal = (await response.clone().json().catch(() => null)) as { error?: unknown } | null;
      if (refusal?.error === "devices_changed") {
        await response.body?.cancel();
        continue;
      }
    }
    if (ended.size > 0 && !ANSWERED.has(response.status) && response.status !== 401) return signOutUnconfirmed(response);
    return answeredOrSignedOut(response);
  }
  return json({ error: "sign_out_unconfirmed" }, 503);
}

/// A failure after account sign-ins were ended: what the shop did is not known, so it is not "nothing changed".
async function signOutUnconfirmed(response: Response): Promise<Response> {
  await response.body?.cancel();
  return json({ error: "sign_out_unconfirmed" }, 503);
}

/// Ends `signIns` of `subject` in AuthObject (auth-object.ts, `/end-sign-ins`): true only when it answered that it did.
/// A throw, another status or an answer it cannot read is false, and the caller writes nothing in the shop.
async function endSignIns(env: PeopleEnv, subject: string, signIns: string[]): Promise<boolean> {
  try {
    const response = await authCall(env, "/end-sign-ins", { method: "POST",
      headers: { "content-type": "application/json", "x-admin": "1" },
      body: JSON.stringify({ tenant: subject, chains: signIns }) });
    if (response.status !== 200) {
      await response.body?.cancel();
      return false;
    }
    const done = (await response.json().catch(() => null)) as { ended?: unknown } | null;
    return typeof done?.ended === "number";
  } catch {
    return false;
  }
}

async function operatorRoute(request: Request, url: URL, env: PeopleEnv, ctx: ExecutionContext): Promise<Response> {
  const route = `${request.method} ${url.pathname}`;
  try {
    if (route === "GET /v1/admin/people") {
      const tenant = url.searchParams.get("tenant") ?? "";
      if (!isValidTenant(tenant)) return json({ error: "tenant_required" }, 400);
      const shop = await readShop(env, tenant);
      if (!shop) return json({ error: "shop_not_found" }, 404);
      const view = await readPeople(env, tenant);
      return view ? json(await peopleList(env, shop, view, undefined, { redactNotes: true })) : json({ error: "people_unavailable" }, 503);
    }
    const change = request.method === "POST" && url.pathname.startsWith("/v1/admin/people/")
      ? changeAt(url.pathname.slice("/v1/admin/people/".length)) : null;
    if (!change || change.ownerOnly) return json({ error: "not_found" }, 404);
    const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
    const body = parsed.value;
    if (!isRecord(body)) return json({ error: "invalid_request" }, 400);
    if (!isValidTenant(body.tenant)) return json({ error: "tenant_required" }, 400);
    const shop = await readShop(env, body.tenant);
    if (!shop) return json({ error: "shop_not_found" }, 404);
    // Who the shop's audit log names for the change: the operator's Access identity (audit-log.ts).
    return await change.write(env, shop, body, { kind: "operator", email: await operatorIdentity(ctx) });
  } catch {
    return json({ error: "people_unavailable" }, 503);
  }
}

/// What an owner's session reads of the shop's people: the whole list (`peopleList`), or only the sign-ins helpers made
/// (`deviceList`). Both are read from the one view of the shop's record, behind the same checks.
type Read = (env: PeopleEnv, shop: PilotShopRecord, view: PeopleView, authority?: OwnerAuthority) => unknown;

/// `GET /v1/people` and `POST /v1/people/<change>` (`change` null for a read): the owner managing the shop's helpers
/// from their own session (docs/several-shops.md, slice 4). The shop and the role come from the session alone
/// (`callerOf`), so the body names neither, and a session of another shop never reaches this one's people. A helper's
/// session is told the route is the owner's rather than that it ended, as on the team's routines. The log names the
/// owner's linked account by its id (`ownerActor`). Nothing here sends anything: an invite's link is the owner's to send.
///
/// The order is who is asking (401 or 503), then the role (403), the method (405), the query and the body (400), and only
/// then the shop's record.
async function ownerRoute(request: Request, url: URL, env: PeopleEnv, change: Change | null, read: Read = peopleList):
  Promise<Response> {
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  if (caller.role !== "owner") return json({ error: "owner_only" }, 403);
  if (request.method !== (change ? "POST" : "GET")) return json({ error: "method_not_allowed" }, 405);
  if (queryNamesSession(url)) return json({ error: "invalid_request" }, 400);
  try {
    const authority: OwnerAuthority = {
      owner: caller.accountId ?? OWNER_SESSION,
      ...(caller.accountId ? { ownerSessionHash: await sha256Hex(bearer(request)) } : {}),
      ...(caller.email ? { ownerEmail: caller.email } : {}),
    };
    if (!change) {
      const shop = await readShop(env, caller.shop);
      // People exist for pilot shops: a person's own sign-in acts for their own tenant, which has none.
      if (!shop) return json({ error: "not_found" }, 404);
      const view = await readPeople(env, shop.tenant);
      return view ? json(await read(env, shop, view, authority)) : json({ error: "people_unavailable" }, 503);
    }
    const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
    const body = parsed.value;
    if (!isRecord(body) || !hasAllowed(body, change.keys, change.optional) || (change.exact && !change.exact(body))) {
      return json({ error: "invalid_request" }, 400);
    }
    const shop = await readShop(env, caller.shop);
    if (!shop) return json({ error: "not_found" }, 404);
    return await change.write(env, shop, body, ownerActor(caller), authority);
  } catch {
    return json({ error: "people_unavailable" }, 503);
  }
}

/// `GET /v1/people/me` and `POST /v1/people/me/hours` with `{ hours }`, from a helper's own session (item 237k): what the
/// owner let them do and their usual hours, and writing or clearing those hours (`{ from, to }` or `null`). The helper is
/// the session's alone, so the body names neither a shop nor a helper. Any other session is refused `helper_only`: an owner
/// has no usual hours here. Writing needs the owner's `hours` grant, which the shop's record checks in the same write
/// (403 `owner_only` without it).
async function helperOwnRoute(request: Request, url: URL, env: PeopleEnv): Promise<Response> {
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  if (caller.role !== "helper") return json({ error: "helper_only" }, 403);
  const writing = url.pathname === "/v1/people/me/hours";
  if (request.method !== (writing ? "POST" : "GET")) return json({ error: "method_not_allowed" }, 405);
  if (queryNamesSession(url)) return json({ error: "invalid_request" }, 400);
  try {
    if (!writing) {
      const view = await readPeople(env, caller.shop);
      if (!view) return json({ error: "people_unavailable" }, 503);
      return json({ helper: { id: caller.helperId, name: caller.name }, ...helperExtras(view, caller.helperId) });
    }
    const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
    const body = parsed.value;
    if (!isRecord(body) || !hasExactly(body, ["hours"])) return json({ error: "invalid_request" }, 400);
    return answered(await peopleCall(env, caller.shop, "/people/hours", { helperId: caller.helperId, hours: body.hours }));
  } catch {
    return json({ error: "people_unavailable" }, 503);
  }
}

/// `POST /v1/admin/people/invites` with `{ tenant, name, identity }`, or the owner's `POST /v1/people/invites` with
/// `{ name, identity }`: an invite for one LINE account (`{ kind: "line", id }`) or one email (`{ kind: "email",
/// address }`), for 7 days, once, and its link for whoever asked to copy and send. Nothing is sent.
async function createInvite(env: PeopleEnv, shop: PilotShopRecord, body: Record<string, unknown>, actor: AuditActor,
  authority?: OwnerAuthority): Promise<Response> {
  const name = keptName(body.name);
  const identity = keptIdentity(body.identity);
  if (!name || !identity) return json({ error: "invalid_request" }, 400);
  const webOrigin = originOf(env.WEB_ORIGIN);
  if (!webOrigin) return json({ error: "not_configured", setting: "WEB_ORIGIN" }, 503);
  if (!usableSecret(env.APPROVAL_LINK_SECRET)) return json({ error: "not_configured", setting: "APPROVAL_LINK_SECRET" }, 503);
  const approvalFields = body.approval !== undefined && authority ? { approval: body.approval, ...authority } : {};
  const ownerEmailField = authority?.ownerEmail ? { ownerEmail: authority.ownerEmail } : {};
  const response = await peopleCall(env, shop.tenant, "/people/invite", { inviteId: `inv-${crypto.randomUUID()}`,
    identity, name, actor, ...ownerEmailField, ...approvalFields });
  if (response.status !== 200) return answered(response);
  const { invite } = await response.json<{ invite: Invite }>();
  return json({ invite: inviteView(invite, name, Date.now()), inviteUrl: await inviteUrl(env, shop.tenant, invite) });
}

/// A shop session for `shop`, a helper's unless `prefix` says an owner's: the token for the device, its hash for the
/// shop's record, and its end.
async function newSession(shop: string, prefix: "mhs1" | "mos1" = "mhs1") {
  const accessToken = mintToken(prefix, shop);
  return { accessToken, tokenHash: await sha256Hex(accessToken),
    sessionId: `${prefix === "mos1" ? "os" : "hs"}-${crypto.randomUUID()}`, expiresAt: Date.now() + HELPER_SESSION_TTL_MS };
}

/// A new owner session for `shop`, minted as `openOwnerSession` mints one, for a shop whose owner makes it and so holds its
/// first session from the write that makes it (self-serve.ts).
export function newOwnerSession(shop: string) {
  return newSession(shop, "mos1");
}

/// The session a device is given, as it is sent: the token once, and its end.
export const sessionOf = (session: { accessToken: string; expiresAt: number }) =>
  ({ accessToken: session.accessToken, expiresAt: iso(session.expiresAt) });

/// The person's signed-in session and the one field a helper's route reads, or the refusal to send.
async function personAndField(request: Request, env: PeopleEnv, field: string):
  Promise<{ person: { tenant: string; email?: string }; value: string } | Response> {
  const person = await signedInPerson(bearer(request), env);
  if (!person) return json({ error: "unauthorized" }, 401);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !hasExactly(body, [field]) || typeof body[field] !== "string") {
    return json({ error: "invalid_request" }, 400);
  }
  return { person, value: body[field] };
}

/// `helper_limit`: the shop already has its three helpers, so the invite cannot be used now and stays as it was.
const ANSWER_STATUS: Readonly<Record<string, number>> = { expired: 410, revoked: 410, already_used: 409, unknown: 404,
  helper_limit: 409 };

/// `POST /v1/people/accept` with `{ token }` and a signed-in session: someone opens an invite. Only the account the invite
/// names joins (`@manut/people-rules`' `acceptInvite`), and joining gives this device a helper session.
async function acceptInvite(request: Request, env: PeopleEnv): Promise<Response> {
  const asked = await personAndField(request, env, "token");
  if (asked instanceof Response) return asked;
  try {
    const claim = await openInviteToken(env.APPROVAL_LINK_SECRET, asked.value);
    if (!claim) return json({ answer: "unknown" }, 404);
    // The shop is read before anything changes, so a helper who joins always hears it: a read failing after the join
    // would leave the invite used and the device with no session.
    const shop = await readShop(env, claim.tenant);
    if (!shop) return json({ answer: "unknown" }, 404);
    const session = await newSession(shop.tenant);
    const response = await peopleCall(env, shop.tenant, "/people/accept", { inviteId: claim.inviteId,
      account: accountOf(asked.person), helperId: `helper-${crypto.randomUUID()}`, sessionId: session.sessionId,
      tokenHash: session.tokenHash, expiresAt: session.expiresAt, device: deviceKindOf(request) });
    if (!response.ok) {
      await response.body?.cancel();
      return json({ error: "people_unavailable" }, 503);
    }
    const answer = await response.json<{ answer: string; helperId?: string; name?: string; invitedOn?: string }>();
    if (answer.answer === "joined") {
      // The shop goes into the person's index, so their other devices find it (docs/several-shops.md). Best effort: the
      // join stands either way, and opening the shop again writes the row.
      if (answer.helperId) await indexShop(env, asked.person.tenant, { shop: shop.tenant, role: "helper", ref: answer.helperId });
      return json({ answer: "joined", shop: { id: shop.tenant, name: shop.name, ownerName: shop.ownerName },
        helper: { id: answer.helperId, name: answer.name }, session: sessionOf(session) });
    }
    if (answer.answer === "wrong_account") {
      return json({ answer: "wrong_account", shop: { name: shop.name, ownerName: shop.ownerName },
        invitedOn: answer.invitedOn }, 403);
    }
    return json({ answer: answer.answer }, ANSWER_STATUS[answer.answer] ?? 404);
  } catch {
    return json({ error: "people_unavailable" }, 503);
  }
}

/// `POST /v1/people/session` with `{ shop }` and a signed-in session: a helper opens the shop on another device, as the
/// identity they joined with. Anyone else, for any shop or none, hears only `not_a_helper`. Every try counts against the
/// person's own limit on opening sessions before the shop is read (session-limits.ts).
async function openSession(request: Request, env: PeopleEnv): Promise<Response> {
  const asked = await personAndField(request, env, "shop");
  if (asked instanceof Response) return asked;
  const limited = await sessionOpenRefusal(env, asked.person.tenant);
  if (limited) return limited;
  if (!isValidTenant(asked.value)) return json({ error: "invalid_request" }, 400);
  try {
    const shop = await readShop(env, asked.value);
    if (!shop) return json({ error: "not_a_helper" }, 403);
    const opened = await openHelperSession(env, asked.person, shop.tenant, deviceKindOf(request));
    if (opened === "not_a_helper") return json({ error: "not_a_helper" }, 403);
    if (!opened) return json({ error: "people_unavailable" }, 503);
    return json({ shop: { id: shop.tenant, name: shop.name, ownerName: shop.ownerName }, ...opened });
  } catch {
    return json({ error: "people_unavailable" }, 503);
  }
}

type DeviceSession = { accessToken: string; expiresAt: string };

/// A helper session of `shop` for `person`, as the identity they joined with: the helper and the session to send the
/// device, `not_a_helper` for anyone else, or null when the shop's record cannot be reached. The shop goes into the
/// person's index too, so their other devices find it (docs/several-shops.md). `device` is the kind of device asking
/// (`deviceKindOf`), which the owner's Security page lists it as.
export async function openHelperSession(env: PeopleEnv, person: SignedInPerson, shop: string, device: DeviceKind):
  Promise<{ helper: { id: string; name: string }; session: DeviceSession } | "not_a_helper" | null> {
  const session = await newSession(shop);
  const response = await peopleCall(env, shop, "/people/open-session", { account: accountOf(person),
    sessionId: session.sessionId, tokenHash: session.tokenHash, expiresAt: session.expiresAt, device });
  if (!response.ok) {
    await response.body?.cancel();
    return response.status === 403 ? "not_a_helper" : null;
  }
  const helper = await response.json<{ helperId: string; name: string }>();
  await indexShop(env, person.tenant, { shop, role: "helper", ref: helper.helperId });
  return { helper: { id: helper.helperId, name: helper.name }, session: sessionOf(session) };
}

/// An owner session of `shop` for `person`, while their account is the one the operator linked to the shop
/// (docs/several-shops.md): the account and the session to send the device, `not_the_owner` for anyone else, or null
/// when the shop's record cannot be reached. The shop goes into the person's index again, which mends a row a failed
/// write left out, unless `options.index` is false: a shop its owner is still making goes into their index only in the
/// write that lists it (self-serve.ts), so the console's list and theirs never disagree about it.
export async function openOwnerSession(env: PeopleEnv, person: SignedInPerson, shop: string,
  options: { index?: boolean; device?: DeviceKind } = {}):
  Promise<{ account: { id: string }; session: DeviceSession } | "not_the_owner" | null> {
  const session = await newSession(shop, "mos1");
  // The device's kind, for the owner's own devices on the Security page (item 237u): a label, as a helper session's is.
  // The device's sign-in goes with it too, so signing this device out from Settings ends that sign-in (item 237u2).
  const response = await peopleCall(env, shop, "/people/open-owner-session", { subject: person.tenant,
    sessionId: session.sessionId, tokenHash: session.tokenHash, expiresAt: session.expiresAt,
    ...(options.device ? { device: options.device } : {}), ...(person.signIn ? { signIn: person.signIn } : {}),
    ...(person.email ? { email: person.email } : {}) });
  if (!response.ok) {
    await response.body?.cancel();
    return response.status === 403 ? "not_the_owner" : null;
  }
  const { accountId } = await response.json<{ accountId: string }>();
  if (options.index !== false) await indexShop(env, person.tenant, { shop, role: "owner", ref: accountId });
  return { account: { id: accountId }, session: sessionOf(session) };
}

/// A helper passes a request on to the owner with a note (`@manut/people-rules`' `passOn`), from the facts of the request
/// as its own task holds them. Answers the note as kept, or the rules' refusal; times are ISO strings.
export async function passOnToOwner(
  env: Pick<TenantDataEnv, "TENANT">,
  caller: Extract<Caller, { role: "helper" }>,
  request: { id: string; kind: string; decided: { by: string; at: number } | null },
  taskId: string,
  note: string,
): Promise<Response> {
  const response = await peopleCall(env, caller.shop, "/people/pass-on", { helperId: caller.helperId, request, taskId,
    note });
  if (!ANSWERED.has(response.status)) {
    await response.body?.cancel();
    return json({ error: "people_unavailable" }, 503);
  }
  const answer = await response.json<Record<string, unknown>>();
  if (typeof answer.at === "number") answer.at = iso(answer.at);
  if (isRecord(answer.passedOn) && typeof answer.passedOn.at === "number") {
    answer.passedOn = { ...answer.passedOn, at: iso(answer.passedOn.at) };
  }
  return json(answer, response.status);
}
