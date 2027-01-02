// What Mission Control asks of a runtime: a job and how it went, the shop's activity log, and Pause everyone. These are
// the ops behind the job view, the activity log and the pause page (src/pages/Job*, Activity*, Pause*). The shapes live
// here, beside the runtime, and `OpMap` in lib/protocol.ts extends them, so a runtime that does not answer one does not
// compile (both hosts type their handler tables against every op) and a screen asks through the same typed seam.
//
// Everything a page shows is in these shapes and nothing else: a page never fills a gap with a number of its own, so a
// runtime that has no cost for a step says `null` and the page shows no cost. Times are seconds since the epoch, as
// everywhere in the protocol. Money is integer satang, never a float.

import type { Key } from "../i18n";
import type { RemovalApproval } from "./removalIntent";
import type { LiveStepKind, LiveStepPageKind, LiveStepSourceRef, LiveStepStatus } from "../../../../packages/agent-events/src/liveSteps";
import type { MultiJobPlan, MultiJobSummary } from "../../../../packages/team-mail/src/multiJob";

/** The members a shop's owner can add to the team, each from its template (item 237e; `@manut/shop-templates`' members past
 *  Buddy, who always leads, and apps/api's workers): the name each goes by and what each does, in the onboarding's words. Kit
 *  has no job in a shop yet, so it is not offered. The connected runtime names its members from here, and the Team page offers
 *  the ones not on the team. */
export const MEMBER_TEMPLATES: Readonly<Record<string, { name: string; role: Key }>> = {
  nam: { name: "Nam", role: "onb.team.sales" },
  pim: { name: "Pim", role: "onb.team.content" },
  ton: { name: "Ton", role: "onb.team.books" },
};

/** The member's name that stands for the shop's owner in the activity log ("You"). No member can be called this. */
export const OWNER = "you";

/** Where a job stands, and each step of its timeline. `proposed` waits for the owner; `paused` is what Pause everyone
 *  does to a job that was running; `drafted` is a job that wrote a draft for the owner to read and sent nothing (the
 *  connected runtime's members draft and never send); `unconfirmed` means an approved action was handed to its provider
 *  and its outcome could not be confirmed, so it is neither failed nor done and must not be retried blindly. */
export type JobStage = "proposed" | "approved" | "working" | "paused" | "sent" | "checked" | "failed" | "unconfirmed" | "cancelled" | "partly" | "drafted";

export interface JobStep {
  stage: JobStage;
  /** when the job reached it */
  at: number;
}

/** A job as History, Home and a member's page list it. */
export interface JobRow {
  id: string;
  title: string;
  /** the team member who does it */
  bot: string;
  stage: JobStage;
  /** when it last moved: the time of its latest step */
  at: number;
  /** the task document's revision, when the API gave one: it rises on every committed write, so History's search reads a job
   *  again after an edit that moved neither `at` nor `stage` */
  rev?: number;
  /** Show older read it, so it is told as it stood then: only the newest read is read again. It is listed with the others, and no screen
   *  says from it what is so now, who works or who needs a look (docs/runtime-adapter.md, "Older tasks"). Left out for every other job. */
  older?: true;
  /** how long the work took, not counting waits for the owner, as the job's own page says it. Left out (or null) while the work goes on,
   *  and wherever the runtime does not know. */
  tookSeconds?: number | null;
  /** On a stopped job: none of it went out, and the runtime knows that for certain. Left out when something did, may have or still can,
   *  and by a runtime that cannot tell, so no screen says "Nothing was sent" on a guess. */
  unsent?: true;
}

/** How a message to one customer stands. `waiting` has not gone out yet. */
export type RecipientStatus = "waiting" | "delivered" | "read" | "failed";

/** A customer the job wrote to. A job that wrote to nobody (a summary for the owner, a draft) has none. */
export interface JobRecipient {
  name: string;
  status: RecipientStatus;
}

/** How a step of the trace ended; null while the step has no verdict (most steps just run). `stopped` is a step a stop ended
 *  before it finished (Connected's `cancelled` outcome), which the canvas strikes through rather than ticks (item 325).
 *  `skipped` is a failed step the owner chose to Skip (item 237o): it did not happen, and the job says Partly done. */
export type TraceResult = "pass" | "fail" | "running" | "stopped" | "skipped";

/** What the owner can ask of a job after it ended badly (item 237o; flows/team.md "Watch a job", Error and Partial): `retry`
 *  tries the step that failed once more, `skip` leaves it undone and goes on, and `restart` starts a stopped job again from the
 *  start. Each is the owner's own press: nothing is ever retried by itself (flows/approvals.md, Error). */
export type JobNextAct = "retry" | "skip" | "restart";

