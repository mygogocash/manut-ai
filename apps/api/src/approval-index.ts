/// The shop's approval lookup (docs/pilot-api.md, "How the shop's approvals are found"): which task holds each of the
/// shop's approval-core requests, which of them may still be open, and the settled ones newest asked first. It is kept in
/// the shop's TenantObject (`t:${tenant}`) beside its task index, and it only ever says where to look. Every answer is
/// read from the task that holds the request, with only the shop's tenant, and approval-core's record there is the one
/// truth (approvals.ts); an entry that disagrees with its task is corrected or dropped, never believed.
///
/// Why it exists. `GET /v1/approvals` and the decision routes walked every task in the shop's index, one after another,
/// on every call, so their cost grew with every task the shop ever had, and Cloudflare caps how many calls one request may
/// make to other objects (docs/decisions.md). With the lookup, an open read reads only the tasks that may hold an open
/// request, a recent read those and the tasks of the newest `limit` settled requests, and a decision one entry.
///
/// Keys, per tenant, beside the index's `tenant-tasks:${tenant}`. One TenantObject holds one tenant; the keys still name
/// it, as every store's do, so no read can reach another tenant's keys by a prefix.
/// - `appr:${tenant}:${requestId}`: `{ taskId, at, asker?, askedAt?, settled? }`. Where the request is, and when the entry
///   was written. `asker` is the team member who asked it (item 373), null for a request no member asked, and absent on
///   an entry written before askers were kept or by a read. The task binds the same asker to the request's action as it
///   opens (task-object.ts `askedBy`), so the outbox and the task agree on whose ask it is. Once a read has found the
///   request settled, when it was asked (approval-core's `createdAt`) and `settled`.
/// - `appr-open:${tenant}:${requestId}`: the task id. The requests that may still be open: an entry joins before its
///   request opens, and leaves once a read of its task finds the request settled or not there.
/// - `appr-done:${tenant}:${inverted askedAt}:${requestId}`: the settled ones, so that listing them in key order is
///   newest asked first and then by id, the order the approvals list keeps.
/// - `appr-state:${tenant}`: the backfill's place in the index (`{ next }`) while it walks, `{ ready: true, at }` after.
/// - `appr-end:${tenant}:${requestId}`: `{ taskId, entryAt, removals }`, the outbox of a member's removal (item 373,
///   member-asks.ts): a request that may still be open and that a removed member may have asked, written in the
///   removal's own transaction (`endAsksOnRemovalSync`) and kept until the sweep has reported what its task found.
/// - `appr-end-turn:${tenant}`: `{ after }`, the last request of the outbox the sweep's latest step read, so the next
///   step starts after it and comes round to the start (`endingRound`): a request whose task cannot be read never holds
///   up the ones after it.
///
/// Rules this module keeps:
/// - An entry is written before its request opens, by the task object, the one place requests open (task-object.ts,
///   `indexAsk`). A request whose entry could not be written is not opened, so no request is ever missing from the
///   lookup; a request that never opened after its entry was written leaves a stale entry, which reads clear.
/// - Settled is final. approval-core settles a request once; an expiry is a fixed instant; and a superseded request's
///   attempt never holds its task again (task-object.ts, `runningAttemptSync`). So moving an entry out of the open set
///   is never wrong, and no request needs to come back into it.
/// - A read clears an entry its task does not hold only when the entry can no longer be opening: a settled one at once
///   (its request has gone from the task), any other once `STALE_AFTER_MS` has passed since it was written. The task
///   object opens a request only within `OPEN_WINDOW_MS` of writing its entry, so no read can clear an entry whose
///   request is about to open.
/// - Readers see only entries whose task is in the shop's index, so the scope stays the index's, as it was when every
///   read walked the index. An entry naming a task outside it is passed over and left: the index may yet catch up with a
///   task the lifted PUT route made (it indexes after it writes).
/// - The backfill (`stepBackfill`) gives shops whose requests were opened before the lookup their entries: a bounded step
///   of `BACKFILL_TASKS` tasks at a time, from where the last step stopped, each run by an approvals read that found the
///   lookup not ready. Until it has stepped through every task in the index, readers walk the index as before. A shop
///   whose first task is indexed after this change has nothing to backfill (`readyOnFirstTask`).
/// - Only the Worker and the task object reach these paths, and every POST needs `x-approvals`, the same defence in depth
///   as the other stores' headers.

import type { ApprovalRecord, Standing } from "@manut/approval-core";
import { auditPutSync } from "./audit-log";
import { readJsonBody } from "./body";
import { isValidTenant } from "./companies";
import { TEAM_ROSTER } from "./team-roster";
import { tenantCall, type TenantDataEnv } from "./tenant-data";

