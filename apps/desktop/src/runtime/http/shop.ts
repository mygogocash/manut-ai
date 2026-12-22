// One read of a shop from apps/api, for the connected runtime: its tasks with their exact actions, what waits for the
// owner, its schedules, and its inbound attention items. docs/runtime-adapter.md maps each to the screens.
//
// - Tasks come from the task list, `GET /v1/tasks`, newest first, a page at a time (`readTaskList`): the newest
//   `LISTED_TASKS` of them, each with its document, its exact actions, its runs, its newest draft and the entries of its
//   log the screens read. Before the list the runtime read every task with its whole log from `GET /v1/tenant/export` once
//   a minute, which grew without bound; it reads the export no more. The screens keep the tasks oldest first, as the
//   export listed them, so every list they sort shows ties as it did.
// - What waits for the owner comes from `GET /v1/approvals?state=open`: approval-core's own records, read with its own
//   decoders (approvals.ts). These, and nothing in the task list, are the asks: every one of them is decided through
//   approval-core, and an action no request decides is not the owner's to answer here.
// - Schedules come from `GET /v1/schedules`, attention items from `GET /v1/inbound/attention`. With the API's inbound
//   flag off, attention answers 403 `feature_disabled`, which reads as "no feed", not as a failure.
//
// A shop the person owns (docs/several-shops.md) is read with its own owner session: its tasks, its schedules and its
// attention items on those same routes, which the API answers an owner session on as the export carried them (the
// attention items whatever the inbound flag), and its team with its routines, and the first-week questions Buddy has still to ask
// the owner, from `GET /v1/routines` (`decodeWork`). The
// team's routines run on clocks in the same schedule object, so a schedule that is one of those clocks (it names its
// `routineId`) is left out of the schedules: the routine says it.
//
// Decoding never throws. A record keeps the API's whole object in `raw`, so a field this app does not know yet is
// still there for a later slice; a state, an operation or an event kind it does not know is kept as written; and an
// entry it cannot read at all (no id) goes to `unreadable` instead of vanishing.
import type { ShopRow } from "../../lib/protocol";
import { decodeApprovals, type ShopApproval } from "./approvals";
import type { ApiSession, Answer } from "./session";
import { isObj } from "../../lib/guards";
import { CREATE_ID, RECENT_RUNS_LIMIT, RUN_STATUSES, type RoutinePausedReason, type RunProgress, type RunStatus } from "../routines";

/** One member's run of a task (an attempt, apps/api task-object.ts), as the task's export keeps it. */
export interface ShopAttempt {
  id: string;
  /** who ran it, as the API names its executor: a member of the team (`nam`, `pim`, `ton`) for a worker's job */
  executor: string;
  /** `active` while it may still act, `done` once it ended whatever the outcome, as the API wrote it */
  status: string;
  /** how it ended: `done`, `failed`, `cancelled`, `awaiting_owner`, or "" when the API kept none */
  outcome: string;
  /** why it failed or was cancelled, as the API's code, or "" */
  reason: string;
  /** ms: when the task's log noted its claim, or null when the log no longer holds it */
  claimedAt: number | null;
  /** ms: when it ended, or null while it runs and for a record from before the API kept it */
  finishedAt: number | null;
  /** ms: the most it may run to, and when it must report again by; an active attempt past either can no longer act */
  deadline: number | null;
  leaseUntil: number | null;
  /** the member it passed its job to, by the newest handoff note it reported, or null */
  handedTo: string | null;
  /** what its model calls cost in whole satang, added over its spend reports; null when none said a cost */
  costSatang: number | null;
  /** the tokens its spend reports counted, or null when none did */
  tokens: number | null;
  /** the model its last spend report named, or "" */
  model: string;
  /** ms: when the owner chose Skip for this failed run (item 237o2), or null when nobody did; an API from before it never says */
  skippedAt: number | null;
}

/** What a member wrote on a task for the owner to read (a worker's draft): the newest, when there are several. */
export interface ShopDraft {
  member: string;
  /** what it is for, as the API's code: `reply`, `post`, `daily_summary`, or another kept as written */
  job: string;
  text: string;
  /** ms */
  at: number | null;
}

