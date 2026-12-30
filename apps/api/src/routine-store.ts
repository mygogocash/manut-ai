/// The team's routines and setup for one shop, kept in that shop's TenantObject (`t:${tenant}`) beside its other
/// records, so tenant export reads them and tenant deletion wipes them. The Worker's side (the routes, the runner and
/// the clocks) is routines.ts; the rules of a routine are `@manut/routine-rules`'.
///
/// One record per shop, `routines:${tenant}`, holds the setup: whether the team is paused and which members are on,
/// the routines in the order they were made, and the questions a shop template gave Buddy to ask the owner in the first
/// week. They share one record because applying a template writes all three, and one write is all or nothing. Each
/// run of a routine is a record of its own, `routine-run:${tenant}:${routineId}:${instant}`, so the history of a busy
/// routine never grows the setup; the newest 30 of each routine are kept.
///
/// One run per intended instant. A clock (the schedule object, schedule-object.ts) claims a run here before anything
/// starts, and the claim is keyed by the routine and the instant it was meant for, never by the clock's own revision or
/// the time the alarm arrived. The claim reads the routine, the team and the earlier runs and writes the run in one
/// synchronous transaction, so two alarms for the same instant, or a clock saved again, can never both start a job.
/// The claim also decides what a run that will not start says: `skipped` while the routine or the team is paused, the
/// member is not on the team or is paused alone (`heldFor`), while a shop its owner made waits for an operator to count it in (`not_counted_in`,
/// shop-waits.ts), or when a switch or the owner's consent refused it, and `missed` when its alarm came past the grace.
/// Each such run is written down with its audit entry in the same transaction.
///
/// What is never stored in the log. Every audit entry names a routine, a template, a question or a fact by its id; a
/// routine's name, a question and an answer stay in their records (audit-log.ts). An answer's words are not even kept
/// here: they are the owner's fact in what the team knows (memory-store.ts), and a question keeps only that fact's id,
/// so the owner's Forget removes the words everywhere.
///
/// Removal. An owner removes a routine only through the shared removal approval (item 238b, removal-approval.ts): each ask is a
/// record of its own, `routine-removal:${tenant}:${approvalId}`, and the yes is consumed in the transaction that removes the
/// routine. The operator's relay alone still removes on the id (`routineTenantRoute`).
///
/// Only the Worker reaches these paths, and writes also need its `x-routines` header, the same defence in depth as
/// `x-memory` and `x-pilot`.

import { grantAllowance, revokeAllowance, type StandingAllowance } from "@manut/approval-core";
import {
  isCharacterId,
  MAX_CHARACTERS_PER_WORKSPACE,
  validateCharacter,
  type CharacterProfile,
} from "@manut/character-agents";
import {
  addToTally,
  declineTally,
  mergeCharacterPowersToNever,
  parseStoredMemberChoices,
  parseWriteChoice,
  spendTally,
  tallyOf,
  withChoice,
  type MemberChoices,
  type OfferTally,
  type Roster,
} from "@manut/member-grants";
import { canCustomMemberWork, capabilitiesForJobKind, rosterWithCustomMembers } from "@manut/shop-jobs";
import { checkRoutine, type ActionKind, type Trigger } from "@manut/routine-rules";
import type { Fact } from "@manut/shop-memory";
import { endAsksOnRemovalSync, type AskerAnswer, type Asking } from "./approval-index";
import { actorOr, auditPutSync, type AuditActor, type AuditRecord } from "./audit-log";
import { sha256Hex } from "./auth";
import { readJsonBody } from "./body";
import { isValidTenant } from "./companies";
import { rememberWithin } from "./memory-store";
import { checkFace, cleanName, MAX_FACE_BODY_BYTES } from "./team-face";
import { OWNER_SESSION } from "./owner-session";
import { shopSessionWorks } from "./people-store";
import { memberRemoval, routineRemoval } from "./removal-approval";
import { NOT_COUNTED_IN, teamWaits } from "./shop-waits";
import { TEAM_ROSTER } from "./team-roster";
import { postSync } from "./update-store";
import type { WorkerMember } from "./workers";

const MAX_BODY_BYTES = 64 * 1024;
/// The most routines a shop keeps. Far above what a small shop schedules, and it keeps the one record small.
// @public The web routine contract tests read this declaration by name from the raw source.
export const MAX_ROUTINES = 50;
/// Client create ids kept per shop for idempotent `POST /v1/routines` retries, matching `pastAddIds` for team adds.
export const CREATE_IDS_KEPT = 32;
/// Runs kept per routine in storage. The audit log keeps every run's outcome for longer.
export const RUNS_KEPT = 30;
/// Runs exposed when opening a routine (item 365, docs/design/redesign/flows/more.md: last 10 runs).
export const RECENT_RUNS_LIMIT = 10;
/// How long a press of Run it again may be answered, measured from the `pressedAt` its client sent with it. A press older
/// than this is refused `press_expired` before anything else is read, and its record is kept at least this long, so every
/// press inside its time is either the same press (answered from its record) or a new one, and none starts a job twice
/// (docs/decisions/crpress-press-expiry.md). The page keeps a press id only while it is open and retries only on the
/// person's press, so an hour is far beyond any real retry.
// @public The press contract tests read this declaration by name.
export const PRESS_TTL_MS = 60 * 60 * 1000;
/// How far ahead of this server's clock a press's `pressedAt` may be. A device whose clock runs fast by more than this is
/// refused `press_clock`: its press would otherwise outlive its record by the difference.
export const PRESS_SKEW_MS = 5 * 60 * 1000;
/// Press records inside their time kept per routine. A record leaves only once its press has expired, so at the cap a new
/// press is refused `too_many_presses` (429) rather than pushing out a record whose press could still be retried. Only a
/// press that wrote a run keeps a record, and a running run holds the next press, so the cap is met only by more than 200
/// started runs of one routine within `PRESS_TTL_MS + PRESS_SKEW_MS`, one every 19 seconds for an hour and five minutes.
export const PRESSES_KEPT = 200;
/// How long a run may stay `running` and still hold the owner's next press. A job ends within one Worker request, so a run
/// still `running` after this long lost its finish write (the shop's object could not be reached after the job ended): its
/// outcome is unknown, not "still working", and refusing every later press for ever would be saying more than is known.
/// The run itself is left as it is, `running`, because nothing here knows how it ended.
export const RUN_HOLDS_PRESS_MS = 30 * 60 * 1000;
/// The roster (team-roster.ts), the one list of members every part of the backend reads.
const MEMBERS: readonly WorkerMember[] = TEAM_ROSTER;
/// The name each member goes by, as the removal approval names the member the owner was asked about.
const MEMBER_NAMES: Readonly<Record<WorkerMember, string>> = { nam: "Nam", pim: "Pim", ton: "Ton" };
/// Ids this backend mints for routines (`rt-` and a sortable id): no colon, so one routine's run keys never share a
/// prefix with another's.
export const ROUTINE_ID = /^rt-[0-9a-z-]{1,64}$/;
/// An idempotency key a client sends on `POST /v1/team/add` (item 327b) so a retried add after a lost reply is told
/// apart from another device winning the race.
export const ADD_ID = /^[a-zA-Z0-9._-]{1,64}$/;
/// A template's id or a question's: lower-case letters and digits, as the shop-templates package and this file make them.
const SHORT_ID = /^[a-z][a-z0-9_-]{0,31}$/;
/// The id of one owner's press on Run it again (item 237t), the same shape as `ADD_ID`, so a press sent twice is one run.
export const PRESS_ID = /^[a-zA-Z0-9._-]{1,64}$/;
/// A run's reason: a code, never words.
const CODE = /^[a-z][a-z0-9_]{0,63}$/;
const SYSTEM: AuditActor = { kind: "system" };

/// Why a routine is currently off without being paused by hand: `"member_removed"` when its team member left
/// (item 365), or `"draft"` when saved as a draft routine before the owner turns it on (#1126).
export type RoutinePausedReason = "member_removed" | "draft";

/// Partial delivery progress for a run that sent to several recipients (item 365: "2 of 3 sent").
export type RunProgress = { sent: number; total: number };

export type StoredRoutine = {
  id: string;
  name: string;
  action: ActionKind;
  timeZone: string;
  trigger: Trigger;
  asksFirst: boolean;
  /// The worker whose job each run starts (routines.ts, `jobFor`).
  member: WorkerMember;
  /// Off: its runs are skipped and say so. A template's routines start this way.
  paused: boolean;
  /// Set when the system turned the routine off (for example, when its team member was removed), so the app says why
  /// it is off. Cleared when the owner switches the routine back on.
  pausedReason?: RoutinePausedReason;
  /// Optional client idempotency key supplied on creation (`POST /v1/routines` `createId`, #1126).
  createId?: string;
  /// Monotonic counter incremented on every pause (including repeated pauses) so an in-flight resume waiting on clock
  /// setup cannot reactivate a routine after a later pause completed. Absent reads as 0.
  pauseRev?: number;
  createdAt: string;
  /// The shop template it came from, when it did.
  template?: string;
  /// The owner's standing allowance on this routine (approval-core's allowance.ts, item 237j): night replies about an
  /// order's status may go out without asking, under approval-core's rules. Absent until the owner turns it on, so every
  /// routine, a template's included, starts without one. A revoked one stays here with its `revokedAt` until the owner
  /// turns it on again, so the routine's own record says when it stopped; the audit log keeps every change. It goes with
  /// the routine when the routine is removed.
  allowance?: StandingAllowance;
  /// What counts towards offering the owner that allowance (item 237p, `@manut/member-grants`' offer.ts): the asks approved
  /// unchanged in a row, every ask already counted, and the owner's last Not now. Absent until a first ask is counted.
  offer?: OfferTally;
};

/// The allowance on a routine that still holds: one the owner granted and has not taken back. Null otherwise.
export function activeAllowance(routine: StoredRoutine): StandingAllowance | null {
  return routine.allowance !== undefined && routine.allowance.revokedAt === undefined ? routine.allowance : null;
}

