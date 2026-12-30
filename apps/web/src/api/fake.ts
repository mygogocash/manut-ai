import {
  ApiError,
  defaultRoutineMember,
  isLiveShop,
  isSending,
  MAX_ROUTINES,
  REPLY_MAX_LENGTH,
  ROUTINE_WORK,
  SIGN_IN_MEMBERS,
  type ApprovalState,
  type ApprovalView,
  type AuditActor,
  type AuditEntry,
  type AwaitingOwner,
  type AwayView,
  type CreatedInvite,
  type DeletedShop,
  type Deleting,
  type DeletionGoes,
  type DeletionLifetimeHours,
  type DeletionRequest,
  type DeletionRequester,
  type DeletionState,
  type DeletionView,
  type SharedChatView,
  type EmailCodeSent,
  type EmailSignIn,
  type Fact,
  type FeatureFlags,
  type HelperRemoval,
  type Identity,
  type InboundMessage,
  type InviteView,
  type JoinAnswer,
  type LinkedOwner,
  type Outpost,
  type OutpostCredential,
  type OutpostRemoval,
  type OwnerCard,
  type OwnerLineAccount,
  type Payment,
  type People,
  type PilotApi,
  type ReplyAction,
  type Routine,
  type RoutineAction,
  type RoutineRef,
  type RoutineRemoval,
  type RoutineRun,
  type RoutinesView,
  type RoutineTrigger,
  type Shop,
  type SignIn,
  type SignInRemoval,
  type SubscriptionPayment,
  type CheckoutLink,
  type Team,
  type UnlinkedOwner,
  type WebSession,
  type WorkerDraft,
  type WorkerJobEntry,
  type WorkerMember,
} from "./types";
import { pilotGate, type GateDeletionInput } from "./gate";
import { practiceChatByLink } from "./practiceChatLink";
import { PRACTICE_SHOPS, practiceOwner, type PracticeOwner } from "./practiceOwner";
import { isCode, normalizeEmail } from "./email";
import { endOfShopDay, formatIsoDate } from "../format";
import {
  APP_SIGN_IN_OFF,
  DEMO_DELETION_TOKENS,
  DEMO_JOIN_TOKENS,
  DEMO_SHARED_TOKENS,
  DEMO_TOKENS,
  PRACTICE_OWNER_CODES,
  PRACTICE_SIGN_IN_CODE,
} from "./practiceConstants";

// The fixed words moved to practiceConstants.ts so the pages that only name them need not load this file; they are
// still exported from here for the tests and the code that already imports them from the fake.
export { APP_SIGN_IN_OFF, DEMO_DELETION_TOKENS, DEMO_JOIN_TOKENS, DEMO_SHARED_TOKENS, DEMO_TOKENS, PRACTICE_OWNER_CODES, PRACTICE_SIGN_IN_CODE };
import * as peopleRules from "@manut/people-rules";
import { createRoutine as makeRule, describeTrigger, nextRun, type Routine as RuleRoutine } from "@manut/routine-rules";
import type { Away, Invite, PeopleState } from "@manut/people-rules";
import * as shopMemory from "@manut/shop-memory";
import type { MemoryState, Refusal, Result } from "@manut/shop-memory";
import {
  alertsOf,
  capOf,
  ceilSatang,
  crossingsOf,
  gatewayDefaultCap,
  isCapValue,
  isMonth,
  monthOf,
  usageOf,
  validTenant,
  wipeMeter,
  writeCap,
  type FakeModel,
  type FakeModelGateway,
} from "./meter";
import type { ShopQuestion, ShopTemplate } from "./types";
import { CLAIM_LEASE_MS, GUESS_LIMIT, GUESS_WINDOW_MS, LINK_CODE_DIGITS, LINK_CODE_TTL_MS, linkCodeAttempt } from "./ownerLine";

/// An in-memory stand-in for apps/api that keeps the contract's rules: one decision per request, approving
/// needs the shop's consent, a send settles `confirmed`, `failed` or `unknown`, admin calls need a key, and
/// lists come back newest first. Deleting a live shop asks its owner through a link that settles once, as the
/// API does. A practice deletion wipes a shop in one step, so it never stops part way; a shop whose deletion started
/// and did not finish, in a world saved that way, is listed `deleting` and finished by the same request, as the API
/// lists and finishes one. The pilot gate is measured by the API's rules (gate.ts): a trial starts at the shop's first LINE
/// connection, and the owner's decisions are the times recorded on its replies. It lets every screen run and be
/// tested with no backend.
///
/// Sample world: Northlight Studio (owner Fon) on LINE, on day 14 of its trial, with clients asking about invoices and files
/// and a refund, and a second shop, Willow Tutoring, with nothing connected yet. Demo links on the practice home page
/// open the owner's page in each state: /approve/demo, demo-failed, demo-unknown, demo-sent, demo-declined,
/// demo-old and demo-expired; any other token is an invalid link. Two more are about the words on the page, for the specs that
/// open it at phone sizes: demo-long-thai (a long Thai message from a customer and a long Thai reply, in a shop with a long
/// Thai name) and demo-long-link (a long order id and a long link that have no place to break, in a message, a reply and a
/// customer's name). Each belongs to a shop of its own that the console never lists (`demoShops`), as the deletion demos do.
/// demo-offline cannot be read at all, the way a link opened on a dead connection cannot. The deletion page's demo links
/// (DEMO_DELETION_TOKENS) are about Noi Photography, a shop that is not on the console's list, so practising them deletes
/// nothing there; one of them is about a shop with a long Thai name and counts in the millions, and one is unreadable too.
///
/// Each shop's audit log is kept as the API keeps it: the same actions and outcomes, metadata only, ids that sort by
/// time and page with the API's cursor, exported with the shop and deleted with it. Practice actions are an
/// operator's with no Access identity, as the API records a service token. Northlight Studio's log starts with the history
/// of its sample world.
///
/// What the team knows about each shop is kept by `@manut/shop-memory`'s own rules, as the API keeps it: a refusal
/// answers the API's status and code, a change is recorded in the shop's audit log by the fact's id and never its
/// words, and the facts are exported with the shop and deleted with it. Northlight Studio starts with five facts the team
/// learned and two a customer said, which wait for its owner; Willow Tutoring has been told nothing.
///
/// The owner's people (docs/people.md) are kept by `@manut/people-rules`' own rules, as the API keeps them: an invite for
/// one LINE account or email, once, for 7 days; removal that ends cover and sessions in one step; cover until a date. A
/// refusal answers the API's status and code, a change is recorded in the shop's audit log by ids only, and the people are
/// exported with the shop and deleted with it. Northlight Studio starts with Mint, who helps and covers while Fon is away, Beam
/// invited and not yet joined, and a note Mint passed on; Willow Tutoring has only its owner.
///
/// The owner's linked account (docs/several-shops.md) is kept as the API keeps it: an operator links the account a one-use code
/// names, a shop has one at a time, and unlinking signs it out of the shop on every device. The codes are the ones an owner's
/// app might have shown (`PRACTICE_OWNER_CODES`): each works once, for the account that asked for it, and goes the first time it
/// is tried, whatever the answer. A waiting code does not run out by the clock, because practice has no owner's app to ask for a
/// new one; the one that ran out is the sample of that answer. A change is recorded by the link's id, never the account, and
/// the link is exported with the shop and deleted with it. Northlight Studio starts linked to Fon's account on two devices; Willow Tutoring
/// has no account linked.
///
/// Each shop's model spend (docs/model-gateway.md) is kept as the API's meter keeps it: one record per call, the
/// reservations still open, and an operator's cap override. Months and totals are read from the records, so a total can
/// never disagree with what it adds up. Northlight Studio has ฿186 spent of an operator's ฿300 cap with one call in progress, and
/// Willow Tutoring the default cap and no calls. A cap set in practice is kept with the rest of the world.
///
/// What Nam, Pim and Ton did for each shop (docs/pilot-api.md, "Workers' drafts") is kept as the API lists it back: one
/// entry per job, oldest first as the shop's task index keeps them, read newest first by a job's task id. Northlight Studio has
/// seven jobs, one for each way a job can end here, and Willow Tutoring none. Nothing in practice starts a job, so they are the
/// sample's own; they are deleted with the shop, and the practice export does not carry them.
///
/// A shop's vault (docs/pilot-api.md, "Vault sign-ins and outposts") is kept as the API's vault answers it: the sign-ins not
/// removed and the outposts, each as the operator lists them, and the four changes an operator may make, each recorded in the
/// shop's audit log by the record's id only. It holds no password, no credential and no digest of one, because nothing the
/// console can ask for answers one: a new credential is made, answered once and forgotten, so it is in no saved world. Northlight Studio
/// starts with the two sign-ins and two outposts its audit log tells the story of: a Project board sign-in that broke and was mended, a
/// carrier's portal that broke two days ago and still is, Fon's Mac, which beats while the page is open, and a cloud outpost that
/// never has. Willow Tutoring has nothing in its vault. The vault is exported with the shop and deleted with it.
///
/// A shop's routines (docs/pilot-api.md, "Routines") are kept as the API's shop object keeps them: the team (paused since when, and
/// which members are on), the routines in the order they were made and each routine's runs. A routine's words and next run are
/// `@manut/routine-rules`' own, and a list is read as the API reads it, from the clock. An operator may make a routine, by the API's
/// own rules and refusals (`@manut/routine-rules`' `createRoutine`, then whose job it is, then the shop's limit of 50), pause, resume
/// and remove one, and pause or resume the team, each recorded in the shop's audit log by the routine's id only; a change that
/// changes nothing is not logged. A shop made from a template starts with the template's routines, each paused, and its members on. Baan
/// Mali starts with six routines that show every way a run can stand: done, failed, skipped (paused, nothing to answer) and
/// missed, a routine paused, one with no run yet and one that waits for a stock feed. Willow Tutoring has none. The routines are exported
/// with the shop and deleted with it.
///
/// Joining a shop from an invite link (docs/people.md, "Invites") is answered as the API answers it: a code by email first,
/// with the API's limits (one a minute, ten a day, ten minutes, five wrong tries), then the accept. Practice sends no email,
/// so every code is `PRACTICE_SIGN_IN_CODE`, which the join page says aloud. The codes, the sign-ins and the helper sessions
/// they give are kept in memory only, never with the saved world, so a practice sign-in never reaches the browser's storage.
/// The demo links (`DEMO_JOIN_TOKENS`) answer as their names say, about Noi Photography, so they change nothing; a practice
/// invite's own link from a People page is answered by that shop's people, so joining with the address it names makes a
/// helper the People page then lists.
///
/// Owner messages on LINE (docs/pilot-api.md, "Owner messages on LINE") are on in practice mode, from Manut AI's practice
/// account (@manutai): Fon is linked and Northlight Studio's replies carry cards in every state, one refused and one unanswered to
/// practise sending again; Dao is not linked, to practise getting a code. A code is linked by delivering a signed webhook
/// (`deliverOwnerLineWebhook`) as the owner's message would arrive; with no LINE here, a card sent again always arrives.
/// This LINE link is not the owner's linked account above: it says where Manut AI's messages to the owner go, and it signs
/// nobody in.

export type FakeApiOptions = {
  /// Read on every admin call, like the real client. Any non-empty key is accepted.
  operatorKey?: () => string | null;
  now?: () => number;
  /// Delay before each answer, so busy states show in the browser. 0 in tests.
  latencyMs?: number;
  /// How long a send stays `dispatching` before it settles on the next read.
  settleMs?: number;
  /// Where approval links point. Defaults to this page's origin.
  webOrigin?: string;
  /// Keeps the sample data across reloads and tabs, so an approval link opened in a new tab still works.
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined;
  /// What the model gateway reads from the Worker's settings, and whether its meter is up (meter.ts).
  modelGateway?: FakeModelGateway;
  /// The path of the page open now, read on each sign-in call: while the join page's sign-in-off demo link is open
  /// (`DEMO_JOIN_TOKENS.signInOff`), both sign-in routes answer `email_not_configured`, as every real environment does
  /// today. Defaults to this page's own path.
  pagePath?: () => string;
  /// The query of the page open now: the owner's app opened as `/app/?demo=sign-in-off` (`APP_SIGN_IN_OFF`) answers the
  /// same way. Defaults to this page's own query.
  pageSearch?: () => string;
  /// The `ownerLine` switch as practice mode starts it: on, where nothing reaches LINE; off, nothing is sent to owners. The
  /// Switches page turns it as it turns the others.
  ownerLineEnabled?: boolean;
};

type Outcome = "confirmed" | "failed" | "unknown";

/// The API keeps the trial start on its shop record but answers it only through the gate, never in the shop list, and
/// the owner's LINE user id only in the shop's export. A shop made from a template keeps its first-week questions here,
/// where the API keeps them beside its routines; a question holds only its answer's fact id, and the words are the fact's.
/// `ownerLineGeneration` is the shop's owner link, kept as the API keeps it: it moves on with each new owner and each unlink.
type FakeShop = Shop & { trialStartedAt?: string; questions?: FakeQuestion[]; addedToCohort?: true; ownerLineUserId?: string;
  ownerLineGeneration?: number };
type FakeQuestion = { id: string; text: string; factId?: string; answeredAt?: string };
/// Manut AI's practice account. Its channel secret checks deliveries to it, as the API's vault does; the access token
/// is dropped, as the real one is never answered.
type FakeOwnerLineAccount = OwnerLineAccount & { channelSecret: string };
/// A link code, kept as the SHA-256 of its digits, never the digits.
type FakeLinkCode = { tenant: string; hash: string; expiresAt: string; claimedBy?: string };
type FakeGuesses = { lineUserId: string; windowStart: number; failures: number };
type FakeConnection = {
  connectionId: string;
  tenant: string;
  channelId: string;
  botUserId?: string;
  channelSecret: string;
};

/// The switches as practice mode starts them. Its world is a pilot under way, whose sample shops already take LINE messages and
/// send the replies their owners approve, so the three switches that work needs start on: Messages in, Cloud work and Writes that
/// leave the app. Every other one starts off, as every real environment does (apps/api/wrangler.jsonc sets none). Turning one of
/// the three off stops in practice what it stops on the API, with the API's own answers: a LINE delivery (`deliverLineWebhook`),
/// a reply proposed (`proposeReply`) and an owner's decision on its link (`decide`). So the console's Switches page says
/// nothing in practice that is not so (Qodo's review of 1 Dec 2026).
function practiceFlags(): FeatureFlags {
  return { officeCloud: true, officeRoutines: false, officeExternalWrites: true, officeInbound: true,
    officeSharing: false, shopFeed: false, artifactLinks: false, skillLinks: false, chatLinks: false, buddyChat: false,
    chatJobs: false, ownerLine: true, stripePayments: false, reports: false };
}
type FakeMessage = InboundMessage & { tenant: string; webhookEventId?: string };
type FakeAction = Omit<ReplyAction, "approvalUrl" | "replyText"> & {
  tenant: string;
  replyText: string;
  token: string;
  expiresAt: string;
  outcome: Outcome;
  ownerCard?: OwnerCard;
  /// The owner link the card was for, as the API keeps it on the card: one for a link that is gone is no card at all.
  ownerCardLink?: number;
};
/// The API's deletion record: who asked and when (the practice key has no Access identity, so nobody), the owner
/// confirmation it names for a live shop, and when the wipe finished.
type FakeDeletionRecord = {
  tenant: string;
  name: string;
  requestedAt: string;
  deletedBy: string | null;
  confirmationId?: string;
  deletedAt?: string;
};
/// One owner confirmation of deleting a shop, with what the shop held when it opened. It leaves `pending` once,
/// into `decided` or `withdrawn` (expired and replaced by a newer request), as approval-core's records do.
type FakeConfirmation = {
  id: string;
  tenant: string;
  token: string;
  shopName: string;
  goes: DeletionGoes;
  expiresAt: string;
  requestedBy?: DeletionRequester;
  lifetimeHours?: DeletionLifetimeHours;
  status: "pending" | "decided" | "withdrawn";
  approved?: boolean;
  decidedAt?: string;
};
/// An audit entry with the shop it belongs to, which the API keeps by the shop's own object instead.
type FakeAuditEntry = AuditEntry & { tenant: string };
/// One shop's people as the API keeps them, without the sessions' hashes the fake has no use for: the rules' whole state,
/// and the name the owner gave each invite and helper (kept after a helper is removed, so the log can still name them).
type FakePeople = {
  state: PeopleState;
  names: Record<string, string>;
  /// The account the operator linked as the owner's, and how many of its sessions run now (the fake never lets one run out,
  /// as for a helper's devices). Absent until one is linked, and again once it is unlinked.
  ownerAccount?: FakeOwnerAccount;
  ownerDevices?: number;
};
/// The account linked as a shop's owner, as the API's people record keeps it: the link's id, which the log names; the verified
/// provider subject the account signs in as, which only the shop's own export carries out; and when it was linked.
type FakeOwnerAccount = { id: string; subject: string; linkedAt: number };
/// A code an owner's app showed, waiting for an operator: the account that asked for it, the code in its one form (the API
/// keeps only its SHA-256), and whether it had run out.
type FakeOwnerCode = { code: string; subject: string; ranOut?: boolean };
/// A job with the shop it belongs to, which the API finds through the shop's own task index.
type FakeWorkerJob = WorkerJobEntry & { tenant: string };
/// One shop's vault: its sign-ins, which are the operator's own view because the fake keeps no password to seal, and its outposts.
type FakeVault = { signIns: SignIn[]; outposts: FakeOutpost[] };
/// A routine as the shop's object keeps it: what the list shows, less the words, the next run, the stock feed it waits for and the
/// latest run, which a list works out.
type FakeRoutine = Omit<Routine, "when" | "next" | "waitsFor" | "lastRun">;
/// The team as the shop's object keeps it: `members` is null for a shop with no template, where every worker is on.
type FakeTeam = { paused: boolean; since: string | null; members: WorkerMember[] | null };
type FakeCreateId = { id: string; routineId: string; fingerprint: string };
/// One shop's routines: the team, the routines in the order they were made, the runs kept, oldest first, and the newest
/// 32 client `createId` records for idempotent create replay.
type FakeRoutines = { team: FakeTeam; routines: FakeRoutine[]; runs: RoutineRun[]; createIds?: FakeCreateId[] };
/// An outpost as the vault keeps it, without the credential's digest, which nothing here checks. `status` is read from the clock
/// as the API reads it, so it is not kept. `beats` is a machine that is awake and beats every 30 seconds, as the desktop app does
/// while it runs: its last heartbeat is read as the latest of those beats, so the sample Mac stays online while the page is
/// open, however long ago the world was made. A new credential ends it, as it does in the API: the outpost sleeps until the holder
/// of the new credential beats, and nobody holds one in practice.
type FakeOutpost = Omit<Outpost, "status"> & { beats?: true };
/// One address's sign-in codes, as the API's auth object keeps them: the live code's end and its wrong tries while there is
/// one, and when each code of the last 24 hours was sent, oldest first. Practice's code is always `PRACTICE_SIGN_IN_CODE`.
type FakeEmailCode = { live: { expiresAt: number; wrong: number } | null; sent: number[] };
/// A helper session a practice join gave, by its token: the shop whose people record it, or null for a demo link's, which
/// is recorded nowhere else.
type FakeHelperSession = { tenant: string | null; helperId: string; sessionId: string };
type FakeDb = {
  version: 15;
  seq: number;
  shops: FakeShop[];
  /// Shops that only the owner's page practises on (a long Thai name, a long link), so they answer `shopOf` and a reply link
  /// for one works as any does. Every list of shops, the pilot gate and every export read `shops` and never see them.
  demoShops: FakeShop[];
  connections: FakeConnection[];
  messages: FakeMessage[];
  actions: FakeAction[];
  payments: Payment[];
  subscriptionPayments: SubscriptionPayment[];
  deletions: FakeDeletionRecord[];
  confirmations: FakeConfirmation[];
  /// Tokens that answer 410, standing in for links whose signed expiry has passed.
  expiredTokens: string[];
  audit: FakeAuditEntry[];
  /// What the team knows, per shop, as `@manut/shop-memory` keeps it. A shop with no entry has been told nothing.
  memory: Record<string, MemoryState>;
  /// The owner's people, per shop. A shop with no entry has only its owner.
  people: Record<string, FakePeople>;
  /// The codes owners' apps showed that nobody has tried yet. A code leaves the list the first time it is tried.
  ownerCodes: FakeOwnerCode[];
  model: FakeModel;
  /// Every shop's worker jobs, oldest first, the order the API's task index keeps them in.
  workers: FakeWorkerJob[];
  /// Each shop's vault. A shop with no entry has no sign-in and no outpost.
  vault: Record<string, FakeVault>;
  /// Each shop's routines. A shop with no entry has none, and its team is on.
  routines: Record<string, FakeRoutines>;
  /// Owner messages on LINE: Manut AI's practice account, each shop's live link code, and the wrong codes each LINE
  /// user sent lately, as AuthObject keeps them. The owner's LINE user id is on the shop, and each card on its reply.
  ownerLineAccount: FakeOwnerLineAccount | null;
  linkCodes: FakeLinkCode[];
  guesses: FakeGuesses[];
};

/// The saved world's `version` decides whether it is read: a world saved before deletions needed an owner's yes
/// (version 1), before trial starts and subscription payments were kept (version 2), before the audit log
/// (version 3), before what the team knows (version 4), before the model meter (version 5), before the workers' jobs
/// (version 6), before the owner's people (version 7), before the owner's linked account and its codes (version 8), before
/// the sample log of the owner's own changes, this Mac and browser writes (version 9), before the shops and links the owner's
/// page practises its long words on (version 10), before the shops' vaults (version 11), before the shops' routines (version
/// 12), before a routine could be made here with the API's limit and its log (version 13), or before owner messages on LINE
/// (version 14, which held what version 13 did and was a world only a build that makes routines had written) is replaced by
/// a fresh one rather than read without them.
const STORAGE_KEY = "manut.pilot.fake.v1";
const FAKE_API_ORIGIN = "https://pilot-api.invalid";
const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
/// The API's limits for signing in by email (apps/api/src/email-code.ts): a code works for ten minutes, an address gets
/// one a minute and ten in any 24 hours, and five wrong tries end a code.
const CODE_LIFE_MS = 10 * MINUTE_MS;
const RESEND_MS = MINUTE_MS;
const DAILY_CODES = 10;
const MAX_WRONG_TRIES = 5;
/// The longest device id an exchange takes.
const DEVICE_ID_MAX = 128;
/// A helper session lasts 30 days, with no refresh.
const HELPER_SESSION_MS = 30 * DAY_MS;
/// An outpost beats every 30 seconds while it is awake, and is online while its last beat is under 90 seconds old.
const HEARTBEAT_MS = 30 * 1000;
const ONLINE_MS = 90 * 1000;

