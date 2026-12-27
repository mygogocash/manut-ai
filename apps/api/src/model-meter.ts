/// The model gateway's ledger for one shop, kept in that shop's TenantObject
/// (`t:${tenant}`) beside its other records, so tenant export reads it and
/// tenant deletion wipes it. Per shop it holds:
///
/// - an optional cap override an operator set (`model-cap:`);
/// - one total per Bangkok calendar month: millisatang spent, calls by outcome,
///   refusals and tokens, and beside them the spend and calls of each feature
///   that made a call (item 304f, `features`) and of each team member that made
///   a call (item 412, `members`), each of which always adds up to the whole
///   (`model-month:`);
/// - one reservation (a "hold") per call in flight (`model-hold:`);
/// - one metering record per call (`model-call:`): when, which model, which
///   feature made it (model-features.ts), which team member made it
///   (model-members.ts), token counts, cost and outcome. Metadata only: no prompt
///   or answer text is ever sent here, let alone stored;
/// - for a call whose caller named its request (`requestKey`, item 304c), the
///   call that request became (`model-req:`), so a second delivery of the same
///   request is refused before anything is held.
///
/// Every call settles once: settled with the provider's count, released after a
/// provider failure, or, if nothing settles it before its hold expires, charged
/// its worst case as abandoned. A call can reach only one of these, because each
/// deletes the hold it settles in the same transaction. An abandoned hold is
/// closed by whichever comes first: the shop's next write, or the sweep the
/// object's alarm runs a minute after the hold expires (`sweepExpiredHolds`).
///
/// Each month also notes the first time its charged spend reaches 80% of the
/// shop's cap, and 100% (`checkCrossings`), in the same transaction as the
/// charge that got it there, with an audit entry, and queues a notice for the
/// cross-shop record the console lists them from (model-alerts.ts).
///
/// Atomicity. A Durable Object runs one request's synchronous code at a time,
/// and every write below runs inside `transactionSync` using the synchronous KV
/// API of SQLite-backed objects: it reads the month, the holds and the cap,
/// decides and writes without a single await, so no other request can run in
/// between, and a throw rolls all of it back. Two calls racing for the last of
/// a shop's budget are therefore checked one after the other, and only one can
/// pass. (Cloudflare's docs: input gates make reads followed by writes atomic
/// only when no other I/O comes between them; here there is no await at all.)
///
/// Only the Worker reaches these paths, and writes also need its `x-model`
/// header, the same defence in depth as `x-pilot` and `x-wipe`. Every key embeds
/// the URI-encoded tenant, like the object's other keys.

import { auditPutSync, type AuditAction } from "./audit-log";
import { readJsonBody } from "./body";
import { CAP_THRESHOLDS, capNoticeKey, queueCapNotice, type CapCrossing, type CapPercent } from "./model-alerts";
import { BEFORE_FEATURES, FEATURE_ORDER, isModelFeature, type MeterFeature, type ModelFeature } from "./model-features";
import {
  BEFORE_MEMBERS,
  isCharacterMemberId,
  isMeterMember,
  isModelMember,
  isModelRosterMember,
  NO_MEMBER,
  orderMeterMembers,
  type MeterMember,
  type ModelMember,
} from "./model-members";
import { ceilSatang, effectiveCap, isMonth, MAX_CAP_SATANG, MILLISATANG_PER_SATANG, bangkokMonth } from "./model-price";
import { routineStateKey } from "./routine-store";
import { isFreeCap, SELF_SERVE_FREE_CAP_OFF, teamCap } from "./self-serve-cap";
import { sortableId } from "./storage-ids";
import { NOT_COUNTED_IN, teamWaits } from "./shop-waits";
import { postSync } from "./update-store";

const MAX_BODY_BYTES = 16 * 1024;
/// Records the usage read returns, newest first. Export always reads them all.
const MAX_LISTED_CALLS = 200;
/// Durable Object storage takes at most 128 keys per delete call.
const STORAGE_BATCH = 128;
/// How long a reservation stays held. Longer than the longest a provider is
/// allowed to take (ten minutes for Anthropic, model-provider.ts), so a call
/// still running is never mistaken for an abandoned one.
export const HOLD_TTL_MS = 15 * 60 * 1000;
/// How long after a hold expires the alarm sweeps it. A settle that arrives in
/// that minute still settles at the provider's own count (`settle` takes a hold
/// past its expiry that nothing has closed yet), which is more exact than the
/// worst case an abandonment charges.
export const SWEEP_MARGIN_MS = 60 * 1000;
/// How far back a second delivery of a named request is looked for across a month's turn. A caller sends a request once,
/// and again only within seconds (after a 401 its session reopened), so a day is far more than needed.
export const REQUEST_REPLAY_WINDOW_MS = 24 * 60 * 60 * 1000;
/// The largest count or amount accepted from the Worker: far above any real
/// call, and low enough that every sum stays a safe integer.
const MAX_AMOUNT = 1_000_000_000_000;

export type CapOverride = { capSatang: number; setAt: string; setBy: string | null };