export type Team = {
  paused: boolean;
  /// When everyone was paused; null while nobody is.
  since: string | null;
  /// The members on, in the roster's order. Null for a shop kept from before members were chosen, where every worker is
  /// on and stays on (item 237e: a shop that already has its members keeps them). A shop its owner makes starts with an
  /// empty list, and the owner adds each member from its template (`/routines/team/add`).
  members: WorkerMember[] | null;
  /// The display names the owner gave members (item 238h). Display only: no prompt reads one.
  names?: Partial<Record<WorkerMember, string>>;
  /// When each member's face last changed, as a revision the app compares to know whether to read it again. A member with
  /// no entry has no face; the picture itself is `faceKey`'s own record, so a busy minute's read never carries it.
  faceRevs?: Partial<Record<WorkerMember, number>>;
  /// The highest face revision ever given, kept after a face is taken away. Without it, clearing the only face would drop the
  /// last revision and a replacement in the same millisecond (or after a clock step back) would be given it again, so an app
  /// that cached it and missed the clear would keep the old picture.
  faceHigh?: number;
  /// The members the owner paused one at a time (the redesign's "Pause or remove one member"), each with when it began.
  /// Absent in a record kept before a member could be paused alone, which reads as nobody paused. A member paused alone
  /// is held exactly as Pause everyone holds the whole team (`heldFor`): its routines skip their runs and nothing new
  /// starts for it, a job already running finishes, and its requests keep waiting for the owner.
  pausedMembers?: Partial<Record<WorkerMember, string>>;
  /// The client add id that last added each currently-on member (item 327b), cleared when the member is removed so a
  /// retried add from an earlier stint never matches. Never exposed outside the store.
  addIds?: Partial<Record<WorkerMember, string>>;
  /// All completed client add ids per member (bounded), preserved across removals so a lost-reply retry never re-adds a removed member.
  pastAddIds?: Partial<Record<WorkerMember, string[]>>;
  /// Optional plan limit on how many team members may be on this shop at once (item 327b). Absent or null means no
  /// plan cap is configured on the record beyond the roster itself.
  memberLimit?: number;
  /// Custom AI characters configured by the owner for this workspace (Wave 7). Kept inside `routines:${tenant}` so
  /// tenant export includes them and tenant deletion wipes them.
  characters?: CharacterProfile[];
  /// Per-member write powers explicitly set to `"never"` by the owner (items 386a/386b). Writes absent from `never`
  /// always ask first — `"allowed"` is never stored for any write capability. Kept inside `routines:${tenant}` so
  /// tenant export includes it and tenant deletion wipes it.
  powers?: Record<string, MemberChoices>;
};

export type Question = {
  id: string;
  text: string;
  /// The owner's fact the answer became, once answered. The answer's words live only in that fact.
  factId?: string;
  answeredAt?: string;
};

export type RoutineState = { team: Team; routines: StoredRoutine[]; questions: Question[] };

type RunStatus = "running" | "done" | "failed" | "skipped" | "missed";

export type RoutineRun = {
  routineId: string;
  /// The instant the run was meant for.
  instant: string;
  /// `running` from the claim until the job ends; then how it ended.
  status: RunStatus;
  /// Why, as a code: `routine_paused`, `team_paused`, `member_off`, `member_paused`, `not_counted_in`, `consent_required`,
  /// `nothing_to_answer`, or the job's own reason for failing.
  reason?: string;
  member: WorkerMember;
  /// The job's task, for a run that started one.
  taskId?: string;
  /// Partial delivery progress when a run sent to several recipients (item 365).
  progress?: RunProgress;
  /// When the run was last written.
  at: string;
  /// The owner's press that started it (Run it again, item 237t), so the same press sent twice answers this run and
  /// starts no second one. A clock's run has none.
  press?: string;
};

/// What the claim answers the clock: the routine is gone (the clock can drop it), the instant was already claimed, the
/// run was written down as skipped or missed, or the caller holds the run and starts its job. `since` is the instant
/// of the routine's last finished run, the line below which a reply routine leaves customers' messages alone.
export type ClaimAnswer =
  | { outcome: "gone" }
  | { outcome: "recorded"; run: RoutineRun }
  | { outcome: "settled"; run: RoutineRun }
  | { outcome: "claimed"; run: RoutineRun; routine: StoredRoutine; since: string | null };

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

const iso = (ms: number) => new Date(ms).toISOString();
const enc = encodeURIComponent;
const keys = {
  state: (tenant: string) => `routines:${enc(tenant)}`,
  allRuns: (tenant: string) => `routine-run:${enc(tenant)}:`,
  runs: (tenant: string, routineId: string) => `routine-run:${enc(tenant)}:${routineId}:`,
  /// The record of an owner's press, kept apart from the routine's 30 kept runs so a retried press still finds its run after
  /// 30 newer runs have pushed that run out of the list. Each is kept until its press has expired (`PRESS_TTL_MS`).
  presses: (tenant: string, routineId: string) => `routine-press:${enc(tenant)}:${routineId}:`,
  press: (tenant: string, routineId: string, press: string) => `routine-press:${enc(tenant)}:${routineId}:${press}`,
  /// The latest `nowMs` any press claim of the routine has carried. It is under its own prefix, so listing the presses
  /// never reads it.
  pressClock: (tenant: string, routineId: string) => `routine-pressclock:${enc(tenant)}:${routineId}`,
  allPresses: (tenant: string) => `routine-press:${enc(tenant)}:`,
  face: (tenant: string, member: WorkerMember) => `team-face:${enc(tenant)}:${member}`,
  allFaces: (tenant: string) => `team-face:${enc(tenant)}:`,
  /// Bounded list of the newest `CREATE_IDS_KEPT` client create ids for idempotent `POST /v1/routines` retries.
  createIds: (tenant: string) => `routine-create-ids:${enc(tenant)}`,
  /// Whole seconds, base 36 and fixed width, so a routine's runs list in the order of their instants.
  run: (tenant: string, routineId: string, instantMs: number) =>
    `routine-run:${enc(tenant)}:${routineId}:${Math.floor(instantMs / 1000).toString(36).padStart(9, "0")}`,
};

/// A shop's routines before anything is kept. Exported for item 178's property test, which builds the authority history
/// from it; item 179 had found no reader of the export before that test existed.
export function emptyState(): RoutineState {
  return { team: { paused: false, since: null, members: null }, routines: [], questions: [] };
}

function readState(kv: SyncKvStorage, tenant: string): RoutineState {
  return kv.get<RoutineState>(keys.state(tenant)) ?? emptyState();
}

/// The key a shop's routines, team and questions are kept under, for pilot-store.ts to put in the same write as a new
/// shop's own record.
export const routineStateKey = keys.state;

/// A shop template's setup as the Worker sends it: the template's id, the members it turns on, its routines as built, and
/// its first-week questions.
export type TemplateSetup = { template: string; members: WorkerMember[]; routines: StoredRoutine[]; questions: Question[] };

/// The setup `body` names, or null when it is not one. Checked again here rather than trusted, by the template route and by
/// the write that makes a shop with its setup (pilot-store.ts), so both refuse the same things.
export function templateSetupOf(body: Record<string, unknown>): TemplateSetup | null {
  const { template, members, routines, questions } = body;
  if (typeof template !== "string" || !SHORT_ID.test(template)) return null;
  if (!Array.isArray(members) || !members.every(isMember) || new Set(members).size !== members.length) return null;
  if (!Array.isArray(routines) || !routines.every(isStoredRoutine)) return null;
  if (!Array.isArray(questions) || questions.length > 10 || !questions.every((question) => isRecord(question) &&
    typeof question.id === "string" && SHORT_ID.test(question.id) && typeof question.text === "string" &&
    question.text.trim().length > 0 && question.text.length <= 500 && Object.keys(question).length === 2)) {
    return null;
  }
  return { template, members: [...members], routines: [...routines],
    questions: questions.map((question) => ({ id: question.id as string, text: question.text as string })) };
}

/// What a new shop starts with when it is made from a template: the setup and nothing else. Null when the setup holds more
/// routines than a shop keeps. `ownerMade`: the shop's owner is making it in the app, and then no member is made for them
/// (the owner, 4 Dec 2026: "ok for agent just make it as template to let user spawn so not prebuilt for them"); the
/// template's members are only the ones the app suggests, and the owner adds each.
export function newShopState(setup: TemplateSetup | null, ownerMade: boolean): RoutineState | null {
  if (!setup) return ownerMade ? { ...emptyState(), team: { ...emptyState().team, members: [] } } : null;
  if (setup.routines.length > MAX_ROUTINES) return null;
  return { team: { ...emptyState().team, members: ownerMade ? [] : [...setup.members] }, routines: [...setup.routines],
    questions: setup.questions };
}

/// Whether a member is on: every worker is on in a shop kept from before members were chosen (`members` null).
function memberOn(team: Team, member: WorkerMember): boolean {
  return team.members === null || team.members.includes(member);
}

/// Why the team starts nothing new for `member` now, as the code a skipped run and a refused start both give, or null when
/// it may start. This is the one rule for every way work starts: a routine's claim (below), the operator's start
/// (workers.ts), the owner's redo (jobs-redo.ts), their ask for the books (google-connect.ts) and what they ask Manut for in the
/// chat (chat-jobs.ts). Pause everyone comes first, then a member not on the team, then a member the owner paused alone, so a
/// member paused alone and then caught by Pause everyone says the wider pause.
export function heldFor(team: Team, member: WorkerMember): "team_paused" | "member_off" | "member_paused" | null {
  return pauseHold(team, member);
}

/// Who an ask about to open is, for the approval lookup's write (approval-index.ts `POST /approvals/asked`, item 373):
/// the team member whose attempt asks, or the member whose routine claimed a night reply. An executor that is no team
/// member (the operator's own) and a reply no routine claimed are no member's ask. It is refused when that member is off
/// the team now (`member_off`), and when the routine a claim names is gone (`routine_gone`): the owner deleted it while
/// its member drafted, so whose ask it is can no longer be known, and an ask opened as nobody's would outlive the
/// member's removal. It runs in the lookup's transaction, in the object this store keeps the team in, so it is ordered
/// with every removal and every deletion.
export function askerOn(kv: SyncKvStorage, tenant: string, asking: Asking): AskerAnswer {
  const state = readState(kv, tenant);
  let member = asking.member;
  if (asking.routineId !== undefined) {
    const routine = state.routines.find((candidate) => candidate.id === asking.routineId);
    if (routine === undefined) return { refused: "routine_gone" };
    member = routine.member;
  }
  if (!isMember(member)) return { asker: null };
  return memberOn(state.team, member) ? { asker: member } : { refused: "member_off" };
}

/// The team hold that stops a running job of `member` at its next safe point (job-flow.ts `pausedStop`, items 239 and
/// 359b) and blocks new work from starting (`heldFor`): Pause everyone (`team_paused`), the member being off the team
/// (`member_off`), the owner's pause of that member alone (`member_paused`), or null. `member` is an attempt's
/// executor, which may be no worker (an operator's own executor), and then only Pause everyone holds it.
export function pauseHold(team: Team, member: string): "team_paused" | "member_off" | "member_paused" | null {
  if (team.paused) return "team_paused";
  if (isMember(member) && !memberOn(team, member)) return "member_off";
  const alone: Readonly<Record<string, string | undefined>> = team.pausedMembers ?? {};
  return Object.hasOwn(alone, member) ? "member_paused" : null;
}