const MAX_BODY_BYTES = 256 * 1024;
/// The longest request id an entry takes. Every request shares its action's id, a UUID.
const MAX_REQUEST_ID = 128;
/// The longest task id an entry takes. Task ids are the client's or the runner's, far shorter than this.
const MAX_TASK_ID = 512;
/// The most entries one report of what a read found may carry. A read sends its findings in chunks of this size.
export const MAX_LEARNED = 500;
/// The most settled entries one listing answers: the most a recent read may ask for (approvals.ts, `MAX_RECENT`).
const MAX_SETTLED = 200;
/// How many tasks one step of the backfill reads. One step runs beside a read, so it keeps to what a page of the task
/// list reads (task-list.ts), well inside what one request may make.
export const BACKFILL_TASKS = 25;
/// How long after writing a request's entry the task object may still open it. Past this it refuses, so an entry older
/// than `STALE_AFTER_MS` whose task does not hold its request can never be opened any more.
export const OPEN_WINDOW_MS = 60_000;
/// How long an entry whose task does not hold its request is kept, in case the request is still opening. Ten times the
/// open window, so clocks on different machines would have to disagree by minutes before a read could clear an entry
/// whose request was about to open.
export const STALE_AFTER_MS = 10 * 60_000;
/// The latest instant a JavaScript date can hold, so `MAX_TIME - askedAt` is never negative and fits 16 digits, and a
/// removal's time always makes a date (task-object.ts `POST /requests/withdraw`).
export const MAX_TIME = 8_640_000_000_000_000;
/// The longest asker an ask may name: an attempt's executor or a routine's id, both far shorter.
const MAX_ASKER = 128;
/// How many of the outbox's requests one step of the sweep reads and withdraws (member-asks.ts). One step runs beside a
/// read or a removal, so it keeps to what a backfill step reads; the rest wait for the next step.
export const ENDING_PAGE = 25;
/// The most removals one request's outbox record holds: one per member of the roster, since only a roster member is
/// ever removed (routine-store.ts `POST /routines/team/remove`) and a member removed again before the sweep reached the
/// request is already named on it (`endAsksOnRemovalSync`). The routines one removal names are the store's own, which
/// keeps at most `MAX_ROUTINES` (routine-store.ts), so neither list is cut here.
const MAX_REMOVALS = TEAM_ROSTER.length;

type Entry = { taskId: string; at: number; asker?: string | null; askedAt?: number; settled?: true };
type BackfillState = { next: number } | { ready: true; at: string };
/// Where the sweep is in the outbox: the last request its latest step read (`appr-end-turn:${tenant}`).
type TurnState = { after: string };
/// A sweep step's move past the page it read: from the place it read the page at (null before any step moved it) to the
/// page's last request. Taken only while the place is still `from` (`moveTurnSync`).
export type Turn = { from: string | null; to: string };

/// Who is asking a request about to open, as the task object names it (task-object.ts `openingInLookup`): the executor of
/// the attempt that asks, or the routine whose night reply it is. Neither for a reply no routine claimed.
export type Asking = { member?: string; routineId?: string };
/// Why the shop refuses an ask, writing nothing (routine-store.ts `askerOn`): its member is off the team now, or the
/// routine that claimed it is gone, so whose ask it is cannot be known.
export type AskRefusal = "member_off" | "routine_gone";
/// The shop's word on an ask: the team member it is (null when it is no member's), or why it is refused.
export type AskerAnswer = { asker: string | null } | { refused: AskRefusal };
export type AskerOf = (kv: SyncKvStorage, tenant: string, asking: Asking) => AskerAnswer;
/// One removal that ends a request: the member removed, the member's routines at that moment (a night reply is the
/// member's when one of them claimed it), and when.
export type Removal = { member: string; routineIds: string[]; at: number };
/// A request the outbox holds: the task the lookup said held it, when its entry was written, and each removal that names
/// it, at most one per member.
export type Ending = { taskId: string; entryAt: number; removals: Removal[] };
export type EndingItem = Ending & { requestId: string };
/// What the task holding a request found when asked to withdraw it for one removal (task-object.ts
/// `/requests/withdraw`): withdrawn now, withdrawn before for this same removal (by a decision that read the outbox
/// first), decided before, already ended another way (expired, its attempt no longer holds the task, or withdrawn before
/// this removal: by an earlier removal of the member, which logged it then, or by anything else), asked by someone else,
/// or not held there.
export const WITHDRAW_OUTCOMES = ["withdrawn", "already_withdrawn", "decided", "ended", "not_member", "missing"] as const;
export type WithdrawOutcome = (typeof WITHDRAW_OUTCOMES)[number];
/// What a task found for one request and one removal, the removal named by its member and its time (`Removal.at`), so
/// a report about an earlier removal of the member never answers for a later one.
export type EndedReport = { requestId: string; member: string; at: number; outcome: WithdrawOutcome };
/// What the lookup's write before a request opens answered (`indexAsk`): stored, with the team member the entry names as
/// the asker (null when no member asked, left out when the lookup did not say); refused, writing nothing, because the
/// asker is a member off the team or the routine that claimed it is gone (`AskRefusal`); or not written.
export type AskIndexed = { state: "indexed"; asker?: string | null } | { state: AskRefusal | "unavailable" };

/// A request and the task the lookup says holds it.
export type Located = { requestId: string; taskId: string };
export type SettledEntry = Located & { askedAt: number };
/// What reading some tasks showed of the requests in them: each request found, with when it was asked and whether it is
/// still open, and each one looked for that its task does not hold.
export type Learned = { found: (Located & { askedAt: number; open: boolean })[]; missing: Located[] };

const entryPrefix = (tenant: string) => `appr:${tenant}:`;
const entryKey = (tenant: string, requestId: string) => `${entryPrefix(tenant)}${requestId}`;
const openPrefix = (tenant: string) => `appr-open:${tenant}:`;
const donePrefix = (tenant: string) => `appr-done:${tenant}:`;
const stateKey = (tenant: string) => `appr-state:${tenant}`;
const indexKey = (tenant: string) => `tenant-tasks:${tenant}`;
const endingPrefix = (tenant: string) => `appr-end:${tenant}:`;
const endingKey = (tenant: string, requestId: string) => `${endingPrefix(tenant)}${requestId}`;
const turnKey = (tenant: string) => `appr-end-turn:${tenant}`;