/// The audit action each threshold (model-alerts.ts, `CAP_THRESHOLDS`) writes
/// when a month reaches it.
const CROSSING_ACTIONS: Readonly<Record<CapPercent, AuditAction>> = { 80: "model.cap_near", 100: "model.cap_reached" };

type MeterOutcome = "ok" | "failed" | "unreadable" | "abandoned";

/// One model call. `at` is when its budget was reserved, which decides the
/// month it counts in. Token counts are the provider's own, and zero for a call
/// that failed, could not be read, or was abandoned. `satang` is `millisatang`
/// rounded up, for reading; totals add millisatang. `feature` is what made the
/// call; a record written before item 304f has none, and every read gives it
/// `before_features` (`readRecord`). `member` is which team member made the
/// call; a record written before item 412 has none, and every read gives it
/// `before_members` (`readRecord`).
export type MeterRecord = {
  id: string;
  at: string;
  model: string;
  feature: MeterFeature;
  member: MeterMember;
  inputTokens: number;
  outputTokens: number;
  millisatang: number;
  satang: number;
  outcome: MeterOutcome;
};

/// One feature's part of a month: the millisatang its calls were charged and how
/// many of its calls ended (settled, released or abandoned).
export type FeatureShare = { spentMillisatang: number; calls: number };
export type FeatureShares = Partial<Record<MeterFeature, FeatureShare>>;

/// One team member's part of a month: the millisatang its calls were charged and
/// how many of its calls ended (settled, released or abandoned).
export type MemberShare = { spentMillisatang: number; calls: number };
export type MemberShares = Partial<Record<MeterMember, MemberShare>>;

type MonthTotals = {
  month: string;
  spentMillisatang: number;
  ok: number;
  failed: number;
  unreadable: number;
  abandoned: number;
  /// Calls refused at the cap. They never reached a provider, so they have no
  /// record of their own, only this count.
  refused: number;
  inputTokens: number;
  outputTokens: number;
  /// The shop's effective cap as the month last saw it: at its latest
  /// reservation, or at an operator's cap change in it. Crossings are measured
  /// against it, so the alarm, which has no Worker to ask for the default cap,
  /// measures as a write would. Absent on a month kept before the meter
  /// remembered caps, which notes nothing until its next reservation.
  capSatang?: number;
  /// True when `capSatang` is a waiting team's free cap (item 305c). An operator's count-in ends that cap without a write
  /// here, so crossings are not measured against it once the team no longer waits: the next reservation or cap write
  /// reseeds the month with the counted-in cap and measures then.
  capFree?: true;
  /// The thresholds the month's charged spend has reached, lowest first.
  crossings?: CapCrossing[];
  /// Each feature's part of the month (item 304f), written in the same step as
  /// the whole (`close`), so its shares add up to `spentMillisatang` and to the
  /// calls that ended. Absent on a month kept before features were counted;
  /// `featureShares` reads what is not in a feature as `before_features`.
  features?: FeatureShares;
  /// Each team member's part of the month (item 412), written in the same step
  /// as `features` and the whole (`close`), so its shares add up to
  /// `spentMillisatang` and to the calls that ended. Absent on a month kept
  /// before members were counted; `memberShares` reads what is not in a member
  /// share as `before_members`.
  members?: MemberShares;
};

/// A call in flight: its worst case counts against its month until it settles.
/// Times are epoch milliseconds.
type Hold = {
  callId: string;
  month: string;
  model: string;
  /// Absent on a hold made before item 304f, which settles as `before_features`.
  feature?: ModelFeature;
  /// Absent on a hold made before item 412, which settles as `before_members`.
  member?: ModelMember;
  worstMillisatang: number;
  at: number;
  expiresAt: number;
};

/// A hold as every read returns it: legacy or rolled-back holds without a known
/// feature or member read as `before_features` / `before_members`.
export type MeterHold = Omit<Hold, "feature" | "member"> & {
  feature: MeterFeature;
  member: MeterMember;
};

/// What `GET /model/usage` answers: one month as stored. The Worker applies the
/// default cap and rounds for people (model-gateway.ts).
export type UsageState = {
  capOverride: CapOverride | null;
  /// Present, and true, only for a team its owner made that no operator has counted in (shop-waits.ts), read in the same
  /// read as the month, so a reader applies the free cap exactly as the reserve does (self-serve-cap.ts, `shownCap`).
  teamWaits?: true;
  totals: MonthTotals & { features: FeatureShares; members: MemberShares };
  holds: MeterHold[];
  calls: MeterRecord[];
};

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function bounded(value: unknown, max = 256): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

/// A caller's name for one request (item 304c): 16 to 64 letters, digits, `-` or `_`, as the desktop makes them.
export function isRequestKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(value);
}

function isWholeNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isAmount(value: unknown): value is number {
  return isWholeNonNegative(value) && value <= MAX_AMOUNT;
}

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