/** The shop's team as `GET /v1/routines` says it: whether Pause everyone holds it, since when, and who is on. */
export interface ShopTeam {
  paused: boolean;
  /** ms, when everyone was paused; null while nobody is */
  since: number | null;
  /** the members on, in the roster's order (`nam`, `pim`, `ton`), then any this build does not know, as written */
  members: string[];
  /** the display names the owner gave members, by member (`nam`, `pim`, `ton`), and none for a member left on the roster's own */
  names: Record<string, string>;
  /** when each member's face last changed, as the API's revision: a face is read again only when its revision moved. A member with
   *  no entry has none. The pictures themselves are never part of a read. */
  faceRevs: Record<string, number>;
  /** true when the API says its pause stops a running job at its next safe point (`jobs: "safe_point"`, item 239). An API
   *  that does not say so is read as one whose pause holds only the routines, so the page never promises more than it does. */
  stopsJobs?: boolean;
  /** each member on the team the owner paused alone, with when it began (ms); absent while nobody is. The API leaves it out
   *  then too, and a read kept before a member could be paused alone has none. */
  pausedMembers?: Record<string, number>;
  /** maximum AI team members the workspace's plan allows, when configured by the API (item 327b); absent when uncapped */
  memberLimit?: number;
}

/** One of the team's routines as `GET /v1/routines` says it, the timing in the API's words (`@manut/routine-rules`). */
export interface TeamRoutine {
  id: string;
  name: string;
  /** `brief`, `draft`, `reply`, `send`, `pay`, `delete`, or another kept as written */
  action: string;
  /** whose job each run starts */
  member: string;
  when: string;
  timeZone: string;
  /** null when the API did not say */
  asksFirst: boolean | null;
  paused: boolean;
  /** why the routine was turned off automatically (item 365: `"member_removed"` when its team member left) */
  pausedReason?: RoutinePausedReason;
  /** optional client idempotency key supplied on creation (`POST /v1/routines` `createId`, #1126) */
  createId?: string;
  /** true when the routine itself is on but held by Pause everyone on the team (item 365) */
  pausedWithEveryone?: boolean;
  /** ms of its next run; null while it, the team or its member is off, or while it waits on an event */
  next: number | null;
  /** the trigger as the API sent it: a member's Schedule tab says a daily, weekly or monthly one in the app's language */
  trigger: unknown;
  /** the owner's night-replies allowance on it (item 237j): its window and when it was granted, in ms; null when none or taken back */
  allowance: { from: string; to: string; timeZone: string; grantedAt: number } | null;
  /** whether the API would take a grant: a reply routine whose trigger is a window crossing midnight. False when it did not say. */
  allowable: boolean;
  /** its newest run as the API listed it (item 237t), null when it has never run, and "unknown" when the API sent none or one this
   *  build cannot read. A read kept from before the field existed has none, which is read as "unknown" too. */
  lastRun?: TeamRun | null | "unknown";
  /** up to the newest `RECENT_RUNS_LIMIT` (10) runs of this routine, newest first (item 365; API keeps 30). Absent on older APIs. */
  recentRuns?: TeamRun[];
  /** whether the owner is offered that allowance now (item 237p): the routine's asks were approved unchanged often enough in a
   *  row. It grants nothing. False when the API did not say, so an older API never shows a card. */
  allowanceOffer: boolean;
}

/** One run of a routine (`RoutineRun` in apps/api/src/routine-store.ts): its status, the instant it was meant for in ms, why as a code,
 *  the job's task once one started, and optional partial delivery progress. */
export interface TeamRun {
  status: RunStatus;
  instant: number;
  reason: string | null;
  taskId: string | null;
  progress?: RunProgress;
}

/** One of Buddy's first-week questions the owner has not answered, as an owner session's `GET /v1/routines` lists it (item 238a,
 *  docs/pilot-api.md, "Shop templates"): its id ("q1") and its words, in the template's own order. An answered question is not
 *  listed, and what the answer became is the team's fact (memory.ts), which this holds none of. */
export interface ShopQuestion {
  id: string;
  text: string;
}

/** The tasks older than the newest `LISTED_TASKS` that Show older has read, kept in memory only (older.ts). */
export interface OlderTasks {
  /** oldest first, as `tasks` are. None of them is in `tasks`, and none lies between them and `tasks`: they are the tasks
   *  right after the newest read, as far as the pages read reach. */
  tasks: ShopTask[];
  /** The cursor the next page is read from (the id of the last task the list looked at), or null when the list has none
   *  left. */
  next: string | null;
}

/** What an owner's session reads of a shop beyond what waits there (docs/several-shops.md): its tasks from the task list,
 *  its schedules and attention items, its team and routines, and the first-week questions Buddy has still to ask. */
export interface ShopWork {
  tasks: ShopTask[];
  /** The cursor the read of `tasks` stopped at, when the shop has older tasks than it holds; absent when the list ended
   *  within them (and for a kept read, which has no cursor). Show older reads from here (older.ts). */
  more?: string;
  /** What Show older has read since, kept in memory and never in the kept read; absent until it has read a page. */
  older?: OlderTasks;
  schedules: ShopSchedule[];
  attention: Attention[];
  team: ShopTeam;
  routines: TeamRoutine[];
  /** Buddy's questions not answered yet, in the order the API listed them. Never kept for offline (cache.ts): none has a
   *  deadline, nothing offline could answer one, and a kept one would be asked again after it was answered elsewhere. */
  questions: ShopQuestion[];
}