/** Structured live step metadata reported by the cloud worker (items 384b, 384c, 385b/385c, 385d). */
export interface TraceLiveMeta {
  readonly kind: LiveStepKind;
  readonly status: LiveStepStatus;
  readonly member?: string;
  readonly page?: LiveStepPageKind;
  readonly refId?: string;
  readonly sources?: readonly LiveStepSourceRef[];
  readonly customerMasked: boolean;
  readonly askedMember?: string;
  readonly mailMessageId?: string;
  readonly partId?: string;
}

/** One tool call or model call of a job, for the developers' view. */
export interface TraceStep {
  tool: string;
  /** what the step found or did, in a few words */
  found: string;
  ms: number;
  /** integer satang this step cost, or null when it cost nothing */
  costSatang: number | null;
  /** tokens a model step used, or null */
  tokens: number | null;
  result: TraceResult | null;
  /** what the member saw at this step, in plain words, when the runtime keeps step snapshots for Replay (item 325b);
   *  absent when the runtime only records the summary in `found` */
  saw?: string;
  /** stable step id from the live service (item 384b); used for idempotent deduplication across redeliveries */
  stepId?: string;
  /** true ONLY when the live service explicitly confirmed this step finished (item 384b); fail-closed on the canvas */
  confirmedDone?: boolean;
  /** structured live step envelope for the desk, page-line attribution (384c), peer asks (385c), and multi-part jobs (385d) */
  live?: TraceLiveMeta;
}

/** A job, whole: what the owner reads on top of its page and what a developer reads under the hood. */
export interface Job extends JobRow {
  /** what the owner asked for, in the owner's words */
  goal: string;
  /** the rule the owner could keep from this job, as the end of "Do this whenever …" ("parcels are late"); null when
   *  the job is not one a rule could repeat */
  again: string | null;
  steps: JobStep[];
  /** what happened, in one or two sentences */
  summary: string;
  recipients: JobRecipient[];
  /** integer satang the whole job cost; the sum of its steps' */
  costSatang: number;
  /** how long the work took, not counting waits for the owner; null while it still runs or when it is not known */
  tookSeconds: number | null;
  trace: TraceStep[];
  /** who the page's "Ask about this job" goes to, a new conversation with them, when it is not the member who did the job: on
   *  Connected a member has no conversations, so the question goes to Buddy. Absent: the member. */
  askTo?: string;
  /** the owner may ask for it again with a note (`jobs.redo`): a member's job, not running, at a shop the person owns */
  redo?: boolean;
  /** the words a member wrote for the owner to read, as they wrote them, when the job drafted something: what the canvas
   *  beside the chat shows at full size (item 325). Absent when it drafted nothing. A draft is never sent from there: anything
   *  that goes out asks first, through the approval the member's own work raises. */
  draft?: string;
  /** what the runtime can do next for this job, where it has a road for it (`jobs.next`; items 237o, 237o2). Absent where it has
   *  none (on Connected, a task that is no member's job), and the canvas then says so rather than draw a button that would only be
   *  refused. Empty where it has the road and nothing is left for this job (a failed step already skipped, a job done). */
  next?: JobNextAct[];
  /** plain-word labels for steps the member plans to take next, when the runtime knows them (item 325b). Drawn hollow
   *  after the current step while the job is still going; absent when the runtime does not report upcoming steps, and
   *  never invented by the page. */
  plannedSteps?: string[];
}

