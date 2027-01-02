// The connected runtime's one host per page, as `MockHost` is the demo's: every client the app opens (the store's,
// Settings' short-lived ones, the session views') talks to the same host, so the shop is read once for all of them.
//
// The host keeps the latest read of the shop in memory, and on disk through the offline cache (cache.ts) after every
// good read. It reads the shop again every minute while anyone is connected, and turns what changed between two
// reads into the protocol's events: a new action waiting for the owner is an ask, one that was decided or expired
// leaves Needs you, a new task or attention item appears. The changes of a task already listed show when the list is
// read again; following tasks live is the streaming slice (docs/runtime-adapter.md).
//
// Its link to the API is one of: connecting (the first read), open, signed out, offline, or unavailable (the API
// answered 5xx or something unreadable). Clients follow it. When a read fails because the API is offline or not
// answering, the last good read stands in for the shop instead of an empty screen: the one this run made, else the one
// an earlier run kept on disk, if it is no more than 7 days old. `cache` says which (showing it and when it was read,
// too old to show, or none), the mode line says so in words, and the runtime stays open. A runtime with nothing to show
// is closed to the store, which marks its chats stale and reads everything again when the runtime opens (store.ts
// `resync`); the runtime also closes and opens once when the API answers again after a kept read stood in, so a read
// after an outage replays nothing but which asks are over: the app's own re-read brings everything else back.
//
// Its main write is answering an ask (`approval.respond`), and only through the API's decide route, where approval-core
// settles each request once with the role the session carries (`answer`; never a second way round, CLAUDE.md). The
// answer names the option by what it does and the revision the card showed, nothing else; the card is marked answered
// only when the API says so; and after any answer the shop is read again, so the card closes in the API's words
// ("Already decided by Mint at 19:42"). The owner's other everyday writes are the team's: making, pausing, resuming and removing
// one of its routines, and Pause everyone, each through apps/api's own routines routes with the owner session of the shop the
// change names (`change`; the shop its list was read for, never the one viewed by then). What the team knows has its own ops,
// with the same session and rules (memory.ts). None of them sends, posts or pays, the only deletions are the owner's own (a
// routine, a fact), which the page asks about once more first, and a request still settles only through the decide route. Buddy's
// chat (chat.ts, item 102l-2) is a message to Buddy with the owner session of the shop the chat is of, and the shop's conversations
// beside its tasks; it starts, sends, posts, pays and deletes nothing. Buddy's first-week questions (questions.ts, item 238a) are
// question cards in that chat, one for each question that a shop the person owns has not had answered, and the owner's answer
// (`clarify.respond`, `answerQuestion`) goes with the owner session of the question's own shop; it is the owner's own fact, asks for no
// approval, and settles once. Every other write answers `not_yet`. While only a kept read is shown every write answers `offline`
// instead (an ask, or a question, from it: "Connect to answer this"), and none is queued.
//
// An ask that leaves the shop's open approvals with no answer from here closes in how its request was settled. A shop session reads
// no tasks, so the two reads alone cannot tell a decision from a withdrawal; the host reads the shop's recent requests, once for each
// shop that has such an ask (`closeFromRecent`, with that shop's own session; the sign-in's for the signed-in tenant's own shop), and
// the card says approved or declined and by whom, taken back, ended, or timed out (decided.ts). That read only reads, holds a card open
// for a few seconds at most, and leaves the card to close as it always did whenever it does not say. Nothing of it is kept on disk.
//
// Several shops (docs/several-shops.md). Each read starts with the person's shops (`GET /v1/shops`, with the sign-in).
// When they are in none, the signed-in tenant is read as above, as before shops. When they are in some, each shop is read
// with its own shop session (shops.ts): what waits there, and for a shop the person owns its tasks, schedules, attention
// items, team and routines as well (a helper's shop shows its asks only). Every shop's asks are one Needs you, each
// naming its shop and offering what the person's role there allows; the shop being viewed, which the switcher in the
// account row chooses (`shops.switch`), is what every other page shows: its team, its jobs and its routines. An answer, or a helper passing a
// request on, always goes with the session of the ask's own shop, which its id names, and never with the shop being
// viewed. A shop the person's place in ended (removed, unlinked, gone from the list) is said so, its asks close in those
// words, and its session and kept read are dropped at once.
//
// A helper's new device (docs/people.md). After each read, a shop the person owns is also asked which helpers signed in
// there, with that shop's own session and never a shop they help at (devices.ts). That is done in the background, after the
// read is taken, so a slow or failing devices route never holds back or fails the read of the shop. Each sign-in the app
// has not said yet is emitted once as `device.new`; the first look at a shop emits none, and what was seen is kept per shop
// on this computer and goes with the shop. The store turns the event into the notification (store.ts `notifySessionEvent`,
// notify.ts `showNewDevice`).
//
// The live feed (feed.ts; docs/runtime-adapter.md, "The live feed"). While the API says it is on, each shop the latest read
// shows has a socket of its own, opened with a ticket that shop's session mints, and a ping on it moves the next read to a second from
// now, and never sooner than `FRESH_MS` after the last one (`onFeedPing`). The feed carries no data: the read that follows
// is the minute's read, with each shop's own session. A feed that is off, closed or failing leaves the minute's read as it
// was. Signing out, the person's place in a shop ending, and the host stopping close the sockets.
import { mayDecide } from "@manut/approval-core";
import { maskSecrets } from "@manut/mask-secrets";
import { maskLiveStepText } from "../../../../../packages/agent-events/src/liveSteps";
import {
  createMultiJobPlan,
  MULTI_JOB_VERSION,
  summarizeMultiJob,
  type JobPartSpec,
  type JobPartState,
  type MultiJobPlan,
  type MultiJobSummary,
  type PartStatus,
} from "../../../../../packages/team-mail/src/multiJob";
import { onLangChange, t, type Key } from "../../i18n";
import type { ApprovalChoice, BridgeEvent, ModelCurrent, ModelOptions, OpMap, PassedOnNote, ShopLeft, ShopRow } from "../../lib/protocol";
import { leftWords, onlyOwnerWords } from "../../lib/shops";
import type { NodeSessionResult } from "../../harness/session";
import type { ThreadEvent, ThreadOps } from "../../threads/types";
import { isObj } from "../../lib/guards";
import { factTextRefusal } from "../memory";
import { OpError } from "../opError";
import { decisionPath, deliveryStageOf, outcomeOf, type Closing, type Outcome } from "./answer";
import { answerable, detailOf, isAsk, optionFor, parseAskId, parseShopAskId, type ShopApproval } from "./approvals";
import { CACHE_MAX_AGE_MS, type CachedRead, type ShopCache } from "./cache";
import { CHAT_MODEL_PATH, decodeChatModel, MODEL_PROVIDER, modelOptions } from "./chatModel";
import { BuddyChat, isChatId, isConversationId, type ChatLink } from "./chat";
import { connectionHandlers, type OwnerLink } from "./connections";
import { budgetHandlers } from "./budget";
import { workspaceHandlers } from "./workspace";
import { answerStyleHandlers } from "./answerStyle";
import { consentHandlers } from "./consent";
import { suggestionHandlers } from "./suggestions";
import { googleHandlers } from "./google";
import { lastRunRow, routineWaitingForYou, shopRoutines, teamRoutineRow, type RoutineRowContext } from "./customize";
import { closingFor, helperNames, RECENT_PATH, recentOf, type AskedOf, type DecidedContext } from "./decided";
import { DeviceWatch, readDevices } from "./devices";
import { FEED_DEBOUNCE_MS, FEED_TICKET_PATH, feedUrl, ShopFeeds, ticketOf, type Look, type OpenSocket } from "./feed";
import { decodeFace, faceReadPath, faceRefusal, identityWords, nameToSend, TEAM_FACE_PATH, TEAM_NAME_PATH } from "./identity";
import { memoryHandlers } from "./memory";
import { addPage, askOlder, dropOlder, forgetAsk, keepOlder, nextCursor, olderOf, type TaskList } from "./older";
import { ownerCodeHandlers } from "./ownerCode";
import { peopleHandlers } from "./people";
import { teamPowerHandlers } from "./powers";
import { RemovalRequests } from "./removal";
import type { RemovalApproval } from "../removalIntent";
import { parseQuestionRef, pendingQuestions, QUESTION_ANSWER_PATH, questionsLeft, questionWords } from "./questions";
import { artifactHandlers } from "./artifacts";
import { chatLinkHandlers } from "./chatLinks";
import { updateHandlers } from "./updates";
import { isShopTemplateId, MADE_SHOPS_LIMIT, shopNameOf, type MakeShopRefusal } from "../makeShop";
import type { OlderState, TeamState } from "../mission";
import { isPressTime, MAX_ROUTINES, MAX_WORDS, newRoutineRefusal, problemWords, RECENT_RUNS_LIMIT, RUN_PRESS, runReasonWords, triggerBody, type RoutineLastRun, type RoutineRow } from "../routines";
import { proposeThroughAllowance } from "./routineWords";
import type { Answer, ApiSession, SignInState } from "./session";
import { decodeRun, decodeTeam, decodeTeamRoutines, ROSTER_ORDER, readShop, readTaskPage, type ReadFailure, type ShopPart, type ShopRead, type ShopSnapshot, type ShopTeam, type ShopWork, type TeamRoutine, type TeamRun } from "./shop";
import { departureOf, listShops, ShopSessions, type Departure, type Left, type ShopAnswer } from "./shops";
import { attentionRows, automationRows, memberName, onTeam, pendingAsks, routineRows, taskOpen, team, TEAM, threadRows } from "./view";
import type { FetchedOperationStatus } from "../../chat/cards/reconcileOp";
import { activityOf, jobOf, jobRows, jobsTold, operationStatusOf, redoRefusal, teamStateOf } from "./work";
import { madeHandlers, madePage } from "./made";
import { decodeRedo, JOBS_REDO_PATH, redoNote, redoWords } from "./redo";
import { decodeNext, JOBS_NEXT_PATH, nextBody, nextWords, type NextBody } from "./next";

/** A read of the shop while open, every minute. */
export const POLL_MS = 60_000;
/** A list asked for within this long of the last read is answered from it. */
export const FRESH_MS = 15_000;
/** How long the card of an ask that left the open approvals waits for the shop's recent requests to say how it was settled: a few
 *  seconds, and no more. A slow or silent API leaves the card open that long, and it then closes as it would have without the read. */
export const LEFT_READ_MS = 4_000;
/** After a failed read: wait this long, doubling each time, up to the most. */
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 60_000;

export type LinkState = "connecting" | "open" | ReadFailure;
export type HostEvent = BridgeEvent | ThreadEvent;

/** What stands in for the shop while the API cannot be reached: the last good read, shown, with the time it was read
 *  (ms); a read that is too old to show (more than 7 days), with the time it was read; nothing at all (none was kept,
 *  or what was kept is damaged); or nothing because this computer has no keychain to keep a copy's key in, so it keeps
 *  none (`unkept`). Always `none` while the link is open or signed out. */
export type CacheView = { kind: "none" } | { kind: "showing"; at: number } | { kind: "too_old"; at: number } | { kind: "unkept" };
const NO_CACHE: CacheView = { kind: "none" };
const UNKEPT: CacheView = { kind: "unkept" };
/** What a failed read leaves the screens: the read to answer from (null when none may be shown) and how to say so. */
interface StandIn {
  snapshot: ShopSnapshot | null;
  view: CacheView;
}
const atOf = (v: CacheView) => ("at" in v ? v.at : null);
const sameView = (a: CacheView, b: CacheView) => a.kind === b.kind && atOf(a) === atOf(b);

/** Ops the app sends beside the protocol's op map, as `MockHost` answers them. */
interface ExtraOps {
  "runs.node_session": { params: { bot: string }; result: NodeSessionResult };
  "tasks.linear": { params: { bot: string }; result: { configured: boolean; server: string } };
}
type AllOps = OpMap & ThreadOps & ExtraOps;
/** Typed against every op, so an op added to the protocol does not compile until this runtime answers it. */
type Handlers = { [K in keyof AllOps]: (p: AllOps[K]["params"]) => AllOps[K]["result"] | Promise<AllOps[K]["result"]> };

export interface HostOptions {
  session: ApiSession;
  /** The shop sessions, over `session`; one of its own when absent. */
  shops?: ShopSessions;
  now?: () => number;
  /** Where the last good read is kept between runs. Without one the host still shows the last read of this run when the
   *  API cannot be reached, but a restart starts from nothing. */
  cache?: ShopCache;
  /** Whether a read may be kept now; always, when absent. Settings can move the saved choice off this shop while the
   *  page still runs it, and from then on nothing is kept, so the file that switch removed does not come back with the
   *  next read. */
  keeping?: () => boolean;
  /** What the app has already said of its shops' helpers' devices, kept on this computer; this computer's own storage when
   *  absent. */
  devices?: DeviceWatch;
  /** How the live feed opens a socket (feed.ts): the page's own WebSocket in the app. Without it, or for an origin the
   *  app's CSP gives no socket, there is no feed and the minute's read is all there is. */
  feed?: { open: OpenSocket };
  /** Whether a read that finds the person in no workspace asks the API to make their first one (item 305, `landInFirst`).
   *  The app's own host does (`sharedHttpHost`); a host made without it does not, so a test of something else sees only the
   *  requests it is about. */
  landInFirst?: boolean;
}

const notFound = () => new OpError("not_found", t("rt.notFound"));
const notYet = (): never => {
  throw new OpError("not_yet", t("rt.notYet"));
};
/** Throws `error`, for a place that must return a value of another type. */
const failWith = (error: OpError): never => {
  throw error;
};
/** A read the API cannot serve yet. It is not `notYet`'s words, which say what Connected does so far. */
const notYetShow = (): never => {
  throw new OpError("not_yet", t("rt.notYetShow"));
};
const FAILURE_TEXT: Record<ReadFailure, Parameters<typeof t>[0]> = { signed_out: "rt.signedOut", offline: "rt.offline", unavailable: "rt.unavailable" };
/** The API's refusals of a shop of one's own that the page has words for; any other is the API not making it. */
const MAKE_REFUSALS: ReadonlySet<string> = new Set(["sign_ups_closed", "invalid_name", "invalid_owner_name", "unknown_template", "too_many_shops",
  "sign_ups_full", "too_many_from_here"]);
/** What a shop the person helps at answers about its team: it is its owner's to see and change. */
const ownerOnly = (shop: ShopRow) => new OpError("owner_only", t("rt.ownerOnly", { owner: shop.owner, shop: shop.name }));

/** A note passed on is 1 to 500 characters once trimmed, counted by character, as `@manut/people-rules` counts it
 *  (MAX_NOTE_LENGTH); the API checks it again. */
const MAX_NOTE = 500;
/** The most unanswered `jobs.next` presses the host remembers (`nextSent`). A press is pressed again within moments of a lost answer,
 *  and one is kept per job, of the newest `LISTED_TASKS` a shop lists, so this is a backstop that a read this size cannot reach. */
const NEXT_SENT_MAX = 100;
const PASS_ON_PATH = (requestId: string) => `/v1/approvals/${encodeURIComponent(requestId)}/pass-on`;
/** The team's routines: `POST` makes one (`GET` lists them, with the shop's read), and `/remove` takes one away. */
const ROUTINES_PATH = "/v1/routines";
const REMOVE_ROUTINE_PATH = "/v1/routines/remove";
/** The removal ask and its settling, before `REMOVE_ROUTINE_PATH` consumes the yes (item 238b). */
const ROUTINE_REMOVAL_PATH = "/v1/routines/removal";
const ROUTINE_REMOVAL_DECISION_PATH = "/v1/routines/removal/decision";
/** What the API's refusals of a new routine say in words of their own: its limit, and the package's and the API's own reasons for
 *  what is wrong with one. Any other is "did not make this change" (`not_found` is the generic 404's). */
const routineWords = (code: string): string | null =>
  code === "full" ? t("routines.err.full", { max: MAX_ROUTINES })
    : code === "member_off" ? t("routines.err.memberOff")
      : code === "create_id_reused" ? t("routines.err.createIdReused")
        : problemWords(code);
/** The owner's night-replies allowance on a routine (item 237j): turned on, and taken back. */
const ALLOW_ROUTINE_PATH = "/v1/routines/allowance";
/** Run it again (item 237t): the owner's route, with exactly `{ routineId, press, pressedAt }`. */
const RUN_ROUTINE_PATH = "/v1/routines/run";
/** What the API's refusals of Run it again say: still running, or the hold that kept it from starting. */
const runWords = (code: string): string | null => {
  if (code === "running") return t("routines.run.running");
  // The press's own refusals (crpress): taken already, too old, dated ahead of the API's clock, or one too many this hour. Each is
  // said plainly and none is sent again by itself: the page drops the press, and only the person's next press is sent.
  if (code === "already_pressed") return t("routines.run.alreadyPressed");
  if (code === "press_expired") return t("routines.run.expired");
  if (code === "press_clock") return t("routines.run.clock");
  if (code === "too_many_presses") return t("routines.run.tooMany");
  const why = runReasonWords(code);
  return why === null ? null : t("routines.run.refused", { why });
};
const REVOKE_ROUTINE_PATH = "/v1/routines/allowance/revoke";
/** The owner's Not now on the allowance offered for a routine (item 237p). */
const DECLINE_OFFER_PATH = "/v1/routines/allowance/decline";
/** What the API's two refusals of a grant say in words of the owner's: the routine does not reply, or does not run at night. */
const allowanceWords = (code: string): string | null =>
  code === "not_a_reply_routine" ? t("routines.night.err.notReply") : code === "not_a_night_window" ? t("routines.night.err.notNight") : null;

/** The shop a read names by id, among its shops. */
const partOf = (s: ShopSnapshot | null, shop: string): ShopPart | undefined => s?.shops?.find((p) => p.shop.id === shop);
/** The display names the owner gave the team's members, by roster id, for an ask that ended with its member's removal (item 373). */
const teamNames = (team: ShopTeam | undefined): ReadonlyMap<string, string> => new Map(Object.entries(team?.names ?? {}));

/** The signature of the shops a read lists and the one it views, so a read that changed none of them stays quiet. */
const shopsSig = (s: ShopSnapshot | null) => JSON.stringify([s?.shops?.map((p) => [p.shop.id, p.shop.name, p.shop.owner, p.shop.role]) ?? null, s?.viewing ?? null]);

/** Maximum in-flight post-approval actions tracked for async delivery updates so memory stays bounded across long sessions. */
const APPROVED_ACTIONS_MAX = 128;

/** What an ask from one of several shops shows beyond its id, so a read that changed it (a note passed on since, a role
 *  that moved, a renamed member, or one who left the team) sends the ask again and its card follows. */
const askSig = (a: { title: unknown; command: unknown; how?: unknown; brief?: unknown; choices: unknown; pass_on?: unknown; passed_on?: unknown; shop?: unknown; outdated?: unknown; member?: unknown; member_id?: unknown; recipient?: unknown }) =>
  JSON.stringify([a.title, a.command, a.how ?? null, a.brief ?? null, a.choices, a.pass_on ?? null, a.passed_on ?? null, a.shop ?? null, a.outdated ?? null, a.member ?? null, a.member_id ?? null, a.recipient ?? null]);

/** What the two reads alone say of an ask that left the open approvals: how its card closes, and, when the request itself is no longer
 *  asked, which shop's recent requests may say more of how, with the request and the revision the card showed. A request asked again
 *  at another revision, or a shop the person's place in ended, has no `over`: the recent requests have nothing to add to either. */
interface Gone {
  closing: Closing;
  over?: { shop: string; asked: AskedOf };
}

/** How an ask of one of several shops that left the open approvals closes: in the words of its shop's departure when the
 *  person's place there ended; "changed" when the request is asked again at another revision; else, by its expiry, timed
 *  out or answered elsewhere (a shop session reads no tasks, so nothing tells a decision from a withdrawal; `closeFromRecent`
 *  asks the shop's recent requests for that). */
function leftShopHow(askRef: string, was: ShopSnapshot, now: ShopSnapshot, departed: (shop: string) => string | null, at: number): Gone {
  const ref = parseShopAskId(askRef);
  if (!ref) return { closing: { reason: "cancelled" } };
  const part = partOf(now, ref.shop);
  if (!part) {
    const words = departed(ref.shop);
    return { closing: words ? { reason: "cancelled", note: words } : { reason: "cancelled" } };
  }
  if (part.approvals.some((a) => a.record.request.id === ref.id && isAsk(a))) return { closing: { reason: "cancelled", note: t("rt.ask.changed") } };
  const before = partOf(was, ref.shop)?.approvals.find((a) => a.record.request.id === ref.id);
  const expiresAt = before?.record.request.expiresAt;
  return {
    closing: { reason: expiresAt !== undefined && expiresAt <= at ? "timeout" : "resolved" },
    over: { shop: ref.shop, asked: { id: ref.id, revision: ref.revision } },
  };
}