const enc = encodeURIComponent;
/// Every tenant's holds in this object, for the sweep and the alarm.
const HOLDS_PREFIX = "model-hold:";
const keys = {
  cap: (tenant: string) => `model-cap:${enc(tenant)}`,
  months: (tenant: string) => `model-month:${enc(tenant)}:`,
  month: (tenant: string, month: string) => `model-month:${enc(tenant)}:${month}`,
  holds: (tenant: string) => `${HOLDS_PREFIX}${enc(tenant)}:`,
  hold: (tenant: string, callId: string) => `${HOLDS_PREFIX}${enc(tenant)}:${enc(callId)}`,
  calls: (tenant: string) => `model-call:${enc(tenant)}:`,
  callsIn: (tenant: string, month: string) => `model-call:${enc(tenant)}:${month}:`,
  call: (tenant: string, month: string, callId: string) => `model-call:${enc(tenant)}:${month}:${enc(callId)}`,
  requests: (tenant: string) => `model-req:${enc(tenant)}:`,
  request: (tenant: string, month: string, key: string) => `model-req:${enc(tenant)}:${month}:${enc(key)}`,
};

function emptyTotals(month: string): MonthTotals {
  return { month, spentMillisatang: 0, ok: 0, failed: 0, unreadable: 0, abandoned: 0, refused: 0, inputTokens: 0, outputTokens: 0 };
}

function readTotals(kv: SyncKvStorage, tenant: string, month: string): MonthTotals {
  return kv.get<MonthTotals>(keys.month(tenant, month)) ?? emptyTotals(month);
}

/// The calls of a month that have ended, whichever way.
function endedCalls(totals: MonthTotals): number {
  return totals.ok + totals.failed + totals.unreadable + totals.abandoned;
}

/// A month's spend by feature as it reads and as the next write starts from: the
/// shares it keeps, and whatever of its whole is in no share (a month kept before
/// item 304f, or written by a Worker from before it) as `before_features`. So the
/// shares always add up to the whole, and nothing is dropped or put in a feature
/// it was not. A share under a name no longer on the list is read as
/// `before_features` too, never as another feature.
export function featureShares(totals: MonthTotals): FeatureShares {
  const shares: FeatureShares = {};
  let spent = 0;
  let calls = 0;
  for (const feature of FEATURE_ORDER) {
    const share = totals.features?.[feature];
    if (!share) continue;
    shares[feature] = { spentMillisatang: share.spentMillisatang, calls: share.calls };
    spent += share.spentMillisatang;
    calls += share.calls;
  }
  const restSpent = Math.max(totals.spentMillisatang - spent, 0);
  const restCalls = Math.max(endedCalls(totals) - calls, 0);
  if (restSpent > 0 || restCalls > 0) {
    const before = shares[BEFORE_FEATURES] ?? { spentMillisatang: 0, calls: 0 };
    shares[BEFORE_FEATURES] = { spentMillisatang: before.spentMillisatang + restSpent, calls: before.calls + restCalls };
  }
  return shares;
}

/// A month's spend by team member as it reads and as the next write starts from:
/// the shares it keeps, and whatever of its whole is in no share (a month kept
/// before item 412, or written by a Worker from before it) as `before_members`.
/// So the shares always add up to the whole, and nothing is dropped or put under
/// another member. A share under an unrecognised name reads as `before_members`
/// too, never as another member.
export function memberShares(totals: MonthTotals): MemberShares {
  const shares: MemberShares = {};
  let spent = 0;
  let calls = 0;
  const raw = totals.members;
  if (raw && typeof raw === "object") {
    const valid = orderMeterMembers(Object.keys(raw).filter(isMeterMember));
    for (const member of valid) {
      const share = raw[member];
      // Cumulative monthly totals can exceed a single call's `MAX_AMOUNT`, so check safe non-negative integers only.
      if (!share || !isWholeNonNegative(share.spentMillisatang) || !isWholeNonNegative(share.calls)) continue;
      shares[member] = { spentMillisatang: share.spentMillisatang, calls: share.calls };
      spent += share.spentMillisatang;
      calls += share.calls;
    }
  }
  const restSpent = Math.max(totals.spentMillisatang - spent, 0);
  const restCalls = Math.max(endedCalls(totals) - calls, 0);
  if (restSpent > 0 || restCalls > 0) {
    const before = shares[BEFORE_MEMBERS] ?? { spentMillisatang: 0, calls: 0 };
    shares[BEFORE_MEMBERS] = { spentMillisatang: before.spentMillisatang + restSpent, calls: before.calls + restCalls };
  }
  return shares;
}

/// Whether `member` is known to this tenant when reserving: a built-in roster id,
/// `no_member`, or a custom character id that currently exists in the tenant's
/// team record (`routines:<tenant>`, `team.characters`). Unknown ids and
/// `before_members` are refused before anything is held.
function knownMemberForReserve(kv: SyncKvStorage, tenant: string, member: ModelMember): boolean {
  if (isModelRosterMember(member) || member === NO_MEMBER) return true;
  if (!isCharacterMemberId(member)) return false;
  const state = kv.get<{ team?: { characters?: { id?: unknown }[] } }>(routineStateKey(tenant));
  const characters = state?.team?.characters;
  return Array.isArray(characters) && characters.some((one) => one !== null && typeof one === "object" && one.id === member);
}

