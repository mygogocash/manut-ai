/// The people around one shop, kept in that shop's TenantObject (`t:${tenant}`) beside its other records, so the tenant
/// export reads them and the tenant deletion wipes them (docs/people.md). The rules (invites, joining, passing a request
/// on, cover, removal) are `@manut/people-rules`' and are pure: this file only stores their state with two things the
/// rules leave to the caller, and records each change in the shop's audit log.
///
/// One record per shop, `people:${tenant}`:
///
/// - `state`: the package's whole state, the owner, the helpers, every invite, the cover, the notes passed on and the ids
///   of removed helpers. The rules need all of it to decide anything (one open invite per identity, a request passed on
///   once), so it is one value.
/// - `names`: the name the owner gave each invite, carried to the helper who joined through it, and kept after a helper is
///   removed, so the activity log can still say who approved what.
/// - `sessions`: every helper session, by the SHA-256 of its token (people.ts mints the token and never sends it here).
///   Removing a helper marks each of their sessions ended in the same write that removes them, which is how removal signs
///   them out on every device at once. An ended or lapsed session is dropped at the next change after the time it would
///   have run out, so the record stays small, and a helper has at most `rules.MAX_HELPER_SESSIONS` open: one more ends
///   their oldest. The owner's account is capped the same way (`MAX_OWNER_SESSIONS`).
/// - `ownerAccount` and `ownerSessions`: the account the shop's owner signs in with, once the operator linked it, and
///   every owner shop session, by the SHA-256 of its token (docs/several-shops.md). Unlinking the account marks each of
///   its sessions ended in the same write, as removal does for a helper's. Both are absent until an account is linked.
/// - `deletionClaim`: the linked account's own deletion of the shop, while it runs (item 169; pilot.ts, `ownerDeletesShop`):
///   the account and the one confirmation it is deciding. It is written only in one write with the check that the account
///   is the one linked, and while it stands the account cannot be unlinked until the Worker has withdrawn that confirmation
///   (`unlink-owner`), so the owner's decision and the owner's link cannot change places. The shop's wipe takes it with the
///   rest of the record.
/// - `signIns`: the sign-ins helpers made lately, newest first, one for each helper session opened, so the owner's app can
///   tell them once of a new device (docs/people.md, "A helper's new device"). A sign-in is only a session's id, whose it
///   is and when, never the token or its hash, and it is not a session: nothing that checks a session reads it. It is
///   written in the same change as the session it names, and signing out or removing the helper leaves it, so the owner
///   still hears of a sign-in that was over before their app looked. It is dropped when it is older than a session lasts
///   and beyond the newest `MAX_SIGN_INS`, at the next change.
/// - `grants` and `hours` (item 237k): what the owner let each helper do beyond what every helper may, and the usual hours a
///   helper with the `hours` grant wrote for themselves. A grant is off until the owner turns it on for that one helper, and
///   each turn is in the audit log. The hours are words the People page shows ("Usually online 18:00 to 22:00"): nothing
///   reads them to route, wait or decide, and approval-core never sees them. A helper's removal takes both with them.
///
/// Each helper session also keeps the kind of device that opened it, when, and when it was last seen (a check refreshes it
/// at most every `SEEN_STEP_MS`, quietly), for the owner's Security page, which can sign one device out.
///
/// Atomicity. As in memory-store.ts, every change runs inside `transactionSync` with the synchronous KV API of
/// SQLite-backed objects: it reads the record, applies one rule and writes the result and its audit entry without a
/// single await, so two clicks on one shop are decided one after the other. A refusal writes nothing. The clock is the
/// object's own, so no caller can choose when an invite or a session runs out.
///
/// What is never stored or logged. A token is kept only as its hash. The audit entry of a change names the actor, a
/// fixed action and ids: never a name, a note, or an identity's value.
///
/// Only the Worker reaches these paths, and every POST also needs its `x-people` header, the same defence in depth as
/// `x-memory`, `x-model`, `x-audit` and `x-pilot`.

import { decideTransition, openTransition, type ApprovalRecord } from "@manut/approval-core";
import * as rules from "@manut/people-rules";
import type { Identity, Invite, PassedOn, PeopleState, RequestFacts } from "@manut/people-rules";
import { actorOr, auditPutSync, type AuditAction, type AuditActor, type AuditRecord } from "./audit-log";
import { readJsonBody } from "./body";
import { isValidTenant } from "./companies";
import { OWNER_SESSION } from "./owner-session";
import { postSafely } from "./update-store";

/// How long an owner's invite approval stays open before expiring, matching `removal-approval.ts`.
const INVITE_APPROVAL_TTL_MS = 10 * 60 * 1000;
/// Upper bound on stored invite approval records per tenant so abandoned or settled asks cannot grow storage unboundedly.
const MAX_STORED_INVITE_APPROVALS = 64;
const inviteApprovalPrefix = (tenant: string) => `invite-approval:${encodeURIComponent(tenant)}:`;
const inviteApprovalKey = (tenant: string, id: string) => `${inviteApprovalPrefix(tenant)}${id}`;
type InviteApprovalDetail = { action: "people.invite"; tenant: string; shopName: string; name: string; identity: Identity };
type StoredInviteApproval = { owner: string; record: ApprovalRecord; consumedAt?: number };

/// Twice what the Worker reads (people.ts), so a note that was just inside the Worker's limit is refused here as too
/// long rather than as too large.
const MAX_BODY_BYTES = 32 * 1024;
/// The longest id, name, LINE account id or hash the object keeps. Ids are minted by people.ts (`inv-`, `helper-`, `hs-`
/// and a UUID), names are 1 to 80 characters, an email at most 254.
const MAX_FIELD = 256;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const SYSTEM: AuditActor = { kind: "system" };

/// The shop's owner in the rules' state, one id whatever they act through: the shop's own session, its owner's link, or
/// an owner session of the account the operator linked (`ownerAccount` below; docs/people.md, "Who is deciding").
const OWNER_ID = "owner";

/// The kinds of device a helper session is listed as on the owner's Security page (item 237k). The Worker reads it from the
/// request that opened the session (people.ts, `deviceKindOf`): it is a label for the owner to recognise a device by, and
/// nothing checks it, so a device that names itself wrongly gains nothing.
export const DEVICE_KINDS = ["app", "mac", "windows", "linux", "iphone", "ipad", "android", "other"] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

/// What the owner may let one helper do beyond what every helper may (item 237k). Each is off until the owner turns it on
/// for that helper. `hours`: the helper may write their own usual hours.
export const HELPER_GRANTS = ["hours"] as const;
type HelperGrant = (typeof HELPER_GRANTS)[number];

/// A helper's usual hours, as wall-clock times in the shop's own time ("18:00" to "22:00"). `to` before `from` runs past
/// midnight. Words only: nothing compares them to a clock.
export type UsualHours = { from: string; to: string };

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/// The hours exactly as the record keeps them, or null when `value` is not two different times of day with nothing else.
export function keptHours(value: unknown): UsualHours | null {
  if (!isRecord(value) || Object.keys(value).length !== 2) return null;
  const { from, to } = value;
  if (typeof from !== "string" || typeof to !== "string" || !CLOCK.test(from) || !CLOCK.test(to) || from === to) return null;
  return { from, to };
}

/// How stale a session's last-seen time may grow before a check writes it again: often enough for the owner to tell a
/// device in use from one left in a drawer, rarely enough that checks stay reads nearly always.
export const SEEN_STEP_MS = 10 * 60 * 1000;

/// One helper session: whose it is, which of their sessions in the rules' state, when it runs out, and when it was
/// ended by the helper's removal. `device`, `openedAt` and `seenAt` are absent on sessions opened before item 237k.
type HelperSession = { sessionId: string; helperId: string; expiresAt: number; endedAt?: number; device?: DeviceKind;
  openedAt?: number; seenAt?: number };

/// One device of a helper as the owner's Security page lists it: the session's id (no credential), its kind, when it was
/// opened and when it was last seen.
export type HelperDevice = { sessionId: string; helperId: string; device: DeviceKind | null; openedAt: number;
  seenAt: number };

/// The account the shop's owner signs in with, linked by the operator (docs/several-shops.md): the link's id, which the
/// audit log and the owner's decisions name; the verified provider subject the account signs in as (`apple:<sub>`, the
/// lifted session's tenant), which only the shop's own export carries out of the backend; when it was linked; and the
/// owner's verified email when known from an owner session or self-serve creation (item 359b), used only to refuse
/// self-invites and show the owner's own identity on `GET /v1/people` (never returned on admin views, security/device
/// views, exports, or audit entries).
export type OwnerAccount = { id: string; subject: string; linkedAt: number; email?: string };

/// One owner shop session: the linked account it belongs to, when it runs out, and when unlinking ended it. `device`,
/// `openedAt` and `seenAt` are for the owner's own devices on the Security page (item 237u), as a helper session's are, and
/// absent on sessions opened before it.
/// `signIn` is the id of the device's account sign-in the session was opened with (auth-object.ts, `SessionRec.chain`), so
/// signing this device out from Settings ends that sign-in too (item 237u2). Absent on a session opened with a sign-in
/// minted before ids existed, or before this was kept: signing such a session out ends it alone, as before.
type OwnerSession = { sessionId: string; accountId: string; expiresAt: number; endedAt?: number; device?: DeviceKind;
  openedAt?: number; seenAt?: number; signIn?: string };

/// One of the owner's own devices as the Security page lists it (item 237u): the session's id (no credential), its kind,
/// when it was opened and last seen, and whether it is the session that asked.
export type OwnerDevice = { sessionId: string; device: DeviceKind | null; openedAt: number; seenAt: number;
  current: boolean };

/// The linked account's own deletion of the shop, while it runs: the account, by its link's id, and the owner confirmation
/// (pilot-store.ts) it decides.
type DeletionClaim = { accountId: string; confirmationId: string; requestedAt?: number };

/// One sign-in a helper made: the id of the session it opened, whose it is, and when, by the object's own clock.
type HelperSignIn = { sessionId: string; helperId: string; at: number };