/** The members of the team in the order the app lists them (`@manut/member-grants`' roster, past Buddy, who leads). */
export const ROSTER_ORDER = ["nam", "pim", "ton"] as const;

export interface ShopAction {
  id: string;
  taskId: string;
  /** what would happen: `line.message.push`, `linear.issue.create`, or a kind this app does not know yet */
  operationType: string;
  targetResourceId: string;
  recipients: string[];
  payload: Record<string, unknown>;
  /** `proposed` waits for the owner; the others say how it settled */
  state: string;
  proposedAt: number | null;
  expiresAt: number | null;
  /** ms, when it was approved, and who approved it as the API names them (`owner-link`, `owner-session`, an owner account's
   *  `owner-…` id or a helper's id); null and "" before it was */
  approvedAt: number | null;
  approvedBy: string;
  /** ms, when it was handed to its provider to send, or null */
  dispatchedAt: number | null;
  raw: unknown;
}

export interface ShopTask {
  id: string;
  title: string;
  objective: string;
  /** the API's state name (`running`, `waitingForAuthorization`, …), kept as written */
  state: string;
  /** ms; when the task's log says it was created, if the log still holds that entry */
  createdAt: number | null;
  updatedAt: number | null;
  /** the task document's revision, which rises on every committed write, so a change of its words (the objective) that moves no
   *  time still differs; absent or null when the API did not give one */
  rev?: number | null;
  actions: ShopAction[];
  /** each member's run of it, in the order they were claimed; none for a task no member ran */
  attempts: ShopAttempt[];
  /** the newest draft a member wrote on it, or null */
  draft: ShopDraft | null;
  raw: unknown;
}

export interface ShopSchedule {
  id: string;
  name: string;
  prompt: string;
  hour: number | null;
  minute: number | null;
  /** 1 is Sunday and 7 is Saturday, as the API counts */
  weekdays: number[];
  timeZone: string;
  enabled: boolean;
  revision: number | null;
  /** ms of its next run, or null when it has none */
  nextFire: number | null;
  createdAt: number | null;
  raw: unknown;
}

export interface Attention {
  id: string;
  connectionId: string;
  /** `linear.issue.update` and the like: the item says something changed and where, never what it says */
  eventType: string;
  issueId: string;
  receivedAt: number | null;
  raw: unknown;
}

/** One of the person's shops in a read (docs/several-shops.md): who it is, the role the person acts as there (the one its
 *  session holds, which is what the API decides with), and what waits there, read with that shop's own session. */
export interface ShopPart {
  shop: ShopRow;
  approvals: ShopApproval[];
  /** what the person's owner session reads there beyond the asks; absent for a shop they help at, which shows its asks
   *  only (what a helper sees is the owner's call) */
  work?: ShopWork;
}

export interface ShopSnapshot {
  tasks: ShopTask[];
  /** As `ShopWork`'s: the cursor the read of `tasks` stopped at, and the older tasks Show older has read. For the viewed shop
   *  they are its work's; for the signed-in tenant, whose read this is whole, they are its own. */
  more?: string;
  older?: OlderTasks;
  /** approval-core's requests still waiting for an answer, as the API listed them */
  approvals: ShopApproval[];
  schedules: ShopSchedule[];
  attention: Attention[];
  /** the API's inbound flag is off, so it keeps no attention items */
  attentionOff: boolean;
  /** entries the API sent that this app could not read, kept as they came */
  unreadable: unknown[];
  /** ms, when this read finished */
  readAt: number;
  /** Several shops: every shop the person is in, the ones they own first, each with what waits there. Absent when they are
   *  in none: the read is then the signed-in tenant's own, as it was before shops. */
  shops?: ShopPart[];
  /** The shop being viewed, one of `shops`: `approvals` are its own, and so are the tasks, schedules and attention items
   *  when the person owns it (its `work`). A shop they help at shows its asks only, so those are empty. */
  viewing?: string;
  /** The viewed shop's team and routines, when the person owns it; absent for the signed-in tenant and a helper's shop,
   *  whose team the app shows as Buddy alone. */
  team?: ShopTeam;
  routines?: TeamRoutine[];
}

export type ReadFailure = "signed_out" | "offline" | "unavailable";
export type ShopRead = { ok: true; snapshot: ShopSnapshot } | { ok: false; failure: ReadFailure };

type Obj = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const id = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const ms = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
};
const int = (v: unknown, lo: number, hi: number): number | null => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : null);