export const PRACTICE_CHANNEL_SECRET = "practice-channel-secret";
/// The channel secret of Manut AI's practice account, which signs deliveries to `deliverOwnerLineWebhook`.
export const PRACTICE_OWNER_LINE_SECRET = "practice-owner-line-secret";

/// The shop the join page's demo links are about, its owner, and the name its owner gave the invite.
export const DEMO_JOIN_SHOP = {
  id: "pilot:practice-khao-soi-nimman",
  name: "Noi Photography",
  ownerName: "Lek",
  helperName: "Noi",
} as const;

/// The join page's sign-in-off demo link, wherever it is open.
const SIGN_IN_OFF_PATH = new RegExp(`^/join/${DEMO_JOIN_TOKENS.signInOff}/?$`);

/// The chat the live practice link shows, as the API would send it: masked, details left out, a day into its seven.
function demoSharedChat(nowMs: number): SharedChatView {
  const created = nowMs - 86_400_000;
  return {
    title: "Christmas post",
    createdAt: created,
    expiresAt: created + 7 * 86_400_000,
    cut: false,
    messages: [
      { from: "owner", text: "Can you write a Christmas post for us?", at: created - 600_000 },
      { from: "buddy", text: "Here is a draft: \"Our Christmas cakes are back. Order by 20 December for •••.\"", at: created - 540_000 },
      { from: "owner", text: "Good. Post it on Friday morning.", at: created - 480_000 },
    ],
  };
}