/// The team with `member`'s own pause set or cleared. The field is left out once nobody is paused alone, so a team that
/// never paused one member reads as it always did.
function withMemberPause(team: Team, member: WorkerMember, since: string | null): Team {
  const { pausedMembers, ...rest } = team;
  const next: Partial<Record<WorkerMember, string>> = { ...pausedMembers };
  if (since === null) delete next[member];
  else next[member] = since;
  return Object.keys(next).length > 0 ? { ...rest, pausedMembers: next } : rest;
}

/// The members on after `member` joins or leaves, in the roster's order. A shop whose `members` is null has every worker on.
function membersWith(team: Team, member: WorkerMember, on: boolean): WorkerMember[] {
  const now = team.members ?? MEMBERS;
  return MEMBERS.filter((one) => (one === member ? on : now.includes(one)));
}

function isMember(value: unknown): value is WorkerMember {
  return typeof value === "string" && (MEMBERS as readonly string[]).includes(value);
}

/// Whether `member` is a built-in worker (`nam`, `pim`, `ton`) or a custom workspace member with a real `jobKind`.
/// Talk-only custom characters and unknown ids return false so callers fail closed.
export function isPowerEditableMember(team: Team, member: unknown): member is string {
  if (isMember(member)) return true;
  if (!isCharacterId(member)) return false;
  if (!Array.isArray(team.characters)) return false;
  return team.characters.some((c) => isRecord(c) && c.id === member && canCustomMemberWork(c));
}

/// Resolves the shop's effective roster and fail-closed `MemberChoices` for `memberId` (items 386a/386b).
/// Returns `{ ok: false, reason: "powers_unavailable" }` whenever stored `team.powers`, `team.powers[memberId]`, or
/// `team.characters` is malformed, oversized, or carries unexpected keys (such as an injected `allowed` field).
export function resolveMemberPowerState(
  team: Team,
  memberId: string,
  character?: CharacterProfile,
):
  | { readonly ok: true; readonly roster: Roster; readonly choices: MemberChoices }
  | { readonly ok: false; readonly reason: "powers_unavailable" } {
  if (team.powers !== undefined && !isRecord(team.powers)) {
    return { ok: false, reason: "powers_unavailable" };
  }
  if (team.characters !== undefined && !Array.isArray(team.characters)) {
    return { ok: false, reason: "powers_unavailable" };
  }
  const rawChoices = team.powers !== undefined && Object.hasOwn(team.powers, memberId)
    ? (team.powers as Record<string, unknown>)[memberId]
    : undefined;
  const parsed = parseStoredMemberChoices(rawChoices);
  if (!parsed.ok) return { ok: false, reason: "powers_unavailable" };

  const customMembers = team.characters ?? [];
  const roster = rosterWithCustomMembers(customMembers);
  const resolvedCharacter =
    character ?? (isCharacterId(memberId) ? customMembers.find((c) => isRecord(c) && c.id === memberId) : undefined);

  if (resolvedCharacter && canCustomMemberWork(resolvedCharacter)) {
    const mergedNever = mergeCharacterPowersToNever(
      capabilitiesForJobKind(resolvedCharacter.jobKind),
      resolvedCharacter.powers,
      [...(resolvedCharacter.neverPowers ?? []), ...parsed.choices.never],
    );
    return { ok: true, roster, choices: { never: [...mergedNever] } };
  }
  return { ok: true, roster, choices: parsed.choices };
}

/// A routine as the Worker built it, checked again here rather than trusted: routine-rules' own check (the asks-first
/// rule included), a member, and only the fields a stored routine has.
function isStoredRoutine(value: unknown): value is StoredRoutine {
  if (!isRecord(value)) return false;
  const allowed = ["id", "name", "action", "timeZone", "trigger", "asksFirst", "member", "paused", "pausedReason", "createId", "createdAt", "template"];
  if (!Object.keys(value).every((key) => allowed.includes(key))) return false;
  return typeof value.id === "string" && ROUTINE_ID.test(value.id) && checkRoutine(value) === null &&
    isMember(value.member) && typeof value.paused === "boolean" &&
    (value.pausedReason === undefined ||
      (value.paused === true && (value.pausedReason === "member_removed" || value.pausedReason === "draft"))) &&
    (value.createId === undefined || (typeof value.createId === "string" && ADD_ID.test(value.createId))) &&
    typeof value.createdAt === "string" &&
    Number.isFinite(Date.parse(value.createdAt)) &&
    (value.template === undefined || (typeof value.template === "string" && SHORT_ID.test(value.template)));
}

type CreateIdRecord = { id: string; routineId: string; fingerprint: string };
const SHA256_HEX = /^[0-9a-f]{64}$/;

/// Canonical serialization of a routine's semantic creation payload before hashing.
function createFingerprintInput(routine: StoredRoutine): string {
  const trigger =
    routine.trigger.kind === "weekly"
      ? { kind: "weekly", weekdays: [...new Set(routine.trigger.weekdays)].sort((a, b) => a - b), at: routine.trigger.at }
      : routine.trigger.kind === "daily"
        ? { kind: "daily", at: routine.trigger.at }
        : routine.trigger.kind === "monthly"
          ? { kind: "monthly", day: routine.trigger.day, at: routine.trigger.at }
          : routine.trigger.kind === "window"
            ? { kind: "window", from: routine.trigger.from, to: routine.trigger.to }
            : { kind: "stockBelow", threshold: routine.trigger.threshold };
  return JSON.stringify({
    name: routine.name,
    action: routine.action,
    trigger,
    timeZone: routine.timeZone,
    asksFirst: routine.asksFirst,
    member: routine.member,
    paused: routine.paused,
    pausedReason: routine.pausedReason ?? null,
  });
}

/// SHA-256 hex digest of a routine's semantic creation payload so `routine-create-ids:<tenant>` never stores plain
/// routine names (which would otherwise linger after a routine is deleted).
export function createFingerprintDigest(routine: StoredRoutine): Promise<string> {
  return sha256Hex(createFingerprintInput(routine));
}

/// The audit entry for a change, by the actor the Worker named (the system when it named none). An actor the log
/// cannot keep raises the shop's miss count instead, in the same write, and the change stands (audit-log.ts).
function audit(kv: SyncKvStorage, tenant: string, actor: AuditActor | undefined, record: Omit<AuditRecord, "actor">): void {
  auditPutSync(kv, tenant, actor ? { ...record, actor } : null, record.action);
}

/// `/routines` and `/routines/*` on a TenantObject. Reads need only the tenant; writes need the Worker's `x-routines`
/// header as well. Every write runs in one synchronous transaction with its audit entries.
export async function routineTenantRoute(storage: DurableObjectStorage, request: Request, url: URL): Promise<Response> {
  const route = `${request.method} ${url.pathname}`;
  if (request.method === "GET") {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!isValidTenant(tenant)) return json({ error: "invalid_request" }, 400);
    const kv = storage.kv;
    if (route === "GET /routines") {
      const state = readState(kv, tenant);
      const recentRuns: Record<string, RoutineRun[]> = {};
      const lastRuns: RoutineRun[] = [];
      for (const routine of state.routines) {
        const runs = [...kv.list<RoutineRun>({ prefix: keys.runs(tenant, routine.id), reverse: true, limit: RECENT_RUNS_LIMIT })]
          .map(([, run]) => run);
        recentRuns[routine.id] = runs;
        if (runs[0]) lastRuns.push(runs[0]);
      }
      return json({ ...state, lastRuns, recentRuns });
    }
    if (route === "GET /routines/face") {
      const member = url.searchParams.get("member");
      if (!isMember(member)) return json({ error: "invalid_request" }, 400);
      const state = readState(kv, tenant);
      const rev = state.team.faceRevs?.[member];
      const face = kv.get<string>(keys.face(tenant, member));
      return rev === undefined || face === undefined ? json({ error: "not_found" }, 404) : json({ rev, data: face });
    }
    if (route === "GET /routines/team/characters") {
      const state = readState(kv, tenant);
      if (state.team.characters !== undefined && !Array.isArray(state.team.characters)) {
        return json({ error: "powers_unavailable" }, 503);
      }
      return json({ characters: state.team.characters ?? [] });
    }
    if (route === "GET /routines/team/powers") {
      const member = url.searchParams.get("member") ?? "";
      const state = readState(kv, tenant);
      if (!isPowerEditableMember(state.team, member)) return json({ error: "not_found" }, 404);
      const powerState = resolveMemberPowerState(state.team, member);
      if (!powerState.ok) return json({ error: powerState.reason }, 503);
      return json({ member, never: [...powerState.choices.never] });
    }
    if (route === "GET /routines/runs") {
      const routineId = url.searchParams.get("routineId") ?? "";
      if (!ROUTINE_ID.test(routineId)) return json({ error: "invalid_request" }, 400);
      const rawLimit = url.searchParams.get("limit");
      let limit: number | undefined;
      if (rawLimit !== null) {
        if (!/^\d{1,3}$/.test(rawLimit)) return json({ error: "invalid_request" }, 400);
        const parsed = Number(rawLimit);
        if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > RUNS_KEPT) return json({ error: "invalid_request" }, 400);
        limit = parsed;
      }
      const listOptions = limit === undefined
        ? { prefix: keys.runs(tenant, routineId), reverse: true }
        : { prefix: keys.runs(tenant, routineId), reverse: true, limit };
      return json({ runs: [...kv.list<RoutineRun>(listOptions)].map(([, run]) => run) });
    }
    // The allowance on one routine that holds at this instant, or null (item 237j). The task object reads it here inside
    // a night reply's settle, as the last read before it (task-object.ts `settleByAllowance`), so an owner's Turn off
    // that this object has written stops any settle that reads after it. A routine whose member is off the team has none
    // that holds (item 373): its member's asks end at the removal, so no settle that reads this after the removal goes
    // out under its allowance, whatever the outbox's sweep has reached. A settle that read this before the removal may
    // still go just after it, as a decision that read first may (member-asks.ts), and so may one whose read of the
    // outbox came before the removal if the member is added again before this read.
    if (route === "GET /routines/allowance") {
      const routineId = url.searchParams.get("routineId") ?? "";
      if (!ROUTINE_ID.test(routineId)) return json({ error: "invalid_request" }, 400);
      const state = readState(kv, tenant);
      const routine = state.routines.find((candidate) => candidate.id === routineId);
      return json({ allowance: routine && memberOn(state.team, routine.member) ? activeAllowance(routine) : null });
    }
    if (route === "GET /routines/create-id") {
      const createId = url.searchParams.get("createId") ?? "";
      const fingerprint = url.searchParams.get("fingerprint") ?? "";
      if (!ADD_ID.test(createId) || !SHA256_HEX.test(fingerprint)) return json({ error: "invalid_request" }, 400);
      const records = kv.get<CreateIdRecord[]>(keys.createIds(tenant)) ?? [];
      const prior = records.find((record) => record.id === createId);
      if (!prior) return json({ found: false });
      if (prior.fingerprint === fingerprint) {
        const state = readState(kv, tenant);
        const existing = state.routines.find((candidate) => candidate.id === prior.routineId);
        if (existing) {
          const hit = changed(kv, tenant, state, existing);
          return json(hit.body, hit.status);
        }
      }
      return json({ error: "create_id_reused" }, 409);
    }
    if (route === "GET /routines/export") {
      const faces = [...kv.list<string>({ prefix: keys.allFaces(tenant) })].map(([key, data]) =>
        ({ member: key.slice(keys.allFaces(tenant).length), data }));
      return json({ ...readState(kv, tenant), faces, runs: [...kv.list<RoutineRun>({ prefix: keys.allRuns(tenant) })].map(([, run]) => run) });
    }
    return json({ error: "not_found" }, 404);
  }
  if (request.headers.get("x-routines") !== "1") return json({ error: "forbidden" }, 403);
  const parsed = await readJsonBody<unknown>(request, route === "POST /routines/face" ? MAX_FACE_BODY_BYTES + 1024 : MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !isValidTenant(body.tenant)) return json({ error: "invalid_request" }, 400);
  const tenant = body.tenant;
  const actor = actorOr(body.actor, SYSTEM);
  // Removing a routine is a delete, so it takes the owner's exact, settled approval (item 238b). Only the operator's
  // relay, whose actor the Worker sets from the admin gate and no session body can name, still removes on the id alone,
  // as item 175 kept the console's Forget.
  if (route === "POST /routines/removal" || route === "POST /routines/removal/decision" ||
      (route === "POST /routines/remove" && actor?.kind !== "operator")) {
    const answer = storage.transactionSync(() => removal(storage.kv, route, tenant, body, actor));
    return json(answer.body, answer.status);
  }
  const write = WRITES[route];
  if (!write) return json({ error: "not_found" }, 404);
  // Compute the SHA-256 createId digest asynchronously before entering the synchronous transaction, never trusting any
  // caller-supplied digest field.
  const writeBody =
    route === "POST /routines/create"
      ? {
          ...body,
          createDigest:
            isStoredRoutine(body.routine) && typeof body.createId === "string" && ADD_ID.test(body.createId)
              ? await createFingerprintDigest(body.routine)
              : undefined,
        }
      : body;
  const answer = storage.transactionSync(() => write(storage.kv, tenant, writeBody, actor));
  return json(answer.body, answer.status);
}