/** How an ask that left the open approvals with no answer from here closes, as `now` tells it: the signed-in tenant's own. */
function leftHow(askRef: string, now: ShopSnapshot): Gone {
  const ref = parseAskId(askRef);
  if (ref && now.approvals.some((a) => a.record.request.id === ref.id && isAsk(a))) return { closing: { reason: "cancelled", note: t("rt.ask.changed") } };
  const action = ref ? now.tasks.flatMap((task) => task.actions).find((a) => a.id === ref.id) : undefined;
  const reason: Closing["reason"] = !action ? "cancelled" : action.state === "expired" || action.state === "proposed" ? "timeout" : "resolved";
  const closing: Closing = { reason, ...(reason === "resolved" && action?.approvedBy === "owner-link" ? { via: "link" } : {}) };
  return ref ? { closing, over: { shop: "", asked: ref } } : { closing };
}

/** An ask whose request is over, waiting for the shop's recent requests to say how it was settled. */
interface Unsettled {
  /** the ask's id, as the store knows it */
  id: string;
  /** how its card closes when the recent requests do not say */
  closing: Closing;
  /** the shop it was asked at; "" for the signed-in tenant's own */
  shop: string;
  asked: AskedOf;
}

/** What one shop's recent requests came to: the records, or that the person's place in the shop ended. */
type Recent = { records: ShopApproval[] } | { left: Departure };

/** The signature of what a schedule and a team routine show, so a read that changed none of them stays quiet. */
const scheduleSig = (s: ShopSnapshot) => {
  const waiting = new Set(s.approvals.filter(isAsk).map((a) => a.taskId));
  return JSON.stringify([
    s.schedules.map((x) => [x.id, x.name, x.revision, x.enabled, x.nextFire, x.hour, x.minute, x.weekdays]),
    (s.routines ?? []).map((r) => [
      r.id,
      r.name,
      r.member,
      r.when,
      r.paused,
      r.pausedReason ?? null,
      r.createId ?? null,
      !r.paused && (s.team !== undefined ? s.team.paused : r.pausedWithEveryone === true),
      routineWaitingForYou(r, waiting),
      r.next,
      r.asksFirst,
      r.allowance?.grantedAt ?? null,
      r.allowable,
      r.allowanceOffer,
      r.lastRun ?? null,
      r.recentRuns ?? null,
    ]),
  ]);
};

/** The signature of what the team shows: who is on it, and each one's status, work and pause, and the team's own Pause everyone. The
 *  team's own state is in it because every member can already read as held (each paused alone) while Pause everyone is off or on, and
 *  the Team page's Resume everyone control reads that state, so a change of it alone must still reach the page (CodeRabbit on #613). The
 *  jobs of the newest read are in it as well, since My team and the side menu say from them who works, at what, and who needs a look
 *  (item 381a). A job that fails, and an older one that stops while a newer one stands still, may change nobody's `running`. */
const teamSig = (s: ShopSnapshot | null) =>
  JSON.stringify([s?.team?.paused ?? false, team(s).map((b) => [b.name, b.display_name, b.avatar_rev, b.status, b.running, b.paused ?? false]), s ? jobsTold(s) : []]);

/** The API's refusals of a change to who is on the team (item 237e), in words; null for one the general words cover. */
const memberWords = (code: string): string | null =>
  code === "already_on" ? t("team.members.alreadyOn")
    : code === "not_on_team" ? t("team.members.notOn")
    : code === "approval_expired" ? t("team.members.expired")
    : code === "shop_mismatch" ? t("team.shopMoved")
    : code === "member_limit" ? t("team.why.limitReached")
    : null;

/** The writes the owner makes to a shop's team (`change`): refused while only a kept read is shown, as every write is. */
/** Whether the routine's kept latest run is newer than `run`, so a replayed press's older run does not replace it. */
function newerRun(kept: TeamRun | null | "unknown" | undefined, run: TeamRun): boolean {
  return kept !== undefined && kept !== null && kept !== "unknown" && kept.instant > run.instant;
}

const TEAM_CHANGES = new Set(["jobs.stop", "team.pause", "team.resume", "team.pauseMember", "team.resumeMember", "team.add", "team.removal", "team.removalDecision", "team.remove", "team.setPower", "routine.create", "routine.propose", "routine.run", "routine.pause", "routine.resume", "routine.allowNightReplies", "routine.stopNightReplies", "routine.declineOffer", "routine.removal", "routine.removalDecision", "routine.remove", "automations.pause", "automations.resume", "automations.remove", "bots.rename", "bots.set_avatar"]);
/** Buddy's chat's writes (chat.ts): a message, a conversation prepared, and a conversation removed. Refused while only a kept read is
 *  shown, as every write is (a steer too, though live it only says `rejected`): a conversation made then could not be sent to, a message is never held to be sent later, and a removal
 *  needs the live API to delete anything. */
const CHAT_WRITES = new Set(["chat.set_model", "chat.send", "chat.steer", "chat.attach", "chat.suggestion.dismiss", "chat.suggestion.accept", "thread.create", "thread.remove", "thread.removal.ask", "thread.removal.decide", "thread.rename", "thread.auto_title"]);

export class HttpHost {
  readonly session: ApiSession;
  link: LinkState = "connecting";
  /** What stands in for the shop while the link is offline or unavailable. Replaced only when it changes. */
  cache: CacheView = NO_CACHE;
  private readonly now: () => number;
  private readonly disk: ShopCache | undefined;
  private readonly keeping: () => boolean;
  private readonly shopSessions: ShopSessions;
  /** The removal approvals for team members this runtime opened, held live until each is consumed (removal.ts). */
  private readonly memberRemovals = new RemovalRequests();
  private readonly devices: DeviceWatch;
  /** The routine removal asks this runtime opened and how each was settled, live only (removal.ts). */
  private readonly routineRemovals = new RemovalRequests();
  /** Cleanup hooks registered by sub-handlers (e.g. live invite approvals) to drop held in-memory state on sign-out or stop. */
  private readonly onForget: (() => void)[] = [];
  /** What the screens are answered from: the latest good read, or while the API cannot be reached the kept one. */
  private snapshot: ShopSnapshot | null = null;
  /** The shop the person chose to view, when they are in several; the first one listed until they choose. */
  private viewing: string | null = null;
  /** The shops the person's place in ended while this ran, newest first: the account row says so until the app starts
   *  again, and their asks close in these words. */
  private departed: { shop: ShopRow; departure: Departure }[] = [];
  /** Whether this sign-in already asked the API for the person's first workspace (item 305), so a read that finds them in
   *  none asks once, not every minute: a refusal (sign-ups closed, a limit) stands until the next sign-in or start. */
  private firstAsked = false;
  private readonly asksFirst: boolean;
  /** The read an earlier run kept, looked at once for the outage that is on, and for whom (a new sign-in is a new look). */
  private onDisk: { tenant: string; read: CachedRead } | null = null;
  private clients = 0;
  private running = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** When the scheduled read is due, so a ping can move it sooner and never later (`readBy`). */
  private timerAt: number | null = null;
  /** A ping came while a read was on its way, which may have been asked before the change: another read follows it. */
  private pinged = false;
  /** The shops' live feeds, or null when this runtime has none. */
  private readonly feeds: ShopFeeds | null;
  private attempt = 0;
  private reading: Promise<ShopRead> | null = null;
  private offSession: (() => void) | null = null;
  private offLang: (() => void) | null = null;
  /** The shop and task of each redo sent and not yet answered, so a second for the same task is refused, not sent. */
  private redoing = new Set<string>();
  /** Each `jobs.next` press this host sent and has no answer for, by shop and job, with exactly what it sent (item 237o2). A press the
   *  screen sends again after a lost answer goes again as it first went, so the API answers what it did with it (`already`), even though
   *  the job has moved since; a press answered or refused is forgotten. At most `NEXT_SENT_MAX`, the oldest dropped first. */
  private nextSent = new Map<string, NextBody>();
  /** For each shop, the changes of its team sent and the newest answer shown, so a late answer never replaces a newer one (`showTeamAnswer`). */
  private teamWrites = new Map<string, { issued: number; applied: number }>();
  /** The same tickets for one routine's changes, by workspace and routine: a team answer carries no routine state, so it must not
   *  advance the mark a routine answer is checked against (CodeRabbit on #915). */
  private routineWrites = new Map<string, { issued: number; applied: number }>();
  private linkFns = new Set<(l: LinkState) => void>();
  private eventFns = new Set<(ev: HostEvent) => void>();
  /** How the card of an ask the person answered here closes, in the API's words, kept until the ask leaves the shop's
   *  open approvals (`emitLeft`). By ask id. */
  private closings = new Map<string, Closing>();
  /** Approved actions that were still dispatching when the decide route answered, keyed by shop and action id so a later poll
   *  can update the settled card to confirmed, refused, or unconfirmed without reopening it (item 363). */
  private approvedActions = new Map<string, { askRef: string; line: boolean; notifiedUnknown?: boolean }>();
  /** Counts the times the host forgot the shop (it stopped, or the person signed out), so a read of recent requests that ends after
   *  one closes no card of a shop that is no longer shown (`closeFromRecent`). */
  private forgotten = 0;
  /** Process-local opaque non-secret account ids by signed-in tenant so the store can verify same-person recovery without seeing raw tenants. */
  private readonly accountIds = new Map<string, string>();
  /** Verified multi-member job groupIds per workspace from `GET /v1/jobs/multi` (item 385d), so `jobs.stop` can stop by groupId. */
  private readonly knownMultiGroups = new Map<string, Set<string>>();
  /** Show older's requests on their way, by the shop whose list they read ("" for the signed-in tenant's own), so a second press
   *  while one is on its way is answered by it. */
  private readonly pressing = new Map<string, Promise<{ older: OlderState }>>();
  private lastSessionKind: SignInState["kind"] | null = null;

  constructor(opts: HostOptions) {
    this.session = opts.session;
    this.now = opts.now ?? Date.now;
    this.disk = opts.cache;
    this.keeping = opts.keeping ?? (() => true);
    this.shopSessions = opts.shops ?? new ShopSessions(opts.session, this.now);
    this.devices = opts.devices ?? new DeviceWatch();
    this.asksFirst = opts.landInFirst === true;
    const url = opts.feed ? feedUrl(opts.session.origin) : null;
    this.feeds = opts.feed && url
      ? new ShopFeeds({ url, open: opts.feed.open, now: this.now, link: { look: (shop) => this.lookAtFeed(shop), ping: () => this.onFeedPing() } })
      : null;
  }

  /** Whether the screens can be answered: the API answered, or its last answer is shown because it cannot be reached. */
  get usable(): boolean {
    return this.link === "open" || this.cache.kind === "showing";
  }

  /** Called when the link or what stands in for the shop changes; read `link` and `cache` for the new state. */
  onLink(fn: (l: LinkState) => void): () => void {
    this.linkFns.add(fn);
    return () => this.linkFns.delete(fn);
  }

  subscribe(fn: (ev: HostEvent) => void): () => void {
    this.eventFns.add(fn);
    return () => this.eventFns.delete(fn);
  }