export function createFakeApi(options: FakeApiOptions = {}): PilotApi & { reset(): void } {
  const now = options.now ?? (() => Date.now());
  const operatorKey = options.operatorKey ?? (() => "practice-key");
  const latencyMs = options.latencyMs ?? 0;
  const settleMs = options.settleMs ?? 3000;
  const storage = options.storage;
  const webOrigin =
    options.webOrigin ?? (typeof location !== "undefined" ? location.origin : "http://localhost:5173");
  const pagePath = options.pagePath ?? (() => (typeof location !== "undefined" ? location.pathname : "/"));
  const pageSearch = options.pageSearch ?? (() => (typeof location !== "undefined" ? location.search : ""));

  let db = load() ?? seed(now());

  // Signing in by email and joining. The codes, the sign-ins (access token to address) and the helper sessions a join gave
  // live in this closure and never in `db`, so nothing of a practice sign-in is ever saved to the browser's storage, and a
  // reload forgets it, as the join page forgets a real one.
  const emailCodes = new Map<string, FakeEmailCode>();
  const signIns = new Map<string, string>();
  const helperSessions = new Map<string, FakeHelperSession>();
  let tokenSeq = 0;
  // The owner's web app's sign-in (src/app): the address and the practice world made for it, in this closure only, as the
  // real one is in cookies the page cannot read. A reload forgets it.
  let webSession: { address: string; world: PracticeOwner } | null = null;
  // Practice mode's workspace notification toggles, by workspace (item 349).
  const practiceNotifyOn = new Map<string, boolean>();
  const practiceNotify = (shop: string) => ({ on: practiceNotifyOn.get(shop) ?? true, quietHours: { start: "22:00", end: "08:00" },
    timeZone: "Asia/Bangkok", device: { web: false, apns: false }, available: { webPush: null, apns: "off" },
    kinds: PRACTICE_SHOPS.find((one) => one.id === shop)?.role === "helper" ? ["approval"]
      : ["approval", "question", "job_failed", "routine_stopped"] });
  // The operator's switches (`GET` and `PUT /v1/admin/flags`), in this closure only, as practice mode starts them
  // (`practiceFlags`); a reload starts them again. A LINE delivery, a reply proposed and an owner's decision read them, as on
  // the API.
  let flags: FeatureFlags = { ...practiceFlags(), ownerLine: options.ownerLineEnabled ?? true };

  /// The API's refusal while a switch the work needs is off: 403 `feature_disabled`, naming the switch.
  function needsSwitch(...needed: (keyof FeatureFlags)[]): void {
    const off = needed.find((flag) => !flags[flag]);
    if (off) throw new ApiError(403, "feature_disabled", undefined, { feature: off });
  }

  function load(): FakeDb | null {
    if (!storage) return null;
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as FakeDb;
      return parsed && parsed.version === 15 && Array.isArray(parsed.demoShops) && Array.isArray(parsed.actions) &&
        Array.isArray(parsed.confirmations) &&
        Array.isArray(parsed.subscriptionPayments) && Array.isArray(parsed.audit) &&
        typeof parsed.memory === "object" && parsed.memory !== null && Array.isArray(parsed.model?.calls) &&
        Array.isArray(parsed.model.overrides) && Array.isArray(parsed.model.holds) && Array.isArray(parsed.workers) &&
        typeof parsed.people === "object" && parsed.people !== null && Array.isArray(parsed.ownerCodes) &&
        typeof parsed.vault === "object" && parsed.vault !== null && typeof parsed.routines === "object" && parsed.routines !== null &&
        Array.isArray(parsed.linkCodes) && Array.isArray(parsed.guesses)
        ? parsed
        : null;
    } catch {
      return null;
    }
  }

  function save(): void {
    if (!storage) return;
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch {
      // A full or blocked store only loses the sample data on reload.
    }
  }

  /// Every call starts from what another tab may have saved and saves what it changed.
  async function run<T>(work: () => T): Promise<T> {
    if (latencyMs > 0) await new Promise((resolve) => setTimeout(resolve, latencyMs));
    else await Promise.resolve();
    db = load() ?? db;
    const result = work();
    save();
    return JSON.parse(JSON.stringify(result)) as T;
  }

  /// A call that reads and writes nothing of the saved world: the same wait as every answer, and nothing saved.
  async function quiet<T>(work: () => T): Promise<T> {
    if (latencyMs > 0) await new Promise((resolve) => setTimeout(resolve, latencyMs));
    else await Promise.resolve();
    return work();
  }

  /// Signing in by email is off while the sign-in-off demo link is open, or the owner's app with its sign-in-off demo
  /// query, as it is in every real environment today.
  function signInOff(): boolean {
    const path = pagePath();
    return SIGN_IN_OFF_PATH.test(path) ||
      (/^\/app(\/|$)/.test(path) && new URLSearchParams(pageSearch()).get("demo") === "sign-in-off");
  }

  /// Tries a code for an address, as the API's auth object does: no live code (never asked, used, or past its ten minutes)
  /// is `code_ended`; a wrong code takes a try and the fifth ends it; the right one is used up, so it signs in once.
  function useCode(address: string, code: string): void {
    const record = emailCodes.get(address);
    const live = record?.live;
    if (!record || !live || now() >= live.expiresAt) throw new ApiError(401, "code_ended");
    if (code !== PRACTICE_SIGN_IN_CODE) {
      const wrong = live.wrong + 1;
      const triesLeft = Math.max(0, MAX_WRONG_TRIES - wrong);
      emailCodes.set(address, { ...record, live: triesLeft > 0 ? { ...live, wrong } : null });
      throw new ApiError(401, "wrong_code", undefined, { triesLeft });
    }
    emailCodes.set(address, { ...record, live: null });
  }

  /// The API's 429 for an address that had a code in the last minute or ten in the last day: whole seconds, rounded up.
  function tooManyCodes(waitMs: number): ApiError {
    return new ApiError(429, "too_many_codes", undefined, { retryAfter: Math.max(1, Math.ceil(waitMs / 1000)) });
  }

  /// What a demo link answers (`DEMO_JOIN_TOKENS`), or null for a token that is not one. The joined demo gives a helper
  /// session as any join does, kept here only, so ending it works as ending a real one would.
  function demoJoin(token: string): JoinAnswer | null {
    const shop = { name: DEMO_JOIN_SHOP.name, ownerName: DEMO_JOIN_SHOP.ownerName };
    switch (token) {
      case DEMO_JOIN_TOKENS.joined: {
        tokenSeq += 1;
        const helperId = `helper-demo-${tokenSeq}`;
        const accessToken = `mhs1.practice-demo-${tokenSeq}`;
        helperSessions.set(accessToken, { tenant: null, helperId, sessionId: `hs-demo-${tokenSeq}` });
        return {
          answer: "joined",
          shop: { id: DEMO_JOIN_SHOP.id, ...shop },
          helper: { id: helperId, name: DEMO_JOIN_SHOP.helperName },
          session: { accessToken, expiresAt: iso(now() + HELPER_SESSION_MS) },
        };
      }
      case DEMO_JOIN_TOKENS.wrongEmail:
        return { answer: "wrong_account", shop, invitedOn: "email" };
      case DEMO_JOIN_TOKENS.wrongLine:
        return { answer: "wrong_account", shop, invitedOn: "line" };
      case DEMO_JOIN_TOKENS.expired:
        return { answer: "expired" };
      case DEMO_JOIN_TOKENS.used:
        return { answer: "already_used" };
      case DEMO_JOIN_TOKENS.revoked:
        return { answer: "revoked" };
      default:
        return null;
    }
  }

  /// A practice invite's own link (`practice-<invite id>`): the shop that holds the invite answers it by
  /// `@manut/people-rules`' `acceptInvite`, as the API's people record does, with the address the code went to as the
  /// account. Joining records the helper, the name the owner gave the invite and their first session, and the shop's log
  /// says `helper.joined` by the helper; every other answer writes nothing.
  function joinPractice(inviteId: string, address: string): JoinAnswer {
    const tenant = Object.keys(db.people).find((key) => db.people[key]!.state.invites.some((invite) => invite.id === inviteId));
    const shop = tenant === undefined ? undefined : db.shops.find((s) => s.tenant === tenant);
    if (tenant === undefined || !shop) return { answer: "unknown" };
    const record = peopleOf(tenant);
    const n = db.seq + 1;
    const helperId = `helper-${n}`;
    const sessionId = `hs-${n}`;
    const answered = peopleRules.acceptInvite(record.state, inviteId, { kind: "email", address }, helperId, sessionId, now());
    if (answered.answer === "wrong_account") {
      const invited = record.state.invites.find((invite) => invite.id === inviteId)!;
      return { answer: "wrong_account", shop: { name: shop.name, ownerName: shop.ownerName }, invitedOn: invited.identity.kind };
    }
    if (answered.answer !== "joined") return { answer: answered.answer };
    db.seq = n;
    const name = record.names[inviteId] ?? "";
    db.people[tenant] = { ...record, state: answered.state, names: { ...record.names, [helperId]: name } };
    audit(tenant, { kind: "helper", id: helperId }, "helper.joined", { inviteId, helperId });
    tokenSeq += 1;
    const accessToken = `mhs1.practice-${tokenSeq}`;
    helperSessions.set(accessToken, { tenant, helperId, sessionId });
    return {
      answer: "joined",
      shop: { id: tenant, name: shop.name, ownerName: shop.ownerName },
      helper: { id: helperId, name },
      session: { accessToken, expiresAt: iso(now() + HELPER_SESSION_MS) },
    };
  }

  function admin(): void {
    if (!operatorKey()) throw new ApiError(403, "forbidden");
  }

  function iso(ms: number): string {
    return new Date(ms).toISOString();
  }

  function nextId(prefix: string): string {
    db.seq += 1;
    return `${prefix}_${db.seq}`;
  }

  /// Appends to the shop's audit log, now, as the API would: ids only, and a code for what happened.
  function audit(
    tenant: string,
    actor: AuditActor,
    action: string,
    subject: Record<string, string>,
    outcome = "ok",
    extra: { amountSatang?: number } = {},
  ): void {
    db.seq += 1;
    const at = now();
    db.audit.push({ tenant, id: auditId(at, db.seq), at: iso(at), actor, action, subject, outcome, ...extra });
  }

  /// The API's answers for a shop that is not there: `tenant_deleted`, saying when and by whom, once it has been
  /// deleted, and `shop_not_found` for a tenant that was never a shop.
  function shopOf(tenant: string): FakeShop {
    const shop = db.shops.find((s) => s.tenant === tenant) ?? db.demoShops.find((s) => s.tenant === tenant);
    if (shop) return shop;
    const record = db.deletions.find((d) => d.tenant === tenant);
    if (record?.deletedAt) {
      throw new ApiError(404, "tenant_deleted", undefined, { deletedAt: record.deletedAt, deletedBy: record.deletedBy });
    }
    throw new ApiError(404, "shop_not_found");
  }

  /// The API's rule: the same name when it differs only in outer spaces or in how an accented letter was composed.
  function sameName(typed: string, stored: string): boolean {
    return typed.normalize("NFC").trim() === stored.normalize("NFC").trim();
  }

  /// What deleting the shop would take now, or null once it is gone.
  function goesOf(tenant: string): DeletionGoes | null {
    const shop = db.shops.find((s) => s.tenant === tenant);
    if (!shop) return null;
    const mine = <T extends { tenant: string }>(item: T) => item.tenant === tenant;
    return {
      messages: db.messages.filter(mine).length,
      replies: db.actions.filter(mine).length,
      // Both ledgers, as the API counts them: the deletion takes both.
      payments: db.payments.filter(mine).length + db.subscriptionPayments.filter(mine).length,
      lineConnected: Boolean(shop.lineConnectionId),
    };
  }

  function recordOf(tenant: string): FakeDeletionRecord | undefined {
    return db.deletions.find((d) => d.tenant === tenant);
  }

  function writeRecord(record: FakeDeletionRecord): FakeDeletionRecord {
    db.deletions = [...db.deletions.filter((d) => d.tenant !== record.tenant), record];
    return record;
  }

  function currentConfirmation(record: FakeDeletionRecord | undefined): FakeConfirmation | undefined {
    return record?.confirmationId ? db.confirmations.find((c) => c.id === record.confirmationId) : undefined;
  }

  /// Everything stored for the shop goes at once, and the record says when.
  function wipe(record: FakeDeletionRecord): DeletedShop {
    const mine = <T extends { tenant: string }>(item: T) => item.tenant === record.tenant;
    const deleted: DeletedShop = {
      tasksWiped: new Set(db.actions.filter(mine).map((a) => a.taskId)).size,
      connectionsWiped: db.connections.filter(mine).length,
      schedulesWiped: 0,
      occurrencesWiped: 0,
      sessionsWiped: 0,
      deletedAt: iso(now()),
    };
    db.shops = db.shops.filter((s) => !mine(s));
    db.connections = db.connections.filter((c) => !mine(c));
    db.messages = db.messages.filter((m) => !mine(m));
    db.actions = db.actions.filter((a) => !mine(a));
    db.payments = db.payments.filter((p) => !mine(p));
    db.subscriptionPayments = db.subscriptionPayments.filter((p) => !mine(p));
    // The log goes with the shop; the deletion record below keeps who asked and when.
    db.audit = db.audit.filter((e) => !mine(e));
    // What the team knew goes too, the fingerprints of what it forgot with it.
    delete db.memory[record.tenant];
    // The people go too, with the names the owner gave them.
    delete db.people[record.tenant];
    // The vault goes with its sign-ins and outposts.
    delete db.vault[record.tenant];
    // The routines go with the team's setting and every run.
    delete db.routines[record.tenant];
    wipeMeter(db.model, record.tenant);
    // The jobs of its team go with it, drafts included.
    db.workers = db.workers.filter((job) => !mine(job));
    // No link code outlives the shop it would link.
    db.linkCodes = db.linkCodes.filter((c) => !mine(c));
    writeRecord({ ...record, deletedAt: deleted.deletedAt });
    return deleted;
  }

  /// What the console sees of Manut AI's account: never its secret.
  function publicAccount(account: FakeOwnerLineAccount): OwnerLineAccount {
    const { channelSecret: _secret, ...shown } = account;
    return shown;
  }

  /// One code from one LINE user, under the API's rules: past five wrong codes in an hour no code is checked; a
  /// live code links its sender once (the same sender again is linked again); anything else counts as wrong.
  function redeem(lineUserId: string, hash: string): void {
    const at = now();
    const guesses = db.guesses.find((g) => g.lineUserId === lineUserId);
    const window = guesses && at - guesses.windowStart < GUESS_WINDOW_MS ? guesses : null;
    if (window && window.failures >= GUESS_LIMIT) return;
    const code = db.linkCodes.find((c) => c.hash === hash);
    const shop = code ? db.shops.find((s) => s.tenant === code.tenant) : undefined;
    if (code && shop && at < Date.parse(code.expiresAt) && (!code.claimedBy || code.claimedBy === lineUserId)) {
      code.claimedBy = lineUserId;
      // The same user linking again changes nothing, so it is neither logged nor moves the link on.
      if (shop.ownerLineUserId === lineUserId) return;
      // The owner, through LINE, with no id: the log never names who they are there.
      audit(shop.tenant, { kind: "owner" }, "owner_line.linked", {});
      shop.ownerLineUserId = lineUserId;
      shop.ownerLinkedAt = iso(at);
      const link = (shop.ownerLineGeneration ?? 0) + 1;
      shop.ownerLineGeneration = link;
      // As the API: every reply still waiting gets its card, now for the new owner. With no LINE here, each arrives.
      for (const action of db.actions) {
        if (action.tenant !== shop.tenant || action.state !== "proposed" || at >= Date.parse(action.expiresAt)) continue;
        action.ownerCard = { state: "sent", attempts: (action.ownerCard?.attempts ?? 0) + 1, lastTriedAt: iso(at), sentAt: iso(at) };
        action.ownerCardLink = link;
      }
      return;
    }
    if (window) window.failures += 1;
    else db.guesses = [...db.guesses.filter((g) => g.lineUserId !== lineUserId), { lineUserId, windowStart: at, failures: 1 }];
  }

  function deletionLinkOf(confirmation: FakeConfirmation): string {
    return `${webOrigin.replace(/\/+$/, "")}/delete/${encodeURIComponent(confirmation.token)}`;
  }

  function awaiting(confirmation: FakeConfirmation): AwaitingOwner {
    return { status: "awaiting_owner", confirmUrl: deletionLinkOf(confirmation), expiresAt: confirmation.expiresAt };
  }

  /// The confirmation already open, or a new one. One that expired unanswered is withdrawn as the new one opens.
  function askOwner(shop: FakeShop, record: FakeDeletionRecord | undefined): AwaitingOwner {
    const current = currentConfirmation(record);
    if (current?.status === "pending") {
      if (now() < Date.parse(current.expiresAt)) return awaiting(current);
      current.status = "withdrawn";
    }
    const at = now();
    const confirmation: FakeConfirmation = {
      id: nextId("del"),
      tenant: shop.tenant,
      token: randomToken(),
      shopName: shop.name,
      goes: goesOf(shop.tenant)!,
      expiresAt: iso(at + DAY_MS),
      requestedBy: "operator",
      lifetimeHours: 24,
      status: "pending",
    };
    db.confirmations.push(confirmation);
    writeRecord({ tenant: shop.tenant, name: shop.name, requestedAt: iso(at), deletedBy: null, confirmationId: confirmation.id });
    audit(shop.tenant, PRACTICE_OPERATOR, "deletion.requested", { confirmationId: confirmation.id }, "awaiting_owner");
    return awaiting(confirmation);
  }

  function deletionStateOf(confirmation: FakeConfirmation): DeletionState {
    if (confirmation.status === "decided") {
      if (!confirmation.approved) return "declined";
      const record = recordOf(confirmation.tenant);
      return record?.confirmationId === confirmation.id && record.deletedAt ? "deleted" : "deleting";
    }
    if (confirmation.status === "withdrawn") return "expired";
    return now() < Date.parse(confirmation.expiresAt) ? "awaiting_owner" : "expired";
  }

  function deletionViewOf(confirmation: FakeConfirmation): DeletionView {
    const state = deletionStateOf(confirmation);
    const view: DeletionView = {
      shopName: confirmation.shopName,
      goes: state === "deleted" ? confirmation.goes : (goesOf(confirmation.tenant) ?? confirmation.goes),
      state,
      expiresAt: confirmation.expiresAt,
      ...(confirmation.requestedBy ? { requestedBy: confirmation.requestedBy } : {}),
      ...(confirmation.lifetimeHours !== undefined ? { lifetimeHours: confirmation.lifetimeHours } : {}),
    };
    if (confirmation.decidedAt) view.decidedAt = confirmation.decidedAt;
    return view;
  }

  /// The API's rule for a deletion under way: one recorded for a shop that never went live, which starts as it is
  /// recorded, or one its owner said yes to, and not finished.
  function startedDeletionOf(tenant: string): FakeDeletionRecord | undefined {
    const record = recordOf(tenant);
    if (!record || record.deletedAt) return undefined;
    if (!record.confirmationId) return record;
    const confirmation = currentConfirmation(record);
    return confirmation?.status === "decided" && confirmation.approved ? record : undefined;
  }

  /// The API's read for the pilot gate: every deletion an owner said yes to, finished or not, from the records that
  /// outlive the shops. The deletion page's demo links are about copies of a shop the console never lists, so the gate
  /// does not name them, whatever was answered on them; their tokens tell them apart in a world saved before this too.
  function confirmedDeletions(): GateDeletionInput[] {
    const demoTokens = new Set<string>(Object.values(DEMO_DELETION_TOKENS));
    return db.deletions.flatMap((record) => {
      const confirmation = currentConfirmation(record);
      if (confirmation?.status !== "decided" || !confirmation.approved || !confirmation.decidedAt) return [];
      if (demoTokens.has(confirmation.token)) return [];
      return [{ tenant: record.tenant, name: record.name, confirmedAt: confirmation.decidedAt,
        ...(record.deletedAt ? { deletedAt: record.deletedAt } : {}) }];
    });
  }

  function deletionRequestOf(tenant: string): DeletionRequest | undefined {
    const confirmation = currentConfirmation(recordOf(tenant));
    if (!confirmation) return undefined;
    const request: DeletionRequest = {
      state: deletionStateOf(confirmation),
      confirmUrl: deletionLinkOf(confirmation),
      expiresAt: confirmation.expiresAt,
    };
    if (confirmation.decidedAt) request.decidedAt = confirmation.decidedAt;
    return request;
  }

  /// A deletion link's confirmation. Its link expires with it, as the API signs both with one expiry.
  function confirmationByToken(token: string): FakeConfirmation {
    // The sample of a phone with no connection: the page's own client answers this way when its request never arrives.
    if (token === DEMO_DELETION_TOKENS.offline) throw new ApiError(0, "network");
    if (token === DEMO_DELETION_TOKENS.expiredLink) {
      throw new ApiError(410, "link_expired", undefined, { deletionRequestedBy: "owner", deletionLifetimeHours: 1 });
    }
    if (db.expiredTokens.includes(token)) throw new ApiError(410, "link_expired");
    const confirmation = db.confirmations.find((c) => c.token === token);
    if (!confirmation) throw new ApiError(404, "link_invalid");
    if (now() >= Date.parse(confirmation.expiresAt)) {
      throw new ApiError(410, "link_expired", undefined, {
        ...(confirmation.requestedBy ? { deletionRequestedBy: confirmation.requestedBy } : {}),
        ...(confirmation.lifetimeHours !== undefined ? { deletionLifetimeHours: confirmation.lifetimeHours } : {}),
      });
    }
    return confirmation;
  }

  /// A send that has had `settleMs` to finish settles on whoever reads it next.
  function settle(action: FakeAction): void {
    if (!isSending(action.state) || !action.decidedAt) return;
    if (now() - Date.parse(action.decidedAt) < settleMs) return;
    action.state = action.outcome;
    if (action.outcome !== "failed") action.dispatchedAt = iso(now());
    audit(action.tenant, SYSTEM, "dispatch.settled", { taskId: action.taskId, actionId: action.actionId },
      action.outcome);
  }

  function byToken(token: string): FakeAction {
    // The sample of a phone with no connection: the page's own client answers this way when its request never arrives.
    if (token === DEMO_TOKENS.offline) throw new ApiError(0, "network");
    if (db.expiredTokens.includes(token)) throw new ApiError(410, "link_expired");
    const action = db.actions.find((a) => a.token === token);
    if (!action) throw new ApiError(404, "link_invalid");
    if (now() > Date.parse(action.expiresAt)) throw new ApiError(410, "link_expired");
    settle(action);
    return action;
  }

  function viewOf(action: FakeAction): ApprovalView {
    const shop = shopOf(action.tenant);
    const message = db.messages.find((m) => m.id === action.messageId);
    const view: ApprovalView = {
      shopName: shop.name,
      memberName: "Nam",
      memberRole: "customer messages",
      kind: "line.reply",
      customerName: message?.displayName ?? "a customer",
      customerMessage: message?.text ?? "",
      replyText: action.replyText,
      state: action.state,
      expiresAt: action.expiresAt,
      needsConsent: !shop.consent,
    };
    if (action.decidedAt) view.decidedAt = action.decidedAt;
    return view;
  }

  function linkOf(action: FakeAction): string {
    return `${webOrigin.replace(/\/+$/, "")}/approve/${encodeURIComponent(action.token)}`;
  }

  /// The shop's log, newest first, as the API answers it.
  function auditOf(tenant: string): AuditEntry[] {
    return db.audit
      .filter((entry) => entry.tenant === tenant)
      .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      .map(({ tenant: _tenant, ...entry }) => entry);
  }

  function newestFirst<T>(items: T[], at: (item: T) => string): T[] {
    return [...items].sort((a, b) => Date.parse(at(b)) - Date.parse(at(a)));
  }

  /// What the team knows about a shop: nothing for one it was never told about.
  function memoryOf(tenant: string): MemoryState {
    return db.memory[tenant] ?? shopMemory.emptyState();
  }

  /// The API's checks before a memory rule runs: a tenant of 1 to 256 characters, and a fact id of 1 to 64.
  function memoryTenant(tenant: unknown): string {
    if (typeof tenant !== "string" || tenant.length < 1 || tenant.length > 256) throw new ApiError(400, "tenant_required");
    return tenant;
  }

  function memoryFactId(id: unknown): string {
    if (typeof id !== "string" || id.length < 1 || id.length > 64) throw new ApiError(400, "invalid_request");
    return id;
  }

  /// One change to a shop's memory by the package's rule, as the API does it. A refusal answers the API's status and
  /// code and changes nothing. A change is kept and recorded in the shop's audit log by the fact's id, never its words;
  /// a confirm of a fact that is already confirmed hands back the very state it was given, so it records nothing.
  function changeFact(tenant: string, action: string, operate: (state: MemoryState) => Result): Fact {
    const before = memoryOf(tenant);
    const result = operate(before);
    if (!result.ok) throw new ApiError(MEMORY_STATUS[result.reason], result.reason);
    if (result.state !== before) {
      db.memory[tenant] = result.state;
      audit(tenant, PRACTICE_OPERATOR, action, { factId: result.fact.id });
    }
    return factView(result.fact);
  }

  /// A fact as the API answers it (item 378): one whose words look like they hold a password or a PIN, a card number or a full
  /// ID number, kept from before memory refused such words, carries `notUsed` with the reason, added on the way out, so what
  /// is kept never changes by a read.
  function factView(fact: Fact): Fact {
    const reason = shopMemory.notUsedReason(fact);
    return reason ? { ...fact, notUsed: reason } : fact;
  }

  /// A shop's people: only its owner for a shop that was never given any.
  function peopleOf(tenant: string): FakePeople {
    return db.people[tenant] ?? { state: peopleRules.emptyPeople(tenant, OWNER_ID), names: {} };
  }

  /// The API's checks before any people route reads the shop: a tenant of 1 to 256 characters, then a pilot shop. The
  /// people routes say `shop_not_found` for anything that is not one, a deleted shop included.
  function peopleShop(tenant: unknown): FakeShop {
    if (!validTenant(tenant)) throw new ApiError(400, "tenant_required");
    const shop = db.shops.find((s) => s.tenant === tenant);
    if (!shop) throw new ApiError(404, "shop_not_found");
    return shop;
  }

  /// What the API's export carries of a shop's people: the rules' state, the names and the linked account with the subject it
  /// signs in as, or null.
  function exportedPeople(tenant: string) {
    const { state, names, ownerAccount } = peopleOf(tenant);
    return { state, names, ownerAccount: ownerAccount ?? null };
  }

  /// The id of an invite or a helper in a body: text of 1 to 256 characters, which is what the shop's record keeps.
  function peopleId(id: unknown): string {
    if (typeof id !== "string" || id.length < 1 || id.length > 256) throw new ApiError(400, "invalid_request");
    return id;
  }

  /// The link for an invite, the same each time it is shown while the invite waits. Nothing sends it. It has the shape of
  /// the API's `${WEB_ORIGIN}/join/{token}`, and in practice it opens the join page, where `acceptInvite` answers it from
  /// this shop's people.
  function inviteLink(invite: Invite): string {
    return `${webOrigin.replace(/\/+$/, "")}/join/practice-${invite.id}`;
  }

  /// An invite past its 7 days is never used, so it reads as expired whatever the record still says. The view has no link:
  /// the list adds one for an invite that waits, and creating one answers its link beside the invite.
  function inviteView(invite: Invite, name: string, nowMs: number): InviteView {
    return {
      id: invite.id,
      name,
      identity: invite.identity,
      status: invite.status === "pending" && nowMs >= invite.expiresAt ? "expired" : invite.status,
      createdAt: iso(invite.createdAt),
      expiresAt: iso(invite.expiresAt),
    };
  }

  function awayView(state: PeopleState, away: Away, names: Record<string, string>, nowMs: number): AwayView {
    return { helperId: away.helperId, name: names[away.helperId] ?? "", until: iso(away.until),
      inForce: peopleRules.coverAt(state, nowMs) !== null };
  }

  /// What the API's people list answers for the shop.
  function peopleList(shop: FakeShop): People {
    const { state, names, ownerAccount, ownerDevices } = peopleOf(shop.tenant);
    const nowMs = now();
    return {
      tenant: shop.tenant,
      // The account is shown by its link's id, never by the subject it signs in as; `devices` is its sessions open now.
      owner: {
        name: shop.ownerName,
        account: ownerAccount
          ? { id: ownerAccount.id, linkedAt: iso(ownerAccount.linkedAt), devices: ownerDevices ?? 0 }
          : null,
      },
      // `devices` is the sessions open now: the fake never lets one run out, so it is every session of the helper's.
      helpers: state.helpers.map((helper) => ({ id: helper.id, name: names[helper.id] ?? "", identity: helper.identity,
        joinedAt: iso(helper.joinedAt), devices: helper.sessions.length })),
      invites: state.invites.map((invite) => {
        const shown = inviteView(invite, names[invite.id] ?? "", nowMs);
        return shown.status === "pending" ? { ...shown, inviteUrl: inviteLink(invite) } : shown;
      }),
      away: state.away ? awayView(state, state.away, names, nowMs) : null,
      passedOn: state.passedOn.map((passed) => ({ requestId: passed.requestId, kind: passed.kind, by: passed.by,
        name: names[passed.by] ?? "", note: passed.note, at: iso(passed.at) })),
      removed: state.removed.map((id) => ({ id, name: names[id] ?? "" })),
    };
  }

  /// A shop's vault: nothing in it for one that was never given a sign-in or an outpost. The API's admin routes answer for any
  /// tenant that is one, as its vault object answers for any shop, so the practice world does too.
  function vaultOf(tenant: string): FakeVault {
    return db.vault[tenant] ?? { signIns: [], outposts: [] };
  }

  /// The API's check before any vault route reads the shop: a tenant of 1 to 256 characters, and no more than that.
  function vaultTenant(tenant: unknown): string {
    if (!validTenant(tenant)) throw new ApiError(400, "tenant_required");
    return tenant;
  }

  /// An outpost as the API lists it: `online` while its last heartbeat is under 90 seconds old, `asleep` otherwise, and before
  /// its first beat. A machine that beats is read at the latest of its beats, never more than 30 seconds old.
  function outpostView({ beats, ...outpost }: FakeOutpost): Outpost {
    const at = now();
    const lastHeartbeatAt = beats ? iso(at - (at % HEARTBEAT_MS)) : outpost.lastHeartbeatAt;
    const online = lastHeartbeatAt !== null && at - Date.parse(lastHeartbeatAt) < ONLINE_MS;
    return { ...outpost, status: online ? "online" : "asleep", lastHeartbeatAt };
  }

  /// The API's check before any routine route reads or changes a shop: a tenant of 1 to 256 characters, as the vault's.
  const routinesTenant = vaultTenant;

  /// A change needs an existing pilot shop, as the console's other writes do: 404 `shop_not_found` for any tenant that is not one,
  /// one that was deleted included (the shop's record is what the API looks for).
  function pilotShop(tenant: string): void {
    if (!db.shops.some((shop) => shop.tenant === tenant)) throw new ApiError(404, "shop_not_found");
  }

  /// A routine's id as the API mints it (`ROUTINE_ID`, apps/api/src/routine-store.ts), which any id sent is checked against.
  function routineIdOf(value: unknown): string {
    if (typeof value !== "string" || !ROUTINE_ID.test(value)) throw new ApiError(400, "invalid_request");
    return value;
  }

  /// A shop's routines, or the empty state its object answers for a tenant it has none for: the team on, and no routine.
  function routinesOf(tenant: string): FakeRoutines {
    return db.routines[tenant] ?? { team: { paused: false, since: null, members: null }, routines: [], runs: [] };
  }

  /// A change to one routine, in the API's order: the tenant, the pilot shop, the id's form, then the routine itself. A change that
  /// leaves the routine as it was writes nothing and logs nothing.
  function changeRoutine(input: RoutineRef, action: "routine.paused" | "routine.resumed",
    change: (routine: FakeRoutine) => FakeRoutine): Routine {
    admin();
    const tenant = routinesTenant(input.tenant);
    pilotShop(tenant);
    const routineId = routineIdOf(input.routineId);
    const state = routinesOf(tenant);
    const index = state.routines.findIndex((one) => one.id === routineId);
    const before = state.routines[index];
    if (!before) throw new ApiError(404, "not_found");
    const after = change(before);
    if (after !== before) {
      state.routines[index] = after;
      audit(tenant, PRACTICE_OPERATOR, action, { routineId });
    }
    return routineView(after, state.team, lastRunOf(state.runs, routineId), now());
  }

  /// Pause everyone, or resume: pausing a paused team changes nothing and keeps when it began.
  function changeTeam(input: { tenant: string }, paused: boolean): Team {
    admin();
    const tenant = routinesTenant(input.tenant);
    pilotShop(tenant);
    const state = (db.routines[tenant] ??= routinesOf(tenant));
    if (state.team.paused !== paused) {
      state.team = { ...state.team, paused, since: paused ? iso(now()) : null };
      audit(tenant, PRACTICE_OPERATOR, paused ? "team.paused" : "team.resumed", {});
    }
    return teamView(state.team);
  }

  return {
    reset() {
      db = seed(now());
      save();
      emailCodes.clear();
      signIns.clear();
      helperSessions.clear();
      flags = practiceFlags();
    },

    async deliverLineWebhook(connectionId, rawBody, signature) {
      if (latencyMs > 0) await new Promise((resolve) => setTimeout(resolve, latencyMs));
      // As the API: while Messages in is off, every delivery is an empty 404 before anything is read.
      if (!flags.officeInbound) throw new ApiError(404, "http_404");
      db = load() ?? db;
      const connection = db.connections.find((c) => c.connectionId === connectionId);
      if (!connection) throw new ApiError(404, "http_404");
      const expected = await lineSignature(connection.channelSecret, rawBody);
      if (!signature || signature !== expected) throw new ApiError(401, "http_401");
      let events: unknown[] = [];
      try {
        const parsed = JSON.parse(rawBody) as { events?: unknown };
        events = Array.isArray(parsed.events) ? parsed.events : [];
      } catch {
        events = [];
      }
      for (const event of events) {
        const e = event as {
          type?: string;
          webhookEventId?: string;
          timestamp?: number;
          source?: { userId?: string };
          message?: { type?: string; text?: string };
        };
        if (e.type !== "message" || e.message?.type !== "text" || typeof e.message.text !== "string") continue;
        if (!e.webhookEventId || db.messages.some((m) => m.webhookEventId === e.webhookEventId)) continue;
        db.messages.push({
          id: nextId("msg"),
          tenant: connection.tenant,
          connectionId,
          lineUserId: e.source?.userId ?? "unknown",
          text: e.message.text,
          receivedAt: iso(typeof e.timestamp === "number" ? e.timestamp : now()),
          webhookEventId: e.webhookEventId,
        });
      }
      save();
    },

    getApproval: (token) => run(() => viewOf(byToken(token))),

    giveConsent: (token) =>
      run(() => {
        const action = byToken(token);
        shopOf(action.tenant).consent = true;
        audit(action.tenant, OWNER, "consent.given", {});
        return viewOf(action);
      }),

    decide: (token, approve) =>
      run(() => {
        // As the API: any decision needs Cloud work and an approval also Writes that leave the app, checked before the link.
        needsSwitch("officeCloud", ...(approve ? (["officeExternalWrites"] as const) : []));
        const action = byToken(token);
        if (action.state !== "proposed") throw new ApiError(409, "already_decided", viewOf(action));
        const shop = shopOf(action.tenant);
        if (approve && !shop.consent) throw new ApiError(403, "consent_required");
        action.decidedAt = iso(now());
        action.state = approve ? "dispatching" : "rejected";
        const about = { taskId: action.taskId, actionId: action.actionId };
        audit(action.tenant, OWNER, "reply.decided", about, approve ? "approved" : "declined");
        if (approve) audit(action.tenant, SYSTEM, "dispatch.started", about);
        return viewOf(action);
      }),

    createShop: (input) =>
      run(() => {
        admin();
        const name = input.name.trim();
        const ownerName = input.ownerName.trim();
        if (!name || !ownerName) throw new ApiError(400, "invalid_body");
        // As the API: a template is checked before anything is made, and one that is not a template makes no shop.
        const template = input.template === undefined ? null : (SHOP_TEMPLATES.find((t) => t.id === input.template) ?? null);
        if (input.template !== undefined && !template) throw new ApiError(400, "unknown_template");
        const shop: FakeShop = { tenant: nextId("shop"), name, ownerName, consent: false,
          ...(template ? { template: template.id,
            questions: template.questions.map((text, index) => ({ id: `q${index + 1}`, text })) } : {}) };
        db.shops.push(shop);
        audit(shop.tenant, PRACTICE_OPERATOR, "shop.created", {});
        if (template) {
          // As the API: the template's members on and its routines made, each paused until the owner turns it on, and the log says
          // the template was applied and then names each routine made.
          const made = templateRoutines(template.id, now());
          db.routines[shop.tenant] = { team: { paused: false, since: null, members: made.members }, routines: made.routines, runs: [] };
          audit(shop.tenant, PRACTICE_OPERATOR, "template.applied", { templateId: template.id });
          for (const routine of made.routines) audit(shop.tenant, PRACTICE_OPERATOR, "routine.created", { routineId: routine.id });
        }
        return { tenant: shop.tenant, name: shop.name, ownerName: shop.ownerName,
          ...(template ? { template: template.id } : {}) };
      }),

    listShops: () =>
      run(() => {
        admin();
        // The owner's LINE user id stays out of the list, as the API answers only whether the owner is linked.
        return db.shops.map(({ trialStartedAt: _trial, questions: _questions, addedToCohort: _added, ownerLineUserId: _owner,
          ownerLineGeneration: _link, ...shop }): Shop => {
          const deletion = deletionRequestOf(shop.tenant);
          // A shop here still has its record: a practice wipe takes the record and the rest in one step.
          const deleting: Deleting | undefined = startedDeletionOf(shop.tenant) ? { shopRecord: true } : undefined;
          return { ...shop, ...(deletion ? { deletion } : {}), ...(deleting ? { deleting } : {}) };
        });
      }),

    listTemplates: () =>
      run(() => {
        admin();
        return SHOP_TEMPLATES;
      }),

    // As the API: the template the shop was made from, and each question with its answer read from what the team knows,
    // so an answer the owner had the team forget has no words.
    getQuestions: (tenant) =>
      run(() => {
        admin();
        const shop = shopOf(tenant);
        const facts = memoryOf(tenant).facts;
        return {
          tenant,
          template: shop.template ?? null,
          questions: (shop.questions ?? []).map((question) => questionView(question, facts)),
        };
      }),

    answerQuestion: (input) =>
      run(() => {
        admin();
        const shop = shopOf(input.tenant);
        const question = shop.questions?.find((candidate) => candidate.id === input.questionId);
        if (!question) throw new ApiError(404, "not_found");
        if (question.factId !== undefined) throw new ApiError(409, "already_answered");
        const fact = changeFact(input.tenant, "memory.remembered", (state) => shopMemory.remember(state, input.text, now()));
        question.factId = fact.id;
        question.answeredAt = iso(now());
        audit(input.tenant, PRACTICE_OPERATOR, "question.answered", { questionId: question.id, factId: fact.id });
        return questionView(question, memoryOf(input.tenant).facts);
      }),

    createLineConnection: (input) =>
      run(() => {
        admin();
        const shop = shopOf(input.tenant);
        if (!input.channelId || !input.channelSecret || !input.channelAccessToken) {
          throw new ApiError(400, "invalid_request");
        }
        const connectionId = nextId("line");
        // The access token goes to the vault in the real backend and is never returned; the fake drops it. The real API
        // asks LINE which bot the token is for when no bot is named; practice mode has no LINE to ask, and names none.
        db.connections.push({
          connectionId,
          tenant: shop.tenant,
          channelId: input.channelId,
          ...(input.botUserId ? { botUserId: input.botUserId } : {}),
          channelSecret: input.channelSecret,
        });
        // The first connection starts the shop's trial; a later one never moves it.
        if (!shop.trialStartedAt && !shop.lineConnectionId) shop.trialStartedAt = iso(now());
        const previous = shop.lineConnectionId;
        shop.lineConnectionId = connectionId;
        audit(shop.tenant, PRACTICE_OPERATOR, "line.connected",
          { connectionId, ...(previous && previous !== connectionId ? { previousConnectionId: previous } : {}) });
        return { connectionId, webhookUrl: `${FAKE_API_ORIGIN}/v1/inbound/line/${connectionId}` };
      }),

    getFlags: () =>
      quiet(() => {
        admin();
        return { ...flags };
      }),

    setFlag: (flag, on) =>
      quiet(() => {
        admin();
        if (!Object.hasOwn(flags, flag) || typeof on !== "boolean") throw new ApiError(400, "invalid_request");
        flags = { ...flags, [flag]: on };
        return { ...flags };
      }),

    listMessages: (tenant) =>
      run(() => {
        admin();
        shopOf(tenant);
        return newestFirst(
          db.messages.filter((m) => m.tenant === tenant),
          (m) => m.receivedAt,
        ).map(({ tenant: _tenant, webhookEventId: _event, ...message }) => message);
      }),

    proposeReply: (input) =>
      run(() => {
        admin();
        const shop = shopOf(input.tenant);
        // As the API: a reply is proposed only while Cloud work and Writes that leave the app are both on.
        needsSwitch("officeCloud", "officeExternalWrites");
        const message = db.messages.find((m) => m.id === input.messageId && m.tenant === input.tenant);
        if (!message) throw new ApiError(404, "unknown_message");
        if (input.text.length < 1 || input.text.length > REPLY_MAX_LENGTH) throw new ApiError(400, "invalid_text");
        const proposedAt = now();
        const action: FakeAction = {
          tenant: input.tenant,
          taskId: `task_${input.tenant}`,
          actionId: nextId("act"),
          messageId: message.id,
          replyText: input.text,
          state: "proposed",
          proposedAt: iso(proposedAt),
          token: randomToken(),
          expiresAt: iso(proposedAt + DAY_MS),
          outcome: "confirmed",
        };
        // The owner's card, as the API sends it after the proposal: there is no LINE here, so it arrives, unless
        // Manut AI's account was never set.
        if (flags.ownerLine && shop.ownerLineUserId) {
          const at = iso(proposedAt);
          action.ownerCardLink = shop.ownerLineGeneration ?? 0;
          action.ownerCard = db.ownerLineAccount
            ? { state: "sent", attempts: 1, lastTriedAt: at, sentAt: at }
            : { state: "failed", attempts: 1, lastTriedAt: at, reason: "account_not_set" };
        }
        db.actions.push(action);
        message.replyActionId = action.actionId;
        audit(input.tenant, PRACTICE_OPERATOR, "reply.proposed",
          { taskId: action.taskId, actionId: action.actionId, messageId: message.id });
        return {
          taskId: action.taskId,
          actionId: action.actionId,
          approvalUrl: linkOf(action),
          expiresAt: action.expiresAt,
        };
      }),

    listActions: (tenant) =>
      run(() => {
        admin();
        const shop = shopOf(tenant);
        const actions = db.actions.filter((a) => a.tenant === tenant);
        actions.forEach(settle);
        return newestFirst(actions, (a) => a.proposedAt).map((a) => {
          const action: ReplyAction = {
            taskId: a.taskId,
            actionId: a.actionId,
            messageId: a.messageId,
            replyText: a.replyText,
            state: a.state,
            proposedAt: a.proposedAt,
            expiresAt: a.expiresAt,
            approvalUrl: linkOf(a),
          };
          if (a.decidedAt) action.decidedAt = a.decidedAt;
          if (a.dispatchedAt) action.dispatchedAt = a.dispatchedAt;
          // As the API: a card is shown only when it was for the owner link the shop is under now.
          if (a.ownerCard && (a.ownerCardLink ?? 0) === (shop.ownerLineGeneration ?? 0)) action.ownerCard = a.ownerCard;
          return action;
        });
      }),

    recordPayment: (input) =>
      run(() => {
        admin();
        shopOf(input.tenant);
        const orderRef = input.orderRef.trim();
        const promptPayId = input.promptPayId.trim();
        if (!orderRef || !promptPayId || !Number.isSafeInteger(input.amountSatang) || input.amountSatang <= 0) {
          throw new ApiError(400, "invalid_body");
        }
        const payment: Payment = {
          id: nextId("pay"),
          tenant: input.tenant,
          orderRef,
          amountSatang: input.amountSatang,
          promptPayId,
          confirmedAt: iso(now()),
        };
        const note = input.slipNote?.trim();
        if (note) payment.slipNote = note;
        db.payments.push(payment);
        audit(input.tenant, PRACTICE_OPERATOR, "payment.recorded", { paymentId: payment.id }, "ok",
          { amountSatang: payment.amountSatang });
        return payment;
      }),

    listPayments: (tenant) =>
      run(() => {
        admin();
        shopOf(tenant);
        return newestFirst(
          db.payments.filter((p) => p.tenant === tenant),
          (p) => p.confirmedAt,
        );
      }),

    // Like the backend's export: connection metadata without the channel secret, and replies without their
    // link tokens, which the backend never stores.
    exportShop: (tenant) =>
      run(() => {
        admin();
        const shop = shopOf(tenant);
        return {
          tenant,
          exportedAt: iso(now()),
          connections: db.connections
            .filter((c) => c.tenant === tenant)
            .map(({ channelSecret: _secret, ...connection }) => connection),
          pilot: {
            shop,
            messages: db.messages.filter((m) => m.tenant === tenant),
            replies: db.actions
              .filter((a) => a.tenant === tenant)
              .map(({ token: _token, outcome: _outcome, ...reply }) => reply),
            payments: db.payments.filter((p) => p.tenant === tenant),
            subscriptionPayments: db.subscriptionPayments.filter((p) => p.tenant === tenant),
            // Morning briefs come from the API's daily run, which practice mode does not have.
            briefs: [],
          },
          // As the backend's export: every entry, oldest first, and what the log could not write.
          audit: { entries: auditOf(tenant).reverse(), missed: null },
          // What the team knows: every fact, waiting ones included, and only how many it was told to forget.
          memory: shopMemory.exportFacts(memoryOf(tenant)),
          // Who the people are, what they passed on and the owner's linked account, as the API's export carries them (it never
          // carries a session's hash, nor a count of sessions).
          people: exportedPeople(tenant),
          // The vault's sign-ins and outposts as the operator lists them: never a password, a credential or a digest of one.
          signIns: vaultOf(tenant).signIns,
          outposts: vaultOf(tenant).outposts.map(outpostView),
          // The team, every routine as it is stored, the first-week questions and every run kept, as the API's export carries them.
          routines: { team: routinesOf(tenant).team, routines: routinesOf(tenant).routines, questions: shop.questions ?? [],
            runs: routinesOf(tenant).runs },
        };
      }),

    // As the API: the name first; then a deletion the owner already said yes to is finished without asking again;
    // a live shop's owner is asked; a stopped deletion of a shop that never went live is finished as it was asked
    // for, keeping who asked and when; any other shop that never went live is deleted at once.
    deleteShop: (input) =>
      run((): DeletedShop | AwaitingOwner => {
        admin();
        const shop = shopOf(input.tenant);
        if (!sameName(input.confirmName, shop.name)) throw new ApiError(409, "name_mismatch");
        const record = recordOf(shop.tenant);
        const current = currentConfirmation(record);
        if (record && current?.status === "decided" && current.approved) return wipe(record);
        if (isLiveShop(shop)) return askOwner(shop, record);
        const started = startedDeletionOf(shop.tenant);
        if (started) return wipe(started);
        // Recorded and then wiped with the rest of the shop, as the API does.
        audit(shop.tenant, PRACTICE_OPERATOR, "deletion.requested", {});
        return wipe(writeRecord({ tenant: shop.tenant, name: shop.name, requestedAt: iso(now()), deletedBy: null }));
      }),

    getDeletion: (token) => run(() => deletionViewOf(confirmationByToken(token))),

    getSharedChat: (key) =>
      quiet(() => {
        if (key === DEMO_SHARED_TOKENS.offline) throw new ApiError(0, "network");
        if (key === DEMO_SHARED_TOKENS.stopped) throw new ApiError(410, "switched_off");
        if (key === DEMO_SHARED_TOKENS.expired) throw new ApiError(410, "expired");
        if (key !== DEMO_SHARED_TOKENS.live) throw new ApiError(404, "not_found");
        return demoSharedChat(now());
      }),

    decideDeletion: (token, approve) =>
      run(() => {
        const confirmation = confirmationByToken(token);
        if (confirmation.status === "decided") {
          throw new ApiError(409, "already_decided", undefined, { deletionView: deletionViewOf(confirmation) });
        }
        if (confirmation.status === "withdrawn") throw new ApiError(404, "link_invalid");
        confirmation.status = "decided";
        confirmation.approved = approve;
        confirmation.decidedAt = iso(now());
        audit(confirmation.tenant, OWNER, "deletion.decided", { confirmationId: confirmation.id },
          approve ? "approved" : "declined");
        const deletion = recordOf(confirmation.tenant);
        if (approve && deletion?.confirmationId === confirmation.id) wipe(deletion);
        return deletionViewOf(confirmation);
      }),

    // As the API: the shop first, then a positive whole number of satang, a slip reference of 1 to 128 characters
    // once trimmed, and a slip not yet recorded for the shop, compared without spaces or capitals.
    recordSubscriptionPayment: (input) =>
      run(() => {
        admin();
        shopOf(input.tenant);
        const slipRef = input.slipRef.trim();
        if (!Number.isSafeInteger(input.amountSatang) || input.amountSatang <= 0 || slipRef.length < 1 ||
            slipRef.length > 128 || (input.slipNote !== undefined && input.slipNote.length > 1000)) {
          throw new ApiError(400, "invalid_request");
        }
        const plain = (ref: string) => ref.replace(/\s+/g, "").toUpperCase();
        if (db.subscriptionPayments.some((p) => p.tenant === input.tenant && plain(p.slipRef) === plain(slipRef))) {
          throw new ApiError(409, "slip_already_recorded");
        }
        const payment: SubscriptionPayment = {
          id: nextId("sub"),
          tenant: input.tenant,
          amountSatang: input.amountSatang,
          slipRef,
          confirmedAt: iso(now()),
        };
        const note = input.slipNote?.trim();
        if (note) payment.slipNote = note;
        db.subscriptionPayments.push(payment);
        audit(input.tenant, PRACTICE_OPERATOR, "subscription_payment.recorded", { paymentId: payment.id }, "ok",
          { amountSatang: payment.amountSatang });
        return payment;
      }),

    listSubscriptionPayments: (tenant) =>
      run(() => {
        admin();
        shopOf(tenant);
        return newestFirst(
          db.subscriptionPayments.filter((p) => p.tenant === tenant),
          (p) => p.confirmedAt,
        );
      }),

    // As the API with no Stripe key set: the switch first, then 503 `not_configured` naming the key, before the shop is read.
    // Practice mode has no Stripe to ask, and a made-up link an operator might hand to a real owner would be worse than none.
    createSubscriptionCheckout: () =>
      run((): CheckoutLink => {
        admin();
        needsSwitch("stripePayments");
        throw new ApiError(503, "not_configured", undefined, { setting: "STRIPE_SECRET_KEY" });
      }),

    // As the API: only a shop its owner made is added or left out, and asking for what holds records nothing.
    setGateCohort: (tenant, counted) =>
      run(() => {
        admin();
        const shop = shopOf(tenant);
        if (!shop.selfServe) throw new ApiError(409, "not_self_serve");
        if (counted !== Boolean(shop.addedToCohort)) {
          if (counted) shop.addedToCohort = true;
          else delete shop.addedToCohort;
          audit(tenant, PRACTICE_OPERATOR, counted ? "cohort.added" : "cohort.removed", {});
        }
        return { tenant, counted };
      }),

    // Every shop, in the order they were created, with the owner's decisions as the times recorded on its replies,
    // approvals and declines alike, as the API reads them; and, as the API, the shops whose owners said yes to deleting
    // them, left out of the count and named.
    getGate: () =>
      run(() => {
        admin();
        return pilotGate(
          db.shops.map((shop) => ({
            tenant: shop.tenant,
            name: shop.name,
            trialStartedAt: shop.trialStartedAt ?? null,
            decisions: db.actions.flatMap((a) => (a.tenant === shop.tenant && a.decidedAt ? [a.decidedAt] : [])),
            subscriptionPayments: db.subscriptionPayments.filter((p) => p.tenant === shop.tenant),
            ...(shop.selfServe ? { selfServe: true } : {}),
            ...(shop.addedToCohort ? { addedToCohort: true } : {}),
          })),
          now(),
          confirmedDeletions(),
        );
      }),

    // As the API: any tenant (one with no log, or a deleted shop, reads as an empty page), newest first, the page
    // before an entry's id, 50 at a time unless asked for 1 to 200.
    listAudit: (tenant, query = {}) =>
      run(() => {
        admin();
        if (!tenant) throw new ApiError(400, "tenant_required");
        const limit = query.limit ?? 50;
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new ApiError(400, "invalid_request");
        const before = query.before;
        if (before !== undefined && !AUDIT_ID.test(before)) throw new ApiError(400, "invalid_request");
        const older = auditOf(tenant).filter((entry) => before === undefined || entry.id < before);
        const entries = older.slice(0, limit);
        const last = entries[entries.length - 1];
        return { tenant, entries, next: older.length > limit && last ? last.id : null, missed: null };
      }),

    listReports: (query = {}) =>
      run(() => {
        admin();
        const limit = query.limit ?? 50;
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new ApiError(400, "invalid_query");
        const before = query.before;
        if (before !== undefined && !/^\d{1,12}$/.test(before)) throw new ApiError(400, "invalid_query");
        const beforeSeq = before !== undefined ? Number(before) : null;
        const sample = practiceReports(now());
        const filtered = sample.filter((item) => beforeSeq === null || item.seq < beforeSeq);
        const items = filtered.slice(0, limit);
        const last = items.at(-1);
        const byType: Record<string, number> = {};
        const byArea: Record<string, number> = {};
        const byStuckAt: Record<string, number> = {};
        const byDay: Record<string, number> = {};
        for (const item of sample) {
          byType[item.type] = (byType[item.type] ?? 0) + 1;
          byArea[item.area] = (byArea[item.area] ?? 0) + 1;
          byStuckAt[item.stuckAt] = (byStuckAt[item.stuckAt] ?? 0) + 1;
          const day = item.receivedAt.slice(0, 10);
          byDay[day] = (byDay[day] ?? 0) + 1;
        }
        return {
          version: 1,
          items,
          counts: { version: 1, total: sample.length, byType, byArea, byStuckAt, byDay },
          nextCursor: filtered.length > limit && last ? String(last.seq) : null,
        };
      }),

    // As the API: any tenant, an empty memory for one the team was never told about, every fact (waiting ones
    // included) oldest first, and only the number of forgotten fingerprints.
    getMemory: (tenant) =>
      run(() => {
        admin();
        const shop = memoryTenant(tenant);
        const kept = shopMemory.exportFacts(memoryOf(shop));
        return { tenant: shop, ...kept, facts: kept.facts.map(factView) };
      }),

    rememberFact: (input) =>
      run(() => {
        admin();
        const tenant = memoryTenant(input.tenant);
        return changeFact(tenant, "memory.remembered", (state) => shopMemory.remember(state, input.text, now()));
      }),

    confirmFact: (input) =>
      run(() => {
        admin();
        const tenant = memoryTenant(input.tenant);
        const id = memoryFactId(input.id);
        return changeFact(tenant, "memory.confirmed", (state) => shopMemory.confirm(state, id, now()));
      }),

    correctFact: (input) =>
      run(() => {
        admin();
        const tenant = memoryTenant(input.tenant);
        const id = memoryFactId(input.id);
        return changeFact(tenant, "memory.corrected", (state) => shopMemory.correct(state, id, input.text, now()));
      }),

    forgetFact: (input) =>
      run(() => {
        admin();
        const tenant = memoryTenant(input.tenant);
        const id = memoryFactId(input.id);
        const result = shopMemory.forget(memoryOf(tenant), id);
        if (!result.ok) throw new ApiError(MEMORY_STATUS[result.reason], result.reason);
        db.memory[tenant] = result.state;
        audit(tenant, PRACTICE_OPERATOR, "memory.forgotten", { factId: id });
        return { id };
      }),

    // As the API's people routes: the admin key, the shop (400 `tenant_required`, 404 `shop_not_found`), the body's own
    // checks, and then `@manut/people-rules`' rule, whose refusals answer the API's statuses. A change is kept and recorded
    // in the shop's audit log by ids only, never a name or an account's value; a refusal writes nothing.
    getPeople: (tenant) =>
      run(() => {
        admin();
        return peopleList(peopleShop(tenant));
      }),

    createInvite: (input) =>
      run((): CreatedInvite => {
        admin();
        const shop = peopleShop(input.tenant);
        const name = keptName(input.name);
        const identity = keptIdentity(input.identity);
        if (!name || !identity) throw new ApiError(400, "invalid_request");
        const record = peopleOf(shop.tenant);
        db.seq += 1;
        const made = peopleRules.invite(record.state, `inv-${db.seq}`, identity, now());
        if (!made.ok) throw new ApiError(made.refused === "bad_identity" || made.refused === "bad_id" ? 400 : 409, made.refused);
        db.people[shop.tenant] = { ...record, state: made.state, names: { ...record.names, [made.invite.id]: name } };
        audit(shop.tenant, PRACTICE_OPERATOR, "invite.created", { inviteId: made.invite.id });
        return { invite: inviteView(made.invite, name, now()), inviteUrl: inviteLink(made.invite) };
      }),

    revokeInvite: (input) =>
      run(() => {
        admin();
        const shop = peopleShop(input.tenant);
        const inviteId = peopleId(input.inviteId);
        const record = peopleOf(shop.tenant);
        const revoked = peopleRules.revokeInvite(record.state, inviteId);
        if (!revoked.ok) throw new ApiError(revoked.refused === "unknown_invite" ? 404 : 409, revoked.refused);
        db.people[shop.tenant] = { ...record, state: revoked.state };
        audit(shop.tenant, PRACTICE_OPERATOR, "invite.revoked", { inviteId });
        const invite = revoked.state.invites.find((one) => one.id === inviteId)!;
        return { invite: inviteView(invite, record.names[inviteId] ?? "", now()) };
      }),

    removeHelper: (input) =>
      run((): HelperRemoval => {
        admin();
        const shop = peopleShop(input.tenant);
        const helperId = peopleId(input.helperId);
        const record = peopleOf(shop.tenant);
        const removed = peopleRules.removeHelper(record.state, helperId);
        if (!removed.ok) throw new ApiError(404, removed.refused);
        db.people[shop.tenant] = { ...record, state: removed.state };
        audit(shop.tenant, PRACTICE_OPERATOR, "helper.removed", { helperId });
        return { removed: helperId, sessionsEnded: removed.endSessions.length, invitesRevoked: [...removed.revokedInvites],
          coverEnded: removed.coverEnded };
      }),

    // A date the rules can compare, or `bad_date`, as the API answers one it cannot read; then the rule's own `bad_date`
    // for a time that is not in the future, and `not_a_helper` for someone who is not one.
    setAway: (input) =>
      run(() => {
        admin();
        const shop = peopleShop(input.tenant);
        const helperId = peopleId(input.helperId);
        const until = typeof input.until === "string" ? Date.parse(input.until) : Number.NaN;
        if (!Number.isFinite(until)) throw new ApiError(400, "bad_date");
        const record = peopleOf(shop.tenant);
        const set = peopleRules.setAway(record.state, helperId, until, now());
        if (!set.ok) throw new ApiError(set.refused === "not_a_helper" ? 404 : 400, set.refused);
        db.people[shop.tenant] = { ...record, state: set.state };
        audit(shop.tenant, PRACTICE_OPERATOR, "away.set", { helperId });
        return { away: awayView(set.state, set.state.away!, record.names, now()) };
      }),

    // Clearing when nobody covers changes and records nothing, as the API does.
    clearAway: (input) =>
      run((): { away: null } => {
        admin();
        const shop = peopleShop(input.tenant);
        const record = peopleOf(shop.tenant);
        if (record.state.away === null) return { away: null };
        const covering = record.state.away.helperId;
        db.people[shop.tenant] = { ...record, state: peopleRules.clearAway(record.state) };
        audit(shop.tenant, PRACTICE_OPERATOR, "away.cleared", { helperId: covering });
        return { away: null };
      }),

    // As the API's operator routes: the key, then the body's own checks (the shop before the code, so a shop that is not there
    // leaves a code unused), then the code's use, then the link. A code goes the first time it is tried, whatever the answer:
    // the refusal of a second account (409) and a code that ran out (410) use it up as well. Linking the account that is
    // already linked changes and records nothing. A change is recorded by the link's id, never the account.
    linkOwner: (input) =>
      run((): LinkedOwner => {
        admin();
        if (!validTenant(input.tenant)) throw new ApiError(400, "tenant_required");
        if (typeof input.code !== "string") throw new ApiError(400, "invalid_request");
        const shop = peopleShop(input.tenant);
        const typed = typedCode(input.code);
        const found = typed === null ? undefined : db.ownerCodes.find((one) => one.code === typed);
        if (!found) throw new ApiError(404, "unknown_code");
        db.ownerCodes = db.ownerCodes.filter((one) => one !== found);
        if (found.ranOut) throw new ApiError(410, "code_expired");
        const record = peopleOf(shop.tenant);
        const current = record.ownerAccount;
        if (current) {
          if (current.subject !== found.subject) throw new ApiError(409, "already_linked");
          return { tenant: shop.tenant, ownerAccount: { id: current.id, linkedAt: iso(current.linkedAt) } };
        }
        db.seq += 1;
        const ownerAccount: FakeOwnerAccount = { id: `owner-${db.seq}`, subject: found.subject, linkedAt: now() };
        // No app has opened the shop yet, so no device has it.
        db.people[shop.tenant] = { ...record, ownerAccount, ownerDevices: 0 };
        audit(shop.tenant, PRACTICE_OPERATOR, "owner.linked", { ownerAccountId: ownerAccount.id });
        return { tenant: shop.tenant, ownerAccount: { id: ownerAccount.id, linkedAt: iso(ownerAccount.linkedAt) } };
      }),

    // Every session of the account ends in the same step, and the answer says how many.
    unlinkOwner: (input) =>
      run((): UnlinkedOwner => {
        admin();
        const shop = peopleShop(input.tenant);
        const { ownerAccount, ownerDevices, ...rest } = peopleOf(shop.tenant);
        if (!ownerAccount) throw new ApiError(404, "not_linked");
        db.people[shop.tenant] = rest;
        audit(shop.tenant, PRACTICE_OPERATOR, "owner.unlinked", { ownerAccountId: ownerAccount.id });
        return { tenant: shop.tenant, unlinked: ownerAccount.id, sessionsEnded: ownerDevices ?? 0 };
      }),

    // As the API: the tenant, then the month (the current Bangkok month unless one is named), then the settings and the
    // meter. Any tenant reads, as in the API; a shop it never metered has an empty month on the default cap.
    getModelUsage: (tenant, month) =>
      run(() => {
        admin();
        if (!validTenant(tenant)) throw new ApiError(400, "tenant_required");
        if (month !== undefined && !isMonth(month)) throw new ApiError(400, "invalid_request");
        const defaultCapSatang = gatewayDefaultCap(options.modelGateway);
        return usageOf(db.model, tenant, month ?? monthOf(now()), defaultCapSatang);
      }),

    // As the API: the tenant, then a cap that is present and null or whole satang within the limit, then the settings
    // and the meter. The change and its audit entry are written together, and a refusal writes neither. A cap lowered
    // under this month's spend notes the threshold it passed, after the change's own entry, as the API's meter does.
    setModelCap: (input) =>
      run(() => {
        admin();
        const { tenant, capSatang } = input;
        if (!validTenant(tenant)) throw new ApiError(400, "tenant_required");
        if (!isCapValue(capSatang)) throw new ApiError(400, "invalid_request");
        const defaultCapSatang = gatewayDefaultCap(options.modelGateway);
        const month = monthOf(now());
        const crossed = (cap: number) => crossingsOf(db.model, tenant, month, cap).map((crossing) => crossing.percent);
        const before = crossed(capOf(db.model, tenant, defaultCapSatang).capSatang);
        writeCap(db.model, tenant, capSatang, iso(now()));
        if (capSatang === null) {
          audit(tenant, PRACTICE_OPERATOR, "model.cap_cleared", {});
        } else {
          audit(tenant, PRACTICE_OPERATOR, "model.cap_set", {}, "ok", { amountSatang: capSatang });
        }
        const cap = capOf(db.model, tenant, defaultCapSatang);
        for (const percent of crossed(cap.capSatang).filter((one) => !before.includes(one))) {
          audit(tenant, SYSTEM, percent === 100 ? "model.cap_reached" : "model.cap_near", { month }, "ok",
            { amountSatang: cap.capSatang });
        }
        return cap;
      }),

    // As the API: from the record of crossings alone, which no meter setting or meter failure stands in front of. Only
    // the console's shops are listed; a default cap the settings cannot give lists no shop that uses it.
    getModelAlerts: () =>
      run(() => {
        admin();
        let defaultCapSatang = 0;
        try {
          defaultCapSatang = gatewayDefaultCap({ ...options.modelGateway, meterUnavailable: false });
        } catch {
          // A default cap that cannot be read stops every call in the API, so no shop on it crosses anything.
        }
        return alertsOf(db.model, db.shops.map((shop) => shop.tenant), monthOf(now()), defaultCapSatang);
      }),

    // The shop's vault, as the API's admin routes answer it: the admin key, the tenant (400 `tenant_required`, and no check that it
    // is a shop, since the vault answers for any), the body's own checks, and then the vault's own. A change is kept and recorded
    // in the shop's audit log by the record's id only, as the API records it, and a refusal writes nothing. No password and no
    // credential is ever kept: the sample sign-ins have none to keep, and a new credential is made, answered and forgotten.
    listSignIns: (tenant) =>
      run(() => {
        admin();
        return vaultOf(vaultTenant(tenant)).signIns;
      }),

    // The members are checked before the sign-in is looked for, as the vault does, so a bad list is 400 even for a sign-in that
    // is not there. They are kept in the order they were sent, and nothing else about the sign-in changes.
    setSignInMembers: (input) =>
      run((): SignIn => {
        admin();
        const tenant = vaultTenant(input.tenant);
        const members = keptMembers(input.members);
        if (!members) throw new ApiError(400, "invalid_members");
        const signIn = vaultOf(tenant).signIns.find((one) => one.id === input.signInId);
        if (!signIn) throw new ApiError(404, "sign_in_not_found");
        signIn.members = members;
        audit(tenant, PRACTICE_OPERATOR, "signin.members_changed", { signInId: signIn.id });
        return signIn;
      }),

    // Removing a sign-in drops it, as the API's tombstone does for every reader: it is not listed again, and removing it twice
    // is 404.
    removeSignIn: (input) =>
      run((): SignInRemoval => {
        admin();
        const tenant = vaultTenant(input.tenant);
        const vault = db.vault[tenant];
        const signIn = vault?.signIns.find((one) => one.id === input.signInId);
        if (!vault || !signIn) throw new ApiError(404, "sign_in_not_found");
        vault.signIns = vault.signIns.filter((one) => one !== signIn);
        audit(tenant, PRACTICE_OPERATOR, "signin.removed", { signInId: signIn.id });
        return { removed: true, signInId: signIn.id };
      }),

    listOutposts: (tenant) =>
      run(() => {
        admin();
        return vaultOf(vaultTenant(tenant)).outposts.map(outpostView);
      }),

    removeOutpost: (input) =>
      run((): OutpostRemoval => {
        admin();
        const tenant = vaultTenant(input.tenant);
        const vault = db.vault[tenant];
        const outpost = vault?.outposts.find((one) => one.id === input.outpostId);
        if (!vault || !outpost) throw new ApiError(404, "outpost_not_found");
        vault.outposts = vault.outposts.filter((one) => one !== outpost);
        audit(tenant, PRACTICE_OPERATOR, "outpost.removed", { outpostId: outpost.id });
        // The practice world queues no browser step and issues no grant, so nothing was waiting for the outpost.
        return { removed: true, outpostId: outpost.id, stepsRefused: 0, grantsRefused: 0 };
      }),

    // As the API's vault does: the old credential stops working and the outpost sleeps until the holder of the new one beats. The
    // new credential is made here and only here: it goes into the answer and into nothing else, so no saved world, export or log
    // line can hold it.
    replaceOutpostCredential: (input) =>
      run((): OutpostCredential => {
        admin();
        const tenant = vaultTenant(input.tenant);
        const outpost = db.vault[tenant]?.outposts.find((one) => one.id === input.outpostId);
        if (!outpost) throw new ApiError(404, "outpost_not_found");
        outpost.lastHeartbeatAt = null;
        delete outpost.beats;
        audit(tenant, PRACTICE_OPERATOR, "outpost.credential_rotated", { outpostId: outpost.id });
        return { outpost: outpostView(outpost), credential: mintCredential() };
      }),

    // The shop's routines, as the API's admin routes answer them: the admin key, then the tenant (400 `tenant_required`). A read
    // answers for any tenant that is one, as the API's does, with the empty state for a shop that has none; a change needs a pilot
    // shop (404 `shop_not_found`) before its own checks (`changeRoutine`). Each change is recorded in the shop's audit log by the
    // routine's id only, and nothing is recorded for one that changes nothing.
    getRoutines: (tenant) =>
      run((): RoutinesView => {
        admin();
        const key = routinesTenant(tenant);
        const state = routinesOf(key);
        return {
          tenant: key,
          team: teamView(state.team),
          routines: state.routines.map((routine) => routineView(routine, state.team, lastRunOf(state.runs, routine.id), now())),
        };
      }),

    // A routine is made in the API's order (`createRoutine` in apps/api/src/routines.ts and `buildRoutine` in routine-setup.ts): the key,
    // the tenant, the pilot shop, then the body: a field the route does not take, `asksFirst` that is no boolean, `@manut/routine-rules`'
    // own refusals in its own order, and whose job it is (`unknown_member`, then `wrong_member`), and last the shop's limit, which the
    // shop's object checks as it writes. A refusal keeps nothing and logs nothing. The routine is switched on, has the id and the time
    // it was made at, and is answered as a list shows it, with its words and next run, so the page can put it in the list as it is.
    createRoutine: (input) =>
      run((): Routine => {
        admin();
        const tenant = routinesTenant(input.tenant);
        pilotShop(tenant);
        const nowMs = now();
        if (!Object.keys(input).every((key) => key === "tenant" || NEW_ROUTINE_FIELDS.includes(key))) throw new ApiError(400, "invalid_request");
        if (input.asksFirst !== undefined && typeof input.asksFirst !== "boolean") throw new ApiError(400, "invalid_request");
        const raw = input as Record<string, unknown>;
        if (Object.hasOwn(raw, "draft") && raw.draft !== true) throw new ApiError(400, "invalid_request");
        if (Object.hasOwn(raw, "createId") && (typeof raw.createId !== "string" || !/^[a-zA-Z0-9._-]{1,64}$/.test(raw.createId))) {
          throw new ApiError(400, "invalid_request");
        }
        const isDraft = raw.draft === true;
        const createId = typeof raw.createId === "string" ? raw.createId : undefined;
        const built = makeRule({
          id: sortableId("rt", nowMs, 0),
          name: input.name,
          action: input.action,
          trigger: input.trigger,
          ...(input.timeZone !== undefined ? { timeZone: input.timeZone } : {}),
          ...(input.asksFirst !== undefined ? { asksFirst: input.asksFirst } : {}),
        });
        if (!built.ok) throw new ApiError(400, built.reason);
        const member = input.member === undefined ? defaultRoutineMember(built.routine.action) : input.member;
        if (!isWorkerMember(member)) throw new ApiError(400, "unknown_member");
        if (!ROUTINE_WORK[member].includes(built.routine.action)) throw new ApiError(400, "wrong_member");
        const state = (db.routines[tenant] ??= routinesOf(tenant));
        const canonicalTrigger =
          built.routine.trigger.kind === "weekly"
            ? { kind: "weekly", weekdays: [...new Set(built.routine.trigger.weekdays)].sort((a, b) => a - b), at: built.routine.trigger.at }
            : built.routine.trigger.kind === "daily"
              ? { kind: "daily", at: built.routine.trigger.at }
              : built.routine.trigger.kind === "monthly"
                ? { kind: "monthly", day: built.routine.trigger.day, at: built.routine.trigger.at }
                : built.routine.trigger.kind === "window"
                  ? { kind: "window", from: built.routine.trigger.from, to: built.routine.trigger.to }
                  : { kind: "stockBelow", threshold: built.routine.trigger.threshold };
        const fingerprint = JSON.stringify({
          name: built.routine.name,
          action: built.routine.action,
          trigger: canonicalTrigger,
          timeZone: built.routine.timeZone,
          asksFirst: built.routine.asksFirst,
          member,
          paused: isDraft,
          pausedReason: isDraft ? "draft" : null,
        });
        if (createId !== undefined) {
          const prior = (state.createIds ?? []).find((entry) => entry.id === createId);
          if (prior) {
            if (prior.fingerprint === fingerprint) {
              const existing = state.routines.find((candidate) => candidate.id === prior.routineId);
              if (existing) return routineView(existing, state.team, lastRunOf(state.runs, existing.id), nowMs);
            }
            throw new ApiError(409, "create_id_reused");
          }
        }
        if (state.routines.length >= MAX_ROUTINES) throw new ApiError(409, "full");
        // The trigger is copied, so what the caller still holds is never what the saved world holds.
        const routine: FakeRoutine = {
          ...built.routine,
          trigger: JSON.parse(JSON.stringify(built.routine.trigger)) as RoutineTrigger,
          member,
          paused: isDraft,
          ...(isDraft ? { pausedReason: "draft" as const } : {}),
          ...(createId !== undefined ? { createId } : {}),
          createdAt: iso(nowMs),
        };
        state.routines.push(routine);
        if (createId !== undefined) {
          // Retain create-ID mappings for all live routines so an older live routine cannot be duplicated after 32
          // later creations and removals; bound only the history kept for removed routines.
          const liveIds = new Set(state.routines.map((candidate) => candidate.id));
          const nextIds = [...(state.createIds ?? []), { id: createId, routineId: routine.id, fingerprint }];
          const liveEntries = nextIds.filter((entry) => liveIds.has(entry.routineId));
          const removedEntries = nextIds.filter((entry) => !liveIds.has(entry.routineId)).slice(-32);
          state.createIds = [...liveEntries, ...removedEntries];
        }
        audit(tenant, PRACTICE_OPERATOR, "routine.created", { routineId: routine.id });
        return routineView(routine, state.team, null, nowMs);
      }),

    pauseRoutine: (input) =>
      run(() =>
        changeRoutine(input, "routine.paused", (routine) => {
          if (routine.paused) return routine;
          const { pausedReason: _cleared, ...rest } = routine;
          return { ...rest, paused: true };
        }),
      ),

    resumeRoutine: (input) =>
      run(() =>
        changeRoutine(input, "routine.resumed", (routine) => {
          if (!routine.paused) return routine;
          const { pausedReason: _cleared, ...rest } = routine;
          return { ...rest, paused: false };
        }),
      ),

    // The routine and its runs go, as the API's routine and its clock do; the log keeps how each run ended, and here that is nothing.
    removeRoutine: (input) =>
      run((): RoutineRemoval => {
        admin();
        const tenant = routinesTenant(input.tenant);
        pilotShop(tenant);
        const routineId = routineIdOf(input.routineId);
        const state = db.routines[tenant];
        if (!state?.routines.some((one) => one.id === routineId)) throw new ApiError(404, "not_found");
        state.routines = state.routines.filter((one) => one.id !== routineId);
        state.runs = state.runs.filter((one) => one.routineId !== routineId);
        audit(tenant, PRACTICE_OPERATOR, "routine.removed", { routineId });
        return { removed: routineId };
      }),

    pauseTeam: (input) => run(() => changeTeam(input, true)),

    resumeTeam: (input) => run(() => changeTeam(input, false)),

    // As the API: the tenant, then the page (a size of 1 to 25, ten when absent, and a cursor that is a job's task id), then
    // the shop, then that the cursor is one of its jobs. Newest first; the page after a job is the jobs older than it.
    listWorkerJobs: (tenant, query = {}) =>
      run(() => {
        admin();
        if (!validTenant(tenant)) throw new ApiError(400, "tenant_required");
        const limit = query.limit ?? 10;
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 25) throw new ApiError(400, "invalid_request");
        const { before } = query;
        if (before !== undefined && !WORKER_TASK.test(before)) throw new ApiError(400, "invalid_request");
        if (!db.shops.some((shop) => shop.tenant === tenant)) throw new ApiError(404, "shop_not_found");
        const newest = db.workers.filter((job) => job.tenant === tenant).reverse();
        let start = 0;
        if (before !== undefined) {
          const at = newest.findIndex((job) => job.taskId === before);
          if (at < 0) throw new ApiError(400, "invalid_request");
          start = at + 1;
        }
        const page = newest.slice(start, start + limit);
        const last = page[page.length - 1];
        const more = start + limit < newest.length;
        return {
          tenant,
          jobs: page.map(({ tenant: _tenant, ...job }) => job),
          next: more && last ? last.taskId : null,
        };
      }),

    // Signing in by email, as the API answers it, with practice's one code. The body is checked before the switch, as the
    // API's Worker checks it. A new code replaces the one before, and a wait is whole seconds, rounded up.
    requestEmailCode: (email) =>
      quiet((): EmailCodeSent => {
        const address = typeof email === "string" ? normalizeEmail(email) : null;
        if (!address) throw new ApiError(400, "invalid_request");
        if (signInOff()) throw new ApiError(400, "email_not_configured");
        const at = now();
        const sent = (emailCodes.get(address)?.sent ?? []).filter((time) => at - time < DAY_MS);
        const newest = sent[sent.length - 1];
        if (newest !== undefined && at - newest < RESEND_MS) throw tooManyCodes(newest + RESEND_MS - at);
        if (sent.length >= DAILY_CODES) throw tooManyCodes(sent[0]! + DAY_MS - at);
        emailCodes.set(address, { live: { expiresAt: at + CODE_LIFE_MS, wrong: 0 }, sent: [...sent, at] });
        return { sent: true, expiresIn: CODE_LIFE_MS / 1000, resendIn: RESEND_MS / 1000 };
      }),

    // A code that is not six digits is not a try at all; a wrong one takes a try, and the fifth ends the code; the right one
    // is used up as the session is made, so it signs in once.
    exchangeEmailCode: (input) =>
      quiet((): EmailSignIn => {
        const address = typeof input.email === "string" ? normalizeEmail(input.email) : null;
        const { code, deviceId } = input;
        if (!address || typeof code !== "string" || !isCode(code) || typeof deviceId !== "string" || deviceId.length < 1 ||
          deviceId.length > DEVICE_ID_MAX) {
          throw new ApiError(400, "invalid_request");
        }
        if (signInOff()) throw new ApiError(400, "email_not_configured");
        useCode(address, code);
        tokenSeq += 1;
        const accessToken = `practice-access-${tokenSeq}`;
        signIns.set(accessToken, address);
        return {
          accessToken,
          refreshToken: `practice-refresh-${tokenSeq}`,
          csrf: `practice-csrf-${tokenSeq}`,
          expiresIn: 3600,
          tenant: `email:practice-${tokenSeq}`,
        };
      }),

    // The session first (401 for none), then the body, then the invite: a demo link's answer, a practice invite's by its
    // shop's people, and `unknown` for anything else. The two demo links that get no answer still need the session, as a
    // real accept does, and write nothing.
    acceptInvite: async (input) => {
      if (input.inviteToken === DEMO_JOIN_TOKENS.checking || input.inviteToken === DEMO_JOIN_TOKENS.offline) {
        await quiet(() => {
          if (!signIns.has(input.accessToken)) throw new ApiError(401, "unauthorized");
        });
        if (input.inviteToken === DEMO_JOIN_TOKENS.offline) throw new ApiError(0, "network");
        return new Promise<JoinAnswer>(() => undefined);
      }
      return run((): JoinAnswer => {
        const address = signIns.get(input.accessToken);
        if (!address) throw new ApiError(401, "unauthorized");
        if (typeof input.inviteToken !== "string") throw new ApiError(400, "invalid_request");
        const demo = demoJoin(input.inviteToken);
        if (demo) return demo;
        const practice = /^practice-(.+)$/.exec(input.inviteToken);
        return practice?.[1] ? joinPractice(practice[1], address) : { answer: "unknown" };
      });
    },

    // Ends exactly the one helper session, as the API's sign-out of a device does: it leaves the helper's open sessions and
    // the log says `helper.session_ended`; the helper stays a helper. A token no shop holds is 401.
    endShopSession: async (accessToken) => {
      await run(() => {
        const held = helperSessions.get(accessToken);
        if (!held) throw new ApiError(401, "unauthorized");
        helperSessions.delete(accessToken);
        const record = held.tenant === null ? undefined : db.people[held.tenant];
        if (held.tenant === null || !record) return true;
        const ended = peopleRules.endSession(record.state, held.helperId, held.sessionId);
        if (!ended.ok) return true;
        db.people[held.tenant] = { ...record, state: ended.state };
        audit(held.tenant, { kind: "helper", id: held.helperId }, "helper.session_ended", { helperId: held.helperId });
        return true;
      });
    },

    signOut: async (accessToken) => {
      await quiet(() => {
        if (!signIns.delete(accessToken)) throw new ApiError(401, "invalid_session");
      });
    },

    // The owner's web app (docs/pilot-api.md, "The web app's session"), on its practice world (practiceOwner.ts). The body
    // is read as the API reads it, the code as the join page's is, and a sign-in makes a new world, so practising changes
    // nothing anywhere else.
    webSignIn: async (input) => {
      await quiet(async () => {
        const address = typeof input.email === "string" ? normalizeEmail(input.email) : null;
        if (!address || typeof input.code !== "string" || !isCode(input.code)) throw new ApiError(400, "invalid_request");
        if (signInOff()) throw new ApiError(400, "email_not_configured");
        useCode(address, input.code);
        webSession = { address, world: await practiceOwner(now) };
      });
    },
    webShops: () =>
      quiet((): WebSession => (webSession
        ? { signedIn: true, shops: PRACTICE_SHOPS.map((shop) => ({ ...shop })) }
        : { signedIn: false, emailSignIn: !signInOff() })),
    webApprovals: async (shop, state) => {
      await quiet(() => undefined);
      return webSession ? webSession.world.approvals(shop, state) : { status: 401, body: { error: "session_ended", shop } };
    },
    webDecide: async (input) => {
      await quiet(() => undefined);
      return webSession ? webSession.world.decide(input) : { status: 401, body: { error: "session_ended", shop: input.shop } };
    },
    webShop: async (call) => {
      await quiet(() => undefined);
      return webSession ? webSession.world.shop(call) : { status: 401, body: { error: "session_ended", shop: call.shop } };
    },
    // As the API: a yes clears every cookie, so the practice sign-in ends with it; a refusal keeps it, to correct a name or retry.
    webAccountDeletion: async (owned) => {
      await quiet(() => undefined);
      if (!webSession) return { status: 401, body: { error: "signed_out" } };
      const answer = await webSession.world.deleteAccount(owned);
      if (answer.status === 200) webSession = null;
      return answer;
    },
    webPassOn: async (input) => {
      await quiet(() => undefined);
      return webSession ? webSession.world.passOn(input) : { status: 401, body: { error: "session_ended", shop: input.shop } };
    },
    webCompanion: async (shop) => {
      await quiet(() => undefined);
      return webSession ? webSession.world.companion.read(shop) : { status: 401, body: { error: "session_ended", shop } };
    },
    webChatThread: async (shop, id, page) => {
      await quiet(() => undefined);
      return webSession ? webSession.world.companion.page(shop, id, page) : { status: 401, body: { error: "session_ended", shop } };
    },
    webCompanionSend: async (input) => {
      await quiet(() => undefined);
      return webSession ? webSession.world.companion.send(input.shop, input.text, input.file, input.characterId) : { status: 401, body: { error: "session_ended", shop: input.shop } };
    },
    // Practice keeps no task threads, only the companion, which is never pinned (item 343): every pin names no thread.
    webChatPin: async (input) => {
      await quiet(() => undefined);
      return webSession ? { status: 404, body: { error: "thread_not_found" } } : { status: 401, body: { error: "session_ended", shop: input.shop } };
    },
    webFeed: async (shop) => {
      await quiet(() => undefined);
      return webSession ? webSession.world.feed(shop) : { status: 401, body: { error: "session_ended", shop } };
    },
    webSearch: async (input, options) => {
      await quiet(() => undefined);
      if (options?.signal?.aborted) throw new ApiError(0, "network");
      return webSession ? webSession.world.search(input) : { status: 401, body: { error: "session_ended", shop: input.shop } };
    },
    webSignOut: async () => {
      await quiet(() => {
        webSession = null;
      });
    },
    webChatByLink: async (shop, thread) => {
      await quiet(() => undefined);
      return webSession
        ? practiceChatByLink(PRACTICE_SHOPS, shop, thread, now())
        : { status: 401, body: { error: "signed_out", emailSignIn: !signInOff() } };
    },
    // Practice mode draws its receipts from sample data (receipt/demo.ts) and never asks the API; a pretend workspace has no
    // payments, so any read is the one refusal.
    webReceipt: async () => {
      await quiet(() => undefined);
      return { status: 404, body: { error: "receipt_not_found" } };
    },
    // Practice mode keeps the toggle in memory, and has no push key: nothing can reach a phone from a pretend workspace.
    webNotify: async (shop) => {
      await quiet(() => undefined);
      return webSession ? { status: 200, body: practiceNotify(shop) } : { status: 401, body: { error: "session_ended", shop } };
    },
    webNotifyPrefs: async (shop, on) => {
      await quiet(() => undefined);
      if (!webSession) return { status: 401, body: { error: "session_ended", shop } };
      practiceNotifyOn.set(shop, on);
      return { status: 200, body: practiceNotify(shop) };
    },
    webNotifyDevice: async (shop) => {
      await quiet(() => undefined);
      return webSession ? { status: 200, body: practiceNotify(shop) } : { status: 401, body: { error: "session_ended", shop } };
    },

    getOwnerLine: () =>
      run(() => {
        admin();
        return { enabled: flags.ownerLine, account: db.ownerLineAccount ? publicAccount(db.ownerLineAccount) : null };
      }),

    // As the API: refused whole unless every part is one LINE could use; the access token is never kept or answered.
    setOwnerLineAccount: (input) =>
      run(() => {
        admin();
        if (!input.channelId || input.channelId.length > 64 || !/^U[0-9a-f]{32}$/.test(input.botUserId) ||
            !input.channelSecret || !input.channelAccessToken ||
            (input.basicId !== undefined && !/^@[0-9A-Za-z._-]{1,40}$/.test(input.basicId))) {
          throw new ApiError(400, "invalid_request");
        }
        db.ownerLineAccount = {
          channelId: input.channelId,
          botUserId: input.botUserId,
          ...(input.basicId ? { basicId: input.basicId } : {}),
          webhookUrl: `${FAKE_API_ORIGIN}/v1/inbound/owner-line`,
          connectedAt: iso(now()),
          channelSecret: input.channelSecret,
        };
        return publicAccount(db.ownerLineAccount);
      }),

    // As the API: the shop first, then the flag, then the account. A new code retires the shop's previous one.
    async createOwnerLinkCode(tenant) {
      const code = randomCode();
      const hash = await sha256Hex(code);
      return run(() => {
        admin();
        shopOf(tenant);
        if (!flags.ownerLine) throw new ApiError(403, "feature_disabled", undefined, { feature: "ownerLine" });
        if (!db.ownerLineAccount) throw new ApiError(409, "account_not_set");
        const expiresAt = iso(now() + LINK_CODE_TTL_MS);
        db.linkCodes = [...db.linkCodes.filter((c) => c.tenant !== tenant), { tenant, hash, expiresAt }];
        // Logged as the API logs it: who got a code, never the code.
        audit(tenant, PRACTICE_OPERATOR, "owner_line.code_issued", {});
        return { code, expiresAt };
      });
    },

    // Not `unlinkOwner`, which unlinks the owner's signed-in account: this stops Manut AI's messages to the owner on LINE.
    unlinkOwnerLine: (tenant) =>
      run(() => {
        admin();
        const shop = shopOf(tenant);
        db.linkCodes = db.linkCodes.filter((c) => c.tenant !== tenant);
        // As the API, the link moves on even when nobody is linked.
        shop.ownerLineGeneration = (shop.ownerLineGeneration ?? 0) + 1;
        if (!shop.ownerLineUserId) return { unlinked: false };
        delete shop.ownerLineUserId;
        delete shop.ownerLinkedAt;
        audit(tenant, PRACTICE_OPERATOR, "owner_line.unlinked", {});
        return { unlinked: true };
      }),

    // As the API's retry: refused unless the owner is linked and the reply still waits; a card already sent is
    // answered as it stands. With no LINE here, a card sent again always arrives.
    retryOwnerCard: (tenant, actionId) =>
      run(() => {
        admin();
        const shop = shopOf(tenant);
        if (!flags.ownerLine) throw new ApiError(403, "feature_disabled", undefined, { feature: "ownerLine" });
        if (!shop.ownerLineUserId) throw new ApiError(409, "owner_not_linked");
        const action = db.actions.find((a) => a.tenant === tenant && a.actionId === actionId);
        if (!action) throw new ApiError(404, "reply_not_found");
        if (action.state !== "proposed" || now() >= Date.parse(action.expiresAt)) {
          throw new ApiError(409, "reply_not_waiting");
        }
        // A card for an owner link that is gone is none for the owner linked now, who is sent one.
        const link = shop.ownerLineGeneration ?? 0;
        const card = (action.ownerCardLink ?? 0) === link ? action.ownerCard : undefined;
        if (card?.state === "sent") return card;
        if (card?.state === "sending" && now() - Date.parse(card.lastTriedAt) < CLAIM_LEASE_MS) {
          throw new ApiError(409, "card_sending");
        }
        const at = iso(now());
        action.ownerCard = { state: "sent", attempts: (action.ownerCard?.attempts ?? 0) + 1, lastTriedAt: at, sentAt: at };
        action.ownerCardLink = link;
        return action.ownerCard;
      }),

    // As Manut AI's webhook: 404 while owner messages are off or no account is set, 401 for a delivery its secret did
    // not sign, and only codes from users to its own bot are looked at.
    async deliverOwnerLineWebhook(rawBody, signature) {
      if (latencyMs > 0) await new Promise((resolve) => setTimeout(resolve, latencyMs));
      db = load() ?? db;
      const account = db.ownerLineAccount;
      if (!flags.ownerLine || !account) throw new ApiError(404, "http_404");
      if (!signature || signature !== (await lineSignature(account.channelSecret, rawBody))) {
        throw new ApiError(401, "http_401");
      }
      let parsed: { destination?: unknown; events?: unknown } = {};
      try {
        parsed = JSON.parse(rawBody) as typeof parsed;
      } catch {
        return;
      }
      if (parsed.destination !== account.botUserId || !Array.isArray(parsed.events)) return;
      for (const event of parsed.events) {
        const e = event as { type?: string; source?: { type?: string; userId?: string }; message?: { type?: string; text?: string } };
        if (e.type !== "message" || e.message?.type !== "text" || e.source?.type !== "user" || !e.source.userId) continue;
        const code = linkCodeAttempt(e.message.text ?? "");
        if (!code) continue;
        redeem(e.source.userId, await sha256Hex(code));
      }
      save();
    },
  };

}