type Answer = { status: number; body: unknown };
type Write = (kv: SyncKvStorage, tenant: string, body: Record<string, unknown>, actor: AuditActor | undefined) => Answer;

const ok = (body: unknown): Answer => ({ status: 200, body });
const refuse = (status: number, error: string): Answer => ({ status, body: { error } });

/// A routine as a change answers it: with the team, its latest run and up to `RECENT_RUNS_LIMIT` recent runs.
function changed(kv: SyncKvStorage, tenant: string, state: RoutineState, routine: StoredRoutine): Answer {
  const recentRuns = [...kv.list<RoutineRun>({ prefix: keys.runs(tenant, routine.id), reverse: true, limit: RECENT_RUNS_LIMIT })]
    .map(([, run]) => run);
  return ok({ routine, team: state.team, lastRun: recentRuns[0] ?? null, recentRuns });
}

/// A removal step for the owner the Worker named: the shop's own owner session, or a linked owner whose session still works,
/// checked inside the same transaction as the approval or the removal, so a session ended in between cannot slip through
/// (as memory-store.ts and artifact-store.ts check theirs).
function withOwner(kv: SyncKvStorage, tenant: string, body: Record<string, unknown>,
  step: (owner: string, now: number) => Answer): Answer {
  if (typeof body.owner !== "string") return refuse(400, "invalid_request");
  const now = Date.now();
  if (body.owner !== OWNER_SESSION && (typeof body.ownerSessionHash !== "string" ||
      !shopSessionWorks(kv, tenant, body.ownerSessionHash, now))) return refuse(403, "approval_owner_mismatch");
  return step(body.owner, now);
}

/// Deletes a routine's runs beyond the newest `RUNS_KEPT`, oldest first.
function pruneRuns(kv: SyncKvStorage, tenant: string, routineId: string): void {
  const all = [...kv.list({ prefix: keys.runs(tenant, routineId) })].map(([key]) => key);
  for (const key of all.slice(0, Math.max(0, all.length - RUNS_KEPT))) kv.delete(key);
}

/// The record of one owner's press: the instant of the run it wrote, and the `pressedAt` its client sent, which binds the
/// time to the id. A record kept from before presses carried a time has no `pressedAt`.
type PressRecord = { instant: number; pressedAt?: number };

/// Whether a press record's press can no longer be answered at `nowMs`. A record kept from before presses carried a time is
/// timed from the run it wrote, which was the server's own clock at the press.
function pressExpired(record: PressRecord, nowMs: number): boolean {
  return nowMs - (record.pressedAt ?? record.instant) > PRESS_TTL_MS;
}

/// Deletes a routine's press records whose press has expired, and answers how many are still inside their time. A record
/// inside its time is never deleted here, so a retry of its press always finds it. The list is bounded: the claim refuses a
/// new press once `PRESSES_KEPT` are inside their time, and the ones past it are deleted on this same read.
function prunePresses(kv: SyncKvStorage, tenant: string, routineId: string, nowMs: number): number {
  let live = 0;
  // Read whole before any delete, so the deletes never change the list being walked.
  for (const [key, record] of [...kv.list<PressRecord>({ prefix: keys.presses(tenant, routineId) })]) {
    if (pressExpired(record, nowMs)) kv.delete(key);
    else live += 1;
  }
  return live;
}

/// The routine and its runs go, with the audit entry, inside the caller's transaction. Its clock goes after, from the
/// Worker (routine-setup.ts, the module note).
function deleteRoutine(kv: SyncKvStorage, tenant: string, routineId: string, actor: AuditActor | undefined): Answer {
  const state = readState(kv, tenant);
  if (!state.routines.some((routine) => routine.id === routineId)) return refuse(404, "not_found");
  state.routines = state.routines.filter((routine) => routine.id !== routineId);
  kv.put(keys.state(tenant), state);
  for (const [key] of [...kv.list({ prefix: keys.runs(tenant, routineId) })]) kv.delete(key);
  for (const [key] of [...kv.list({ prefix: keys.presses(tenant, routineId) })]) kv.delete(key);
  kv.delete(keys.pressClock(tenant, routineId));
  audit(kv, tenant, actor, { action: "routine.removed", subject: { routineId }, outcome: "ok" });
  return ok({ removed: routineId });
}

/// The owner's three removal steps, each inside one transaction (item 238b, docs/connected-writes.md, 2): open the exact
/// ask for one routine by its id and the name the owner saw (`/routines/removal`), settle the owner's press once
/// (`/routines/removal/decision`), then consume the matching yes in the same write that removes the routine and its runs
/// (`/routines/remove` with `{ routineId, approval }`). The owner the Worker names is checked here against a live session
/// of the shop, so an unlink or a transfer between the Worker's read and this write cannot carry an old owner's yes.
function removal(kv: SyncKvStorage, route: string, tenant: string, body: Record<string, unknown>,
  actor: AuditActor | undefined): Answer {
  const { owner } = body;
  if (typeof owner !== "string") return refuse(400, "invalid_request");
  const now = Date.now();
  if (owner !== OWNER_SESSION && (typeof body.ownerSessionHash !== "string" ||
      !shopSessionWorks(kv, tenant, body.ownerSessionHash, now))) return refuse(403, "approval_owner_mismatch");
  if (route === "POST /routines/removal/decision") {
    if (typeof body.approval !== "string" || typeof body.approve !== "boolean" || !Number.isSafeInteger(body.seenRevision)) {
      return refuse(400, "invalid_request");
    }
    return routineRemoval.decide(kv, tenant, owner, body.approval, body.seenRevision as number, body.approve, now);
  }
  const { routineId } = body;
  if (typeof routineId !== "string" || !ROUTINE_ID.test(routineId)) return refuse(400, "invalid_request");
  const current = readState(kv, tenant).routines.find((routine) => routine.id === routineId);
  if (route === "POST /routines/removal") {
    if (typeof body.name !== "string" || typeof body.shopName !== "string") return refuse(400, "invalid_request");
    if (!current) return refuse(404, "not_found");
    // The ask names the routine the owner saw: a name that is no longer its own means the list they read was stale.
    if (current.name !== body.name) return refuse(409, "routine_changed");
    return routineRemoval.open(kv, owner, { tenant, shopName: body.shopName, routineId, name: current.name }, now);
  }
  // `{ routineId }` alone is refused before anything is read: there is no other way for an owner to remove a routine.
  if (typeof body.approval !== "string") return refuse(400, "invalid_request");
  const permission = routineRemoval.permission(kv, tenant, owner, routineId, body.approval, now);
  if (!permission.ok) return permission.answer;
  if (!current) return refuse(404, "not_found");
  if (permission.detail.name !== current.name) return refuse(409, "routine_changed");
  kv.put(routineRemoval.key(tenant, body.approval), routineRemoval.consumed(permission.stored, now));
  return deleteRoutine(kv, tenant, routineId, actor);
}