/// A record as every read gives it: one written before item 304f names no
/// feature and reads as `before_features`; one written before item 412 names no
/// member and reads as `before_members`.
function readRecord(record: MeterRecord): MeterRecord {
  const feature: MeterFeature = isModelFeature(record.feature) || record.feature === BEFORE_FEATURES ? record.feature : BEFORE_FEATURES;
  const member: MeterMember = isMeterMember(record.member) ? record.member : BEFORE_MEMBERS;
  return feature === record.feature && member === record.member ? record : { ...record, feature, member };
}

/// A hold as every read and settlement sees it: one written before item 304f or
/// carrying an unrecognised rolled-back feature reads as `before_features`; one
/// written before item 412 or carrying an unrecognised rolled-back member reads
/// as `before_members`.
function readHold(hold: Hold | MeterHold): MeterHold {
  const feature: MeterFeature = isModelFeature(hold.feature) || hold.feature === BEFORE_FEATURES ? hold.feature : BEFORE_FEATURES;
  const member: MeterMember = isMeterMember(hold.member) ? hold.member : BEFORE_MEMBERS;
  return feature === hold.feature && member === hold.member ? (hold as MeterHold) : { ...hold, feature, member };
}

/// A month as every read gives it, with its spend by feature and by member filled in.
function readMonthTotals(totals: MonthTotals): MonthTotals & { features: FeatureShares; members: MemberShares } {
  return { ...totals, features: featureShares(totals), members: memberShares(totals) };
}

function readHolds(kv: SyncKvStorage, tenant: string): MeterHold[] {
  return [...kv.list<Hold>({ prefix: keys.holds(tenant) })].map(([, hold]) => readHold(hold));
}

/// Settles `hold` as `record` in one step: the record, the month's total, its
/// feature's share and its member's share of it, the hold's removal, and any
/// threshold the charge took the month to. Every way a call ends goes through
/// here, so a call is counted once, and both breakdowns move with the whole in
/// the same write.
function close(kv: SyncKvStorage, tenant: string, hold: Hold | MeterHold, record: MeterRecord, nowMs: number): void {
  const totals = readTotals(kv, tenant, hold.month);
  const features = featureShares(totals);
  const share = features[record.feature] ?? { spentMillisatang: 0, calls: 0 };
  features[record.feature] = { spentMillisatang: share.spentMillisatang + record.millisatang, calls: share.calls + 1 };
  const members = memberShares(totals);
  const memberShare = members[record.member] ?? { spentMillisatang: 0, calls: 0 };
  members[record.member] = { spentMillisatang: memberShare.spentMillisatang + record.millisatang, calls: memberShare.calls + 1 };
  const next: MonthTotals = {
    ...totals,
    spentMillisatang: totals.spentMillisatang + record.millisatang,
    inputTokens: totals.inputTokens + record.inputTokens,
    outputTokens: totals.outputTokens + record.outputTokens,
    features,
    members,
  };
  next[record.outcome] += 1;
  kv.put(keys.month(tenant, hold.month), next);
  kv.put(keys.call(tenant, hold.month, hold.callId), record);
  kv.delete(keys.hold(tenant, hold.callId));
  checkCrossings(kv, tenant, hold.month, nowMs);
}

/// Whether `spentMillisatang` is at least `percent` of a cap of `capSatang`,
/// in integers. BigInt, because the products can pass 2^53 for a large cap.
function reaches(spentMillisatang: number, capSatang: number, percent: CapPercent): boolean {
  return BigInt(spentMillisatang) * 100n >= BigInt(capSatang) * BigInt(MILLISATANG_PER_SATANG) * BigInt(percent);
}

function sameCrossings(a: readonly CapCrossing[], b: readonly CapCrossing[]): boolean {
  return a.length === b.length && a.every((crossing, i) => crossing === b[i]);
}