/// How each refusal of the package is answered: the API's statuses for the memory routes.
const MEMORY_STATUS: Record<Refusal, number> = {
  invalid_text: 400,
  looks_like_password: 400,
  looks_like_card_number: 400,
  looks_like_id_number: 400,
  invalid_source: 400,
  not_found: 404,
  already_known: 409,
  forgotten: 409,
  full: 409,
  wrong_state: 409,
};

/// A link code as an operator typed it, in the one form it is kept in: capitals, with no spaces or dashes, and with the letters
/// people mistake for digits read as those digits, as Crockford's base 32 reads them. Null when it cannot be a code at all,
/// as the API's reading of it.
function typedCode(value: string): string | null {
  const code = value.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return /^[0-9A-HJKMNP-TV-Z]{8}$/.test(code) ? code : null;
}

/// The id the API gives a shop's owner in the rules' state: in the pilot the owner has no account.
const OWNER_ID = "owner";

/// The longest name the owner may give a helper, in characters after outer spaces are trimmed, as the API keeps it.
const MAX_NAME = 80;
/// The longest id, name or account the API's record keeps.
const MAX_FIELD = 256;

/// A name as a person reads it, by the API's rule: no outer spaces, 1 to 80 characters, composed the same way whatever the
/// keyboard, and no control character, so a name can never break a line in the console or a log. Null for anything else.
function keptName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.normalize("NFC").trim();
  return name.length > 0 && [...name].length <= MAX_NAME && !/\p{Cc}/u.test(name) ? name : null;
}