const WRITES: Readonly<Record<string, Write>> = {
  /// `{ routine, createId? }`: a routine the Worker built through routine-rules' `createRoutine`. When `createId` is
  /// supplied, replaying the same id with the same body returns the existing routine without creating a duplicate, while
  /// reusing the id with a different body (or after deletion) is refused `409 create_id_reused`. The newest 32 ids are kept
  /// as SHA-256 digests so deleted routine names never linger in storage.
  "POST /routines/create": (kv, tenant, body, actor) => {
    if (!isStoredRoutine(body.routine)) return refuse(400, "invalid_request");
    const { createId, createDigest } = body;
    if (createId !== undefined && (typeof createId !== "string" || !ADD_ID.test(createId))) {
      return refuse(400, "invalid_request");
    }
    if (createId !== undefined && (typeof createDigest !== "string" || !SHA256_HEX.test(createDigest))) {
      return refuse(400, "invalid_request");
    }
    const routine = body.routine;
    if (routine.createId !== createId) return refuse(400, "invalid_request");
    const state = readState(kv, tenant);
    const fingerprint = typeof createDigest === "string" ? createDigest : "";
    const createRecords = createId !== undefined ? (kv.get<CreateIdRecord[]>(keys.createIds(tenant)) ?? []) : null;
    if (createId !== undefined && createRecords !== null) {
      const prior = createRecords.find((record) => record.id === createId);
      if (prior) {
        if (prior.fingerprint === fingerprint) {
          const existing = state.routines.find((candidate) => candidate.id === prior.routineId);
          if (existing) return changed(kv, tenant, state, existing);
        }
        return refuse(409, "create_id_reused");
      }
    }
    if (state.routines.some((existing) => existing.id === routine.id)) return refuse(409, "already_exists");
    if (state.routines.length >= MAX_ROUTINES) return refuse(409, "full");
    state.routines.push(routine);
    kv.put(keys.state(tenant), state);
    if (createId !== undefined && createRecords !== null) {
      kv.put(keys.createIds(tenant), [...createRecords, { id: createId, routineId: routine.id, fingerprint }].slice(-CREATE_IDS_KEPT));
    }
    audit(kv, tenant, actor, { action: "routine.created", subject: { routineId: routine.id }, outcome: "ok" });
    return changed(kv, tenant, state, routine);
  },

  "POST /routines/pause": (kv, tenant, body, actor) => {
    if (typeof body.routineId !== "string" || !ROUTINE_ID.test(body.routineId)) return refuse(400, "invalid_request");
    const state = readState(kv, tenant);
    const index = state.routines.findIndex((routine) => routine.id === body.routineId);
    const before = state.routines[index];
    if (!before) return refuse(404, "not_found");
    const wasPaused = before.paused;
    const { pausedReason: _cleared, ...rest } = before;
    // Always advance `pauseRev` so even a pause on an already-paused routine invalidates any in-flight resume.
    const after: StoredRoutine = { ...rest, paused: true, pauseRev: (before.pauseRev ?? 0) + 1 };
    state.routines[index] = after;
    kv.put(keys.state(tenant), state);
    if (!wasPaused) audit(kv, tenant, actor, { action: "routine.paused", subject: { routineId: after.id }, outcome: "ok" });
    return changed(kv, tenant, state, after);
  },
  "POST /routines/resume": (kv, tenant, body, actor) => {
    if (typeof body.routineId !== "string" || !ROUTINE_ID.test(body.routineId)) return refuse(400, "invalid_request");
    if (body.expectedPauseRev !== undefined &&
        (typeof body.expectedPauseRev !== "number" || !Number.isSafeInteger(body.expectedPauseRev) || body.expectedPauseRev < 0)) {
      return refuse(400, "invalid_request");
    }
    const state = readState(kv, tenant);
    const index = state.routines.findIndex((routine) => routine.id === body.routineId);
    const before = state.routines[index];
    if (!before) return refuse(404, "not_found");
    // A routine whose member is not on the team stays off until that member is added back (item 365).
    if (!memberOn(state.team, before.member)) return refuse(409, "member_off");
    if (body.expectedPauseRev !== undefined && (before.pauseRev ?? 0) !== body.expectedPauseRev) {
      return refuse(409, "changed");
    }
    if (!before.paused) return changed(kv, tenant, state, before);
    const { pausedReason: _cleared, ...rest } = before;
    const after: StoredRoutine = { ...rest, paused: false };
    state.routines[index] = after;
    kv.put(keys.state(tenant), state);
    audit(kv, tenant, actor, { action: "routine.resumed", subject: { routineId: after.id }, outcome: "ok" });
    return changed(kv, tenant, state, after);
  },

  /// `{ routineId, role, grantedBy, nowMs }`: the owner turns on night order-status replies without asking on one reply
  /// routine (item 237j). approval-core's `grantAllowance` decides it, so a helper (`role`), a routine that does not reply
  /// and a window that does not cross midnight are refused here too, whatever the Worker checked. One already on answers
  /// the routine as it is, so a second press writes and logs nothing.
  "POST /routines/allowance/grant": (kv, tenant, body, actor) => {
    const { routineId, role, grantedBy, nowMs } = body;
    if (typeof routineId !== "string" || !ROUTINE_ID.test(routineId) || (role !== "owner" && role !== "helper") ||
        typeof grantedBy !== "string" || !isTime(nowMs)) {
      return refuse(400, "invalid_request");
    }
    const state = readState(kv, tenant);
    const index = state.routines.findIndex((routine) => routine.id === routineId);
    const before = state.routines[index];
    if (!before) return refuse(404, "not_found");
    // The owner confirmed one window; if the routine's own has changed since, nothing is granted and the phone shows the new one.
    if (body.from !== undefined || body.to !== undefined) {
      const trigger = before.trigger;
      if (trigger.kind !== "window" || trigger.from !== body.from || trigger.to !== body.to) return refuse(409, "window_changed");
    }
    if (activeAllowance(before)) return changed(kv, tenant, state, before);
    // Refuse granting a night-reply standing allowance when the member's `reply_customers` power is set to "never"
    // or when stored power state is corrupted (item 386b fail-closed).
    const powerState = resolveMemberPowerState(state.team, before.member);
    if (!powerState.ok) return refuse(503, powerState.reason);
    if (powerState.choices.never.includes("reply_customers")) return refuse(409, "never");
    const granted = grantAllowance({ id: `alw-${crypto.randomUUID()}`, routine: before, role, grantedBy, now: nowMs });
    if (!granted.ok) {
      return granted.refused === "not_permitted" ? refuse(403, "owner_only")
        : granted.refused === "invalid" ? refuse(400, "invalid_request") : refuse(409, granted.refused);
    }
    // The offer's count is spent: once granted, there is nothing to offer, and a later Turn off rests it (offer.ts).
    const after: StoredRoutine = { ...before, allowance: granted.allowance,
      ...(before.offer ? { offer: spendTally(tallyOf(before.offer)) } : {}) };
    state.routines[index] = after;
    kv.put(keys.state(tenant), state);
    audit(kv, tenant, actor, { action: "allowance.granted",
      subject: { routineId, allowanceId: granted.allowance.id }, outcome: "ok" });
    return changed(kv, tenant, state, after);
  },

  /// `{ routineId, nowMs }`: the owner turns it off. It stops at that instant (approval-core's `revokeAllowance`); a routine
  /// with none on answers as it is, and nothing is written or logged.
  "POST /routines/allowance/revoke": (kv, tenant, body, actor) => {
    const { routineId, nowMs } = body;
    if (typeof routineId !== "string" || !ROUTINE_ID.test(routineId) || !isTime(nowMs)) return refuse(400, "invalid_request");
    const state = readState(kv, tenant);
    const index = state.routines.findIndex((routine) => routine.id === routineId);
    const before = state.routines[index];
    if (!before) return refuse(404, "not_found");
    const allowance = activeAllowance(before);
    if (!allowance) return changed(kv, tenant, state, before);
    const after: StoredRoutine = { ...before, allowance: revokeAllowance(allowance, nowMs) };
    state.routines[index] = after;
    kv.put(keys.state(tenant), state);
    audit(kv, tenant, actor, { action: "allowance.revoked", subject: { routineId, allowanceId: allowance.id },
      outcome: "ok" });
    return changed(kv, tenant, state, after);
  },

  /// `{ routineId, nowMs }`: the owner's Not now on the allowance offer (item 237p). The count starts again and the offer
  /// rests from `nowMs` (offer.ts, OFFER_REST_MS). It grants and revokes nothing; a second press moves the rest's start on.
  "POST /routines/allowance/decline": (kv, tenant, body, actor) => {
    const { routineId, nowMs } = body;
    if (typeof routineId !== "string" || !ROUTINE_ID.test(routineId) || !isTime(nowMs)) return refuse(400, "invalid_request");
    const state = readState(kv, tenant);
    const index = state.routines.findIndex((routine) => routine.id === routineId);
    const before = state.routines[index];
    if (!before) return refuse(404, "not_found");
    const after: StoredRoutine = { ...before, offer: declineTally(tallyOf(before.offer), nowMs) };
    state.routines[index] = after;
    kv.put(keys.state(tenant), state);
    audit(kv, tenant, actor, { action: "allowance.declined", subject: { routineId }, outcome: "ok" });
    return changed(kv, tenant, state, after);
  },

  /// `{ routineId, requestId, outcome }`, from the task object once a person's decision on one of the routine's claimed
  /// replies has settled (item 237p): the ask counts towards the offer once, by its request id (offer.ts, `addToTally`), so a
  /// settle reported again changes nothing. A routine that is gone has nothing to count, which is not an error.
  "POST /routines/offer/tally": (kv, tenant, body) => {
    const { routineId, requestId, outcome } = body;
    if (typeof routineId !== "string" || !ROUTINE_ID.test(routineId) || typeof requestId !== "string" ||
        !ADD_ID.test(requestId) || (outcome !== "unchanged" && outcome !== "changed" && outcome !== "declined")) {
      return refuse(400, "invalid_request");
    }
    const state = readState(kv, tenant);
    const index = state.routines.findIndex((routine) => routine.id === routineId);
    const before = state.routines[index];
    if (!before) return ok({ counted: false });
    const tally = tallyOf(before.offer);
    const next = addToTally(tally, requestId, outcome);
    if (next === tally) return ok({ counted: false });
    state.routines[index] = { ...before, offer: next };
    kv.put(keys.state(tenant), state);
    return ok({ counted: true });
  },

  /// `{ routineId }`, the operator's relay only (the route above sends every other actor to `removal`): the routine and
  /// its runs go. The audit log keeps how each run ended.
  "POST /routines/remove": (kv, tenant, body, actor) => {
    if (typeof body.routineId !== "string" || !ROUTINE_ID.test(body.routineId)) return refuse(400, "invalid_request");
    return deleteRoutine(kv, tenant, body.routineId, actor);
  },

  /// `{ paused, nowMs }`: Pause everyone, or resume. Pausing a paused team changes nothing, and keeps when it began.
  "POST /routines/team": (kv, tenant, body, actor) => {
    if (typeof body.paused !== "boolean" || !isTime(body.nowMs)) return refuse(400, "invalid_request");
    const state = readState(kv, tenant);
    if (state.team.paused === body.paused) return ok({ team: state.team });
    if (!body.paused) remindPause(kv, tenant, state.team.since, body.nowMs);
    state.team ={ ...state.team, paused: body.paused, since: body.paused ? iso(body.nowMs) : null };
    kv.put(keys.state(tenant), state);
    audit(kv, tenant, actor, { action: body.paused ? "team.paused" : "team.resumed", subject: {}, outcome: "ok" });
    return ok({ team: state.team });
  },

  /// `{ member, name, nowMs }`: a member's display name, `""` to go back to the roster's. The log names the member, never
  /// the name.
  "POST /routines/name": (kv, tenant, body, actor) => {
    const { member, nowMs } = body;
    const name = cleanName(body.name);
    if (!isMember(member) || name === null || !isTime(nowMs)) return refuse(400, "invalid_request");
    const state = readState(kv, tenant);
    if (!memberOn(state.team, member)) return refuse(400, "member_off");
    const names = { ...state.team.names };
    if (name === "") delete names[member];
    else names[member] = name;
    state.team = { ...state.team, names };
    kv.put(keys.state(tenant), state);
    audit(kv, tenant, actor, { action: "team.renamed", subject: { memberId: member }, outcome: "ok" });
    return ok({ member, name });
  },

  /// `{ member, face, nowMs }`: a member's picture as a checked data URL, or null to take it away. Its revision is the
  /// time it changed, kept above the last one, so a revision never comes back after a change. The log names the member,
  /// never the picture.
  "POST /routines/face": (kv, tenant, body, actor) => {
    const { member, face, nowMs } = body;
    if (!isMember(member) || !isTime(nowMs) || (face !== null && typeof face !== "string")) return refuse(400, "invalid_request");
    const checked = face === null ? null : checkFace(face);
    if (checked && !checked.ok) return refuse(checked.error === "face_too_large" ? 413 : 400, checked.error);
    const state = readState(kv, tenant);
    if (!memberOn(state.team, member)) return refuse(400, "member_off");
    const faceRevs = { ...state.team.faceRevs };
    const had = faceRevs[member];
    // The high-water mark is the highest of what was ever given: the kept mark, and every revision held (a shop kept from before
    // the mark existed has only those).
    let faceHigh = Math.max(state.team.faceHigh ?? 0, ...Object.values(faceRevs));
    if (checked === null) {
      if (had === undefined) return ok({ member, faceRev: null });
      delete faceRevs[member];
      kv.delete(keys.face(tenant, member));
    } else {
      const rev = Math.max(nowMs, faceHigh + 1);
      faceRevs[member] = rev;
      faceHigh = rev;
      kv.put(keys.face(tenant, member), checked.data);
    }
    state.team = { ...state.team, faceRevs, faceHigh };
    kv.put(keys.state(tenant), state);
    audit(kv, tenant, actor, { action: "team.face_changed", subject: { memberId: member }, outcome: "ok" });
    return ok({ member, faceRev: faceRevs[member] ?? null });
  },

  /// `{ member, paused, nowMs }`: the owner pauses one member, or resumes it. It is Pause everyone's hold for one member
  /// (`heldFor`): nothing is stopped mid-step, nothing is unsent, and no request is answered or cancelled. Pausing a paused
  /// member changes nothing and keeps when it began, and resuming one that is not paused changes nothing, so a second press
  /// writes no second entry. Only a member on the team can be paused.
  "POST /routines/team/member": (kv, tenant, body, actor) => {
    if (!isMember(body.member) || typeof body.paused !== "boolean" || !isTime(body.nowMs)) {
      return refuse(400, "invalid_request");
    }
    const member = body.member;
    const state = readState(kv, tenant);
    if (!memberOn(state.team, member)) return refuse(404, "not_on_team");
    if ((state.team.pausedMembers?.[member] !== undefined) === body.paused) return ok({ team: state.team });
    state.team = withMemberPause(state.team, member, body.paused ? iso(body.nowMs) : null);
    kv.put(keys.state(tenant), state);
    audit(kv, tenant, actor, { action: body.paused ? "team.member_paused" : "team.member_resumed",
      subject: { memberId: member }, outcome: "ok" });
    return ok({ team: state.team });
  },

  /// `{ member, addId? }`: the owner adds a member to the team from its template (item 237e, item 327b). When `addId`
  /// is given, a replay with the exact `addId` that put the member on answers 200 `{ team, alreadyAddedByThisRequest: true }`
  /// with nothing written or logged again, while any other add while the member is on is refused 409 `already_on` so a
  /// device that lost a race is told apart from its own earlier try. Up to the last 32 retained `addId`s per member are kept in
  /// `Team.pastAddIds` (replay protection covers only retained IDs, not permanently); resubmitting a retained `addId` after the
  /// member was removed returns 409 `already_decided`. When `memberLimit` is set on the team and reached,
  /// adding is refused 409 `member_limit` with `{ limit }`.
  "POST /routines/team/add": (kv, tenant, body, actor) => {
    if (!isMember(body.member)) return refuse(400, "invalid_request");
    const addId = body.addId;
    if (addId !== undefined && (typeof addId !== "string" || !ADD_ID.test(addId))) return refuse(400, "invalid_request");
    const member = body.member;
    const state = readState(kv, tenant);
    if (memberOn(state.team, member)) {
      if (addId !== undefined && state.team.addIds?.[member] === addId) {
        return ok({ team: state.team, alreadyAddedByThisRequest: true });
      }
      return refuse(409, "already_on");
    }
    if (addId !== undefined && state.team.pastAddIds?.[member]?.includes(addId)) {
      return refuse(409, "already_decided");
    }
    const limit = state.team.memberLimit;
    if (typeof limit === "number" && Number.isSafeInteger(limit) && limit >= 0) {
      const count = (state.team.members ?? MEMBERS).length;
      if (count >= limit) return { status: 409, body: { error: "member_limit", limit } };
    }
    const addIds = addId !== undefined ? { ...state.team.addIds, [member]: addId } : state.team.addIds;
    const pastAddIds = addId !== undefined
      ? {
        ...state.team.pastAddIds,
        [member]: [...(state.team.pastAddIds?.[member] ?? []).filter((x) => x !== addId), addId].slice(-32),
      }
      : state.team.pastAddIds;
    state.team = {
      ...state.team,
      members: membersWith(state.team, member, true),
      ...(addIds && Object.keys(addIds).length > 0 ? { addIds } : {}),
      ...(pastAddIds && Object.keys(pastAddIds).length > 0 ? { pastAddIds } : {}),
    };
    kv.put(keys.state(tenant), state);
    audit(kv, tenant, actor, { action: "team.member_added", subject: { memberId: member }, outcome: "ok" });
    return ok({ team: state.team });
  },

  /// `{ member, shopName, owner, ownerSessionHash? }`: opens the shared removal approval that names the exact member.
  "POST /routines/team/removal": (kv, tenant, body) => withOwner(kv, tenant, body, (owner, now) => {
    if (!isMember(body.member) || typeof body.shopName !== "string") return refuse(400, "invalid_request");
    if (!memberOn(readState(kv, tenant).team, body.member)) return refuse(404, "not_on_team");
    return memberRemoval.open(kv, owner, { tenant, shopName: body.shopName, memberId: body.member,
      name: MEMBER_NAMES[body.member] }, now);
  }),

  /// `{ approval, seenRevision, approve, owner, ownerSessionHash? }`: the owner's yes or no, settled once.
  "POST /routines/team/removal/decision": (kv, tenant, body) => withOwner(kv, tenant, body, (owner, now) => {
    if (typeof body.approval !== "string" || typeof body.approve !== "boolean" || !Number.isSafeInteger(body.seenRevision)) {
      return refuse(400, "invalid_request");
    }
    return memberRemoval.decide(kv, tenant, owner, body.approval, body.seenRevision as number, body.approve, now);
  }),

  /// `{ member, approval, owner, ownerSessionHash? }`: the member leaves the team, only with a yes for exactly this member,
  /// and the yes is consumed in the same write, so it removes once. Nothing of the member's is deleted, and its past work
  /// stays where it is; any enabled routine owned by the removed member turns off automatically with `pausedReason:
  /// "member_removed"` in the same transaction so the app displays why it is off (item 365). The member's asks that may
  /// still be open are named in the approval lookup's outbox in the same transaction too (item 373, member-asks.ts), so
  /// they end even when the sweep the Worker runs next is cut off.
  "POST /routines/team/remove": (kv, tenant, body, actor) => withOwner(kv, tenant, body, (owner, now) => {
    if (!isMember(body.member) || typeof body.approval !== "string") return refuse(400, "invalid_request");
    const member = body.member;
    const permission = memberRemoval.permission(kv, tenant, owner, member, body.approval, now);
    if (!permission.ok) return permission.answer;
    const state = readState(kv, tenant);
    if (!memberOn(state.team, member)) return refuse(404, "not_on_team");
    kv.put(memberRemoval.key(tenant, body.approval), memberRemoval.consumed(permission.stored, now));
    // A removed member's own pause and prior addId go with it, so a member added again starts at work and an old
    // retried addId from before the removal can never match.
    const { addIds: priorAddIds, ...withoutAddIds } = withMemberPause(state.team, member, null);
    const nextAddIds = priorAddIds ? { ...priorAddIds } : undefined;
    if (nextAddIds) delete nextAddIds[member];
    state.team = {
      ...withoutAddIds,
      ...(nextAddIds && Object.keys(nextAddIds).length > 0 ? { addIds: nextAddIds } : {}),
      members: membersWith(state.team, member, false),
    };
    // Turn off the removed member's enabled routines atomically with the removal so they never keep running and skipping
    // as `member_off`, while routines the owner already paused by hand keep their own paused state.
    const disabledRoutines: string[] = [];
    state.routines = state.routines.map((routine) => {
      if (routine.member !== member || routine.paused) return routine;
      disabledRoutines.push(routine.id);
      return { ...routine, paused: true, pausedReason: "member_removed" };
    });
    kv.put(keys.state(tenant), state);
    // Every routine of the member's, paused or not, since a night reply any of them claimed is the member's ask.
    endAsksOnRemovalSync(kv, tenant, member,
      state.routines.filter((routine) => routine.member === member).map((routine) => routine.id), now);
    audit(kv, tenant, actor, { action: "team.member_removed", subject: { memberId: member }, outcome: "ok" });
    for (const routineId of disabledRoutines) {
      audit(kv, tenant, actor, { action: "routine.paused", subject: { routineId }, reason: "member_removed", outcome: "ok" });
    }
    return ok({ team: state.team });
  }),

  /// `{ character, requireExisting?, expectedUpdatedAt?, nowMs }`: validates, masks, and saves one custom AI character on `team.characters`.
  /// Enforces MAX_CHARACTERS_PER_WORKSPACE for new entries, syncs working custom member powers into `team.powers`,
  /// and records only the character's ID in the audit log.
  "POST /routines/team/characters/save": (kv, tenant, body, actor) => {
    const nowMs = isTime(body.nowMs) ? body.nowMs : Date.now();
    const checked = validateCharacter(body.character, nowMs);
    if (!checked.ok) return { status: 400, body: { error: checked.reason, ...(checked.field ? { field: checked.field } : {}) } };
    const state = readState(kv, tenant);
    if (state.team.characters !== undefined && !Array.isArray(state.team.characters)) {
      return refuse(503, "powers_unavailable");
    }
    if (state.team.powers !== undefined && !isRecord(state.team.powers)) {
      return refuse(503, "powers_unavailable");
    }
    const list = state.team.characters ? [...state.team.characters] : [];
    const index = list.findIndex((c) => isRecord(c) && c.id === checked.character.id);
    if (body.requireExisting === true && index === -1) return refuse(404, "not_found");
    // Fail closed if an existing per-member power entry for this character is corrupted instead of silently overwriting it.
    const existingRawPower =
      state.team.powers !== undefined && Object.hasOwn(state.team.powers, checked.character.id)
        ? (state.team.powers as Record<string, unknown>)[checked.character.id]
        : undefined;
    const existingPowerParsed = parseStoredMemberChoices(existingRawPower);
    if (!existingPowerParsed.ok) return refuse(503, "powers_unavailable");

    const rawCharacterObj = isRecord(body.character) ? body.character : {};
    const explicitNeverPowers = rawCharacterObj.neverPowers !== undefined;
    const previousNever = index !== -1 ? (list[index]?.neverPowers ?? []) : [];

    let saved = checked.character;
    if (index === -1) {
      if (list.length >= MAX_CHARACTERS_PER_WORKSPACE) {
        return { status: 409, body: { error: "character_limit", limit: MAX_CHARACTERS_PER_WORKSPACE } };
      }
      list.push(saved);
    } else {
      const current = list[index]!;
      if (typeof body.expectedUpdatedAt === "number" && current.updatedAt !== body.expectedUpdatedAt) {
        return refuse(409, "changed");
      }
      // Advance updatedAt monotonically on replacements so sequential edits always invalidate stale writers.
      saved = { ...saved, updatedAt: Math.max(saved.updatedAt, current.updatedAt + 1) };
      list[index] = saved;
    }
    const nextPowers: Record<string, MemberChoices> =
      state.team.powers !== undefined ? { ...state.team.powers } : {};
    if (canCustomMemberWork(saved)) {
      const caps = capabilitiesForJobKind(saved.jobKind);
      // When an existing working member is edited without explicitly supplying `neverPowers`, preserve previously
      // stored `"never"` choices conservatively so profile edits never silently widen powers back to `"ask"`.
      const carriedNever =
        index !== -1 && !explicitNeverPowers
          ? [...existingPowerParsed.choices.never, ...previousNever]
          : (saved.neverPowers ?? []);
      const mergedNever = mergeCharacterPowersToNever(caps, saved.powers, carriedNever);
      const writeIds = caps.filter((c) => c.access === "write").map((c) => c.id);
      const allWritesBlocked = writeIds.every((wid) => mergedNever.includes(wid));
      saved = {
        ...saved,
        neverPowers: [...mergedNever],
        powers: { ...saved.powers, externalWrites: allWritesBlocked ? "never" : "ask" },
      };
      list[index === -1 ? list.length - 1 : index] = saved;
      nextPowers[saved.id] = { never: [...mergedNever] };
    } else {
      delete nextPowers[saved.id];
    }
    state.team = {
      ...state.team,
      characters: list,
      ...(Object.keys(nextPowers).length > 0 ? { powers: nextPowers } : {}),
    };
    if (Object.keys(nextPowers).length === 0) delete state.team.powers;
    kv.put(keys.state(tenant), state);
    audit(kv, tenant, actor, { action: "team.character_saved", subject: { memberId: saved.id }, outcome: "ok" });
    return ok({ character: saved, characters: list });
  },

  /// `{ id }`: removes one custom AI character by ID from `team.characters`, drops any stored per-member powers for it,
  /// and records its ID in the audit log. Fails closed if `team.characters` or `team.powers` is corrupted.
  "POST /routines/team/characters/delete": (kv, tenant, body, actor) => {
    const id = body.id;
    if (!isCharacterId(id)) return refuse(400, "invalid_id");
    const state = readState(kv, tenant);
    if (state.team.characters !== undefined && !Array.isArray(state.team.characters)) {
      return refuse(503, "powers_unavailable");
    }
    if (state.team.powers !== undefined && !isRecord(state.team.powers)) {
      return refuse(503, "powers_unavailable");
    }
    const existingRawPower =
      state.team.powers !== undefined && Object.hasOwn(state.team.powers, id)
        ? (state.team.powers as Record<string, unknown>)[id]
        : undefined;
    if (!parseStoredMemberChoices(existingRawPower).ok) {
      return refuse(503, "powers_unavailable");
    }
    const list = state.team.characters ?? [];
    if (!list.some((c) => isRecord(c) && c.id === id)) return refuse(404, "not_found");
    const next = list.filter((c) => c.id !== id);
    const nextPowers = state.team.powers !== undefined ? { ...state.team.powers } : undefined;
    if (nextPowers) delete nextPowers[id];
    state.team = {
      ...state.team,
      characters: next,
      ...(nextPowers && Object.keys(nextPowers).length > 0 ? { powers: nextPowers } : {}),
    };
    if (!nextPowers || Object.keys(nextPowers).length === 0) delete state.team.powers;
    kv.put(keys.state(tenant), state);
    audit(kv, tenant, actor, { action: "team.character_removed", subject: { memberId: id }, outcome: "ok" });
    return ok({ characters: next });
  },

  /// `{ member, power, answer, nowMs }`: sets one write power of a built-in or custom working member to `"ask"` or `"never"`.
  /// Refuses `"allowed"`, reads, unknown/talk-only members, and corrupted power records fail-closed.
  "POST /routines/team/powers": (kv, tenant, body, actor) => {
    const nowMs = isTime(body.nowMs) ? body.nowMs : Date.now();
    const { member, power } = body;
    const answer = parseWriteChoice(body.answer);
    if (typeof member !== "string" || typeof power !== "string" || power.length === 0 || power.length > 64) {
      return refuse(400, "invalid_request");
    }
    if (answer === null) return refuse(400, "not_offered");
    const state = readState(kv, tenant);
    if (!isPowerEditableMember(state.team, member)) return refuse(404, "unknown_member");
    const current = resolveMemberPowerState(state.team, member);
    if (!current.ok) return refuse(503, current.reason);
    const next = withChoice(current.choices, member, power, answer, current.roster);
    if (!next.ok) return refuse(400, next.reason);
    const nextPowers: Record<string, MemberChoices> = {
      ...state.team.powers,
      [member]: next.choices,
    };
    let nextCharacters = state.team.characters;
    if (isCharacterId(member) && Array.isArray(state.team.characters)) {
      nextCharacters = state.team.characters.map((c) => {
        if (c.id !== member || !canCustomMemberWork(c)) return c;
        const writeIds = capabilitiesForJobKind(c.jobKind)
          .filter((cap) => cap.access === "write")
          .map((cap) => cap.id);
        const allWritesBlocked = writeIds.every((wid) => next.choices.never.includes(wid));
        const nextExternalWrites: "ask" | "never" = allWritesBlocked ? "never" : "ask";
        return {
          ...c,
          neverPowers: [...next.choices.never],
          powers: { ...c.powers, externalWrites: nextExternalWrites },
          updatedAt: Math.max(nowMs, c.updatedAt + 1),
        };
      });
    }
    state.team = {
      ...state.team,
      powers: nextPowers,
      ...(nextCharacters !== undefined ? { characters: nextCharacters } : {}),
    };
    kv.put(keys.state(tenant), state);
    audit(kv, tenant, actor, { action: "team.power_changed", subject: { memberId: member }, outcome: "ok" });
    return ok({ member, never: [...next.choices.never] });
  },

  /// `{ template, members, routines, questions }`: a shop template's setup, once per shop. Its routines (each paused) and
  /// its first-week questions, in one write with one entry for the template and one for each routine. The shop's members
  /// stay as they are: a shop that already has its members keeps them (item 237e), and a member is added only by the
  /// owner. A new shop's setup does not come this way: it is in the write that makes the shop (pilot-store.ts).
  "POST /routines/template": (kv, tenant, body, actor) => {
    const setup = templateSetupOf(body);
    if (!setup) return refuse(400, "invalid_request");
    const state = readState(kv, tenant);
    if (state.questions.length > 0 || state.routines.some((routine) => routine.template !== undefined)) {
      return refuse(409, "template_applied");
    }
    if (state.routines.length + setup.routines.length > MAX_ROUTINES) return refuse(409, "full");
    const next: RoutineState = {
      team: state.team,
      routines: [...state.routines, ...setup.routines],
      questions: setup.questions,
    };
    kv.put(keys.state(tenant), next);
    audit(kv, tenant, actor, { action: "template.applied", subject: { templateId: setup.template }, outcome: "ok" });
    for (const routine of setup.routines) {
      audit(kv, tenant, actor, { action: "routine.created", subject: { routineId: routine.id }, outcome: "ok" });
    }
    return ok(next);
  },

  /// `{ routineId, instant, late, gate, nowMs }`: a clock's claim on the run meant for `instant`. `gate` is the code
  /// of the switch or consent that refused the run, or null. See the module note for what each answer means.
  ///
  /// With `press` and its `pressedAt` (the owner's Run it again, item 237t, never a clock's), the claim is the owner's: a
  /// press older than `PRESS_TTL_MS` is refused `press_expired` and one dated more than `PRESS_SKEW_MS` ahead `press_clock`,
  /// before anything else; the same press sent again answers the run it started (`recorded`), or `already_pressed` once that
  /// run has left the kept list; the same id with another time is refused `press_mismatch`; a routine whose last run is
  /// still `running` is refused `running`; a run that would not start is refused with its reason; and a new press past
  /// `PRESSES_KEPT` records inside their time is refused `too_many_presses`. A refused press writes no run.
  "POST /routines/claim": (kv, tenant, body) => {
    const { routineId, instant, late, gate, nowMs, press, pressedAt } = body;
    if (typeof routineId !== "string" || !ROUTINE_ID.test(routineId) || !isTime(instant) || typeof late !== "boolean" ||
        !(gate === null || (typeof gate === "string" && CODE.test(gate))) || !isTime(nowMs) ||
        !(press === undefined || (typeof press === "string" && PRESS_ID.test(press) && !late)) ||
        // A press comes with its time, and a time only with a press.
        (press === undefined ? pressedAt !== undefined : !isTime(pressedAt))) {
      return refuse(400, "invalid_request");
    }
    // A press claim is judged at the latest time any press claim of this routine has carried, never at its own sample
    // alone: the Worker samples `nowMs` before the claim reaches the store, so a delayed claim can carry a time from before
    // a later claim pruned the press's record. Judged at its own earlier time it would pass the expiry check, find no
    // record, and start the job a second time. The high-water mark is read and written in this one synchronous call.
    const clockKey = keys.pressClock(tenant, routineId);
    const judgedAt = press === undefined ? nowMs : Math.max(nowMs, kv.get<number>(clockKey) ?? 0);
    // Refused before admission: an expired press cannot be told from a new one once its record has gone, so it is never
    // taken as either. The clock check bounds how long a record must outlive its press (`PRESS_SKEW_MS`).
    if (press !== undefined && isTime(pressedAt)) {
      if (pressedAt - judgedAt > PRESS_SKEW_MS) return refuse(409, "press_clock");
      if (judgedAt - pressedAt > PRESS_TTL_MS) return refuse(409, "press_expired");
    }
    const state = readState(kv, tenant);
    const routine = state.routines.find((candidate) => candidate.id === routineId);
    if (!routine) return press === undefined ? ok({ outcome: "gone" } satisfies ClaimAnswer) : refuse(404, "not_found");
    // Written only after the time checks and after the routine is known to exist, so a refused claim cannot move the clock
    // forward and a press for an id that was never a routine leaves no key behind: `MAX_ROUTINES` does not bound such keys
    // and `deleteRoutine` would not remove them (CodeRabbit on #1014).
    if (press !== undefined && judgedAt > (kv.get<number>(clockKey) ?? 0)) kv.put(clockKey, judgedAt);
    if (press !== undefined) {
      // The routine's kept runs, newest first: at most RUNS_KEPT, so this read is bounded.
      const runs = [...kv.list<RoutineRun>({ prefix: keys.runs(tenant, routineId), reverse: true })].map(([, run]) => run);
      const record = kv.get<PressRecord>(keys.press(tenant, routineId, press));
      // The time is bound to the id: a retry is the same press only with the time it was first sent with, so a client
      // cannot keep an old id alive by sending it again with a newer time.
      if (record !== undefined && record.pressedAt !== pressedAt) return refuse(409, "press_mismatch");
      const same = runs.find((run) => run.press === press);
      if (record !== undefined && same) return ok({ outcome: "recorded", run: same } satisfies ClaimAnswer);
      // A press whose run has left the 30 kept is still the same press: answering it with a new run would start the job
      // twice. A kept run with this press but no record is from before presses carried a time, so its time cannot be
      // checked, and it is refused the same way rather than answered as this press.
      if (record !== undefined || same) return refuse(409, "already_pressed");
      // Any kept run still running holds the press, not only the newest: a clock claim that was skipped while the switch was
      // off can sit newer than a manual run that is still working, and would hide it.
      // A run that has been running longer than RUN_HOLDS_PRESS_MS lost its finish write and holds nothing.
      if (runs.some((run) => run.status === "running" && nowMs - Date.parse(run.at) < RUN_HOLDS_PRESS_MS)) {
        return refuse(409, "running");
      }
    }
    const key = keys.run(tenant, routineId, instant);
    const existing = kv.get<RoutineRun>(key);
    // A press that finds another run at this very second (a clock's) started nothing: answering that run would report
    // success for a press that has no run, so it is refused and the person presses again.
    if (existing && press !== undefined && existing.press !== press) return refuse(409, "try_again");
    if (existing) return ok({ outcome: "recorded", run: existing } satisfies ClaimAnswer);
    // Why the run will not start, in the order a person would ask: was it on, was everyone on, is its member on the
    // team and not paused alone (`heldFor`), has an operator counted in a shop its owner made (shop-waits.ts), did it
    // come in time, and did the switches and the owner allow it.
    const held = routine.paused ? "routine_paused" : heldFor(state.team, routine.member) ??
      (teamWaits(kv, tenant) ? NOT_COUNTED_IN : null);
    if (press !== undefined && (held || gate)) return refuse(409, (held ?? gate) as string);
    // At the cap a new press is refused, never admitted by pushing out a record whose press could still be retried: that
    // record's retry would then be taken as new and start the job twice. Only expired records are deleted on the way.
    if (press !== undefined && prunePresses(kv, tenant, routineId, judgedAt) >= PRESSES_KEPT) return refuse(429, "too_many_presses");
    const status: RunStatus = held ? "skipped" : late ? "missed" : gate ? "skipped" : "running";
    const reason = held ?? (late ? null : gate);
    const run: RoutineRun = { routineId, instant: iso(instant), status, ...(reason ? { reason } : {}),
      member: routine.member, at: iso(nowMs), ...(press !== undefined ? { press } : {}) };
    // The last finished run before this one, read before this one is written.
    const previous = [...kv.list<RoutineRun>({ prefix: keys.runs(tenant, routineId), reverse: true })]
      .map(([, earlier]) => earlier).find((earlier) => earlier.status === "done" && Date.parse(earlier.instant) < instant);
    kv.put(key, run);
    pruneRuns(kv, tenant, routineId);
    if (press !== undefined && isTime(pressedAt)) {
      kv.put(keys.press(tenant, routineId, press), { instant, pressedAt } satisfies PressRecord);
    }
    if (status === "running") {
      return ok({ outcome: "claimed", run, routine, since: previous?.instant ?? null } satisfies ClaimAnswer);
    }
    auditPutSync(kv, tenant, { actor: SYSTEM, action: "routine.ran", subject: { routineId },
      outcome: status === "missed" ? "missed" : "skipped", ...(reason ? { reason } : {}) }, "routine.ran");
    return ok({ outcome: "settled", run } satisfies ClaimAnswer);
  },

  /// `{ routineId, instant, status, reason?, taskId?, progress?, nowMs }`: how a claimed run's job ended. A run that
  /// already ended is answered as it is, so a retried finish changes nothing.
  "POST /routines/finish": (kv, tenant, body) => {
    const { routineId, instant, status, reason, taskId, progress, nowMs } = body;
    let cleanProgress: RunProgress | undefined;
    if (progress !== undefined) {
      if (!isRecord(progress) || !Object.keys(progress).every((key) => key === "sent" || key === "total") ||
          typeof progress.sent !== "number" || typeof progress.total !== "number" ||
          !Number.isSafeInteger(progress.sent) || !Number.isSafeInteger(progress.total) ||
          progress.total < 1 || progress.sent < 0 || progress.sent > progress.total) {
        return refuse(400, "invalid_request");
      }
      cleanProgress = { sent: progress.sent, total: progress.total };
    }
    if (typeof routineId !== "string" || !ROUTINE_ID.test(routineId) || !isTime(instant) || !isTime(nowMs) ||
        !(status === "done" || status === "failed" || status === "skipped") ||
        !(reason === undefined || (typeof reason === "string" && CODE.test(reason))) ||
        !(taskId === undefined || (typeof taskId === "string" && /^[A-Za-z0-9._:-]{1,256}$/.test(taskId)))) {
      return refuse(400, "invalid_request");
    }
    const key = keys.run(tenant, routineId, instant);
    const run = kv.get<RoutineRun>(key);
    if (!run) return refuse(404, "not_found");
    if (run.status !== "running") return ok({ run });
    const ended: RoutineRun = { ...run, status, ...(reason ? { reason } : {}), ...(taskId ? { taskId } : {}),
      ...(cleanProgress ? { progress: cleanProgress } : {}), at: iso(nowMs) };
    kv.put(key, ended);
    auditPutSync(kv, tenant, { actor: SYSTEM, action: "routine.ran", subject: { routineId, ...(taskId ? { taskId } : {}) },
      outcome: status, ...(reason ? { reason } : {}) }, "routine.ran");
    // Manut's feed says how a run that did its work ended, from the routine's member, by ids and a code only: never the
    // routine's name, which the owner typed. A skipped run says nothing there, as it changed nothing. `postSync` never
    // throws, so the run's own record above stands whatever happens to the post.
    if (status === "done" || status === "failed") {
      postSync(kv, tenant, { kind: status === "done" ? "routine.done" : "routine.failed", member: run.member, at: nowMs,
        opens: { routine: routineId }, params: { routineId, ...(taskId ? { taskId } : {}),
          ...(status === "failed" && reason ? { reason } : {}) } });
    }
    // `ended` is true only on the write that moved the run out of `running`, so a caller that counts endings (the push for
    // a failed job) is not told twice by a retried finish.
    return ok({ run: ended, ended: true });
  },

  /// `{ questionId, text, nowMs }`: the owner's answer to a first-week question, relayed by an operator. It becomes the
  /// owner's own fact through memory's `remember`, and the question keeps the fact's id, in one transaction.
  "POST /routines/answer": (kv, tenant, body, actor) => {
    const { questionId, text, nowMs } = body;
    if (typeof questionId !== "string" || !SHORT_ID.test(questionId) || !isTime(nowMs)) return refuse(400, "invalid_request");
    const state = readState(kv, tenant);
    const question = state.questions.find((candidate) => candidate.id === questionId);
    if (!question) return refuse(404, "not_found");
    if (question.factId !== undefined) return refuse(409, "already_answered");
    if (!actor) return refuse(400, "invalid_request");
    const remembered = rememberWithin(kv, tenant, text, nowMs, actor);
    if (!remembered.ok) return refuse(remembered.status, remembered.error);
    const fact: Fact = remembered.fact;
    question.factId = fact.id;
    question.answeredAt = iso(nowMs);
    kv.put(keys.state(tenant), state);
    audit(kv, tenant, actor, { action: "question.answered", subject: { questionId, factId: fact.id }, outcome: "ok" });
    return ok({ question, fact });
  },
};