/// How long a sign-in is listed: as long as a session lasts (`HELPER_SESSION_TTL_MS`, people.ts, which a test keeps equal),
/// since what the owner is told is that a session was opened that could still be open.
const SIGN_IN_LISTED_MS = 30 * 24 * 3600 * 1000;
/// The most sign-ins the record keeps, the newest ones, so a helper who signs in over and over cannot grow it.
const MAX_SIGN_INS = 50;
/// The most owner sessions the linked account has open at once, one for each device, as a helper's are capped
/// (`rules.MAX_HELPER_SESSIONS`): opening one more ends the oldest, so the owner's own sign-ins never grow the record either.
export const MAX_OWNER_SESSIONS = rules.MAX_HELPER_SESSIONS;
/// How long an ended sign-in is kept (`PeopleRecord.endedSignIns`). It only has to outlast a request that checked the
/// sign-in just before it ended and opens a session just after, which a Worker request's own time limit bounds well
/// within a day; its access token is gone by then, so nothing can check it again.
export const ENDED_SIGN_IN_KEEP_MS = 24 * 3600 * 1000;
/// The most ended sign-ins kept at once; past it the oldest goes first. A shop's owner ends at most `MAX_OWNER_SESSIONS`
/// at a time, so this holds several sign-outs in a row within the day.
export const MAX_ENDED_SIGN_INS = 64;
/// A sign-in id as AuthObject writes it: 32 random bytes in hex, the same shape as a hash.
const SIGN_IN_ID = SHA256_HEX;

/// A sign-in id the Worker named, or none: anything else is not kept.
const signInOf = (value: unknown): string | undefined =>
  typeof value === "string" && SIGN_IN_ID.test(value) ? value : undefined;

/// Whether the owner signed `signIn` out from Settings within the last `ENDED_SIGN_IN_KEEP_MS`.
function signInEnded(record: PeopleRecord, signIn: string, nowMs: number): boolean {
  const until = record.endedSignIns?.[signIn];
  return until !== undefined && until > nowMs;
}

/// The ended sign-ins to keep with `ended` added at `nowMs`: the ones still within their time, newest last, at most
/// `MAX_ENDED_SIGN_INS` (the oldest go first).
export function endedSignInsWith(record: Pick<PeopleRecord, "endedSignIns">, ended: Iterable<string>, nowMs: number):
  Record<string, number> {
  const until = nowMs + ENDED_SIGN_IN_KEEP_MS;
  const kept = new Map(Object.entries(record.endedSignIns ?? {}).filter(([, at]) => at > nowMs));
  for (const one of ended) {
    kept.delete(one);
    kept.set(one, until);
  }
  return Object.fromEntries([...kept].sort(([, a], [, b]) => a - b).slice(-MAX_ENDED_SIGN_INS));
}

export type PeopleRecord = {
  state: PeopleState;
  names: Record<string, string>;
  sessions: Record<string, HelperSession>;
  /// Absent until the operator links the owner's account, and again once they unlink it.
  ownerAccount?: OwnerAccount;
  /// Absent on a record no owner session was ever opened for.
  ownerSessions?: Record<string, OwnerSession>;
  /// Absent unless the linked account's own deletion of the shop has claimed it.
  deletionClaim?: DeletionClaim;
  /// Newest first. Absent on a record written before sign-ins were kept, which lists none.
  signIns?: HelperSignIn[];
  /// By helper id. Absent, or a helper absent from it, means no grant.
  grants?: Record<string, HelperGrant[]>;
  /// By helper id. Absent means none written.
  hours?: Record<string, UsualHours>;
  /// The account sign-ins the owner signed out from Settings (item 237u2), by id, each with when it stops being kept. An
  /// owner session is never opened with one of them: a request whose sign-in was checked just before the sign-out ended it
  /// would otherwise open a new one just after. Absent means none.
  endedSignIns?: Record<string, number>;
  /// The sign-outs of the owner's devices under way (CodeRabbit on #921), by the asking session's hash: the sessions each
  /// will end (by hash) and when the claim lapses. A plan claims before the Worker ends any account sign-in, so two
  /// devices signing each other out cannot both end the other's sign-in. Absent means none.
  signOutClaims?: Record<string, SignOutClaim>;
};

/// One sign-out of the owner's devices under way: the sessions it will end, by hash, and when the claim lapses.
type SignOutClaim = { ending: string[]; until: number };

/// What the Worker reads: the rules' state, the names, how many sessions each helper has running now, the owner's linked
/// account with how many of its sessions run now, the sign-ins to tell the owner of (`listedSignIns`), each helper's grants
/// and usual hours, and each helper device running now (`helperDevices`). Never a hash.
export type PeopleView = { state: PeopleState; names: Record<string, string>; devices: Record<string, number>;
  ownerAccount: OwnerAccount | null; ownerDevices: number; signIns: HelperSignIn[];
  grants: Record<string, HelperGrant[]>; hours: Record<string, UsualHours>; helperDevices: HelperDevice[] };

/// What checking a helper session answers. `sees` is what the owner lets that helper see now (`rules.helperSees`), read in
/// the same check as the session itself, so a switch the owner turns off holds from the helper's very next request.
export type SessionCheck =
  | { ok: true; helperId: string; sessionId: string; name: string; sees: rules.HelperSees }
  | { ok: false; error: "unauthorized" }
  | { ok: false; error: "removed"; removedAt: number };

/// What checking an owner shop session answers: whose it is, or that unlinking ended it and when.
export type OwnerSessionCheck =
  | { ok: true; accountId: string; sessionId: string }
  | { ok: false; error: "unauthorized" }
  | { ok: false; error: "unlinked"; unlinkedAt: number };

type Answer = { status: number; body: unknown };

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown, max = MAX_FIELD): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

const key = (tenant: string) => `people:${encodeURIComponent(tenant)}`;