/// The identity as the API keeps it: only the fields its kind has, an email without outer spaces (its case kept, and
/// compared without it) and a LINE account id exactly. Null for what is not an identity at all; one of the right shape with
/// a value the rules refuse (an empty id, an address with no `@`) is left for them to refuse.
function keptIdentity(value: unknown): Identity | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const identity = value as Record<string, unknown>;
  if (identity.kind === "line" && typeof identity.id === "string" && identity.id.length <= MAX_FIELD) {
    return { kind: "line", id: identity.id };
  }
  if (identity.kind === "email" && typeof identity.address === "string" && identity.address.length <= MAX_FIELD) {
    return { kind: "email", address: identity.address.trim() };
  }
  return null;
}

/// Who the fake's log names. Practice actions come from the practice key, which has no Access identity: the API
/// records such an operator as `email: null`, as it records a service token.
const PRACTICE_OPERATOR: AuditActor = { kind: "operator", email: null };
const OWNER: AuditActor = { kind: "owner" };
const SYSTEM: AuditActor = { kind: "system" };

/// The API's entry ids: a base-36 millisecond clock, a sequence and a random tail, so ids sort by time and page with
/// the same cursor the API takes.
const AUDIT_ID = /^aud-[0-9a-z]{9}-[0-9a-z]{3}-[0-9a-f]{8}$/;