/// The settled entry's key: the inverted time first, zero-padded, so ascending keys are newest asked first, and ties
/// fall to the request id, ascending, as the approvals list breaks them.
function doneKey(tenant: string, askedAt: number, requestId: string): string {
  return `${donePrefix(tenant)}${String(MAX_TIME - askedAt).padStart(16, "0")}:${requestId}`;
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isId(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

/// Whether `value` is an instant a JavaScript date can hold, in epoch milliseconds: when a request was asked, or when a
/// member was removed.
export function isInstant(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_TIME;
}

function isLocated(value: unknown): value is Located {
  return isRecord(value) && isId(value.requestId, MAX_REQUEST_ID) && isId(value.taskId, MAX_TASK_ID);
}

/// Whether readers may trust the lookup to hold every one of the shop's requests: its backfill has finished, or the shop
/// has no task, so no request either.
function readySync(kv: SyncKvStorage, tenant: string): boolean {
  const state = kv.get<BackfillState>(stateKey(tenant));
  if (state !== undefined && "ready" in state) return true;
  return (kv.get<string[]>(indexKey(tenant)) ?? []).length === 0;
}

/// The tasks in each shop's index, parsed once per object and kept until the index is written again: every approvals read
/// is bounded by it, and the index only grows, so parsing the whole list on each read cost more with every task. Keyed on
/// the object's storage, one per object for its life. Every write of the index forgets it (`forgetIndexed`): the task
/// object's `indexTask` and the wipe, its only writers.
const indexedCache = new WeakMap<DurableObjectStorage, Map<string, Set<string>>>();

/// The tasks in the shop's index, which bound what readers are shown.
function indexedSync(storage: DurableObjectStorage, tenant: string): Set<string> {
  let byTenant = indexedCache.get(storage);
  if (!byTenant) indexedCache.set(storage, (byTenant = new Map()));
  let ids = byTenant.get(tenant);
  if (!ids) byTenant.set(tenant, (ids = new Set(storage.kv.get<string[]>(indexKey(tenant)) ?? [])));
  return ids;
}

/// The shop's index was written: the next read parses it again.
export function forgetIndexed(storage: DurableObjectStorage, tenant: string): void {
  indexedCache.get(storage)?.delete(tenant);
}

/// Enters a request as one that may be open. `asker` is left out when it is not known (a read's finding), so every
/// removal looks at the request rather than none.
function openSync(kv: SyncKvStorage, tenant: string, requestId: string, taskId: string, at: number,
  asker?: string | null): void {
  kv.put(entryKey(tenant, requestId), { taskId, at, ...(asker !== undefined ? { asker } : {}) } satisfies Entry);
  kv.put(`${openPrefix(tenant)}${requestId}`, taskId);
}

/// The outbox of a member's removal (item 373), written in the removal's own transaction (routine-store.ts
/// `POST /routines/team/remove`): every request that may still be open and that `member` may have asked, by its entry's
/// asker, or with none recorded. Answers how many it named. The scan is the open set `GET /approvals/open` lists whole,
/// so it costs what is open now, not what the shop ever asked.
///
/// Only requests whose entry exists at this moment are named, and the snapshot is what binds the withdrawal: a member
/// added again asks new requests the outbox never names, and approval-core never reopens a withdrawn one. A request
/// whose entry is written after this cannot be the removed member's, since `/approvals/asked` refuses a member off the
/// team in a transaction this one is ordered with. A member removed again before the sweep reached a request is
/// already named on it, and is kept as first named, so a record holds at most one removal per roster member
/// (`MAX_REMOVALS`). `member` is a roster member and `routineIds` the store's routines of the member: the remove route
/// checks the one and the store bounds the other (routine-store.ts).
export function endAsksOnRemovalSync(kv: SyncKvStorage, tenant: string, member: string, routineIds: readonly string[],
  nowMs: number): number {
  const prefix = openPrefix(tenant);
  // Listed whole first, so no listing runs over the rows written below.
  const open = [...kv.list<string>({ prefix })].map(([key]) => key.slice(prefix.length));
  let named = 0;
  for (const requestId of open) {
    const entry = kv.get<Entry>(entryKey(tenant, requestId));
    if (entry === undefined || entry.settled || (entry.asker !== undefined && entry.asker !== member)) continue;
    const key = endingKey(tenant, requestId);
    const ending = kv.get<Ending>(key);
    if (ending?.removals.some((removal) => removal.member === member)) continue;
    const removal: Removal = { member, routineIds: [...routineIds], at: nowMs };
    kv.put(key, { taskId: entry.taskId, entryAt: entry.at,
      removals: [...(ending?.removals ?? []), removal] } satisfies Ending);
    named += 1;
  }
  return named;
}

/// Applies what the sweep's tasks found (member-asks.ts): each removal reported leaves its request's outbox record, and
/// the record goes once no removal is left on it. A report names its removal by the member and the removal's time, so
/// a slow sweep's report about an earlier removal of the member, which arrives after the member was added and removed
/// again, matches nothing and leaves the later removal for its own sweep. A request its task does not hold yet may
/// still be opening, so it stays until `STALE_AFTER_MS` after its entry was written, when it no longer can. An ask found
/// withdrawn, now or by a decision that read the outbox first (task-object.ts `removalsFor`), is written to the shop's
/// log here, in the same transaction that removes its removal: a report sent twice finds the removal gone and logs
/// nothing again, and an ask whose report was lost is logged when the next sweep finds it already withdrawn by this
/// removal. One an earlier removal of the member withdrew, named again by a later one before a read moved its entry, is
/// reported `ended` and logged only by the removal that ended it. Answers how many removals left.
function endedSync(kv: SyncKvStorage, tenant: string, reports: readonly EndedReport[], nowMs: number): number {
  let done = 0;
  for (const report of reports) {
    const key = endingKey(tenant, report.requestId);
    const ending = kv.get<Ending>(key);
    const removal = ending?.removals.find((one) => one.member === report.member && one.at === report.at);
    if (ending === undefined || removal === undefined) continue;
    if (report.outcome === "missing" && nowMs - ending.entryAt <= STALE_AFTER_MS) continue;
    const removals = ending.removals.filter((one) => one !== removal);
    if (removals.length === 0) kv.delete(key);
    else kv.put(key, { ...ending, removals } satisfies Ending);
    done += 1;
    if (report.outcome === "withdrawn" || report.outcome === "already_withdrawn") {
      auditPutSync(kv, tenant, { actor: { kind: "system" }, action: "approval.superseded",
        subject: { taskId: ending.taskId, requestId: report.requestId, actionId: report.requestId,
          memberId: report.member },
        outcome: "superseded", reason: "member_removed" }, "approval.superseded");
    }
  }
  return done;
}

/// A report of what the sweep's tasks found, checked field by field, or null.
function endedOf(body: Record<string, unknown>): EndedReport[] | null {
  const { reports } = body;
  if (!Array.isArray(reports) || reports.length > ENDING_PAGE * MAX_REMOVALS) return null;
  const checked: EndedReport[] = [];
  for (const report of reports) {
    if (!isRecord(report) || !isId(report.requestId, MAX_REQUEST_ID) || !isId(report.member, MAX_ASKER) ||
        !isInstant(report.at) || !(WITHDRAW_OUTCOMES as readonly unknown[]).includes(report.outcome)) {
      return null;
    }
    checked.push({ requestId: report.requestId, member: report.member, at: report.at,
      outcome: report.outcome as WithdrawOutcome });
  }
  return checked;
}

/// A report's move past the page its step read: undefined when it carries none, null when it names something no page
/// gives.
function turnOf(body: Record<string, unknown>): Turn | null | undefined {
  const { turn } = body;
  if (turn === undefined) return undefined;
  if (!isRecord(turn) || !(turn.from === null || isId(turn.from, MAX_REQUEST_ID)) || !isId(turn.to, MAX_REQUEST_ID)) {
    return null;
  }
  return { from: turn.from, to: turn.to };
}

/// Moves the sweep's place to the last request of the page a step read, only while the place is still where that page
/// was read from: a slow step's report never sends the place back over pages read after it, and two steps that read the
/// same page move it once.
function moveTurnSync(kv: SyncKvStorage, tenant: string, turn: Turn): void {
  const at = kv.get<TurnState>(turnKey(tenant))?.after ?? null;
  if (at === turn.from) kv.put(turnKey(tenant), { after: turn.to } satisfies TurnState);
}

/// Up to `ENDING_PAGE + 1` requests of the outbox in the sweep's round: those after `after` in key order, then from the
/// start up to `after` itself, so every request comes round once a round whatever becomes of the ones before it. The
/// second listing stops at the first key the first one took, so no request is read twice and the storage's own key order
/// decides where the round ends.
function endingRound(kv: SyncKvStorage, tenant: string, after: string | null): [string, Ending][] {
  const prefix = endingPrefix(tenant);
  const want = ENDING_PAGE + 1;
  const round = [...kv.list<Ending>({ prefix, limit: want,
    ...(after !== null ? { startAfter: endingKey(tenant, after) } : {}) })];
  if (after === null || round.length === want) return round;
  const taken = new Set(round.map(([key]) => key));
  for (const [key, ending] of kv.list<Ending>({ prefix, limit: want - round.length })) {
    if (taken.has(key)) break;
    round.push([key, ending]);
  }
  return round;
}

/// What `/approvals/asked` was told of who asks, or null when it names something no ask names.
function askingOf(body: Record<string, unknown>): Asking | null {
  const { member, routineId } = body;
  if ((member !== undefined && !isId(member, MAX_ASKER)) || (routineId !== undefined && !isId(routineId, MAX_ASKER))) {
    return null;
  }
  return { ...(member !== undefined ? { member } : {}), ...(routineId !== undefined ? { routineId } : {}) };
}

/// Forgets one entry wherever it is kept.
function dropSync(kv: SyncKvStorage, tenant: string, requestId: string, entry: Entry): void {
  kv.delete(entryKey(tenant, requestId));
  kv.delete(`${openPrefix(tenant)}${requestId}`);
  if (entry.askedAt !== undefined) kv.delete(doneKey(tenant, entry.askedAt, requestId));
}

/// Applies what reading tasks showed. A request found in a task is where the lookup says it is from then on, open or
/// settled as the task said; a settled entry never goes back to open for the same task, since a request never does
/// (a report that says open may simply be older than the one that said settled). A request its task does not hold is
/// forgotten once it cannot be opening any more (the module note).
export function learnSync(kv: SyncKvStorage, tenant: string, learned: Learned, nowMs: number): void {
  for (const item of learned.found) {
    const entry = kv.get<Entry>(entryKey(tenant, item.requestId));
    if (item.open) {
      if (entry?.taskId === item.taskId) continue;
      if (entry !== undefined) dropSync(kv, tenant, item.requestId, entry);
      openSync(kv, tenant, item.requestId, item.taskId, nowMs);
      continue;
    }
    if (entry?.settled && entry.taskId === item.taskId && entry.askedAt === item.askedAt) continue;
    if (entry !== undefined) dropSync(kv, tenant, item.requestId, entry);
    kv.put(entryKey(tenant, item.requestId),
      { taskId: item.taskId, at: entry?.at ?? nowMs, askedAt: item.askedAt, settled: true } satisfies Entry);
    kv.put(doneKey(tenant, item.askedAt, item.requestId),
      { requestId: item.requestId, taskId: item.taskId, askedAt: item.askedAt } satisfies SettledEntry);
  }
  for (const item of learned.missing) {
    const entry = kv.get<Entry>(entryKey(tenant, item.requestId));
    // Only the task the entry names can say its request is not there.
    if (entry === undefined || entry.taskId !== item.taskId) continue;
    if (!entry.settled && nowMs - entry.at <= STALE_AFTER_MS) continue;
    dropSync(kv, tenant, item.requestId, entry);
  }
}

function isFound(value: unknown): value is Learned["found"][number] {
  return isLocated(value) && isInstant((value as Record<string, unknown>).askedAt) &&
    typeof (value as Record<string, unknown>).open === "boolean";
}

/// What a report carries, checked and copied field by field, or null.
function learnedOf(body: Record<string, unknown>): Learned | null {
  const { found, missing } = body;
  if (!Array.isArray(found) || !Array.isArray(missing) || found.length + missing.length > MAX_LEARNED ||
      !found.every(isFound) || !missing.every(isLocated)) {
    return null;
  }
  return {
    found: found.map(({ requestId, taskId, askedAt, open }) => ({ requestId, taskId, askedAt, open })),
    missing: missing.map(({ requestId, taskId }) => ({ requestId, taskId })),
  };
}

/// `/approvals/*` on a TenantObject, all but the backfill's step (`stepBackfill`, which reads tasks):
/// - `GET /approvals/open?tenant=` answers `{ ready, open, ending }`: every entry that may still be open, of a task in
///   the index, and whether a removal's outbox holds any request (item 373), so a read knows to sweep it first.
/// - `GET /approvals/settled?tenant=&limit=&after=` answers `{ ready, settled, next }`: the newest `limit` settled entries
///   of tasks in the index after the key `after`, newest asked first, and the key to go on from, or null at the end.
/// - `GET /approvals/where?tenant=&request=` answers `{ ready, taskId }`: the task that holds the request, or null when
///   there is no entry or its task is not in the index.
/// - `GET /approvals/ending?tenant=` answers `{ ending, more, from }`: the next `ENDING_PAGE` requests of the outbox in
///   the sweep's round (`endingRound`), whether it holds more, and the place the page was read from; with `&request=`,
///   `{ ending }`: that request's record, or null.
/// - `POST /approvals/asked` with `{ tenant, requestId, taskId, member?, routineId? }`: the entry of a request about to
///   open, with who asks (`askerOf`), answering `{ indexed, created, asker }`, the asker the entry holds. Refused 409,
///   writing nothing (item 373): `member_off` when the asker is a team member off the team, and `routine_gone` when
///   `routineId` names a routine the shop no longer has.
/// - `POST /approvals/learned` with `{ tenant, found, missing }`: what a read found (`learnSync`).
/// - `POST /approvals/ended` with `{ tenant, reports, turn? }`: what the sweep's tasks found (`endedSync`), and the
///   step's move past the page it read (`moveTurnSync`), in one transaction.
export async function approvalIndexRoute(storage: DurableObjectStorage, request: Request, url: URL,
  askerOf: AskerOf): Promise<Response> {
  const route = `${request.method} ${url.pathname}`;
  const kv = storage.kv;
  if (request.method === "GET") {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!isValidTenant(tenant)) return json({ error: "invalid_request" }, 400);
    if (route === "GET /approvals/open") {
      const indexed = indexedSync(storage, tenant);
      const prefix = openPrefix(tenant);
      const open: Located[] = [];
      for (const [key, taskId] of kv.list<string>({ prefix })) {
        if (indexed.has(taskId)) open.push({ requestId: key.slice(prefix.length), taskId });
      }
      const ending = [...kv.list({ prefix: endingPrefix(tenant), limit: 1 })].length > 0;
      return json({ ready: readySync(kv, tenant), open, ending });
    }
    if (route === "GET /approvals/ending") {
      const requestId = url.searchParams.get("request");
      if (requestId !== null) {
        if (!isId(requestId, MAX_REQUEST_ID)) return json({ error: "invalid_request" }, 400);
        return json({ ending: kv.get<Ending>(endingKey(tenant, requestId)) ?? null });
      }
      const prefix = endingPrefix(tenant);
      const from = kv.get<TurnState>(turnKey(tenant))?.after ?? null;
      const page = endingRound(kv, tenant, from);
      return json({
        ending: page.slice(0, ENDING_PAGE).map(([key, ending]) => ({ ...ending, requestId: key.slice(prefix.length) })),
        more: page.length > ENDING_PAGE,
        from,
      });
    }
    if (route === "GET /approvals/settled") {
      const rawLimit = url.searchParams.get("limit") ?? "";
      const limit = /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : Number.NaN;
      const after = url.searchParams.get("after");
      const prefix = donePrefix(tenant);
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SETTLED ||
          (after !== null && (!after.startsWith(prefix) || after.length > prefix.length + 17 + MAX_REQUEST_ID))) {
        return json({ error: "invalid_request" }, 400);
      }
      const indexed = indexedSync(storage, tenant);
      const settled: SettledEntry[] = [];
      let taken: string | null = null;
      let next: string | null = null;
      for (const [key, entry] of kv.list<SettledEntry>({ prefix, ...(after !== null ? { startAfter: after } : {}) })) {
        if (settled.length === limit) {
          // There is more: the next listing goes on after the last key this one took.
          next = taken;
          break;
        }
        if (!indexed.has(entry.taskId)) continue;
        settled.push(entry);
        taken = key;
      }
      return json({ ready: readySync(kv, tenant), settled, next });
    }
    if (route === "GET /approvals/where") {
      const requestId = url.searchParams.get("request") ?? "";
      if (!isId(requestId, MAX_REQUEST_ID)) return json({ error: "invalid_request" }, 400);
      const entry = kv.get<Entry>(entryKey(tenant, requestId));
      const taskId = entry !== undefined && indexedSync(storage, tenant).has(entry.taskId) ? entry.taskId : null;
      return json({ ready: readySync(kv, tenant), taskId });
    }
    return json({ error: "not_found" }, 404);
  }
  if (request.headers.get("x-approvals") !== "1") return json({ error: "forbidden" }, 403);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !isValidTenant(body.tenant)) return json({ error: "invalid_request" }, 400);
  const tenant = body.tenant;
  if (route === "POST /approvals/asked") {
    const asking = askingOf(body);
    if (!isLocated(body) || asking === null) return json({ error: "invalid_request" }, 400);
    const { requestId, taskId } = body;
    const written = storage.transactionSync(() => {
      // In the transaction that writes the entry, so a removal is either before it, and this ask is refused, or after
      // it, and the removal's outbox names it (`endAsksOnRemovalSync`); and so is a routine's deletion. A retry is
      // checked again, since the member may have been removed, or the routine deleted, since its first try.
      const asked = askerOf(kv, tenant, asking);
      if ("refused" in asked) return asked;
      // Ids are minted fresh for each request, so an entry already there can only be this one's, and it is kept.
      const entry = kv.get<Entry>(entryKey(tenant, requestId));
      if (entry === undefined) openSync(kv, tenant, requestId, taskId, Date.now(), asked.asker);
      // `created` tells a caller that counts new requests (a push) not to count a retry again. `asker` is the one the
      // entry holds, which the task binds to the request (task-object.ts `askedBy`), so the task and the outbox agree
      // on whose ask it is. An entry with no asker recorded binds the one resolved now.
      return { created: entry === undefined, asker: entry?.asker !== undefined ? entry.asker : asked.asker };
    });
    if ("refused" in written) return json({ error: written.refused }, 409);
    return json({ indexed: true, ...written });
  }
  if (route === "POST /approvals/ended") {
    const reports = endedOf(body);
    const turn = turnOf(body);
    if (!reports || turn === null) return json({ error: "invalid_request" }, 400);
    return json({ done: storage.transactionSync(() => {
      const done = endedSync(kv, tenant, reports, Date.now());
      if (turn !== undefined) moveTurnSync(kv, tenant, turn);
      return done;
    }) });
  }
  if (route === "POST /approvals/learned") {
    const learned = learnedOf(body);
    if (!learned) return json({ error: "invalid_request" }, 400);
    storage.transactionSync(() => learnSync(kv, tenant, learned, Date.now()));
    return json({ learned: learned.found.length + learned.missing.length });
  }
  return json({ error: "not_found" }, 404);
}