function readRecord(kv: SyncKvStorage, tenant: string): PeopleRecord {
  return kv.get<PeopleRecord>(key(tenant)) ?? { state: rules.emptyPeople(tenant, OWNER_ID), names: {}, sessions: {} };
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+$/;

/// A verified owner email address from the Worker, trimmed and checked against the shape `people-rules` accepts, or
/// undefined when absent or malformed.
function keptEmail(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_FIELD && EMAIL_SHAPE.test(trimmed) ? trimmed : undefined;
}

/// The owner's linked account without its verified email, for exports and link responses that must not carry PII beyond
/// the link record itself.
function publicOwnerAccount(account: OwnerAccount | undefined): Omit<OwnerAccount, "email"> | null {
  if (!account) return null;
  const { email: _email, ...rest } = account;
  return rest;
}

/// The owner's known email identity for self-invite checks (`rules.invite`), from the linked owner account if stored,
/// else from the lifted owner session's verified email passed by the Worker.
function ownerIdentityOf(record: PeopleRecord, body: Record<string, unknown>): Identity | undefined {
  const email = keptEmail(record.ownerAccount?.email) ?? keptEmail(body.ownerEmail);
  return email ? { kind: "email", address: email } : undefined;
}

/// The identity as it will be kept: only the fields its kind has, so nothing else can ride along into the shop's record.
/// An email is kept without outer spaces, which the rules ignore when they compare, so the console never shows them; its
/// case is kept as the owner typed it, and the rules compare without it. A LINE id is kept exactly, as the rules compare
/// it. `null` for what is not an identity at all; an identity of the right shape with a value the rules refuse (an empty
/// LINE id, an address with no `@`) is left for the rules to refuse.
export function keptIdentity(value: unknown): Identity | null {
  if (!isRecord(value)) return null;
  if (value.kind === "line" && typeof value.id === "string" && value.id.length <= MAX_FIELD) {
    return { kind: "line", id: value.id };
  }
  if (value.kind === "email" && typeof value.address === "string" && value.address.length <= MAX_FIELD) {
    return { kind: "email", address: value.address.trim() };
  }
  return null;
}

/// The sessions still worth keeping at `nowMs`: every one that has not reached its end. A session removal or unlinking
/// ended is kept until then too, so a late request with it is told why it no longer works.
function livingSessions<T extends { expiresAt: number }>(sessions: Record<string, T>, nowMs: number): Record<string, T> {
  return Object.fromEntries(Object.entries(sessions).filter(([, session]) => session.expiresAt > nowMs));
}

/// When a session was opened: as it was kept, or for a session opened before that was kept, its end less the time every
/// session lasts, which is the same thing.
/// An owner session lasts as long as a helper's (people.ts mints both with `HELPER_SESSION_TTL_MS`), so the same holds.
const openedAtOf = (session: { openedAt?: number; expiresAt: number }) => session.openedAt ?? session.expiresAt - SIGN_IN_LISTED_MS;

/// The linked account's devices running at `nowMs`, last seen first, with the one `tokenHash` names marked as the device
/// asking. Only the account linked now has any: a session of an account unlinked since is not listed.
function ownerDevicesFor(record: PeopleRecord, tokenHash: string, nowMs: number): OwnerDevice[] {
  return Object.entries(record.ownerSessions ?? {})
    .filter(([, session]) => ownerSessionLive(record, session, nowMs))
    .map(([hash, session]) => ({ sessionId: session.sessionId, device: session.device ?? null,
      openedAt: openedAtOf(session), seenAt: session.seenAt ?? openedAtOf(session), current: hash === tokenHash }))
    .sort((a, b) => Number(b.current) - Number(a.current) || b.seenAt - a.seenAt);
}

/// Each helper device running at `nowMs`, of helpers the shop still has, last seen first.
function helperDevicesOf(record: PeopleRecord, nowMs: number): HelperDevice[] {
  const helpers = new Map(record.state.helpers.map((helper) => [helper.id, helper]));
  return Object.values(record.sessions)
    .filter((session) => session.endedAt === undefined && session.expiresAt > nowMs &&
      helpers.get(session.helperId)?.sessions.includes(session.sessionId))
    .map((session) => ({ sessionId: session.sessionId, helperId: session.helperId, device: session.device ?? null,
      openedAt: openedAtOf(session), seenAt: session.seenAt ?? openedAtOf(session) }))
    .sort((a, b) => b.seenAt - a.seenAt);
}

function devicesOf(record: PeopleRecord, nowMs: number): Record<string, number> {
  const devices: Record<string, number> = {};
  for (const session of Object.values(record.sessions)) {
    if (session.endedAt !== undefined || session.expiresAt <= nowMs) continue;
    devices[session.helperId] = (devices[session.helperId] ?? 0) + 1;
  }
  return devices;
}

/// Whether an owner session still works at `nowMs`: not ended, not run out, and of the account linked now.
function ownerSessionLive(record: PeopleRecord, session: OwnerSession, nowMs: number): boolean {
  return session.endedAt === undefined && session.expiresAt > nowMs && session.accountId === record.ownerAccount?.id;
}

function ownerDevicesOf(record: PeopleRecord, nowMs: number): number {
  return Object.values(record.ownerSessions ?? {}).filter((session) => ownerSessionLive(record, session, nowMs)).length;
}

/// The sign-ins worth keeping at `nowMs`: the newest ones, and none older than a session lasts. `signIns` is newest first.
function recentSignIns(signIns: readonly HelperSignIn[], nowMs: number): HelperSignIn[] {
  return signIns.filter((one) => one.at > nowMs - SIGN_IN_LISTED_MS).slice(0, MAX_SIGN_INS);
}

/// The sign-ins to tell the owner of at `nowMs`: the recent ones of helpers the shop still has. A removed helper's are
/// left out (the owner has just dealt with them), and so is any entry whose helper the record does not know.
function listedSignIns(record: PeopleRecord, nowMs: number): HelperSignIn[] {
  const helpers = new Set(record.state.helpers.map((helper) => helper.id));
  return recentSignIns(record.signIns ?? [], nowMs).filter((one) => helpers.has(one.helperId));
}

/// The record's sign-ins with the one `session` just made in front. The central write trims them (`recentSignIns`).
function withSignIn(record: PeopleRecord, session: HelperSession, nowMs: number): HelperSignIn[] {
  return [{ sessionId: session.sessionId, helperId: session.helperId, at: nowMs }, ...(record.signIns ?? [])];
}

/// What a session that is not one this record holds, or no longer works, is answered. Both kinds of check answer it.
const UNAUTHORIZED = { ok: false, error: "unauthorized" } as const;

/// The session a request names, with the hash it is kept under. Only a SHA-256 the record holds as its own key names a
/// session: never a name every object inherits.
function heldSession<T>(sessions: Record<string, T>, tokenHash: unknown): { hash: string; session: T } | null {
  if (typeof tokenHash !== "string" || !SHA256_HEX.test(tokenHash) || !Object.hasOwn(sessions, tokenHash)) return null;
  const session = sessions[tokenHash];
  return session ? { hash: tokenHash, session } : null;
}

/// Whether a helper session still works at `nowMs`, and whose it is, or why not: removal ended it, or it is unknown, ran
/// out, or is no longer one of the helper's open sessions. One answer for the check a route makes and for ending the
/// session, so the two can never disagree about which tokens still work.
function checkHelperSession(record: PeopleRecord, session: HelperSession, nowMs: number): SessionCheck {
  if (session.endedAt !== undefined) return { ok: false, error: "removed", removedAt: session.endedAt };
  const helper = record.state.helpers.find((one) => one.id === session.helperId);
  if (session.expiresAt <= nowMs || !helper?.sessions.includes(session.sessionId)) return UNAUTHORIZED;
  return { ok: true, helperId: helper.id, sessionId: session.sessionId, name: record.names[helper.id] ?? "",
    sees: rules.helperSees(helper) };
}

/// The same for an owner session: unlinking ended it, or it is unknown, ran out, or is of an account no longer linked.
function checkOwnerSession(record: PeopleRecord, session: OwnerSession, nowMs: number): OwnerSessionCheck {
  if (session.endedAt !== undefined) return { ok: false, error: "unlinked", unlinkedAt: session.endedAt };
  if (!ownerSessionLive(record, session, nowMs)) return UNAUTHORIZED;
  return { ok: true, accountId: session.accountId, sessionId: session.sessionId };
}

/// Whether the shop session whose token hashes to `tokenHash` still works at `nowMs`, a helper's or an owner's, by the
/// same checks the routes make (`checkHelperSession`, `checkOwnerSession`). The shop's live feed (feed.ts) asks before
/// each ping, and every change to the record brings one, so a helper the owner removed, a device that signed out or an
/// account the operator unlinked is closed within the second and hears nothing more from the shop.
export function shopSessionWorks(kv: SyncKvStorage, tenant: string, tokenHash: string, nowMs: number): boolean {
  const record = readRecord(kv, tenant);
  const helper = heldSession(record.sessions, tokenHash);
  if (helper) return checkHelperSession(record, helper.session, nowMs).ok;
  const owner = heldSession(record.ownerSessions ?? {}, tokenHash);
  return owner ? checkOwnerSession(record, owner.session, nowMs).ok : false;
}

/// `/people` and `/people/*` on a TenantObject. Reads need only the tenant; writes need the Worker's `x-people` header.
/// `changed` hears each write that changed the record, once it is stored, and never a check that only read it, so the
/// shop's live feed pings for what changed and a session check never wakes a desktop (tenant-object.ts).
export async function peopleTenantRoute(storage: DurableObjectStorage, request: Request, url: URL,
  changed?: () => void): Promise<Response> {
  const route = `${request.method} ${url.pathname}`;
  if (request.method === "GET") {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!isValidTenant(tenant)) return json({ error: "invalid_request" }, 400);
    const record = readRecord(storage.kv, tenant);
    if (route === "GET /people") {
      const nowMs = Date.now();
      return json({ state: record.state, names: record.names, devices: devicesOf(record, nowMs),
        ownerAccount: record.ownerAccount ?? null, ownerDevices: ownerDevicesOf(record, nowMs),
        signIns: listedSignIns(record, nowMs), grants: record.grants ?? {}, hours: record.hours ?? {},
        helperDevices: helperDevicesOf(record, nowMs) } satisfies PeopleView);
    }
    // The export carries who the people are, the owner's linked account (without its verified email) and what helpers
    // passed on, never a session's hash.
    if (route === "GET /people/export") {
      return json({ state: record.state, names: record.names, ownerAccount: publicOwnerAccount(record.ownerAccount),
        grants: record.grants ?? {}, hours: record.hours ?? {} });
    }
    return json({ error: "not_found" }, 404);
  }
  if (request.headers.get("x-people") !== "1") return json({ error: "forbidden" }, 403);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !isValidTenant(body.tenant)) return json({ error: "invalid_request" }, 400);
  const tenant = body.tenant;
  // Invite approvals settle once through @manut/approval-core in the same TenantObject, with owner-session validation
  // inside the transaction and atomic consumption when `POST /people/invite` carries an approval id (item 327b).
  if (route === "POST /people/invite/approval" || route === "POST /people/invite/approval/decision") {
    const answer = storage.transactionSync((): Answer => inviteApprovalStep(storage.kv, route, tenant, body, Date.now()));
    return json(answer.body, answer.status);
  }
  const operation = OPERATIONS[route];
  if (!operation) return json({ error: "not_found" }, 404);
  let wrote = false;
  let signedIn: HelperSignIn | null = null;
  const answer = storage.transactionSync((): Answer => {
    const kv = storage.kv;
    const nowMs = Date.now();
    const before = readRecord(kv, tenant);
    // When `POST /people/invite` carries an `approval` id, verify the settled owner approval in the same transaction
    // and consume it atomically only if creating the invite succeeds (item 327b).
    let approvedInvite: { key: string; stored: StoredInviteApproval } | null = null;
    if (route === "POST /people/invite" && body.approval !== undefined) {
      const checked = checkInviteApproval(kv, tenant, body, nowMs);
      if (!checked.ok) return checked.answer;
      approvedInvite = { key: checked.key, stored: checked.stored };
    }
    const done = operation(before, body, nowMs);
    if (done.next) {
      // A sign-in in front that was not there before is a helper's new device, which Manut's feed tells the owner of.
      const newest = done.next.signIns?.[0];
      if (newest && newest.sessionId !== before.signIns?.[0]?.sessionId) signedIn = newest;
      const { ownerSessions, signIns } = done.next;
      kv.put(key(tenant), { ...done.next, sessions: livingSessions(done.next.sessions, nowMs),
        ...(ownerSessions ? { ownerSessions: livingSessions(ownerSessions, nowMs) } : {}),
        ...(signIns ? { signIns: recentSignIns(signIns, nowMs) } : {}) } satisfies PeopleRecord);
      if (approvedInvite) {
        kv.put(approvedInvite.key, { ...blankInviteApproval(approvedInvite.stored), consumedAt: nowMs } satisfies StoredInviteApproval);
      }
      // Most changes are one entry; what a helper may see is one for each switch that changed.
      for (const { record, missed } of [done.audit ?? []].flat()) auditPutSync(kv, tenant, record, missed);
      // A quiet write (a session's last-seen time) changes nothing anyone is shown live, so it wakes no desktop.
      wrote = done.quiet !== true;
    }
    return done.answer;
  });
  // The post is written after the sign-in's own write and apart from it, so one that cannot be written never undoes the
  // sign-in (update-store.ts). It names the helper and the session by their ids only, and opens the People page, where the
  // owner removes access if it was not them.
  const fresh = signedIn as HelperSignIn | null;
  if (fresh) {
    postSafely(storage, tenant, { kind: "device.new", member: "manut", at: fresh.at, opens: { page: "people" },
      params: { helperId: fresh.helperId, sessionId: fresh.sessionId } });
  }
  // After the transaction, so only a change that was stored is heard: a throw inside it rolls the write back.
  if (wrote) changed?.();
  return json(answer.body, answer.status);
}

/// What one operation came to: its answer, and when it changed something, the record to write and the audit entry to
/// write with it (`record` null when the actor cannot be recorded: the shop's miss count goes up instead).
/// `quiet`: the write keeps a session's last-seen time only, which the live feed has no reason to ping for.
type AuditOf = { record: AuditRecord | null; missed: AuditAction };
type Done = { answer: Answer; next?: PeopleRecord; audit?: AuditOf | AuditOf[]; quiet?: true };
type Operation = (record: PeopleRecord, body: Record<string, unknown>, nowMs: number) => Done;

function refused(status: number, error: string, extra: Record<string, unknown> = {}): Done {
  return { answer: { status, body: { error, ...extra } } };
}

/// The entry for a change, by `actor` (the one the Worker sent, or `fallback`), or none when that actor cannot be kept.
function entry(actor: unknown, fallback: AuditActor, action: AuditAction, subject: AuditRecord["subject"]):
  { record: AuditRecord | null; missed: AuditAction } {
  const who = actorOr(actor, fallback);
  return { record: who ? { actor: who, action, subject, outcome: "ok" } : null, missed: action };
}

/// The longest name the owner may give a helper, or a workspace (self-serve.ts, and its rename, workspace-settings.ts), in
/// Unicode code points after outer spaces are trimmed: the unit `keptName` counts and the record keeps.
export const MAX_NAME = 80;

/// A name as a person reads it: no outer spaces, 1 to 80 characters, and no control characters, so a name can never
/// break a line in the console or a log.
export function keptName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.normalize("NFC").trim();
  return name.length > 0 && [...name].length <= MAX_NAME && !/\p{Cc}/u.test(name) ? name : null;
}