/// The ids the API gives a worker job's task, which are also all a page's cursor may be.
const WORKER_TASK = /^worker-task-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/// The ids the API mints for routines (`ROUTINE_ID` in apps/api/src/routine-store.ts): `rt-` and an id that sorts by when it was
/// made, with no colon. A test holds this to the API's own text.
const ROUTINE_ID = /^rt-[0-9a-z-]{1,64}$/;

/// The fields a new routine's body may hold besides its tenant (`NEW_ROUTINE_FIELDS` in apps/api/src/routines.ts): a body with any other
/// is refused as `invalid_request`. A test holds this to the API's own list.
const NEW_ROUTINE_FIELDS: readonly string[] = ["name", "action", "trigger", "timeZone", "asksFirst", "member", "draft", "createId"];

function auditId(ms: number, seq: number): string {
  return sortableId("aud", ms, seq);
}

/// A prefix, a base-36 millisecond clock, a sequence and a random tail, so ids sort by time. The meter's call ids
/// (`call-…`) are made the same way.
function sortableId(prefix: string, ms: number, seq: number): string {
  const tail = new Uint8Array(4);
  crypto.getRandomValues(tail);
  const hex = [...tail].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${prefix}-${ms.toString(36).padStart(9, "0")}-${(seq % 46656).toString(36).padStart(3, "0")}-${hex}`;
}

/// A uniformly random code of LINK_CODE_DIGITS digits.
function randomCode(): string {
  const span = 10 ** LINK_CODE_DIGITS;
  const limit = Math.floor(0x1_0000_0000 / span) * span;
  const word = new Uint32Array(1);
  do crypto.getRandomValues(word);
  while (word[0]! >= limit);
  return String(word[0]! % span).padStart(LINK_CODE_DIGITS, "0");
}

async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/// LINE's `x-line-signature`: base64 HMAC-SHA256 of the raw body under the channel secret.
export async function lineSignature(channelSecret: string, rawBody: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(channelSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody)));
  let binary = "";
  for (const byte of mac) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function randomToken(size = 24): string {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/// A credential as the API's vault mints one for an outpost: `mo1_` and 32 random bytes in base64url, which is 43 characters.
function mintCredential(): string {
  return `mo1_${randomToken(32)}`;
}

/// Who may use a sign-in, by the vault's rule: one or more of `SIGN_IN_MEMBERS`, none twice. Null for anything else, a list of the
/// wrong kind included. The members are kept in the order they were sent.
function keptMembers(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > SIGN_IN_MEMBERS.length) return null;
  if (!value.every((member): member is string => typeof member === "string" && SIGN_IN_MEMBERS.includes(member))) return null;
  return new Set(value).size === value.length ? [...value] : null;
}

function seed(at: number): FakeDb {
  const ago = (minutes: number) => new Date(at - minutes * MINUTE_MS).toISOString();
  const later = (minutes: number) => new Date(at + minutes * MINUTE_MS).toISOString();
  const tenant = "shop_northlight";
  const connectionId = "line_northlight";
  const message = (
    id: string,
    minutesAgo: number,
    lineUserId: string,
    text: string,
    displayName?: string,
  ): FakeMessage => {
    const m: FakeMessage = { id, tenant, connectionId, lineUserId, text, receivedAt: ago(minutesAgo) };
    if (displayName) m.displayName = displayName;
    return m;
  };
  const action = (
    id: string,
    messageId: string,
    token: string,
    replyText: string,
    proposedMinutesAgo: number,
    state: ApprovalState,
    outcome: Outcome,
    decidedMinutesAgo?: number,
    shop: string = tenant,
  ): FakeAction => {
    const a: FakeAction = {
      tenant: shop,
      taskId: `task_${shop}`,
      actionId: id,
      messageId,
      replyText,
      state,
      proposedAt: ago(proposedMinutesAgo),
      token,
      // The seeded links stay open for a day from now, so the demo links keep working.
      expiresAt: later(24 * 60),
      outcome,
    };
    if (decidedMinutesAgo !== undefined) {
      a.decidedAt = ago(decidedMinutesAgo);
      if (state === "confirmed") a.dispatchedAt = ago(decidedMinutesAgo);
    }
    return a;
  };

  const messages: FakeMessage[] = [
    message("msg_ploy", 12, "Uploy", "สวัสดีค่ะ จ่ายมัดจำไปตั้งแต่วันพุธ ยังไม่ได้รับไฟล์งานเลยค่ะ", "Ploy"),
    message("msg_arthit", 25, "Uarthit", "ใบแจ้งหนี้โปรเจกต์ NL-2291 ยอดไม่ตรงกับใบเสนอราคาครับ ขอคืนส่วนต่างได้ไหมครับ", "Arthit"),
    message("msg_nok", 48, "Unok", "Hi, project NL-2296 still says in progress. Will the first draft reach me this week?", "Nok"),
    message("msg_tracking", 75, "Uanon", "ขอลิงก์ดูความคืบหน้างานหน่อยค่ะ จ้างทำโลโก้ไป 3 วันแล้ว"),
    message("msg_mai", 300, "Umai", "ได้รับไฟล์แล้วค่ะ สวยมาก ขอบคุณค่ะ", "Mai"),
    message("msg_fah", 420, "Ufah", "ถ้าจ้างทำ 5 โปรเจกต์ ลด 20% ได้ไหมคะ", "Fah"),
    message("msg_joy", 1330, "Ujoy", "สตูดิโอเปิดกี่โมงคะ", "Joy"),
  ];
  const actions: FakeAction[] = [
    action(
      "act_ploy",
      "msg_ploy",
      DEMO_TOKENS.waiting,
      "ขออภัยที่ส่งงานล่าช้านะคะ ตอนนี้ไฟล์พร้อมแล้ว คาดว่าจะส่งให้ภายในวันอังคารค่ะ",
      10,
      "proposed",
      "confirmed",
    ),
    action(
      "act_nok",
      "msg_nok",
      DEMO_TOKENS.failed,
      "Sorry for the wait, Nok. Your files go out tomorrow morning and should reach you by Tuesday.",
      40,
      "proposed",
      "failed",
    ),
    action(
      "act_tracking",
      "msg_tracking",
      DEMO_TOKENS.unknown,
      "ขออภัยที่รอนานนะคะ ทีมส่งงานเมื่อเช้านี้ค่ะ จะส่งลิงก์ความคืบหน้าให้ภายในวันนี้นะคะ",
      70,
      "proposed",
      "unknown",
    ),
    action("act_mai", "msg_mai", DEMO_TOKENS.sent, "ขอบคุณมากนะคะ ดีใจที่ชอบงานนี้ค่ะ", 290, "confirmed", "confirmed", 282),
    action("act_fah", "msg_fah", DEMO_TOKENS.declined, "ได้เลยค่ะ ลด 20% ให้นะคะ", 410, "rejected", "confirmed", 395),
    action("act_joy", "msg_joy", DEMO_TOKENS.expiredRequest, "สตูดิโอเปิดวันอังคารถึงวันอาทิตย์ 10:00 ถึง 19:00 ค่ะ", 1320, "expired", "confirmed"),
  ];

  // The words the owner's page has to hold on a small screen, each in a shop of its own that the console never lists, so
  // the console's counts (seven messages for Northlight Studio) and what a link does for one shop never touch the others. Each is
  // a reply that waits for the owner, as /approve/demo does, and each shop has not given its one-time permission yet.
  // A long Thai message and reply: Thai has no spaces between words, so the page must break it where a reader would.
  const thaiShop = "shop_demo_long_thai";
  const thaiMessage = "demo_msg_long_thai";
  // A long order id and a long link: strings with no place to break, in the customer's message, in the reply and in the
  // customer's name, as LINE names and tracking links often are.
  const linkShop = "shop_demo_long_link";
  const linkMessage = "demo_msg_long_link";
  const orderId = "NL-2291-WEB-20261124-0042-BKK-TH-PRIORITY-EXPRESS-000000123456789";
  const trackingLink =
    "https://tracking.example.com/track?number=TH0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ&lang=th&ref=northlight-invoice-confirmation-2026-11-24";
  const demoShops: FakeShop[] = [
    {
      tenant: thaiShop,
      name: "สตูดิโอออกแบบนอร์ทไลท์และบริการถ่ายภาพแบรนด์ สาขาเชียงใหม่ ถนนนิมมานเหมินท์",
      ownerName: "Fon",
      consent: false,
    },
    { tenant: linkShop, name: "Northlight Design and Brand Photography Studio, Chiang Mai", ownerName: "Fon", consent: false },
  ];
  messages.push(
    {
      id: thaiMessage,
      tenant: thaiShop,
      connectionId: "line_demo",
      lineUserId: "Udemothai",
      displayName: "ศิริพรรณเจริญสุขสวัสดิ์",
      receivedAt: ago(15),
      text:
        "สวัสดีค่ะ ขอโทษที่รบกวนนะคะ ดิฉันจ้างทำชุดโลโก้และป้ายแบรนด์สำหรับคาเฟ่ของดิฉันไว้ 3 แบบตั้งแต่วันพุธที่ผ่านมา " +
        "(โปรเจกต์ NL-2291) ตอนนี้ผ่านมา 5 วันแล้วแต่ยังไม่ได้รับไฟล์เลยค่ะ ในระบบขึ้นว่ากำลังออกแบบ " +
        "แต่ต้องใช้งานนี้ในงานเปิดคาเฟ่วันเสาร์นี้ ไม่ทราบว่าจะทันไหมคะ\n\n" +
        "รบกวนช่วยตรวจสอบและแจ้งกำหนดส่งงานให้ด้วยนะคะ ถ้าไม่ทันดิฉันขอยกเลิกและขอเงินมัดจำคืนทั้งหมดค่ะ เบอร์ติดต่อ 081-234-5678 ขอบคุณมากค่ะ",
    },
    {
      id: linkMessage,
      tenant: linkShop,
      connectionId: "line_demo",
      lineUserId: "Udemolink",
      displayName: "Khun_Wichai_Chaiyaphum_01",
      receivedAt: ago(20),
      text:
        `โปรเจกต์ ${orderId} ยังไม่ได้รับไฟล์เลยค่ะ ลองเช็คตามลิงก์นี้แล้วขึ้นว่าไม่พบข้อมูล ${trackingLink.replace("number=", "order=")}`,
    },
  );
  actions.push(
    action(
      "act_demo_long_thai",
      thaiMessage,
      DEMO_TOKENS.longThai,
      "สวัสดีค่ะ คุณศิริพรรณ ขออภัยอย่างยิ่งที่ทำให้ต้องรอนานนะคะ ทางสตูดิโอตรวจสอบโปรเจกต์ NL-2291 แล้ว " +
        "ไฟล์งานผ่านการตรวจขั้นสุดท้ายเมื่อเช้านี้และกำลังเตรียมส่ง คาดว่าจะถึงมือคุณภายในวันศุกร์ ก่อนงานวันเสาร์แน่นอนค่ะ\n\n" +
        "ทางสตูดิโอจะส่งไฟล์ให้ทาง LINE ภายในวันนี้ และถ้าถึงเช้าวันเสาร์แล้วยังไม่ได้รับไฟล์ รบกวนแจ้งทางสตูดิโอได้ทันที " +
        "ทางสตูดิโอจะส่งไฟล์ฉบับด่วนให้ฟรีค่ะ ขอบคุณที่รอและขออภัยอีกครั้งนะคะ",
      14,
      "proposed",
      "confirmed",
      undefined,
      thaiShop,
    ),
    action(
      "act_demo_long_link",
      linkMessage,
      DEMO_TOKENS.longLink,
      `ขอบคุณที่แจ้งค่ะ ลองติดตามความคืบหน้าของโปรเจกต์ ${orderId} ได้ที่ลิงก์นี้นะคะ ${trackingLink} ` +
        "ถ้ายังไม่พบข้อมูล ทางสตูดิโอจะตรวจสอบกับทีมให้อีกครั้งค่ะ",
      19,
      "proposed",
      "confirmed",
      undefined,
      linkShop,
    ),
  );
  for (const a of actions) {
    const m = messages.find((x) => x.id === a.messageId);
    if (m) m.replyActionId = a.actionId;
  }
  // Fon's cards on LINE, one in each state: Ploy's arrived; Nok's was refused and Anon's went unanswered, so the
  // console offers to send both again; the decided replies' cards arrived when they were proposed.
  const sentCard = (minutesAgo: number): OwnerCard => ({ state: "sent", attempts: 1, lastTriedAt: ago(minutesAgo),
    sentAt: ago(minutesAgo) });
  const cards: Record<string, OwnerCard> = {
    act_ploy: sentCard(10),
    act_nok: { state: "failed", attempts: 1, lastTriedAt: ago(40), reason: "provider_429" },
    act_tracking: { state: "unknown", attempts: 1, lastTriedAt: ago(70), reason: "provider_unreachable" },
    act_mai: sentCard(290),
    act_fah: sentCard(410),
    act_joy: sentCard(1320),
  };
  for (const a of actions) {
    const card = cards[a.actionId];
    if (card) a.ownerCard = card;
  }

  // The deletion page's demo links, each about its own copy of Noi Photography, a shop that is not on the console's
  // list. Each copy has the deletion record its state needs, so answering one never changes another. One is about a shop
  // with a long Thai name and counts in the millions, which the page has to fit on a small screen at a larger text size.
  const goes: DeletionGoes = { messages: 12, replies: 9, payments: 3, lineConnected: true };
  const longName = "สตูดิโอปั้นดินและเวิร์กช็อปงานฝีมือของคุณยายสมศรี สาขาเชียงใหม่ ถนนนิมมานเหมินท์ ซอย 9";
  const bigGoes: DeletionGoes = { messages: 1_234_567, replies: 98_765, payments: 4_321, lineConnected: true };
  const demo = (
    key: keyof typeof DEMO_DELETION_TOKENS,
    state: Pick<FakeConfirmation, "status" | "approved" | "decidedAt">,
    deletedAt?: string,
    shop: { name: string; goes: DeletionGoes } = { name: "Noi Photography", goes },
  ) => {
    const tenant = `shop_khaosoi_${key}`;
    const confirmation: FakeConfirmation = {
      id: `del_${key}`,
      tenant,
      token: DEMO_DELETION_TOKENS[key],
      shopName: shop.name,
      goes: shop.goes,
      expiresAt: later(60),
      requestedBy: "owner",
      lifetimeHours: 1,
      ...state,
    };
    const record: FakeDeletionRecord = {
      tenant,
      name: shop.name,
      requestedAt: ago(30),
      deletedBy: null,
      confirmationId: confirmation.id,
      ...(deletedAt ? { deletedAt } : {}),
    };
    return { confirmation, record };
  };
  const demos = [
    demo("waiting", { status: "pending" }),
    demo("deleting", { status: "decided", approved: true, decidedAt: ago(20) }),
    demo("deleted", { status: "decided", approved: true, decidedAt: ago(20) }, ago(20)),
    demo("kept", { status: "decided", approved: false, decidedAt: ago(20) }),
    demo("unanswered", { status: "withdrawn" }),
    demo("longName", { status: "pending" }, undefined, { name: longName, goes: bigGoes }),
  ];

  return {
    version: 15,
    seq: 100,
    demoShops,
    shops: [
      // Connected 13 days ago, so today is day 14 of its trial, and Fon's answers this morning make it active. Fon's
      // LINE was linked to Manut AI's account three days ago.
      {
        tenant,
        name: "Northlight Studio",
        ownerName: "Fon",
        lineConnectionId: connectionId,
        consent: false,
        trialStartedAt: ago(13 * 24 * 60),
        ownerLineUserId: "Ufonpractice",
        ownerLinkedAt: ago(3 * 24 * 60),
      },
      { tenant: "shop_sabaitea", name: "Willow Tutoring", ownerName: "Dao", consent: false },
    ],
    connections: [
      {
        connectionId,
        tenant,
        channelId: "2001234567",
        botUserId: "Unorthlightbot",
        channelSecret: PRACTICE_CHANNEL_SECRET,
      },
    ],
    messages,
    actions,
    payments: [
      {
        id: "pay_2288",
        tenant,
        orderRef: "NL-2288",
        amountSatang: 45000,
        promptPayId: "0812345678",
        confirmedAt: ago(1500),
      },
      {
        id: "pay_2301",
        tenant,
        orderRef: "NL-2301",
        amountSatang: 129000,
        promptPayId: "0812345678",
        slipNote: "Slip time 14:02, seen in the workspace's bank app",
        confirmedAt: ago(120),
      },
    ],
    subscriptionPayments: [],
    deletions: demos.map((entry) => entry.record),
    confirmations: demos.map((entry) => entry.confirmation),
    expiredTokens: [DEMO_TOKENS.expiredLink, DEMO_DELETION_TOKENS.expiredLink],
    audit: sampleAudit(at, tenant, connectionId),
    memory: { [tenant]: sampleMemory(at) },
    people: { [tenant]: samplePeople(at, tenant) },
    ownerCodes: sampleOwnerCodes(),
    model: seedModel(at, tenant),
    workers: sampleWorkers(at, tenant),
    vault: { [tenant]: sampleVault(at) },
    routines: { [tenant]: sampleRoutines(at) },
    ownerLineAccount: {
      channelId: "2009876543",
      botUserId: "Umanutpractice",
      basicId: "@manutai",
      webhookUrl: `${FAKE_API_ORIGIN}/v1/inbound/owner-line`,
      connectedAt: ago(7 * 24 * 60),
      channelSecret: PRACTICE_OWNER_LINE_SECRET,
    },
    linkCodes: [],
    guesses: [],
  };
}

/// Northlight Studio's model spend as the meter would have kept it: 50 calls spread across the Bangkok month `at` falls in, ฿186.00
/// in all, against the ฿300 cap an operator set five days ago, and one more call still in progress. Each kind of call is
/// priced at ฿35 a dollar by docs/model-gateway.md's table and rounded up once per call: a Sonnet 5.5 reply of 2,800
/// tokens in and 560 out is 39,200 millisatang. Spreading the calls from the month's first moment to `at` keeps them in
/// the current month whatever day the practice world is made.
function seedModel(at: number, tenant: string): FakeModel {
  const monthStart = Date.parse(`${monthOf(at)}-01T00:00:00+07:00`);
  // Per kind: model, tokens in, tokens out, millisatang each, how many, and how it ended.
  const kinds: [string, number, number, number, number, string][] = [
    ["claude-opus-5-5", 52_000, 5_200, 1_092_000, 6, "ok"], // the week's plan
    ["claude-opus-5-5", 31_000, 2_900, 637_000, 12, "ok"], // the research behind a reply
    ["claude-opus-5-5", 18_000, 1_200, 336_000, 11, "ok"], // an order looked up
    ["claude-sonnet-5-5", 2_800, 560, 39_200, 18, "ok"], // a reply drafted
    ["claude-haiku-5-5", 1_400, 250, 928, 2, "ok"], // a message sorted
    ["claude-haiku-5-5", 0, 0, 0, 1, "failed"], // the provider failed, so nothing was charged
  ];
  const rows = kinds.flatMap(([model, inputTokens, outputTokens, millisatang, count, outcome]) =>
    Array.from({ length: count }, () => ({ model, inputTokens, outputTokens, millisatang, outcome })));
  // A fixed shuffle mixes the kinds without a random number: 31 and 50 share no factor, so it visits every row once.
  const calls = rows.map((_, i) => {
    const row = rows[(i * 31) % rows.length]!;
    const when = monthStart + Math.floor(((at - monthStart) * (i + 1)) / (rows.length + 1));
    return {
      tenant,
      id: sortableId("call", when, i),
      at: new Date(when).toISOString(),
      model: row.model,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      millisatang: row.millisatang,
      satang: ceilSatang(row.millisatang),
      outcome: row.outcome,
    };
  });
  // A Sonnet reply asked for a minute ago: its worst case is held, 3,400 tokens in and 1,000 out at the table's price.
  const heldAt = at - MINUTE_MS;
  return {
    overrides: [{ tenant, capSatang: 30_000, setAt: new Date(at - 5 * DAY_MS).toISOString(), setBy: "ops@manut.test" }],
    calls,
    holds: [{
      tenant,
      callId: sortableId("call", heldAt, rows.length),
      model: "claude-sonnet-5-5",
      worstMillisatang: 58_800,
      at: new Date(heldAt).toISOString(),
      expiresAt: new Date(heldAt + 15 * MINUTE_MS).toISOString(),
    }],
  };
}

/// Northlight Studio's audit log as its sample world would have written it, oldest first, and Willow Tutoring's one entry. The
/// times match the sample's own: the shop and its LINE account 13 days ago, then each payment, reply and decision.
function sampleAudit(at: number, tenant: string, connectionId: string): FakeAuditEntry[] {
  const operator: AuditActor = { kind: "operator", email: null };
  // The operator who set Northlight Studio's cap was signed in through Access, so the log names them.
  const named: AuditActor = { kind: "operator", email: "ops@manut.test" };
  const owner: AuditActor = { kind: "owner" };
  const system: AuditActor = { kind: "system" };
  const taskId = `task_${tenant}`;
  let seq = 0;
  const entry = (shop: string, minutesAgo: number, actor: AuditActor, action: string, subject: Record<string, string>,
    outcome = "ok", amountSatang?: number, reason?: string): FakeAuditEntry => {
    const ms = at - minutesAgo * MINUTE_MS;
    seq += 1;
    return { tenant: shop, id: auditId(ms, seq), at: new Date(ms).toISOString(), actor, action, subject, outcome,
      ...(reason !== undefined ? { reason } : {}), ...(amountSatang !== undefined ? { amountSatang } : {}) };
  };
  const helper: AuditActor = { kind: "helper", id: "helper-mint" };
  const fon: AuditActor = { kind: "owner", id: SAMPLE_OWNER_ACCOUNT };
  const reply = (actionId: string, messageId: string) => ({ taskId, actionId, messageId });
  const decided = (actionId: string) => ({ taskId, actionId });
  const earlier = [
    entry(tenant, 13 * 24 * 60 + 30, operator, "shop.created", {}),
    entry(tenant, 13 * 24 * 60, operator, "line.connected", { connectionId }),
    entry(tenant, 5 * 24 * 60, named, "model.cap_set", {}, "ok", 30000),
    entry("shop_sabaitea", 2 * 24 * 60, operator, "shop.created", {}),
    // What the team learned about the shop, by the ids of the facts in `sampleMemory`.
    entry(tenant, 12 * 24 * 60, operator, "memory.remembered", { factId: "f1" }),
    entry(tenant, 11 * 24 * 60, system, "memory.proposed", { factId: "f2" }),
    entry(tenant, 6 * 24 * 60, system, "memory.proposed", { factId: "f3" }),
    entry(tenant, 3 * 24 * 60, system, "memory.proposed", { factId: "f4" }),
    entry(tenant, 2 * 24 * 60, system, "memory.proposed", { factId: "f5" }),
    entry(tenant, 1500, operator, "payment.recorded", { paymentId: "pay_2288" }, "ok", 45000),
    entry(tenant, 1320, operator, "reply.proposed", reply("act_joy", "msg_joy")),
    entry(tenant, 410, operator, "reply.proposed", reply("act_fah", "msg_fah")),
    entry(tenant, 395, owner, "reply.decided", decided("act_fah"), "declined"),
    entry(tenant, 290, operator, "reply.proposed", reply("act_mai", "msg_mai")),
    entry(tenant, 282, owner, "reply.decided", decided("act_mai"), "approved"),
    entry(tenant, 282, system, "dispatch.started", decided("act_mai")),
    entry(tenant, 282, system, "dispatch.settled", decided("act_mai"), "confirmed"),
    entry(tenant, 120, operator, "payment.recorded", { paymentId: "pay_2301" }, "ok", 129000),
    entry(tenant, 90, system, "memory.proposed", { factId: "f6" }, "awaiting_owner"),
    entry(tenant, 50, system, "memory.proposed", { factId: "f7" }, "awaiting_owner"),
    // What the people of `samplePeople` did, by ids only: Mint invited and joined ten days ago, opened the shop on a second
    // device, was set to cover yesterday, passed a note on this morning, and Beam was invited two hours ago.
    entry(tenant, 10 * 24 * 60, operator, "invite.created", { inviteId: "inv-mint" }),
    entry(tenant, 10 * 24 * 60 - 5, helper, "helper.joined", { inviteId: "inv-mint", helperId: "helper-mint" }),
    entry(tenant, 2 * 24 * 60, helper, "helper.session_opened", { helperId: "helper-mint" }),
    entry(tenant, 24 * 60, operator, "away.set", { helperId: "helper-mint" }),
    entry(tenant, 180, helper, "request.passed_on", { requestId: "req_refund", taskId }),
    entry(tenant, 120, operator, "invite.created", { inviteId: "inv-beam" }),
    // What the owner's account of `samplePeople` did, by the link's id only: the operator linked it eleven days ago, and the
    // owner's app opened the shop on two devices.
    entry(tenant, 11 * 24 * 60, operator, "owner.linked", { ownerAccountId: SAMPLE_OWNER_ACCOUNT }),
    entry(tenant, 11 * 24 * 60 - 4, fon, "owner.session_opened", { ownerAccountId: SAMPLE_OWNER_ACCOUNT }),
    entry(tenant, 3 * 24 * 60, fon, "owner.session_opened", { ownerAccountId: SAMPLE_OWNER_ACCOUNT }),
    // Fon's LINE linked to Manut AI's practice account three days ago, on a code an operator got ten minutes before. Neither
    // names the code nor who Fon is on LINE.
    entry(tenant, 3 * 24 * 60 + 10, operator, "owner_line.code_issued", {}),
    entry(tenant, 3 * 24 * 60, owner, "owner_line.linked", {}),
    entry(tenant, 70, operator, "reply.proposed", reply("act_tracking", "msg_tracking")),
    entry(tenant, 40, operator, "reply.proposed", reply("act_nok", "msg_nok")),
    entry(tenant, 10, operator, "reply.proposed", reply("act_ploy", "msg_ploy")),
  ];

  // What this week's API added, so every word for it can be seen without an API. Who acts in it: Fon from her linked account and,
  // for two changes, from the shop's own session; Mint on devices that came and went; Ice, a helper Fon has since removed; an
  // outpost on each machine; and a worker's attempt for each job. The ids are the ones `samplePeople` and the sample vault name.
  const ownSession: AuditActor = { kind: "owner", id: "owner-session" };
  const ice: AuditActor = { kind: "helper", id: "helper-ice" };
  const mac: AuditActor = { kind: "outpost", id: SAMPLE_MAC_OUTPOST };
  const worker = (n: number): AuditActor => ({ kind: "worker", attemptId: sampleUuid(n) });
  const said = (minutesAgo: number, actor: AuditActor, action: string, subject: Record<string, string>, outcome = "ok",
    reason?: string) => entry(tenant, minutesAgo, actor, action, subject, outcome, undefined, reason);
  const day = 24 * 60;

  // The owner's own changes (docs/several-shops.md, slice 4), beside an operator's, and the devices they sign in on.
  const ownerChanges = [
    // Fon invited Tum from her own app and cancelled the invite three minutes later.
    said(9 * day, fon, "invite.created", { inviteId: "inv-tum" }),
    said(9 * day - 3, fon, "invite.revoked", { inviteId: "inv-tum" }),
    // An operator invited Ice on Fon's word. Ice joined half an hour later and was set to cover from the shop's own session six
    // days ago; Fon ended that cover and then removed Ice five days ago.
    said(8 * day, named, "invite.created", { inviteId: "inv-ice" }),
    said(8 * day - 30, ice, "helper.joined", { inviteId: "inv-ice", helperId: "helper-ice" }),
    said(6 * day, ownSession, "away.set", { helperId: "helper-ice" }),
    said(5 * day + 60, fon, "away.cleared", { helperId: "helper-ice" }),
    said(5 * day, fon, "helper.removed", { helperId: "helper-ice" }),
    // Fon allowed cloud work from her app twelve days ago and the shop's own session withdrew it two days ago: it is off now.
    said(12 * day - 20, fon, "consent.given", {}),
    said(2 * day + 30, ownSession, "consent.withdrawn", {}),
    // A device of Mint's and one of Fon's each signed in and out again; the devices still open are the ones `samplePeople` counts.
    said(4 * day, helper, "helper.session_opened", { helperId: "helper-mint" }),
    said(4 * day - 20, helper, "helper.session_ended", { helperId: "helper-mint" }),
    said(6 * day + 90, fon, "owner.session_opened", { ownerAccountId: SAMPLE_OWNER_ACCOUNT }),
    said(6 * day, fon, "owner.session_ended", { ownerAccountId: SAMPLE_OWNER_ACCOUNT }),
  ];

  // Browser control: the vault's sign-in, an operator's cloud outpost, Fon registering her own Mac and then renaming it, an old Mac
  // removed, the vault sealed again after a key rotation, and one sign-in's story: the site refused the saved password, the worker
  // said so, and Fon typed a new one.
  const signIn = SAMPLE_SIGN_IN;
  const grant = { taskId: "task_signin", attemptId: sampleUuid(7), signInId: signIn, grantId: "grant_1" };
  const signInStep = { stepId: "step_signin", outpostId: SAMPLE_MAC_OUTPOST, ...grant };
  const browserControl = [
    said(9 * day - 10, named, "signin.created", { signInId: signIn }),
    said(9 * day - 20, named, "outpost.registered", { outpostId: SAMPLE_CLOUD_OUTPOST }),
    said(2 * day - 40, fon, "outpost.registered", { outpostId: SAMPLE_MAC_OUTPOST }),
    // From Customize > Connections, Fon renamed her Mac's outpost; the log keeps its id, never the name she typed. An old Mac the
    // shop's own session registered eight days ago was removed from there yesterday.
    said(2 * day - 45, fon, "outpost.renamed", { outpostId: SAMPLE_MAC_OUTPOST }),
    said(8 * day, ownSession, "outpost.registered", { outpostId: SAMPLE_OLD_OUTPOST }),
    said(day + 50, ownSession, "outpost.removed", { outpostId: SAMPLE_OLD_OUTPOST }),
    said(day + 40, named, "vault.resealed", {}),
    said(1100, worker(7), "signin.requested", { ...grant, outpostId: SAMPLE_MAC_OUTPOST }),
    said(1099.5, worker(7), "browser_step.queued", signInStep),
    said(1099, mac, "browser_step.fetched", signInStep),
    said(1098.8, mac, "signin.redeemed", { ...grant, outpostId: SAMPLE_MAC_OUTPOST }),
    said(1098.5, mac, "browser_step.reported", signInStep, "failed", "sign_in_refused"),
    said(1098, worker(7), "signin.broken", { taskId: grant.taskId, attemptId: grant.attemptId, signInId: signIn }),
    // Fon typed the new password herself, from Customize > Connections.
    said(1050, fon, "signin.password_replaced", { signInId: signIn }),
  ];

  // The second sign-in of `sampleVault`, a carrier's portal Fon added from her Connections three days ago. Two days ago a worker asked
  // to sign in, the older Mac (since removed, and so not in the vault) typed the saved password, the site refused it, and the worker
  // said so. Nobody has typed a new one, so the sign-in is still broken. It is older than the first sign-in's story, so that one is
  // still the newest in the log.
  const oldMac: AuditActor = { kind: "outpost", id: SAMPLE_OLD_OUTPOST };
  const carrier = SAMPLE_CARRIER_SIGN_IN;
  const carrierGrant = { taskId: "task_carrier", attemptId: sampleUuid(8), signInId: carrier, grantId: "grant_2" };
  const carrierStep = { stepId: "step_carrier", outpostId: SAMPLE_OLD_OUTPOST, ...carrierGrant };
  const carrierStory = [
    said(3 * day, fon, "signin.created", { signInId: carrier }),
    said(2 * day, worker(8), "signin.requested", { ...carrierGrant, outpostId: SAMPLE_OLD_OUTPOST }),
    said(2 * day - 0.5, worker(8), "browser_step.queued", carrierStep),
    said(2 * day - 1, oldMac, "browser_step.fetched", carrierStep),
    said(2 * day - 1.2, oldMac, "signin.redeemed", { ...carrierGrant, outpostId: SAMPLE_OLD_OUTPOST }),
    said(2 * day - 1.5, oldMac, "browser_step.reported", carrierStep, "failed", "sign_in_refused"),
    said(2 * day - 2, worker(8), "signin.broken", { taskId: carrierGrant.taskId, attemptId: carrierGrant.attemptId, signInId: carrier }),
  ];

  // Browser writes (docs/pilot-api.md, "Submitting through a browser"), each told as the API writes it: the worker's ask, the
  // decision, the step queued, the write begun as the outpost takes it, and how it settled. Each ends its own way.
  const writeStory = (n: number, minutesAgo: number, decider: AuditActor,
    ending: { fetched: "ok" | "payload_changed"; report?: string; settled?: string }) => {
    const ids = { taskId: `task_write_${n}`, attemptId: sampleUuid(n), signInId: signIn };
    const request = { requestId: `req_form_${n}`, actionId: `req_form_${n}` };
    const step = { stepId: `step_form_${n}`, outpostId: SAMPLE_MAC_OUTPOST, ...ids, ...request };
    const write = { taskId: ids.taskId, actionId: request.actionId };
    const told = [
      said(minutesAgo, worker(n), "approval.requested", { ...ids, ...request }),
      said(minutesAgo - 2, decider, "approval.decided", { taskId: ids.taskId, attemptId: ids.attemptId, ...request }, "approved"),
      said(minutesAgo - 2.5, worker(n), "browser_step.queued", step),
      said(minutesAgo - 3, system, "dispatch.started", write),
    ];
    if (ending.fetched === "ok") {
      told.push(said(minutesAgo - 3.1, mac, "browser_step.fetched", step),
        said(minutesAgo - 3.5, mac, "browser_step.reported", step, "failed", ending.report),
        said(minutesAgo - 3.6, system, "dispatch.settled", write, ending.settled));
    } else {
      // The begin gate found the approved write no longer matched what would be submitted: the write failed, and the outpost
      // was refused the step.
      told.push(said(minutesAgo - 3.05, system, "dispatch.settled", write, "failed"),
        said(minutesAgo - 3.1, mac, "browser_step.fetched", step, "refused", "payload_changed"));
    }
    return told;
  };
  const writes = [
    // The site refused the form and kept it, so nothing changed.
    ...writeStory(1, 400, fon, { fetched: "ok", report: "submit_refused", settled: "failed" }),
    // A reply may be approved by a helper; the outpost did not run the step at all.
    ...writeStory(2, 330, helper, { fetched: "ok", report: "not_run", settled: "failed" }),
    // The step took too long, so nobody can say the site did not take it.
    ...writeStory(3, 200, fon, { fetched: "ok", report: "timed_out", settled: "unknown" }),
    // What was approved no longer matched what would have been submitted.
    ...writeStory(4, 150, fon, { fetched: "payload_changed" }),
    // Asks that opened no request: it was another member's job, and a job in practice mode keeps a draft.
    said(180, worker(5), "approval.requested", { taskId: "task_write_5", attemptId: sampleUuid(5), signInId: signIn }, "refused",
      "not_my_job"),
    said(100, worker(6), "approval.requested", { taskId: "task_write_6", attemptId: sampleUuid(6), signInId: signIn }, "skipped",
      "draft_only"),
  ];

  return [...earlier, ...ownerChanges, ...browserControl, ...carrierStory, ...writes];
}

/// Ids the API makes as UUIDs, written so that their first eight characters, which the console shows, tell one from another.
const sampleUuid = (n: number) => `${(0x6f9d1f00 + n).toString(16)}-9a7e-4a53-9a0b-2f5c1d1f7c11`;
/// The outposts of Northlight Studio's sample vault: Fon's own Mac, registered from her desktop app, and a cloud outpost an operator made.
const SAMPLE_MAC_OUTPOST = "b4c8d1e2-5f60-4a71-8b92-0c3d4e5f6a7b";
const SAMPLE_CLOUD_OUTPOST = "c0a1d2e3-7a81-4b92-9c03-1d2e3f4a5b6c";
/// An older Mac of Fon's, registered from the shop's own session and since removed.
const SAMPLE_OLD_OUTPOST = "d3e4f5a6-8b92-4c03-8d14-2e3f4a5b6c7d";
/// The first site sign-in in the sample vault, whose members' forms the sample writes submit.
const SAMPLE_SIGN_IN = "5d0e7c3a-2b41-4f6e-9a1d-7e8f9a0b1c2d";
/// The second: a carrier's portal Fon added, whose password the site refused and which nobody has mended.
const SAMPLE_CARRIER_SIGN_IN = "8a1b4c6d-3e52-4f70-b8c9-0d1e2f3a4b5c";

/// Northlight Studio's vault as its sample world would have kept it, by the ids `sampleAudit` tells the story of. Project board broke
/// about eighteen hours ago, the worker said so, and Fon typed a new password, so it works again. A carrier's portal Fon added three days ago
/// broke two days ago, and nobody has typed it a new password, so it is still broken. Fon's Mac is awake and beats, so it reads
/// online; the cloud outpost an operator made has never beaten. An older Mac of Fon's was removed, so it is no longer here. The
/// sample's sign-ins are oldest first, as the API lists them, and say no more of a password than that it is set, and when.
function sampleVault(at: number): FakeVault {
  const ago = (minutes: number) => new Date(at - minutes * MINUTE_MS).toISOString();
  const day = 24 * 60;
  return {
    signIns: [
      {
        id: SAMPLE_SIGN_IN,
        site: "Project board",
        origins: ["https://board.example"],
        username: "northlight",
        members: ["nam", "pim"],
        state: "working",
        passwordSet: true,
        passwordSetAt: ago(1050),
        brokenAt: null,
        brokenBy: null,
        lastUsedAt: ago(1098.8),
        lastUsedBy: "nam",
        createdAt: ago(9 * day - 10),
      },
      {
        id: SAMPLE_CARRIER_SIGN_IN,
        site: "Accounting portal",
        origins: ["https://books.example"],
        username: "northlight",
        members: ["nam"],
        state: "broken",
        passwordSet: true,
        passwordSetAt: ago(3 * day),
        brokenAt: ago(2 * day - 2),
        brokenBy: "nam",
        lastUsedAt: ago(2 * day - 1.2),
        lastUsedBy: "nam",
        createdAt: ago(3 * day),
      },
    ],
    outposts: [
      { id: SAMPLE_CLOUD_OUTPOST, name: "Cloud outpost", kind: "cloud", lastHeartbeatAt: null, createdAt: ago(9 * day - 20) },
      // Registered by Fon's desktop app as "This Mac" and renamed by her, which `sampleAudit` says. It beats while the page is open.
      { id: SAMPLE_MAC_OUTPOST, name: "Fon's MacBook", kind: "this_mac", lastHeartbeatAt: ago(0), createdAt: ago(2 * day - 40),
        beats: true },
    ],
  };
}

/// The members of a shop's team that run as workers, as the API names them.
function isWorkerMember(value: string): value is WorkerMember {
  return value === "nam" || value === "pim" || value === "ton";
}

/// The team as the API answers it: every worker is on until a shop template says which are.
function teamView(team: FakeTeam): Team {
  return { paused: team.paused, since: team.since, members: team.members ? [...team.members] : ["nam", "pim", "ton"] };
}

/// A routine's newest run: the runs are kept oldest first, and the instants are the API's, all written the same way.
function lastRunOf(runs: readonly RoutineRun[], routineId: string): RoutineRun | null {
  return runs.reduce<RoutineRun | null>(
    (newest, run) => (run.routineId === routineId && (newest === null || run.instant > newest.instant) ? run : newest), null);
}

/// A routine as a list shows it, by the API's own rule (`routineView`, apps/api/src/routine-setup.ts): its trigger in words and its
/// next run are `@manut/routine-rules`', and there is no next run while the routine, the whole team or its member is off.
function routineView(routine: FakeRoutine, team: FakeTeam, lastRun: RoutineRun | null, nowMs: number): Routine {
  const rules: RuleRoutine = { id: routine.id, name: routine.name, action: routine.action, timeZone: routine.timeZone,
    trigger: routine.trigger, asksFirst: routine.asksFirst };
  const runs = !routine.paused && !team.paused && (team.members === null || team.members.includes(routine.member));
  const next = runs ? nextRun(rules, nowMs) : null;
  return {
    ...routine,
    when: describeTrigger(rules),
    next: next === null ? null : new Date(next).toISOString(),
    ...(routine.trigger.kind === "stockBelow" ? { waitsFor: "stock_feed" as const } : {}),
    lastRun,
  };
}

/// What each shop template's routines are made of, in the template's own order: the kind of work and the member whose job it is,
/// as the API works them out from the template's kinds and words (`ACTION_OF` and `memberOf` in apps/api/src/routine-setup.ts), and
/// the trigger its words say (`triggerOf` there). The words themselves are in `SHOP_TEMPLATES`; a test holds both to the
/// `@manut/shop-templates` package and to that code.
const TEMPLATE_ROUTINES: Readonly<Record<string, readonly { action: RoutineAction; trigger: RoutineTrigger; member: WorkerMember }[]>> = {
  handmade: [
    { action: "brief", trigger: { kind: "daily", at: "08:00" }, member: "ton" },
    { action: "brief", trigger: { kind: "weekly", weekdays: [1], at: "08:00" }, member: "ton" },
    { action: "draft", trigger: { kind: "stockBelow", threshold: 5 }, member: "ton" },
    { action: "send", trigger: { kind: "monthly", day: "last", at: "18:00" }, member: "ton" },
  ],
  fashion: [
    { action: "brief", trigger: { kind: "daily", at: "08:00" }, member: "ton" },
    { action: "draft", trigger: { kind: "weekly", weekdays: [5], at: "10:00" }, member: "pim" },
    { action: "draft", trigger: { kind: "stockBelow", threshold: 3 }, member: "ton" },
    { action: "send", trigger: { kind: "monthly", day: "last", at: "18:00" }, member: "ton" },
  ],
  food: [
    { action: "brief", trigger: { kind: "daily", at: "08:00" }, member: "ton" },
    { action: "brief", trigger: { kind: "daily", at: "09:00" }, member: "ton" },
    { action: "brief", trigger: { kind: "daily", at: "15:00" }, member: "ton" },
    { action: "send", trigger: { kind: "monthly", day: "last", at: "18:00" }, member: "ton" },
  ],
};

/// A new shop's setup from a template: the members it turns on, and its routines, each paused until the owner turns it on so that
/// nothing runs by surprise, naming the template. Each has an id that sorts by when it was made.
function templateRoutines(templateId: string, nowMs: number): { members: WorkerMember[]; routines: FakeRoutine[] } {
  const template = SHOP_TEMPLATES.find((candidate) => candidate.id === templateId)!;
  const setups = TEMPLATE_ROUTINES[templateId]!;
  return {
    members: template.team.filter(isWorkerMember),
    routines: template.routines.map((words, index) => {
      const setup = setups[index]!;
      return { id: sortableId("rt", nowMs, index), name: words.does, action: setup.action, trigger: setup.trigger,
        timeZone: "Asia/Bangkok", asksFirst: words.asksFirst, member: setup.member, paused: true, template: templateId,
        createdAt: new Date(nowMs).toISOString() };
    }),
  };
}

/// The shop's zone is Bangkok, which has no daylight saving, so its offset from UTC never changes.
const SHOP_OFFSET_MS = 7 * 60 * MINUTE_MS;

/// The latest start of a routine's clock at or before `now`, as the API's claim would have recorded the run meant for it: the scan
/// `nextRun` makes, backwards, a day at a time on the shop's calendar. A window and a stock routine have no set time to place.
function previousStart(trigger: RoutineTrigger, nowMs: number): number {
  if (trigger.kind === "window" || trigger.kind === "stockBelow") throw new Error("a routine with no set time has no start to place");
  const [hours, minutes] = trigger.at.split(":").map(Number) as [number, number];
  const local = nowMs + SHOP_OFFSET_MS;
  for (let back = 0; back < 400; back++) {
    const day = new Date(local - back * DAY_MS);
    const [year, month, date] = [day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()] as const;
    const fits = trigger.kind === "daily" || (trigger.kind === "weekly" && trigger.weekdays.includes(day.getUTCDay())) ||
      (trigger.kind === "monthly" && date === (trigger.day === "last" ? new Date(Date.UTC(year, month + 1, 0)).getUTCDate() : trigger.day));
    const start = Date.UTC(year, month, date, hours, minutes) - SHOP_OFFSET_MS;
    if (fits && start <= nowMs) return start;
  }
  throw new Error("the sample routine never started");
}

/// Northlight Studio's routines as its sample world would have kept them, in the order they were made, and the newest run of each, which
/// together show every way a run can stand in the list: a brief that was done, a brief that failed because the books could not be
/// read, the Friday post paused (so its run was skipped and says why), a reply routine with no customer waiting, the month's books
/// that missed because their alarm came late, and a stock routine that has not run since there is no stock feed to wake it. The
/// team is on. Each run was meant for the latest start of its routine's clock and written two minutes later, as the API writes one;
/// the done and the failed run name the sample jobs (`sampleWorkers`) whose drafts and reason they report.
function sampleRoutines(at: number): FakeRoutines {
  const ago = (minutes: number) => new Date(at - minutes * MINUTE_MS).toISOString();
  const day = 24 * 60;
  const made = (id: string, minutesAgo: number, routine: Omit<FakeRoutine, "id" | "timeZone" | "createdAt">): FakeRoutine =>
    ({ id, timeZone: "Asia/Bangkok", createdAt: ago(minutesAgo), ...routine });
  const morning = made("rt-sample-morning-brief", 13 * day, { name: "Morning brief", action: "brief",
    trigger: { kind: "daily", at: "08:00" }, asksFirst: false, member: "ton", paused: false });
  const growth = made("rt-sample-growth-brief", 13 * day - 5, { name: "Weekly growth brief", action: "brief",
    trigger: { kind: "weekly", weekdays: [1], at: "08:00" }, asksFirst: false, member: "ton", paused: false });
  const replies = made("rt-sample-answer-messages", 13 * day - 10, { name: "Answer new customer messages", action: "reply",
    trigger: { kind: "daily", at: "12:00" }, asksFirst: true, member: "nam", paused: false });
  const post = made("rt-sample-friday-post", 9 * day, { name: "Draft the Friday post", action: "draft",
    trigger: { kind: "weekly", weekdays: [5], at: "10:00" }, asksFirst: true, member: "pim", paused: true });
  const books = made("rt-sample-month-books", 9 * day - 5, { name: "Month-end books", action: "send",
    trigger: { kind: "monthly", day: "last", at: "18:00" }, asksFirst: true, member: "ton", paused: false });
  const stock = made("rt-sample-low-stock", 2 * day, { name: "Tell me when supplies run low", action: "draft",
    trigger: { kind: "stockBelow", threshold: 5 }, asksFirst: false, member: "ton", paused: false });
  const run = (routine: FakeRoutine, status: RoutineRun["status"], rest: { reason?: string; taskId?: string } = {}): RoutineRun => {
    const instant = previousStart(routine.trigger, at);
    return { routineId: routine.id, instant: new Date(instant).toISOString(), status, ...rest, member: routine.member,
      at: new Date(instant + 2 * MINUTE_MS).toISOString() };
  };
  const task = (n: number) => `worker-task-6a7c1f00-0000-4000-8000-${String(n).padStart(12, "0")}`;
  return {
    team: { paused: false, since: null, members: null },
    routines: [morning, growth, replies, post, books, stock],
    runs: [
      run(morning, "done", { taskId: task(1) }),
      run(growth, "failed", { reason: "payments_unavailable", taskId: task(4) }),
      run(replies, "skipped", { reason: "nothing_to_answer" }),
      run(post, "skipped", { reason: "routine_paused" }),
      run(books, "missed"),
    ],
  };
}

/// Northlight Studio's people as its sample world would have made them, by the package's own rules, as the design canvas's People
/// board draws them: Mint, a helper for ten days with two devices, who covers messages until the end of the fourth day from
/// now while Fon is away and passed on a note about a refund this morning; and Beam, invited on LINE two hours ago, whose
/// link still waits. The ids are the ones `sampleAudit` names.
function samplePeople(at: number, tenant: string): FakePeople {
  const mint: Identity = { kind: "email", address: "mint@northlight.example" };
  const beam: Identity = { kind: "line", id: "beam.northlight" };
  const joinedAt = at - 10 * DAY_MS + 5 * MINUTE_MS;
  const refused = (what: string, why: string) => new Error(`the sample ${what} was refused: ${why}`);
  let state = peopleRules.emptyPeople(tenant, OWNER_ID);

  // Older history, by the ids `sampleAudit` names. Fon invited Tum and cancelled it three minutes later. An operator invited Ice, who
  // joined and was removed by Fon five days ago. Neither is on the list now, but each keeps a name, so the log can still say them.
  const tum: Identity = { kind: "line", id: "tum.northlight" };
  const ice: Identity = { kind: "email", address: "ice@northlight.example" };
  const invitedTum = peopleRules.invite(state, "inv-tum", tum, at - 9 * DAY_MS);
  if (!invitedTum.ok) throw refused("invite for Tum", invitedTum.refused);
  const cancelledTum = peopleRules.revokeInvite(invitedTum.state, "inv-tum");
  if (!cancelledTum.ok) throw refused("cancelling of Tum's invite", cancelledTum.refused);
  const invitedIce = peopleRules.invite(cancelledTum.state, "inv-ice", ice, at - 8 * DAY_MS);
  if (!invitedIce.ok) throw refused("invite for Ice", invitedIce.refused);
  const joinedIce = peopleRules.acceptInvite(invitedIce.state, "inv-ice", ice, "helper-ice", "hs-ice-1", at - 8 * DAY_MS + 30 * MINUTE_MS);
  if (joinedIce.answer !== "joined") throw refused("joining of Ice", joinedIce.answer);
  const removedIce = peopleRules.removeHelper(joinedIce.state, "helper-ice");
  if (!removedIce.ok) throw refused("removal of Ice", removedIce.refused);
  state = removedIce.state;

  const invitedMint = peopleRules.invite(state, "inv-mint", mint, at - 10 * DAY_MS);
  if (!invitedMint.ok) throw refused("invite for Mint", invitedMint.refused);
  const joined = peopleRules.acceptInvite(invitedMint.state, "inv-mint", mint, "helper-mint", "hs-mint-1", joinedAt);
  if (joined.answer !== "joined") throw refused("joining of Mint", joined.answer);
  const second = peopleRules.addSession(joined.state, "helper-mint", "hs-mint-2");
  if (!second.ok) throw refused("second device of Mint", second.refused);
  // "Until Friday" is the end of that day on the shop's calendar, the moment a date field's day ends at.
  const until = Date.parse(endOfShopDay(formatIsoDate(new Date(at + 4 * DAY_MS).toISOString()))!);
  const covering = peopleRules.setAway(second.state, "helper-mint", until, at - DAY_MS);
  if (!covering.ok) throw refused("cover", covering.refused);
  const note = peopleRules.passOn(covering.state, "helper-mint", { id: "req_refund", kind: "money", decided: null },
    "The customer sent a photo of the broken jar. It looks right to me.", at - 3 * 60 * MINUTE_MS);
  if (!note.ok) throw refused("note", note.refused);
  const invitedBeam = peopleRules.invite(note.state, "inv-beam", beam, at - 2 * 60 * MINUTE_MS);
  if (!invitedBeam.ok) throw refused("invite for Beam", invitedBeam.refused);
  state = invitedBeam.state;

  // Fon's account was linked eleven days ago, and her app has the shop open on two devices.
  return {
    state,
    names: { "inv-mint": "Mint", "helper-mint": "Mint", "inv-beam": "Beam", "inv-tum": "Tum", "inv-ice": "Ice", "helper-ice": "Ice" },
    ownerAccount: { id: SAMPLE_OWNER_ACCOUNT, subject: "apple:practice-fon", linkedAt: at - 11 * DAY_MS },
    ownerDevices: 2,
  };
}

/// The id of the link `samplePeople` makes for Fon's account, which `sampleAudit` names.
const SAMPLE_OWNER_ACCOUNT = "owner-fon";

/// The codes `PRACTICE_OWNER_CODES` names, each for the account that asked for it, as the API keeps a code: in its one form.
function sampleOwnerCodes(): FakeOwnerCode[] {
  const bare = (code: string) => code.replace("-", "");
  return [
    { code: bare(PRACTICE_OWNER_CODES.dao), subject: "apple:practice-dao" },
    { code: bare(PRACTICE_OWNER_CODES.fon), subject: "apple:practice-fon" },
    { code: bare(PRACTICE_OWNER_CODES.guest), subject: "apple:practice-guest" },
    { code: bare(PRACTICE_OWNER_CODES.ranOut), subject: "apple:practice-dao", ranOut: true },
  ];
}

/// What Nam, Pim and Ton did for Northlight Studio, oldest first, as the API's task index would list it: one job for each way a job
/// can end, and the two ways a handover shows. The jobs answer the messages of the sample world above, every draft is a draft
/// nobody has sent, and the money is whole satang as the gateway prices a small model call. Its LINE account is past its
/// three days of practice, so a reply says it needs Fon's approval to be sent. Ids look like the API's: `worker-task-` and a UUID.
function sampleWorkers(at: number, tenant: string): FakeWorkerJob[] {
  const ago = (minutes: number) => new Date(at - minutes * MINUTE_MS).toISOString();
  // A summary covers the day before the job ran, on the shop's calendar.
  const dayBefore = (minutes: number) => formatIsoDate(ago(minutes + 24 * 60));
  let count = 0;
  const job = (minutesAgo: number, entry: Omit<WorkerJobEntry, "taskId" | "at">): FakeWorkerJob => {
    count += 1;
    return { tenant, taskId: `worker-task-6a7c1f00-0000-4000-8000-${String(count).padStart(12, "0")}`, at: ago(minutesAgo),
      ...entry };
  };
  const draft = (minutesAgo: number, text: string, extra: Pick<WorkerDraft, "about" | "send"> = {}): WorkerDraft =>
    ({ text, at: ago(minutesAgo), ...extra });
  const send = { answer: "ask", kind: "reply" } as const;
  const day = 24 * 60;
  return [
    // Nam was asked for yesterday's numbers, which are Ton's job, and passed it on.
    job(day + 120, { member: "ton", passedFrom: "nam", job: "daily_summary", ending: { state: "done" },
      draft: draft(day + 119, "Yesterday: 3 invoices paid, ฿2,370 received. Nothing needs checking.",
        { about: { date: dayBefore(day + 120) } }), costSatang: 2 }),
    job(20 * 60, { member: "pim", job: "post", ending: { state: "done" },
      draft: draft(20 * 60 - 1, "ผลงานใหม่ในพอร์ตโฟลิโอ ชุดแบรนด์ 3 แบบ จองคิวเดือนธันวาคมได้ทาง LINE ของสตูดิโอค่ะ"), costSatang: 3 }),
    job(5 * 60, { member: "nam", job: "reply", ending: { state: "done" },
      draft: draft(5 * 60 - 1, "Hi Nok, thank you for waiting. Project NL-2296 is in final review and the files go out tomorrow morning, so they should reach you by Tuesday.",
        { about: { messageId: "msg_nok" }, send }), costSatang: 2 }),
    job(3 * 60, { member: "ton", job: "daily_summary", ending: { state: "failed", reason: "payments_unavailable" },
      draft: null }),
    job(90, { member: "pim", job: "post", ending: { state: "awaiting_owner" },
      draft: draft(88, "New in the portfolio: our autumn brand shoot. Book a December slot and the edited files reach you before Christmas."),
      costSatang: 3 }),
    // Pim was asked for a reply, which is Nam's job, and passed it on; Nam has not taken it up.
    job(40, { member: "pim", job: "reply", ending: { state: "handed_over", to: "nam" }, draft: null }),
    job(8, { member: "nam", job: "reply", ending: { state: "done" },
      draft: draft(7, "ขออภัยที่ส่งงานล่าช้านะคะ ตอนนี้ไฟล์พร้อมแล้ว คาดว่าจะส่งให้ภายในวันอังคารค่ะ",
        { about: { messageId: "msg_ploy" }, send }), costSatang: 2 }),
  ];
}

/// What Northlight Studio's team knows, as its sample world would have taught it, and the design canvas's own sample facts: what Fon
/// said herself, what a price list, twelve of her edits, ninety days of orders and a cost sheet taught it, and two things
/// customers said, which wait for Fon. Built by the package's own rules, so the practice world holds exactly what the API
/// would. Ids are f1 to f7 and the next is f8.
function sampleMemory(at: number): MemoryState {
  const ago = (minutes: number) => at - minutes * MINUTE_MS;
  const day = 24 * 60;
  let state = shopMemory.emptyState();
  const keep = (result: Result) => {
    if (!result.ok) throw new Error(`the sample fact was refused: ${result.reason}`);
    state = result.state;
  };
  keep(shopMemory.remember(state, "Rush work costs 25% more.", ago(12 * day)));
  keep(shopMemory.propose(state, "Projects start at ฿8,000",
    { kind: "document", name: "your price list", date: ago(20 * day) }, ago(11 * day)));
  keep(shopMemory.propose(state, "Reply warmly and end with ค่ะ", { kind: "edits", count: 12 }, ago(6 * day)));
  keep(shopMemory.propose(state, "Brand identity is the most asked for project", { kind: "orders", days: 90 }, ago(3 * day)));
  keep(shopMemory.propose(state, "A logo project takes about 12 hours",
    { kind: "connection", name: "Google Sheets", detail: "cost sheet" }, ago(2 * day)));
  keep(shopMemory.propose(state, "Closed on Mondays", { kind: "customer", chat: "line:Ujoy" }, ago(90)));
  keep(shopMemory.propose(state, "Clients expect 20% off when they book 5 projects", { kind: "customer", chat: "line:Ufah" }, ago(50)));
  return state;
}

/// One first-week question as the API answers it: its answer's words read from what the team knows, null once the owner
/// had the team forget them, and `notUsed` when the team keeps that fact but does not use it (item 378), as the API adds it.
function questionView(question: FakeQuestion, facts: readonly Fact[]): ShopQuestion {
  if (question.factId === undefined) return { id: question.id, text: question.text, answer: null };
  const fact = facts.find((candidate) => candidate.id === question.factId);
  const reason = fact ? shopMemory.notUsedReason(fact) : null;
  return { id: question.id, text: question.text,
    answer: { factId: question.factId, text: fact?.text ?? null, answeredAt: question.answeredAt ?? "", ...(reason ? { notUsed: reason } : {}) } };
}

function practiceReports(nowMs: number) {
  const hour = 60 * 60 * 1000;
  const r2At = nowMs - 2 * hour;
  const r1At = nowMs - 26 * hour;
  return [
    {
      version: 1,
      seq: 2,
      id: "rep_00000002_practice",
      receivedAt: new Date(r2At).toISOString(),
      receivedAtMs: r2At,
      type: "did_wrong" as const,
      area: "fees_profit" as const,
      stuckAt: "spreadsheet" as const,
      errorCode: "ERR_SHEET_PARSE",
      appVersion: "2.0.0",
      model: "claude-sonnet",
      expected: "Expected fee deductions per order to match the exported sheet.",
      happened: "One column of shipping rebates was counted twice.",
      workaround: "Checked totals manually in the sheet.",
    },
    {
      version: 1,
      seq: 1,
      id: "rep_00000001_practice",
      receivedAt: new Date(r1At).toISOString(),
      receivedAtMs: r1At,
      type: "cannot_do" as const,
      area: "shipping" as const,
      stuckAt: "photo" as const,
      errorCode: null,
      appVersion: "2.0.0",
      model: null,
      expected: "Read tracking numbers from a batch of five parcel photos.",
      happened: "Only two photos were read before it stopped.",
      workaround: "Typed the remaining tracking numbers one by one.",
    },
  ];
}

/// The three shop templates as the API serves them from `@manut/shop-templates` (`GET /v1/admin/templates`), copied for
/// practice mode because the web app does not depend on that package: the same ids, words and order.
const SHOP_TEMPLATES: ShopTemplate[] = [
  {
    id: "handmade",
    name: "Handmade and gifts",
    fits: "Candles, soap, crafts and gift sets, like a small maker.",
    team: ["nam", "pim", "ton"],
    routines: [
      { when: "Every day at 08:00", does: "Morning brief", asksFirst: false },
      { when: "Every Monday at 08:00", does: "Weekly growth brief", asksFirst: false },
      { when: "When stock drops under 5", does: "Tell me and draft a restock order", asksFirst: false },
      { when: "On the last day of the month at 18:00", does: "Send the books to FlowAccount", asksFirst: true },
    ],
    questions: [
      "What is your price list?",
      "What order total gets free shipping?",
      "How long do pre-orders take?",
      "Do you gift-wrap, and what does it cost?",
    ],
  },
  {
    id: "fashion",
    name: "Clothes and accessories",
    fits: "Workspaces selling clothes, bags and accessories in sizes.",
    team: ["nam", "pim", "ton"],
    routines: [
      { when: "Every day at 08:00", does: "Morning brief", asksFirst: false },
      { when: "Every Friday at 10:00", does: "Draft a new-arrivals post", asksFirst: true },
      { when: "When a size drops under 3", does: "Tell me and draft a restock order", asksFirst: false },
      { when: "On the last day of the month at 18:00", does: "Send the books to FlowAccount", asksFirst: true },
    ],
    questions: [
      "What is your size chart?",
      "Do you take exchanges, and for how long?",
      "How do pre-orders work?",
      "Which items are never discounted?",
    ],
  },
  {
    id: "food",
    name: "Packaged food and drinks",
    fits: "Workspaces selling packaged food and drinks that keep for a limited time.",
    team: ["nam", "ton"],
    routines: [
      { when: "Every day at 08:00", does: "Morning brief", asksFirst: false },
      { when: "Every day at 09:00", does: "List what expires within 7 days", asksFirst: false },
      { when: "Every day at 15:00", does: "Remind me of today's delivery cut-off", asksFirst: false },
      { when: "On the last day of the month at 18:00", does: "Send the books to FlowAccount", asksFirst: true },
    ],
    questions: [
      "How long does each product keep?",
      "Where do you deliver, and what is the day's cut-off time?",
      "Which products must stay cold?",
      "What should Manut say when a customer asks about allergies? (Manut never answers allergy questions from guesswork.)",
    ],
  },
];