/// Every request a task holds that the tenant may read, with where each stands (`GET /requests`, task-object.ts): null
/// when the task is not the tenant's or never came to exist, undefined when it cannot be read.
async function taskRequests(env: Pick<TenantDataEnv, "TASK">, tenant: string, taskId: string):
  Promise<{ record: ApprovalRecord; standing: Standing }[] | null | undefined> {
  try {
    const response = await env.TASK.get(env.TASK.idFromName(taskId)).fetch(new Request("https://task/requests",
      { headers: { "x-tenant": tenant } }));
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    return ((await response.json()) as { requests: { record: ApprovalRecord; standing: Standing }[] }).requests;
  } catch {
    return undefined;
  }
}

/// One step of the backfill for `tenant`: the next `BACKFILL_TASKS` tasks of its index from where the last step stopped,
/// each read with only the tenant, every request in them entered, and the place moved past the tasks read. A task that
/// cannot be read ends the step there, so the next step starts with it: nothing is skipped. A task of another tenant
/// planted in the index, or one the create route indexed and never made, answers 404 and holds nothing of this tenant's.
///
/// The reads are awaited first and everything is written in one transaction after, and only if the place is still the
/// one this step started from: a step cut off before its end writes nothing, a step that overlaps another writes nothing
/// twice, and a deletion that ran meanwhile (which removes the place) is never undone by entries written after it.
export async function stepBackfill(storage: DurableObjectStorage, env: Pick<TenantDataEnv, "TASK">, tenant: string):
  Promise<{ ready: boolean }> {
  const kv = storage.kv;
  if (readySync(kv, tenant)) return { ready: true };
  const begun = kv.get<BackfillState>(stateKey(tenant));
  const from = begun !== undefined && "next" in begun ? begun.next : 0;
  if (begun === undefined) kv.put(stateKey(tenant), { next: 0 } satisfies BackfillState);
  const tasks = (kv.get<string[]>(indexKey(tenant)) ?? []).slice(from, from + BACKFILL_TASKS);
  const learned: Learned = { found: [], missing: [] };
  let read = 0;
  for (const taskId of tasks) {
    const requests = await taskRequests(env, tenant, taskId);
    if (requests === undefined) break;
    for (const { record, standing } of requests ?? []) {
      learned.found.push({ requestId: record.request.id, taskId, askedAt: record.request.createdAt,
        open: standing.state === "open" });
    }
    read += 1;
  }
  return storage.transactionSync(() => {
    const now = kv.get<BackfillState>(stateKey(tenant));
    if (now === undefined || !("next" in now) || now.next !== from) return { ready: readySync(kv, tenant) };
    learnSync(kv, tenant, learned, Date.now());
    const next = from + read;
    const done = next >= (kv.get<string[]>(indexKey(tenant)) ?? []).length;
    kv.put(stateKey(tenant), done ? { ready: true, at: new Date().toISOString() } : { next } satisfies BackfillState);
    return { ready: done };
  });
}