/// The hash, the id and the end the Worker chose for a new session, or null when they are not one.
function sessionFields(body: Record<string, unknown>): { hash: string; sessionId: string; expiresAt: number } | null {
  const { tokenHash, sessionId, expiresAt } = body;
  if (typeof tokenHash !== "string" || !SHA256_HEX.test(tokenHash) || !text(sessionId) || !isTime(expiresAt)) return null;
  return { hash: tokenHash, sessionId, expiresAt };
}

/// A device kind the Worker named, or none: anything else is not kept.
const deviceOf = (value: unknown): DeviceKind | undefined =>
  (DEVICE_KINDS as readonly unknown[]).includes(value) ? value as DeviceKind : undefined;

/// A new helper session for `helperId`, from the hash, the id, the end and the device kind the Worker chose, opened and
/// seen now.
function newSession(body: Record<string, unknown>, helperId: string, nowMs: number):
  { hash: string; session: HelperSession } | null {
  const fields = sessionFields(body);
  if (!fields) return null;
  const device = deviceOf(body.device);
  return { hash: fields.hash, session: { sessionId: fields.sessionId, helperId, expiresAt: fields.expiresAt,
    ...(device ? { device } : {}), openedAt: nowMs, seenAt: nowMs } };
}

/// The record's map for helper `helperId` without them in it, or undefined when nothing is left, so a removal leaves no
/// trace of their grants or hours.
function without<T>(map: Record<string, T> | undefined, helperId: string): Record<string, T> | undefined {
  if (!map || !Object.hasOwn(map, helperId)) return map;
  const { [helperId]: _gone, ...rest } = map;
  return Object.keys(rest).length > 0 ? rest : undefined;
}