  /** A client starts using the host; the first one starts the reading. Returns how the client lets go: the last one
   *  to let go stops it, so a closed app reads nothing. */
  attach(): () => void {
    this.clients += 1;
    if (this.clients === 1) this.start();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.clients -= 1;
      if (this.clients === 0) this.stop();
    };
  }

  /** Answers one protocol op, or throws the `OpError` that refuses it. */
  async handle(op: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (!Object.prototype.hasOwnProperty.call(this.ops, op)) throw new OpError("unknown_op", t("rt.notFound"));
    const handler = this.ops[op as keyof AllOps] as (p: unknown) => unknown;
    // Only a kept read answers while the API cannot be reached, so a write has nothing live to act on. It is refused, not
    // held to be sent later: an ask from the kept read needs the live record, and everything else the person says again.
    // An answer to one of Buddy's questions is an ask's answer here: it needs the live shop to settle once, so it says "Connect to answer this".
    const asks = op === "approval.respond" || op === "approval.pass_on" || op === "clarify.respond";
    const writes = handler === notYet || asks || TEAM_CHANGES.has(op) || CHAT_WRITES.has(op);
    if (writes && this.cache.kind === "showing") throw new OpError("offline", t(asks ? "rt.connectToAnswer" : "rt.offline"));
    return handler(params);
  }

  // ---- reading ----------------------------------------------------------------------------------------------------

  private start(): void {
    this.running = true;
    // A look at the disk that was on its way when the host last stopped can end after the stop and leave its answer here;
    // by now the person may have signed out and deleted what it found, so a start never trusts an earlier look.
    this.onDisk = null;
    this.lastSessionKind = this.session.state.kind;
    this.offSession = this.session.subscribe((s) => this.onSession(s));
    this.offLang = onLangChange(() => this.onLangChange());
    void this.cycle();
  }

  private stop(): void {
    this.running = false;
    this.reading = null;
    this.feeds?.stop();
    this.clearTimer();
    this.offSession?.();
    this.offSession = null;
    this.offLang?.();
    this.offLang = null;
    this.lastSessionKind = null;
    this.snapshot = null;
    this.onDisk = null;
    this.closings.clear();
    this.approvedActions.clear();
    this.knownMultiGroups.clear();
    this.chat.forget();
    this.forgotten += 1;
    for (const clear of this.onForget) clear();
    this.viewing = null;
    this.departed = [];
    this.firstAsked = false;
    this.attempt = 0;
    this.show("connecting", NO_CACHE);
  }

  /** When the app's language changes, reword every waiting ask and question from the current snapshot, all of its lines together
   *  (item 380e): `title`, `command` and `how` on each approval card, and a multi-shop question's shop prefix. */
  private onLangChange(): void {
    if (!this.running || !this.snapshot) return;
    for (const ask of pendingAsks(this.snapshot)) this.emit(ask);
    for (const question of pendingQuestions(this.snapshot)) this.emit(question);
  }

  /** Signing in starts the reading; signing out, or the API ending the session, stops it and forgets the shop. */
  private onSession(s: SignInState): void {
    const prevKind = this.lastSessionKind;
    this.lastSessionKind = s.kind;
    if (!this.running) return;
    if (s.kind === "signed_in") {
      if (this.link !== "open") void this.cycle();
    } else if (s.kind === "signed_out" || s.kind === "no_keychain") {
      this.reading = null;
      this.feeds?.stop();
      this.clearTimer();
      this.snapshot = null;
      this.onDisk = null;
      this.closings.clear();
      this.approvedActions.clear();
      this.knownMultiGroups.clear();
      this.chat.forget();
      this.forgotten += 1;
      for (const clear of this.onForget) clear();
      this.viewing = null;
      this.departed = [];
      this.firstAsked = false;
      this.show("signed_out", NO_CACHE);
      // A failed sign-in attempt (wrong email code, 5xx/offline /v1/auth/exchange, or invalid input) transitions
      // `signing_in -> signed_out` (or `invalid_identity`) and is NOT a deliberate sign-out: do not emit
      // `signedOut: "manual"` or wipe waiting messages, reply chips, and drafts preserved across an expiry.
      const failedSignIn =
        s.kind === "signed_out" &&
        s.ended !== "expired" &&
        (prevKind === "signing_in" || s.failure === "invalid_identity");
      const signedOut =
        s.kind === "signed_out" && s.ended === "expired"
          ? ("expired" as const)
          : failedSignIn
            ? undefined
            : ("manual" as const);
      this.emit({ event: "shops.update", bot: TEAM, ...(signedOut ? { signedOut } : {}) });
    }
  }

  private async cycle(): Promise<void> {
    this.clearTimer();
    if (!this.running) return;
    await this.session.load();
    if (!this.running) return;
    if (this.session.state.kind !== "signed_in") {
      // Nothing to read until someone signs in, which `onSession` hears.
      this.snapshot = null;
      this.onDisk = null;
      this.show("signed_out", NO_CACHE);
      return;
    }
    await this.read();
  }

  /** One read at a time per session: every caller in the same session gets its answer; sign-out detaches it. */
  private read(): Promise<ShopRead> {
    if (this.reading) return this.reading;
    const run = this.fetchShop(() => {
      if (this.reading === run) this.reading = null;
    });
    this.reading = run;
    return run;
  }

  /** A read that starts after now. One already on its way may have been asked before what just changed (an answer), so it
   *  is waited out first. */
  private async refresh(): Promise<void> {
    const chain = this.session.signInChain;
    const before = this.reading;
    if (before) await before;
    if (this.running && chain === this.session.signInChain) await this.read();
  }

  private async fetchShop(clearReading: () => void): Promise<ShopRead> {
    // Taken before the request goes out: a sign-out or a new sign-in while it is on its way moves `chain` and
    // `forgotten`, so a late read from the previous session can never apply to the next person's session.
    const chain = this.session.signInChain;
    const forgotten = this.forgotten;
    const ticket = this.disk?.ticket();
    let r: ShopRead;
    let standIn: StandIn | null = null;
    try {
      r = await this.readAll(chain, forgotten);
      if (chain !== this.session.signInChain || forgotten !== this.forgotten) {
        return { ok: false, failure: "signed_out" };
      }
      if (!r.ok && r.failure !== "signed_out") {
        standIn = await this.standIn();
        if (chain !== this.session.signInChain || forgotten !== this.forgotten) {
          return { ok: false, failure: "signed_out" };
        }
      }
    } finally {
      // Must clear before `this.onFeedPing()` below so a ping that arrived mid-read starts its follow-up read.
      clearReading();
    }
    // In the step that takes the read, so no page Show older adds in between can be missed: what it read stays, and what the new
    // read pushed out of the newest tasks joins it (older.ts).
    if (r.ok) r = { ok: true, snapshot: this.keepingOlder(this.snapshot, r.snapshot) };
    // A ping that came while this read was on its way may be of a change made after it was asked: one more read follows,
    // when the API answered (`onFeedPing`). One that came during a failed read is the host's retries' to answer.
    const pinged = this.pinged;
    this.pinged = false;
    this.apply(r, standIn, ticket, chain);
    if (pinged) this.onFeedPing();
    return r;
  }

  /** `now`, a good read, with the older tasks Show older read carried over from `was`, the read it replaces: for the signed-in
   *  tenant's own list, and for each shop the person owns (older.ts). */
  private keepingOlder(was: ShopSnapshot | null, now: ShopSnapshot): ShopSnapshot {
    if (!was) return now;
    if (!now.shops) return keepOlder(was.shops ? undefined : was, now);
    const shops = now.shops;
    const parts = shops.map((p) => {
      const work = p.work && keepOlder(partOf(was, p.shop.id)?.work, p.work);
      return p.work && work !== p.work ? { ...p, work } : p;
    });
    return parts.every((p, i) => p === shops[i]) ? now : this.atShops(parts, now.unreadable, now.readAt);
  }

  /** One read of what the screens show: the person's shops first. In none, the signed-in tenant as before shops; in
   *  some, each one's asks with its own session, and the one viewed as the pages' shop. A shop the person's place in
   *  ended on the way is said so at once (`depart`), whatever else the read finds. */
  private async readAll(chain: number, forgotten: number): Promise<ShopRead> {
    const stale = () => chain !== this.session.signInChain || forgotten !== this.forgotten;
    let listed = await listShops(this.session);
    if (stale()) return { ok: false, failure: "signed_out" };
    if (!listed.ok) return { ok: false, failure: listed.failure };
    let read = await this.shopSessions.readAll(listed.shops);
    if (stale()) return { ok: false, failure: "signed_out" };
    this.depart(read.left, listed.shops);
    // After the departures of this very read are recorded, so a shop the person's place in ended on the way, which the list
    // already leaves out, can never read as "in none" and make a new one in its place.
    if (read.ok && (await this.landInFirst(listed.shops))) {
      if (stale()) return { ok: false, failure: "signed_out" };
      listed = await listShops(this.session);
      if (stale()) return { ok: false, failure: "signed_out" };
      if (!listed.ok) return { ok: false, failure: listed.failure };
      // A "has a workspace" answer can come while the other device's make is still counting, when the list does not have it
      // yet. If that make then fails and gives its slot back, nobody asks again, so the next read asks once more.
      if (!listed.shops.length) this.firstAsked = false;
      read = await this.shopSessions.readAll(listed.shops);
      if (stale()) return { ok: false, failure: "signed_out" };
      this.depart(read.left, listed.shops);
    }
    if (!read.ok) return { ok: false, failure: read.failure };
    if (read.parts.length) return { ok: true, snapshot: this.atShops(read.parts, read.unreadable, this.now()) };
    // In no shop, or every one left in this very read: the signed-in tenant, as before shops.
    return readShop(this.session, this.now);
  }

  /** Signing in lands a person in a workspace of their own (item 305; docs/pilot-api.md, "Your first workspace"): the first read
   *  of a sign-in that finds them in none asks the API once to make one, named in their language, and views it. Answers
   *  whether the list should be read again: a workspace was made, or the API says they already have one (another device made
   *  it a moment ago, or is still making it). Nothing is asked for a person whose place in a workspace ended while this ran: they left it, and a new
   *  one appearing in its place would be a surprise. Any refusal (sign-ups closed, a limit, an API from before the route)
   *  leaves the screens as they were for someone in no workspace. */
  private async landInFirst(shops: readonly ShopRow[]): Promise<boolean> {
    if (!this.asksFirst || shops.length || this.firstAsked || this.departed.length) return false;
    const chain = this.session.signInChain;
    const forgotten = this.forgotten;
    this.firstAsked = true;
    const made = await this.shopSessions.first({ name: t("signup.name"), ownerName: t("signup.ownerName") });
    if (chain !== this.session.signInChain || forgotten !== this.forgotten) return false;
    if (made.kind === "made") {
      this.viewing = made.shop.id;
      return true;
    }
    return made.kind === "refused" && made.code === "has_workspace";
  }

  /** A read of several shops, viewing the one the person chose while it is still theirs, else the first listed. The pages
   *  show the viewed shop's own read: for a shop the person owns its tasks, schedules, attention items, team and routines;
   *  for one they help at, what waits there and nothing else. */
  private atShops(parts: ShopPart[], unreadable: unknown[], readAt: number): ShopSnapshot {
    const viewed = parts.find((p) => p.shop.id === this.viewing) ?? parts[0];
    const work = viewed.work;
    return {
      tasks: work?.tasks ?? [],
      ...(work?.more === undefined ? {} : { more: work.more }),
      ...(work?.older ? { older: work.older } : {}),
      approvals: viewed.approvals,
      schedules: work?.schedules ?? [],
      attention: work?.attention ?? [],
      attentionOff: !work,
      unreadable,
      readAt,
      shops: parts,
      viewing: viewed.shop.id,
      ...(work ? { team: work.team, routines: work.routines } : {}),
    };
  }

  /** The person's place in these shops ended. Each is said so (the account row's notice, `shops.list`), its asks close in
   *  those words, and what was read of it goes at once: from what the screens show, and from the kept read on disk, which
   *  is written again without it. Its session already went (shops.ts). */
  private depart(left: readonly Left[], listed: readonly ShopRow[] = []): void {
    if (!left.length) return;
    this.feeds?.drop(left.map((l) => l.shop));
    for (const key of this.approvedActions.keys()) {
      if (left.some((l) => key.startsWith(`${l.shop}\0`))) this.approvedActions.delete(key);
    }
    for (const l of left) this.knownMultiGroups.delete(l.shop);
    const was = this.snapshot;
    // when the shop shown is one the person left, another is shown instead, and a file held at it is dropped as at a switch
    if (left.some((l) => l.shop === (was?.viewing ?? this.viewing))) this.chat.shopMoved();
    for (const { shop, departure } of left) {
      const row = partOf(was, shop)?.shop ?? listed.find((r) => r.id === shop) ?? { id: shop, name: "", owner: "", role: "helper" as const };
      this.departed = [{ shop: row, departure }, ...this.departed.filter((d) => d.shop.id !== shop)];
    }
    if (was?.shops) {
      const parts = was.shops.filter((p) => !left.some((l) => l.shop === p.shop.id));
      if (parts.length !== was.shops.length) {
        // With none left, the screens show no shop until the next read, which reads the signed-in tenant instead.
        const now: ShopSnapshot = parts.length
          ? this.atShops(parts, was.unreadable, was.readAt)
          : { tasks: [], approvals: [], schedules: [], attention: [], attentionOff: true, unreadable: was.unreadable, readAt: was.readAt, shops: [] };
        this.snapshot = now;
        this.emitLeft(was, now);
        // The shop left may have been the second of two: the questions of the one that remains no longer name it. The read that follows
        // is compared with this snapshot, and so would find nothing changed.
        this.tellQuestions(was, now);
        const ticket = this.disk?.ticket();
        if (this.cache.kind !== "showing") this.keep(now, ticket);
      }
    }
    this.emit({ event: "shops.update", bot: TEAM });
  }

  /** What the app says about a shop the person's place in ended this run, or null when nothing was said of it. */
  private departedWords(shop: string): string | null {
    const d = this.departed.find((x) => x.shop.id === shop);
    return d ? leftWords({ name: d.shop.name, owner: d.shop.owner, why: d.departure.why, at: d.departure.at === null ? null : d.departure.at / 1000 }) : null;
  }

  /** What stands in for the shop when a read failed because the API is offline or not answering: the last good read of
   *  this run, else the one an earlier run kept (looked for once per outage), and either only while it is no more than
   *  7 days old. On a computer with no keychain no run keeps one, which is said. */
  private async standIn(): Promise<StandIn> {
    let found = this.snapshot;
    if (!found && this.disk) {
      const tenant = this.tenant();
      if (tenant) {
        if (this.onDisk?.tenant !== tenant) this.onDisk = { tenant, read: await this.disk.load(this.session.origin, tenant) };
        const read = this.onDisk.read;
        if (read.kind === "too_old") return { snapshot: null, view: { kind: "too_old", at: read.at } };
        if (read.kind === "unkept") return { snapshot: null, view: UNKEPT };
        if (read.kind === "usable") found = read.snapshot;
      }
    }
    if (!found) return { snapshot: null, view: NO_CACHE };
    if (this.now() - found.readAt > CACHE_MAX_AGE_MS) return { snapshot: null, view: { kind: "too_old", at: found.readAt } };
    return { snapshot: found, view: { kind: "showing", at: found.readAt } };
  }

  /** The tenant the session is signed in as, which names the file the read is kept in; null when it is not signed in. */
  private tenant(): string | null {
    const s = this.session.state;
    return s.kind === "signed_in" ? s.tenant : null;
  }

  private apply(r: ShopRead, standIn: StandIn | null, ticket: number | undefined, chain: number): void {
    if (!this.running) return;
    if (!r.ok && r.failure === "signed_out") {
      this.snapshot = null;
      this.onDisk = null;
      this.show("signed_out", NO_CACHE);
      this.clearTimer();
      return;
    }
    // A read that finished after the session ended or switched to another person's sign-in says nothing about the
    // shop any more: it neither shows nor is kept.
    if (this.session.state.kind !== "signed_in" || chain !== this.session.signInChain) return;
    if (!r.ok) {
      this.snapshot = standIn?.snapshot ?? null;
      if (standIn?.snapshot?.viewing) this.viewing = standIn.snapshot.viewing;
      this.show(r.failure, standIn?.view ?? NO_CACHE);
      this.schedule(this.backoff());
      return;
    }
    this.attempt = 0;
    const was = this.snapshot;
    this.noteClearedFaces(was, r.snapshot);
    this.snapshot = r.snapshot;
    this.viewing = r.snapshot.viewing ?? null;
    this.onDisk = null;
    // Opening (the first read, or the first after an outage) replays nothing: the app reads everything on open. One thing
    // it cannot read again is an ask card it already holds: the store keeps those across a re-read, so an ask the read that
    // stood in for the shop showed, and that is not waiting now (decided meanwhile, expired, its task gone), is said to be
    // over here, or it would stay in Needs you.
    if (this.link !== "open" || !was) {
      this.show("open", NO_CACHE);
      if (was) this.emitLeft(was, r.snapshot);
    } else this.emitChanges(was, r.snapshot);
    this.schedule(POLL_MS);
    this.keep(r.snapshot, ticket);
    this.lookAtDevices(r.snapshot);
    // Every shop the read shows has its feed, and a shop it no longer shows lets its feed go. A person in no shop is read as
    // their own sign-in's tenant, which is no shop and has none.
    this.feeds?.follow((r.snapshot.shops ?? []).map((p) => p.shop.id));
  }

  /** After a read is taken: forgets what the app saw of the shops the person no longer owns, then asks each shop they own
   *  which helpers signed in there (each with its own session, a shop they help at never) and tells the sign-ins it has not
   *  told yet. Each shop is read in the background and never waited on: the asks are what the owner must see, and a route
   *  that is slow or down must not hold them back. */
  private lookAtDevices(snapshot: ShopSnapshot): void {
    const owned = (snapshot.shops ?? []).filter((p) => p.shop.role === "owner").map((p) => p.shop);
    this.devices.keepOnly(owned.map((shop) => shop.id));
    for (const shop of owned) void this.tellDevicesOf(shop).catch(() => undefined);
  }

  /** Reads `shop`'s devices and says each sign-in the app has not said yet (`device.new`), once, oldest first. A read that
   *  did not work says and remembers nothing, and so does one that ended after the person signed out (which clears what the
   *  host holds of the shops) or left the shop, or after the host stopped: the next read that works tells the sign-ins. */
  private async tellDevicesOf(shop: ShopRow): Promise<void> {
    const listed = await readDevices(this.shopSessions, shop);
    if (!listed || !this.running || partOf(this.snapshot, shop.id)?.shop.role !== "owner") return;
    for (const d of this.devices.fresh(shop.id, listed)) {
      this.emit({ event: "device.new", bot: TEAM, id: d.id, helper: d.name, shop: { id: shop.id, name: shop.name }, at: d.openedAt / 1000 });
    }
  }

  /** Keeps the read on disk for the next run, unless Settings has moved the choice off this shop. Never waited on. */
  private keep(snapshot: ShopSnapshot, ticket: number | undefined): void {
    const tenant = this.tenant();
    if (!this.disk || ticket === undefined || !tenant || !this.keeping()) return;
    void this.disk.keep(this.session.origin, tenant, snapshot, ticket);
  }

  private backoff(): number {
    const delay = Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** this.attempt);
    this.attempt += 1;
    return delay;
  }

  private schedule(ms: number): void {
    this.clearTimer();
    if (!this.running) return;
    this.timerAt = this.now() + ms;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.timerAt = null;
      void this.cycle();
    }, ms);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.timerAt = null;
  }

  /** Moves the next read to `at` when the one scheduled is due later; never later than it was. */
  private readBy(at: number): void {
    if (this.timerAt !== null && this.timerAt <= at) return;
    this.schedule(Math.max(0, at - this.now()));
  }

  // ---- the live feed ----------------------------------------------------------------------------------------------

  /** A shop's feed said something its screens read changed (feed.ts). The shops are read again a second from now, so pings
   *  from several shops are one read, and never sooner than `FRESH_MS` after the last read, so the feed never reads more
   *  often than a screen may. A ping while a read is on its way gets another read after it, since that one may have been
   *  asked before the change. Only while the API answers: during an outage the host's own retries decide when it reads,
   *  and before the first read there is nothing to read sooner. */
  private onFeedPing(): void {
    // The feeds stop with the host, so a ping only ever comes while it runs; with the link open there is always a read.
    if (this.link !== "open" || !this.snapshot) return;
    if (this.reading) {
      this.pinged = true;
      return;
    }
    this.readBy(Math.max(this.now() + FEED_DEBOUNCE_MS, this.snapshot.readAt + FRESH_MS));
  }

  /** Whether `shop`'s feed is on, with a one-use ticket to open it with: `POST /v1/feed/ticket` with exactly `{}`, sent with
   *  that shop's own session as every write of the shop's is (`shopSessions.write`), which opens the session again first if
   *  it had ended. The session goes only in that request's `Authorization`; the socket carries the ticket. A 401 that ends
   *  the person's place in the shop ends it here as it does for the minute's read (`depart`), and the shop is not followed.
   *  The API's `feature_disabled`, and the 404 of an API from before the feed, are off; anything else, a 200 this build
   *  cannot read included, is tried again later. It changes nothing the shop's screens show: a ticket that is never used
   *  ends by itself. */
  private async lookAtFeed(shop: string): Promise<Look> {
    const answer = await this.shopSessions.write(shop, FEED_TICKET_PATH, {});
    // The host stopped while the look was asked: nothing it found is said, and the stopped follower ignores the answer.
    if (!this.running) return { kind: "stop" };
    if (answer.kind === "left") {
      this.depart([{ shop, departure: answer.departure }]);
      return { kind: "stop" };
    }
    // An answer of signed out needs nothing here: a session that ends tells the host first, which stops every feed
    // (`onSession`), so the follower is stopped by the time this answer reaches it.
    if (answer.kind === "ok") {
      const ticket = ticketOf(answer.json);
      return ticket ? { kind: "on", ticket } : { kind: "retry" };
    }
    if (answer.kind === "refused" && ((answer.status === 403 && answer.code === "feature_disabled") || answer.status === 404)) {
      return { kind: "off" };
    }
    return { kind: "retry" };
  }

  /** Moves to a link and what stands in for the shop with it, and tells the listeners when either changed. */
  private show(link: LinkState, cache: CacheView): void {
    const same = sameView(this.cache, cache);
    if (this.link === link && same) return;
    this.link = link;
    if (!same) this.cache = cache;
    for (const fn of [...this.linkFns]) fn(link);
  }

  private emit(ev: HostEvent): void {
    for (const fn of [...this.eventFns]) fn(ev);
  }

  /** Each ask that was waiting in `was` and is not in `now`, as the event that takes it out of Needs you. An ask the
   *  person answered here closes in the words the API gave (`closings`). Any other is read from `now`: a request asked
   *  again at another revision changed, and its new version is an ask of its own; a shop the person's place in ended says so.
   *  Otherwise the request is over and nothing here says how: it was decided, taken back, ended or timed out. Its card closes
   *  at once as the two reads tell it (an action that ran out of time timed out, one that is gone with its task was cancelled,
   *  any other was decided) only when the shop's recent requests cannot say better, and they are read once for each shop
   *  that has such an ask (`closeFromRecent`), never when no ask left and never for an ask the person answered here. */
  private emitLeft(was: ShopSnapshot, now: ShopSnapshot): void {
    const still = new Set(pendingAsks(now).map((a) => a.request_id));
    const shops = !!(was.shops || now.shops);
    const unsettled: Unsettled[] = [];
    for (const { request_id: id } of pendingAsks(was)) {
      if (still.has(id)) continue;
      const own = this.closings.get(id);
      this.closings.delete(id);
      if (own) {
        this.emitClosing(id, own);
        continue;
      }
      const gone = shops ? leftShopHow(id, was, now, (shop) => this.departedWords(shop), this.now()) : leftHow(id, now);
      if (gone.over) unsettled.push({ id, closing: gone.closing, ...gone.over });
      else this.emitClosing(id, gone.closing);
    }
    if (unsettled.length) void this.closeFromRecent(unsettled, was).catch(() => undefined);
    // A question has no request to look up: when the shop stops listing it, it was answered somewhere (this app's own card is marked
    // answered by the store, which the event leaves as it is), or the person's place in the shop ended, which its card says in the
    // same words an ask's does.
    for (const { id, reason } of questionsLeft(was, now)) {
      const ref = reason === "cancelled" ? parseQuestionRef(id) : null;
      const words = ref ? this.departedWords(ref.shop) : null;
      this.emitClosing(id, words ? { reason, note: words } : { reason });
    }
  }

  /** The event that closes an ask's card. */
  private emitClosing(id: string, closing: Closing): void {
    this.emit({
      event: "prompt.expired",
      bot: TEAM,
      request_id: id,
      reason: closing.reason,
      ...(closing.note ? { note: closing.note } : {}),
      ...(closing.via ? { via: closing.via } : {}),
    });
  }

  /** Closes the cards of asks whose requests are over, in how each was settled. Each shop that has such an ask has its recent
   *  requests read once (`GET /v1/approvals?state=recent`, with that shop's own session, or the sign-in's for the signed-in
   *  tenant's own shop), all at the same time, so one shop's ask never waits for another's read. This only reads: nothing is
   *  decided, answered or passed on here, so approval-core's rules stay the one way round a request.
   *
   *  A card is held open for the read for `LEFT_READ_MS` at most. One that the read does not speak for (it failed, answered
   *  anything but that list, does not list the request, lists another revision of it, or says it is still waiting) closes as the
   *  two reads said (`Unsettled.closing`), and so does every card whose read has not answered by then; an answer that comes
   *  later is never used. Each card is closed once, whatever goes wrong in saying how. */
  private async closeFromRecent(asks: readonly Unsettled[], was: ShopSnapshot): Promise<void> {
    const forgotten = this.forgotten;
    const byShop = new Map<string, Unsettled[]>();
    for (const ask of asks) byShop.set(ask.shop, [...(byShop.get(ask.shop) ?? []), ask]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), LEFT_READ_MS);
    });
    try {
      await Promise.all(
        [...byShop].map(async ([shop, group]) => {
          const read = await Promise.race([this.readRecent(shop), deadline]);
          // The host forgot the shop while it was read (it stopped, or the person signed out, and perhaps someone else signed in): no
          // card of theirs is left to close, and what was read is of a shop that is no longer shown.
          if (forgotten !== this.forgotten) return;
          let closings: Closing[];
          try {
            closings = this.settledClosings(read, shop, group, was);
          } catch {
            // Whatever went wrong in saying how, a card is never left open for it: it closes as the two reads said.
            closings = group.map((ask) => ask.closing);
          }
          group.forEach((ask, i) => this.emitClosing(ask.id, closings[i]));
        }),
      );
    } finally {
      clearTimeout(timer);
    }
  }

  /** How each card of `group`, the asks of `shop` whose requests are over, closes, given what the read of the shop's recent requests
   *  came to: the words of each request's record when the list speaks for it (decided.ts); the words of the shop's departure when the
   *  person's place in it ended in that read, which is handled as in any other (its session went at once, `depart`); and the closing
   *  the two reads gave for every card the read does not speak for. */
  private settledClosings(read: Recent | null, shop: string, group: readonly Unsettled[], was: ShopSnapshot): Closing[] {
    if (read && "left" in read) {
      this.depart([{ shop, departure: read.left }]);
      const words = this.departedWords(shop);
      return group.map((ask) => (words ? { reason: "cancelled", note: words } : ask.closing));
    }
    const part = shop ? partOf(was, shop) : undefined;
    const ctx: DecidedContext = {
      names: helperNames(shop ? (part?.approvals ?? []) : was.approvals, read?.records ?? []),
      members: teamNames(shop ? part?.work?.team : was.team),
      // to a helper the owner's decision is the owner's, by name, and never "yours"
      ...(part?.shop.role === "helper" ? { owner: part.shop.owner } : {}),
      now: this.now(),
    };
    return group.map((ask) => (read && closingFor(read.records, ask.asked, ctx)) || ask.closing);
  }

  /** One shop's recent requests, read with its own session ("" is the signed-in tenant's own, read with the sign-in): the
   *  records, or that the person's place in the shop ended. Null for anything else, which fails nothing: the card then closes as
   *  it did before there was a read. */
  private async readRecent(shop: string): Promise<Recent | null> {
    try {
      const answer = shop ? await this.shopSessions.read(shop, RECENT_PATH) : await this.session.read(RECENT_PATH);
      if (answer.kind === "left") return { left: answer.departure };
      const records = recentOf(answer);
      return records ? { records } : null;
    } catch {
      return null;
    }
  }

  /** Keeps how the card of an ask the person answered here closes once the shop is read again: in the API's words when it said the
   *  request is over, and, when the API took the answer, as decided, so the read that finds the ask gone has nothing to look up.
   *  The card is marked answered by the store by then, and `prompt.expired` leaves an answered card as it is. */
  private keepClosing(askRef: string, outcome: Outcome): void {
    if (outcome.ok) this.closings.set(askRef, { reason: "resolved" });
    else if (outcome.closing) this.closings.set(askRef, outcome.closing);
  }

  /** Records an approved action that is still dispatching or unconfirmed so a later read can converge its delivery outcome on the card. */
  private trackApprovedAction(key: string, info: { askRef: string; line: boolean; notifiedUnknown?: boolean }): void {
    if (this.approvedActions.size >= APPROVED_ACTIONS_MAX) {
      const oldest = this.approvedActions.keys().next().value;
      if (oldest !== undefined) this.approvedActions.delete(oldest);
    }
    this.approvedActions.set(key, info);
  }

  /** Forces a fresh read-only snapshot from the API (bypassing the 15s cache, never retrying a write)
   *  and returns the authoritative operation status for `operationId` if present in the snapshot (#1153). */
  async checkOperationStatus(operationId: string): Promise<FetchedOperationStatus | null> {
    const snapshot = await this.currentFresh();
    return operationStatusOf(snapshot, operationId);
  }

  /** Extracts delivery status and decision timestamp from a taken decision response, tracking dispatching actions for async updates (item 363). */
  private decisionDelivery(
    answered: Answer,
    approval: ShopApproval,
    choice: ApprovalChoice,
    shop: string,
    askRef: string,
    forgotten: number,
  ): OpMap["approval.respond"]["result"] {
    const body = answered.kind === "ok" && isObj(answered.json) ? answered.json : {};
    const result = isObj(body.result) ? body.result : {};
    const decision = isObj(result.decision) ? result.decision : {};
    const decidedAt = typeof decision.decidedAt === "number" && Number.isFinite(decision.decidedAt) && decision.decidedAt > 0 ? decision.decidedAt : this.now();
    if (choice !== "once") return { resolved_at: decidedAt };
    const action = typeof body.action === "string" ? body.action : undefined;
    if (action === undefined) return { resolved_at: decidedAt };
    const stage = deliveryStageOf(answered)?.stage;
    const detail = detailOf(approval.record.request);
    const line = detail.operationType === "line.message.push";
    if (stage === "failed") {
      return { delivery: "failed", send_failed: t(line ? "card.sendRefusedLine" : "card.sendRefused"), resolved_at: decidedAt };
    }
    if (stage === "delivered" || stage === "read") return { delivery: "sent", resolved_at: decidedAt };
    if (stage === "unknown") {
      // Keep tracking unknown actions (marked notified) so a later Check status read converges late success to one receipt (#1153).
      if (this.forgotten === forgotten) {
        const actionId = detail.actionId ?? approval.record.request.id;
        this.trackApprovedAction(`${shop}\0${actionId}`, { askRef, line, notifiedUnknown: true });
      }
      return { delivery: "unknown", resolved_at: decidedAt };
    }
    // Never track into a newer session if sign-out or stop occurred while the decision write was in flight (CodeRabbit rules 1 and 4).
    if (stage === "accepted" && this.forgotten === forgotten) {
      const actionId = detail.actionId ?? approval.record.request.id;
      this.trackApprovedAction(`${shop}\0${actionId}`, { askRef, line });
    }
    return { resolved_at: decidedAt };
  }

  /** Emits delivery updates for any approved actions that finished dispatching between reads (item 363). */
  private emitApprovedDeliveries(now: ShopSnapshot): void {
    if (this.approvedActions.size === 0) return;
    const groups: { shop: string; tasks: ShopSnapshot["tasks"] }[] = now.shops
      ? now.shops.map((p) => ({ shop: p.shop.id, tasks: p.work?.tasks ?? [] }))
      : [{ shop: "", tasks: now.tasks }];
    for (const { shop, tasks } of groups) {
      for (const task of tasks) {
        for (const a of task.actions) {
          const key = `${shop}\0${a.id}`;
          const tracked = this.approvedActions.get(key);
          if (!tracked) continue;
          if (a.state === "failed") {
            this.approvedActions.delete(key);
            this.emit({
              event: "approval.delivery",
              bot: TEAM,
              request_id: tracked.askRef,
              delivery: "failed",
              reason: t(tracked.line ? "card.sendRefusedLine" : "card.sendRefused"),
            });
          } else if (a.state === "confirmed") {
            this.approvedActions.delete(key);
            this.emit({
              event: "approval.delivery",
              bot: TEAM,
              request_id: tracked.askRef,
              delivery: "sent",
              ...(a.dispatchedAt !== null ? { at: a.dispatchedAt } : {}),
            });
          } else if (a.state === "unknown") {
            // Emit unknown once and keep tracking so late provider confirmation converges cleanly on Check status (#1153).
            if (!tracked.notifiedUnknown) {
              tracked.notifiedUnknown = true;
              this.emit({ event: "approval.delivery", bot: TEAM, request_id: tracked.askRef, delivery: "unknown" });
            }
          }
        }
      }
    }
  }

  /** The person's answer to an ask, sent to the decide route as exactly the option that does what they chose and the
   *  revision their card showed; the role is the session's, never sent. Refused here, with nothing sent, for an ask the
   *  shop no longer holds, one the shop has moved to another revision since the card showed it, one this build cannot
   *  answer, and a choice the request does not offer. Taken only when the API says it was decided; after any answer sent,
   *  whatever came back, the shop is read again. */
  private async answer(askRef: string, choice: ApprovalChoice): Promise<OpMap["approval.respond"]["result"]> {
    if (this.snapshot?.shops) return this.answerAtShop(this.snapshot, askRef, choice);
    const ref = parseAskId(askRef);
    const snapshot = this.snapshot;
    const approval = ref && snapshot ? snapshot.approvals.find((a) => a.record.request.id === ref.id && isAsk(a)) : undefined;
    if (!ref || !snapshot || !approval) throw notFound();
    if (approval.record.request.revision !== ref.revision) throw new OpError("changed", t("rt.ask.changed"));
    const request = answerable(approval);
    if (!request) throw new OpError("update_app", t("rt.updateToAnswer"));
    const option = optionFor(request, choice);
    if (!option) throw new OpError("not_offered", t("rt.ask.notOffered"));
    const forgotten = this.forgotten;
    const answered = await this.session.write(decisionPath(request.id), { optionId: option.id, seenRevision: ref.revision });
    const names = new Map(snapshot.approvals.flatMap((a) => (a.passedOn?.name ? [[a.passedOn.by, a.passedOn.name] as const] : [])));
    const outcome = outcomeOf(answered, { kind: request.kind, names, now: this.now(), members: teamNames(snapshot.team) });
    this.keepClosing(askRef, outcome);
    void this.refresh().catch(() => undefined);
    if (!outcome.ok) throw new OpError(outcome.code, outcome.words);
    return this.decisionDelivery(answered, approval, choice, "", askRef, forgotten);
  }

  /** The ask `askRef` names among the shops of `snapshot`, with its shop: the shop its id names, never the one viewed.
   *  Refused, with nothing sent, for an ask no shop of the read holds now and for one the shop has moved to another
   *  revision since its card showed it. */
  private askAtShop(snapshot: ShopSnapshot, askRef: string): { part: ShopPart; approval: ShopApproval; revision: number } {
    const ref = parseShopAskId(askRef);
    const part = ref ? partOf(snapshot, ref.shop) : undefined;
    const approval = ref && part ? part.approvals.find((a) => a.record.request.id === ref.id && isAsk(a)) : undefined;
    if (!ref || !part || !approval) throw notFound();
    if (approval.record.request.revision !== ref.revision) throw new OpError("changed", t("rt.ask.changed"));
    return { part, approval, revision: ref.revision };
  }

  /** An answer to an ask of one of several shops: as `answer` is, but sent with that shop's own session (shops.ts), and
   *  refused here, with nothing sent, when the person's role there may not decide the request's kind (approval-core's
   *  `mayDecide`, the rule the API decides with). */
  private async answerAtShop(snapshot: ShopSnapshot, askRef: string, choice: ApprovalChoice): Promise<OpMap["approval.respond"]["result"]> {
    const { part, approval, revision } = this.askAtShop(snapshot, askRef);
    const request = answerable(approval);
    if (!request) throw new OpError("update_app", t("rt.updateToAnswer"));
    if (!mayDecide(part.shop.role, request.kind)) throw new OpError("not_permitted", onlyOwnerWords(request.kind, part.shop.owner));
    const option = optionFor(request, choice);
    if (!option) throw new OpError("not_offered", t("rt.ask.notOffered"));
    const forgotten = this.forgotten;
    const answered = await this.shopSessions.write(part.shop.id, decisionPath(request.id), { optionId: option.id, seenRevision: revision });
    if (answered.kind === "left") {
      this.depart([{ shop: part.shop.id, departure: answered.departure }]);
      throw new OpError(answered.departure.why, this.departedWords(part.shop.id) ?? t("rt.notFound"));
    }
    const names = new Map(part.approvals.flatMap((a) => (a.passedOn?.name ? [[a.passedOn.by, a.passedOn.name] as const] : [])));
    // to a helper the owner's decision is the owner's, by name, and never "yours" or "from your LINE link"
    const outcome = outcomeOf(answered, { kind: request.kind, names, now: this.now(), members: teamNames(part.work?.team),
      ...(part.shop.role === "helper" ? { owner: part.shop.owner } : {}) });
    this.keepClosing(askRef, outcome);
    void this.refresh().catch(() => undefined);
    if (!outcome.ok) throw new OpError(outcome.code, outcome.words);
    return this.decisionDelivery(answered, approval, choice, part.shop.id, askRef, forgotten);
  }

  /** A helper passing an ask of their shop on to its owner, with a note, through that shop's own session: exactly
   *  `{ note }` (docs/pilot-api.md, "A helper's own routes"). It decides nothing; the ask keeps waiting for the owner.
   *  Refused here, with nothing sent, for anything but a request the person may pass on: a helper's, of a kind only the
   *  owner decides, not passed on yet, and a note of 1 to 500 characters. */
  private async passOn(askRef: string, note: string): Promise<{ passed_on: PassedOnNote }> {
    const snapshot = this.snapshot;
    if (!snapshot?.shops) throw notFound();
    const { part, approval } = this.askAtShop(snapshot, askRef);
    const request = answerable(approval);
    if (!request) throw new OpError("update_app", t("rt.updateToAnswer"));
    if (part.shop.role !== "helper") throw new OpError("not_a_helper", t("rt.pass.helpersOnly"));
    if (mayDecide("helper", request.kind)) throw new OpError("decide_yourself", t("rt.pass.yours"));
    if (approval.passedOn) throw new OpError("already_passed", t("rt.pass.already", { owner: part.shop.owner }));
    const text = typeof note === "string" ? note.trim() : "";
    if (!text || [...text].length > MAX_NOTE) throw new OpError("bad_note", t("rt.pass.badNote"));
    const answered = await this.shopSessions.write(part.shop.id, PASS_ON_PATH(request.id), { note: text });
    void this.refresh().catch(() => undefined);
    if (answered.kind === "left") {
      this.depart([{ shop: part.shop.id, departure: answered.departure }]);
      throw new OpError(answered.departure.why, this.departedWords(part.shop.id) ?? t("rt.notFound"));
    }
    if (answered.kind === "ok") return { passed_on: { name: "", note: text, at: this.now() / 1000 } };
    if (answered.kind !== "refused") throw new OpError(answered.kind, t(answered.kind === "signed_out" ? "rt.signedOut" : "rt.ask.noReply"));
    const words: Record<string, string> = {
      bad_note: t("rt.pass.badNote"),
      decide_yourself: t("rt.pass.yours"),
      already_passed: t("rt.pass.already", { owner: part.shop.owner }),
      not_a_helper: t("rt.pass.helpersOnly"),
      not_found: t("rt.notFound"),
    };
    throw new OpError(answered.code || "refused", words[answered.code] ?? t("rt.ask.refused"));
  }

  /** Shows `shop` on every page from now on: one of the shops of the latest read (or of the kept one), and nothing is read
   *  for it, since what a shop session may read of it, what waits there, is in every read already. */
  private switchTo(shop: string): Record<string, never> {
    const snapshot = this.snapshot;
    const part = partOf(snapshot, shop);
    if (!snapshot?.shops || !part) throw notFound();
    if (snapshot.viewing === shop) return {};
    // a file held for Manut's next message was attached at the shop shown until now, and never goes to another's chat
    this.chat.shopMoved();
    this.viewing = shop;
    this.snapshot = this.atShops(snapshot.shops, snapshot.unreadable, snapshot.readAt);
    this.emit({ event: "shops.update", bot: TEAM });
    return {};
  }

  /** Makes a shop of the signed-in person's own (docs/pilot-api.md, "Making a shop of your own") and shows it: the API makes
   *  it owned by them from its first write and answers its owner session, which is kept with the sign-in (shops.ts), and the
   *  read that follows lists it with their other shops and shows it on every page, so the switcher has it by the time this
   *  answers. A name or a kind the API would refuse is refused here, with nothing sent. Every refusal keeps the API's code,
   *  so the page can say it in plain words (`MakeShopRefusal`). */
  private async makeShop(p: OpMap["shops.make"]["params"]): Promise<OpMap["shops.make"]["result"]> {
    const name = shopNameOf(p.name);
    if (!name) throw new OpError("invalid_name", t("make.fail.invalid_name"));
    const ownerName = shopNameOf(p.ownerName);
    if (!ownerName) throw new OpError("invalid_owner_name", t("make.fail.invalid_owner_name"));
    if (p.template !== null && !isShopTemplateId(p.template)) throw new OpError("unknown_template", t("make.fail.unknown_template"));
    const made = await this.shopSessions.make({ name, ownerName, template: p.template });
    if (made.kind === "made") {
      // the made shop is shown from now on, so a file held at the shop shown until now never goes to its chat
      this.chat.shopMoved();
      this.viewing = made.shop.id;
      await this.refresh().catch(() => undefined);
      return { shop: made.shop, ...(made.teamWaits ? { teamWaits: true as const } : {}) };
    }
    if (made.kind !== "refused") throw new OpError(made.kind, t(FAILURE_TEXT[made.kind]));
    // The day's sign-ups being full is a 429 of its own, said in its own words; any other 429 is this address's limit.
    const code: MakeShopRefusal = MAKE_REFUSALS.has(made.code) ? (made.code as MakeShopRefusal) : made.status === 429 ? "rate_limited" : "unavailable";
    throw new OpError(code, t(`make.fail.${code}` as Key, { limit: MADE_SHOPS_LIMIT }));
  }

  /** Process-local opaque identifier for the currently signed-in account, or null when signed out. Never contains PII or tokens. */
  accountId(): string | null {
    const tenant = this.tenant();
    if (!tenant) return null;
    let id = this.accountIds.get(tenant);
    if (!id) {
      id = `acct-${this.accountIds.size + 1}`;
      this.accountIds.set(tenant, id);
    }
    return id;
  }

  /** The person's shops for the switcher: the ones they own first, the one viewed, and the ones whose place ended. */
  private shopList(): OpMap["shops.list"]["result"] {
    const snapshot = this.snapshot;
    const left: ShopLeft[] = this.departed.map(({ shop, departure }) => ({
      id: shop.id,
      name: shop.name,
      owner: shop.owner,
      why: departure.why,
      at: departure.at === null ? null : departure.at / 1000,
    }));
    return {
      shops: snapshot?.shops?.map((p) => ({ ...p.shop })) ?? [],
      current: snapshot?.shops ? (snapshot.viewing ?? null) : null,
      left,
    };
  }

  /** What changed between two reads, as the events the store already follows. An ask of one of several shops that is
   *  still waiting but shows otherwise now (a note passed on since, a role that moved) is sent again, and its card
   *  follows; the shops listed, or the one viewed, changing is `shops.update`. */
  private emitChanges(was: ShopSnapshot, now: ShopSnapshot): void {
    const before = new Map(pendingAsks(was).map((a) => [a.request_id, askSig(a)]));
    for (const ask of pendingAsks(now)) {
      const sig = before.get(ask.request_id);
      if (sig === undefined || (ask.shop && sig !== askSig(ask))) this.emit(ask);
    }
    // Buddy's questions: a new one is asked once and one that went is closed below.
    this.tellQuestions(was, now);
    this.emitLeft(was, now);
    this.emitApprovedDeliveries(now);
    if (shopsSig(was) !== shopsSig(now)) this.emit({ event: "shops.update", bot: TEAM });
    const had = new Set(was.tasks.map((task) => task.id));
    const has = new Set(now.tasks.map((task) => task.id));
    for (const row of threadRows(now)) if (!had.has(row.thread)) this.emit({ event: "thread.added", bot: TEAM, thread: row.thread, title: row.title });
    for (const id of had) if (!has.has(id)) this.emit({ event: "thread.removed", bot: TEAM, thread: id });
    const seen = new Set(attentionRows(was).map((m) => m.id));
    for (const row of attentionRows(now)) if (!seen.has(row.id)) this.emit({ event: "message", bot: TEAM, id: row.id, text: row.text });
    if (scheduleSig(was) !== scheduleSig(now)) this.emit({ event: "routines.update", bot: TEAM });
    if (teamSig(was) !== teamSig(now)) this.emit({ event: "bots.update", bot: TEAM });
  }

  /** The questions `now` asks that `was` did not, or asked in other words: a new one is told once, and one that reads otherwise now (the
   *  person has a second shop, so it names its shop, or is down to one, so it no longer does) is told again, which the store's open
   *  card takes (reducer.ts), so no card names a shop beside cards that do not. One that went is not told here but closed (`emitLeft`). */
  private tellQuestions(was: ShopSnapshot, now: ShopSnapshot): void {
    const asked = new Map(pendingQuestions(was).map((q) => [q.request_id, q.question]));
    for (const question of pendingQuestions(now)) if (asked.get(question.request_id) !== question.question) this.emit(question);
  }

  /** The latest read when it is fresh enough, else a new one. While the API cannot be reached the kept read answers at
   *  once, with no request: the host's own retries find out when it can again. A read that fails with nothing kept to
   *  show fails the op with its reason. */
  private async current(): Promise<ShopSnapshot> {
    if (this.snapshot && (this.cache.kind === "showing" || this.now() - this.snapshot.readAt < FRESH_MS)) return this.snapshot;
    const r = await this.read();
    if (!r.ok) {
      if (this.snapshot) return this.snapshot;
      throw new OpError(r.failure, t(FAILURE_TEXT[r.failure]));
    }
    return r.snapshot;
  }

  /** A read made after this call, for a check that must not rest on a kept one: the 15-second snapshot, the kept read shown offline and
   *  the snapshot a failed read falls back to are all refused, so a read that cannot be made fails with its reason (item 237p, the
   *  Allow check). A read already on its way started earlier, so it is waited out and a new one is made. */
  private async currentFresh(): Promise<ShopSnapshot> {
    const before = this.reading;
    if (before) await before;
    const r = await this.read();
    if (!r.ok) throw new OpError(r.failure, t(FAILURE_TEXT[r.failure]));
    return r.snapshot;
  }

  /** The asks still waiting, and Buddy's questions not yet answered, sent again after `chat.open` answered, as a runtime replays them
   *  (store.ts dedupes). */
  private replayAsks(snapshot: ShopSnapshot): void {
    setTimeout(() => {
      if (!this.running) return;
      for (const ask of pendingAsks(snapshot)) this.emit(ask);
      // An answer may remove a question from the current read before this timer runs.
      const current = this.snapshot;
      if (current) for (const question of pendingQuestions(current)) this.emit(question);
    }, 0);
  }

  // ---- Show older -------------------------------------------------------------------------------------------------

  /** The task list `shop` holds in the latest read: that shop's work, or, with "", the signed-in tenant's own read (whose list
   *  it is only while the person is in no shop). Null when the read holds none. */
  private listOf(shop: string): TaskList | null {
    const s = this.snapshot;
    if (!s) return null;
    return shop === "" ? (s.shops ? null : s) : (partOf(s, shop)?.work ?? null);
  }

  /** Changes what Show older holds of `shop`'s list (older.ts), as `edit` says, leaving the rest of the read as it is. `edit` gives
   *  the list as it should be, or null to change nothing. Whether the list was changed. */
  private editOlder(shop: string, edit: (list: TaskList) => TaskList | null): boolean {
    const was = this.snapshot;
    const list = this.listOf(shop);
    const next = list && edit(list);
    if (!was || !list || !next) return false;
    const withOlder = <T extends TaskList>(target: T): T => {
      const { older: _gone, ...rest } = target;
      return (next.older ? { ...rest, older: next.older } : rest) as T;
    };
    if (shop === "") this.snapshot = withOlder(was);
    else {
      const part = partOf(was, shop);
      this.snapshot = this.atShops((was.shops ?? []).map((p) => (p === part && p.work ? { ...p, work: withOlder(p.work) } : p)), was.unreadable, was.readAt);
    }
    return true;
  }

  /** Show older: reads the next page of the viewed shop's tasks (25 of them), from where the newest read stopped or the last older
   *  page ended, with that shop's own session as the minute's read does, and adds it to what the screens show (older.ts). Pressed
   *  again, it reads the page after. Answers where that leaves the list: `more`, or `end` when the API says the list has no more.
   *
   *  Refused here, with nothing sent, while only a kept read is shown (the kept read has no older tasks and the API cannot be reached),
   *  and for a shop the person only helps at, which lists no tasks. A page that cannot be read leaves what is shown as it was, whichever
   *  way: `offline` and `unavailable` say so, and so does any answer that is not a page. A 401 that ends the person's place in the shop
   *  ends it here as it does for the minute's read (`depart`), and one that signs them out is the session's to say. Any other refusal also
   *  reads the shop again, so what changed (the role there, a shop that was deleted) shows as the minute's read shows it. Two presses at
   *  once are one request. */
  private async showOlder(): Promise<{ older: OlderState }> {
    if (this.cache.kind === "showing") throw new OpError("offline", t("older.offline"));
    const snapshot = this.snapshot ?? (await this.current());
    const viewed = snapshot.shops ? partOf(snapshot, snapshot.viewing ?? "") : undefined;
    if (snapshot.shops && !viewed) throw notFound();
    if (viewed && viewed.shop.role !== "owner") throw ownerOnly(viewed.shop);
    const shop = viewed?.shop.id ?? "";
    const running = this.pressing.get(shop);
    if (running) return running;
    const press = this.readOlder(shop).finally(() => this.pressing.delete(shop));
    this.pressing.set(shop, press);
    return press;
  }

  private async readOlder(shop: string): Promise<{ older: OlderState }> {
    const list = this.listOf(shop);
    if (!list) throw notFound();
    const from = nextCursor(list);
    if (from === null) return { older: olderOf(list) ?? "end" };
    // Noted before the request goes out, so a read that lands meanwhile carries what it pushes out of the newest tasks into the
    // list this page will join.
    this.editOlder(shop, askOlder);
    const page = await readTaskPage<ShopAnswer>((path) => (shop === "" ? this.session.read(path) : this.shopSessions.read(shop, path)), from);
    if (page.kind === "ok") {
      // The page is added only if it starts where the list's older tasks now end. When a read let the older pages go while it was on
      // its way (50 or more tasks were made since the last read), it would leave tasks out, so nothing is added and the next press
      // reads from the newest read's cursor again.
      this.editOlder(shop, (l) => addPage(l, from, page));
      const after = this.listOf(shop);
      if (!this.running || !after) throw notFound();
      // an entry it could not read is kept as the newest read keeps its own, never dropped
      if (page.unreadable.length && this.snapshot) this.snapshot = { ...this.snapshot, unreadable: [...this.snapshot.unreadable, ...page.unreadable] };
      return { older: olderOf(after) ?? "end" };
    }
    this.editOlder(shop, (l) => forgetAsk(l, from));
    if (page.kind === "left") {
      this.depart([{ shop, departure: page.departure }]);
      throw new OpError(page.departure.why, this.departedWords(shop) ?? t("rt.notFound"));
    }
    if (page.kind === "signed_out") throw new OpError("signed_out", t("rt.signedOut"));
    if (page.kind === "offline") throw new OpError("offline", t("older.offline"));
    if (page.kind === "refused" || page.kind === "unreadable") {
      // A cursor the API no longer knows (the task it named was deleted) can never read: the next press starts afresh.
      if (page.kind === "refused" && page.status === 400 && page.code === "invalid_cursor") this.editOlder(shop, dropOlder);
      void this.refresh().catch(() => undefined);
    }
    throw new OpError("unavailable", t("older.failed"));
  }

  // ---- the owner's changes to the team ---------------------------------------------------------------------------

  /** The shop a change to the team is for, when the person owns it and its team was read: the shop the op names (the shop its list
   *  was read for, never the one the switcher shows by now). An op that names none is refused, never read as the shop viewed.
   *  Always sent with that shop's own session. Refused here, with nothing sent, for a shop that is not the person's
   *  (`not_found`) and for a shop they help at (the team there is its owner's), and `not_yet` for the signed-in tenant (the API
   *  knows no team for it). */
  private ownedTeam(named: unknown): { shop: ShopRow; snapshot: ShopSnapshot; work: ShopWork } {
    const snapshot = this.snapshot;
    // A person in no shop has no team: only their own sign-in's schedules, which no session changes.
    if (!snapshot?.shops) return named === null || named === undefined ? notYet() : failWith(notFound());
    const part = typeof named === "string" ? partOf(snapshot, named) : undefined;
    if (!part) return failWith(notFound());
    if (part.shop.role !== "owner") throw ownerOnly(part.shop);
    if (!part.work) return notYet();
    return { shop: part.shop, snapshot, work: part.work };
  }

  /** Sends one change to `shop`'s team, as exactly `body`, with that shop's own session, and reads the shop again whatever came
   *  back, so every page shows what the API holds. The API's answer when it made the change; else the refusal, in words. A change
   *  that got no answer is never sent again from here: the API may have it. The read that follows says whether it did, and it is
   *  waited for before the refusal is thrown, so the list the page asks for next is that read (`words` says a refusal the API
   *  gave that has words of its own). */
  private async change(shop: ShopRow, path: string, body: Record<string, unknown>, words?: (code: string) => string | null): Promise<unknown> {
    const answer = await this.shopSessions.write(shop.id, path, body);
    const follow = this.refresh().catch(() => undefined);
    if (answer.kind === "ok") return answer.json;
    // A press refused as taken or too old may have started a run this page has not read yet, so the refusal waits for the read that
    // follows and the card shows what the API holds, not a last run from before the press (CodeRabbit on #1020).
    const stale = answer.kind === "refused" && (answer.code === "already_pressed" || answer.code === "press_expired");
    if (answer.kind === "unavailable" || answer.kind === "offline" || stale) await follow;
    throw this.changeRefused(shop, answer, words);
  }

  private changeRefused(shop: ShopRow, answer: Exclude<ShopAnswer, { kind: "ok" }>, words?: (code: string) => string | null): OpError {
    if (answer.kind === "left") {
      this.depart([{ shop: shop.id, departure: answer.departure }]);
      return new OpError(answer.departure.why, this.departedWords(shop.id) ?? t("rt.notFound"));
    }
    if (answer.kind === "signed_out") return new OpError("signed_out", t("rt.signedOut"));
    if (answer.kind === "offline") return new OpError("offline", t("rt.offline"));
    if (answer.kind === "unavailable") return new OpError("unavailable", t("rt.change.noReply"));
    if (answer.status === 403 && answer.code === "owner_only") return ownerOnly(shop);
    const said = words?.(answer.code);
    if (said) return new OpError(answer.code, said);
    if (answer.status === 404) return new OpError("not_found", t("rt.notFound"));
    return new OpError(answer.code || "refused", t("rt.change.refused"));
  }

  /** Buddy's menu for the team viewed (`GET /v1/chat/model`, item 238ib): the choice and each model's price, with the owner's own session.
   *  Refused here, with nothing sent, for a team the person only helps at, so a helper never reads what a model costs, and while only a kept
   *  read is shown. An answer that is not whole is never drawn: a price that cannot be read exactly is not guessed at. */
  private async teamModels(): Promise<ModelOptions> {
    if (this.cache.kind === "showing") throw new OpError("offline", t("rt.offline"));
    const { shop } = this.ownedTeam(this.snapshot?.viewing);
    const answer = await this.shopSessions.read(shop.id, CHAT_MODEL_PATH);
    // A read that got no usable answer says so in a read's words; "checking whether it changed" is for a write.
    if (answer.kind === "unavailable") throw new OpError("unavailable", t("rt.unavailable"));
    if (answer.kind !== "ok") throw this.changeRefused(shop, answer);
    const read = decodeChatModel(answer.json);
    if (!read) throw new OpError("unavailable", t("rt.change.unreadable"));
    return modelOptions(read);
  }

  /** The team's model: `POST /v1/chat/model` with exactly `{ model }` and the owner's session. It shows the new choice only once the API
   *  answered it by name, so a refusal leaves the menu on the model the API holds. The model's maker is the menu's one, and there is no
   *  reasoning to set, so anything else is refused first with nothing sent. */
  private async setTeamModel(p: OpMap["chat.set_model"]["params"]): Promise<ModelCurrent> {
    const { shop } = this.ownedTeam(this.snapshot?.viewing);
    if (typeof p.model !== "string" || !p.model || (p.provider !== undefined && p.provider !== MODEL_PROVIDER.slug) || (p.reasoning !== undefined && p.reasoning !== "")) {
      throw new OpError("bad_request", t("rt.change.refused"));
    }
    const json = (await this.change(shop, CHAT_MODEL_PATH, { model: p.model }, (code) => (code === "unknown_model" ? t("mp.teamUnknown") : null))) as { model?: unknown } | null;
    if (!json || json.model !== p.model) throw new OpError("unavailable", t("rt.change.unreadable"));
    return { model: p.model, provider: MODEL_PROVIDER.slug, reasoning: "" };
  }

  /** Checks that an optional `expectedShop` named by the caller matches the viewed shop before acting, refusing `shop_moved`
   *  with nothing sent if the switcher has already moved on (item 327b). */
  private expectedTeam(expectedShop?: string): { shop: ShopRow; snapshot: ShopSnapshot; work: ShopWork } {
    const viewing = this.snapshot?.viewing;
    const expected = typeof expectedShop === "string" ? expectedShop : undefined;
    if (expected !== undefined && expected !== viewing) throw new OpError("shop_moved", t("team.shopMoved"));
    return this.ownedTeam(expected ?? viewing);
  }

  /** Pause everyone, or Resume everyone: `POST /v1/team/pause` or `/v1/team/resume` with `{ expectedShop }`, for the shop viewed.
   *  apps/api's pause holds the team's routines and, since item 239, stops each running job at its next safe point unless a
   *  request of it waits for the owner (`jobs: "safe_point"`). Its answer is the team as it now stands, shown at once. */
  private async pauseTeam(paused: boolean, expectedShop?: string): Promise<TeamState> {
    const { shop } = this.expectedTeam(expectedShop);
    const ticket = this.teamTicket(shop.id);
    const answered = decodeTeam(await this.change(shop, paused ? "/v1/team/pause" : "/v1/team/resume",
      { expectedShop: shop.id }, memberWords));
    if (!answered) throw new OpError("unavailable", t("rt.change.noReply"));
    this.showTeamAnswer(shop.id, ticket, answered);
    const state = this.snapshot && teamStateOf(this.snapshot);
    if (!state) throw new OpError("unavailable", t("rt.change.noReply"));
    return state;
  }

  /** Stops one job: `POST /v1/jobs/stop` with exactly `{ taskId }` and the owner's own session for the shop viewed (item 238f; the API
   *  is 238e). Only a task the read lists is sent, and the API alone finds its newest run, so no attempt is ever named from here. The
   *  API's `not_running` (the job had stopped, was done, or waits for the owner) is `already`, not a failure. The shop is read again
   *  whatever came back, and waited for, so the job the screen reads next is the stopped one. Refused here, with nothing sent, while
   *  only a kept read is shown, for a shop the person helps at, and for a person in no shop. */
  private async stopJob(job: unknown): Promise<{ job: string; already: boolean }> {
    if (this.cache.kind === "showing") throw new OpError("offline", t("rt.offline"));
    const { shop, snapshot } = this.ownedTeam(this.snapshot?.viewing);
    const knownGroup = typeof job === "string" && (this.knownMultiGroups.get(shop.id)?.has(job) ?? false);
    if (typeof job !== "string" || (!jobOf(snapshot, job) && !knownGroup)) throw notFound();
    try {
      const json = (await this.change(shop, "/v1/jobs/stop", { taskId: job }, (code) => (code === "not_running" ? t("job.stopAlready") : null))) as { taskId?: unknown } | null;
      // An answer that does not name the task is never taken as a stop: the read that follows says what the API holds.
      if (!json || json.taskId !== job) throw new OpError("unavailable", t("rt.change.unreadable"));
    } catch (e) {
      // Whatever the refusal, the read that follows is waited for, so the page's next job read is not the pre-stop snapshot.
      await this.refresh().catch(() => undefined);
      if (e instanceof OpError && e.code === "not_running") return { job, already: true };
      throw e;
    }
    await this.refresh().catch(() => undefined);
    return { job, already: false };
  }

  /** Reads the multi-member job plan for `job` (a groupId or child taskId, item 385d) via `GET /v1/jobs/multi`.
   *  Fails closed on malformed/cyclic/contradictory payloads, fences session sign-out/forget across awaits, returns
   *  null cleanly on older servers (`404`), restricted helpers (`403`), or offline cache reads, throws on transient
   *  transport/5xx failures so live callers can preserve last verified state, and remembers verified groupIds per shop. */
  private async readMultiJob(job: unknown): Promise<{ plan: MultiJobPlan | null; summary: MultiJobSummary | null }> {
    if (this.cache.kind === "showing") return { plan: null, summary: null };
    if (typeof job !== "string" || job.length === 0 || job.length > 512 || MULTI_CONTROL_CHAR.test(job)) {
      return { plan: null, summary: null };
    }
    const chain = this.session.signInChain;
    const forgotten = this.forgotten;
    const stale = () => !this.running || chain !== this.session.signInChain || forgotten !== this.forgotten || this.cache.kind === "showing";
    const snapshot = this.snapshot ?? (await this.current());
    if (stale()) return { plan: null, summary: null };
    const shopId = snapshot.shops ? (snapshot.viewing ?? null) : null;
    if (!shopId) return { plan: null, summary: null };
    const answer = await this.shopSessions.read(shopId, `/v1/jobs/multi?id=${encodeURIComponent(job)}`);
    if (stale()) return { plan: null, summary: null };
    if (answer.kind === "left") {
      if (this.snapshot?.shops?.some((p) => p.shop.id === shopId)) {
        this.depart([{ shop: shopId, departure: answer.departure }]);
      }
      return { plan: null, summary: null };
    }
    if (answer.kind === "offline") throw new OpError("offline", t("rt.offline"));
    if (answer.kind === "unavailable") throw new OpError("unavailable", t("rt.unavailable"));
    if (answer.kind === "signed_out") return { plan: null, summary: null };
    // Older servers (`404 not_found`) and helpers without chats access (`403 owner_only`) degrade cleanly to single-job view.
    if (answer.kind === "refused") return { plan: null, summary: null };
    if (!isObj(answer.json)) return { plan: null, summary: null };
    const plan = decodeMultiJobPlan(answer.json.plan);
    if (!plan) return { plan: null, summary: null };
    if (this.snapshot?.shops?.some((p) => p.shop.id === shopId)) {
      let groups = this.knownMultiGroups.get(shopId);
      if (!groups) {
        groups = new Set<string>();
        this.knownMultiGroups.set(shopId, groups);
      }
      if (groups.size >= 100 && !groups.has(plan.groupId)) {
        const oldest = groups.values().next().value;
        if (oldest) groups.delete(oldest);
      }
      groups.add(plan.groupId);
    }
    return { plan, summary: summarizeMultiJob(plan) };
  }

  /** Do it again with a note: `POST /v1/jobs/redo` with exactly `{ taskId, note }`, for a job of the shop viewed, which the person owns.
   *  What the API would refuse for the job as the read shows it, or for the note, is refused here first, with nothing sent. The API
   *  answers once the run ended, and the shop is read again before this answers, so the job view's next read shows the new draft. A
   *  redo that got no answer is never sent again (a second would start a second run): the read that follows says whether it started. */
  private async redoJob(p: OpMap["jobs.redo"]["params"]): Promise<OpMap["jobs.redo"]["result"]> {
    // A kept read is not the live shop: a run must not start from a job only a kept read shows.
    if (this.cache.kind === "showing") throw new OpError("offline", t("rt.offline"));
    const { shop, snapshot } = this.ownedTeam(this.snapshot?.viewing);
    const id = typeof p.job === "string" ? p.job : "";
    const redoMessage = (code: string, blank = false): string | null =>
      code === "unconfirmed" ? t("job.redo.unconfirmed") : redoWords(code, blank);
    const refused = redoRefusal(snapshot, id, this.now());
    if (refused === "not_found") throw notFound();
    if (refused) throw new OpError(refused, redoMessage(refused) ?? t("rt.change.refused"));
    const note = redoNote(p.note);
    if ("refused" in note) throw new OpError(note.refused, redoMessage(note.refused, note.blank) ?? t("rt.change.refused"));
    // The job was checked against one read, so a second redo of the same task, sent while the first has no answer, would pass that
    // check too and start a second run. It is refused as a running job is, until the first is answered.
    const key = `${shop.id}\u0000${id}`;
    if (this.redoing.has(key)) throw new OpError("running", redoMessage("running") ?? t("rt.change.refused"));
    this.redoing.add(key);
    let json: unknown;
    try {
      json = await this.change(shop, JOBS_REDO_PATH, { taskId: id, note: note.note }, (code) => redoMessage(code));
    } catch (e) {
      if (e instanceof OpError && e.code === "unavailable") throw new OpError("unavailable", t("job.redo.noReply"));
      throw e;
    } finally {
      this.redoing.delete(key);
    }
    await this.refresh().catch(() => undefined);
    const answered = decodeRedo(json);
    if (!answered) throw new OpError("unavailable", t("rt.change.unreadable"));
    return answered;
  }

  /** The owner's next step for a job (item 237o2): `POST /v1/jobs/next` with exactly `{ taskId, act, pressId, attemptId }`, for a member's
   *  job of the shop viewed, which the person owns. A new press is checked against the read first, as the API would check it (the view it
   *  was made on, what the job offers), and refused with nothing sent. A press sent before and not answered goes again exactly as it went,
   *  so the API, which takes each press once, answers what it did. An answer that was lost, or that cannot be read, is "we could not
   *  confirm whether it started" (`unknown`), and the press is kept for the screen to send again; a refusal ends it. The shop is read again
   *  before this answers, so the job view's next read shows the retried, skipped or new run. */
  private async nextJob(p: OpMap["jobs.next"]["params"]): Promise<OpMap["jobs.next"]["result"]> {
    // A kept read is not the live shop: a run must not start from a job only a kept read shows.
    if (this.cache.kind === "showing") throw new OpError("offline", t("rt.offline"));
    const { shop, snapshot } = this.ownedTeam(this.snapshot?.viewing);
    // Kept by the job, not by the press id: a screen closed and opened again makes a new id, and the press the first one sent
    // (which may have started a run) must still be the one that goes, so the API answers it with `already`.
    const key = `${shop.id}\u0000${typeof p.job === "string" ? p.job : ""}`;
    let body = this.nextSent.get(key);
    if (!body) {
      const made = nextBody(snapshot, p);
      if ("refused" in made) throw made.refused === "not_found" ? notFound() : new OpError(made.refused, nextWords(made.refused) ?? t("rt.change.refused"));
      body = made;
      this.nextSent.set(key, body);
      while (this.nextSent.size > NEXT_SENT_MAX) this.nextSent.delete(this.nextSent.keys().next().value!);
    }
    let json: unknown;
    try {
      json = await this.change(shop, JOBS_NEXT_PATH, body, nextWords);
    } catch (e) {
      // No answer came: the press may have started. It is kept, and the screen says it could not confirm. A dropped connection
      // or a timeout after the request went out reads `offline` too (the shell's exit codes, api_link.rs), so it is no refusal.
      // The kept read was refused before anything was sent, above.
      if (e instanceof OpError && (e.code === "unavailable" || e.code === "offline")) throw new OpError("unknown", t("job.next.unknown"));
      // Only this press's own entry: two calls can share a press after a canvas is reopened, and a later press kept under the
      // same job key must survive this reply, or its retry would go out as a new press and could start a second run.
      if (this.nextSent.get(key) === body) this.nextSent.delete(key);
      throw e;
    }
    await this.refresh().catch(() => undefined);
    const answered = decodeNext(json);
    if (!answered) throw new OpError("unknown", t("job.next.unknown"));
    if (this.nextSent.get(key) === body) this.nextSent.delete(key);
    return answered;
  }

  /** The place of a change of one shop's team in the order the changes were sent, taken as it is sent (`showTeamAnswer`). */
  private teamTicket(shop: string): number {
    const at = this.teamWrites.get(shop) ?? { issued: 0, applied: 0 };
    at.issued += 1;
    this.teamWrites.set(shop, at);
    return at.issued;
  }

  /** Shows the team a change answered, unless the answer of a change sent after it is already shown: the API answers each with the team
   *  as it stood when it made that change, and answers can arrive in any order, so an older one would put a team without the newer hold
   *  over the snapshot every page and the banner read (CodeRabbit on #546). The follow-up read of the change that is shown settles the rest. */
  private showTeamAnswer(shop: string, ticket: number, answered: ShopTeam, removedMember?: string): void {
    const at = this.teamWrites.get(shop);
    if (at && ticket < at.applied) return;
    if (at) at.applied = ticket;
    this.showTeam(shop, (w) => ({
      ...w,
      team: answered,
      routines: w.routines.map((r) => {
        if (removedMember && r.member === removedMember && !r.paused) {
          return { ...r, paused: true, pausedReason: "member_removed" as const, pausedWithEveryone: false, next: null };
        }
        if (r.paused) return r;
        if (answered.paused) {
          return r.pausedWithEveryone === true && r.next === null ? r : { ...r, pausedWithEveryone: true, next: null };
        }
        return r.pausedWithEveryone ? { ...r, pausedWithEveryone: false } : r;
      }),
    }));
  }

  private routineTicket(shop: string, routineId: string): number {
    const key = `${shop}\n${routineId}`;
    const at = this.routineWrites.get(key) ?? { issued: 0, applied: 0 };
    at.issued += 1;
    this.routineWrites.set(key, at);
    return at.issued;
  }

  /** Shows the routine a change answered, unless the answer of a change sent after it is already shown: the API answers each with the
   *  routine as it stood when it made that change, so a Not now answered late must not put back a routine without the allowance or
   *  the pause a later change made (CodeRabbit on #860). The follow-up read of the change that is shown settles the rest. */
  private showRoutineAnswer(shop: string, ticket: number, routine: TeamRoutine): void {
    const at = this.routineWrites.get(`${shop}\n${routine.id}`);
    if (at && ticket < at.applied) return;
    if (at) at.applied = ticket;
    this.showTeam(shop, (w) => ({ ...w, routines: w.routines.map((r) => (r.id === routine.id ? routine : r)) }));
  }

  /** The team as a change of members answered it (`{ team }`), shown at once, and the Team page's state from it. */
  private showMembers(shop: ShopRow, json: unknown, ticket: number, removedMember?: string): TeamState {
    const answered = decodeTeam(json);
    if (!answered) throw new OpError("unavailable", t("rt.change.noReply"));
    this.showTeamAnswer(shop.id, ticket, answered, removedMember);
    const state = this.snapshot && teamStateOf(this.snapshot);
    if (!state) throw new OpError("unavailable", t("rt.change.noReply"));
    return state;
  }

  /** A member the viewed shop's owner may add or remove: one of the roster's (Nam, Pim, Ton), on the team (`on`) or not. */
  private teamMember(member: unknown, on: boolean, expectedShop?: string, allowAlreadyOn = false): { shop: ShopRow } {
    const { shop, work } = this.expectedTeam(expectedShop);
    if (typeof member !== "string" || !(ROSTER_ORDER as readonly string[]).includes(member) ||
        (!allowAlreadyOn && work.team.members.includes(member) !== on)) throw notFound();
    return { shop };
  }

  /** Adds a member from its template: `POST /v1/team/add` with `{ member, expectedShop, addId? }` (items 237e, 327b).
   *  When `addId` is given, an already-listed member is still sent to the API so an idempotent retry can tell our own lost-reply
   *  add (`alreadyAddedByThisRequest: true`) from another device's race win (`409 already_on`). */
  private async addMember(member: unknown, expectedShop?: string, addId?: string): Promise<TeamState & { alreadyAddedByThisRequest?: boolean }> {
    const { shop } = this.teamMember(member, false, expectedShop, addId !== undefined);
    const ticket = this.teamTicket(shop.id);
    const body: Record<string, unknown> = { member, expectedShop: shop.id, ...(addId !== undefined ? { addId } : {}) };
    const json = await this.change(shop, "/v1/team/add", body, memberWords);
    const state = this.showMembers(shop, json, ticket);
    return isObj(json) && json.alreadyAddedByThisRequest === true ? { ...state, alreadyAddedByThisRequest: true } : state;
  }

  /** Pauses or resumes one member of the shop viewed: `POST /v1/team/member/pause` or `/resume` with `{ member, expectedShop }`. It is
   *  apps/api's Pause everyone for that member alone (the same hold, `pauseHold`): its routines skip, nothing new starts for it and a
   *  job of its already running stops at its next safe point, and its requests stay in Needs you, answerable. Only a member the read lists on the team is
   *  sent; Buddy, the lead, is never paused alone. The answer is the team as it now stands, shown at once. */
  private async pauseMember(member: unknown, paused: boolean, expectedShop?: string): Promise<TeamState> {
    const { shop } = this.teamMember(member, true, expectedShop);
    const ticket = this.teamTicket(shop.id);
    return this.showMembers(shop, await this.change(shop, paused ? "/v1/team/member/pause" : "/v1/team/member/resume",
      { member, expectedShop: shop.id }, memberWords), ticket);
  }

  /** Opens the shared removal approval for exactly this member: `POST /v1/team/removal` with `{ member, expectedShop }`. The request is held
   *  here, live, until the member is removed; nothing of it is kept offline. */
  private async memberRemoval(member: unknown, expectedShop?: string): Promise<RemovalApproval> {
    const { shop } = this.teamMember(member, true, expectedShop);
    const json = await this.change(shop, "/v1/team/removal", { member, expectedShop: shop.id }, memberWords);
    const approval = this.memberRemovals.opened(json, shop.id, member as string, { action: "team.member.remove", memberId: member as string });
    if (!approval) throw new OpError("unavailable", t("rt.change.unreadable"));
    return approval;
  }

  /** The owner's yes or no to a removal this runtime opened, settled once: `POST /v1/team/removal/decision`. */
  private async decideMemberRemoval(approval: RemovalApproval, approve: boolean, expectedShop?: string): Promise<Record<string, never>> {
    const { shop } = this.expectedTeam(expectedShop);
    const held = isObj(approval) ? this.memberRemovals.get(approval.id, shop.id) : null;
    if (!held || held.request.revision !== approval.revision) throw new OpError("approval_required", t("rt.change.refused"));
    const json = await this.change(shop, "/v1/team/removal/decision",
      { approval: approval.id, seenRevision: approval.revision, approve, expectedShop: shop.id }, memberWords);
    if (!this.memberRemovals.decided(approval.id, json, approve)) throw new OpError("unavailable", t("rt.change.unreadable"));
    return {};
  }

  /** Snapshot context for enriching a single routine row (pause-everyone, open asks, tasks). */
  private routineContext(shopId: string, fallback: ShopWork): RoutineRowContext {
    const part = this.snapshot ? partOf(this.snapshot, shopId) : null;
    const current = part?.work ?? fallback;
    const approvals = part?.approvals ?? this.snapshot?.approvals ?? [];
    return {
      teamPaused: current.team.paused,
      waitingTasks: new Set(approvals.filter(isAsk).map((a) => a.taskId)),
      tasks: current.tasks,
    };
  }

  /** Takes the member off only with the yes held for exactly it: `POST /v1/team/remove` with `{ member, approval, expectedShop }`. */
  private async removeMember(member: unknown, approval: unknown, expectedShop?: string): Promise<TeamState> {
    const { shop } = this.teamMember(member, true, expectedShop);
    const held = typeof approval === "string" ? this.memberRemovals.get(approval, shop.id, member as string) : null;
    if (!held?.approved) throw new OpError("approval_required", t("rt.change.refused"));
    if (held.request.expiresAt! <= Date.now()) throw new OpError("approval_expired", t("team.members.expired"));
    const ticket = this.teamTicket(shop.id);
    const state = this.showMembers(shop, await this.change(shop, "/v1/team/remove", { member, approval, expectedShop: shop.id }, memberWords), ticket, member as string);
    this.memberRemovals.consumed(approval as string);
    return state;
  }

  /** Pauses or resumes one of `shop`'s routines (the shop its list was read for): `POST /v1/routines/pause` or `/v1/routines/resume`
   *  with exactly `{ routineId }`. Only a routine the read lists for that shop is sent. Its answer is the routine as it now stands,
   *  shown at once. */
  private async switchRoutine(named: unknown, routineId: unknown, on: boolean): Promise<RoutineRow> {
    const { shop, work } = this.ownedTeam(named);
    if (typeof routineId !== "string" || !work.routines.some((r) => r.id === routineId)) throw notFound();
    const ticket = this.routineTicket(shop.id, routineId);
    const json = (await this.change(shop, on ? "/v1/routines/resume" : "/v1/routines/pause", { routineId }, routineWords)) as { routine?: unknown } | null;
    const [routine] = decodeTeamRoutines({ routines: [json?.routine ?? null] }, []);
    if (!routine || routine.id !== routineId) throw new OpError("unavailable", t("rt.change.noReply"));
    this.showRoutineAnswer(shop.id, ticket, routine);
    return teamRoutineRow(routine, this.routineContext(shop.id, work));
  }

  /** Turns the owner's night-replies allowance on or off for one of `shop`'s routines (item 237j): `POST /v1/routines/allowance` with
   *  exactly `{ routineId, scope: "order_status_reply" }`, or `POST /v1/routines/allowance/revoke` with exactly `{ routineId }`. Only a
   *  routine the read lists for that shop is sent, and a helper's shop is refused `owner_only` with nothing sent, as every change is.
   *  The API's refusals for a routine that is not a reply routine or not a night window are said in words; its answer is the routine
   *  as it now stands, shown at once. */
  private async allowNightReplies(named: unknown, routineId: unknown, on: boolean): Promise<RoutineRow> {
    const { shop, work } = this.ownedTeam(named);
    if (typeof routineId !== "string" || !work.routines.some((r) => r.id === routineId)) throw notFound();
    const body = on ? { routineId, scope: "order_status_reply" } : { routineId };
    const ticket = this.routineTicket(shop.id, routineId);
    const json = (await this.change(shop, on ? ALLOW_ROUTINE_PATH : REVOKE_ROUTINE_PATH, body, allowanceWords)) as { routine?: unknown } | null;
    const [routine] = decodeTeamRoutines({ routines: [json?.routine ?? null] }, []);
    if (!routine || routine.id !== routineId) throw new OpError("unavailable", t("rt.change.noReply"));
    this.showRoutineAnswer(shop.id, ticket, routine);
    return teamRoutineRow(routine, this.routineContext(shop.id, work));
  }

  /** Run it again (item 237t): `POST /v1/routines/run` with exactly `{ routineId, press, pressedAt }`, for a routine the read lists for
   *  `shop`. The press is the idempotency key and `pressedAt` its time, both sent unchanged again after a lost answer, so that is the
   *  same run; a press older than the API's hour is refused `press_expired` (docs/decisions/crpress-press-expiry.md). The answer is the run as it ended,
   *  put on the routine in the kept read so the list shows it at once; anything else is refused in words, a hold by its reason. */
  private async runRoutineNow(p: OpMap["routine.run"]["params"]): Promise<{ run: RoutineLastRun }> {
    this.noTeam(p.shop);
    const { shop, work } = this.ownedTeam(p.shop);
    const routineId = p.routine;
    if (typeof routineId === "string" && !work.routines.some((r) => r.id === routineId) && work.schedules.some((x) => x.id === routineId)) {
      throw new OpError("not_yet", t("rt.notRoutine"));
    }
    if (typeof routineId !== "string" || !work.routines.some((r) => r.id === routineId)) throw notFound();
    if (typeof p.press !== "string" || !RUN_PRESS.test(p.press) || !isPressTime(p.pressedAt)) throw new OpError("bad_request", t("rt.change.refused"));
    const json = (await this.change(shop, RUN_ROUTINE_PATH, { routineId, press: p.press, pressedAt: p.pressedAt }, runWords)) as { run?: unknown } | null;
    const run = decodeRun(json?.run);
    // An answer that is no run is never shown as one: the read that follows says what the API holds.
    if (run === null || run === "unknown") throw new OpError("unavailable", t("rt.change.unreadable"));
    // A replayed press answers its own, older run: another device may have finished a newer one since, and the routine's latest run
    // is the newer. The press's answer is returned to the caller either way; only the kept read's latest-run state is guarded.
    this.showTeam(shop.id, (w) => ({
      ...w,
      routines: w.routines.map((r) => {
        if (r.id !== routineId) return r;
        const base = r.recentRuns ?? (r.lastRun && r.lastRun !== "unknown" ? [r.lastRun] : []);
        const merged = [run, ...base.filter((one) => (run.taskId !== null && one.taskId !== null ? one.taskId !== run.taskId : one.instant !== run.instant))]
          .sort((a, b) => b.instant - a.instant)
          .slice(0, RECENT_RUNS_LIMIT);
        return { ...r, ...(newerRun(r.lastRun, run) ? {} : { lastRun: run }), recentRuns: merged };
      }),
    }));
    const liveTasks = (this.snapshot ? partOf(this.snapshot, shop.id)?.work?.tasks : null) ?? work.tasks;
    return { run: lastRunRow(run, liveTasks) as RoutineLastRun };
  }

  /** The owner's Not now on the night replies offered for one of `shop`'s routines (item 237p): `POST /v1/routines/allowance/decline`
   *  with exactly `{ routineId }`, for a routine the read lists for that workspace only; a helper's is refused `owner_only` with
   *  nothing sent, as every change is. It grants and revokes nothing; its answer is the routine as it now stands. */
  private async declineOffer(named: unknown, routineId: unknown): Promise<RoutineRow> {
    const { shop, work } = this.ownedTeam(named);
    if (typeof routineId !== "string" || !work.routines.some((r) => r.id === routineId)) throw notFound();
    const ticket = this.routineTicket(shop.id, routineId);
    const json = (await this.change(shop, DECLINE_OFFER_PATH, { routineId })) as { routine?: unknown } | null;
    const [routine] = decodeTeamRoutines({ routines: [json?.routine ?? null] }, []);
    if (!routine || routine.id !== routineId) throw new OpError("unavailable", t("rt.change.noReply"));
    this.showRoutineAnswer(shop.id, ticket, routine);
    return teamRoutineRow(routine, this.routineContext(shop.id, work));
  }

  /** A person in no shops has no team to give routines to: only their own sign-in's schedules, which no session changes. The API
   *  answers a person's own sign-in 404, so nothing is sent for it. */
  private noTeam(named: unknown): void {
    if (named === null && this.snapshot && !this.snapshot.shops) throw new OpError("no_shop", t("routines.err.noShop"));
  }

  /** Makes a routine for `shop` (the shop its list was read for): `POST /v1/routines` with exactly `{ name, action, trigger }` and
   *  `asksFirst` only when it was given, never a time zone or a member, so the API's own apply: the shop's time zone, and Nam for a
   *  reply and Ton for the rest. What the API would refuse for the routine's shape is refused here first, with nothing sent, by the
   *  rule said once beside the protocol; its limit of 50 and anything else it says it refuses in words. Its answer is the routine as
   *  it now stands, listed at once, switched on. */
  private async makeRoutine(p: OpMap["routine.create"]["params"]): Promise<{ routine: RoutineRow }> {
    this.noTeam(p.shop);
    const { shop, work } = this.ownedTeam(p.shop);
    const refused = newRoutineRefusal(p);
    if (refused) throw new OpError(refused, problemWords(refused) ?? t("rt.change.refused"));
    const body: Record<string, unknown> = {
      name: p.name.trim(),
      action: p.action,
      trigger: triggerBody(p.trigger),
      ...(p.asksFirst === undefined ? {} : { asksFirst: p.asksFirst }),
      ...(p.timeZone === undefined ? {} : { timeZone: p.timeZone }),
      ...(p.member === undefined ? {} : { member: p.member }),
      ...(p.draft === true ? { draft: true } : {}),
      ...(p.createId === undefined ? {} : { createId: p.createId }),
    };
    const json = (await this.change(shop, ROUTINES_PATH, body, routineWords)) as { routine?: unknown } | null;
    // An answer that is no routine is never taken as one made: the read that follows says what the API holds.
    const [routine] = decodeTeamRoutines({ routines: [json?.routine ?? null] }, []);
    if (!routine) throw new OpError("unavailable", t("rt.change.unreadable"));
    this.showTeam(shop.id, (w) => ({ ...w, routines: [...w.routines.filter((r) => r.id !== routine.id), routine] }));
    return { routine: teamRoutineRow(routine, this.routineContext(shop.id, work)) };
  }

  /** Opens the exact removal ask for one of `shop`'s routines (item 238b): `POST /v1/routines/removal` with exactly `{ routineId, name }`,
   *  the name the owner saw. Only a routine the read lists for that shop is sent. The ask the API opened is kept here, live and never
   *  in the offline read, and only one naming this shop, this routine and that name is taken. Nothing is removed, so nothing is read
   *  again. */
  private async openRoutineRemoval(p: OpMap["routine.removal"]["params"]): Promise<RemovalApproval> {
    this.noTeam(p.shop);
    const { shop, work } = this.ownedTeam(p.shop);
    const routineId = p.routine;
    // A schedule of the shop's own is on the Automations page but is no routine: the owner is told why, as pause, resume and
    // remove tell them through `routineOfRow`, and nothing is sent. Only an id that is neither is "not found".
    if (typeof routineId === "string" && !work.routines.some((r) => r.id === routineId) && work.schedules.some((x) => x.id === routineId)) {
      throw new OpError("not_yet", t("rt.notRoutine"));
    }
    if (typeof routineId !== "string" || !work.routines.some((r) => r.id === routineId)) throw notFound();
    if (typeof p.name !== "string" || p.name.length === 0) throw new OpError("bad_request", t("rt.change.refused"));
    const json = await this.removalStep(shop, ROUTINE_REMOVAL_PATH, { routineId, name: p.name });
    const approval = this.routineRemovals.opened(json, shop.id, routineId, { action: "routine.remove", routineId, name: p.name });
    if (!approval) throw new OpError("unavailable", t("rt.change.unreadable"));
    return approval;
  }

  /** One step of a removal ask that removes nothing: the API's answer, or its refusal in words. Nothing changed when it was
   *  answered, so nothing is read again then; a refusal (a routine gone since the list was read, an ask that expired) is followed
   *  by a read, as every change is, so the list the page asks for next is the API's. */
  private async removalStep(shop: ShopRow, path: string, body: Record<string, unknown>): Promise<unknown> {
    const answer = await this.shopSessions.write(shop.id, path, body);
    if (answer.kind === "ok") return answer.json;
    const follow = this.refresh().catch(() => undefined);
    if (answer.kind === "unavailable" || answer.kind === "offline") await follow;
    throw this.changeRefused(shop, answer, routineWords);
  }

  /** Settles the ask this runtime opened, once: `POST /v1/routines/removal/decision` with exactly `{ approval, seenRevision, approve }`.
   *  An ask it did not open, or at another revision, is refused with nothing sent. */
  private async decideRoutineRemoval(p: OpMap["routine.removalDecision"]["params"]): Promise<Record<string, never>> {
    this.noTeam(p.shop);
    const { shop } = this.ownedTeam(p.shop);
    const held = isObj(p.approval) && typeof p.approval.id === "string" ? this.routineRemovals.get(p.approval.id, shop.id) : null;
    if (!held || held.request.revision !== p.approval.revision) throw new OpError("approval_required", t("rt.change.refused"));
    const json = await this.removalStep(shop, ROUTINE_REMOVAL_DECISION_PATH,
      { approval: p.approval.id, seenRevision: p.approval.revision, approve: p.approve === true });
    if (!this.routineRemovals.decided(p.approval.id, json, p.approve === true)) throw new OpError("unavailable", t("rt.change.unreadable"));
    return {};
  }

  /** Takes one of `shop`'s routines away, with its runs and its clock: `POST /v1/routines/remove` with exactly `{ routineId, approval }`,
   *  the settled yes this runtime holds for that shop and that routine (item 238b). Without one nothing is sent. Only a routine the
   *  read lists for that shop is sent. Its answer names the routine that went and holds none of it. A lost answer keeps the yes, so
   *  the owner's next press consumes the same approval and never asks for a new one. If the read that followed the lost answer no
   *  longer lists the routine, it went: the yes is dropped and the press is told "not found", as the page reads it (CodeRabbit, 6 Dec 2026). */
  private async removeRoutine(p: OpMap["routine.remove"]["params"]): Promise<{ routine: string }> {
    this.noTeam(p.shop);
    const { shop, work } = this.ownedTeam(p.shop);
    const routineId = p.routine;
    if (typeof routineId !== "string") throw notFound();
    const held = typeof p.approval === "string" ? this.routineRemovals.get(p.approval, shop.id, routineId) : null;
    if (!work.routines.some((r) => r.id === routineId)) {
      if (held?.approved) this.routineRemovals.consumed(p.approval as string);
      throw notFound();
    }
    if (!held?.approved) throw new OpError("approval_required", t("rt.change.refused"));
    if (held.request.expiresAt! <= Date.now()) throw new OpError("approval_expired", t("rt.change.refused"));
    const json = (await this.change(shop, REMOVE_ROUTINE_PATH, { routineId, approval: p.approval }, routineWords)) as { removed?: unknown } | null;
    if (!json || json.removed !== routineId) throw new OpError("unavailable", t("rt.change.unreadable"));
    this.routineRemovals.consumed(p.approval!);
    this.showTeam(shop.id, (w) => ({ ...w, routines: w.routines.filter((r) => r.id !== routineId) }));
    return { routine: routineId };
  }

  /** The routine an Automations row stands for, at the shop viewed: the row's `job` is the routine's id and its `bot` the routine's
   *  member. A row that is none (a schedule of the shop's own, which the API refuses a session on purpose, since a schedule that
   *  fires mints work) is not the owner's to change here, and the page is told why in words, never the generic "not yet". */
  private routineOfRow(p: { bot?: unknown; job?: unknown }): TeamRoutine {
    const routine = this.snapshot?.routines?.find((r) => r.id === p.job && r.member === p.bot);
    if (!routine) throw new OpError("not_yet", t("rt.notRoutine"));
    return routine;
  }

  /** The Automations page pausing or resuming a row: one of the team's routines goes the same way as from Customize, for the shop
   *  viewed. */
  private async switchAutomation(p: { bot?: unknown; job?: unknown }, on: boolean): Promise<{ job: string }> {
    const routine = this.routineOfRow(p);
    await this.switchRoutine(this.snapshot?.viewing, routine.id, on);
    return { job: routine.id };
  }

  /** The Automations page's Delete (item 238c): finds the row's routine as `switchAutomation` does and goes through `removeRoutine`,
   *  so both pages take the one path and the one approval (238b). Without the settled yes its question holds, nothing is sent. */
  private async removeAutomation(p: OpMap["automations.remove"]["params"]): Promise<{ job: string }> {
    const routine = this.routineOfRow(p);
    await this.removeRoutine({ shop: this.snapshot?.viewing ?? null, routine: routine.id, approval: p.approval });
    return { job: routine.id };
  }

  /** Shows `shop`'s team and routines as the API just answered a change, until the read that follows replaces them. When it is the
   *  shop viewed, the screens are told what moved. */
  private showTeam(shop: string, edit: (w: { team: ShopTeam; routines: TeamRoutine[] }) => { team: ShopTeam; routines: TeamRoutine[] }): void {
    const was = this.snapshot;
    const part = partOf(was, shop);
    if (!was || !part?.work) return;
    const next = edit({ team: part.work.team, routines: part.work.routines });
    const shops = was.shops?.map((p) => (p.shop.id === shop && p.work ? { ...p, work: { ...p.work, ...next } } : p));
    const viewed = was.viewing === shop;
    this.snapshot = { ...was, ...(viewed ? next : {}), ...(shops ? { shops } : {}) };
    if (!viewed) return;
    if (teamSig(was) !== teamSig(this.snapshot)) this.emit({ event: "bots.update", bot: TEAM });
    if (scheduleSig(was) !== scheduleSig(this.snapshot)) this.emit({ event: "routines.update", bot: TEAM });
  }

  // ---- A member's name and face -----------------------------------------------------------------------------------

  /** The pictures read so far, by shop and member, each with the revision it was read at: a face is read again only when the minute's
   *  read says its revision moved. Held in memory and never kept on disk (cache.ts), so a kept read shows no face. */
  private readonly faces = new Map<string, { rev: number; data: string }>();

  /** The shop and member a change to a member's look is for: the shop viewed, owned by the person, and a member of its team. Manut
   *  keeps his name and face and is refused with nothing sent. */
  private lookOf(bot: unknown, expectedShop?: string): { shop: ShopRow; member: string } {
    // The team is the shop's first: a person in no shop has none (not yet), and a shop they help at is its owner's.
    const { shop } = this.expectedTeam(expectedShop);
    if (bot === TEAM) throw new OpError("buddy_keeps", t("rt.face.buddyKeeps"));
    return { shop, member: String(bot) };
  }

  /** `bots.rename`: `POST /v1/team/name` with `{ member, name, expectedShop }`, the name trimmed and one line of at most 64 characters, for
   *  the shop viewed. `""` goes back to the roster's own name. The name shown is the one the API answers, which it has masked. */
  private async renameMember(p: OpMap["bots.rename"]["params"]): Promise<OpMap["bots.rename"]["result"]> {
    const { shop, member } = this.lookOf(p.bot, p.shop);
    const checked = nameToSend(p.name);
    if (!checked.ok) throw new OpError(checked.code, identityWords(checked.code) ?? t("rt.change.refused"));
    // Two renames of one member can be out at once and answer in either order, so each takes a number as it is sent and only the
    // newest sent may change what is shown (the others' answers are the API's and are read again by the follow-up read).
    const sent = this.lookSent("name", shop.id, member);
    // The name the roster held when this went out, so a reply can tell whether a read showed another device's rename since.
    let before: string | undefined;
    const json = await this.lookQueued(shop.id, member, () => {
      before = this.nameHeld(shop.id, member);
      return this.change(shop, TEAM_NAME_PATH, { member, name: checked.name, expectedShop: shop.id },
        (code) => identityWords(code) ?? memberWords(code));
    });
    if (!isObj(json) || json.member !== member || typeof json.name !== "string") throw new OpError("unavailable", t("rt.change.unreadable"));
    const name = json.name;
    // A roster name that is neither the one held at the send nor this reply's was put there by another device while this was out, and
    // is newer than this reply: it stays, and the caller is given it.
    const held = this.nameHeld(shop.id, member);
    const overtaken = held !== before && held !== (name === "" ? undefined : name);
    if (overtaken) return { display_name: held || memberName(member) };
    if (this.lookNewest("name", shop.id, member, sent)) {
      this.showTeam(shop.id, (w) => {
        const names = { ...w.team.names };
        if (name === "") delete names[member];
        else names[member] = name;
        return { ...w, team: { ...w.team, names } };
      });
    }
    return { display_name: name || memberName(member) };
  }

  /** The tail of each member's writes, by shop and member: a rename and a face change of one member go to the API one after the other,
   *  in the order the person made them, because the API keeps whichever transaction runs last and two requests in flight can reach it
   *  reversed (CodeRabbit, 6 Dec 2026). A write that fails frees the queue and is never sent again by it: its outcome may be unknown,
   *  and the follow-up read says what the API holds. */
  private readonly looksQueue = new Map<string, Promise<unknown>>();
  private lookQueued<T>(shop: string, member: string, write: () => Promise<T>): Promise<T> {
    const key = `${shop}\n${member}`;
    const run = (this.looksQueue.get(key) ?? Promise.resolve()).then(() => {
      // A write that waited behind another is checked again as it goes out: a read that failed meanwhile leaves only a kept read
      // shown, and nothing is sent for one (`change` refuses it the same way). The queue then moves on.
      if (this.onlyKeptShown()) throw new OpError("offline", t("rt.offline"));
      return write();
    });
    const tail = run.then(() => undefined, () => undefined);
    this.looksQueue.set(key, tail);
    // The map keeps no finished queue, so a member who was changed once does not stay in it.
    void tail.then(() => {
      if (this.looksQueue.get(key) === tail) this.looksQueue.delete(key);
    });
    return run;
  }

  /** Numbers each rename or face change of a member as it is sent, by shop, so a late answer can tell whether a newer one went out. */
  private readonly looksSent = new Map<string, number>();
  private lookSent(kind: "name" | "face", shop: string, member: string): number {
    const key = `${kind}\n${shop}\n${member}`;
    const n = (this.looksSent.get(key) ?? 0) + 1;
    this.looksSent.set(key, n);
    return n;
  }
  private lookNewest(kind: "name" | "face", shop: string, member: string, n: number): boolean {
    return this.looksSent.get(`${kind}\n${shop}\n${member}`) === n;
  }
  /** How many times a read has shown a face gone that the read before held, by shop and member: the sign that another device cleared it. */
  private readonly faceClears = new Map<string, number>();
  private clearsOf(shop: string, member: string): number {
    return this.faceClears.get(`${shop}\n${member}`) ?? 0;
  }
  private noteClearedFaces(was: ShopSnapshot | null, now: ShopSnapshot): void {
    for (const part of was?.shops ?? []) {
      const held = part.work?.team.faceRevs;
      if (!held) continue;
      const after = partOf(now, part.shop.id)?.work?.team.faceRevs;
      // A shop the read does not show says nothing about its faces, so only a shop read again can show a face gone.
      if (!after) continue;
      for (const member of Object.keys(held)) {
        if (after[member] === undefined) this.faceClears.set(`${part.shop.id}\n${member}`, this.clearsOf(part.shop.id, member) + 1);
      }
    }
  }
  /** Whether only a kept read is shown now. A method, so a check after an await sees the state as it is then, not as it was narrowed
   *  before the await. */
  private onlyKeptShown(): boolean {
    return this.cache.kind === "showing";
  }
  /** The name the owner gave `member` that `shop`'s team holds now, or undefined for the roster's own. */
  private nameHeld(shop: string, member: string): string | undefined {
    return partOf(this.snapshot, shop)?.work?.team.names[member];
  }
  /** The face revision `shop`'s team holds for `member` now, or undefined for none. */
  private heldRev(shop: string, member: string): number | undefined {
    return partOf(this.snapshot, shop)?.work?.team.faceRevs[member];
  }

  /** `bots.set_avatar`: `POST /v1/team/face` with exactly `{ member, face }`, a PNG, JPEG or WebP data URL, or null for `clear`. The
   *  face just sent is held under the revision the API answers, so the picture is not read back. */
  private async setFace(p: OpMap["bots.set_avatar"]["params"]): Promise<OpMap["bots.set_avatar"]["result"]> {
    const { shop, member } = this.lookOf(p.bot);
    const clear = p.clear === true;
    if (!clear) {
      const refused = faceRefusal(p.data);
      if (refused) throw new OpError(refused, identityWords(refused) ?? t("rt.change.refused"));
    }
    // What was held when this went out, for a clear: it takes away that face only, never a newer one another change or read put there.
    const sent = this.lookSent("face", shop.id, member);
    // Read when the write goes out, after the member's earlier writes have settled, so it is what this change really replaces.
    let before: number | undefined;
    let clearsThen = 0;
    const json = await this.lookQueued(shop.id, member, () => {
      before = this.heldRev(shop.id, member);
      clearsThen = this.clearsOf(shop.id, member);
      return this.change(shop, TEAM_FACE_PATH, { member, face: clear ? null : p.data }, identityWords);
    });
    const rev = isObj(json) && json.member === member ? json.faceRev : undefined;
    if (!(rev === null || (typeof rev === "number" && Number.isSafeInteger(rev) && rev > 0))) throw new OpError("unavailable", t("rt.change.unreadable"));
    // A late answer changes nothing: not when a newer change of this member went out, and not when a read already holds a newer revision.
    const now = this.heldRev(shop.id, member);
    // A face another device cleared while this was out is not put back by a late answer: a read has shown it gone since it was sent.
    const clearedMeanwhile = rev !== null && this.clearsOf(shop.id, member) !== clearsThen;
    const current = !clearedMeanwhile && this.lookNewest("face", shop.id, member, sent) && (rev === null ? now === undefined || now === before : now === undefined || now <= rev);
    if (current) {
      const key = `${shop.id}\n${member}`;
      if (rev === null) this.faces.delete(key);
      else if (typeof p.data === "string") this.faces.set(key, { rev, data: p.data });
      this.showTeam(shop.id, (w) => {
        const faceRevs = { ...w.team.faceRevs };
        if (rev === null) delete faceRevs[member];
        else faceRevs[member] = rev;
        return { ...w, team: { ...w.team, faceRevs } };
      });
    }
    // A reply that was not applied is not what the picture is now: the caller sets what it is given, so it is given the revision held.
    return { avatar_rev: current ? rev : (this.heldRev(shop.id, member) ?? null) };
  }

  /** `bots.avatar`: a member's picture, `{ rev: null, data: null }` for none. The revision is the minute's read's; the picture is the
   *  one held for it, or else read once with `GET /v1/team/face?member=`. A read that fails shows no picture and is tried again by the
   *  next ask, never kept as an answer. Manut has none. */
  private async faceOf(bot: unknown): Promise<OpMap["bots.avatar"]["result"]> {
    const none = { rev: null, data: null };
    const viewing = this.snapshot?.viewing;
    const part = bot === TEAM || viewing === undefined ? undefined : partOf(this.snapshot, viewing);
    const rev = part?.work?.team.faceRevs[String(bot)];
    if (!part?.work || part.shop.role !== "owner" || rev === undefined) return none;
    // A kept read shows no face. The view stood in for a dropped link still holds the revisions of the last live read, but its
    // pictures are neither shown from memory nor read: there is no live API to say they are still the member's.
    if (this.cache.kind === "showing") return none;
    const shop = part.shop.id;
    const key = `${shop}\n${String(bot)}`;
    const held = this.faces.get(key);
    if (held && held.rev === rev) return held;
    const answer = await this.shopSessions.read(shop, faceReadPath(String(bot)));
    if (answer.kind === "left") {
      // The shop was left: the read says so, and the view drops it as every other read that learns it does.
      this.depart([{ shop, departure: answer.departure }]);
      return none;
    }
    const face = answer.kind === "ok" ? decodeFace(answer.json) : null;
    if (!face) return none;
    // The face was changed or taken away while this read was out: the picture is the old one, so it is neither kept nor returned, and
    // the page asks again for the revision it shows now. A shop read that failed meanwhile leaves only a kept read shown, with the same
    // revision, so that state is checked again here: a picture is neither returned nor kept for it, as at the top.
    if (this.onlyKeptShown()) return none;
    // The picture must be the revision the page asked for: another device may have uploaded a newer one before this read arrived, and
    // it would otherwise be cached under the older revision's key. The page asks again once the roster shows the newer revision.
    if (face.rev !== rev || this.heldRev(shop, String(bot)) !== rev) return none;
    this.faces.set(key, face);
    return face;
  }

  // ---- Buddy's first-week questions -------------------------------------------------------------------------------

  /** The owner's answer to one of Buddy's first-week questions (`clarify.respond`; item 238a, docs/connected-writes.md, 1):
   *  `POST /v1/questions/answer` with exactly `{ questionId, text }`, sent with the owner session of the shop the card's id names, never
   *  the shop viewed by then, and never a shop, a tenant or a role, which the API takes from the session. The words go trimmed, as the
   *  team's memory keeps them. No approval is asked: the answer is the owner's own fact, as what the Memory page remembers is, and it
   *  sends, posts, pays and deletes nothing.
   *
   *  Refused here, with nothing sent, for a card whose id names no shop of the person's or no question (`not_found`), a shop they only
   *  help at (`owner_only`), a question the shop's latest read no longer lists (answered elsewhere: said so, and its card closes), and
   *  words the API would refuse, by the rule said once beside the protocol (src/runtime/memory.ts). The API's own refusals are said in
   *  words (`questionWords`): its card closes when there is nothing left to answer (`already_answered`, or a question it no longer
   *  has) and stays open when a refusal leaves the question to answer (`already_known`, `full`, `invalid_text`). An answer that does not
   *  name the question is never taken as done. A change that got no answer is never sent again from here: the API may have it, and the
   *  read that follows, which `change` waits for before it says so, shows whether it did. */
  private async answerQuestion(p: OpMap["clarify.respond"]["params"]): Promise<Record<string, never>> {
    const ref = parseQuestionRef(p.request_id);
    const part = ref ? partOf(this.snapshot, ref.shop) : undefined;
    if (!ref || !part) throw notFound();
    if (part.shop.role !== "owner" || !part.work) throw ownerOnly(part.shop);
    // A shop's questions are made with it and never added to, so one its latest read does not list has been answered.
    if (!part.work.questions.some((q) => q.id === ref.question)) {
      this.emitClosing(p.request_id, { reason: "resolved" });
      throw new OpError("already_answered", questionWords("already_answered") ?? t("rt.change.refused"));
    }
    const text = typeof p.answer === "string" ? p.answer.trim() : "";
    const refused = factTextRefusal(text);
    if (refused) throw new OpError(refused, questionWords(refused) ?? t("rt.change.refused"));
    let json: unknown;
    try {
      json = await this.change(part.shop, QUESTION_ANSWER_PATH, { questionId: ref.question, text }, questionWords);
    } catch (e) {
      if (e instanceof OpError && (e.code === "already_answered" || e.code === "not_found")) {
        // Dropped before the card closes, so the read that follows `change` finds nothing more to close and says it once.
        this.dropQuestion(part.shop.id, ref.question);
        this.emitClosing(p.request_id, { reason: e.code === "not_found" ? "cancelled" : "resolved" });
      } else if (e instanceof OpError && e.code === "unavailable") {
        throw new OpError("unavailable", t("rt.ask.noReply"));
      }
      throw e;
    }
    if (!isObj(json) || !isObj(json.question) || json.question.id !== ref.question) throw new OpError("unavailable", t("rt.change.unreadable"));
    this.dropQuestion(part.shop.id, ref.question);
    return {};
  }

  /** Takes a question the API just said was answered out of what the screens are answered from, until the read that follows replaces
   *  it, so the chat opening in between does not ask it again. */
  private dropQuestion(shop: string, question: string): void {
    const was = this.snapshot;
    if (!was?.shops) return;
    const shops = was.shops.map((p) => (p.shop.id === shop && p.work ? { ...p, work: { ...p.work, questions: p.work.questions.filter((q) => q.id !== question) } } : p));
    this.snapshot = { ...was, shops };
  }

  // ---- Customize › Connections ----------------------------------------------------------------------------------

  /** What the Connections ops need of this host (connections.ts): the shop the switcher shows, the person's role at each
   *  shop, each shop's own session (or the sign-in while they are in no shops), and the host's word on a shop the
   *  person's place in ended. Nothing the ops send is kept here. Registering this Mac as an outpost uses it too
   *  (outpost.ts), so it goes with the session of the shop the page shows, as a change to the vault does. */
  ownerLink(): OwnerLink {
    return {
      live: () => {
        if (this.cache.kind === "showing") throw new OpError("offline", t("rt.offline"));
      },
      viewed: async () => {
        const snapshot = this.snapshot ?? (await this.current());
        if (!snapshot.shops) return null;
        const part = partOf(snapshot, snapshot.viewing ?? "");
        if (!part) throw notFound();
        return { shop: part.shop.id, role: this.shopSessions.roleAt(part.shop) };
      },
      roleAt: (shop) => {
        const part = partOf(this.snapshot, shop);
        return part ? this.shopSessions.roleAt(part.shop) : undefined;
      },
      inShops: () => !!this.snapshot?.shops,
      read: (shop, path) => (shop === null ? this.session.read(path) : this.shopSessions.read(shop, path)),
      write: (shop, path, body, signal) => (shop === null ? this.session.write(path, body) : this.shopSessions.write(shop, path, body, signal)),
      put: (shop, path, body) => this.shopSessions.put(shop, path, body),
      writeVia: (shop, path, body, through, signal) =>
        shop === null ? this.session.writeVia(path, body, through) : this.shopSessions.writeVia(shop, path, body, through, signal),
      writeOnce: async (shop, path, body) => {
        if (shop === null) return this.session.writeOnce(path, body);
        // The shop's session as it is held now, which the read just before opened or renewed (connections.ts). It is sent
        // once, and not again after a 401 as shops.ts would send it.
        const held = this.session.shopSession(shop);
        if (!held) return { kind: "unavailable" };
        const answer = await this.session.sendAs(held.accessToken, "POST", path, body);
        const ended = departureOf(answer);
        if (!ended) return answer;
        await this.session.dropShopSessions([shop]);
        return { kind: "left", departure: ended };
      },
      departed: (shop, departure) => {
        this.depart([{ shop, departure }]);
        return new OpError(departure.why, this.departedWords(shop) ?? t("rt.notFound"));
      },
    };
  }

  // ---- Buddy's chat -----------------------------------------------------------------------------------------------

  /** What Buddy's chat needs of this host (chat.ts): the shops of the latest read, the one the switcher shows, each shop's own
   *  session, and the host's events. Nothing it sends or reads is kept here. */
  private chatLink(): ChatLink {
    const owner = this.ownerLink();
    return {
      live: () => owner.live(),
      inShops: () => owner.inShops(),
      roleAt: (shop) => owner.roleAt(shop),
      departed: (shop, departure) => owner.departed(shop, departure),
      viewing: () => (this.snapshot?.shops ? (this.snapshot.viewing ?? null) : null),
      shopRow: (shop) => partOf(this.snapshot, shop)?.shop,
      read: (shop, path) => this.shopSessions.read(shop, path),
      write: (shop, path, body) => this.shopSessions.write(shop, path, body),
      emit: (ev) => this.emit(ev),
      now: () => this.now(),
      wait: (ms) => new Promise((done) => setTimeout(done, ms)),
      readAgain: () => void this.refresh().catch(() => undefined),
      called: (shop, member) => this.nameHeld(shop, member) ?? memberName(member),
    };
  }

  /** Buddy's chat with the owner of the shop it is of, and the shop's conversations (chat.ts). */
  private readonly chat = new BuddyChat(this.chatLink());

  // ---- ops --------------------------------------------------------------------------------------------------------

  private readonly ops: Handlers = (() => {
    // The team the viewed shop's read lists: Buddy always, and for a shop the person owns its members. Any other name is
    // one this runtime does not have.
    const member = (p: { bot?: unknown }) => {
      if (!onTeam(this.snapshot, p.bot)) throw new OpError("unknown_bot", t("rt.notFound"));
    };
    return {
      hello: () => ({ bridge: "real", version: "manut-api/v1", hermes: { home: "" } }),
      "bots.list": () => ({ bots: team(this.snapshot, !this.onlyKeptShown()) }),
      // Buddy's chat holds the asks and the attention notes. The API keeps no chat with a member, so a member's is empty:
      // their work shows as jobs, and their drafts in the task's notes.
      "chat.open": async (p) => {
        member(p);
        // taken before the read below: a message the person sends while it is on its way belongs to the chat being opened
        const mark = this.chat.openingMark();
        const snapshot = await this.current();
        if (p.bot !== TEAM) return { session_id: `main-${String(p.bot)}`, messages: [], running: false, model: "", provider: "", reasoning: "" };
        this.replayAsks(snapshot);
        // a message from this chat goes to the shop it was opened for, whichever the switcher shows by then
        this.chat.opened(mark);
        return { session_id: `main-${TEAM}`, messages: attentionRows(snapshot), running: false, model: "", provider: "", reasoning: "" };
      },
      // Every task is one of Buddy's threads, as before members, marked the team's work; beside them the shop's conversations with
      // Buddy, marked conversations (chat.ts). History and Recent list each once, newest activity first.
      "thread.list": async (p) => {
        member(p);
        if (p.bot !== TEAM) return { threads: [] };
        const tasks = threadRows(await this.current());
        const chats = await this.chat.rows();
        return { threads: [...tasks, ...chats].sort((a, b) => (b.last ?? b.started_at) - (a.last ?? a.started_at)) };
      },
      "thread.open": async (p) => {
        member(p);
        if (p.bot === TEAM && this.chat.knows(p.thread)) return this.chat.open(p.thread);
        const snapshot = await this.current();
        const task = p.bot === TEAM ? snapshot.tasks.find((x) => x.id === p.thread) : undefined;
        if (task) return taskOpen(task, snapshot.readAt);
        // a conversation this run has not listed yet (another window's, say): the shop the switcher shows
        if (p.bot === TEAM && isChatId(p.thread)) return this.chat.open(p.thread);
        throw notFound();
      },
      "routines.list": async (p) => (member(p), { routines: routineRows(await this.current(), p.bot) }),
      "automations.list": async () => ({ automations: automationRows(await this.current()) }),
      "bots.info": async (p) => {
        member(p);
        const snapshot = await this.current();
        // Buddy's are every task, as his threads are; a member's are their jobs.
        const times = p.bot === TEAM ? threadRows(snapshot).map((r) => [r.started_at, r.last ?? r.started_at]) : jobRows(snapshot).filter((j) => j.bot === p.bot).map((j) => [j.at, j.at]);
        return {
          places: {},
          first_active: times.length ? Math.min(...times.map(([first]) => first)) : null,
          last_active: times.length ? Math.max(...times.map(([, last]) => last)) : null,
          skills: 0,
          routines: routineRows(snapshot, p.bot).length,
        };
      },
      // Buddy's readiness is the API's to say; until it can, the chat treats an unknown answer as ready.
      "bots.ready": (p) => (member(p), { ok: true, provider: "", model: "", error: "", unknown: true }),
      // Buddy's menu is the team's: the models the API prices, with their prices, for the team's owner only (chatModel.ts, item 238ib). A
      // member answers with the workers' one model, which nobody picks.
      "models.options": async (p) => (member(p), p.bot === TEAM ? this.teamModels() : { providers: [], current: { model: "", provider: "", reasoning: "" }, reasoning_levels: [] }),
      // nothing answers through the person's own coding agent here, so no chat box has its choices
      "agent.box": (p) => (member(p), { box: null }),
      "agent.set": notYet,
      "skills.list": (p) => (member(p), { skills: [] }),
      "commands.list": (p) => (member(p), { commands: [] }),
      "bots.avatar": (p) => (member(p), this.faceOf(p.bot)),
      "bots.restart_scope": (p) => (member(p), { gateway: p.bot, bots: [{ name: p.bot, display_name: memberName(p.bot) }] }),
      // What the API does not have is read as empty, so a screen that asks never waits on it.
      "elsewhere.list": (p) => (member(p), { sessions: [] }),
      "links.places": (p) => (member(p), { places: { slack: {}, discord: {} } }),
      "panel.terminal": (p) => (member(p), { runs: [] }),
      "panel.worktrees": (p) => (member(p), { worktrees: [] }),
      "runs.list": (p) => (member(p), { runs: [] }),
      "runs.prs": () => ({ prs: {} }),
      "runs.cli": () => ({ runs: [], agents: { claude: "no_adapter", codex: "no_adapter", omo: "no_adapter", pi: "no_adapter", omp: "no_adapter", grok: "no_adapter" } }),
      "runs.node_session": (p) => (member(p), { session: null }),
      "cli.title": () => ({ title: "" }),
      "tasks.linear": (p) => (member(p), { configured: false, server: "" }),
      "usage.read": () => ({ providers: [] }),
      "accounts.list": () => ({ groups: [] }),
      "plugins.list": (p) => (member(p), { plugins: [] }),
      "plugins.catalog": (p) => (member(p), { total: 0, matched: 0, entries: [], categories: {}, generated_at: null }),
      "panel.diff": () => {
        throw notFound();
      },
      "runs.get": () => {
        throw notFound();
      },
      "elsewhere.peek": () => {
        throw notFound();
      },
      "media.read": () => {
        throw notFound();
      },
      // Writes: answering an ask, through the decide route, and a helper passing one on.
      "approval.respond": (p) => (member(p), this.answer(p.request_id, p.choice)),
      "approval.pass_on": (p) => (member(p), this.passOn(p.request_id, p.note)),
      // Change and Ask again (item 237n) are not here yet: the API never revises a reply (a changed reply is a new proposal,
      // apps/api/src/task-object.ts) and has no route to prepare an ask again, so its asks carry neither `words` nor `ask_again`
      // and the card offers neither. A request for one anyway is refused with nothing sent.
      "approval.revise": notYet,
      "approval.ask_again": notYet,
      "shops.list": () => this.shopList(),
      "shops.switch": (p) => this.switchTo(p.shop),
      "shops.make": (p) => this.makeShop(p),
      // A message to Buddy, for a shop the person owns, through the API's chat (chat.ts). A member has no chat on the API, and a task
      // is the team's work, kept as Buddy's notes: nothing is said to either.
      "chat.send": (p) => {
        member(p);
        if (p.bot !== TEAM) return notYet();
        if (typeof p.session === "string" && !this.chat.knows(p.session) && this.snapshot?.tasks.some((x) => x.id === p.session)) {
          throw new OpError("task_thread", t("rt.chat.taskThread"));
        }
        return this.chat.send(p);
      },
      // Stop on a task's thread is the job's stop (`jobs.stop`). In Buddy's chat nothing runs between messages (a message is one whole
      // call, shown once answered), and one on its way is never taken back, so it answers `{}` with nothing sent. A task that had
      // already stopped is still `{}`: the thread asked for a stop, and it is stopped.
      "chat.interrupt": async (p) => {
        member(p);
        const task = typeof p.session === "string" ? p.session : null;
        if (task === null || !this.snapshot?.tasks.some((x) => x.id === task)) return {};
        await this.stopJob(task);
        return {};
      },
      // A member's job is one model call and a draft, so there is no turn to steer on Connected (docs/connected-writes.md, 5): no agent
      // saw it, and the app sends the held message as the next one, as Practice does for a turn of Buddy's agent.
      "chat.steer": (p) => (member(p), { status: "rejected" as const }),
      // An answer to one of Buddy's first-week questions, with the owner session of the question's own shop (questions.ts, item 238a).
      "clarify.respond": (p) => (member(p), this.answerQuestion(p)),
      "chat.set_model": async (p) => (member(p), p.bot === TEAM ? this.setTeamModel(p) : notYet()),
      // A text file held for Manut's next message, which `chat.send` names in `files` (chat.ts, item 238d). A member has no chat on the API.
      "chat.attach": (p) => (member(p), p.bot === TEAM ? this.chat.attach(p) : notYet()),
      "folder.open": notYet,
      "folder.close": notYet,
      "folder.resume": notYet,
      // A conversation with Buddy, prepared here; its first message makes it on the API (chat.ts).
      "thread.create": (p) => (member(p), p.bot === TEAM ? this.chat.create(p) : notYet()),
      // A conversation with Buddy is deleted on the API, with every message in it, only after a screen asked the person (chat.ts,
      // item 102l-6). The team's work is never removed from here, and a member has no conversations: "not yet", nothing sent.
      "thread.removal.ask": (p) => {
        member(p);
        if (p.bot !== TEAM || !this.chat.knows(p.thread)) throw notFound();
        return this.chat.askRemoval(p.thread, p.title);
      },
      "thread.removal.decide": (p) => {
        member(p);
        if (p.bot !== TEAM) throw notFound();
        return this.chat.decideRemoval(p.thread, p.approval, p.approve);
      },
      "thread.remove": (p) => {
        member(p);
        if (p.bot === TEAM && this.chat.knows(p.thread)) return this.chat.remove(p.thread, p.approval);
        // a conversation this run no longer knows is gone (removed already, or the sign-in ended): said so, not "not yet", which is what
        // the team's work and a member's threads are told
        if (p.bot === TEAM && isConversationId(p.thread)) throw notFound();
        return notYet();
      },
      "thread.rename": (p) => {
        member(p);
        if (p.bot === TEAM && this.chat.knows(p.thread)) return this.chat.rename(p.thread, p.title, p.shop);
        if (p.bot === TEAM && isConversationId(p.thread)) throw notFound();
        return notYet();
      },
      "thread.auto_title": (p) => {
        member(p);
        if (p.bot === TEAM && this.chat.knows(p.thread)) return this.chat.autoTitle(p.thread, p.shop);
        return { thread: p.thread, title: "", generated: false };
      },
      // Show older, in a conversation: the page of messages before the one a screen already shows (chat.ts).
      "thread.older": (p) => {
        member(p);
        if (p.bot !== TEAM || !this.chat.knows(p.thread)) throw notFound();
        return this.chat.older(p.thread, p.before);
      },
      "bots.rename": (p) => (member(p), this.renameMember(p)),
      "bots.set_avatar": (p) => (member(p), this.setFace(p)),
      "bots.restart": notYet,
      "automations.add": notYet,
      "automations.pause": (p) => this.switchAutomation(p, false),
      "automations.resume": (p) => this.switchAutomation(p, true),
      "automations.remove": (p) => this.removeAutomation(p),
      "plugins.inspect": notYet,
      "plugins.install": notYet,
      "plugins.toggle": notYet,
      "plugins.update": notYet,
      "plugins.reload": notYet,
      "plugins.remove": notYet,
      "peers.probe": notYet,
      "peers.attach": notYet,
      "peers.detach": notYet,
      "accounts.add": notYet,
      "accounts.set_active": notYet,
      "accounts.remove": notYet,
      "accounts.label": notYet,
      "accounts.discard": notYet,
      // Mission Control: the jobs and the activity log are the viewed shop's tasks, each member's runs and the actions they
      // asked for (work.ts). The log has no fixed span: the tasks are kept until the shop deletes them. The team's state
      // and Pause everyone are a shop the person owns; the signed-in tenant has no team the API knows, and a helper's
      // shop's team is its owner's.
      "jobs.list": async () => {
        const snapshot = await this.current();
        const older = olderOf(snapshot);
        return { jobs: jobRows(snapshot), ...(older ? { older } : {}) };
      },
      // Show older: the next page of the viewed shop's older tasks, which `jobs.list` and `activity.list` then list (older.ts).
      "jobs.older": () => this.showOlder(),
      // A job's "Ask about this job" goes to Buddy, since a member has no conversations here, and a member's job that is not running, at
      // a shop the person owns, can be done again with a note (`jobs.redo`).
      "jobs.get": async (p) => {
        const snapshot = await this.current();
        const job = jobOf(snapshot, String(p.job));
        if (!job) throw notFound();
        const viewed = snapshot.viewing ? partOf(snapshot, snapshot.viewing) : undefined;
        const redo = viewed?.shop.role === "owner" && redoRefusal(snapshot, job.id, this.now()) === null;
        return { ...job, ...(job.bot !== TEAM ? { askTo: TEAM } : {}), ...(redo ? { redo: true } : {}) };
      },
      "jobs.multi": (p) => this.readMultiJob(p.job),
      "jobs.redo": (p) => this.redoJob(p),
      // Replay as a test needs a route that runs a task again as a draft that sends nothing, which the API does not have yet
      // (item 237a). The connected runtime's members already draft and never send, so nothing is lost by waiting for it.
      "jobs.replay": notYet,
      // Trying one step again, skipping it, or starting a stopped job again (item 237o2): `POST /v1/jobs/next` for a member's job,
      // whose view lists what it offers (`next`). Any other task lists none, and the canvas says it cannot be tried again from here.
      "jobs.next": (p) => this.nextJob(p),
      // What the team made (items 237q, 237q2): the drafts the read of the viewed workspace holds and the pages and sheets the API
      // keeps for it (made.ts), merged a page at a time; an item the API keeps is renamed and deleted through `madeHandlers`.
      "made.list": async (p) => {
        const snapshot = await this.current();
        const older = olderOf(snapshot);
        const page = await madePage(snapshot, this.now(), this.ownerLink(), typeof p?.after === "string" ? p.after : null);
        return { shop: snapshot.viewing ?? null, ...page, ...(older ? { older } : {}) };
      },
      ...madeHandlers(this.ownerLink()),
      "activity.list": async () => {
        const snapshot = await this.current();
        const older = olderOf(snapshot);
        return { events: activityOf(snapshot), keptMonths: null, ...(older ? { older } : {}) };
      },
      "team.state": async (p) => {
        const snapshot = await this.current();
        if (typeof p?.shop === "string" && p.shop !== snapshot.viewing) throw new OpError("shop_moved", t("team.shopMoved"));
        const state = teamStateOf(snapshot);
        if (state) return state;
        const viewed = snapshot.viewing ? partOf(snapshot, snapshot.viewing) : undefined;
        if (viewed && viewed.shop.role !== "owner") throw ownerOnly(viewed.shop);
        return notYetShow();
      },
      "jobs.stop": (p) => this.stopJob(p.job),
      "team.pause": (p) => this.pauseTeam(true, p?.shop),
      "team.resume": (p) => this.pauseTeam(false, p?.shop),
      "team.pauseMember": (p) => this.pauseMember(p.member, true, p.shop),
      "team.resumeMember": (p) => this.pauseMember(p.member, false, p.shop),
      "team.add": (p) => this.addMember(p.member, p.shop, p.addId),
      "team.removal": (p) => this.memberRemoval(p.member, p.shop),
      "team.removalDecision": (p) => this.decideMemberRemoval(p.approval, p.approve, p.shop),
      "team.remove": (p) => this.removeMember(p.member, p.approval, p.shop),
      // Per-member write power overrides (`ask` / `never`, never `allowed`) backed by `GET/POST /v1/team/powers`
      // and enforced server-side in `apps/api/src/workers.ts` (items 386a/386b).
      ...teamPowerHandlers(this.ownerLink()),
      // What the team knows: the shop's facts, read and changed with the owner's session (memory.ts). Held in the page that asked,
      // and in no read of the shop that is kept.
      ...memoryHandlers(this.ownerLink()),
      // The team's routines, then the shop's other schedules, for the shop viewed (its owner's to see: a shop the person helps at
      // is refused). The owner makes, pauses, resumes and removes a routine through the API's routines routes, for the shop its list
      // was read for; a schedule no session may change.
      "routine.list": async (p) => {
        const snapshot = p.fresh === true ? await this.currentFresh() : await this.current();
        const viewed = snapshot.viewing ? partOf(snapshot, snapshot.viewing) : undefined;
        if (viewed && viewed.shop.role !== "owner") throw ownerOnly(viewed.shop);
        return { shop: viewed?.shop.id ?? null, routines: shopRoutines(snapshot) };
      },
      "routine.create": (p) => this.makeRoutine(p),
      "routine.pause": async (p) => ({ routine: await this.switchRoutine(p.shop, p.routine, false) }),
      "routine.resume": async (p) => ({ routine: await this.switchRoutine(p.shop, p.routine, true) }),
      "routine.removal": (p) => this.openRoutineRemoval(p),
      "routine.removalDecision": (p) => this.decideRoutineRemoval(p),
      "routine.allowNightReplies": async (p) => ({ routine: await this.allowNightReplies(p.shop, p.routine, true) }),
      "routine.stopNightReplies": async (p) => ({ routine: await this.allowNightReplies(p.shop, p.routine, false) }),
      "routine.declineOffer": async (p) => ({ routine: await this.declineOffer(p.shop, p.routine) }),
      "routine.remove": (p) => this.removeRoutine(p),
      // The owner's words, read through the workspace's free allowance for a team the person owns (item 237t2, routineWords.ts):
      // the API asks the gateway's model and answers only the reading, which the package makes into the card. Words the API would
      // refuse are refused here first, with nothing sent.
      "routine.propose": async (p) => {
        this.noTeam(p.shop);
        const { shop } = this.ownedTeam(p.shop);
        const words = typeof p.words === "string" ? p.words.trim() : "";
        if (!words) throw new OpError("empty", t("routines.words.empty"));
        if ([...words].length > MAX_WORDS) throw new OpError("too_long", t("routines.words.too_long", { max: MAX_WORDS }));
        return proposeThroughAllowance(this.ownerLink(), shop.id, words, typeof p.request === "string" ? p.request : "");
      },
      "routine.run": (p) => this.runRoutineNow(p),
      // Customize › Connections: the shop's vault and outposts, with the owner's session (connections.ts).
      ...connectionHandlers(this.ownerLink()),
      // Customize › Connections: the shop's Google Sheet for Ton's books, with the owner's session (google.ts). A month Ton asked
      // the owner about shows in Needs you at once, from a new read of the shop.
      ...googleHandlers(this.ownerLink(), { asked: () => this.refresh() }),
      // Settings › People: who can use Manut AI for the shop, invites, removal and cover, with the owner's session (people.ts).
      ...peopleHandlers(this.ownerLink(), {
        generation: () => this.forgotten,
        chain: () => this.session.signInChain,
        onForget: (clear) => this.onForget.push(clear),
      }),
      // Settings › Permission: the shop's consent to cloud work, read, given and withdrawn with the owner's session (consent.ts).
      ...consentHandlers(this.ownerLink()),
      // Manut's proactive job suggestions (item 383e, suggestions.ts): owner-only, behind chatJobs.
      ...suggestionHandlers(this.ownerLink(), {
        now: () => this.now(),
        called: (shop, name) => this.nameHeld(shop, name) ?? memberName(name),
        accepted: () => void this.refresh().catch(() => undefined),
        rememberThread: (shop, thread) => this.chat.acceptThread(shop, thread),
        onForget: (clear) => this.onForget.push(clear),
      }),
      // Settings › How Manut answers: per-workspace tone, length and bounded instructions (item 237x, answerStyle.ts).
      ...answerStyleHandlers(this.ownerLink()),
      // The owner's link code, asked for with the sign-in and handed to the page that asked: held nowhere here (ownerCode.ts).
      ...ownerCodeHandlers(this.ownerLink()),
      // The Artifacts page: the shop's public links, each publish and removal only after its ask settled with a yes, and nothing
      // at all while Settings › Library is off (artifacts.ts).
      ...artifactHandlers(this.ownerLink()),
      // A chat shared as a read-only link (gap-share-chat): only Buddy's conversations the API keeps, each link only after its ask
      // settled with a yes, and nothing at all while Settings › Library › Allow sharing chats by link is off (chatLinks.ts).
      ...chatLinkHandlers(this.ownerLink(), (bot, thread) => (bot === TEAM ? this.chat.shareTarget(thread) : null)),
      // Manut's update feed (updates.ts, item 333a): the posts of the shop the switcher shows, with its own session.
      ...updateHandlers(this.ownerLink()),
      // The side menu's budget pill (item 247b): the month's AI spend and cap of the shop the switcher shows, with its own session.
      ...budgetHandlers(this.ownerLink()),
      // Settings › General's workspace and Security's own devices (item 237u, workspace.ts): a rename reads the person's
      // workspaces again so the switcher shows the new name.
      ...workspaceHandlers(this.ownerLink(), { renamed: () => this.refresh() }),
    };
  })();
}