function decodeAction(v: unknown, taskId: string, unreadable: unknown[]): ShopAction | null {
  const actionId = isObj(v) ? id(v.id) : null;
  if (!isObj(v) || !actionId) {
    unreadable.push(v);
    return null;
  }
  return {
    id: actionId,
    taskId,
    operationType: str(v.operationType),
    targetResourceId: str(v.targetResourceId),
    recipients: list(v.recipients).filter((r): r is string => typeof r === "string"),
    payload: isObj(v.payload) ? v.payload : {},
    state: str(v.state),
    proposedAt: ms(v.proposedAt),
    expiresAt: ms(v.expiresAt),
    approvedAt: isObj(v.approval) ? ms(v.approval.at) : null,
    approvedBy: isObj(v.approval) ? str(v.approval.by) : "",
    dispatchedAt: isObj(v.dispatch) ? ms(v.dispatch.at) : null,
    raw: v,
  };
}

/** Epoch seconds as ms, as an attempt's times are kept; null for anything else. */
const secMs = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v * 1000 : null);
/** Whole satang, never a float: anything else is no cost at all. */
const satang = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);

/** A task's attempts, in the order the task's log noted their claims (an attempt is kept by a random id, so its claim is
 *  the only order there is), each with what it reported: the newest handoff note it wrote and its spend reports. This is
 *  how apps/api's own jobs list reads a job (workers.ts `jobOf`). An attempt with no id is kept in `unreadable`. */
function decodeAttempts(v: Obj, events: unknown[], unreadable: unknown[]): ShopAttempt[] {
  const claims = new Map<string, { seq: number; at: number | null }>();
  for (const e of events) {
    const claimed = isObj(e) ? /^attempt:claim:(.+)$/.exec(str(e.via))?.[1] : undefined;
    if (isObj(e) && claimed) claims.set(claimed, { seq: typeof e.seq === "number" ? e.seq : Number.MAX_SAFE_INTEGER, at: ms(e.at) });
  }
  const reports = (attemptId: string) => events.filter((e): e is Obj => isObj(e) && e.kind === "agent" && e.attemptId === attemptId && isObj(e.event));
  const attempts: (ShopAttempt & { seq: number })[] = [];
  for (const a of list(v.attempts)) {
    const attemptId = isObj(a) ? id(a.id) : null;
    if (!isObj(a) || !attemptId) {
      unreadable.push(a);
      continue;
    }
    let handedTo: string | null = null;
    let costSatang: number | null = null;
    let tokens: number | null = null;
    let model = "";
    for (const r of reports(attemptId)) {
      const event = r.event as Obj;
      if (event.type === "handoffNote" && id(event.to)) handedTo = event.to as string;
      if (event.type !== "spend") continue;
      const cost = satang(event.costSatang);
      if (cost !== null) costSatang = (costSatang ?? 0) + cost;
      const used = satang(event.tokens);
      if (used !== null) tokens = (tokens ?? 0) + used;
      if (id(event.model)) model = event.model as string;
    }
    const claim = claims.get(attemptId);
    attempts.push({
      id: attemptId,
      executor: str(a.executorId),
      status: str(a.status),
      outcome: str(a.outcome),
      reason: str(a.reason),
      claimedAt: claim?.at ?? null,
      finishedAt: secMs(a.finishedAt),
      deadline: secMs(a.deadline),
      leaseUntil: secMs(a.leaseUntil),
      handedTo,
      costSatang,
      tokens,
      model,
      skippedAt: secMs(a.skippedAt),
      // A claim the log no longer holds was compacted away, which drops the oldest first, so it is older than any kept.
      seq: claim?.seq ?? -1,
    });
  }
  return attempts.sort((x, y) => x.seq - y.seq || (x.deadline ?? 0) - (y.deadline ?? 0)).map(({ seq: _seq, ...attempt }) => attempt);
}

/** The newest draft a member wrote on the task, or null. A draft with no words is none. */
function decodeDraft(v: Obj): ShopDraft | null {
  const drafts = list(v.drafts)
    .filter((d): d is Obj => isObj(d) && typeof d.text === "string" && d.text.trim() !== "")
    .map((d) => ({ member: str(d.member), job: str(d.job), text: d.text as string, at: ms(d.at) }));
  return drafts.sort((a, b) => (a.at ?? 0) - (b.at ?? 0)).at(-1) ?? null;
}

/** One task as the task list gives it (`{ task, events, actions, attempts, drafts, … }`: the shape of an export entry, with
 *  the entries of the log the screens read and its newest draft), as a task. */