/// Brings the month's noted crossings in line with its charged spend and the
/// cap it last saw (decisions.md, 24 Nov 2026):
///
/// - A threshold the spend has reached and the month has not noted is noted
///   now, with an audit entry naming the month and the cap.
/// - A noted threshold the spend is no longer at, because the cap was raised
///   above it, is taken off, so the month notes it again if the spend reaches
///   the new cap's threshold. Spend never falls within a month, so a raised cap
///   is the only way back under one.
/// - Held reservations do not count: a hold is a worst case that mostly
///   settles for less, and a note it caused could not be taken back.
/// - Under a cap of zero nothing is noted or taken off. Zero is an operator's
///   stop, not a budget, and every call is refused before anything is held.
///
/// Any change also queues the month for the cross-shop record (model-alerts.ts)
/// in the same transaction.
function checkCrossings(kv: SyncKvStorage, tenant: string, month: string, nowMs: number): void {
  const totals = readTotals(kv, tenant, month);
  const capSatang = totals.capSatang;
  if (capSatang === undefined || capSatang === 0) return;
  // A free cap the team has since been counted out of is stale (see `MonthTotals.capFree`): measure nothing against it.
  if (totals.capFree === true && !teamWaits(kv, tenant)) return;
  const before = totals.crossings ?? [];
  const after: CapCrossing[] = [];
  for (const percent of CAP_THRESHOLDS) {
    if (!reaches(totals.spentMillisatang, capSatang, percent)) continue;
    const noted = before.find((crossing) => crossing.percent === percent);
    if (noted) {
      after.push(noted);
      continue;
    }
    after.push({ percent, at: new Date(nowMs).toISOString(), capSatang, spentMillisatang: totals.spentMillisatang });
    const action = CROSSING_ACTIONS[percent];
    auditPutSync(kv, tenant, { actor: { kind: "system" }, action, subject: { month }, outcome: "ok", amountSatang: capSatang },
      action);
    // Manut's feed tells the owner once a month that the AI budget is 80% used (update-store.ts): keyed by the month, so a
    // cap raised and reached again the same month says nothing more. It carries the month and the percent, never a sum the
    // operator keeps, and it never throws, so the crossing above is noted whatever happens to it.
    if (percent === 80) {
      postSync(kv, tenant, { kind: "budget.near", member: "manut", at: nowMs, opens: { page: "budget" },
        params: { percent, month }, once: `budget:${month}` });
    }
  }
  if (sameCrossings(before, after)) return;
  kv.put(keys.month(tenant, month), { ...totals, crossings: after } satisfies MonthTotals);
  queueCapNotice(kv, tenant, month, after);
}

/// Records the effective cap the month is now measured against, and measures
/// it, when it differs from the one the month last saw.
function seeCap(kv: SyncKvStorage, tenant: string, month: string, capSatang: number, nowMs: number, freeCap: boolean): void {
  const totals = readTotals(kv, tenant, month);
  if (totals.capSatang === capSatang && (totals.capFree === true) === freeCap) return;
  const { capFree: _was, ...rest } = totals;
  kv.put(keys.month(tenant, month), { ...rest, capSatang, ...(freeCap ? { capFree: true as const } : {}) } satisfies MonthTotals);
  checkCrossings(kv, tenant, month, nowMs);
}

function recordOf(hold: Hold | MeterHold, outcome: MeterOutcome, tokens: { inputTokens: number; outputTokens: number }, millisatang: number): MeterRecord {
  const normalized = readHold(hold);
  return {
    id: hold.callId,
    at: new Date(hold.at).toISOString(),
    model: hold.model,
    feature: normalized.feature,
    member: normalized.member,
    inputTokens: tokens.inputTokens,
    outputTokens: tokens.outputTokens,
    millisatang,
    satang: ceilSatang(millisatang),
    outcome,
  };
}

/// Holds nothing settled before they expired are charged their worst case:
/// the provider may have answered and billed while the settlement was lost,
/// and the worst case is never below what it could have billed. Answers how
/// many it closed.
function closeExpired(kv: SyncKvStorage, tenant: string, nowMs: number): number {
  let closed = 0;
  for (const hold of readHolds(kv, tenant)) {
    if (hold.expiresAt > nowMs) continue;
    close(kv, tenant, hold, recordOf(hold, "abandoned", { inputTokens: 0, outputTokens: 0 }, hold.worstMillisatang), nowMs);
    closed++;
  }
  return closed;
}

/// Every hold this object keeps, for every tenant in it (one, for a shop's own
/// object), with its tenant read from its key: `model-hold:<tenant>:<call>`,
/// both URI-encoded, so the first colon after the prefix ends the tenant.
function everyHold(kv: SyncKvStorage): { tenant: string; hold: Hold }[] {
  const found: { tenant: string; hold: Hold }[] = [];
  for (const [key, hold] of kv.list<Hold>({ prefix: HOLDS_PREFIX })) {
    const end = key.indexOf(":", HOLDS_PREFIX.length);
    if (end <= HOLDS_PREFIX.length) continue;
    try {
      found.push({ tenant: decodeURIComponent(key.slice(HOLDS_PREFIX.length, end)), hold });
    } catch {
      // A key this module did not write names no tenant it can charge; the next write for that tenant, if any, closes it.
    }
  }
  return found;
}

/// The sweep, which the TenantObject's alarm runs (tenant-object.ts): charges
/// every hold past its expiry as abandoned, for every tenant the object keeps
/// a meter for, in one transaction, exactly as the next write would. Whichever
/// of the two comes first closes a hold, and the other no longer finds it, so
/// a call still ends one way and a settle that comes after gets 409
/// `not_reserved`. Answers how many it closed.
export function sweepExpiredHolds(storage: DurableObjectStorage, nowMs: number): number {
  return storage.transactionSync(() => {
    const tenants = new Set(everyHold(storage.kv).map((found) => found.tenant));
    let closed = 0;
    for (const tenant of tenants) closed += closeExpired(storage.kv, tenant, nowMs);
    return closed;
  });
}