/// For the task index's write (tenant-object.ts, `indexTask`): the state to store with a shop's first task. A shop whose
/// index was empty when this change came holds no request from before it, and every request opened since has its entry,
/// so its lookup is complete from the start and needs no backfill. Answers nothing to store when the shop already had
/// tasks or a state.
export function readyOnFirstTask(kv: SyncKvStorage, tenant: string, indexBefore: readonly string[]):
  Record<string, BackfillState> {
  if (indexBefore.length > 0 || kv.get(stateKey(tenant)) !== undefined) return {};
  return { [stateKey(tenant)]: { ready: true, at: new Date().toISOString() } };
}

/// Forgets the shop's whole lookup and its backfill's place, for the tenant deletion (tenant-object.ts, `tenantWipe`).
/// The keys are listed whole before any is deleted, so no listing runs over rows being deleted under it.
export function wipeApprovalIndex(storage: DurableObjectStorage, tenant: string): void {
  forgetIndexed(storage, tenant);
  const kv = storage.kv;
  storage.transactionSync(() => {
    const doomed = [entryPrefix(tenant), openPrefix(tenant), donePrefix(tenant), endingPrefix(tenant)]
      .flatMap((prefix) => [...kv.list({ prefix })].map(([key]) => key));
    for (const key of doomed) kv.delete(key);
    kv.delete(stateKey(tenant));
    kv.delete(turnKey(tenant));
  });
}