/// The record with `key` set to `value`, or taken out of the record when `value` is undefined.
function withField<K extends "grants" | "hours" | "endedSignIns" | "signOutClaims">(record: PeopleRecord, key: K, value: PeopleRecord[K]):
  PeopleRecord {
  const next: PeopleRecord = { ...record };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

/// Whether the owner let `helperId` do `grant`.
const granted = (record: PeopleRecord, helperId: string, grant: HelperGrant): boolean =>
  Object.hasOwn(record.grants ?? {}, helperId) && (record.grants?.[helperId] ?? []).includes(grant);

const OPERATIONS: Readonly<Record<string, Operation>> = {
  /// `{ inviteId, identity, name, actor, ownerEmail? }`: the owner invites one person (`rules.invite`).
  "POST /people/invite": (record, body, nowMs) => {
    const identity = keptIdentity(body.identity);
    const name = keptName(body.name);
    if (!identity || !name || !text(body.inviteId)) return refused(400, "invalid_request");
    const made = rules.invite(record.state, body.inviteId, identity, nowMs, ownerIdentityOf(record, body));
    if (!made.ok) return refused(made.refused === "bad_identity" || made.refused === "bad_id" ? 400 : 409, made.refused);
    return {
      answer: { status: 200, body: { invite: made.invite } },
      next: { ...record, state: made.state, names: { ...record.names, [made.invite.id]: name } },
      audit: entry(body.actor, SYSTEM, "invite.created", { inviteId: made.invite.id }),
    };
  },

  /// `{ inviteId, actor }`: an invite that was not used yet stops working (`rules.revokeInvite`).
  "POST /people/revoke-invite": (record, body) => {
    if (!text(body.inviteId)) return refused(400, "invalid_request");
    const revoked = rules.revokeInvite(record.state, body.inviteId);
    if (!revoked.ok) return refused(revoked.refused === "unknown_invite" ? 404 : 409, revoked.refused);
    return {
      answer: { status: 200, body: { invite: revoked.state.invites.find((invite) => invite.id === body.inviteId) } },
      next: { ...record, state: revoked.state },
      audit: entry(body.actor, SYSTEM, "invite.revoked", { inviteId: body.inviteId }),
    };
  },

  /// `{ inviteId, account, helperId, sessionId, tokenHash, expiresAt }`: someone signed in as `account` opens an invite
  /// (`rules.acceptInvite`). Joining records the helper, their name and their first session in one write. Every other
  /// answer writes nothing; a wrong account also learns which kind of account the invite is for, never its value.
  "POST /people/accept": (record, body, nowMs) => {
    // A session with no verified identity is no one's account: the rules answer it as the wrong one.
    const account = keptIdentity(body.account) ?? { kind: "email", address: "" };
    if (!text(body.inviteId) || !text(body.helperId)) return refused(400, "invalid_request");
    const fresh = newSession(body, body.helperId, nowMs);
    if (!fresh) return refused(400, "invalid_request");
    const answered = rules.acceptInvite(record.state, body.inviteId, account, body.helperId, fresh.session.sessionId, nowMs);
    if (answered.answer === "wrong_account") {
      const invited = record.state.invites.find((invite) => invite.id === body.inviteId) as Invite;
      return { answer: { status: 200, body: { answer: "wrong_account", invitedOn: invited.identity.kind } } };
    }
    if (answered.answer !== "joined") return { answer: { status: 200, body: { answer: answered.answer } } };
    const name = record.names[body.inviteId] ?? "";
    return {
      answer: { status: 200, body: { answer: "joined", helperId: answered.helper.id, name } },
      // The rest of the record is kept as it was: a helper joining must never drop the owner's linked account or its
      // sessions (docs/several-shops.md).
      next: {
        ...record,
        state: answered.state,
        names: { ...record.names, [answered.helper.id]: name },
        sessions: { ...record.sessions, [fresh.hash]: fresh.session },
        // A join is the helper's first device, and the owner is told of it as of any other (docs/people.md).
        signIns: withSignIn(record, fresh.session, nowMs),
      },
      audit: entry({ kind: "helper", id: answered.helper.id }, SYSTEM, "helper.joined",
        { inviteId: body.inviteId, helperId: answered.helper.id }),
    };
  },

  /// `{ account, sessionId, tokenHash, expiresAt }`: a helper opens the shop on another device, signed in as the
  /// identity they joined with (`rules.addSession`). Anyone else is not a helper of this shop.
  "POST /people/open-session": (record, body, nowMs) => {
    const account = keptIdentity(body.account);
    const helper = account ? record.state.helpers.find((one) => rules.sameIdentity(one.identity, account)) : undefined;
    if (!helper) return refused(403, "not_a_helper");
    const fresh = newSession(body, helper.id, nowMs);
    if (!fresh) return refused(400, "invalid_request");
    const added = rules.addSession(record.state, helper.id, fresh.session.sessionId);
    if (!added.ok) return refused(403, added.refused);
    // Past the rules' cap (`rules.MAX_HELPER_SESSIONS`) the helper's oldest sessions end, as signing out of a device ends
    // one: they leave the record, so their tokens are unknown from now on.
    const ended = new Set(added.ended);
    const sessions = Object.fromEntries(Object.entries(record.sessions).filter(([, session]) =>
      !(session.helperId === helper.id && ended.has(session.sessionId))));
    return {
      answer: { status: 200, body: { helperId: helper.id, name: record.names[helper.id] ?? "" } },
      next: { ...record, state: added.state, sessions: { ...sessions, [fresh.hash]: fresh.session },
        signIns: withSignIn(record, fresh.session, nowMs) },
      audit: entry({ kind: "helper", id: helper.id }, SYSTEM, "helper.session_opened", { helperId: helper.id }),
    };
  },

  /// `{ tokenHash }`: whether a helper session still works, and whose it is. It reads only, except that a working session
  /// last seen more than `SEEN_STEP_MS` ago is marked seen now, in a quiet write with no audit entry and no ping, for the
  /// owner's Security page.
  "POST /people/session-check": (record, body, nowMs) => {
    const held = heldSession(record.sessions, body.tokenHash);
    const checked = held ? checkHelperSession(record, held.session, nowMs) : UNAUTHORIZED;
    if (!held || !checked.ok || nowMs - (held.session.seenAt ?? openedAtOf(held.session)) < SEEN_STEP_MS) {
      return { answer: { status: 200, body: checked } };
    }
    return {
      answer: { status: 200, body: checked },
      next: { ...record, sessions: { ...record.sessions, [held.hash]: { ...held.session, seenAt: nowMs } } },
      quiet: true,
    };
  },

  /// `{ helperId, sessionId, actor }`: the owner signs one of a helper's devices out from the Security page (item 237k).
  /// It ends that session exactly as the device's own sign-out does (`end-helper-session`): its id leaves the helper's open
  /// sessions (`rules.endSession`) and it leaves the record, in one write with its audit entry, and no other session
  /// changes. A session that is not that helper's, or no longer works, is `unknown_device`, and nothing is written.
  "POST /people/end-helper-device": (record, body, nowMs) => {
    if (!text(body.helperId) || !text(body.sessionId)) return refused(400, "invalid_request");
    const held = Object.entries(record.sessions).find(([, session]) => session.sessionId === body.sessionId &&
      session.helperId === body.helperId);
    const checked = held ? checkHelperSession(record, held[1], nowMs) : UNAUTHORIZED;
    if (!held || !checked.ok) return refused(404, "unknown_device");
    const ended = rules.endSession(record.state, checked.helperId, checked.sessionId);
    if (!ended.ok) return refused(404, "unknown_device");
    const { [held[0]]: _signedOut, ...sessions } = record.sessions;
    return {
      answer: { status: 200, body: { helperId: checked.helperId, signedOut: checked.sessionId } },
      next: { ...record, state: ended.state, sessions },
      audit: entry(body.actor, SYSTEM, "helper.device_signed_out", { helperId: checked.helperId }),
    };
  },

  /// `{ helperId, grant, allowed, actor }`: the owner turns one grant on or off for one helper (item 237k). Turning off
  /// `hours` also takes away the hours the helper wrote under it, so nothing is shown that they may no longer change. A
  /// turn that changes nothing writes and records nothing.
  "POST /people/grant": (record, body) => {
    if (!text(body.helperId) || !(HELPER_GRANTS as readonly unknown[]).includes(body.grant) ||
      typeof body.allowed !== "boolean") {
      return refused(400, "invalid_request");
    }
    const helperId = body.helperId;
    const grant = body.grant as HelperGrant;
    if (!record.state.helpers.some((helper) => helper.id === helperId)) return refused(404, "not_a_helper");
    const had = Object.hasOwn(record.grants ?? {}, helperId) ? record.grants?.[helperId] ?? [] : [];
    const answer = (grants: readonly HelperGrant[]): Answer => ({ status: 200, body: { helperId, grants } });
    if (had.includes(grant) === body.allowed) return { answer: answer(had) };
    const now = body.allowed ? [...had, grant] : had.filter((one) => one !== grant);
    const grants = now.length > 0 ? { ...record.grants, [helperId]: now } : without(record.grants, helperId);
    let next = withField(record, "grants", grants);
    if (!body.allowed && grant === "hours") next = withField(next, "hours", without(record.hours, helperId));
    return {
      answer: answer(now),
      next,
      audit: entry(body.actor, SYSTEM, body.allowed ? "helper.hours_allowed" : "helper.hours_disallowed", { helperId }),
    };
  },

  /// `{ helperId, hours }`: a helper writes their own usual hours (`{ from, to }`), or clears them (`null`), from their own
  /// session (item 237k). Only a helper the owner gave the `hours` grant may: anyone else is refused `owner_only`, as every
  /// owner's route answers a helper. Writing the same hours again changes and records nothing.
  "POST /people/hours": (record, body) => {
    if (!text(body.helperId) || !Object.hasOwn(body, "hours")) return refused(400, "invalid_request");
    const helperId = body.helperId;
    const hours = body.hours === null ? null : keptHours(body.hours);
    if (body.hours !== null && !hours) return refused(400, "bad_hours");
    if (!record.state.helpers.some((helper) => helper.id === helperId)) return refused(403, "not_a_helper");
    if (!granted(record, helperId, "hours")) return refused(403, "owner_only");
    const had = Object.hasOwn(record.hours ?? {}, helperId) ? record.hours?.[helperId] ?? null : null;
    if (had?.from === hours?.from && had?.to === hours?.to) return { answer: { status: 200, body: { hours } } };
    return {
      answer: { status: 200, body: { hours } },
      next: withField(record, "hours", hours ? { ...record.hours, [helperId]: hours } : without(record.hours, helperId)),
      audit: entry({ kind: "helper", id: helperId }, SYSTEM, hours ? "helper.hours_set" : "helper.hours_cleared",
        { helperId }),
    };
  },

  /// `{ tokenHash }`: a device signs the helper out: that one session ends, and no other. It leaves the record altogether,
  /// and its id leaves the helper's open sessions (`rules.endSession`), in one write with its audit entry. It is not kept
  /// as ended, as removal keeps a session, because nothing removed the helper: the token is simply unknown from now on.
  /// A session that no longer works is answered as a check answers it, and nothing is written.
  "POST /people/end-helper-session": (record, body, nowMs) => {
    const held = heldSession(record.sessions, body.tokenHash);
    if (!held) return { answer: { status: 200, body: UNAUTHORIZED } };
    const checked = checkHelperSession(record, held.session, nowMs);
    if (!checked.ok) return { answer: { status: 200, body: checked } };
    const ended = rules.endSession(record.state, checked.helperId, checked.sessionId);
    if (!ended.ok) return { answer: { status: 200, body: UNAUTHORIZED } };
    const { [held.hash]: _signedOut, ...sessions } = record.sessions;
    return {
      answer: { status: 200, body: checked },
      next: { ...record, state: ended.state, sessions },
      audit: entry({ kind: "helper", id: checked.helperId }, SYSTEM, "helper.session_ended", { helperId: checked.helperId }),
    };
  },

  /// `{ helperId, request: { id, kind, decided }, taskId, note }`: a helper hands the owner a request with a note
  /// (`rules.passOn`). It decides nothing. The note stays here, with the request's id; the log names only the ids.
  "POST /people/pass-on": (record, body, nowMs) => {
    const facts = requestFacts(body.request);
    if (!text(body.helperId) || !facts || !text(body.taskId) || typeof body.note !== "string") {
      return refused(400, "invalid_request");
    }
    const passed = rules.passOn(record.state, body.helperId, facts, body.note, nowMs);
    if (!passed.ok) {
      if (passed.refused === "already_decided") return refused(409, "already_decided", { by: passed.by, at: passed.at });
      const status = passed.refused === "not_a_helper" ? 403 : passed.refused === "decide_yourself" ||
        passed.refused === "already_passed" ? 409 : 400;
      return refused(status, passed.refused);
    }
    return {
      answer: { status: 200, body: { passedOn: passed.passed satisfies PassedOn } },
      next: { ...record, state: passed.state },
      audit: entry({ kind: "helper", id: body.helperId }, SYSTEM, "request.passed_on",
        { requestId: facts.id, taskId: body.taskId }),
    };
  },

  /// `{ helperId, actor }`: the owner removes a helper (`rules.removeHelper`): every session of theirs ends in this same
  /// write, their pending invites and their cover go, and their decisions are refused from now on.
  "POST /people/remove": (record, body, nowMs) => removal(record, body, nowMs, body.actor, "helper.removed"),

  /// `{ helperId }`: a helper leaves the shop because they deleted their own account (item 124, account-deletion.ts). It is
  /// the owner's removal in every way, sessions, invites, cover and later decisions alike, logged as the helper's own doing
  /// (`helper.left`). Nothing else of the shop's changes: the name the owner gave them stays, so the shop's log can still say
  /// who did what.
  "POST /people/leave": (record, body, nowMs) =>
    removal(record, body, nowMs, text(body.helperId) ? { kind: "helper", id: body.helperId } : undefined, "helper.left"),

  /// `{ helperId, until, actor }`: the owner is away until `until` (ms), and one current helper covers
  /// (`rules.setAway`). Cover adds no power: approval-core decides with the same rule whoever covers.
  "POST /people/away": (record, body, nowMs) => {
    if (!text(body.helperId) || typeof body.until !== "number") return refused(400, "invalid_request");
    const set = rules.setAway(record.state, body.helperId, body.until, nowMs);
    if (!set.ok) return refused(set.refused === "not_a_helper" ? 404 : 400, set.refused);
    return {
      answer: { status: 200, body: { away: set.state.away } },
      next: { ...record, state: set.state },
      audit: entry(body.actor, SYSTEM, "away.set", { helperId: body.helperId }),
    };
  },

  /// `{ actor }`: the owner is back (`rules.clearAway`). Clearing when nobody covers changes and records nothing.
  "POST /people/away-clear": (record, body) => {
    if (record.state.away === null) return { answer: { status: 200, body: { away: null } } };
    const covering = record.state.away.helperId;
    return {
      answer: { status: 200, body: { away: null } },
      next: { ...record, state: rules.clearAway(record.state) },
      audit: entry(body.actor, SYSTEM, "away.cleared", { helperId: covering }),
    };
  },

  /// `{ helperId, access, on, actor }`: the owner sets ONE of a helper's switches beyond the requests that wait
  /// (`rules.setAccess`; item 237i), `access` being `sales` or `chats` and `on` exactly true or false. The other switch keeps
  /// the value stored in this same write, so a stale owner window cannot bring back one the owner revoked elsewhere. One
  /// audit entry when it changed, in this same write; setting what is already set writes nothing. It decides nothing about approvals: approval-core's `mayDecide` answers the same for the helper either way.
  "POST /people/access": (record, body) => {
    const access = rules.HELPER_ACCESS.find((a) => a === body.access);
    if (!text(body.helperId) || !access || typeof body.on !== "boolean") return refused(400, "invalid_request");
    const helperId = body.helperId;
    const set = rules.setAccess(record.state, helperId, access, body.on);
    if (!set.ok) return refused(404, set.refused);
    const answer: Answer = { status: 200, body: { helperId, sees: set.sees } };
    if (set.changed.length === 0) return { answer };
    return {
      answer,
      next: { ...record, state: set.state },
      audit: set.changed.map(({ access, on }) =>
        entry(body.actor, SYSTEM, on ? "helper.access_granted" : "helper.access_revoked", { helperId, access })),
    };
  },

  /// `{ accountId, subject, actor }`: the operator links the account the owner signs in with (docs/several-shops.md),
  /// named by the code the owner sent them. A shop has one linked account at a time: another is refused until the
  /// operator unlinks this one, and the same one again changes and records nothing.
  "POST /people/link-owner": (record, body, nowMs) => {
    if (!text(body.accountId) || !text(body.subject)) return refused(400, "invalid_request");
    const current = record.ownerAccount;
    if (current) {
      return current.subject === body.subject ? { answer: { status: 200, body: { ownerAccount: publicOwnerAccount(current) } } }
        : refused(409, "already_linked");
    }
    const ownerAccount: OwnerAccount = { id: body.accountId, subject: body.subject, linkedAt: nowMs };
    return {
      answer: { status: 200, body: { ownerAccount } },
      next: { ...record, ownerAccount },
      audit: entry(body.actor, SYSTEM, "owner.linked", { ownerAccountId: ownerAccount.id }),
    };
  },

  /// `{ actor, clears? }`: the operator unlinks the owner's account. Every one of its sessions still running ends in this
  /// same write, so the account is signed out of this shop on every device at once. Nothing about another shop changes.
  ///
  /// While the account's own deletion of the shop has claimed it (`claim-deletion`), the unlink is refused 409
  /// `deletion_claimed` with the confirmation the claim names, unless `clears` names that very confirmation: the Worker
  /// sends it only once it has withdrawn that confirmation through approval-core (shops.ts), so the account can no longer
  /// decide it, and the claim goes in this same write. A claim whose confirmation the owner already approved is never
  /// cleared: that withdrawal fails, and the Worker answers the operator that the shop is being deleted.
  "POST /people/unlink-owner": (record, body, nowMs) => {
    const current = record.ownerAccount;
    if (!current) return refused(404, "not_linked");
    const claim = record.deletionClaim;
    if (claim && body.clears !== claim.confirmationId) {
      return refused(409, "deletion_claimed", { confirmationId: claim.confirmationId });
    }
    let ended = 0;
    const ownerSessions = Object.fromEntries(Object.entries(record.ownerSessions ?? {}).map(([hash, session]) => {
      if (!ownerSessionLive(record, session, nowMs)) return [hash, session];
      ended++;
      return [hash, { ...session, endedAt: nowMs }];
    }));
    const { ownerAccount: _unlinked, deletionClaim: _withdrawn, ...rest } = record;
    return {
      // The subject goes back to the Worker only, which takes the shop out of that account's index (shops.ts).
      answer: { status: 200, body: { unlinked: current.id, subject: current.subject, sessionsEnded: ended } },
      next: { ...rest, ownerSessions },
      audit: entry(body.actor, SYSTEM, "owner.unlinked", { ownerAccountId: current.id }),
    };
  },

  /// `{ accountId, confirmationId }`: the linked account's own deletion of the shop claims it for the one confirmation it
  /// is about to decide (item 169; pilot.ts, `ownerDeletesShop`), in one write with the check that `accountId` is the account
  /// linked now. Any other account, or none, is refused 409 `not_owner_now` and nothing is written. The account claiming it
  /// again, for that confirmation or the shop's next one, replaces its claim. No entry: the Worker logs the deletion's
  /// request and decision, and the claim says nothing about the shop's people.
  ///
  /// `requestedAt` is when the claimed confirmation's deletion was asked for (milliseconds). A claim for an older
  /// confirmation than the one claimed now is refused 409 `claim_superseded` and nothing is written: a deletion whose
  /// owner check was read before a newer confirmation opened, claimed and was approved, must not take that newer one's
  /// claim, or the operator's unlink would wait on the old one and unlink the owner while the new one wipes. A claim
  /// without it (written before it existed) is compared by nothing and replaced as before.
  ///
  /// Why it is here: the confirmation is decided in AuthObject and the wipe spans several objects, so no transaction holds
  /// the owner check and the decision together. The claim makes the operator's unlink wait on that confirmation instead:
  /// either the owner's yes lands first and the unlink is refused, or the unlink withdraws it first and the yes is refused.
  "POST /people/claim-deletion": (record, body) => {
    if (!text(body.accountId) || !text(body.confirmationId)) return refused(400, "invalid_request");
    if (record.ownerAccount?.id !== body.accountId) return refused(409, "not_owner_now");
    const asked = body.requestedAt;
    if (asked !== undefined && !(typeof asked === "number" && Number.isSafeInteger(asked) && asked >= 0)) {
      return refused(400, "invalid_request");
    }
    const held = record.deletionClaim;
    if (held && held.confirmationId !== body.confirmationId && held.requestedAt !== undefined && asked !== undefined &&
      held.requestedAt > asked) return refused(409, "claim_superseded");
    const deletionClaim: DeletionClaim = { accountId: body.accountId, confirmationId: body.confirmationId,
      ...(asked === undefined ? {} : { requestedAt: asked }) };
    return { answer: { status: 200, body: { claimed: deletionClaim } }, next: { ...record, deletionClaim } };
  },

  /// `{ subject, sessionId, tokenHash, expiresAt }`: the linked account opens the shop on a device. Anyone else is not
  /// this shop's owner, whatever they hold for another shop. Past `MAX_OWNER_SESSIONS` the account's oldest live sessions
  /// end, as signing out of a device ends one: they leave the record. Every session lasts as long, so the oldest are the
  /// ones that run out first.
  "POST /people/open-owner-session": (record, body, nowMs) => {
    const account = record.ownerAccount;
    if (!text(body.subject) || !account || account.subject !== body.subject) return refused(403, "not_the_owner");
    const fields = sessionFields(body);
    if (!fields) return refused(400, "invalid_request");
    const device = deviceOf(body.device);
    const signIn = signInOf(body.signIn);
    // A sign-in the owner signed out from Settings opens nothing, as a person who is not the owner opens nothing: the
    // request checked it just before it ended (item 237u2).
    if (signIn && signInEnded(record, signIn, nowMs)) return refused(403, "not_the_owner");
    const session: OwnerSession = { sessionId: fields.sessionId, accountId: account.id, expiresAt: fields.expiresAt,
      ...(device ? { device } : {}), openedAt: nowMs, seenAt: nowMs, ...(signIn ? { signIn } : {}) };
    const live = Object.entries(record.ownerSessions ?? {}).filter(([, one]) => ownerSessionLive(record, one, nowMs))
      .sort(([, a], [, b]) => a.expiresAt - b.expiresAt);
    const ending = new Set(live.slice(0, Math.max(0, live.length + 1 - MAX_OWNER_SESSIONS)).map(([hash]) => hash));
    const kept = Object.fromEntries(Object.entries(record.ownerSessions ?? {}).filter(([hash]) => !ending.has(hash)));
    const email = keptEmail(body.email);
    const ownerAccount: OwnerAccount = email && account.email !== email ? { ...account, email } : account;
    return {
      answer: { status: 200, body: { accountId: account.id } },
      next: { ...record, ownerAccount, ownerSessions: { ...kept, [fields.hash]: session } },
      audit: entry({ kind: "owner", id: account.id }, SYSTEM, "owner.session_opened", { ownerAccountId: account.id }),
    };
  },

  /// `{ tokenHash }`: whether an owner session still works, and whose it is. It reads only, except that a working session
  /// last seen more than `SEEN_STEP_MS` ago is marked seen now, in a quiet write with no audit entry and no ping, for the
  /// owner's own devices on the Security page (item 237u), as a helper session's check does.
  "POST /people/owner-session-check": (record, body, nowMs) => {
    const sessions = record.ownerSessions ?? {};
    const held = heldSession(sessions, body.tokenHash);
    const checked = held ? checkOwnerSession(record, held.session, nowMs) : UNAUTHORIZED;
    if (!held || !checked.ok || nowMs - (held.session.seenAt ?? openedAtOf(held.session)) < SEEN_STEP_MS) {
      return { answer: { status: 200, body: checked } };
    }
    return {
      answer: { status: 200, body: checked },
      next: { ...record, ownerSessions: { ...sessions, [held.hash]: { ...held.session, seenAt: nowMs } } },
      quiet: true,
    };
  },

  /// `{ tokenHash }`: the owner's own devices (item 237u), for the session `tokenHash` names, which must still work: every
  /// live session of the account linked now, with that one marked. Reads only. A session that does not work is answered as
  /// a check answers it.
  "POST /people/owner-devices": (record, body, nowMs) => {
    const held = heldSession(record.ownerSessions ?? {}, body.tokenHash);
    const checked = held ? checkOwnerSession(record, held.session, nowMs) : UNAUTHORIZED;
    if (!held || !checked.ok) return refused(401, checked.ok ? "unauthorized" : checked.error);
    return { answer: { status: 200, body: { devices: ownerDevicesFor(record, held.hash, nowMs) } } };
  },

  /// `{ tokenHash, sessionId? }`: what signing the owner's devices out would end (item 237u2), read in the same checks as
  /// the write that ends them, and ending nothing: `{ subject, signIns }`, the linked account's subject (the tenant its
  /// sign-ins are kept under in AuthObject) and the account sign-ins the Worker ends there first. With `sessionId` it is
  /// one device (`end-owner-device`), refused as that is; without, every other device (`end-owner-others`).
  ///
  /// The plan also claims what it will end (`signOutClaims`) before the Worker ends any account sign-in, in a quiet write
  /// (CodeRabbit on #921). While another device's claim names the asking session, or the plan would end a session that
  /// holds a claim of its own, it is 409 `sign_out_busy` and nothing is written: of two devices signing each other out, the
  /// first to claim goes on, and the second ends nobody's sign-in. A claim goes when its sign-out writes, when its holder's
  /// session stops working, or after `SIGN_OUT_CLAIM_MS`, so a sign-out that failed half way blocks the others no longer.
  "POST /people/owner-sign-out-plan": (record, body, nowMs) => {
    const plan = ownSignOutPlan(record, body, nowMs, body.sessionId !== undefined);
    if ("answer" in plan) return plan;
    const claims = liveClaims(record, nowMs, plan.asking);
    const held = new Set(Object.keys(claims));
    if (Object.values(claims).some((claim) => claim.ending.includes(plan.asking)) ||
      plan.ending.some((hash) => held.has(hash))) return refused(409, "sign_out_busy");
    return {
      answer: { status: 200, body: { subject: plan.subject, signIns: plan.signIns } },
      next: withField(record, "signOutClaims",
        { ...claims, [plan.asking]: { ending: plan.ending, until: nowMs + SIGN_OUT_CLAIM_MS } }),
      quiet: true,
    };
  },

  /// `{ tokenHash, sessionId, signIns, actor }`: the owner signs one of their other devices out from the Security page
  /// (item 237u). It ends that session as the device's own sign-out does (`end-owner-session`), in one write with its audit
  /// entry. Only a live session of the account the asking session belongs to can be named: another account's (one
  /// unlinked since included), a helper's, one that ended or one that never was are each `unknown_device`, the same answer,
  /// and nothing is written. The session asking is `this_device`: this device signs out through the app's one sign-out.
  ///
  /// The device's account sign-in ends too (item 237u2): `signIns` are the ones the Worker has already ended in AuthObject
  /// from the plan (`owner-sign-out-plan`), and this write checks again that they cover what it ends now, or refuses 409
  /// `devices_changed` with nothing written. Every other session of this account here that was opened with that sign-in
  /// ends with it, since it is the same device; the answer's `ended` lists every session id that ended.
  ///
  /// When the device's own session stopped working after the Worker ended its sign-in (it signed out, or ran out), the
  /// device is not `unknown_device` here but signed out, and its other sessions opened with the sign-ins sent still end,
  /// with those sign-ins kept as ended (CodeRabbit on #921): a refusal would leave them working, with nothing that could
  /// end them later. `ended` then lists the device's id too, as it is no longer signed in. With no sign-ins sent nothing
  /// was ended in the account, so the device is `unknown_device` as before.
  "POST /people/end-owner-device": (record, body, nowMs) => {
    const plan = ownSignOutPlan(record, body, nowMs, true);
    if (!("answer" in plan)) {
      return endOwnSessions(record, body, plan, nowMs, "owner.device_signed_out",
        (ended) => ({ signedOut: plan.target, ended }));
    }
    const sent = sentSignIns(body);
    if (plan.answer.status !== 404 || !sent || sent.length === 0) return plan;
    const rest = ownSignOutPlan(record, body, nowMs, false);
    if ("answer" in rest) return rest;
    const target = body.sessionId as string;
    return endOwnSessions(record, body, { ...rest, target, ending: [], signIns: [] }, nowMs, "owner.device_signed_out",
      (ended) => ({ signedOut: target, ended: [target, ...ended] }));
  },

  /// `{ tokenHash, signIns, actor }`: Sign out everywhere else (item 237u): every other live session of the account the
  /// asking session belongs to ends, with each one's account sign-in, as `end-owner-device` ends one, in one write with one
  /// audit entry, and the asking session stays, with its own sign-in. With no other session it answers `signedOut: 0`
  /// and logs nothing; it still keeps as ended the sign-ins the Worker sent (the last other session closed after they
  /// ended), so a request that checked one of them opens no session after (CodeRabbit on #921).
  "POST /people/end-owner-others": (record, body, nowMs) => {
    const plan = ownSignOutPlan(record, body, nowMs, false);
    if ("answer" in plan) return plan;
    return endOwnSessions(record, body, plan, nowMs, "owner.devices_signed_out",
      (ended) => ({ signedOut: ended.length }));
  },

  /// `{ tokenHash }`: a device signs the owner's account out of this shop: that one session ends, and no other, in one
  /// write with its audit entry. It leaves the record altogether, because nothing unlinked the account: the token is
  /// simply unknown from now on, and does not say "unlinked". A session that no longer works is answered as a check
  /// answers it, and nothing is written.
  "POST /people/end-owner-session": (record, body, nowMs) => {
    const sessions = record.ownerSessions ?? {};
    const held = heldSession(sessions, body.tokenHash);
    if (!held) return { answer: { status: 200, body: UNAUTHORIZED } };
    const checked = checkOwnerSession(record, held.session, nowMs);
    if (!checked.ok) return { answer: { status: 200, body: checked } };
    const { [held.hash]: _signedOut, ...ownerSessions } = sessions;
    return {
      answer: { status: 200, body: checked },
      next: { ...record, ownerSessions },
      audit: entry({ kind: "owner", id: checked.accountId }, SYSTEM, "owner.session_ended",
        { ownerAccountId: checked.accountId }),
    };
  },
};

/// Rounds of plan, ending and write one sign-out of the owner's devices takes at most (people.ts, `ownSignOut`): a
/// device that opens a session between the plan and the write sends the Worker round again.
export const OWN_SIGN_OUT_ROUNDS = 3;

/// Account sign-ins one round of a sign-out of the owner's devices ends at most, as AuthObject takes them
/// (`MAX_END_SIGN_INS`).
export const MAX_SIGN_INS_ENDED = 16;

/// Account sign-ins the write of a sign-out of the owner's devices takes at most: every round's, since a sign-in ended in
/// an earlier round is kept as ended even when its session has closed since (CodeRabbit on #921). A longer list is not
/// one the Worker sent, and is 400 `invalid_request`.
export const MAX_SIGN_INS_SENT = MAX_SIGN_INS_ENDED * OWN_SIGN_OUT_ROUNDS;

/// How long a sign-out's claim on the sessions it will end holds (`signOutClaims`). It only has to outlast one Worker
/// request's rounds; past it a sign-out that failed half way stops blocking another device's.
export const SIGN_OUT_CLAIM_MS = 60_000;

/// What signing the owner's devices out ends, by the asking session (`tokenHash`), checked as each of the three routes
/// checks it: the sessions (`ending`, by hash), the account sign-ins they were opened with (`signIns`), the device named
/// (`target`, with `one`) and the linked account. The asking device keeps its own sign-in (`mine`): a session opened with
/// it is an older session of this same device, which ends here alone and leaves the sign-in, so the device asking is
/// never signed out of its account. `asking` is the asking session's hash. A refusal is the `Done` to answer.
type OwnPlan = { accountId: string; subject: string; target: string; asking: string; mine: string | undefined;
  ending: string[]; signIns: string[] };

function ownSignOutPlan(record: PeopleRecord, body: Record<string, unknown>, nowMs: number, one: boolean): OwnPlan | Done {
  if (one && !text(body.sessionId)) return refused(400, "invalid_request");
  const sessions = record.ownerSessions ?? {};
  const asking = heldSession(sessions, body.tokenHash);
  const checked = asking ? checkOwnerSession(record, asking.session, nowMs) : UNAUTHORIZED;
  if (!asking || !checked.ok || !record.ownerAccount) return refused(401, checked.ok ? "unauthorized" : checked.error);
  const mine = asking.session.signIn;
  const others = otherLiveSessions(record, asking.hash, checked.accountId, nowMs);
  let ending = others;
  let target = "";
  if (one) {
    if (asking.session.sessionId === body.sessionId) return refused(409, "this_device");
    const held = others.find(([, session]) => session.sessionId === body.sessionId);
    if (!held) return refused(404, "unknown_device");
    target = held[1].sessionId;
    const signIn = held[1].signIn;
    ending = signIn && signIn !== mine ? others.filter(([, session]) => session.signIn === signIn) : [held];
  }
  const signIns = [...new Set(ending.map(([, session]) => session.signIn)
    .filter((signIn): signIn is string => signIn !== undefined && signIn !== mine))];
  return { accountId: checked.accountId, subject: record.ownerAccount.subject, target, asking: asking.hash, mine,
    ending: ending.map(([hash]) => hash), signIns };
}

/// The live owner sessions of `accountId` other than the one `asking` names, by hash.
function otherLiveSessions(record: PeopleRecord, asking: string, accountId: string, nowMs: number):
  [string, OwnerSession][] {
  return Object.entries(record.ownerSessions ?? {}).filter(([hash, session]) => hash !== asking &&
    session.accountId === accountId && ownerSessionLive(record, session, nowMs));
}

/// The sign-out claims still holding at `nowMs`, but for `except`'s own: each within its time, of a session that still
/// works. There is at most one for each live owner session, so they are bounded by `MAX_OWNER_SESSIONS` as those are.
function liveClaims(record: PeopleRecord, nowMs: number, except: string): Record<string, SignOutClaim> {
  const sessions = record.ownerSessions ?? {};
  return Object.fromEntries(Object.entries(record.signOutClaims ?? {}).filter(([hash, claim]) => hash !== except &&
    claim.until > nowMs && sessions[hash] !== undefined && ownerSessionLive(record, sessions[hash], nowMs)));
}

/// The sign-ins the Worker says it has ended (`body.signIns`), or null when that is not a list of at most
/// `MAX_SIGN_INS_SENT` sign-in ids.
function sentSignIns(body: Record<string, unknown>): string[] | null {
  const sent = body.signIns;
  return Array.isArray(sent) && sent.length <= MAX_SIGN_INS_SENT && sent.every((one) => signInOf(one) !== undefined)
    ? sent as string[] : null;
}

/// Ends `plan`'s sessions in one write with one entry of `action`, once the Worker has ended their account sign-ins: the
/// `signIns` it sent must hold every one the plan names now, or nothing is written and the answer is 409
/// `devices_changed`, for the Worker to read the plan again (a device opened a session in between). Every other live
/// session of this account opened with a sign-in it sent ends too, though the plan did not name it (the device named
/// closed in between), and the sign-ins it sent are kept as ended (`endedSignIns`), so a request that checked one of them
/// just before opens no session after: even when no session is left to end, in a write with no entry. The asking
/// device's own sign-in is never among them. The asking session's claim goes in the same write.
function endOwnSessions(record: PeopleRecord, body: Record<string, unknown>, plan: OwnPlan, nowMs: number,
  action: "owner.device_signed_out" | "owner.devices_signed_out", answer: (ended: string[]) => unknown): Done {
  const sent = sentSignIns(body);
  if (!sent) return refused(400, "invalid_request");
  const ended = new Set(sent.filter((signIn) => signIn !== plan.mine));
  if (!plan.signIns.every((signIn) => ended.has(signIn))) return refused(409, "devices_changed");
  const sessions = record.ownerSessions ?? {};
  const gone = new Set(plan.ending);
  for (const [hash, session] of otherLiveSessions(record, plan.asking, plan.accountId, nowMs)) {
    if (session.signIn !== undefined && ended.has(session.signIn)) gone.add(hash);
  }
  const claims = liveClaims(record, nowMs, plan.asking);
  if (gone.size === 0 && ended.size === 0) {
    const unclaimed = Object.keys(claims).length === Object.keys(record.signOutClaims ?? {}).length;
    return { answer: { status: 200, body: answer([]) },
      ...(unclaimed ? {} : { next: withField(record, "signOutClaims", claims), quiet: true as const }) };
  }
  const ownerSessions = Object.fromEntries(Object.entries(sessions).filter(([hash]) => !gone.has(hash)));
  const endedIds = [...gone].flatMap((hash) => sessions[hash] ? [sessions[hash].sessionId] : []);
  const next = withField(withField({ ...record, ownerSessions }, "endedSignIns",
    ended.size > 0 ? endedSignInsWith(record, ended, nowMs) : record.endedSignIns),
  "signOutClaims", Object.keys(claims).length > 0 ? claims : undefined);
  if (gone.size === 0) return { answer: { status: 200, body: answer([]) }, next, quiet: true };
  return {
    answer: { status: 200, body: answer(endedIds) },
    next,
    audit: entry(body.actor, { kind: "owner", id: plan.accountId }, action, { ownerAccountId: plan.accountId }),
  };
}

/// A helper's removal (`rules.removeHelper`), the owner's or their own leaving: every session of theirs ends in the same
/// write, their pending invites and their cover go, and their decisions are refused from now on.
function removal(record: PeopleRecord, body: Record<string, unknown>, nowMs: number, actor: unknown,
  action: "helper.removed" | "helper.left"): Done {
  if (!text(body.helperId)) return refused(400, "invalid_request");
  const helperId = body.helperId;
  const removed = rules.removeHelper(record.state, helperId);
  if (!removed.ok) return refused(404, removed.refused);
  const ending = new Set(removed.endSessions);
  const sessions = Object.fromEntries(Object.entries(record.sessions).map(([hash, session]) =>
    [hash, session.helperId === helperId && ending.has(session.sessionId) && session.endedAt === undefined
      ? { ...session, endedAt: nowMs } : session]));
  return {
    answer: { status: 200, body: { removed: helperId, sessionsEnded: removed.endSessions.length,
      invitesRevoked: removed.revokedInvites, coverEnded: removed.coverEnded } },
    // Their grants and their hours go with them: a helper invited again starts with none (item 237k).
    next: withField(withField({ ...record, state: removed.state, sessions }, "grants", without(record.grants, helperId)),
      "hours", without(record.hours, helperId)),
    audit: entry(actor, SYSTEM, action, { helperId }),
  };
}

/// The people record of a shop its owner made themselves (docs/several-shops.md, "A shop its owner makes"), and the key it
/// goes under, for pilot-store.ts to put in the same write as the shop itself: the shop starts with its owner's account
/// linked and that device's first owner session open, and with no helpers. `owner` is what the Worker sends, `{ accountId,
/// subject, sessionId, tokenHash, expiresAt, device?, signIn? }`; null when it is not that, so a shop is never made half
/// owned. The record is the one `link-owner` and `open-owner-session` would leave on a new shop, so every later change
/// reads it as one of theirs.
export function ownerMadeRecord(tenant: string, owner: unknown, nowMs: number):
  { key: string; record: PeopleRecord; accountId: string } | null {
  if (!isRecord(owner) || !isValidTenant(tenant) || !text(owner.accountId) || !isValidTenant(owner.subject)) return null;
  const fields = sessionFields(owner);
  if (!fields) return null;
  const email = keptEmail(owner.email);
  const ownerAccount: OwnerAccount = { id: owner.accountId, subject: owner.subject, linkedAt: nowMs,
    ...(email ? { email } : {}) };
  const device = deviceOf(owner.device);
  const signIn = signInOf(owner.signIn);
  const session: OwnerSession = { sessionId: fields.sessionId, accountId: ownerAccount.id, expiresAt: fields.expiresAt,
    ...(device ? { device } : {}), openedAt: nowMs, seenAt: nowMs, ...(signIn ? { signIn } : {}) };
  return {
    key: key(tenant),
    record: { state: rules.emptyPeople(tenant, OWNER_ID), names: {}, sessions: {}, ownerAccount,
      ownerSessions: { [fields.hash]: session } },
    accountId: ownerAccount.id,
  };
}

/// The facts about a request the rules read, as the Worker found them in the request's own task. Anything else is not
/// a request's facts. The kind is left for the rules to check against approval-core's kinds.
function requestFacts(value: unknown): RequestFacts | null {
  if (!isRecord(value) || !text(value.id) || typeof value.kind !== "string") return null;
  const decided = value.decided;
  if (decided === null) return { id: value.id, kind: value.kind as RequestFacts["kind"], decided: null };
  if (!isRecord(decided) || !text(decided.by) || typeof decided.at !== "number") return null;
  return { id: value.id, kind: value.kind as RequestFacts["kind"], decided: { by: decided.by, at: decided.at } };
}

/// Validates the owner authority for an invite approval step inside the TenantObject transaction so a session ended
/// between the Worker's check and this write cannot open, decide, or consume an invite approval.
function verifyInviteOwner(kv: SyncKvStorage, tenant: string, body: Record<string, unknown>, nowMs: number):
  { ok: true; owner: string } | { ok: false; answer: Answer } {
  if (typeof body.owner !== "string" || !body.owner) return { ok: false, answer: { status: 400, body: { error: "invalid_request" } } };
  if (body.owner !== OWNER_SESSION && (typeof body.ownerSessionHash !== "string" ||
      !shopSessionWorks(kv, tenant, body.ownerSessionHash, nowMs))) {
    return { ok: false, answer: { status: 403, body: { error: "approval_owner_mismatch" } } };
  }
  return { ok: true, owner: body.owner };
}

/// Blanks proposed helper PII (`name` and `identity`) once an invite approval is declined or consumed while keeping its
/// approval-core decision and replay-protection marker intact.
function blankInviteApproval(stored: StoredInviteApproval): StoredInviteApproval {
  const detail = stored.record.request.detail as InviteApprovalDetail;
  return {
    ...stored,
    record: {
      ...stored.record,
      request: {
        ...stored.record.request,
        detail: { ...detail, name: "", identity: { kind: "line", id: "" } },
      },
    },
  };
}

/// Drops expired invite approvals and enforces `MAX_STORED_INVITE_APPROVALS` per tenant (evicting oldest settled records
/// first) whenever a new invite approval opens, so abandoned or settled proposals do not grow storage unboundedly.
function pruneInviteApprovals(kv: SyncKvStorage, tenant: string, nowMs: number): void {
  const live: { storageKey: string; settled: boolean; expiresAt: number }[] = [];
  for (const [storageKey, stored] of kv.list<StoredInviteApproval>({ prefix: inviteApprovalPrefix(tenant) })) {
    const rec = stored.record;
    const expiresAt = rec.request.expiresAt ?? 0;
    if (expiresAt <= nowMs) {
      kv.delete(storageKey);
      continue;
    }
    const declined =
      rec.status === "decided" &&
      rec.request.options.find((option) => option.id === rec.decision.optionId)?.effect !== "approve";
    live.push({ storageKey, settled: stored.consumedAt !== undefined || declined, expiresAt });
  }
  if (live.length < MAX_STORED_INVITE_APPROVALS) return;
  live.sort((a, b) => Number(b.settled) - Number(a.settled) || a.expiresAt - b.expiresAt);
  const dropCount = live.length - (MAX_STORED_INVITE_APPROVALS - 1);
  for (let i = 0; i < dropCount; i += 1) {
    kv.delete(live[i]!.storageKey);
  }
}

/// Opens or settles an owner's invite approval through `@manut/approval-core` (item 327b). Opening runs `rules.invite`
/// read-only first so `already_invited`, `already_helper` and `helper_limit` fail before asking the owner to approve.
function inviteApprovalStep(kv: SyncKvStorage, route: string, tenant: string, body: Record<string, unknown>, nowMs: number): Answer {
  const who = verifyInviteOwner(kv, tenant, body, nowMs);
  if (!who.ok) return who.answer;
  if (route === "POST /people/invite/approval/decision") {
    if (!text(body.approval) || typeof body.approve !== "boolean" || !Number.isSafeInteger(body.seenRevision) || Number(body.seenRevision) < 1) {
      return { status: 400, body: { error: "invalid_request" } };
    }
    const storageKey = inviteApprovalKey(tenant, body.approval);
    const stored = kv.get<StoredInviteApproval>(storageKey);
    if (!stored) return { status: 404, body: { error: "approval_not_found" } };
    if (stored.owner !== who.owner) return { status: 403, body: { error: "approval_owner_mismatch" } };
    const { result, next } = decideTransition(stored.record, {
      requestId: body.approval,
      optionId: body.approve ? "approve" : "decline",
      seenRevision: body.seenRevision as number,
      decidedBy: who.owner,
      role: "owner",
    }, { running: {}, now: nowMs });
    if (!result.ok) {
      return { status: result.refused === "expired" ? 410 : 409,
        body: { error: result.refused === "expired" ? "approval_expired" : result.refused } };
    }
    if (next) {
      const updated: StoredInviteApproval = { ...stored, record: next };
      // Blank proposed name and contact identity immediately on decline so rejected proposals retain no PII.
      kv.put(storageKey, body.approve ? updated : blankInviteApproval(updated));
    }
    return { status: 200, body: { decision: result.decision } };
  }
  const name = keptName(body.name);
  const identity = keptIdentity(body.identity);
  if (!name || !identity || typeof body.shopName !== "string") return { status: 400, body: { error: "invalid_request" } };
  const record = readRecord(kv, tenant);
  const preflight = rules.invite(record.state, `preflight-${crypto.randomUUID()}`, identity, nowMs, ownerIdentityOf(record, body));
  if (!preflight.ok) {
    return { status: preflight.refused === "bad_identity" || preflight.refused === "bad_id" ? 400 : 409,
      body: { error: preflight.refused } };
  }
  pruneInviteApprovals(kv, tenant, nowMs);
  const id = crypto.randomUUID();
  const storageKey = inviteApprovalKey(tenant, id);
  const detail: InviteApprovalDetail = { action: "people.invite", tenant, shopName: body.shopName, name, identity };
  const { result, next } = openTransition(kv.get<StoredInviteApproval>(storageKey)?.record, {
    id,
    kind: "message",
    detail,
    expiresAt: nowMs + INVITE_APPROVAL_TTL_MS,
    options: [{ id: "approve", label: "Approve invite", effect: "approve" }, { id: "decline", label: "Cancel", effect: "decline" }],
  }, nowMs);
  if (!result.ok || !next) throw new Error("invite_approval_not_opened");
  kv.put(storageKey, { owner: who.owner, record: next } satisfies StoredInviteApproval);
  return { status: 200, body: { request: result.request } };
}

/// Checks an invite approval before `POST /people/invite` creates the invite: exact tenant, owner, name and identity,
/// settled as approved, unexpired and unconsumed. Never consumes on its own; consumption happens in the same transaction
/// only when creating the invite succeeds.
function checkInviteApproval(kv: SyncKvStorage, tenant: string, body: Record<string, unknown>, nowMs: number):
  { ok: true; key: string; stored: StoredInviteApproval } | { ok: false; answer: Answer } {
  const fail = (error: string, status = 409) => ({ ok: false as const, answer: { status, body: { error } } });
  const who = verifyInviteOwner(kv, tenant, body, nowMs);
  if (!who.ok) return who;
  const name = keptName(body.name);
  const identity = keptIdentity(body.identity);
  if (!text(body.approval) || !name || !identity) return fail("invalid_request", 400);
  const storageKey = inviteApprovalKey(tenant, body.approval);
  const stored = kv.get<StoredInviteApproval>(storageKey);
  if (!stored) return fail("approval_not_found", 404);
  if (stored.owner !== who.owner) return fail("approval_owner_mismatch", 403);
  const { record } = stored;
  const detail = record.request.detail as InviteApprovalDetail | undefined;
  if (record.request.id !== body.approval || record.request.kind !== "message" || detail?.action !== "people.invite" ||
      detail.tenant !== tenant) {
    return fail("approval_mismatch");
  }
  // Check consumed, expired, unsettled, and declined states before comparing `detail.name`/`detail.identity` because
  // consumed and declined approvals have their PII blanked on settlement.
  if (stored.consumedAt !== undefined) return fail("approval_consumed");
  if (record.request.expiresAt === undefined || nowMs >= record.request.expiresAt) return fail("approval_expired", 410);
  if (record.status !== "decided") return fail("approval_required");
  if (record.decision.role !== "owner" || record.decision.decidedBy !== who.owner ||
      record.decision.requestId !== body.approval || record.decision.seenRevision !== record.request.revision) {
    return fail("approval_mismatch");
  }
  if (record.request.options.find((option) => option.id === record.decision.optionId)?.effect !== "approve") {
    return fail("approval_declined");
  }
  if (detail.name !== name || !rules.sameIdentity(detail.identity, identity)) {
    return fail("approval_mismatch");
  }
  return { ok: true, key: storageKey, stored };
}

/// Part of the TenantObject's tenant wipe: the shop's people, their names, every helper session and every invite
/// approval, so deleting a shop signs every helper out of it and leaves no approval behind.
export async function wipePeopleTenant(storage: DurableObjectStorage, tenant: string): Promise<void> {
  const doomed = [key(tenant), ...(await storage.list({ prefix: inviteApprovalPrefix(tenant) })).keys()];
  for (let i = 0; i < doomed.length; i += 128) await storage.delete(doomed.slice(i, i + 128));
}
