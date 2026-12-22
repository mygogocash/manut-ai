// What the Customize page asks of a runtime about the team's routines: what the team does on its own schedule. These are the
// ops behind the page's routines half (src/pages/CustomizePage.tsx, routines.ts). Like Mission Control's (mission.ts) and the
// memory ops (memory.ts), the shapes live here, beside the runtime, and `OpMap` in lib/protocol.ts extends them, so a runtime
// that does not answer one does not compile.
//
// The rules are `@manut/routine-rules`': what a routine is, how its timing is said, when it runs next, and that a routine that
// replies, sends, pays or deletes always asks first. A runtime applies them by calling that package, never with a copy of its
// own, and a refusal rejects with the package's reason as its code (`invalid_time`, `must_ask_first`, ...). What the API would
// refuse for a routine's shape is said once more below (`newRoutineRefusal`), by that package, so the connected runtime refuses
// it with nothing sent and Practice refuses the same routines.
//
// These ops are `routine.*`, not `routines.*`: `routines.list` is the older, per-member op behind a member's Schedule tab and
// takes a `bot`. These belong to the whole team and take none.
//
// The team is a shop's, and only its owner sees or changes it. `routine.list` says which shop it read (`shop`, null for the
// person's own sign-in while they are in no shop), and every change names the shop its list was read for, as the Connections and
// People ops do, so a change never lands on another shop because the switcher moved meanwhile. A runtime refuses a shop the
// person only helps at (`owner_only`) with nothing sent, and a shop that is not theirs (`not_found`).
//
// A page never fills a gap with a guess of its own. A runtime that does not know what a routine does or whether it asks first
// says `null`, and the page then shows nothing about it, never a claim either way. Times are seconds since the epoch, as
// everywhere in the protocol, although the package counts milliseconds: each runtime converts at its own edge.
import { createRoutine, describeTrigger, proposedTiming, type ActionKind, type RoutineRefusal, type Trigger } from "@manut/routine-rules";
import { t, type Key } from "../i18n";
import type { RemovalApproval } from "./removalIntent";

/** The most recent runs shown when a routine is opened (item 365; API keeps 30 in storage). */
export const RECENT_RUNS_LIMIT = 10;

/** Why a routine is currently off without being paused by hand: `"member_removed"` when its team member left (item 365),
 *  or `"draft"` when saved as a draft routine before the owner turns it on (#1126). */
export type RoutinePausedReason = "member_removed" | "draft";

/** Client create id shape for idempotent `routine.create` retries (`ADD_ID` in apps/api/src/routine-store.ts). */
export const CREATE_ID = /^[a-zA-Z0-9._-]{1,64}$/;

/** How many client create ids the API remembers per workspace (`CREATE_IDS_KEPT` in apps/api/src/routine-store.ts). */
export const CREATE_IDS_KEPT = 32;

/** Partial delivery progress for a run that sent some and not all (item 365: "2 of 3 sent"). */
export interface RunProgress {
  sent: number;
  total: number;
}