function decodeTask(v: unknown, unreadable: unknown[]): ShopTask | null {
  const doc = isObj(v) && isObj(v.task) ? v.task : null;
  const taskId = doc ? id(doc.id) : null;
  if (!isObj(v) || !doc || !taskId) {
    unreadable.push(v);
    return null;
  }
  const events = list(v.events);
  const created = events.find((e) => isObj(e) && e.kind === "created");
  return {
    id: taskId,
    title: str(doc.title),
    objective: str(doc.objective),
    state: str(doc.state),
    createdAt: isObj(created) ? ms(created.at) : null,
    updatedAt: ms(doc.updatedAt),
    ...(int(doc.rev, 0, Number.MAX_SAFE_INTEGER) !== null ? { rev: int(doc.rev, 0, Number.MAX_SAFE_INTEGER) } : {}),
    actions: list(v.actions)
      .map((a) => decodeAction(a, taskId, unreadable))
      .filter((a): a is ShopAction => !!a),
    attempts: decodeAttempts(v, events, unreadable),
    draft: decodeDraft(v),
    raw: v,
  };
}

/** The members on, in the roster's order, then any this build does not know, as the API wrote them. */
function membersOf(v: unknown): string[] {
  const named = [...new Set(list(v).filter((m): m is string => typeof m === "string" && m.length > 0))];
  return [...ROSTER_ORDER.filter((m) => named.includes(m)), ...named.filter((m) => !(ROSTER_ORDER as readonly string[]).includes(m))];
}

/** The names a read lists: only a roster member's, only text, one line of at most 64 characters. A name this build cannot read is
 *  left out, so the member shows under the roster's own. */
export function decodeNames(v: unknown): Record<string, string> {
  if (!isObj(v)) return {};
  const names: Record<string, string> = {};
  for (const member of ROSTER_ORDER) {
    const name = v[member];
    if (typeof name === "string" && name.trim() !== "" && [...name].length <= 64 && !/[\p{Cc}\u2028\u2029]/u.test(name)) names[member] = name;
  }
  return names;
}

/** The face revisions a read lists: only a roster member's, only a whole number above zero. */
function decodeFaceRevs(v: unknown): Record<string, number> {
  if (!isObj(v)) return {};
  const revs: Record<string, number> = {};
  for (const member of ROSTER_ORDER) {
    const rev = v[member];
    if (typeof rev === "number" && Number.isSafeInteger(rev) && rev > 0) revs[member] = rev;
  }
  return revs;
}

/** The members paused alone (`team.pausedMembers`, each a member's id and an ISO time), of the members on, or null when none is.
 *  A member that is not on, or a time that cannot be read, is left out: a pause the app cannot place is never drawn. */
function pausedOf(v: unknown, members: string[]): Record<string, number> | null {
  if (!isObj(v)) return null;
  const paused: Record<string, number> = {};
  for (const m of members) {
    const at = ms(v[m]);
    if (at !== null) paused[m] = at;
  }
  return Object.keys(paused).length > 0 ? paused : null;
}

/** `GET /v1/routines`' team, or null when the answer has none this build can read: a team it cannot read is never shown
 *  as one that is at work. */
export function decodeTeam(json: unknown): ShopTeam | null {
  const team = isObj(json) && isObj(json.team) ? json.team : null;
  if (!team || typeof team.paused !== "boolean") return null;
  const members = membersOf(team.members);
  const pausedMembers = pausedOf(team.pausedMembers, members);
  const memberLimit =
    typeof team.memberLimit === "number" && Number.isSafeInteger(team.memberLimit) && team.memberLimit >= 0
      ? team.memberLimit
      : undefined;
  return { paused: team.paused, since: team.paused ? ms(team.since) : null, members, names: decodeNames(team.names),
    faceRevs: decodeFaceRevs(team.faceRevs),
    ...(team.jobs === "safe_point" ? { stopsJobs: true } : {}), ...(pausedMembers ? { pausedMembers } : {}),
    ...(memberLimit !== undefined ? { memberLimit } : {}) };
}

/** `GET /v1/routines`' routines, in the order the API listed them (the order they were made). One with no id is kept in
 *  `unreadable`. */
export function decodeTeamRoutines(json: unknown, unreadable: unknown[]): TeamRoutine[] {
  const routines: TeamRoutine[] = [];
  for (const v of list(isObj(json) ? json.routines : null)) {
    const routineId = isObj(v) ? id(v.id) : null;
    if (!isObj(v) || !routineId) {
      unreadable.push(v);
      continue;
    }
    const paused = v.paused === true;
    const pausedReason =
      paused && (v.pausedReason === "member_removed" || v.pausedReason === "draft") ? v.pausedReason : undefined;
    const pausedWithEveryone = !paused && v.pausedWithEveryone === true ? true : undefined;
    const createId = typeof v.createId === "string" && CREATE_ID.test(v.createId) ? v.createId : undefined;
    const recentRuns = decodeRecentRuns(v.recentRuns);
    routines.push({
      id: routineId,
      name: str(v.name),
      action: str(v.action),
      member: str(v.member),
      when: str(v.when),
      timeZone: str(v.timeZone),
      asksFirst: typeof v.asksFirst === "boolean" ? v.asksFirst : null,
      paused,
      ...(pausedReason ? { pausedReason } : {}),
      ...(createId ? { createId } : {}),
      ...(pausedWithEveryone ? { pausedWithEveryone } : {}),
      next: ms(v.next),
      trigger: isObj(v.trigger) ? v.trigger : null,
      allowance: decodeAllowance(v.allowance),
      allowable: v.allowable === true,
      lastRun: decodeRun(v.lastRun),
      ...(recentRuns !== undefined ? { recentRuns } : {}),
      allowanceOffer: v.allowanceOffer === true,
    });
  }
  return routines;
}