const VALID_PART_STATUSES: ReadonlySet<PartStatus> = new Set<PartStatus>([
  "pending",
  "waiting",
  "running",
  "done",
  "failed",
  "blocked",
  "cancelled",
  "awaiting_owner",
]);
const SAFE_MULTI_CODE = /^[a-z][a-z0-9_]{0,63}$/;
const MULTI_SECRET_CODE_PREFIX = /^(?:gh[pousr]_|github_pat_|e2b_|sk_|pk_|rk_|xox[baprs]_)/;
const SAFE_MULTI_TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MULTI_CONTROL_CHAR = /[\p{Cc}]/u;

function safeMultiCode(value: unknown): string | undefined {
  if (typeof value !== "string" || !SAFE_MULTI_CODE.test(value)) return undefined;
  if (MULTI_SECRET_CODE_PREFIX.test(value)) return undefined;
  if (maskSecrets(value) !== value) return undefined;
  return value;
}

const maskDecodedTitle = (title: string): string => maskLiveStepText(title, { mask: maskSecrets, stripPii: true });

/** Strictly validates a `MultiJobPlan` received from `GET /v1/jobs/multi` (item 385d), reusing the shared acyclic DAG
 *  validator (`createMultiJobPlan`) with title masking so malformed, wrong-version, oversized, cyclic, or contradictory
 *  payloads fail closed to `null`. */