/// How long everyone may be paused before Manut's feed reminds the owner (docs/design/redesign/flows/team.md, Pause
/// everyone: "A paused team for over 24h reminds you once, quietly, on the Manut page").
export const PAUSED_REMINDER_MS = 24 * 60 * 60 * 1000;

/// The long pause's reminder, posted when the feed is read (update-store.ts calls it before each read): once for each pause,
/// keyed by when it began, so a team paused for a week is reminded once, and paused again after a resume, once more. It is
/// dated when the 24 hours were over, not when it was read, so it sits in the feed where it happened. A pause has no event
/// at its 24th hour to post from, and the feed is where the reminder is read, so the read is when it is looked for.
export function pausedReminder(kv: SyncKvStorage, tenant: string, nowMs: number): void {
  const { team } = readState(kv, tenant);
  if (team.paused) remindPause(kv, tenant, team.since, nowMs);
}

/// The reminder for a pause that began at `sinceIso`, if it has lasted 24 hours by `nowMs`. Resume calls it too, before it
/// forgets when the pause began, so a long pause that ends before anyone reads the feed still leaves its one reminder.
function remindPause(kv: SyncKvStorage, tenant: string, sinceIso: string | null, nowMs: number): void {
  if (sinceIso === null) return;
  const since = Date.parse(sinceIso);
  if (Number.isNaN(since) || nowMs - since < PAUSED_REMINDER_MS) return;
  postSync(kv, tenant, { kind: "team.paused_long", member: "manut", at: since + PAUSED_REMINDER_MS, opens: { page: "team" },
    params: { since: new Date(since).toISOString(), hours: Math.floor((nowMs - since) / 3_600_000) },
    once: `paused:${since}` });
}

/// Part of the TenantObject's tenant wipe: the setup, every run and every removal approval.
export async function wipeRoutineTenant(storage: DurableObjectStorage, tenant: string): Promise<void> {
  const doomed = [keys.state(tenant), keys.createIds(tenant), ...(await storage.list({ prefix: keys.allRuns(tenant) })).keys(),
    ...(await storage.list({ prefix: keys.allFaces(tenant) })).keys(),
    ...(await storage.list({ prefix: keys.allPresses(tenant) })).keys(),
    ...(await storage.list({ prefix: `routine-removal:${enc(tenant)}:` })).keys(),
    ...(await storage.list({ prefix: `member-removal:${enc(tenant)}:` })).keys()];
  for (let i = 0; i < doomed.length; i += 128) await storage.delete(doomed.slice(i, i + 128));
}