/** A run's reason and task as the API keeps them: a code, and a task id (`routine-store.ts`'s own checks). */
const RUN_CODE = /^[a-z][a-z0-9_]{0,63}$/;
const RUN_TASK = /^[A-Za-z0-9._:-]{1,256}$/;

/** Partial delivery progress on a run: whole numbers with `0 <= sent <= total` and `total >= 1`. */
function decodeProgress(v: unknown): RunProgress | undefined {
  if (!isObj(v)) return undefined;
  const { sent, total } = v;
  if (typeof sent !== "number" || typeof total !== "number" || !Number.isSafeInteger(sent) || !Number.isSafeInteger(total)) {
    return undefined;
  }
  if (total < 1 || sent < 0 || sent > total) return undefined;
  return { sent, total };
}

/** A routine's last run as the API lists it: null for never, and "unknown" for anything this build cannot read whole, so a run it
 *  cannot read is never shown as one that did not happen. */
export function decodeRun(v: unknown): TeamRun | null | "unknown" {
  if (v === null) return null;
  if (!isObj(v)) return "unknown";
  const status = RUN_STATUSES.find((one) => one === v.status);
  const instant = ms(v.instant);
  if (!status || instant === null) return "unknown";
  const reason = typeof v.reason === "string" && RUN_CODE.test(v.reason) ? v.reason : null;
  const taskId = typeof v.taskId === "string" && RUN_TASK.test(v.taskId) ? v.taskId : null;
  const progress = decodeProgress(v.progress);
  return { status, instant, reason, taskId, ...(progress ? { progress } : {}) };
}

/** Up to `RECENT_RUNS_LIMIT` (10) recent runs as the API lists them, newest first; undefined when the API did not send a list
 *  or sent only entries this build cannot read. */
function decodeRecentRuns(v: unknown): TeamRun[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const runs: TeamRun[] = [];
  for (const item of v) {
    if (runs.length >= RECENT_RUNS_LIMIT) break;
    const decoded = decodeRun(item);
    if (decoded !== null && decoded !== "unknown") runs.push(decoded);
  }
  if (v.length > 0 && runs.length === 0) return undefined;
  return runs;
}

/** A routine's night-replies allowance as the API lists it, or null for none, one taken back, one for a scope this build does not
 *  know, and one it cannot read whole: the page then shows the routine asking first, never an allowance it cannot name the window of. */
function decodeAllowance(v: unknown): TeamRoutine["allowance"] {
  if (!isObj(v) || v.scope !== "order_status_reply") return null;
  const grantedAt = ms(v.grantedAt);
  if (typeof v.from !== "string" || typeof v.to !== "string" || typeof v.timeZone !== "string" || grantedAt === null) return null;
  return { from: v.from, to: v.to, timeZone: v.timeZone, grantedAt };
}

/** The ids the API gives a first-week question (`SHORT_ID` in apps/api routine-store.ts): "q1", "q2", and so on. A question whose id
 *  is anything else is not one this build can answer, since the API would refuse the answer for it. */
const QUESTION_ID = /^[a-z][a-z0-9_-]{0,31}$/;

/** `GET /v1/routines`' questions, in the order the API listed them. One this build cannot read (no id the API could take back, or
 *  no words to ask) is kept in `unreadable`, never asked: a question shown blank, or answered under an id the API would refuse,
 *  would be asked in vain. A list of none, and an answer that has no list (a read from before the API listed them), are no
 *  questions. */
function decodeQuestions(json: unknown, unreadable: unknown[]): ShopQuestion[] {
  const questions: ShopQuestion[] = [];
  for (const v of list(isObj(json) ? json.questions : null)) {
    if (isObj(v) && typeof v.id === "string" && QUESTION_ID.test(v.id) && typeof v.text === "string" && v.text.trim() !== "") questions.push({ id: v.id, text: v.text });
    else unreadable.push(v);
  }
  return questions;
}

/** A schedule that is one of the team's routine clocks: the API's routine setup writes `routineId` on it. */
const isRoutineClock = (v: unknown) => isObj(v) && id(v.routineId) !== null;