// ---------------------------------------------------------------------------
// The callers' side: the task object writes entries, the Worker reads them.
// ---------------------------------------------------------------------------

const approvalsHeaders = { "content-type": "application/json", "x-approvals": "1" };

/// The task object's write before a request opens (task-object.ts `openingInLookup`), with who asks: `indexed` once the
/// entry is stored, with the asker the entry holds (`AskIndexed`), `member_off` when the asker is a team member off the
/// team and `routine_gone` when the routine that claimed it is gone, which store nothing and open nothing (item 373),
/// and `unavailable` when the lookup cannot be written. A
/// request with no tenant is in no shop's index, so no shop's approvals list it, no removal's outbox can name it and
/// there is no lookup to write; it answers `indexed` with no asker.
export async function indexAsk(env: Pick<TenantDataEnv, "TENANT">, tenant: string, requestId: string, taskId: string,
  asking: Asking): Promise<AskIndexed> {
  if (tenant === "") return { state: "indexed" };
  try {
    const response = await tenantCall(env, tenant, "/approvals/asked", { method: "POST", headers: approvalsHeaders,
      body: JSON.stringify({ tenant, requestId, taskId, ...asking }) });
    if (response.status === 409) {
      const refused = (await response.json().catch(() => null)) as { error?: unknown } | null;
      return { state: refused?.error === "member_off" || refused?.error === "routine_gone" ? refused.error
        : "unavailable" };
    }
    if (!response.ok) {
      await response.body?.cancel();
      return { state: "unavailable" };
    }
    // The entry is stored once the lookup answered ok, whatever its body says: an asker it does not name, or names in
    // a shape no entry holds, is left out, and the task then checks who asked as it did before askers were bound.
    const { asker } = ((await response.json().catch(() => null)) ?? {}) as { asker?: unknown };
    return asker === null || isId(asker, MAX_ASKER) ? { state: "indexed", asker } : { state: "indexed" };
  } catch {
    return { state: "unavailable" };
  }
}