function decodeMultiJobPlan(raw: unknown): MultiJobPlan | null {
  if (!isObj(raw)) return null;
  if (raw.version !== MULTI_JOB_VERSION || typeof raw.groupId !== "string" || typeof raw.stopped !== "boolean") return null;
  if (!Array.isArray(raw.parts) || raw.parts.length === 0) return null;

  const specs: JobPartSpec[] = [];
  const rawParts: Record<string, unknown>[] = [];
  for (const item of raw.parts) {
    if (
      !isObj(item) ||
      typeof item.partId !== "string" ||
      typeof item.member !== "string" ||
      typeof item.title !== "string" ||
      !Array.isArray(item.dependsOn) ||
      !item.dependsOn.every((dep): dep is string => typeof dep === "string") ||
      typeof item.status !== "string" ||
      !VALID_PART_STATUSES.has(item.status as PartStatus)
    ) {
      return null;
    }
    specs.push({ partId: item.partId, member: item.member, title: item.title, dependsOn: item.dependsOn });
    rawParts.push(item);
  }

  const validated = createMultiJobPlan(raw.groupId, specs, maskDecodedTitle);
  if (!validated.ok) return null;
  const partIds = new Set(validated.plan.parts.map((p) => p.partId));

  const parts: JobPartState[] = validated.plan.parts.map((clean, idx) => {
    const src = rawParts[idx];
    const status = src.status as PartStatus;
    const taskId = typeof src.taskId === "string" && SAFE_MULTI_TASK_ID.test(src.taskId) ? src.taskId : undefined;
    const reason = safeMultiCode(src.reason);
    const blockedBy =
      typeof src.blockedBy === "string" && partIds.has(src.blockedBy) && src.blockedBy !== clean.partId
        ? src.blockedBy
        : undefined;
    const startedAt = typeof src.startedAt === "number" && Number.isFinite(src.startedAt) ? src.startedAt : undefined;
    const finishedAt = typeof src.finishedAt === "number" && Number.isFinite(src.finishedAt) ? src.finishedAt : undefined;
    return {
      ...clean,
      status,
      ...(taskId !== undefined ? { taskId } : {}),
      ...(reason !== undefined ? { reason } : {}),
      ...(blockedBy !== undefined ? { blockedBy } : {}),
      ...(startedAt !== undefined ? { startedAt } : {}),
      ...(finishedAt !== undefined ? { finishedAt } : {}),
    };
  });

  if (raw.stopped && parts.some((p) => p.status === "running")) return null;

  const stoppedAt = typeof raw.stoppedAt === "number" && Number.isFinite(raw.stoppedAt) ? raw.stoppedAt : undefined;
  const stopReason = safeMultiCode(raw.stopReason);

  return {
    version: MULTI_JOB_VERSION,
    groupId: validated.plan.groupId,
    parts,
    stopped: raw.stopped,
    ...(stoppedAt !== undefined ? { stoppedAt } : {}),
    ...(stopReason !== undefined ? { stopReason } : {}),
  };
}