/// Whether any hold here has expired by `nowMs`: the sweep has work.
export function holdsExpired(kv: SyncKvStorage, nowMs: number): boolean {
  return everyHold(kv).some(({ hold }) => hold.expiresAt <= nowMs);
}

/// When the alarm should next sweep: a minute after the earliest open hold
/// expires, or never while none is open.
export function nextSweepAt(kv: SyncKvStorage): number | null {
  let earliest: number | null = null;
  for (const { hold } of everyHold(kv)) {
    if (earliest === null || hold.expiresAt < earliest) earliest = hold.expiresAt;
  }
  return earliest === null ? null : earliest + SWEEP_MARGIN_MS;
}

/// `/model/*` on a TenantObject. Reads need only the tenant; writes need the
/// Worker's `x-model` header as well.
export async function modelTenantRoute(storage: DurableObjectStorage, request: Request, url: URL): Promise<Response> {
  const route = `${request.method} ${url.pathname}`;
  if (request.method === "GET") {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!bounded(tenant)) return json({ error: "invalid_request" }, 400);
    if (route === "GET /model/usage") {
      const month = url.searchParams.get("month");
      if (!isMonth(month)) return json({ error: "invalid_request" }, 400);
      return json(readUsage(storage.kv, tenant, month));
    }
    if (route === "GET /model/export") return json(exportModel(storage.kv, tenant));
    return json({ error: "not_found" }, 404);
  }
  if (request.headers.get("x-model") !== "1") return json({ error: "forbidden" }, 403);
  const parsed = await readJsonBody<Record<string, unknown>>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (body === null || typeof body !== "object" || Array.isArray(body) || !bounded(body.tenant)) {
    return json({ error: "invalid_request" }, 400);
  }
  switch (route) {
    case "POST /model/reserve":
      return reserve(storage, body.tenant, body);
    case "POST /model/settle":
      return settle(storage, body.tenant, body);
    case "POST /model/release":
      return release(storage, body.tenant, body);
    case "POST /model/cap":
      return setCap(storage, body.tenant, body);
  }
  return json({ error: "not_found" }, 404);
}

/// Reserves a call's worst case against its month, or refuses with 402 when the
/// month's spend, the holds still open in it and this worst case together would
/// pass the cap. Reaching the cap exactly is allowed. The time comes from the
/// Worker, which also prices the call; both are trusted, and only the Worker
/// can reach this path. `freeCapSatang` is the self-serve free cap the Worker
/// read (self-serve-cap.ts); absent is off, as a Worker from before item 305c
/// sends. `feature` is what made the call (model-features.ts) and `member` is
/// which team member made it (model-members.ts): both must be known, or the
/// reservation is refused before anything is held.
function reserve(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>): Response {
  const { model, feature, member, worstMillisatang, defaultCapSatang, nowMs, requestKey } = body;
  // Absent is off, as a Worker from before item 305c sends; anything present must be a free cap, null included.
  const freeCapSatang = "freeCapSatang" in body ? body.freeCapSatang : SELF_SERVE_FREE_CAP_OFF;
  if (!bounded(model, 128) || !isModelFeature(feature) || !isModelMember(member) || !isAmount(worstMillisatang) || worstMillisatang === 0 || !isTime(nowMs) ||
      typeof defaultCapSatang !== "number" || !Number.isSafeInteger(defaultCapSatang) || defaultCapSatang < 0 ||
      defaultCapSatang > MAX_CAP_SATANG || !isFreeCap(freeCapSatang) ||
      (requestKey !== undefined && !isRequestKey(requestKey))) {
    return json({ error: "invalid_request" }, 400);
  }
  const answer = storage.transactionSync(() => {
    const kv = storage.kv;
    // A custom character id must exist on this workspace's team right now: an unknown or deleted character id is refused
    // before any request key is checked, any cap refusal is counted, or anything is held.
    if (!knownMemberForReserve(kv, tenant, member)) {
      return { status: 400, body: { error: "invalid_request" } };
    }
    // A request already held or settled in this month is a second delivery: refused, with nothing held, counted or sent. The
    // claim is written below in this same transaction as the hold, so two deliveries racing are checked one after the other.
    // The claim lives in its month, wiped with the tenant; the month a day before is read too, so a second delivery just past
    // a month's turn still finds the first.
    const claim = typeof requestKey === "string" ? keys.request(tenant, bangkokMonth(nowMs), requestKey) : null;
    const earlier = typeof requestKey === "string" ? keys.request(tenant, bangkokMonth(nowMs - REQUEST_REPLAY_WINDOW_MS), requestKey) : null;
    if ((claim !== null && kv.get(claim) !== undefined) || (earlier !== null && kv.get(earlier) !== undefined)) {
      return { status: 409, body: { error: "already_sent" } };
    }
    // A shop its owner made spends nothing until an operator counts it in (shop-waits.ts), unless the owner has set a
    // free cap (item 305c), which it then spends within: with it off, refused before anything is held, and not counted
    // as a refusal at the cap. The record is read here, in the transaction that holds, so a count-in or a free cap
    // decides this call and no other.
    const cap = teamCap({ teamWaits: teamWaits(kv, tenant), capOverride: kv.get<CapOverride>(keys.cap(tenant)),
      defaultCapSatang, freeCapSatang });
    if (cap === null) return { status: 403, body: { error: NOT_COUNTED_IN } };
    closeExpired(kv, tenant, nowMs);
    const month = bangkokMonth(nowMs);
    const { capSatang } = cap;
    // The month keeps the cap it is measured against, for the sweep and for crossings (`checkCrossings`).
    seeCap(kv, tenant, month, capSatang, nowMs, cap.freeCap);
    const totals = readTotals(kv, tenant, month);
    const heldMillisatang = readHolds(kv, tenant)
      .filter((hold) => hold.month === month)
      .reduce((sum, hold) => sum + hold.worstMillisatang, 0);
    if (totals.spentMillisatang + heldMillisatang + worstMillisatang > capSatang * MILLISATANG_PER_SATANG) {
      kv.put(keys.month(tenant, month), { ...totals, refused: totals.refused + 1 } satisfies MonthTotals);
      return {
        status: 402,
        body: {
          error: "budget_exceeded",
          month,
          capSatang,
          spentMillisatang: totals.spentMillisatang,
          heldMillisatang,
          neededMillisatang: worstMillisatang,
          // The waiting team's free cap is what it reached, so the chat can say that, not "the month's limit".
          ...(cap.freeCap ? { freeCap: true } : {}),
        },
      };
    }
    const callId = sortableId("call", nowMs, 0);
    const hold: Hold = { callId, month, model, feature, member, worstMillisatang, at: nowMs, expiresAt: nowMs + HOLD_TTL_MS };
    kv.put(keys.hold(tenant, callId), hold);
    if (claim !== null) kv.put(claim, { callId });
    return {
      status: 200,
      body: { callId, month, capSatang, spentMillisatang: totals.spentMillisatang, heldMillisatang: heldMillisatang + worstMillisatang },
    };
  });
  return json(answer.body, answer.status);
}