/// `indexAsk` for a request no team member asks: true once the entry is stored.
export async function indexRequest(env: Pick<TenantDataEnv, "TENANT">, tenant: string, requestId: string,
  taskId: string): Promise<boolean> {
  return (await indexAsk(env, tenant, requestId, taskId, {})).state === "indexed";
}

async function readLookup<T>(env: Pick<TenantDataEnv, "TENANT">, tenant: string, path: string):
  Promise<T | undefined> {
  try {
    const response = await tenantCall(env, tenant, path);
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    return (await response.json()) as T;
  } catch {
    return undefined;
  }
}

/// The entries that may still be open, and whether a removal's outbox waits, or undefined when the lookup cannot be read.
export function openEntries(env: Pick<TenantDataEnv, "TENANT">, tenant: string):
  Promise<{ ready: boolean; open: Located[]; ending?: boolean } | undefined> {
  return readLookup(env, tenant, `/approvals/open?tenant=${encodeURIComponent(tenant)}`);
}

/// The next `ENDING_PAGE` requests of the removals' outbox in the sweep's round, with the place they were read from, or
/// undefined when it cannot be read.
export function endingPage(env: Pick<TenantDataEnv, "TENANT">, tenant: string):
  Promise<{ ending: EndingItem[]; more: boolean; from: string | null } | undefined> {
  return readLookup(env, tenant, `/approvals/ending?tenant=${encodeURIComponent(tenant)}`);
}