/** A routine as the Routines list shows it. */
export interface RoutineRow {
  id: string;
  /** what it does, in the owner's words ("Morning brief") */
  name: string;
  /** when it runs, as the runtime says it ("Every day at 08:00"). `@manut/routine-rules` says it in English only, so a
   *  runtime that uses it shows English in every language until the package takes a locale. */
  when: string;
  /** what kind of work it is, or null when the runtime does not know (a schedule read from the API only says what to do) */
  action: ActionKind | null;
  /** true when it always asks the owner before it acts; false when it may run without asking (a brief or a draft, which
   *  only the owner sees); null when the runtime cannot say, which the page shows as nothing */
  asksFirst: boolean | null;
  /** switched on: it runs at its times. A paused routine is off and has no next run. */
  enabled: boolean;
  /** when it next starts, in seconds; null for a routine that is off, for one that waits on an event (stock) and for one the
   *  runtime cannot time */
  next: number | null;
  /** the time zone `when` and `next` are in */
  timeZone: string;
  /** whether `routine.remove` can take it away: one of the team's routines. A schedule of the shop's own, which the connected
   *  runtime shows as a routine, is never changed from a session, so it cannot be removed. */
  removable: boolean;
  /** the owner's standing allowance on this routine (item 237j, packages/approval-core allowance.ts): during this night window
   *  only, a reply that only says where a customer's order is goes out without asking. null when it is off, was taken back, or
   *  the runtime does not know, which the page shows as the routine asking first, never as a claim that it does not. `since` is
   *  when the owner turned it on, in seconds. The window is the one copied from the routine when it was turned on. */
  nightReplies: { from: string; to: string; timeZone: string; since: number } | null;
  /** whether the owner may turn night replies on for this routine: a reply routine whose time is a window that crosses midnight.
   *  False when the runtime cannot say, so the page never offers a switch the API would refuse. */
  nightRepliesAllowable: boolean;
  /** the night the owner would agree to, from the routine's own window, for the words of the confirm before the allowance exists
   *  (`when` says only where a night starts, not where it ends). null when the routine is not allowable. */
  nightWindow: { from: string; to: string } | null;
  /** how its newest run went (item 237t): the run, `null` when it has never run, or `"unknown"` when the runtime could not read it
   *  (an API that sends none, or one this build cannot read), which the page says differently from never. Left out for a row that
   *  has no runs the runtime can report (a shop schedule), which the page shows no line for. */
  lastRun?: RoutineLastRun | null | "unknown";
  /** up to the newest `RECENT_RUNS_LIMIT` (10) runs of this routine, newest first (item 365; API keeps 30). Omitted when the
   *  runtime cannot report runs for this row (a schedule, or an older API whose last run could not be read). */
  recentRuns?: RoutineLastRun[];
  /** which team member runs this routine (`nam`, `pim`, `ton`), or null when unknown */
  member?: string | null;
  /** why the routine was turned off automatically (item 365: `"member_removed"` when its team member was removed), or null when on
   *  or paused by hand */
  pausedReason?: RoutinePausedReason | null;
  /** true when the routine itself is switched on but held by Pause everyone on the team (item 365) */
  pausedWithEveryone?: boolean;
  /** true when a run of this routine currently has an open ask waiting for the owner in Needs you (item 365) */
  waitingForYou?: boolean;
  /** whether the owner is offered night replies for this routine now (item 237p, `@manut/member-grants`' offer.ts): its asks were
   *  approved unchanged five times in a row, it is allowable, none holds and no Not now rests. It grants nothing: the card on the
   *  Manut page only opens the night-replies confirm above. False when the runtime cannot say. */
  allowanceOffer: boolean;
  /** optional client idempotency key supplied on creation (`POST /v1/routines` `createId`, #1126) for exact reconciliation */
  createId?: string;
}