/// Settles a held call: with the provider's counts and the cost the Worker
/// priced from them, or, when the provider answered but its usage could not be
/// read (`unreadable: true`), at the hold's worst case. A hold past its expiry
/// that nothing has closed yet still settles here, more exactly than an
/// abandonment would. The cost is charged as given even above the worst case:
/// it is what the provider bills, and the meter never records less.
function settle(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>): Response {
  const { callId, inputTokens, outputTokens, millisatang, unreadable, nowMs } = body;
  const exact = isAmount(inputTokens) && isAmount(outputTokens) && isAmount(millisatang);
  if (!bounded(callId) || !isTime(nowMs) || (unreadable !== true && !exact)) return json({ error: "invalid_request" }, 400);
  const answer = storage.transactionSync(() => {
    const kv = storage.kv;
    const hold = kv.get<Hold>(keys.hold(tenant, callId));
    if (!hold) {
      closeExpired(kv, tenant, nowMs);
      return null;
    }
    const record =
      unreadable === true
        ? recordOf(hold, "unreadable", { inputTokens: 0, outputTokens: 0 }, hold.worstMillisatang)
        : recordOf(hold, "ok", { inputTokens: inputTokens as number, outputTokens: outputTokens as number }, millisatang as number);
    close(kv, tenant, hold, record, nowMs);
    closeExpired(kv, tenant, nowMs);
    return record;
  });
  return answer ? json({ record: answer }) : json({ error: "not_reserved" }, 409);
}

/// Releases a held call whose provider failed: nothing is charged, and the
/// record says the call failed.
function release(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>): Response {
  const { callId, nowMs } = body;
  if (!bounded(callId) || !isTime(nowMs)) return json({ error: "invalid_request" }, 400);
  const answer = storage.transactionSync(() => {
    const kv = storage.kv;
    const hold = kv.get<Hold>(keys.hold(tenant, callId));
    if (!hold) {
      closeExpired(kv, tenant, nowMs);
      return null;
    }
    const record = recordOf(hold, "failed", { inputTokens: 0, outputTokens: 0 }, 0);
    close(kv, tenant, hold, record, nowMs);
    closeExpired(kv, tenant, nowMs);
    return record;
  });
  return answer ? json({ record: answer }) : json({ error: "not_reserved" }, 409);
}

function isCap(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_CAP_SATANG;
}