/** The kinds the activity log filters by, in the order its chips show them. */
export const ACTIVITY_KINDS = ["msg", "money", "post", "code", "signin", "settings"] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** `drafted`: a member wrote something for the owner to read in the app, and nothing left it. `failed`: an approved action the
 *  API settled as refused (item 360): of a LINE reply, nothing went out; of any other, nothing is known to have. `unconfirmed`:
 *  an approved action that was handed to its provider and whose outcome nobody can state, because the answer was lost or
 *  doubtful (the API's `unknown`); it is neither failed nor done, and the log never says either. */
type ActivityStatus = "sent" | "checked" | "posted" | "used" | "changed" | "needs_you" | "drafted" | "failed" | "unconfirmed";

/** The words an event holds: a customer's message (private, hidden until the owner shows it and kept out of exports
 *  unless they choose it) or the shop's own post (public, so shown). */
interface ActivityText {
  body: string;
  private: boolean;
}

export interface ActivityEvent {
  id: string;
  at: number;
  /** a member's name, or `OWNER` */
  who: string;
  kind: ActivityKind;
  /** what happened, as a sentence */
  title: string;
  /** what it was about ("Replies about late parcels") */
  item: string;
  /** the job the item opens, when it is one */
  job: string | null;
  /** how it was allowed, in words: that the owner approved it ("You approved it"), that a standing allowance did ("Allowance: ..."),
   *  or that it was approved with no name given (item 360) */
  approval: string;
  status: ActivityStatus;
  /** where it happened ("LINE Official Account") */
  where: string;
  /** whether it can be undone, and how */
  undo: string;
  /** one more line, or "" */
  note: string;
  text: ActivityText | null;
}

/** A job Pause everyone stopped or would stop, with what has already gone out of it. */
export interface PausedJob {
  id: string;
  title: string;
  bot: string;
  /** replies (or other messages) already sent of all it will send; null when the job sends nothing */
  out: { sent: number; total: number } | null;
  /** true when a request of the job waits for the owner in Needs you. Where a pause stops jobs at their next safe point
   *  (`holds: "jobs"`), such a job is not stopped while it waits: a pause never cancels or answers an ask. */
  waiting?: boolean;
}

export interface TeamState {
  paused: boolean;
  /** when everyone was paused; null while nobody is */
  since: number | null;
  /** the members a pause stops. The lead (the default member) keeps answering, so the owner can ask why. */
  members: string[];
  /** routines that skip their runs while paused */
  routines: number;
  /** the jobs running now, or while paused the ones that were running when it began */
  running: PausedJob[];
  /** What a pause holds on this runtime, so the page says only what it does. Absent or `team`: every member stops at the
   *  next safe point and nothing expires while paused (the design canvas's pause, as Practice runs it). `routines`: the
   *  team's routines skip their runs and nothing else changes (apps/api's Pause everyone): a job already running finishes,
   *  `running` is the jobs running now, and a request in Needs you keeps its own expiry. `jobs` (apps/api's pause since item
   *  239, which says so with the team's `jobs: "safe_point"`): the routines skip their runs and every running job stops at
   *  its next safe point, except one whose request waits for the owner, which keeps waiting; `running` is the jobs still
   *  running, and a request in Needs you keeps its own expiry. */
  holds?: "team" | "routines" | "jobs";
  /** The members the owner can add to the team from their templates, not on it yet (item 237e: the owner, 4 Dec 2026, "just
   *  make it as template to let user spawn so not prebuilt for them"). Present only where the runtime lets the owner choose the
   *  team (`team.add`, and removal through the shared removal approval); absent in Practice, whose sample team is fixed. */
  templates?: string[];
  /** Each member the owner paused alone, with when it began (seconds), as `since` is for everyone. Present, empty while nobody is,
   *  only where the runtime pauses one member (`team.pauseMember`, the redesign's "Pause or remove one member"); absent where it
   *  cannot, and the page then draws a member's Pause unavailable. A member paused alone is held as Pause everyone holds the team
   *  (`holds` says how), and its requests stay in Needs you, answerable. */
  pausedMembers?: Record<string, number>;
  /** Maximum AI team members the workspace's plan allows, when configured by the API (item 327b). Absent when uncapped. */
  memberLimit?: number;
}

/** What a list of the shop's work (`jobs.list`, `activity.list`) says about the work it does not hold: `more` when the shop has
 *  older work than the list holds, so a screen offers Show older (`jobs.older` reads the next page of it), and `end` once Show
 *  older has read the last page, so the list is everything the shop has. A list that says nothing holds all the work there is,
 *  as Practice's always does. */
export type OlderState = "more" | "end";

export interface MissionOps {
  "jobs.list": { params: Record<string, never>; result: { jobs: JobRow[]; older?: OlderState } };
  "jobs.get": { params: { job: string }; result: Job };
  /** Reads the multi-member job plan that `job` (a groupId or any child taskId) belongs to (item 385d), or null when it is a
   *  single-member job or the server does not expose `/v1/jobs/multi` yet. */
  "jobs.multi": { params: { job: string }; result: { plan: MultiJobPlan | null; summary: MultiJobSummary | null } };
  /** Replay as a test: the job done again as a new job that only drafts and sends nothing (no recipients, no rule to keep), so
   *  the owner can see how it would go today without anything leaving the shop. It answers the new job, which History lists. It
   *  is refused `paused` while Pause everyone holds the job's member, since a pause starts nothing new. Practice answers it;
   *  the connected runtime says Not yet until the API has a route that runs a task as a draft (item 237a). */
  "jobs.replay": { params: { job: string }; result: Job };
  /** Reads the next page of the shop's older work, from where the newest read stopped or the last page ended, and answers where
   *  that leaves the list. The lists it changes (`jobs.list`, `activity.list`) are read again by the screen that asked. It is
   *  refused `offline` while only a kept read is shown or the API cannot be reached, and `unavailable` for a page that cannot be
   *  read; either way the work already listed stays as it was. */
  "jobs.older": { params: Record<string, never>; result: { older: OlderState } };
  /** Do it again with a note (item 238g): the member does the job again on the same task, the note the owner's words to the model.
   *  Only for a job whose view says `redo`. It answers once the run ended: a new draft, or why the run failed. Refused in words while
   *  the job runs (`running`), for a job that is not done again (`not_redoable`), while everyone is paused, and for a blank or long
   *  note (`invalid_note`). A redo that got no answer is never sent again: a second would start a second run. */
  "jobs.redo": { params: { job: string; note: string }; result: { outcome: "drafted" } | { outcome: "failed"; reason: string } };
  /** Newest first. `keptMonths` is how long the shop's log keeps an event before it is deleted for good, or null when the
   *  runtime keeps no fixed span (the connected runtime's events are the shop's tasks, kept until the shop deletes them). */
  "activity.list": { params: Record<string, never>; result: { events: ActivityEvent[]; keptMonths: number | null; older?: OlderState } };
  "team.state": { params: { shop?: string }; result: TeamState };
  /** Stops every member at the next safe point and starts nothing new. Unsends nothing, takes no page offline. */
  "team.pause": { params: { shop?: string }; result: TeamState };
  "team.resume": { params: { shop?: string }; result: TeamState };
  /** Pause everyone's hold for one member (never the lead): its routines skip and nothing new starts for it, until
   *  `team.resumeMember`. It answers nothing and cancels nothing the member asked. Owner only. */
  "team.pauseMember": { params: { member: string; shop?: string }; result: TeamState };
  "team.resumeMember": { params: { member: string; shop?: string }; result: TeamState };
  /** Stops one running job at its next safe point (the connected runtime: `POST /v1/jobs/stop`, the owner's). Nothing already sent is
   *  taken back, and the job can run again. `already` is true when the job had stopped before the stop reached it (the API's
   *  `not_running`), which is not a failure: the screen says so and reads the job again. */
  "jobs.stop": { params: { job: string }; result: { job: string; already: boolean } };
  /** The owner's own next step for a job that failed, stopped part-way or was cancelled (item 237o): `retry` the step that
   *  failed, `skip` it, or `restart` a stopped job. `id` is the press's own, made once: a second delivery of the same id does
   *  nothing more and answers `already`. `at` is the job's latest move as the screen read it, so a press made on an older view
   *  is refused `moved` rather than acting on a job that has changed since. A step that sends, posts, pays or deletes never runs
   *  from here: it asks again, with a new request in Needs you, and an earlier answer is never reused. `job` is the job to show
   *  next (a restart is a new run, and the old one is kept). Refused `not_offered` for an act the job's `next` does not list,
   *  `paused` while its member is held (Connected: `team_paused`, `member_paused`, `member_off`), and `moved` on Connected too when the
   *  API finds the job moved before the press reached it (`POST /v1/jobs/next`, item 237o2). A press whose answer was lost is `unknown`:
   *  the screen keeps its id and may send it again; the runtime sends the press it kept for the job as it first went, and the API answers
   *  it once while it still keeps the press (its newest 100). A press that never reached the API has no record there. */
  "jobs.next": { params: { job: string; act: JobNextAct; id: string; at: number }; result: { job: string; already: boolean } };
  /** Adds a member to the viewed shop's team from its template (one of `TeamState.templates`). Optional `addId` lets a lost-reply
   *  retry tell our own add (`alreadyAddedByThisRequest: true`) from another device's race win (`409 already_on`, item 327b). */
  "team.add": { params: { member: string; shop?: string; addId?: string }; result: TeamState & { alreadyAddedByThisRequest?: boolean } };
  /** Opens the shared removal approval for exactly this member; `team.removalDecision` settles it once, and `team.remove`
   *  takes the member off only with that yes, consumed in the same write. Nothing of the member's is deleted. */
  "team.removal": { params: { member: string; shop?: string }; result: RemovalApproval };
  "team.removalDecision": { params: { approval: RemovalApproval; approve: boolean; shop?: string }; result: Record<string, never> };
  "team.remove": { params: { member: string; approval: string; shop?: string }; result: TeamState };
  /** One member's powers as the owner chose them in the viewed shop (item 237m): the powers set to Never. Owner only. A runtime
   *  that keeps no choice answers `unknown_op`, and the member's page then shows no choice at all. */
  "team.powers": { params: { member: string; shop?: string }; result: MemberPowers };
  /** Sets one power of one member to Never, or back to Asks first (`ask`). Owner only; Allowed is never taken for a write
   *  (`mayChoose` in @manut/member-grants). Setting Never withdraws that power's asks still waiting, so none of them can be
   *  approved after it (`prompt.expired`, `cancelled`). The same choice made twice changes nothing. */
  "team.setPower": { params: { member: string; power: string; answer: PowerChoice; shop?: string }; result: MemberPowers };
}

/** What a person can choose for one of a member's write powers today (item 237m). */
export type PowerChoice = "ask" | "never";

/** One member's choices as the runtime keeps them: the powers set to Never, in the roster's order. */
export interface MemberPowers {
  member: string;
  never: string[];
}