/** What an owner's session read of a shop beyond its asks: its tasks from the task list (`readTaskList`), its schedules
 *  (`GET /v1/schedules`, `{ schedules }`) and attention items (`GET /v1/inbound/attention`, `{ items }`), and the team and
 *  routines of `GET /v1/routines`. Null when the routines' answer holds no team this build can read. A routine's clock is
 *  left out of the schedules, since the routine itself is listed. */
export function decodeWork(read: { tasks: readonly unknown[]; more?: string; schedules: unknown; attention: unknown; routines: unknown }, unreadable: unknown[]): ShopWork | null {
  const team = decodeTeam(read.routines);
  if (!team) return null;
  return {
    tasks: decodeTasks(read.tasks, unreadable),
    ...(read.more === undefined ? {} : { more: read.more }),
    schedules: list(isObj(read.schedules) ? read.schedules.schedules : null)
      .filter((v) => !isRoutineClock(v))
      .map((v) => decodeSchedule(v, unreadable))
      .filter((x): x is ShopSchedule => !!x),
    attention: list(isObj(read.attention) ? read.attention.items : null)
      .map((v) => decodeAttention(v, unreadable))
      .filter((x): x is Attention => !!x),
    team,
    routines: decodeTeamRoutines(read.routines, unreadable),
    questions: decodeQuestions(read.routines, unreadable),
  };
}

/** The task list's entries, newest first as it gives them, as tasks oldest first: the order the export listed them in, so
 *  every screen that sorts them shows ties as it did. */
function decodeTasks(entries: readonly unknown[], unreadable: unknown[]): ShopTask[] {
  return [...entries]
    .reverse()
    .map((v) => decodeTask(v, unreadable))
    .filter((x): x is ShopTask => !!x);
}

/** The task list's path, and how many tasks a page of it holds: the most the API gives in one (apps/api task-list.ts). */
const TASK_LIST = "/v1/tasks";
export const TASK_PAGE = 25;
/** The tasks the screens show without being asked for more: the newest this many of the shop's, read as two pages of the
 *  list each time the shop is read. A shop with more shows its newest, and its screens offer Show older, which reads the next
 *  page from the cursor this read stopped at (older.ts; docs/runtime-adapter.md, "Older tasks"). Two pages keep a read's calls
 *  to the API, and the API's to the tasks, the same however many tasks the shop has kept. */
export const LISTED_TASKS = 50;

/** One page of the list, newest first, from just after `cursor` (the newest page when there is none). */
const taskPagePath = (cursor: string | null) => `${TASK_LIST}?limit=${TASK_PAGE}${cursor === null ? "" : `&cursor=${encodeURIComponent(cursor)}`}`;

/** What reading the task list came to: its entries, newest first, and the cursor the read stopped at (null when the list ended
 *  within them), or the first answer that was not a page. */
export type TaskListRead<A> = { kind: "ok"; tasks: unknown[]; next: string | null } | Exclude<A, { kind: "ok" }>;

/** Reads the newest `LISTED_TASKS` of the tenant's tasks from the task list, a page at a time with the cursor each page
 *  gives (the list stays stable while tasks are made, so no task is read twice or skipped), with `read`, which carries the
 *  session the tenant is read with. Any page that is not one ends the read with its answer: half a list is never shown as
 *  the whole one. The cursor the read stopped at comes back with it, so a screen can read the pages after it. */
export async function readTaskList<A extends { kind: string }>(read: (path: string) => Promise<A>): Promise<TaskListRead<A>> {
  const tasks: unknown[] = [];
  let cursor: string | null = null;
  for (let pages = 0; pages < LISTED_TASKS / TASK_PAGE; pages++) {
    const answer = await read(taskPagePath(cursor));
    if (answer.kind !== "ok") return answer as Exclude<A, { kind: "ok" }>;
    const page = (answer as unknown as { json: unknown }).json;
    tasks.push(...list(isObj(page) ? page.tasks : null));
    cursor = isObj(page) && typeof page.next === "string" && page.next !== "" ? page.next : null;
    if (cursor === null) break;
  }
  return { kind: "ok", tasks, next: cursor };
}

/** What reading one older page came to: its tasks, oldest first as `tasks` are, with the entries it could not read, and the
 *  cursor of the page after it (null on the last); or the first answer that was not a page. A 200 that is not the list's shape
 *  is `unreadable`, never an empty page: Show older says it has shown everything only when the API said the list ended. */
export type TaskPageRead<A> = { kind: "ok"; tasks: ShopTask[]; next: string | null; unreadable: unknown[] } | { kind: "unreadable" } | Exclude<A, { kind: "ok" }>;

/** Reads the one page of the list that comes after `cursor`, with `read` as `readTaskList` does: the session of the shop (or
 *  the sign-in) whose tasks the cursor belongs to. */