/** The statuses a routine's run has (`RunStatus` in apps/api/src/routine-store.ts). */
export const RUN_STATUSES = ["running", "done", "failed", "skipped", "missed"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** One run of a routine as the list shows it: how it went, when it was meant for (seconds), why as the runtime's code (never words),
 *  the job it started, which See the run opens, and partial delivery progress when it sent some and not all. */
export interface RoutineLastRun {
  status: RunStatus;
  at: number;
  reason: string | null;
  job: string | null;
  progress?: RunProgress | null;
}

/** Merges a run into an existing recent-runs list (newest first, deduped by job or instant, capped at `RECENT_RUNS_LIMIT`). */
export function mergeRecentRuns(existing: readonly RoutineLastRun[] | undefined, run: RoutineLastRun): RoutineLastRun[] {
  const rest = (existing ?? []).filter((one) => (run.job !== null && one.job !== null ? one.job !== run.job : one.at !== run.at));
  return [run, ...rest].sort((a, b) => b.at - a.at).slice(0, RECENT_RUNS_LIMIT);
}

/** A routine Manut read from the owner's words, to show as a card the owner confirms (item 237t). It is only a proposal: nothing is
 *  kept until the owner adds it with `routine.create`, which is sent `name`, `action` and `trigger` and never `asksFirst`. `when` is
 *  the timing in the package's words, and `asksFirst` the package's own answer for this kind of work. */
export interface RoutineProposal {
  name: string;
  action: ActionKind;
  trigger: Trigger;
  when: string;
  timeZone: string;
  asksFirst: boolean;
}

/** The card for a reading of the owner's words, made by the package: `createRoutine` with the words as the name, and a night window
 *  kept only for a reply (`proposedTiming`), so `asksFirst` is the package's own answer for the kind of work and never the reader's.
 *  Null when the package would refuse it. Practice's reader and the connected runtime's model both end here (items 237t, 237t2).
 *  Without a zone it is the package's own, which is also the zone the API gives a routine `routine.create` sends none for. */
export function proposalOf(name: string, action: ActionKind, trigger: Trigger, timeZone?: string): RoutineProposal | null {
  const made = createRoutine({ id: "proposal", name, action, trigger: proposedTiming(action, trigger), ...(timeZone ? { timeZone } : {}) });
  if (!made.ok) return null;
  const { routine } = made;
  return { name: routine.name, action: routine.action, trigger: routine.trigger, when: describeTrigger(routine), timeZone: routine.timeZone, asksFirst: routine.asksFirst };
}

/** What a new routine is made of, as the form gives it. */
export interface NewRoutine {
  name: string;
  action: ActionKind;
  trigger: Trigger;
  /** left out, a routine that replies, sends, pays or deletes asks first and a brief or a draft does not */
  asksFirst?: boolean;
  /** explicit IANA time zone so the saved routine matches the preview */
  timeZone?: string;
  /** team member assigned to run this routine (`nam`, `pim`, `ton`) */
  member?: string;
  /** when true, saved paused with `pausedReason: "draft"` and no clock until resumed */
  draft?: true;
  /** stable idempotency key so retrying after an unknown save outcome creates at most one routine */
  createId?: string;
}

/** How many routines one shop's team keeps (`MAX_ROUTINES` in apps/api/src/routine-store.ts); a new one past it is refused
 *  `full`. */
export const MAX_ROUTINES = 50;

/** What the package refuses a new routine for, and what the API refuses besides: `invalid_request` for an `asksFirst` that is
 *  neither true nor false. */
export type NewRoutineRefusal = RoutineRefusal | "invalid_request";

/** The API's first refusal of a new routine's shape, in the order it checks (`buildRoutine` in apps/api/src/routine-setup.ts), or
 *  null when it would take it: the package's own (`createRoutine`, so a routine that replies, sends, pays or deletes and says it
 *  need not ask is `must_ask_first`, never quietly changed). The form sends no time zone and no member, so those refusals are
 *  the API's alone. A runtime refuses with it before sending. */
export function newRoutineRefusal(p: {
  name: unknown;
  action: unknown;
  trigger: unknown;
  asksFirst?: unknown;
  timeZone?: unknown;
  draft?: unknown;
  createId?: unknown;
}): NewRoutineRefusal | null {
  if (p.asksFirst !== undefined && typeof p.asksFirst !== "boolean") return "invalid_request";
  if (p.draft !== undefined && p.draft !== true) return "invalid_request";
  if (p.createId !== undefined && (typeof p.createId !== "string" || !CREATE_ID.test(p.createId))) return "invalid_request";
  const made = createRoutine({
    id: "preview",
    name: p.name as string,
    action: p.action as ActionKind,
    trigger: p.trigger as Trigger,
    ...(p.timeZone === undefined ? {} : { timeZone: p.timeZone as string }),
    ...(p.asksFirst === undefined ? {} : { asksFirst: p.asksFirst }),
  });
  return made.ok ? null : made.reason;
}

/** Every refusal a new routine can get, the package's and the API's (`unknown_member` and `wrong_member` are the API's alone, and the
 *  form sends no member), in words of the owner's. Said once, here: the New routine form says what is wrong with what the owner chose
 *  by it, and the connected runtime says what the API refused by it. `invalid_id` and `invalid_request` are a call that went wrong, not
 *  a form that did, so they have none of their own. */
const PROBLEMS = new Map<string, Key>([
  ["invalid_name", "routines.problem.name"],
  ["invalid_action", "routines.problem.action"],
  ["invalid_trigger", "routines.problem.trigger"],
  ["invalid_time_zone", "routines.problem.zone"],
  ["invalid_weekdays", "routines.problem.weekdays"],
  ["invalid_time", "routines.problem.time"],
  ["invalid_day", "routines.problem.day"],
  ["invalid_window", "routines.problem.window"],
  ["invalid_threshold", "routines.problem.threshold"],
  ["must_ask_first", "routines.problem.mustAsk"],
  ["unknown_member", "routines.problem.member"],
  ["wrong_member", "routines.problem.member"],
]);

/** What is wrong with a new routine, in the owner's words, by the reason the package or the API gave; null for a reason with no
 *  words of its own. */
export const problemWords = (reason: string): string | null => {
  const key = PROBLEMS.get(reason);
  return key ? t(key) : null;
};

/** The timing as the API reads it, with only the fields its kind has, so nothing a caller left on the object goes with it. Only
 *  for a timing `newRoutineRefusal` took. */
export function triggerBody(t: Trigger): Trigger {
  switch (t.kind) {
    case "daily":
      return { kind: "daily", at: t.at };
    case "weekly":
      return { kind: "weekly", weekdays: [...t.weekdays], at: t.at };
    case "monthly":
      return { kind: "monthly", day: t.day, at: t.at };
    case "window":
      return { kind: "window", from: t.from, to: t.to };
    case "stockBelow":
      return { kind: "stockBelow", threshold: t.threshold };
  }
}

export interface RoutineOps {
  /** Every routine of the team, in the order they were made, and the shop they were read for (null while the person is in no
   *  shop). Refused `owner_only` for a shop the person only helps at. */
  /** `fresh`: a read made after this request, never the kept one: the Allow check of an offered allowance needs the API's word now, and a
   *  read that cannot be made fails it (item 237p). */
  "routine.list": { params: { fresh?: boolean }; result: { shop: string | null; routines: RoutineRow[] } };
  /** Makes a routine, switched on, for `shop` (as `routine.list` named it). `asksFirst` is optional: left out, a routine that
   *  replies, sends, pays or deletes asks first and a brief or a draft does not. Saying `false` for one that must ask is
   *  refused (`must_ask_first`), never quietly changed. */
  "routine.create": { params: { shop: string | null } & NewRoutine; result: { routine: RoutineRow } };
  /** Switches a routine off. It stops running and has no next run. Pausing a paused routine changes nothing. */
  "routine.pause": { params: { shop: string | null; routine: string }; result: { routine: RoutineRow } };
  /** Switches it on again; its next run is worked out from now. */
  "routine.resume": { params: { shop: string | null; routine: string }; result: { routine: RoutineRow } };
  /** The owner's "night replies" switch, on: during the routine's own night window only, a reply that only says where a customer's
   *  order is (an order the shop found, no money, refund, payment, apology, cancel words or links, at most 400 characters) is sent
   *  without asking. Everything else still asks first. Off for every shop until the owner turns it on, and only for a reply
   *  routine whose window crosses midnight (refused `not_a_reply_routine` or `not_a_night_window` otherwise). Refused `owner_only`
   *  for a shop the person only helps at, since a helper may decide a reply but not decide that replies need nobody. Turning it on
   *  when it is on answers the routine unchanged. */
  "routine.allowNightReplies": { params: { shop: string | null; routine: string }; result: { routine: RoutineRow } };
  /** Takes the allowance back at once; that only narrows what goes without asking, so it needs no confirm. Turning it off when it
   *  is off answers the routine unchanged. */
  "routine.stopNightReplies": { params: { shop: string | null; routine: string }; result: { routine: RoutineRow } };
  /** The owner's Not now on the night replies offered for this routine (item 237p): grants and revokes nothing, and rests the offer
   *  for 30 days. Refused `owner_only` for a workspace the person only helps at. */
  "routine.declineOffer": { params: { shop: string | null; routine: string }; result: { routine: RoutineRow } };
  /** Opens the exact removal ask for one routine, by its id and the name the owner saw (item 238b): nothing is removed. Only
   *  Customize's Remove question opens one, and only its destructive press settles yes. */
  "routine.removal": { params: { shop: string | null; routine: string; name: string }; result: RemovalApproval };
  /** Settles that ask once: the owner's Remove (`approve`), or Cancel, Escape or a press outside (not `approve`). */
  "routine.removalDecision": { params: { shop: string | null; approval: RemovalApproval; approve: boolean }; result: Record<string, never> };
  /** Takes a routine away, with its runs and its clock, consuming the settled yes `approval` names. Refused `approval_required`
   *  without one. The answer names the routine and holds none of it. Refused `not_found` for one the shop no longer has. */
  "routine.remove": { params: { shop: string | null; routine: string; approval?: string }; result: { routine: string } };
  /** Reads the owner's words as a routine and answers it as a proposal to confirm (item 237t); nothing is kept. `request` is the page's
   *  id for this one Enter, made before the call, so a second delivery of it spends the workspace's allowance once (item 237t2).
   *  Refused `unclear_when` or `unclear_what` when the words do not say when it runs or what kind of work it is, `unclear` when the
   *  reading could not be told at all, and `too_long` past `MAX_WORDS`. The connected runtime reads them through the allowance and is
   *  refused besides `allowance_off`, `allowance_used`, `allowance_unreachable` or `consent_required`, `unconfirmed` when the answer
   *  was lost (the call may have been made), and `needs_model` only from an API with no model to ask. */
  "routine.propose": { params: { shop: string | null; words: string; request: string }; result: { proposal: RoutineProposal } };
  /** Runs one routine now, for the owner (item 237t): Run it again. `press` is the id of the one press, so the same press sent twice
   *  is one run, and `pressedAt` the time it was made (epoch milliseconds), sent unchanged with every retry of that press: the API binds
   *  it to the id and refuses `press_expired` a press older than an hour (docs/decisions/crpress-press-expiry.md). Refused `running`
   *  while its run is still running, and with the hold's reason (`routine_paused`, `team_paused`, ...) when it would not start.
   *  Whatever the run drafts that replies, sends, posts, pays or deletes asks the owner as any run's does. */
  "routine.run": { params: { shop: string | null; routine: string; press: string; pressedAt: number }; result: { run: RoutineLastRun } };
}

/** The id of one press of Run it again (`PRESS_ID` in apps/api/src/routine-store.ts). */
export const RUN_PRESS = /^[a-zA-Z0-9._-]{1,64}$/;

/** Whether `value` is a press's time as the API takes it: whole epoch milliseconds above zero. */
export const isPressTime = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/** The reasons a run gives, or a refusal of Run it again gives, that have words of their own: the codes `RoutineRun.reason` lists in
 *  apps/api/src/routine-store.ts and the switches' (`routines_off`, `cloud_off`). */
const RUN_REASONS = new Set(["routine_paused", "team_paused", "member_off", "member_paused", "not_counted_in", "consent_required",
  "nothing_to_answer", "messages_unavailable", "routines_off", "cloud_off", "job_error"]);

/** Why a run did not go, in the owner's words, by its code; null for a code with none, which the page says in general words. */
export const runReasonWords = (code: string): string | null => (RUN_REASONS.has(code) ? t(`routines.run.why.${code}` as Key) : null);

/** The most a routine said in words may be: the package's longest name, counted as it counts one (code points), since the words
 *  become the routine's name. */
export const MAX_WORDS = 80;