/// Sets the shop's cap override, or clears it with null. Takes effect at the
/// next reservation; calls already holding budget keep it. The operator who
/// set it is written to the shop's audit log in the same transaction, so the
/// cap and its entry commit together (audit-log.ts).
///
/// When the Worker sends the default cap (`defaultCapSatang`) and the time
/// (`nowMs`), the current month is measured against the new effective cap in
/// the same transaction: a lowered cap notes a threshold the spend is already
/// past, and a raised one takes off a threshold it puts the spend back under
/// (`checkCrossings`). A month with nothing reserved yet has nothing to
/// measure; its first reservation records the cap.
function setCap(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>): Response {
  const { capSatang, setBy, defaultCapSatang, nowMs } = body;
  // Absent is off, as a Worker from before item 305c sends; anything present must be a free cap, null included.
  const freeCapSatang = "freeCapSatang" in body ? body.freeCapSatang : SELF_SERVE_FREE_CAP_OFF;
  if ((capSatang !== null && !isCap(capSatang)) || (setBy !== null && !bounded(setBy)) ||
      (defaultCapSatang !== undefined && !isCap(defaultCapSatang)) || (nowMs !== undefined && !isTime(nowMs)) ||
      !isFreeCap(freeCapSatang)) {
    return json({ error: "invalid_request" }, 400);
  }
  const written = storage.transactionSync((): { capOverride: CapOverride | null; teamWaits?: true } => {
    const kv = storage.kv;
    const actor = { kind: "operator" as const, email: setBy };
    let override: CapOverride | null = null;
    if (capSatang === null) {
      kv.delete(keys.cap(tenant));
      auditPutSync(kv, tenant, { actor, action: "model.cap_cleared", subject: {}, outcome: "ok" }, "model.cap_cleared");
    } else {
      override = { capSatang, setAt: new Date().toISOString(), setBy };
      kv.put(keys.cap(tenant), override);
      auditPutSync(kv, tenant, { actor, action: "model.cap_set", subject: {}, outcome: "ok", amountSatang: capSatang },
        "model.cap_set");
    }
    if (defaultCapSatang !== undefined) {
      const at = nowMs ?? Date.now();
      const month = bangkokMonth(at);
      if (kv.get<MonthTotals>(keys.month(tenant, month))) {
        // The cap the reserve would now hold the team to (self-serve-cap.ts): a waiting team's free cap when it has one.
        // A waiting team with the free cap off spends nothing, and keeps the counted-in cap as its month's, as before.
        const cap = teamCap({ teamWaits: teamWaits(kv, tenant), capOverride: override, defaultCapSatang, freeCapSatang }) ??
          { ...effectiveCap(override, defaultCapSatang), freeCap: false };
        seeCap(kv, tenant, month, cap.capSatang, at, cap.freeCap);
      }
    }
    // Whether the team waits, from the same transaction, so the Worker answers the operator with the cap the reserve
    // now holds the team to (self-serve-cap.ts, `shownCap`).
    return { capOverride: override, ...(teamWaits(kv, tenant) ? { teamWaits: true as const } : {}) };
  });
  return json(written);
}

/// One month as stored: the cap override, the month's total, the holds open in
/// it (expired ones included, still counted at their worst case until a write
/// closes them) and its newest records, each with its feature, and the month's
/// spend by feature. A read never writes.
function readUsage(kv: SyncKvStorage, tenant: string, month: string): UsageState {
  return {
    capOverride: kv.get<CapOverride>(keys.cap(tenant)) ?? null,
    ...(teamWaits(kv, tenant) ? { teamWaits: true as const } : {}),
    totals: readMonthTotals(readTotals(kv, tenant, month)),
    holds: readHolds(kv, tenant).filter((hold) => hold.month === month),
    calls: [...kv.list<MeterRecord>({ prefix: keys.callsIn(tenant, month), reverse: true, limit: MAX_LISTED_CALLS })].map(
      ([, record]) => readRecord(record),
    ),
  };
}

/// Everything the meter holds for the shop, oldest first, for tenant export.
/// Each month carries the cap it was measured against and its crossings. The
/// notice for the cross-shop record is left out: it is a copy of the latest
/// month's crossings waiting to be sent, and the wipe takes it.
function exportModel(kv: SyncKvStorage, tenant: string) {
  return {
    capOverride: kv.get<CapOverride>(keys.cap(tenant)) ?? null,
    months: [...kv.list<MonthTotals>({ prefix: keys.months(tenant) })].map(([, totals]) => readMonthTotals(totals)),
    calls: [...kv.list<MeterRecord>({ prefix: keys.calls(tenant) })].map(([, record]) => readRecord(record)),
    holds: readHolds(kv, tenant),
  };
}

/// Part of the TenantObject's tenant wipe: every meter row for the tenant, and
/// its notice for the cross-shop record. A month's spend by feature lives in the
/// month's own row (item 304f), so it goes with it.
export async function wipeModelTenant(storage: DurableObjectStorage, tenant: string): Promise<void> {
  const doomed: string[] = [keys.cap(tenant), capNoticeKey(tenant)];
  for (const prefix of [keys.months(tenant), keys.holds(tenant), keys.calls(tenant), keys.requests(tenant)]) {
    doomed.push(...(await storage.list({ prefix })).keys());
  }
  for (let i = 0; i < doomed.length; i += STORAGE_BATCH) {
    await storage.delete(doomed.slice(i, i + STORAGE_BATCH));
  }
}