export async function readTaskPage<A extends { kind: string }>(read: (path: string) => Promise<A>, cursor: string): Promise<TaskPageRead<A>> {
  const answer = await read(taskPagePath(cursor));
  if (answer.kind !== "ok") return answer as Exclude<A, { kind: "ok" }>;
  const page = (answer as unknown as { json: unknown }).json;
  const next = isObj(page) ? page.next : undefined;
  if (!isObj(page) || !Array.isArray(page.tasks) || !(next === null || (typeof next === "string" && next !== ""))) return { kind: "unreadable" };
  const unreadable: unknown[] = [];
  return { kind: "ok", tasks: decodeTasks(page.tasks, unreadable), next, unreadable };
}

function decodeSchedule(v: unknown, unreadable: unknown[]): ShopSchedule | null {
  const scheduleId = isObj(v) ? id(v.id) : null;
  if (!isObj(v) || !scheduleId) {
    unreadable.push(v);
    return null;
  }
  return {
    id: scheduleId,
    name: str(v.name),
    prompt: str(v.prompt),
    hour: int(v.hour, 0, 23),
    minute: int(v.minute, 0, 59),
    weekdays: list(v.weekdays).filter((d): d is number => int(d, 1, 7) !== null),
    timeZone: str(v.timeZone),
    enabled: v.enabled === true,
    revision: int(v.revision, 0, Number.MAX_SAFE_INTEGER),
    nextFire: ms(v.nextFire),
    createdAt: ms(v.createdAt),
    raw: v,
  };
}

function decodeAttention(v: unknown, unreadable: unknown[]): Attention | null {
  const itemId = isObj(v) ? id(v.id) : null;
  if (!isObj(v) || !itemId) {
    unreadable.push(v);
    return null;
  }
  return { id: itemId, connectionId: str(v.connectionId), eventType: str(v.eventType), issueId: str(v.issueId), receivedAt: ms(v.receivedAt), raw: v };
}

/** An answer's JSON, or the reason the read failed. `allow` names refusals that mean "nothing here", not failure. */
function bodyOf(a: Answer, allow: (status: number, code: string) => boolean): { json: unknown; allowed?: boolean } | ReadFailure {
  if (a.kind === "ok") return { json: a.json };
  if (a.kind === "refused") return allow(a.status, a.code) ? { json: null, allowed: true } : "unavailable";
  return a.kind;
}

/** Reads the shop once. Any part that fails fails the whole read, with the worst reason: signed out, then offline,
 *  then unavailable. Half a shop is never shown as the whole one. */
export async function readShop(session: ApiSession, now: () => number = Date.now): Promise<ShopRead> {
  const [listed, asked, scheduled, attended] = await Promise.all([
    readTaskList((path) => session.read(path)),
    session.read("/v1/approvals?state=open"),
    session.read("/v1/schedules"),
    session.read("/v1/inbound/attention"),
  ]);
  // A deleted tenant's list answers 404 tenant_deleted, as its export did: it has no tasks.
  const tasksBody = bodyOf(listed.kind === "ok" ? { kind: "ok", status: 200, json: { tasks: listed.tasks } } : listed, (status, code) => status === 404 && code === "tenant_deleted");
  // Nothing that waits for the owner is ever read as "nothing waits": the API answers 503 rather than leave one out.
  const approvalsBody = bodyOf(asked, () => false);
  const schedulesBody = bodyOf(scheduled, () => false);
  const attentionBody = bodyOf(attended, (status, code) => status === 403 && code === "feature_disabled");
  const failures = [tasksBody, approvalsBody, schedulesBody, attentionBody].filter((b): b is ReadFailure => typeof b === "string");
  for (const worst of ["signed_out", "offline", "unavailable"] as const) if (failures.includes(worst)) return { ok: false, failure: worst };
  const [t, p, s, a] = [tasksBody, approvalsBody, schedulesBody, attentionBody] as { json: unknown; allowed?: boolean }[];
  const unreadable: unknown[] = [];
  const tasks = decodeTasks(list(isObj(t.json) ? t.json.tasks : null), unreadable);
  const schedules = list(isObj(s.json) ? s.json.schedules : null)
    .map((v) => decodeSchedule(v, unreadable))
    .filter((x): x is ShopSchedule => !!x);
  const attention = list(isObj(a.json) ? a.json.items : null)
    .map((v) => decodeAttention(v, unreadable))
    .filter((x): x is Attention => !!x);
  const approvals = decodeApprovals(p.json, unreadable);
  // Where the newest tasks stopped, when the list has older ones (a deleted tenant's list answered 404 and has none).
  const more = listed.kind === "ok" ? listed.next : null;
  return { ok: true, snapshot: { tasks, ...(more === null ? {} : { more }), approvals, schedules, attention, attentionOff: a.allowed === true, unreadable, readAt: now() } };
}