/// The removals that end one request, an empty list when the outbox does not hold it, or undefined when it cannot be
/// read (task-object.ts `removalsFor`).
export async function removalsEnding(env: Pick<TenantDataEnv, "TENANT">, tenant: string, requestId: string):
  Promise<Removal[] | undefined> {
  const read = await readLookup<{ ending: Ending | null }>(env, tenant,
    `/approvals/ending?tenant=${encodeURIComponent(tenant)}&request=${encodeURIComponent(requestId)}`);
  return read === undefined ? undefined : (read.ending?.removals ?? []);
}

/// Tells the lookup what the sweep's tasks found (`endedSync`) and moves its place past the page the step read
/// (`moveTurnSync`). Whether it took the report: one it did not take is found again by the next sweep, whose tasks answer
/// the same for what they already withdrew, and the place stays where it was, so the next step reads the same page.
export async function reportEnded(env: Pick<TenantDataEnv, "TENANT">, tenant: string,
  reports: readonly EndedReport[], turn: Turn): Promise<boolean> {
  try {
    const response = await tenantCall(env, tenant, "/approvals/ended",
      { method: "POST", headers: approvalsHeaders, body: JSON.stringify({ tenant, reports, turn }) });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

/// The newest `limit` settled entries after `after`, or undefined when the lookup cannot be read.
export function settledEntries(env: Pick<TenantDataEnv, "TENANT">, tenant: string, limit: number,
  after: string | null): Promise<{ ready: boolean; settled: SettledEntry[]; next: string | null } | undefined> {
  const query = `tenant=${encodeURIComponent(tenant)}&limit=${limit}${after !== null
    ? `&after=${encodeURIComponent(after)}` : ""}`;
  return readLookup(env, tenant, `/approvals/settled?${query}`);
}

/// The task the lookup says holds the request, or undefined when the lookup cannot be read.
export function whereIs(env: Pick<TenantDataEnv, "TENANT">, tenant: string, requestId: string):
  Promise<{ ready: boolean; taskId: string | null } | undefined> {
  return readLookup(env, tenant,
    `/approvals/where?tenant=${encodeURIComponent(tenant)}&request=${encodeURIComponent(requestId)}`);
}

/// Tells the lookup what a read found. Nothing waits on it: the read has already answered from the tasks, and an entry
/// the report did not reach is read again by the next read, which reports it again.
export async function reportLearned(env: Pick<TenantDataEnv, "TENANT">, tenant: string, learned: Learned):
  Promise<void> {
  const chunks: Learned[] = [];
  for (let i = 0; i < learned.found.length; i += MAX_LEARNED) {
    chunks.push({ found: learned.found.slice(i, i + MAX_LEARNED), missing: [] });
  }
  for (let i = 0; i < learned.missing.length; i += MAX_LEARNED) {
    chunks.push({ found: [], missing: learned.missing.slice(i, i + MAX_LEARNED) });
  }
  for (const chunk of chunks) {
    try {
      const response = await tenantCall(env, tenant, "/approvals/learned",
        { method: "POST", headers: approvalsHeaders, body: JSON.stringify({ tenant, ...chunk }) });
      await response.body?.cancel();
    } catch {
      return;
    }
  }
}

/// Tells the lookup that `taskId` no longer holds `requestIds`, because the retention prune removed them from it
/// (task-object.ts, `pruneExpired`). Each goes as a `missing` entry, the way a read reports a request its task does not
/// hold, so the same rule decides: only the task an entry names can clear it, and an entry is never cleared while its
/// request could still be opening. Unlike a read's report, the prune waits on this one: the task keeps the ids the lookup
/// did not take and sends them again with its next prune, since no read may ever come back for an old settled entry.
/// Whether the lookup took every one.
export async function reportGone(env: Pick<TenantDataEnv, "TENANT">, tenant: string, taskId: string,
  requestIds: readonly string[]): Promise<boolean> {
  for (let i = 0; i < requestIds.length; i += MAX_LEARNED) {
    const missing = requestIds.slice(i, i + MAX_LEARNED).map((requestId) => ({ requestId, taskId }));
    try {
      const response = await tenantCall(env, tenant, "/approvals/learned",
        { method: "POST", headers: approvalsHeaders, body: JSON.stringify({ tenant, found: [], missing }) });
      await response.body?.cancel();
      if (!response.ok) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/// Whether the lookup would take `requestId` in a report: what the task object notes after a prune is only ever an id
/// the lookup takes, so one it would refuse can never hold the note up.
export const isReportableRequestId = (requestId: unknown): requestId is string => isId(requestId, MAX_REQUEST_ID);

/// Runs one step of the shop's backfill (`stepBackfill`). Nothing waits on it either: the read that runs it answers by
/// walking the index, and the next read runs the next step.
export async function runBackfillStep(env: Pick<TenantDataEnv, "TENANT">, tenant: string): Promise<void> {
  try {
    const response = await tenantCall(env, tenant, "/approvals/backfill",
      { method: "POST", headers: approvalsHeaders, body: JSON.stringify({ tenant }) });
    await response.body?.cancel();
  } catch {
    // The walk answers this read whatever became of the step.
  }
}
