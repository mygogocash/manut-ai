// The in-process runtime's state and answers: every op of the protocol (`src/lib/protocol.ts`, plus the thread ops in
// `src/threads/types.ts`), served from memory with scripted turns. It is a port of Oh My Hermes' test bridge
// (`e2e/mock-bridge.mjs`) from a Node WebSocket server to a plain class, with Manut AI's own staged data and without
// that file's test-control ops and Hermes fixtures. Nothing here talks to a network, a model or another process.
//
// The handler table is typed against the protocol's own op map, so an op added to the protocol does not compile
// until this runtime answers it. Features the runtime does not have (see `RuntimeCapabilities`) still answer: a read
// comes back empty and a write is refused with `unsupported`, so a stray call can never hang a screen.
import { BUDDY_PROMPT_CHARS, buddyPrompt, characterPromptLines } from "@manut/agent-prompts";
import { maskSecrets } from "@manut/mask-secrets";
import { disallowedMcpServersFor, getActiveCharacter } from "../characters";
import { InMemoryApprovalStore, openTransition, decideTransition, grantAllowance, mayDecide, requestStanding, reviseTransition, revokeAllowance, type ApprovalRecord, type Role, type StandingAllowance } from "@manut/approval-core";
import { allowanceOffer, declineTally, EMPTY_TALLY, OFFER_AFTER_UNCHANGED, spendTally, type OfferTally } from "@manut/member-grants";
import { askWords } from "../../lib/askWords";
import { createRoutine, describeTrigger, nextRun, type ActionKind, type Routine } from "@manut/routine-rules";
import {
  MAX_FACTS,
  MAX_TEXT,
  confirm as confirmFact,
  correct as correctFact,
  emptyState,
  forget as forgetFact,
  notUsedReason,
  pick as pickFact,
  propose,
  sourceChanged,
  remember as rememberFact,
  type Fact,
  type FactSource,
  type MemoryState,
  type Refusal,
  type Result,
} from "@manut/shop-memory";
import type {
  ApprovalChoice,
  Automation,
  Bot,
  BridgeEvent,
  ClarifyQuestion,
  ModelCurrent,
  Msg,
  OpMap,
  ShopRow,
  TurnUsage,
} from "../../lib/protocol";
import type { NodeSessionResult } from "../../harness/session";
import { firstWords, threadKey, type ThreadEvent, type ThreadOps } from "../../threads/types";
import { chatTitleProblemWords, chatTitleToSend, cleanChatAutoTitle, maskChatTitle } from "../../threads/title";
import { titleModel, titlesFor } from "../../lib/titleModel";
import { chatMaterial, titleRequest } from "../../sessions/titleWords";
import type { TitleRequest, TitleWords } from "../../sessions/host";
import type { MemoryFact, MemorySource } from "../memory";
import {
  madeNameRefusal,
  pageOf,
  PROMO_AUDIENCES,
  PROMO_CHANNELS,
  type MadeItem,
  type MadeOps,
  type MadeStatus,
  type PromoPublishApproval,
  type PromoPublishExecution,
  type PromoPublishStatus,
} from "../made";
import type { ActivityEvent, Job, JobNextAct, JobStage, PausedJob, TeamState } from "../mission";
import { CREATE_IDS_KEPT, isPressTime, MAX_ROUTINES, MAX_WORDS, newRoutineRefusal, RECENT_RUNS_LIMIT, type NewRoutineRefusal, type RoutineLastRun, type RoutinePausedReason, type RoutineRow, type RunProgress } from "../routines";
import { proposeFromWords, type WordsRefusal } from "./routineWords";
import {
  ACTIVITY_KEPT_MONTHS,
  ACTIVITY_SEED,
  APPROVAL_SEED,
  BOT_SEED,
  CLARIFY_SEED,
  COMMAND_SEED,
  GIVEN_DEMO_SEED,
  HISTORY_SEED,
  INTERVIEW_SEED,
  JOB_SEED,
  MEMORY_SEED,
  NORMAL_ANSWER,
  PROVIDERS,
  REASONING_LEVELS,
  ROUTINE_SEED,
  SKILL_SEED,
  type BotSeed,
} from "./seed";
import { HELPED_INTRO, HELPED_REFUSAL, HELPED_SHOP, MADE_SHOP, OWN_SHOP, PRACTICE_OWNER_CODE, ownAsk, sampleAsks, sampleShops, SHOPS_SAID, type WaitingAsk } from "./shops";
import { PracticeHelperPlace, PracticePeople, type PeopleResult } from "./people";
import { PracticeGoogle, readPracticeGoogleStart, type GoogleResult } from "./google";
import { PracticeAnswerStyle } from "./answerStyle";
import { PracticeConsent } from "./consent";
import { MockWorkspace } from "./workspace";
import { workspaceNameOf } from "../workspace";
import { isShopTemplateId, MADE_SHOPS_LIMIT, shopNameOf } from "../makeShop";
import { OWNER_CODE_LIFE_MS } from "../ownerCode";
import { PracticeVault, type VaultResult } from "./vault";
import { AgentBuddy, fileLine, NO_AGENTS, pageKeeping, type BuddyLine, type BuddyMind, type BuddyOut } from "./buddy";
import { aiChoice, routeScope, ChoosingBuddy, KeyBuddy, onAiChoice, SampleBuddy } from "../ownKey";
import {
  createMemoryChatLogHost,
  isDeleteAllLocalChatsInProgress,
  isRealAiProvider,
  LocalChatStore,
  MAIN_BUDDY_CHAT_ID,
  makeEntryId,
  makeLocalThreadId,
  onBeforeLocalChatsDeleteAll,
  onLocalChatsDeletedAll,
  type ChatLogHost,
} from "../localChatLog";
import type { HistoryModel } from "@manut/agent-events";
import { bytesOf } from "../../sessions/attach";
import { getHost } from "../../sessions/host";
import { t, type Key } from "../../i18n";
import { OpError } from "../opError";
import { chosenAnswer, decide, powersOf, type Connection } from "@manut/member-grants";
import { powerWords } from "../powerWords";
import type { MemberPowers } from "../mission";
import { PracticePowers, PowersNotSaved } from "./powers";

export { OpError } from "../opError";

/** Ops the app sends that are not in the protocol's op map (each lane kept its own beside it). */
interface ExtraOps {
  "runs.node_session": { params: { bot: string }; result: NodeSessionResult };
  "tasks.linear": { params: { bot: string }; result: { configured: boolean; server: string } };
}
type AllOps = OpMap & ThreadOps & ExtraOps;
/** An answer is given at once, except where the shell has to act first (a file Buddy's chat attaches). */
type Handlers = { [K in keyof AllOps]: (p: AllOps[K]["params"]) => AllOps[K]["result"] | Promise<AllOps[K]["result"]> };

export type MockEvent = BridgeEvent | ThreadEvent;

type Timer = ReturnType<typeof setTimeout>;
interface Turn {
  /** The turn's own id: an ask of Buddy's agent is stamped with it, and approval-core refuses an answer once another
   *  turn runs. */
  id: string;
  timers: Timer[];
  text: string;
  /** Answered by Buddy's coding agent rather than a script: Stop goes to the agent too. */
  agent?: boolean;
  /** Persists any accumulated partial answer with `ended: "cut"` (or `omit`) on explicit `chat.interrupt`. */
  onInterrupt?: () => void;
}
interface Wait {
  /** The chat that asked: a bot's name, or `turnKey(bot, session)`. */
  key: string;
  kind: "approval" | "clarify";
  /** An interview's question ids. */
  qids?: string[];
  /** Asked by the coding agent Buddy answers through: the agent's own request id, which the answer goes back to. */
  agent?: string;
  /** The member's power the ask is for, and the workspace it was asked in (item 237m): setting that power to Never withdraws it. */
  power?: { bot: string; id: string; shop: string; /** how many times the power had been set to Never when the ask was made */ gen: number };
}

/** The power of each member's staged ask (`/approve`, item 237m), as @manut/member-grants names it, so `decide` reads the member's
 *  choice for it. Only the members the owner can choose for are here: Buddy asks nothing of its own, and Kit's asks follow its own
 *  dial (`kitDecide`). */
const STAGED_ASK_POWER: Readonly<Record<string, string>> = { nam: "reply_customers", pim: "publish_posts", ton: "send_books" };
/** The members whose powers the owner chooses in Practice. */
export const CHOOSING_MEMBERS: readonly string[] = Object.keys(STAGED_ASK_POWER);
/** Practice's sample sign-ins are long past their practice days, so `decide` answers a write as an ask, as the staged ask shows it. */
const PRACTICE_SIGN_IN: Connection = { connected: true, connectedAt: 0, practiceDays: 0 };

/** How many `jobs.next` presses Practice remembers as done; past it the oldest is forgotten. A press is redelivered within moments,
 *  so a thousand covers a session many times over and keeps the map from growing for good. */
export const NEXT_DONE_MAX = 1_000;

/** A request a job's step raised again in Practice (item 237o): the job, the step's tool, and whether a failed step is tried
 *  again or a stopped job started again. */
interface JobAsk {
  job: string;
  tool: string;
  /** what the ask is for: a failed send tried again, a stopped job started again, or a routine's run whose work asks first */
  why: "retry" | "restart" | "routine";
}

/** Whether a step of a job's trace sends something out of the app (an email, a message, a post): such a step never runs again
 *  without the owner's yes (item 237o). */
const sends = (tool: string): boolean => /(^|\.)(send|post)\b/i.test(tool);

/** The newest step of a job's trace that failed, or -1: the step Try this step again and Skip are about. */
function failedStep(j: Pick<Job, "trace">): number {
  for (let i = j.trace.length - 1; i >= 0; i--) if (j.trace[i].result === "fail") return i;
  return -1;
}

interface Folder {
  bot: string;
  cwd: string;
  open: boolean;
  stored: string;
  thread: boolean;
  title: string;
  /** The person renamed this chat by hand (item 366): an automatic model title never replaces it. */
  titleCustom?: boolean;
  /** An automatic model title was already attempted/written once for this chat (item 366). */
  titleGenerated?: boolean;
  /** Incremented on every manual rename so a late auto-title drops itself (Rule 1). */
  titleGen: number;
  started: number;
  archived: boolean;
  /** `thread.create`'s own key, so the same request made twice opens one thread. */
  key: string | null;
}

const CHOICES: readonly ApprovalChoice[] = ["once", "session", "always", "deny"];
/** How long the scripted reply's ask waits before it times out: a send's lifetime on the canvas (flows/approvals.md, "When an ask
 *  ends without you": sends 24h). A Change does not lengthen it. */
export const REPLY_ASK_LIFETIME_MS = 24 * 3600 * 1000;
/** How long Practice's working job takes over each of its planned steps, before `pace` scales it (item 325c). */
export const PLANNED_STEP_MS = 6000;
/** The words a reply ask holds now, from its record's detail. */
const replyWords = (record: ApprovalRecord): string => {
  const words = (record.request.detail as { words?: unknown } | undefined)?.words;
  return typeof words === "string" ? words : APPROVAL_SEED.words;
};
/** approval-core's word for an ask that is no longer open, as the runtime's refusal code. */
const STANDING_CODE = { decided: "already_decided", superseded: "superseded", expired: "expired", changed: "changed" } as const;
/** What an ask of Buddy's agent offers: yes this once, or no. approval-core has no standing yes, so neither does the card,
 *  and everything the agent does that acts asks again each time. */
const AGENT_CHOICES: readonly ("once" | "deny")[] = ["once", "deny"];
/** The demo's scripted turns, by their first word: the sample studio's asks and `/give`, which stay as they were. Any other message to
 *  Buddy goes to the agent, the person's own skills (`/name`) included. */
const DEMO_COMMANDS = ["/approve", "/clarify", "/interview", "/delegate", "/shops", "/give"] as const;
const MAX_GIVEN_DEMO_JOBS = 40;
const MAX_GIVEN_DEMO_TEXT = 200;
const UNSUPPORTED = "The demo runtime does not do this yet.";
const PAUSED = "The team is paused. Resume everyone first.";

/** A copy no caller can change the host's own state through, as a frame that crossed a socket would be. */
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** The words a memory refusal carries for a caller with none of its own. The Customize page says each one itself, in the
 *  owner's language, and keys on the code, which is the package's own reason. */
const MEMORY_REFUSAL: Record<Refusal, string> = {
  invalid_text: `A fact is 1 to ${MAX_TEXT} characters.`,
  looks_like_password: "That looks like it holds a password or a PIN, so memory did not keep these words.",
  looks_like_card_number: "That looks like it holds a card number, so memory did not keep these words.",
  looks_like_id_number: "That looks like it holds a full ID number, so memory did not keep these words.",
  invalid_source: "That is not somewhere a fact can come from.",
  already_known: "The team already knows this.",
  forgotten: "You asked the team to forget this.",
  not_found: "No such fact.",
  full: `The team already holds ${MAX_FACTS} facts. Forget one first.`,
  wrong_state: "This fact is waiting for a different answer.",
};

/** Where a fact came from, with a document's date in seconds as the protocol counts them. The package writes milliseconds. */
function sourceView(s: FactSource): MemorySource {
  return s.kind === "document" ? { ...s, date: Math.floor(s.date / 1000) } : { ...s };
}

/** The words a routine refusal carries for a caller with none of its own. The form on the Customize page stops most of
 *  these before they are sent, and says the rest itself; the code is the package's own reason. */
const ROUTINE_REFUSAL: Record<NewRoutineRefusal, string> = {
  invalid_request: "A routine either asks first or does not: say which.",
  invalid_id: "A routine needs an id.",
  invalid_name: "A routine's name is 1 to 80 characters.",
  invalid_action: "That is not something a routine can do.",
  invalid_time_zone: "That is not a time zone.",
  invalid_trigger: "A routine needs to say when it runs.",
  invalid_time: "A time is written HH:MM, such as 08:00.",
  invalid_weekdays: "Pick at least one day of the week.",
  invalid_day: "A day of the month is 1 to 28, or the last day.",
  invalid_window: "A window needs two different times.",
  invalid_threshold: "The stock number is a whole number from 1.",
  must_ask_first: "A routine that replies, sends, pays or deletes always asks first.",
};

/** Runs kept per routine in Practice storage, matching the API's `RUNS_KEPT = 30`. */
const PRACTICE_RUNS_KEPT = 30;

/** A routine and whether it is switched on. The routine is the package's own, so it can never be one that breaks its rules. */
interface StoredRoutine {
  routine: Routine;
  enabled: boolean;
  /** why the routine was turned off automatically (item 365) or saved as a draft (#1126) */
  pausedReason?: RoutinePausedReason;
  /** optional client idempotency key supplied on creation (`routine.create` `createId`, #1126) */
  createId?: string;
  /** team member assigned to carry out the routine, defaulting to `RUN_MEMBER[action]` */
  member?: string;
  /** the owner's night-replies allowance, off until granted. Practice only remembers it: nothing is ever sent in Practice, so
   *  this never settles a reply, it only lets the page show how the real switch behaves. */
  allowance?: StandingAllowance;
  /** its newest run (item 237t), absent until it first runs. Practice's routines run only when the owner presses Run it again. */
  lastRun?: RoutineLastRun;
  /** up to `PRACTICE_RUNS_KEPT` (30) past runs, newest first (item 365: `routineView` exposes the newest 10). */
  runs?: RoutineLastRun[];
  /** what counts towards offering that allowance (item 237p, `@manut/member-grants`' offer.ts) */
  offer?: OfferTally;
}

/** The owner's Run it again presses Practice remembers, so the same press delivered twice answers the run it started (rule 3). */
const RUN_PRESSES_MAX = 100;

/** What Practice's reader says when it cannot read the words as a routine. */
const WORDS_REFUSAL: Readonly<Record<WordsRefusal, Key>> = {
  empty: "routines.words.empty",
  too_long: "routines.words.too_long",
  unclear_when: "routines.words.unclear_when",
  unclear_what: "routines.words.unclear_what",
};

/** Whose job a routine's run is in Practice, by its kind of work, as the API gives each kind to a member (routine-setup.ts). */
const RUN_MEMBER: Readonly<Record<ActionKind, string>> = { reply: "nam", send: "pim", draft: "pim", brief: "ton", pay: "ton", delete: "ton" };
/** Which kinds of work each team member can carry out, matching apps/api/src/routine-setup.ts. */
const MEMBER_WORK: Readonly<Record<string, readonly ActionKind[]>> = {
  nam: ["reply"],
  pim: ["draft", "send"],
  ton: ["brief", "draft", "send", "pay", "delete"],
};

/** Practice has no asks of its own to count, so its night-replies routine starts with five approved unchanged, which is what the
 *  offer waits for: the card shows on the Manut page and goes through the grant's real confirm (docs/decisions/237p). */
const OFFER_SEED: OfferTally = (() => {
  const ids = Array.from({ length: OFFER_AFTER_UNCHANGED }, (_, i) => `practice-ask-${i + 1}`);
  return { approved: ids, seen: ids };
})();

/** A folder chat's or thread's turn runs under its own key; its events go out as the bot's, tagged `session`. */
const turnKey = (bot: string, session: string) => `${bot}\u0000${session}`;
const splitKey = (key: string): [string, string | undefined] => {
  const at = key.indexOf("\u0000");
  return at < 0 ? [key, undefined] : [key.slice(0, at), key.slice(at + 1)];
};
/** Whether chat `key` exists again when the app starts anew (item 248): a bot's main chat does, a folder chat or a thread does
 *  not, since Practice makes those afresh at every start and counts their ids from 1. What Buddy's box chose is kept past a
 *  restart only for the chats that do (buddy.ts `PickKeeping`), or it would land on whichever thread is given that id next. */
export const lastsAcrossRuns = (key: string): boolean => splitKey(key)[1] === undefined;

export interface MockHostOptions {
  /** Seconds since epoch; tests pin it. */
  now?: () => number;
  /** Scales every scripted wait (1 = as written, 0 = the next timer tick). */
  pace?: number;
  /** What answers Buddy (buddy.ts). None: a computer with no coding agent, where Buddy says what to install. */
  buddy?: BuddyMind;
  /** Where the person's own workspace keeps its members' choices (item 237m); `localStorage` unless a test hands in its own. */
  powersStore?: Pick<Storage, "getItem" | "setItem">;
  /** Optional title generator override for tests; defaults to the shell's `titleRun` when Settings › Titles and words is on. */
  titleRun?: (req: TitleRequest) => Promise<TitleWords>;
  /** Optional local sealed chat log host override for tests; defaults to `getHost()`. */
  chatLog?: Partial<ChatLogHost>;
}

export class MockHost {
  private readonly now: () => number;
  private readonly pace: number;
  private readonly listeners = new Set<(ev: MockEvent) => void>();
  private bots: Record<string, BotSeed & { running: boolean }> = {};
  /** Sample bots' in-memory history (`nam`, `pim`, `ton`, `kit`); Buddy's chats use `localChats` (item 400). */
  private history: Record<string, Msg[]> = {};
  private readonly localChats: LocalChatStore;
  private readonly hasExternalChatLog: boolean;
  private buddyWrote = false;
  private models: Record<string, ModelCurrent> = {};
  private avatars: Record<string, { rev: number; data: string }> = {};
  private turns: Record<string, Turn> = {};
  /** A held message keeps the workspace it was sent in, so its turn answers by that workspace's style after a switch. */
  private queues: Record<
    string,
    { text: string; shop: string; deferredBuddy?: boolean; local?: { persisted: boolean; model?: HistoryModel; userEntryId?: string } }[]
  > = {};
  /** Serializes Buddy `chat.send` / deferred queued starts per chat key so concurrent sends never interleave disk writes. */
  private readonly buddySendChain = new Map<string, Promise<unknown>>();
  private pending = new Map<string, Wait>();
  /** Every ask sent, by request id: `chat.open` sends the ones still waiting again, as a real runtime replays them. */
  private asked = new Map<string, MockEvent>();
  private folders = new Map<string, Folder>();
  private threadHistory = new Map<string, Msg[]>();
  private late = new Set<Timer>();
  /** Moves on at every reset, so a planned-step timer from an earlier staged start knows it is late (item 325c). */
  private planGen = 0;
  private seq = 0;
  /** Mission Control: the staged jobs and activity log (times counted from the start), and Pause everyone. `stopped`
   *  is the jobs that were running when it began, which stay "paused" until Resume everyone. */
  private jobs: Job[] = [];
  /** Demo jobs created via `/give` in Practice (item 383n), bounded by `MAX_GIVEN_DEMO_JOBS`. */
  private givenDemoJobs = new Set<string>();
  private activity: ActivityEvent[] = [];
  private paused: { since: number; stopped: string[] } | null = null;
  /** The members the owner paused one at a time (the redesign's "Pause or remove one member"), each held exactly as Pause
   *  everyone holds the whole team, with when it began and the jobs of theirs that were running then. */
  private pausedAlone = new Map<string, { since: number; stopped: string[] }>();
  /** What the team knows about the shop, in `@manut/shop-memory`'s own state: the package decides every change to it. */
  private memory: MemoryState = emptyState();
  private removalAsks = new Map<string, ApprovalRecord>();
  private consumedRemovals = new Set<string>();
  /** The team's routines, in the order they were made. */
  private routines: StoredRoutine[] = [];
  /** Bounded per-workspace lists of client create ids for idempotent `routine.create` retries, matching the API's 32-id cap. */
  private routineCreateIds = new Map<string, { id: string; routineId: string; fingerprint: string }[]>();
  /** Each remembered press's run, with the time the press was made, which a retry must send unchanged as the API's must. */
  private runPresses = new Map<string, { run: RoutineLastRun; at: number }>();
  /** Practice's sample shops (shops.ts): the one every page shows, and their requests still waiting, by request id. */
  private shop = OWN_SHOP;
  private shopAsks = new Map<string, WaitingAsk>();
  /** The requests a job's step raised again (item 237o), by request id: which job, which step's tool, and whether it was a step
   *  tried again or a job started again, so the owner's answer moves that job on. */
  private jobAsks = new Map<string, JobAsk>();
  /** Every `jobs.next` press done, by its own id, with the job it answered: a second delivery answers the same and does nothing. */
  private nextDone = new Map<string, string>();
  /** The shops the person made here with Make your shop (`shops.make`), oldest first. They live only as long as the page, as
   *  everything in Practice does, and nothing about them leaves it. */
  private made: ShopRow[] = [];
  /** The person's own shop's sample vault and outposts, for Customize › Connections (vault.ts). */
  private vault = new PracticeVault(0);
  /** The person's own shop's sample people, for Settings › People (people.ts). */
  private people = new PracticePeople(0);
  /** The person's own usual hours at Ran Pa Noi, which they help at (item 237k). */
  private helped = new PracticeHelperPlace();
  /** The person's own shop's sample Google Sheet, for Customize › Connections (google.ts). */
  private google = new PracticeGoogle(0);
  /** The consent to cloud work of the person's own shop and of the shops they made here, for Settings › Permission (consent.ts). */
  private consent = new PracticeConsent(OWN_SHOP, 0);
  /** Per-workspace answer style (tone, length, bounded instructions) for Settings › How Manut answers (item 237x). */
  private answerStyle = new PracticeAnswerStyle(OWN_SHOP, HELPED_SHOP, 0);
  /** Settings › General's workspace and Security's own devices (item 237u, workspace.ts). */
  private workspace = new MockWorkspace(OWN_SHOP);
  /** Each member's powers as the owner chose them, by workspace (item 237m). */
  private readonly powers: PracticePowers;

  /** What answers Buddy: the person's own coding agent (buddy.ts). */
  private readonly mind: BuddyMind;
  private readonly customTitleRun?: (req: TitleRequest) => Promise<TitleWords>;
  /** Incremented on every reset or delete-all so late async sends, streams, and title runs are dropped. */
  private hostGen = 0;
  /** Per-chat generation bumped on single-chat removal so in-flight sends or streams for that chat cannot write after deletion. */
  private readonly threadGen = new Map<string, number>();
  /** Unsubscribe callbacks for module-level local-chat delete-all hooks (cleaned up by `dispose()`). */
  private readonly unsubLocalChats: Array<() => void> = [];
  /** Where the asks of Buddy's agent wait and settle, once each (approval-core's own store and rules). */
  private agentAsks = new InMemoryApprovalStore();
  /** The scripted reply's asks (/approve), as approval-core records changed only by its own transitions, each read and written in one
   *  synchronous step so two answers, or an answer and a Change, can never both act on one revision (item 237n). */
  private replyAsks = new Map<string, ApprovalRecord>();
  /** The reply asks that timed out, by request id: their chat and the words they had last, for Ask again. */
  private timedOut = new Map<string, { key: string; words: string }>();
  /** Ask again's record, old request id to the new ask's id and the turn making it, written before the new ask is made, so a second
   *  Ask again for the same old ask gives the same new one and never prepares it twice. The record holds only while the new ask
   *  exists (`turnAsks`) or its turn is still on its way to making it: a turn that ends first (a stop, a Pause) leaves an id no card
   *  carries, which a later Ask again must not return (CodeRabbit on #846). */
  private askedAgain = new Map<string, { id: string; turn: Turn }>();
  /** The reply asks that have been made, by request id: what tells an Ask again record that its new ask really exists. */
  private turnAsks = new Set<string>();

  constructor(opts: MockHostOptions = {}) {
    this.now = opts.now ?? (() => Date.now() / 1000);
    this.pace = opts.pace ?? 1;
    this.mind = opts.buddy ?? new AgentBuddy(() => NO_AGENTS);
    this.customTitleRun = opts.titleRun;
    this.hasExternalChatLog = opts.chatLog !== undefined;
    const chatLogHost = opts.chatLog ?? createMemoryChatLogHost();
    this.localChats = new LocalChatStore(() => chatLogHost);
    this.powers = "powersStore" in opts ? new PracticePowers(opts.powersStore) : new PracticePowers();
    this.reset();
    if (this.hasExternalChatLog) {
      this.unsubLocalChats.push(
        onBeforeLocalChatsDeleteAll(() => this.prepareDeleteAllLocalBuddyChats()),
        onLocalChatsDeletedAll(() => this.finishDeleteAllLocalBuddyChats()),
      );
    }
    // what answers Buddy changed (an agent installed or removed): the model line says so at the next read of the team
    this.mind.onWho(() => {
      if (!this.models.buddy) return;
      this.models.buddy = { ...this.models.buddy, ...this.mind.who() };
      this.broadcast({ event: "bots.update", bot: "buddy" });
    });
    // what Buddy's chat boxes offer, or one of them chose, changed: the app reads the boxes it shows again
    this.mind.onBox(() => this.broadcast({ event: "agent.box", bot: "buddy" }));
  }

  /** Settles once the first look for a coding agent has, so the first read of the team names what answers Buddy. */
  ready(): Promise<void> {
    return this.mind.ready();
  }

  /** Back to the staged start: every turn stops, every ask is forgotten. */
  reset(): void {
    this.hostGen += 1;
    this.threadGen.clear();
    this.mind?.closeAll();
    this.agentAsks = new InMemoryApprovalStore();
    this.replyAsks.clear();
    this.timedOut.clear();
    this.askedAgain.clear();
    this.turnAsks.clear();
    this.removalAsks.clear();
    this.consumedRemovals.clear();
    // What a person renamed or deleted in Connected is staged state too: a reset brings every item back as seeded, and an ask
    // opened before it names nothing now.
    this.madeNames.clear();
    this.madeGone.clear();
    this.madeAsks.clear();
    for (const t of Object.values(this.turns)) t.timers.forEach(clearTimeout);
    for (const h of this.late) clearTimeout(h);
    this.late.clear();
    const boot = this.now();
    this.bots = Object.fromEntries(BOT_SEED.map((b) => [b.name, { ...b, running: false }]));
    // Only non-Buddy sample bots keep in-memory history; Buddy's real-AI chats live in `~/.manut/chats` (item 400).
    this.history = Object.fromEntries(
      BOT_SEED.filter((b) => b.name !== "buddy").map((b) => [
        b.name,
        (HISTORY_SEED[b.name] ?? []).map(([role, text, ago, job], i) => ({
          id: `seed-${b.name}-${i}`,
          role,
          text,
          ts: boot - ago,
          ...(job ? { job: { ...job } } : {}),
        })),
      ]),
    );
    this.localChats.clearEphemeral();
    this.buddyWrote = false;
    // Buddy's model is whatever answers it, the person's own coding agent; it has no reasoning level of the demo's
    this.models = Object.fromEntries(
      BOT_SEED.map((b) => [b.name, b.name === "buddy" ? { ...this.mind.who(), reasoning: "" } : { model: b.model, provider: b.provider, reasoning: b.reasoning }]),
    );
    this.avatars = {};
    this.turns = {};
    this.queues = {};
    this.pending = new Map();
    this.asked = new Map();
    this.folders = new Map();
    this.threadHistory = new Map();
    this.seq = 0;
    this.paused = null;
    this.pausedAlone = new Map();
    this.givenDemoJobs.clear();
    this.jobs = JOB_SEED.map((j) => {
      const steps = j.steps.map(([stage, ago]) => ({ stage, at: boot - ago }));
      const last = steps[steps.length - 1];
      return {
        id: j.id,
        title: j.title,
        bot: j.bot,
        stage: last.stage,
        at: last.at,
        goal: j.goal,
        again: j.again,
        steps,
        summary: j.summary,
        recipients: j.recipients.map((r) => ({ ...r })),
        costSatang: j.costSatang,
        tookSeconds: j.tookSeconds,
        trace: j.trace.map((t) => ({ ...t })),
        ...(j.draft ? { draft: j.draft } : {}),
        ...(j.planned?.length ? { plannedSteps: [...j.planned] } : {}),
      };
    });
    this.planGen += 1;
    for (const j of this.jobs) if (j.plannedSteps?.length) this.armPlanned(j.id, this.planGen);
    this.activity = ACTIVITY_SEED.map(({ ago, ...e }) => ({ ...e, text: e.text ? { ...e.text } : null, at: boot - ago }));
    this.memory = MEMORY_SEED.reduce((state, s) => {
      const at = Math.round((boot - s.ago) * 1000);
      const against = s.against === undefined ? undefined : state.facts.find((f) => f.text === s.against)?.id;
      if (s.against !== undefined && against === undefined) throw new Error(`the staged fact "${s.text}" disagrees with no staged fact`);
      const learned = propose(state, s.text, s.source, at, against);
      if (!learned.ok) throw new Error(`the staged fact "${s.text}" was refused: ${learned.reason}`);
      if (!s.sourceChanged) return learned.state;
      const doubted = sourceChanged(learned.state, learned.fact.id, at);
      if (!doubted.ok) throw new Error(`the staged fact "${s.text}" could not be doubted: ${doubted.reason}`);
      return doubted.state;
    }, emptyState());
    this.shop = OWN_SHOP;
    this.shopAsks = new Map();
    this.jobAsks = new Map();
    this.nextDone = new Map();
    this.made = [];
    this.vault = new PracticeVault(boot);
    this.people = new PracticePeople(boot);
    this.helped = new PracticeHelperPlace();
    this.google = new PracticeGoogle(boot, readPracticeGoogleStart());
    this.consent = new PracticeConsent(OWN_SHOP, boot);
    this.workspace = new MockWorkspace(OWN_SHOP);
    this.answerStyle = new PracticeAnswerStyle(OWN_SHOP, HELPED_SHOP, boot);
    this.runPresses = new Map();
    this.routineCreateIds.clear();
    this.promoDrafts.clear();
    this.promoPublishAsks.clear();
    this.promoPublishOps.clear();
    this.powers.reset();
    this.routines = ROUTINE_SEED.map((input) => {
      const made = createRoutine(input);
      if (!made.ok) throw new Error(`the staged routine "${input.name}" was refused: ${made.reason}`);
      return { routine: made.routine, enabled: true, ...(made.routine.id === "night-replies" ? { offer: OFFER_SEED } : {}) };
    });
  }

  subscribe(fn: (ev: MockEvent) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /** Answer one request, or throw the `OpError` that refuses it. */
  handle(op: string, params: Record<string, unknown> = {}): unknown {
    if (!Object.prototype.hasOwnProperty.call(this.ops, op)) throw new OpError("unknown_op", `no such op: ${op}`);
    if (this.shop === HELPED_SHOP) {
      const shown = this.helpedView(op, params);
      if (shown !== undefined) return shown;
    }
    if (op === "approval.respond" || op === "clarify.respond") {
      const answered = this.answerAgent(op, params);
      if (answered !== undefined) return answered;
    }
    return (this.ops[op as keyof AllOps] as (p: unknown) => unknown)(params);
  }

  /** While the person views Noi Photography, the sample shop they help at: Buddy alone, with the requests, as a helper's shop
   *  shows on the connected runtime (its session reads only what waits there); the demo team's lists are empty, and its
   *  writes are refused in words. Undefined for an op answered as usual. */
  private helpedView(op: string, p: Record<string, unknown>): unknown {
    switch (op) {
      case "bots.list":
        return { bots: [this.publicBot(this.bots.buddy)] };
      case "chat.open": {
        if (p.bot !== "buddy") throw new OpError("unknown_bot", `no bot named ${String(p.bot)}`);
        const m = this.models.buddy;
        this.replayShopAsks();
        return { session_id: "main-buddy-ran-pa-noi", messages: [{ id: "ran-pa-noi-intro", role: "assistant", text: HELPED_INTRO, ts: this.now() }], running: false, model: m.model, provider: m.provider, reasoning: m.reasoning };
      }
      case "thread.list":
        return { threads: [] };
      case "routines.list":
        return { routines: [] };
      case "automations.list":
        return { automations: [] };
      case "jobs.list":
        return { jobs: [] };
      case "activity.list":
        return { events: [], keptMonths: ACTIVITY_KEPT_MONTHS };
      case "chat.send":
      case "chat.steer":
      case "thread.create":
      case "thread.rename":
      case "thread.auto_title":
      case "automations.add":
      case "team.pause":
      case "team.pauseMember":
      case "team.resumeMember":
      case "jobs.stop":
        throw new OpError("not_yet", HELPED_REFUSAL);
      // What a member may do is the owner's to choose (item 237m), and a helper neither reads nor changes it.
      case "team.powers":
      case "team.setPower":
        throw new OpError("not_owner", t("powers.notOwner"));
    }
    return undefined;
  }

  /** The sample shops' requests still waiting go out again after a reply, as a runtime replays its asks. */
  private replayShopAsks(): void {
    const waiting = [...this.shopAsks.values()].map((a) => a.ev);
    if (waiting.length) this.soon(() => waiting.forEach((e) => this.broadcast(e)));
  }

  /** /shops: the sample shops' requests arrive in Buddy's chat, and Needs you shows them, each naming its shop. */
  private scriptShops(key: string): void {
    this.schedule(key, [
      [
        150,
        () => {
          for (const a of sampleAsks("buddy", this.now())) {
            this.shopAsks.set(a.ev.request_id, a);
            this.broadcast(a.ev);
          }
        },
      ],
      [250, () => this.say(key, SHOPS_SAID)],
      [350, () => this.endTurn(key, "done")],
    ]);
  }

  /** An answer to a sample shop's request: taken once when the person's role there may decide its kind, as approval-core
   *  decides on the connected runtime; otherwise refused in the words its card says. */
  private answerShopAsk(id: string, choice: ApprovalChoice): Record<string, never> {
    const waiting = this.shopAsks.get(id);
    if (!waiting) throw new OpError("not_found", `no pending approval ${id}`);
    if (!waiting.ev.choices.includes(choice)) throw new OpError("not_permitted", `Only ${waiting.shop.owner} can decide this`);
    this.shopAsks.delete(id);
    this.settleJobAsk(id, choice);
    return {};
  }

  /** A helper passing a sample request on to its owner, with a note: once, for a request only the owner decides. */
  private passOnShopAsk(id: string, note: unknown): { passed_on: { name: string; note: string; at: number } } {
    const waiting = this.shopAsks.get(id);
    if (!waiting) throw new OpError("not_found", `no pending approval ${id}`);
    // in the order the API refuses: only a helper passes a request on, one they may decide stays theirs, and once only
    if (waiting.shop.role !== "helper") throw new OpError("not_a_helper", "Only a helper passes a request on");
    if (waiting.ev.passed_on) throw new OpError("already_passed", `Already passed on to ${waiting.shop.owner}`);
    if (!waiting.ev.pass_on) throw new OpError("decide_yourself", "You can decide this one yourself");
    const text = typeof note === "string" ? note.trim() : "";
    if (!text || [...text].length > 500) throw new OpError("bad_note", "Write a note of 1 to 500 characters");
    const passed = { name: "", note: text, at: this.now() };
    const { pass_on: _gone, ...ev } = waiting.ev;
    this.shopAsks.set(id, { ...waiting, ev: { ...ev, passed_on: passed } });
    return { passed_on: passed };
  }

  // ---- helpers ----------------------------------------------------------------------------------------------

  private nextId(prefix: string): string {
    return `${prefix}-${++this.seq}`;
  }

  private broadcast(ev: MockEvent): void {
    for (const fn of [...this.listeners]) fn(ev);
  }

  /** An event of the chat `key` (a bot's main chat, or one of its folder chats or threads). */
  private ev(key: string, event: BridgeEvent["event"], fields: Record<string, unknown> = {}): void {
    const [bot, session] = splitKey(key);
    if (session !== undefined && event === "bot.status") return; // a thread never moves the bot's own status
    const out = (session !== undefined ? { event, bot, session, ...fields } : { event, bot, ...fields }) as unknown as BridgeEvent;
    if (out.event === "approval.request" || out.event === "clarify.request") this.asked.set(out.request_id, out);
    this.broadcast(out);
  }

  /** After the reply: an event a real runtime would send once the request has been answered. */
  private soon(fn: () => void): void {
    const h = setTimeout(() => {
      this.late.delete(h);
      fn();
    }, 0);
    this.late.add(h);
  }

  private needBot(p: { bot?: unknown }): BotSeed & { running: boolean } {
    if (typeof p.bot !== "string" || !p.bot) throw new OpError("bad_request", "missing bot");
    const b = this.bots[p.bot];
    if (!b) throw new OpError("unknown_bot", `no bot named ${p.bot}`);
    if (b.status === "offline") throw new OpError("bot_offline", `${p.bot} is offline`);
    return b;
  }

  private needFolder(session: unknown, bot: string): Folder {
    const f = typeof session === "string" ? this.folders.get(session) : undefined;
    if (!f || !f.open || f.bot !== bot) throw new OpError("not_found", "no such folder chat");
    return f;
  }

  private needThread(thread: unknown, bot: string): Folder {
    if (typeof thread !== "string" || !thread) throw new OpError("bad_request", "missing thread");
    const f = this.folders.get(thread);
    if (!f || !f.thread || f.archived || f.bot !== bot) throw new OpError("not_found", "no such thread");
    return f;
  }

  private needText(v: unknown, name: string): string {
    if (typeof v !== "string" || !v) throw new OpError("bad_request", `missing ${name}`);
    return v;
  }

  /** The chat an op acts on: the bot's main chat, or the folder chat or thread `session` names. */
  private target(p: { bot?: unknown; session?: unknown }): string {
    const b = this.needBot(p);
    if (p.session === undefined) return b.name;
    this.needFolder(p.session, b.name);
    return turnKey(b.name, p.session as string);
  }

  private publicBot(b: BotSeed & { running: boolean }): Bot {
    const m = this.models[b.name];
    return {
      name: b.name,
      display_name: b.display_name,
      is_default: b.is_default,
      description: b.description,
      status: b.status,
      running: b.running,
      model: m.model,
      provider: m.provider,
      avatar_rev: this.avatars[b.name]?.rev ?? null,
      ...(this.stoppedByPause(b.name) ? { paused: true } : {}),
      ...(this.paused !== null && !b.is_default ? { paused_with_everyone: true } : {}),
    };
  }

  // ---- Mission Control -------------------------------------------------------------------------------------------

  /** Pause everyone stops every member but the lead, who keeps answering so the owner can ask why it is paused; a member the
   *  owner paused alone is stopped the same way. */
  private stoppedByPause(bot: string): boolean {
    return (!!this.paused || this.pausedAlone.has(bot)) && !!this.bots[bot] && !this.bots[bot].is_default;
  }

  /** Schedules the next planned step of job `id`, for the staged start `gen`. A start that has since been reset (every timer is
   *  cleared then, and `gen` has moved) does nothing, so a late timer never writes into the new start's jobs. */
  private armPlanned(id: string, gen: number): void {
    const h = setTimeout(() => {
      this.late.delete(h);
      if (gen !== this.planGen) return;
      const job = this.jobs.find((j) => j.id === id);
      // A job that ended or was stopped has no later steps (they never outlive it), and one held by a pause keeps its plan and
      // waits for the hold to end.
      if (!job?.plannedSteps?.length) return;
      if (job.stage !== "working") {
        if (job.stage === "paused" || this.heldSince(job) !== null) this.armPlanned(id, gen);
        else delete job.plannedSteps;
        return;
      }
      if (this.heldSince(job) !== null) {
        this.armPlanned(id, gen);
        return;
      }
      const [next, ...rest] = job.plannedSteps;
      const running = job.trace.at(-1);
      if (running?.result === "running") running.result = "pass";
      job.trace.push({ tool: "practice.step", found: next, ms: 0, costSatang: null, tokens: null, result: "running" });
      if (rest.length) {
        job.plannedSteps = rest;
        this.armPlanned(id, gen);
      } else {
        delete job.plannedSteps;
        if (this.givenDemoJobs.has(job.id)) this.finishGivenDemoJob(id, gen);
      }
    }, PLANNED_STEP_MS * this.pace);
    this.late.add(h);
  }

  /** Completes a `/give` demo job in `drafted` once its final planned step runs (item 383n). */
  private finishGivenDemoJob(id: string, gen: number): void {
    const h = setTimeout(() => {
      this.late.delete(h);
      if (gen !== this.planGen) return;
      const job = this.jobs.find((j) => j.id === id);
      if (!job || job.stage !== "working") return;
      if (this.heldSince(job) !== null) {
        this.finishGivenDemoJob(id, gen);
        return;
      }
      const running = job.trace.at(-1);
      if (running?.result === "running") running.result = "pass";
      const at = this.now();
      job.tookSeconds = Math.max(1, Math.round(at - (job.steps[0]?.at ?? at)));
      this.moveJob(job, "drafted", at);
    }, PLANNED_STEP_MS * this.pace);
    this.late.add(h);
  }

  /** Parses `/give [reply|post|books|nam|pim|ton] [optional goal]` and creates a bounded simulated job + given-work line (item 383n). */
  private giveDemoJob(
    key: string,
    chatId: string,
    text: string,
    shop: string,
    folder: Folder | null,
    inputId: string,
  ): { input_id: string; given: { line: Msg } } {
    const rawArgs = text.slice("/give".length).trim();
    const firstWord = rawArgs.split(/\s+/, 1)[0]?.toLowerCase() ?? "";
    const lower = rawArgs.toLowerCase();
    let bucket: keyof typeof GIVEN_DEMO_SEED = "reply";
    let stripFirst = false;
    if (firstWord === "post" || firstWord === "pim") {
      bucket = "post";
      stripFirst = true;
    } else if (firstWord === "books" || firstWord === "ton") {
      bucket = "books";
      stripFirst = true;
    } else if (firstWord === "reply" || firstWord === "nam") {
      bucket = "reply";
      stripFirst = true;
    } else if (/\b(post|caption|instagram|facebook)\b/.test(lower)) {
      bucket = "post";
    } else if (/\b(books|invoice|invoices|summary|receipt)\b/.test(lower)) {
      bucket = "books";
    }
    const template = GIVEN_DEMO_SEED[bucket];
    const member = template.member;
    if (!Object.hasOwn(this.bots, member)) throw new OpError("member_off", t("job.redo.memberOff"));
    if (this.paused) throw new OpError("paused", t("rt.chat.askTeamPaused"));
    if (this.pausedAlone.has(member)) {
      throw new OpError("paused", t("rt.chat.askMemberPaused", { who: this.bots[member]?.display_name ?? member }));
    }
    const powerId = Object.hasOwn(STAGED_ASK_POWER, member) ? STAGED_ASK_POWER[member] : undefined;
    if (powerId && this.neverNow({ bot: member, id: powerId, shop, gen: 0 })) {
      throw new OpError("power_never", this.neverLine(powerId));
    }

    const customBody = (stripFirst ? rawArgs.slice(firstWord.length).trim() : rawArgs).trim();
    const maskedGoal = customBody ? maskSecrets(customBody).slice(0, MAX_GIVEN_DEMO_TEXT).trim() : "";
    const title = maskedGoal ? firstWords(maskedGoal) : template.title;
    const goal = maskedGoal || template.goal;

    this.trimGivenDemoJobs();

    const at = this.now();
    const jobId = this.nextId("demo-job");
    const job: Job = {
      id: jobId,
      title,
      bot: member,
      stage: "working",
      at,
      rev: 1,
      goal,
      again: null,
      steps: [{ stage: "working", at }],
      summary: template.summary,
      recipients: [],
      costSatang: 0,
      tookSeconds: null,
      trace: [{ tool: "practice.start", found: template.firstFound, ms: 0, costSatang: null, tokens: null, result: "running" }],
      draft: template.draft,
      plannedSteps: [...template.planned],
    };
    this.jobs.push(job);
    this.givenDemoJobs.add(jobId);
    this.armPlanned(jobId, this.planGen);
    this.broadcast({ event: "bots.update", bot: member });

    const line: Msg = {
      id: this.nextId("given"),
      role: "assistant",
      text: "",
      ts: at,
      job: { id: jobId, draft: false },
      given: { kind: template.kind, member },
    };
    this.buddyWrote = true;
    this.localChats.pushEphemeral(chatId, { id: makeEntryId("u"), role: "user", text, ts: at });
    this.localChats.pushEphemeral(chatId, line);
    if (folder && folder.thread && !folder.title) {
      folder.title = title;
      const session = splitKey(key)[1]!;
      this.soon(() => this.broadcast({ event: "session.title", bot: "buddy", session, title }));
    }
    return { input_id: inputId, given: { line } };
  }

  /** Keeps Practice `/give` demo jobs (including restarts) bounded by `MAX_GIVEN_DEMO_JOBS`, preferring non-working jobs first. */
  private trimGivenDemoJobs(keepId?: string): void {
    while (this.givenDemoJobs.size >= MAX_GIVEN_DEMO_JOBS) {
      let evictId: string | undefined;
      for (const candidateId of this.givenDemoJobs) {
        if (candidateId === keepId) continue;
        const candidate = this.jobs.find((j) => j.id === candidateId);
        if (!candidate || candidate.stage !== "working") {
          evictId = candidateId;
          break;
        }
      }
      if (!evictId) {
        for (const candidateId of this.givenDemoJobs) {
          if (candidateId !== keepId) {
            evictId = candidateId;
            break;
          }
        }
      }
      if (!evictId) break;
      this.givenDemoJobs.delete(evictId);
      const idx = this.jobs.findIndex((j) => j.id === evictId);
      if (idx >= 0) this.jobs.splice(idx, 1);
    }
  }

  /** When a job was held, if it was: by Pause everyone, or by its member's own pause. */
  private heldSince(j: Job): number | null {
    if (this.paused?.stopped.includes(j.id)) return this.paused.since;
    const alone = this.pausedAlone.get(j.bot);
    return alone?.stopped.includes(j.id) ? alone.since : null;
  }

  /** Stops `bot`'s turns at once, as Pause everyone does for every member, except one that waits on the owner's answer, which
   *  keeps waiting: a pause answers and cancels nothing the member asked. */
  private stopTurnsOf(bot: string | null): void {
    for (const key of Object.keys(this.turns)) {
      const who = splitKey(key)[0];
      if ((bot !== null && who !== bot) || !this.stoppedByPause(who)) continue;
      if ([...this.pending.values()].some((w) => w.key === key)) continue;
      this.endTurn(key, "interrupted");
    }
  }

  /** The member a one-member pause names: a member of the team, never the lead, who is paused only with everyone. */
  private memberToPause(member: unknown): string {
    const name = this.needText(member, "member");
    // An own-property check: "constructor" and the like are on every object but are no member.
    if (!Object.hasOwn(this.bots, name) || this.bots[name].is_default) throw new OpError("not_found", t("team.members.notOn"));
    return name;
  }

  /** Refuses what a pause holds. An answer to what a member asked (`answering`) is held by Pause everyone only, as the canvas
   *  draws it: a member paused alone keeps its asks answerable, since pausing one member answers and cancels nothing. */
  private refusePaused(bot: string, answering = false): void {
    if (!this.stoppedByPause(bot)) return;
    if (this.paused) throw new OpError("paused", PAUSED);
    if (!answering) throw new OpError("paused", t("team.pauseOne.refused", { name: this.bots[bot]?.display_name ?? bot }));
  }

  /** A job as the runtime reports it now: one that Pause everyone stopped reads "paused" from the moment of the pause. A job
   *  that ended badly lists what Practice can do next for it (item 237o). */
  /** Everything the sample jobs made (item 237q), each with its job's stage and time now: still working with nothing to show is
   *  `making`; a post or page that went out is `live`; one that went only to the owner, was checked, or was kept by a job that
   *  drafted only (Ton's price list, item 237q3, as Connected tags what a job kept) is `done`; anything else waits for the owner,
   *  `draft`. The chat is the job's member's, with the job beside it. */
  private madeItems(): MadeItem[] {
    const seeds = new Map(JOB_SEED.map((s) => [s.id, s.made ?? []] as const));
    return this.jobs.flatMap((raw) => {
      const job = this.jobView(raw);
      return (seeds.get(job.id) ?? []).map((m, i): MadeItem => {
        const status: MadeStatus = !m.body
          ? "making"
          : job.stage === "sent" || job.stage === "checked" || job.stage === "drafted"
            ? (m.kind === "post" || m.kind === "page") && job.recipients.length > 0 ? "live" : "done"
            : "draft";
        const id = `${job.id}:${i}`;
        return { id, kind: m.kind, title: this.madeNames.get(id) ?? m.title, who: job.bot, at: job.at, status,
          body: m.body ? copy(m.body) : null, chat: { bot: job.bot, job: job.id }, changeable: true };
      });
    }).filter((item) => !this.madeGone.has(item.id));
  }

  // Practice's Rename and Delete (item 237q2): the sample's own, kept in memory, never anywhere else. Delete goes through the same
  // three steps as on Connected (an ask naming the exact item, the person's answer, then the delete), so the page shows the same
  // ask; a yes deletes only the sample item from this list. A sample post that went out is only taken off the list too.
  private readonly madeNames = new Map<string, string>();
  private readonly madeGone = new Set<string>();
  private madeAskSeq = 0;
  private readonly madeAsks = new Map<string, { item: string; name: string; state: "open" | "yes" | "no" | "spent" }>();
  private readonly promoDrafts = new Map<string, { text: string; imageVersion: string; draftRevision: number; acceptedAt: number }>();
  private readonly promoPublishAsks = new Map<
    string,
    {
      shop: string;
      record: ApprovalRecord;
      opId?: string;
      consumedAt?: number;
      execution?: PromoPublishExecution;
    }
  >();
  private readonly promoPublishOps = new Map<string, string>();

  /** The sample item `id` of the workspace `shop`, which must be the sample workspace still shown. */
  private madeItem(shop: unknown, id: unknown): MadeItem {
    if (shop !== this.shop || this.shop !== OWN_SHOP) throw new OpError("shop_moved", t("team.shopMoved"));
    const item = this.madeItems().find((one) => one.id === id);
    if (!item) throw new OpError("not_found", t("made.err.gone"));
    return item;
  }

  private madeRename(p: { shop: string; id: string; name: string; was: string }): { id: string; name: string } {
    const item = this.madeItem(p.shop, p.id);
    if (typeof p.name !== "string" || madeNameRefusal(p.name) !== null) throw new OpError("invalid_name", t("made.err.name"));
    const name = p.name.trim();
    if (item.title === name) return { id: item.id, name };
    if (item.title !== p.was) throw new OpError("made_changed", t("made.err.changed"));
    this.madeNames.set(item.id, name);
    return { id: item.id, name };
  }

  private madeRemoval(p: { shop: string; id: string; name: string }): { id: string; revision: number } {
    const item = this.madeItem(p.shop, p.id);
    if (item.title !== p.name) throw new OpError("made_changed", t("made.err.changed"));
    // A counter a reset leaves alone: an id counted from the ask map would start again at 1, and an approval an earlier ask
    // was given would then settle a new one for another item (CodeRabbit on #943).
    const id = `practice-removal-${++this.madeAskSeq}`;
    this.madeAsks.set(id, { item: item.id, name: item.title, state: "open" });
    return { id, revision: 1 };
  }

  private madeDecide(p: { approval: { id: string; revision: number }; approve: boolean }): Record<string, never> {
    const ask = this.madeAsks.get(p.approval?.id);
    if (!ask || p.approval.revision !== 1) throw new OpError("approval_not_found", t("art.err.notSettled"));
    if (ask.state !== "open") throw new OpError("already_decided", t("art.err.notSettled"));
    ask.state = p.approve ? "yes" : "no";
    return {};
  }

  private madeRemove(p: { ask: string }): { id: string } {
    const ask = this.madeAsks.get(p.ask);
    if (!ask || ask.state !== "yes") throw new OpError("not_settled", t("art.err.notSettled"));
    const item = this.madeItem(this.shop, ask.item);
    if (item.title !== ask.name) throw new OpError("made_changed", t("made.err.changed"));
    ask.state = "spent";
    this.madeGone.add(item.id);
    return { id: item.id };
  }

  private promoRole(shop: string): Role {
    return shop === OWN_SHOP ? "owner" : "helper";
  }

  private madeDraftAccept(p: MadeOps["made.draftAccept"]["params"]): MadeOps["made.draftAccept"]["result"] {
    if (p.shop !== this.shop || this.promoRole(p.shop) !== "owner") throw new OpError("owner_only", t("made.err.ownerOnly"));
    const now = this.now();
    const prev = this.promoDrafts.get(p.id);
    if (prev && p.draftRevision < prev.draftRevision) throw new OpError("changed", t("made.promo.changed"));
    const changed = !prev || prev.text !== p.text || prev.imageVersion !== p.imageVersion || prev.draftRevision !== p.draftRevision;
    this.promoDrafts.set(p.id, { text: p.text, imageVersion: p.imageVersion, draftRevision: p.draftRevision, acceptedAt: now });
    let revisedApproval: { id: string; revision: number } | undefined;
    if (changed) {
      for (const [approvalId, stored] of this.promoPublishAsks.entries()) {
        const d = stored.record.request.detail as PromoPublishApproval["detail"] | undefined;
        if (stored.shop !== p.shop || !d || d.madeId !== p.id || stored.record.status !== "pending") continue;
        const { result, next } = reviseTransition(stored.record, {
          options: stored.record.request.options,
          detail: { ...d, text: p.text, imageVersion: p.imageVersion, draftRevision: p.draftRevision },
          expiresAt: stored.record.request.expiresAt,
        });
        if (result.ok && next) {
          this.promoPublishAsks.set(approvalId, { ...stored, record: next });
          revisedApproval = { id: approvalId, revision: next.request.revision };
        }
      }
    }
    return { id: p.id, draftRevision: p.draftRevision, acceptedAt: now, dispatchCount: 0, ...(revisedApproval ? { revisedApproval } : {}) };
  }

  private madePublishOpen(p: MadeOps["made.publishOpen"]["params"]): PromoPublishApproval {
    const role = this.promoRole(p.shop);
    if (p.shop !== this.shop || !mayDecide(role, "public_post")) throw new OpError("not_permitted", t("made.promo.ownerOnly"));
    if (!(PROMO_CHANNELS as readonly string[]).includes(p.channel) || !(PROMO_AUDIENCES as readonly string[]).includes(p.audience)) {
      throw new OpError("invalid_request", t("rt.change.refused"));
    }
    const now = this.now();
    const id = `practice-publish-${++this.madeAskSeq}`;
    const detail: PromoPublishApproval["detail"] = {
      action: "made.publish",
      madeId: p.id,
      text: p.text,
      channel: p.channel,
      audience: p.audience,
      imageVersion: p.imageVersion,
      draftRevision: p.draftRevision,
    };
    const { result, next } = openTransition(undefined, {
      id,
      kind: "public_post",
      detail,
      expiresAt: now + 10 * 60 * 1000,
      options: [
        { id: "publish", label: "Publish", effect: "approve" },
        { id: "cancel", label: "Cancel", effect: "decline" },
      ],
    }, now);
    if (!result.ok || !next) throw new OpError("unavailable", t("rt.change.refused"));
    this.promoPublishAsks.set(id, { shop: p.shop, record: next });
    return { id, kind: "public_post", revision: result.request.revision, expiresAt: result.request.expiresAt, detail };
  }

  private madePublishRevise(p: MadeOps["made.publishRevise"]["params"]): PromoPublishApproval {
    const role = this.promoRole(p.shop);
    if (p.shop !== this.shop || !mayDecide(role, "public_post")) throw new OpError("not_permitted", t("made.promo.ownerOnly"));
    const stored = this.promoPublishAsks.get(p.approval);
    if (!stored || stored.shop !== p.shop) throw new OpError("not_found", t("made.err.gone"));
    const d = stored.record.request.detail as PromoPublishApproval["detail"];
    const nextDetail: PromoPublishApproval["detail"] = { ...d, text: p.text, imageVersion: p.imageVersion, draftRevision: p.draftRevision };
    const { result, next } = reviseTransition(stored.record, {
      options: stored.record.request.options,
      detail: nextDetail,
      expiresAt: stored.record.request.expiresAt,
    });
    if (!result.ok || !next) throw new OpError("changed", t("made.promo.changed"));
    this.promoPublishAsks.set(p.approval, { ...stored, record: next });
    this.promoDrafts.set(d.madeId, { text: p.text, imageVersion: p.imageVersion, draftRevision: p.draftRevision, acceptedAt: this.now() });
    return { id: p.approval, kind: "public_post", revision: result.request.revision, expiresAt: result.request.expiresAt, detail: nextDetail };
  }

  private madePublishDecision(p: MadeOps["made.publishDecision"]["params"]): MadeOps["made.publishDecision"]["result"] {
    const role = this.promoRole(p.shop);
    if (p.shop !== this.shop || !mayDecide(role, "public_post")) throw new OpError("not_permitted", t("made.promo.ownerOnly"));
    const stored = this.promoPublishAsks.get(p.approval);
    if (!stored || stored.shop !== p.shop) throw new OpError("not_found", t("made.err.gone"));
    const { result, next } = decideTransition(stored.record, {
      requestId: p.approval,
      optionId: p.approve ? "publish" : "cancel",
      seenRevision: p.seenRevision,
      decidedBy: "practice-owner",
      role,
    }, { running: {}, now: this.now() });
    if (!result.ok) {
      if (result.refused === "changed") throw new OpError("changed", t("made.promo.changed"));
      if (result.refused === "not_permitted") throw new OpError("not_permitted", t("made.promo.ownerOnly"));
      if (result.refused === "expired") throw new OpError("approval_expired", t("made.err.expired"));
      throw new OpError(result.refused, t("rt.change.refused"));
    }
    if (!next) throw new OpError("unavailable", t("rt.change.refused"));
    const opId = p.approve ? `pubop-${++this.madeAskSeq}` : undefined;
    this.promoPublishAsks.set(p.approval, { ...stored, record: next, ...(opId ? { opId } : {}) });
    if (opId) this.promoPublishOps.set(opId, p.approval);
    return { decision: result.decision, ...(opId ? { opId } : {}) };
  }

  private madePublishExecute(p: MadeOps["made.publishExecute"]["params"]): PromoPublishExecution {
    const role = this.promoRole(p.shop);
    if (p.shop !== this.shop || !mayDecide(role, "public_post")) throw new OpError("not_permitted", t("made.promo.ownerOnly"));
    const stored = this.promoPublishAsks.get(p.approval);
    if (!stored || stored.shop !== p.shop) throw new OpError("not_found", t("made.err.gone"));
    const d = stored.record.request.detail as PromoPublishApproval["detail"];
    if (stored.execution && stored.execution.opId === p.opId && stored.execution.revision === p.seenRevision) {
      return { ...stored.execution, again: true };
    }
    if (stored.consumedAt !== undefined) throw new OpError("approval_consumed", t("made.promo.alreadyPublished"));
    if (stored.record.status !== "decided" || stored.opId !== p.opId || stored.record.request.revision !== p.seenRevision || d.madeId !== p.id) {
      throw new OpError("changed", t("made.promo.changed"));
    }
    const draft = this.promoDrafts.get(p.id);
    if (draft && (draft.draftRevision !== d.draftRevision || draft.text !== d.text || draft.imageVersion !== d.imageVersion)) {
      throw new OpError("changed", t("made.promo.changed"));
    }
    const now = this.now();
    const execution: PromoPublishExecution = {
      opId: p.opId,
      approval: p.approval,
      madeId: p.id,
      revision: p.seenRevision,
      draftRevision: d.draftRevision,
      channel: d.channel,
      audience: d.audience,
      imageVersion: d.imageVersion,
      status: "published_simulated",
      publishedAt: now,
      dispatchCount: 1,
      standingGrant: false,
    };
    this.promoPublishAsks.set(p.approval, { ...stored, consumedAt: now, execution });
    return { ...execution, again: false };
  }

  private madePublishStatus(p: MadeOps["made.publishStatus"]["params"]): PromoPublishStatus {
    const role = this.promoRole(p.shop);
    if (p.shop !== this.shop || !mayDecide(role, "public_post")) throw new OpError("not_permitted", t("made.promo.ownerOnly"));
    const approval = this.promoPublishOps.get(p.opId);
    const stored = approval ? this.promoPublishAsks.get(approval) : undefined;
    if (!stored || stored.shop !== p.shop) return { opId: p.opId, status: "not_found", publishedAt: null, dispatchCount: 0, standingGrant: false };
    const d = stored.record.request.detail as PromoPublishApproval["detail"];
    if (stored.execution) {
      return {
        opId: p.opId,
        approval,
        madeId: d.madeId,
        revision: stored.execution.revision,
        draftRevision: stored.execution.draftRevision,
        channel: stored.execution.channel,
        audience: stored.execution.audience,
        imageVersion: stored.execution.imageVersion,
        status: "published_simulated",
        publishedAt: stored.execution.publishedAt,
        dispatchCount: 1,
        standingGrant: false,
      };
    }
    const status = stored.record.status === "decided"
      ? (stored.record.decision.optionId === "publish" ? "pending" : "declined")
      : "pending";
    return {
      opId: p.opId,
      approval,
      madeId: d.madeId,
      revision: stored.record.request.revision,
      draftRevision: d.draftRevision,
      channel: d.channel,
      audience: d.audience,
      imageVersion: d.imageVersion,
      status,
      publishedAt: null,
      dispatchCount: 0,
      standingGrant: false,
    };
  }

  private jobView(j: Job): Job {
    // Planned steps never outlive the job's end: one that has ended is read without them, whatever the store still holds.
    if (j.plannedSteps && !(["proposed", "approved", "working", "paused"] as JobStage[]).includes(j.stage)) {
      const { plannedSteps: _gone, ...ended } = j;
      j = ended;
    }
    const since = this.heldSince(j);
    if (since === null) {
      // Practice has the road for every job that ended badly, so such a job lists what is left, even when that is nothing.
      const ended = j.stage === "failed" || j.stage === "partly" || j.stage === "cancelled";
      return copy(ended ? { ...j, next: this.nextFor(j) } : j);
    }
    return copy({ ...j, stage: "paused" as const, at: since, steps: [...j.steps, { stage: "paused" as const, at: since }] });
  }

  /** What Practice can do next for a job (item 237o): try its failed step again or skip it when it failed, try the failed part
   *  again when it was partly done, and start it again once the owner stopped it. A test replay sends nothing and is not run
   *  again from here, and a job whose failed step was skipped has nothing left to try. */
  private nextFor(j: Job): JobNextAct[] {
    if (j.id.includes("-test-")) return [];
    const failed = failedStep(j) !== -1;
    if (j.stage === "failed") return failed ? ["retry", "skip"] : [];
    if (j.stage === "partly") return failed ? ["retry"] : [];
    if (j.stage === "cancelled") return ["restart"];
    return [];
  }

  /** `jobs.next` (item 237o). The press's id is checked first, so a second delivery of a press that was done answers what it
   *  answered and does nothing more, even though the job has moved since. Then the pause, the view the press was made on, and
   *  whether the job offers the act. Nothing here sends: a step that sends raises a new request, and only the owner's yes to
   *  it moves the job on (`settleJobAsk`). */
  private nextJob(p: { job: string; act: JobNextAct; id: string; at: number }): { job: string; already: boolean } {
    const id = this.needText(p.job, "job");
    const press = this.needText(p.id, "id");
    const job = this.jobs.find((j) => j.id === id);
    if (!job) throw new OpError("not_found", `no job ${id}`);
    const done = this.nextDone.get(press);
    if (done !== undefined) return { job: done, already: true };
    if (!this.bots[job.bot]) throw new OpError("member_off", t("job.redo.memberOff"));
    this.refusePaused(job.bot);
    if (p.at !== this.jobView(job).at) throw new OpError("moved", t("job.practice.moved"));
    if (!this.nextFor(job).includes(p.act)) throw new OpError("not_offered", t("job.practice.notOffered"));
    const at = this.now();
    let shown = job.id;
    if (p.act === "skip") {
      job.trace[failedStep(job)].result = "skipped";
      this.moveJob(job, "partly", at);
    } else if (p.act === "retry") {
      const step = job.trace[failedStep(job)];
      if (sends(step.tool)) this.askForJob(job, step.tool, "retry", at);
      else {
        job.trace.push({ tool: step.tool, found: t("job.practice.again"), ms: 0, costSatang: null, tokens: null, result: "running" });
        this.moveJob(job, "working", at);
        job.tookSeconds = null;
      }
    } else {
      // A stopped job starts again as a new run, and the old one is kept as it was (flows/team.md, "Do it again").
      this.seq += 1;
      const tool = job.trace.find((s) => sends(s.tool))?.tool ?? null;
      const run: Job = {
        ...copy(job),
        id: `${job.id}-run-${this.seq}`,
        stage: "working",
        at,
        steps: [],
        recipients: job.recipients.map((r) => ({ name: r.name, status: "waiting" as const })),
        costSatang: 0,
        tookSeconds: null,
        trace: [],
      };
      delete run.plannedSteps;
      delete run.unsent;
      const isGivenDemo = this.givenDemoJobs.has(job.id);
      if (isGivenDemo) this.trimGivenDemoJobs(job.id);
      this.jobs.push(run);
      if (isGivenDemo) this.givenDemoJobs.add(run.id);
      shown = run.id;
      if (tool) this.askForJob(run, tool, "restart", at);
      else {
        run.trace.push({ tool: job.trace[0]?.tool ?? "start", found: t("job.practice.again"), ms: 0, costSatang: null, tokens: null, result: "running" });
        this.moveJob(run, "working", at);
        if (isGivenDemo) this.finishGivenDemoJob(run.id, this.planGen);
      }
    }
    this.nextDone.set(press, shown);
    if (this.nextDone.size > NEXT_DONE_MAX) this.nextDone.delete(this.nextDone.keys().next().value!);
    return { job: shown, already: false };
  }

  /** A job reaches `stage` at `at`, as its timeline says, advancing `rev` monotonically. The app is told that its member changed, as the
   *  connected runtime tells it: My team and the side menu say what the member's jobs come to (item 381a). */
  private moveJob(job: Job, stage: JobStage, at: number): void {
    job.stage = stage;
    job.at = at;
    job.rev = (job.rev ?? 1) + 1;
    job.steps.push({ stage, at });
    this.broadcast({ event: "bots.update", bot: job.bot });
  }

  /** A step that sends asks the owner again, with a new request of its own (flows/approvals.md: never an earlier answer). */
  private askForJob(job: Job, tool: string, why: JobAsk["why"], at: number): void {
    const request = this.nextId("job-ask");
    const words = why === "routine" ? t("routines.run.ask", { title: job.title }) : t("job.practice.ask", { title: job.title });
    const ask = ownAsk(job.bot, /post/i.test(tool) ? "public_post" : "message", request, words, at);
    this.shopAsks.set(request, ask);
    this.jobAsks.set(request, { job: job.id, tool, why });
    this.moveJob(job, "proposed", at);
    this.broadcast(ask.ev);
  }

  /** The owner's answer to a request a job raised again: yes sends the step (a retried send now goes; a run started again
   *  works), no sends nothing and leaves the job as it ended, for the owner to try again or leave. */
  private settleJobAsk(request: string, choice: ApprovalChoice): void {
    const asked = this.jobAsks.get(request);
    this.jobAsks.delete(request);
    const job = asked && this.jobs.find((j) => j.id === asked.job);
    if (!asked || !job) return;
    const at = this.now();
    const yes = choice !== "deny";
    if (asked.why === "restart") {
      if (yes) {
        this.moveJob(job, "approved", at);
        job.trace.push({ tool: asked.tool, found: t("job.practice.again"), ms: 0, costSatang: null, tokens: null, result: "running" });
        this.moveJob(job, "working", at);
      } else this.moveJob(job, "cancelled", at);
      return;
    }
    // A routine's run that asked first: no sends nothing, and the run's job ends cancelled.
    if (asked.why === "routine" && !yes) {
      this.moveJob(job, "cancelled", at);
      return;
    }
    if (yes) {
      this.moveJob(job, "approved", at);
      job.trace.push({ tool: asked.tool, found: t("job.practice.sent"), ms: 0, costSatang: null, tokens: null, result: "pass" });
      for (const r of job.recipients) if (r.status === "failed") r.status = "delivered";
      this.moveJob(job, "sent", at);
      const who = this.bots[job.bot]?.display_name ?? job.bot;
      this.activity.unshift({
        id: `retry-${request}`,
        at,
        who: job.bot,
        kind: /post/i.test(asked.tool) ? "post" : "msg",
        title: `${who} sent ${job.title}`,
        item: job.title,
        job: job.id,
        approval: t("rt.ev.youApproved"),
        status: /post/i.test(asked.tool) ? "posted" : "sent",
        where: /post/i.test(asked.tool) ? "Instagram" : "Studio email",
        undo: "No. Sent messages can't be taken back.",
        note: "",
        text: null,
      });
    } else {
      job.trace.push({ tool: asked.tool, found: t("job.practice.notSent"), ms: 0, costSatang: null, tokens: null, result: "fail" });
      const before = [...job.steps].reverse().find((s) => s.stage === "failed" || s.stage === "partly")?.stage ?? "failed";
      this.moveJob(job, before, at);
    }
  }

  /** Replay as a test: the job done again as a new one that drafts and sends nothing. It writes to nobody, so it has no
   *  recipients, and it is not a rule to keep, so it offers no "Do this whenever". Its one trace step says what it did instead of
   *  copying the first job's sends, which a test never makes. Practice spends nothing on it. A paused member starts nothing new,
   *  as Pause everyone promises, so the replay is refused while the job's member is held. */
  private replayJob(id: string): Job {
    const from = this.jobs.find((j) => j.id === id);
    if (!from) throw new OpError("not_found", `no job ${id}`);
    this.refusePaused(from.bot);
    const at = this.now();
    const who = this.bots[from.bot]?.display_name ?? from.bot;
    this.seq += 1;
    const job: Job = {
      id: `${from.id}-test-${this.seq}`,
      title: t("job.replayTitle", { title: from.title }),
      bot: from.bot,
      stage: "drafted",
      at,
      goal: from.goal,
      again: null,
      steps: [
        { stage: "proposed", at },
        { stage: "drafted", at },
      ],
      summary: t("job.replaySummary", { who }),
      recipients: [],
      costSatang: 0,
      tookSeconds: 0,
      trace: [{ tool: "replay.practice", found: t("job.replayTrace"), ms: 0, costSatang: null, tokens: null, result: "pass" }],
    };
    this.jobs.push(job);
    return copy(job);
  }

  /** The jobs running now, or while paused the ones that were running when it began. */
  private runningJobs(): Job[] {
    return this.jobs.filter((j) => (this.paused ? this.paused.stopped.includes(j.id) : j.stage === "working"));
  }

  private teamState(): TeamState {
    const running: PausedJob[] = this.runningJobs().map((j) => ({
      id: j.id,
      title: j.title,
      bot: j.bot,
      out: j.recipients.length ? { sent: j.recipients.filter((r) => r.status !== "waiting").length, total: j.recipients.length } : null,
    }));
    return {
      paused: !!this.paused,
      since: this.paused?.since ?? null,
      members: Object.values(this.bots).filter((b) => !b.is_default).map((b) => b.name),
      routines: this.routines.filter((r) => r.enabled).length,
      running,
      pausedMembers: Object.fromEntries([...this.pausedAlone].map(([bot, held]) => [bot, held.since])),
    };
  }

  /** Every member the pause changed learns of it the way a real runtime would say a member changed. */
  private tellMembers(): void {
    for (const b of Object.values(this.bots)) if (!b.is_default) this.broadcast({ event: "bots.update", bot: b.name });
  }

  // ---- what the team knows -----------------------------------------------------------------------------------------

  /** The package counts milliseconds and the protocol seconds; this is the one place the clock crosses. */
  private nowMs(): number {
    return Math.round(this.now() * 1000);
  }

  private factView(f: Fact): MemoryFact {
    return {
      id: f.id,
      text: f.text,
      status: f.status,
      disputes: f.status === "disputed" && f.disputes !== undefined ? f.disputes : null,
      // Practice's own memory is read by the package's rule, as the API reads a shop's (item 378): `usable` leaves such a fact out of
      // what Manut is told here (`buddyInstructions`), so the page says so.
      notUsed: notUsedReason(f),
      source: sourceView(f.source),
      at: f.updatedAt / 1000,
      correctedAt: f.correctedAt === undefined ? null : f.correctedAt / 1000,
    };
  }

  /** Keeps the state a package call came back with when it accepted the call. A refusal leaves the memory as it was (the
   *  package hands back the state it was given) and rejects with the package's reason as its code. */
  private applyMemory(r: Result): MemoryFact {
    if (!r.ok) throw new OpError(r.reason, MEMORY_REFUSAL[r.reason]);
    this.memory = r.state;
    return this.factView(r.fact);
  }

  // ---- the team's routines -----------------------------------------------------------------------------------------

  /** Enriches a Practice run with partial delivery progress when its job has recipients and some (not all) were delivered. */
  private practiceRunView(run: RoutineLastRun): RoutineLastRun {
    let progress: RunProgress | undefined = run.progress ?? undefined;
    if (!progress && run.job) {
      const job = this.jobs.find((j) => j.id === run.job);
      if (job && job.recipients.length > 1) {
        const total = job.recipients.length;
        const sent = job.recipients.filter((r) => r.status === "delivered").length;
        if (sent > 0 && sent < total) progress = { sent, total };
      }
    }
    return { ...run, ...(progress ? { progress } : {}) };
  }

  /** A routine as the runtime reports it now. A routine that is off has no next run, and the package gives none to an event
   *  (stock); it counts milliseconds and the protocol seconds. */
  private routineView(stored: StoredRoutine): RoutineRow {
    const { routine, enabled, allowance, offer } = stored;
    const pausedWithEveryone = enabled && this.paused !== null;
    const next = enabled && !pausedWithEveryone ? nextRun(routine, this.nowMs()) : null;
    const on = allowance && allowance.revokedAt === undefined ? allowance : null;
    const grant = this.grantNight(routine);
    const rawRuns = stored.runs ?? (stored.lastRun ? [stored.lastRun] : []);
    const recentRuns = rawRuns.slice(0, RECENT_RUNS_LIMIT).map((r) => this.practiceRunView(r));
    const lastRun = recentRuns[0] ?? (stored.lastRun ? this.practiceRunView(stored.lastRun) : null);
    const openAskJobs = new Set([...this.jobAsks.values()].map((a) => a.job));
    const waitingForYou = recentRuns.some((r) => r.job !== null && openAskJobs.has(r.job));
    return {
      id: routine.id,
      name: routine.name,
      when: describeTrigger(routine),
      action: routine.action,
      asksFirst: routine.asksFirst,
      enabled,
      next: next === null ? null : next / 1000,
      timeZone: routine.timeZone,
      removable: true,
      nightReplies: on && { from: on.window.from, to: on.window.to, timeZone: on.window.timeZone, since: on.grantedAt / 1000 },
      nightRepliesAllowable: grant !== null,
      nightWindow: grant && { from: grant.window.from, to: grant.window.to },
      lastRun,
      recentRuns,
      member: stored.member ?? RUN_MEMBER[routine.action],
      pausedReason: !enabled && stored.pausedReason ? stored.pausedReason : null,
      pausedWithEveryone,
      waitingForYou,
      // A reply routine is Nam's, as the API gives it when none is named (routine-setup.ts, `defaultMember`). Practice has one
      // person, the owner.
      allowanceOffer: allowanceOffer({ role: "owner", routine: { ...routine, member: routine.action === "reply" ? "nam" : "ton" },
        ...(allowance ? { allowance } : {}), tally: offer ?? EMPTY_TALLY, now: this.nowMs() }).offer,
      ...(stored.createId ? { createId: stored.createId } : {}),
    };
  }

  /** Run it again (item 237t): the routine's run now, as a Practice job of its member. Work that asks first (a reply, a send, a
   *  payment, a delete) puts its ask in Needs you through the same Practice ask a job's send raises, and nothing goes until the
   *  owner answers it; a brief or a draft is drafted at once. A press already done answers its run again and starts nothing; a
   *  routine that is off, or whose member a pause holds, is refused with nothing written. */
  private runRoutine(id: unknown, press: unknown, pressedAt: unknown): { run: RoutineLastRun } {
    const key = this.needText(id, "routine");
    const pressed = this.needText(press, "press");
    if (!isPressTime(pressedAt)) throw new OpError("bad_request", "pressedAt must be whole milliseconds above zero.");
    const stored = this.routines.find((r) => r.routine.id === key);
    if (!stored) throw new OpError("not_found", "No such routine.");
    // A press is remembered with its routine, as the API looks it up: the same id sent for another routine is its own press.
    const memory = `${key}\u0000${pressed}`;
    const done = this.runPresses.get(memory);
    // The id and its time are one press: the same id with another time is refused, as the API refuses it (`press_mismatch`).
    if (done && done.at !== pressedAt) throw new OpError("press_mismatch", t("routines.run.refused", { why: t("routines.run.why.other") }));
    if (done) return { run: { ...done.run } };
    if (!stored.enabled) throw new OpError("routine_paused", t("routines.run.refused", { why: t("routines.run.why.routine_paused") }));
    const { routine } = stored;
    const bot = stored.member ?? RUN_MEMBER[routine.action];
    this.refusePaused(bot);
    const at = this.now();
    const job: Job = {
      id: this.nextId("routine-run"),
      title: routine.name,
      bot,
      stage: "working",
      at,
      goal: routine.name,
      again: null,
      steps: [{ stage: "working", at }],
      summary: t("routines.run.practice"),
      recipients: [],
      costSatang: 0,
      tookSeconds: 0,
      trace: [{ tool: "routine.practice", found: t("routines.run.practice"), ms: 0, costSatang: null, tokens: null, result: "pass" }],
    };
    this.jobs.push(job);
    if (routine.asksFirst) this.askForJob(job, routine.action === "send" ? "post" : routine.action, "routine", at);
    else this.moveJob(job, "drafted", at);
    const run: RoutineLastRun = { status: "done", at, reason: null, job: job.id };
    stored.lastRun = run;
    stored.runs = [run, ...(stored.runs ?? [])].slice(0, PRACTICE_RUNS_KEPT);
    this.runPresses.set(memory, { run, at: pressedAt });
    if (this.runPresses.size > RUN_PRESSES_MAX) this.runPresses.delete(this.runPresses.keys().next().value!);
    return { run: { ...run } };
  }

  /** The owner's Not now on the allowance offered for a routine (item 237p): the count starts again and the offer rests. */
  private declineOffer(id: unknown): RoutineRow {
    const key = this.needText(id, "routine");
    const stored = this.routines.find((r) => r.routine.id === key);
    if (!stored) throw new OpError("not_found", "No such routine.");
    stored.offer = declineTally(stored.offer ?? EMPTY_TALLY, this.nowMs());
    return this.routineView(stored);
  }

  /** What approval-core would grant on this routine now, or null when it would refuse (a routine that does not reply, or whose
   *  time is not a window crossing midnight). The rule is the package's own, asked here and never copied, so Practice refuses what
   *  the API refuses. Practice has one person, the owner. */
  private grantNight(routine: Routine): StandingAllowance | null {
    const made = grantAllowance({ id: `allowance-${routine.id}`, routine, role: "owner", grantedBy: "owner", now: this.nowMs() });
    return made.ok ? made.allowance : null;
  }

  /** Turns the night-replies allowance on or off for a routine, answering it as it now stands. On is refused for what the package
   *  refuses; on when it is on, and off when it is off, change nothing. */
  private setNightReplies(id: unknown, on: boolean): RoutineRow {
    const key = this.needText(id, "routine");
    const stored = this.routines.find((r) => r.routine.id === key);
    if (!stored) throw new OpError("not_found", "No such routine.");
    if (!on) {
      if (stored.allowance) stored.allowance = revokeAllowance(stored.allowance, this.nowMs());
      return this.routineView(stored);
    }
    if (stored.allowance && stored.allowance.revokedAt === undefined) return this.routineView(stored);
    const made = grantAllowance({ id: `allowance-${key}`, routine: stored.routine, role: "owner", grantedBy: "owner", now: this.nowMs() });
    if (!made.ok) {
      if (made.refused === "not_a_reply_routine") throw new OpError(made.refused, "Only a routine that replies to customers can have night replies.");
      if (made.refused === "not_a_night_window") throw new OpError(made.refused, "Night replies need a routine that runs in a window crossing midnight.");
      throw new OpError("invalid_request", "Night replies cannot be turned on for this routine.");
    }
    stored.allowance = made.allowance;
    if (stored.offer) stored.offer = spendTally(stored.offer);
    return this.routineView(stored);
  }

  /** A routine as the Automations page lists it: one of Buddy's, paused when it is switched off. A routine has no prompt of its own,
   *  so its name says what it does (as on the connected runtime). */
  private automationView(stored: StoredRoutine): Automation {
    const row = this.routineView(stored);
    const last = row.lastRun && row.lastRun !== "unknown" && (row.lastRun.status === "done" || row.lastRun.status === "failed") ? row.lastRun : null;
    return {
      id: row.id,
      name: row.name,
      schedule: row.when,
      next_run_at: row.next,
      last_run_at: last ? last.at : null,
      last_status: last ? last.status : null,
      enabled: row.enabled,
      time_zone: row.timeZone,
      ...(row.pausedReason ? { paused_reason: row.pausedReason } : {}),
      ...(row.pausedWithEveryone ? { paused_with_everyone: true } : {}),
      ...(row.waitingForYou ? { waiting_for_you: true } : {}),
      ...(row.lastRun && row.lastRun !== "unknown" && row.lastRun.progress ? { last_progress: row.lastRun.progress } : {}),
      ...(row.recentRuns !== undefined ? { recent_runs: row.recentRuns } : {}),
      bot: "buddy",
      paused: !row.enabled,
      prompt: "",
      script: null,
      deliver: "",
      origin: null,
      created_at: null,
      last_error: null,
      repeat: { times: null, completed: 0 },
    };
  }

  private switchRoutine(id: unknown, enabled: boolean): RoutineRow {
    const key = this.needText(id, "routine");
    const stored = this.routines.find((r) => r.routine.id === key);
    if (!stored) throw new OpError("not_found", "No such routine.");
    if (enabled) {
      const member = stored.member ?? RUN_MEMBER[stored.routine.action];
      if (!Object.hasOwn(this.bots, member)) throw new OpError("member_off", t("routines.err.memberOff"));
    }
    stored.enabled = enabled;
    if (enabled) delete stored.pausedReason;
    return this.routineView(stored);
  }

  // ---- scripted turns ---------------------------------------------------------------------------------------

  private schedule(key: string, steps: [number, () => void][]): void {
    const t = this.turns[key];
    if (!t) return;
    for (const [ms, fn] of steps) {
      t.timers.push(
        setTimeout(() => {
          if (this.turns[key] === t) fn();
        }, ms * this.pace),
      );
    }
  }

  private buddyChatId(session: string | undefined): string {
    return session === undefined ? MAIN_BUDDY_CHAT_ID : session;
  }

  private isMainChatId(bot: string, thread: string): boolean {
    const lower = thread.toLowerCase();
    return lower === `main-${bot}`.toLowerCase() || (bot === "buddy" && lower === MAIN_BUDDY_CHAT_ID);
  }

  private isBuddyTurnCurrent(key: string, gen: number, tGen: number): boolean {
    return this.hostGen === gen && (this.threadGen.get(key) ?? 0) === tGen;
  }

  /** Unsubscribes module-level local-chat hooks (useful when tearing down a host in tests or HMR). */
  dispose(): void {
    for (const fn of this.unsubLocalChats.splice(0)) fn();
  }

  /** Phase 1 of "Delete all chats on this computer": bumps `hostGen`, clears queued Buddy messages, aborts active
   *  Buddy streams, closes live agent sessions, and drains all in-flight disk writes BEFORE files and key are deleted. */
  private async prepareDeleteAllLocalBuddyChats(): Promise<void> {
    this.hostGen += 1;
    for (const key of Object.keys(this.queues)) {
      if (splitKey(key)[0] === "buddy") this.queues[key] = [];
    }
    for (const key of Object.keys(this.turns)) {
      if (splitKey(key)[0] === "buddy") {
        if (this.turns[key]?.agent) this.mind.interrupt(key);
        this.endTurn(key, "interrupted", { drop: true });
      }
    }
    this.mind.close("buddy");
    for (const [thread, f] of [...this.folders.entries()]) {
      if (f.bot === "buddy" && f.thread) {
        this.mind.close(turnKey("buddy", thread));
      }
    }
    await this.localChats.drainAllWrites();
  }

  /** Phase 3 of "Delete all chats on this computer": bumps `hostGen` again while `deleteAllBarrier` is still held,
   *  then clears ephemeral rows and Buddy thread folders after disk deletion succeeds. */
  private finishDeleteAllLocalBuddyChats(): void {
    this.hostGen += 1;
    for (const key of Object.keys(this.queues)) {
      if (splitKey(key)[0] === "buddy") this.queues[key] = [];
    }
    for (const key of Object.keys(this.turns)) {
      if (splitKey(key)[0] === "buddy") {
        if (this.turns[key]?.agent) this.mind.interrupt(key);
        this.endTurn(key, "interrupted", { drop: true });
      }
    }
    this.localChats.clearEphemeral();
    this.buddyWrote = false;
    for (const [thread, f] of [...this.folders.entries()]) {
      if (f.bot === "buddy" && f.thread) {
        this.folders.delete(thread);
        this.broadcast({ event: "thread.removed", bot: "buddy", thread });
      }
    }
  }

  private say(key: string, text: string, recordLocal = true, omit = false): void {
    const id = this.nextId("a");
    const [bot, session] = splitKey(key);
    if (bot === "buddy") {
      const chatId = this.buddyChatId(session);
      if (recordLocal) this.localChats.pushEphemeral(chatId, { id, role: "assistant", text, ts: this.now() });
      if (omit) this.localChats.markOmittedInMemory(chatId, id);
    } else {
      const rows = session === undefined ? this.history[bot] : this.threadHistory.get(session);
      rows?.push({ id, role: "assistant", text, ts: this.now() });
    }
    this.ev(key, "message", { id, text });
  }

  private tool(key: string, tool_id: string, name: string, detail: string, startMs: number, endMs: number): [number, () => void][] {
    return [
      [startMs, () => this.ev(key, "tool.start", { tool_id, name, detail })],
      [endMs, () => this.ev(key, "tool.end", { tool_id, name, ok: true, ms: endMs - startMs })],
    ];
  }

  /** A turn starts in chat `key`: it runs, and every view hears so. */
  private beginTurn(key: string, text: string): void {
    const [bot, session] = splitKey(key);
    this.turns[key] = { id: this.nextId("turn"), timers: [], text };
    if (session === undefined) this.bots[bot].running = true;
    this.ev(key, "bot.status", { status: this.bots[bot].status, running: true });
    this.ev(key, "turn.start");
  }

  private startTurn(
    key: string,
    text: string,
    shop: string = this.shop,
    persisted?: { persisted: boolean; model?: HistoryModel; userEntryId?: string; prior?: BuddyLine[] },
  ): void {
    const [bot, session] = splitKey(key);
    this.beginTurn(key, text);
    const demo = DEMO_COMMANDS.find((c) => text === c || text.startsWith(`${c} `));
    if (demo === "/approve") return this.scriptApproval(key, shop);
    if (demo === "/clarify") return this.scriptClarify(key);
    if (demo === "/interview") return this.scriptInterview(key);
    if (demo === "/delegate") return this.scriptDelegate(key);
    if (demo === "/shops") return this.scriptShops(key);
    if (bot === "buddy") return this.answerThroughAgent(key, text, shop, persisted);
    if (session !== undefined) return this.scriptThread(key, text);
    this.scriptNormal(key);
  }

  // ---- Buddy, through the person's own coding agent (buddy.ts) ------------------------------------------------

  /** What was said in chat `key` before its newest message `text`, oldest first. */
  private before(key: string, text: string, userEntryId?: string): Promise<BuddyLine[]> {
    const [, session] = splitKey(key);
    return this.localChats.beforeLines(this.buddyChatId(session), text, userEntryId);
  }

  /** Buddy's instructions for the shop the person views: the sample shop, what its team knows, its answer style and its members. */
  private buddyInstructions(shop: string): string {
    const answerStyle = this.answerStyle.forPrompt(shop);
    const base = buddyPrompt({
      shop: { name: "the sample workspace", sells: "brand and web design for small businesses" },
      memory: this.memory,
      team: BOT_SEED.filter((b) => !b.is_default).map((b) => ({ name: this.bots[b.name]?.display_name || b.display_name, role: b.description.toLowerCase() })),
      practice: true,
      ...(answerStyle ? { answerStyle, mask: maskSecrets } : {}),
    });
    const activeChar = getActiveCharacter(shop);
    if (!activeChar) return base;
    const extra = characterPromptLines(activeChar, maskSecrets).join("\n");
    const combined = `${base}\n${extra}`;
    return combined.length <= BUDDY_PROMPT_CHARS ? combined : combined.slice(0, BUDDY_PROMPT_CHARS);
  }

  /** Buddy's message `text` in chat `key` goes to the agent, and what the agent does comes back as this turn's. Anything
   *  that arrives after the turn ended (Stop, a reset) is dropped. */
  private answerThroughAgent(
    key: string,
    text: string,
    shop: string,
    local?: { persisted: boolean; model?: HistoryModel; userEntryId?: string; prior?: BuddyLine[] },
  ): void {
    const turn = this.turns[key];
    turn.agent = true;
    const gen = this.hostGen;
    const tGen = this.threadGen.get(key) ?? 0;
    let ending = false;
    const live = () => this.isBuddyTurnCurrent(key, gen, tGen) && this.turns[key] === turn && !ending;
    const [, sessionId] = splitKey(key);
    const chatId = this.buddyChatId(sessionId);
    const persist = local?.persisted === true;
    let answerText = "";
    const answerEntryId = makeEntryId("a");
    let answerSaved = false;
    let turnOmitted = false;
    const flushTurn = (outcome: "done" | "interrupted" | "error"): Promise<unknown> | null => {
      if (!this.isBuddyTurnCurrent(key, gen, tGen)) return null;
      if (turnOmitted) this.mind.close(key);
      if (!persist || answerSaved) return null;
      if (!turnOmitted && !answerText && outcome !== "error") return null;
      answerSaved = true;
      const ended = outcome === "done" ? "whole" : outcome === "interrupted" ? "cut" : "failed";
      return this.localChats.finishTurn(chatId, {
        userEntryId: local?.userEntryId,
        answerEntryId,
        text: answerText,
        ended,
        model: local?.model,
        omit: turnOmitted,
        atMs: this.nowMs(),
      });
    };
    turn.onInterrupt = () => {
      if (!this.isBuddyTurnCurrent(key, gen, tGen)) return;
      if (turnOmitted) this.mind.close(key);
      if (!persist || answerSaved) return;
      if (!turnOmitted && !answerText) return;
      answerSaved = true;
      void this.localChats.finishTurn(chatId, {
        userEntryId: local?.userEntryId,
        answerEntryId,
        text: answerText,
        ended: "cut",
        model: local?.model,
        omit: turnOmitted,
        atMs: this.nowMs(),
      });
    };
    const out: BuddyOut = {
      step: (event, fields) => live() && this.ev(key, event, fields),
      say: (said, options) => {
        if (!live()) return;
        const omit = options?.omitFromHistory === true;
        if (omit) {
          turnOmitted = true;
          this.localChats.markOmittedInMemory(chatId, [local?.userEntryId, answerEntryId]);
        }
        answerText = answerText ? `${answerText}\n\n${said}` : said;
        // Persisted chats write the answer ONCE when the turn ends (`out.end`); ephemeral chats keep it in memory now.
        this.say(key, said, !persist, omit);
      },
      ask: (a) => {
        if (!live()) return;
        const request_id = this.nextId("buddy-ask");
        void this.agentAsks.open({
          id: request_id,
          kind: "command",
          options: AGENT_CHOICES.map((c) => ({ id: c, label: c, effect: c === "once" ? ("approve" as const) : ("decline" as const) })),
          turnId: turn.id,
          detail: { title: a.title, command: a.command },
        });
        this.pending.set(request_id, { key, kind: "approval", agent: a.id });
        this.ev(key, "approval.request", { request_id, title: a.title, command: a.command, choices: [...AGENT_CHOICES], ...(a.whole ? { whole: true } : {}), ...(a.tool ? { tool: a.tool } : {}), ...(a.plan ? { plan: a.plan } : {}) });
      },
      question: (q) => {
        if (!live()) return;
        const request_id = this.nextId("buddy-question");
        this.pending.set(request_id, { key, kind: "clarify", agent: q.id, ...(q.questions ? { qids: q.questions.map((x) => x.qid) } : {}) });
        const { id: _agentId, ...asked } = q;
        this.ev(key, "clarify.request", { request_id, ...asked });
      },
      withdrawn: (agentId) => {
        for (const [id, w] of this.pending) if (w.key === key && w.agent === agentId) this.dropAgentAsk(id, w);
      },
      end: (outcome, usage) => {
        if (!live()) return;
        ending = true;
        const saving = flushTurn(outcome);
        if (saving && this.hasExternalChatLog) {
          void saving.finally(() => {
            if (this.isBuddyTurnCurrent(key, gen, tGen) && this.turns[key] === turn) this.endTurn(key, outcome, { usage });
          });
          return;
        }
        this.endTurn(key, outcome, { usage });
      },
      // after Stop the turn is over here; its usage goes out on its own event, and only while no newer turn has started in this chat
      late: (usage) => {
        if (this.isBuddyTurnCurrent(key, gen, tGen) && !this.turns[key]) this.ev(key, "turn.usage", { usage });
      },
    };
    const [name] = splitKey(key);
    const scope = routeScope(shop, sessionId === undefined ? name : threadKey(name, sessionId));
    const activeChar = getActiveCharacter(shop);
    const characterKey = activeChar ? `${activeChar.id}:${activeChar.updatedAt}` : "";
    const knownMcp = this.mind.knownMcpServers?.() ?? [];
    const disallowedMcp = disallowedMcpServersFor(activeChar, knownMcp);
    const dispatch = (prior: BuddyLine[]) => {
      if (!live()) return;
      this.mind.send(
        {
          key,
          text,
          routeScope: scope,
          before: prior,
          prompt: this.buddyInstructions(shop),
          ...(characterKey ? { characterKey } : {}),
          ...(disallowedMcp.length > 0 ? { disallowedMcp } : {}),
        },
        out,
      );
    };
    if (local?.prior !== undefined) dispatch(local.prior);
    else void this.before(key, text, local?.userEntryId).then(dispatch);
  }

  /** An ask of Buddy's agent that will not be answered here: taken back in approval-core, and gone from the card. */
  private dropAgentAsk(id: string, w: Wait): void {
    this.pending.delete(id);
    if (w.kind === "approval") void this.agentAsks.withdraw(id);
    this.ev(w.key, "prompt.expired", { request_id: id, reason: "cancelled" });
  }

  /** The person's answer to an ask of Buddy's agent, or undefined for any other request. approval-core settles it, once:
   *  only a yes or no the store took goes on to the agent, and a second answer, from a second window say, is refused. */
  private answerAgent(op: string, p: Record<string, unknown>): Promise<Record<string, never>> | Record<string, never> | undefined {
    const id = typeof p.request_id === "string" ? p.request_id : "";
    const wait = this.pending.get(id);
    if (!wait?.agent) return undefined;
    const key = this.target(p);
    if (wait.key !== key) return undefined;
    if (op === "clarify.respond") {
      if (wait.kind !== "clarify") return undefined;
      const answer = p.answers !== undefined ? p.answers : p.answer;
      if (typeof answer !== "string" && (!answer || typeof answer !== "object" || Array.isArray(answer))) throw new OpError("bad_request", "missing answer");
      this.pending.delete(id);
      this.mind.answer(key, wait.agent, answer as string | Record<string, string | null>);
      return {};
    }
    if (wait.kind !== "approval") return undefined;
    const choice = p.choice;
    if (choice !== "once" && choice !== "deny") throw new OpError("bad_request", "This ask takes yes once or no.");
    const agentId = wait.agent;
    return this.agentAsks
      .decide({ requestId: id, optionId: choice, seenRevision: 1, decidedBy: "practice:owner", role: "owner" }, { running: { turnId: this.turns[key]?.id ?? null } })
      .then((r) => {
        if (!r.ok) throw new OpError(r.refused === "already_decided" ? "not_found" : r.refused, `no pending approval ${id}`);
        this.pending.delete(id);
        this.mind.approve(key, agentId, choice);
        return {};
      });
  }

  private endTurn(key: string, outcome: "done" | "interrupted" | "error", { drop = false, usage }: { drop?: boolean; usage?: TurnUsage | null } = {}): void {
    const t = this.turns[key];
    if (!t) return;
    t.timers.forEach(clearTimeout);
    // an ask of Buddy's agent ends with its turn, as the agent drops it: its card says it is no longer waiting
    for (const [id, w] of this.pending) if (w.key === key && w.agent) this.dropAgentAsk(id, w);
    for (const [id, w] of this.pending) if (w.key === key) this.pending.delete(id);
    delete this.turns[key];
    const [bot, session] = splitKey(key);
    if (session === undefined) this.bots[bot].running = false;
    if (drop) this.queues[key] = [];
    // what the turn used, when Buddy's agent said (item 247); a scripted turn calls no model and says nothing
    this.ev(key, "turn.end", { outcome, ...(usage ? { usage } : {}) });
    this.ev(key, "bot.status", { status: this.bots[bot].status, running: false });
    // A member Pause everyone stopped starts nothing, so a message that waited behind this turn keeps waiting for
    // Resume everyone (`startQueued` then sends it).
    if (!this.stoppedByPause(bot)) this.startQueued(key);
  }

  /** Serializes Buddy sends and deferred queued starts per chat key so disk appends never interleave across turns. */
  private runBuddySend<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.buddySendChain.get(key) ?? Promise.resolve();
    let settled!: Promise<void>;
    const clear = () => {
      if (this.buddySendChain.get(key) === settled) this.buddySendChain.delete(key);
    };
    const next = prev.catch(() => undefined).then(fn);
    settled = next.then(clear, clear);
    this.buddySendChain.set(key, settled);
    return next;
  }

  /** Appends a Buddy user message (persisted for real AI, ephemeral for sample/demo) and begins its turn. */
  private async prepareAndStartBuddyTurn(
    key: string,
    chatId: string,
    text: string,
    shop: string,
    folder: Folder | null,
    isDemo: boolean,
    gen = this.hostGen,
    tGen = this.threadGen.get(key) ?? 0,
  ): Promise<void> {
    if (!this.isBuddyTurnCurrent(key, gen, tGen) || isDeleteAllLocalChatsInProgress() || this.stoppedByPause("buddy")) return;
    this.buddyWrote = true;
    const entryId = makeEntryId("u");
    let localMeta: { persisted: boolean; model?: HistoryModel; userEntryId?: string } = { persisted: false, userEntryId: entryId };
    if (!isDemo) {
      const road = this.mind.describeRoad ? await this.mind.describeRoad(key) : { real: isRealAiProvider(this.mind.who().provider) };
      if (!this.isBuddyTurnCurrent(key, gen, tGen) || isDeleteAllLocalChatsInProgress() || this.stoppedByPause("buddy")) return;
      if (road.real) {
        // Write the person's message BEFORE calling the model; throws `chat_full` at 32 MiB without calling the model.
        const kept = await this.localChats.appendUser(chatId, entryId, text, this.nowMs());
        localMeta = { persisted: kept.persisted, model: road.model, userEntryId: kept.id };
      } else {
        this.localChats.pushEphemeral(chatId, { id: entryId, role: "user", text, ts: this.now() });
      }
    } else {
      this.localChats.pushEphemeral(chatId, { id: entryId, role: "user", text, ts: this.now() });
    }
    if (!this.isBuddyTurnCurrent(key, gen, tGen) || isDeleteAllLocalChatsInProgress() || this.stoppedByPause("buddy")) return;
    if (folder && folder.thread && !folder.title) {
      const title = firstWords(maskSecrets(text));
      folder.title = title;
      const session = splitKey(key)[1]!;
      this.soon(() => this.broadcast({ event: "session.title", bot: "buddy", session, title }));
    }
    if (isDemo) {
      this.startTurn(key, text, shop, localMeta);
      return;
    }
    const prior = await this.before(key, text, localMeta.userEntryId);
    if (!this.isBuddyTurnCurrent(key, gen, tGen) || isDeleteAllLocalChatsInProgress() || this.stoppedByPause("buddy")) return;
    if (this.turns[key]) (this.queues[key] ??= []).push({ text, shop, local: localMeta });
    else this.startTurn(key, text, shop, { ...localMeta, prior });
  }

  /** The next held message of a chat starts its turn, once the reply to the request that ended the last one is out. */
  private startQueued(key: string): void {
    if (this.turns[key]) return;
    if (!this.queues[key]?.length) return;
    const queueGen = this.hostGen;
    const queueThreadGen = this.threadGen.get(key) ?? 0;
    this.soon(() => {
      // The message leaves the queue only when it starts, so a pause, delete, or reset that lands before this tick,
      // or a lane that got busy, never sends stale queued text.
      if (!this.isBuddyTurnCurrent(key, queueGen, queueThreadGen)) return;
      if (this.turns[key] || this.stoppedByPause(splitKey(key)[0])) return;
      const next = this.queues[key]?.shift();
      if (next === undefined) return;
      if (next.deferredBuddy) {
        const [, session] = splitKey(key);
        const chatId = this.buddyChatId(session);
        const folder = session !== undefined ? (this.folders.get(session) ?? null) : null;
        const isDemo = DEMO_COMMANDS.some((c) => next.text === c || next.text.startsWith(`${c} `));
        void this.runBuddySend(key, async () => {
          if (!this.isBuddyTurnCurrent(key, queueGen, queueThreadGen)) return;
          if (this.turns[key] || isDeleteAllLocalChatsInProgress() || this.stoppedByPause("buddy")) return;
          await this.prepareAndStartBuddyTurn(key, chatId, next.text, next.shop, folder, isDemo, queueGen, queueThreadGen);
        }).catch((err) => {
          if (!this.isBuddyTurnCurrent(key, queueGen, queueThreadGen)) return;
          const error = err instanceof Error && err.message ? err.message : t("chat.localWriteFailed");
          this.ev(key, "turn.end", { outcome: "error", error, unsent_text: next.text, shop: next.shop });
          // Continue draining any subsequent queued messages (e.g. U3) instead of stranding them behind a failed head write.
          if (this.queues[key]?.length && !this.turns[key] && !this.stoppedByPause("buddy") && !isDeleteAllLocalChatsInProgress()) {
            this.startQueued(key);
          }
        });
        return;
      }
      this.startTurn(key, next.text, next.shop, next.local);
    });
  }

  private scriptNormal(key: string): void {
    const parts = [NORMAL_ANSWER.slice(0, 40), NORMAL_ANSWER.slice(40, 90), NORMAL_ANSWER.slice(90)];
    this.schedule(key, [
      [80, () => this.ev(key, "status", { text: "Looking into it…" })],
      [200, () => this.ev(key, "thinking")],
      ...this.tool(key, this.nextId("tool"), "read_invoices", "today's invoices", 350, 700),
      ...this.tool(key, this.nextId("tool"), "search_messages", "delivery", 750, 1150),
      [1200, () => this.ev(key, "thinking")],
      [1300, () => this.ev(key, "delta", { text: parts[0] })],
      [1450, () => this.ev(key, "delta", { text: parts[1] })],
      [1600, () => this.ev(key, "delta", { text: parts[2] })],
      [1700, () => this.say(key, NORMAL_ANSWER)],
      [1800, () => this.endTurn(key, "done")],
    ]);
  }

  private scriptThread(key: string, text: string): void {
    this.schedule(key, [
      ...this.tool(key, this.nextId("tool"), "read_notes", "this chat", 80, 300),
      [360, () => this.say(key, `Here is a sample answer in this chat. You said: ${text}`)],
      [460, () => this.endTurn(key, "done")],
    ]);
  }

  /** /approve: Nam prepares a reply and asks before sending it. The ask is an approval-core request (`replyAsks`), so Change revises
   *  it by `reviseTransition` and an answer is decided at the revision it names (item 237n). It lives `REPLY_ASK_LIFETIME_MS`, a
   *  send's lifetime on the canvas, and then times out, which Ask again answers with a new ask in the words it last had. The
   *  member's power behind the ask is read in the workspace the turn began in, so a Never set there makes no ask (item 237m). */
  private scriptApproval(key: string, shop: string = this.shop, words: string = APPROVAL_SEED.words, request_id: string = this.nextId("approval")): void {
    const turn = this.turns[key];
    const bot = splitKey(key)[0];
    // `gen` is read when the ask is made, in the callback below, so a Never set while it was on its way counts
    const power = Object.hasOwn(STAGED_ASK_POWER, bot) ? { bot, id: STAGED_ASK_POWER[bot], shop, gen: 0 } : undefined;
    this.schedule(key, [
      [100, () => this.ev(key, "status", { text: APPROVAL_SEED.status })],
      [
        300,
        () => {
          // The member's choice is read now, as the ask would be made (item 237m): a power set to Never makes no ask and does
          // nothing, and the member says why in its chat.
          if (power && this.neverNow(power)) {
            this.say(key, this.neverLine(power.id));
            return this.endTurn(key, "done");
          }
          if (power) power.gen = this.powers.revocations(power.shop, power.bot, power.id);
          const opened = openTransition(
            undefined,
            { id: request_id, kind: "message", options: CHOICES.map((c) => ({ id: c, label: c, effect: c === "deny" ? ("decline" as const) : ("approve" as const) })), turnId: turn.id, expiresAt: this.nowMs() + REPLY_ASK_LIFETIME_MS, detail: { words } },
            this.nowMs(),
          );
          if (!opened.next) return;
          this.replyAsks.set(request_id, opened.next);
          this.turnAsks.add(request_id);
          this.pending.set(request_id, { key, kind: "approval", ...(power ? { power } : {}) });
          // A thread's or a folder chat's ask is answered, not changed: the store refuses Change and Ask again on a routed chat
          // (createStore.ts), so the event does not offer them there (CodeRabbit on #846).
          const changeable = splitKey(key)[1] === undefined;
          this.ev(key, "approval.request", { request_id, title: APPROVAL_SEED.title, command: APPROVAL_SEED.commandOf(words), choices: [...CHOICES], ...(changeable ? { words, how: APPROVAL_SEED.how, revision: 1, ask_again: true } : {}) });
          turn.timers.push(setTimeout(() => this.timeOutReply(key, turn, request_id), REPLY_ASK_LIFETIME_MS));
        },
      ],
    ]);
  }

  /** Whether the member's power is set to Never in that workspace now, by `decide` reading the record as it stands (item 237m). */
  private neverNow(p: NonNullable<Wait["power"]>): boolean {
    const d = decide(p.bot, p.id, PRACTICE_SIGN_IN, this.nowMs(), undefined, this.powers.read(p.shop, p.bot));
    return d.answer === "refused" && d.reason === "never";
  }

  /** Whether a waiting ask has been withdrawn: its power is Never now, or was set to Never after the ask was made, in any window. The
   *  count has moved then, and setting the power back to Asks first brings new asks, never this one (CodeRabbit on #852; mission.ts says
   *  a waiting ask cannot be approved after a Never). */
  private withdrawnNow(p: NonNullable<Wait["power"]>): boolean {
    return this.neverNow(p) || this.powers.revocations(p.shop, p.bot, p.id) !== p.gen;
  }

  /** What a member says when a power it was about to ask for is set to Never. */
  private neverLine(power: string): string {
    const words = powerWords(power);
    return words ? t("powers.saidNever", { power: t(words) }) : t("powers.saidNeverAny");
  }

  /** Withdraws an ask whose power is now Never: it stops waiting (its card says so), so no answer can approve it, and the member's
   *  turn ends having done nothing. Taken out of `pending` first, so an answer that arrives after is `not_found`. */
  private withdrawNever(id: string, w: Wait): string {
    this.pending.delete(id);
    const line = this.neverLine(w.power!.id);
    this.ev(w.key, "prompt.expired", { request_id: id, reason: "cancelled", note: t("powers.withdrawn") });
    this.say(w.key, line);
    this.endTurn(w.key, "done");
    return line;
  }

  /** The member whose powers the owner chooses, in the workspace the request names: owner only, as `helpedView` refuses a helper's. */
  private choosingMember(p: { member?: unknown; shop?: unknown }): string {
    if (typeof p.shop === "string" && p.shop !== this.shop) throw new OpError("shop_moved", t("team.shopMoved"));
    const member = typeof p.member === "string" ? p.member : "";
    if (!CHOOSING_MEMBERS.includes(member) || !Object.hasOwn(this.bots, member)) throw new OpError("not_found", t("team.members.notOn"));
    return member;
  }

  private powersView(member: string): MemberPowers {
    const kept = this.powers.read(this.shop, member);
    // Read through the package's own reading, so the page shows exactly what `decide` will read.
    return { member, never: powersOf(member).filter((c) => chosenAnswer(c, kept) === "never").map((c) => c.id) };
  }

  private setPower(p: { member?: unknown; power?: unknown; answer?: unknown; shop?: unknown }): MemberPowers {
    const member = this.choosingMember(p);
    const power = typeof p.power === "string" ? p.power : "";
    const answer = p.answer;
    if (answer !== "ask" && answer !== "never") throw new OpError("bad_request", t("powers.notOffered"));
    const shop = this.shop;
    let chose;
    try {
      chose = this.powers.choose(shop, member, power, answer);
    } catch (e) {
      if (e instanceof PowersNotSaved) throw new OpError("unavailable", t("powers.notSaved"));
      throw e;
    }
    if (!chose.ok) throw new OpError(chose.reason === "not_offered" ? "not_offered" : "not_found", t("powers.notOffered"));
    if (answer === "never") {
      // Each turn's own end clears what else it waited on, so an ask already gone with its turn is not withdrawn twice.
      for (const [id, w] of [...this.pending]) {
        if (this.pending.has(id) && w.power && w.power.bot === member && w.power.id === power && w.power.shop === shop) this.withdrawNever(id, w);
      }
    }
    this.broadcast({ event: "bots.update", bot: member });
    return this.powersView(member);
  }

  /** A reply's ask whose time is up and that nobody answered: it stops waiting, timed out, and its turn ends. Ask again can prepare
   *  it once more, in the words it had last. */
  private timeOutReply(key: string, turn: Turn, id: string): void {
    const record = this.replyAsks.get(id);
    if (this.turns[key] !== turn || !this.pending.has(id) || record?.status !== "pending") return;
    this.pending.delete(id);
    this.timedOut.set(id, { key, words: replyWords(record) });
    this.ev(key, "prompt.expired", { request_id: id, reason: "timeout" });
    this.endTurn(key, "done");
  }

  /** The running turn's binding, as approval-core checks a request against it. */
  private running(key: string): { turnId: string | null } {
    return { turnId: this.turns[key]?.id ?? null };
  }

  private resumeApproval(key: string, choice: ApprovalChoice, words: string = APPROVAL_SEED.words): void {
    if (choice === "deny") return this.endTurn(key, "interrupted");
    // what goes out is the words the ask was decided in, which a Change may have made other than the first (item 237n)
    this.schedule(key, [
      ...this.tool(key, this.nextId("tool"), "send_reply", APPROVAL_SEED.commandOf(words), 100, 500),
      [600, () => this.say(key, APPROVAL_SEED.done(choice, words))],
      [700, () => this.endTurn(key, "done")],
    ]);
  }

  private scriptClarify(key: string): void {
    const request_id = this.nextId("clarify");
    this.schedule(key, [
      [100, () => this.ev(key, "status", { text: CLARIFY_SEED.status })],
      [
        250,
        () => {
          this.pending.set(request_id, { key, kind: "clarify" });
          this.ev(key, "clarify.request", { request_id, question: CLARIFY_SEED.question, choices: [...CLARIFY_SEED.choices] });
        },
      ],
    ]);
  }

  private scriptInterview(key: string): void {
    const request_id = this.nextId("interview");
    const questions: ClarifyQuestion[] = INTERVIEW_SEED.questions.map((q) => ({
      qid: q.qid,
      question: q.question,
      ...("choices" in q ? { choices: [...q.choices] } : {}),
      ...("multi_select" in q ? { multi_select: q.multi_select } : {}),
    }));
    this.schedule(key, [
      [
        150,
        () => {
          this.pending.set(request_id, { key, kind: "clarify", qids: questions.map((q) => q.qid) });
          this.ev(key, "status", { text: INTERVIEW_SEED.status });
          this.ev(key, "clarify.request", { request_id, question: questions[0].question, questions });
        },
      ],
    ]);
  }

  private resumeClarify(key: string, answer: string): void {
    this.schedule(key, [
      [100, () => this.say(key, `Got it, using ${answer}.`)],
      [200, () => this.endTurn(key, "done")],
    ]);
  }

  /** Two helpers that outlive the turn that started them, as a real background fan-out does: the turn ends first,
   *  then each helper reports back on its own (`/delegate fail` makes the second one fail). */
  private scriptDelegate(key: string): void {
    const fail = /\bfail\b/.test(this.turns[key]?.text ?? "");
    const delegation = this.nextId("deleg");
    const kids = [
      { id: this.nextId("sub"), goal: "Check the supplies for the spring launch", step: "count_stock", out: "Everything the launch needs is in stock." },
      { id: this.nextId("sub"), goal: "Draft the announcement", step: "write_draft", out: fail ? "The draft could not be saved." : "The draft is ready for you to read." },
    ];
    const tool_id = this.nextId("tool");
    const sub = (i: number, state: string, extra: Record<string, unknown> = {}) =>
      this.ev(key, "subagent", { id: kids[i].id, index: i, count: kids.length, goal: kids[i].goal, state, ...(state === "queued" ? {} : { delegation }), ...extra });
    this.schedule(key, [
      [80, () => this.ev(key, "tool.start", { tool_id, name: "delegate_task", detail: `${kids[0].goal} (+1 more)` })],
      [120, () => kids.forEach((_, i) => sub(i, "queued"))],
      [160, () => kids.forEach((_, i) => sub(i, "running"))],
      [220, () => this.ev(key, "tool.end", { tool_id, name: "delegate_task", ok: true, ms: 140 })],
      [420, () => kids.forEach((k, i) => sub(i, "running", { tool: "terminal", step: k.step }))],
      [500, () => this.say(key, "Both helpers are on it.")],
      [600, () => this.endTurn(key, "done")],
    ]);
    const later = (ms: number, fn: () => void) => {
      const h = setTimeout(() => {
        this.late.delete(h);
        fn();
      }, ms * this.pace);
      this.late.add(h);
    };
    later(1600, () => sub(0, "done", { summary: kids[0].out, seconds: 1.4 }));
    later(2600, () => sub(1, fail ? "failed" : "done", { summary: kids[1].out, seconds: 2.4 }));
  }

  // ---- ops --------------------------------------------------------------------------------------------------

  private readonly ops: Handlers = {
    hello: () => ({ bridge: "mock", version: "0.1.0", hermes: { home: "" } }),
    "bots.list": () => ({ bots: Object.values(this.bots).map((b) => this.publicBot(b)) }),
    "chat.open": (p) => {
      const b = this.needBot(p);
      const m = this.models[b.name];
      // asks still waiting on the person go out again after the reply
      const waiting = [...this.pending.keys()].map((id) => this.asked.get(id)).filter((e): e is MockEvent => !!e && e.bot === b.name && !("session" in e && e.session));
      if (waiting.length) this.soon(() => waiting.forEach((e) => this.broadcast(e)));
      if (b.name === "buddy") {
        this.replayShopAsks();
        if (!this.hasExternalChatLog && !this.buddyWrote && !this.turns.buddy) {
          return {
            session_id: MAIN_BUDDY_CHAT_ID,
            messages: [{ id: "seed-buddy-0", role: "assistant" as const, text: t("buddy.hello"), ts: this.now() - 3600 }],
            running: false,
            model: m.model,
            provider: m.provider,
            reasoning: m.reasoning,
          };
        }
        return this.localChats.open(MAIN_BUDDY_CHAT_ID, !!this.turns.buddy).then((opened) => {
          const messages =
            opened.unreadable || opened.hadDiskEntries || opened.messages.length > 0
              ? opened.messages
              : [{ id: "seed-buddy-0", role: "assistant" as const, text: t("buddy.hello"), ts: this.now() - 3600 }];
          return {
            session_id: MAIN_BUDDY_CHAT_ID,
            messages,
            running: !!this.turns.buddy,
            model: m.model,
            provider: m.provider,
            reasoning: m.reasoning,
            ...(opened.older !== undefined ? { older: opened.older } : {}),
            ...(opened.unreadable ? { unreadable: true as const } : {}),
          };
        });
      }
      return { session_id: `main-${b.name}`, messages: [...(this.history[b.name] ?? [])], running: !!this.turns[b.name], model: m.model, provider: m.provider, reasoning: m.reasoning };
    },
    "chat.send": async (p) => {
      const b = this.needBot(p);
      this.refusePaused(b.name);
      const text = this.needText(p.text, "text");
      const input_id = this.nextId("input");
      const isDemo = DEMO_COMMANDS.some((c) => text === c || text.startsWith(`${c} `));
      if (b.name === "buddy") {
        if (isDeleteAllLocalChatsInProgress()) {
          throw new OpError("busy", t("lchat.deleting"));
        }
        let key: string = b.name;
        let chatId = MAIN_BUDDY_CHAT_ID;
        if (p.session !== undefined) {
          this.needFolder(p.session, b.name);
          key = turnKey(b.name, p.session);
          chatId = p.session;
          if (this.turns[key] && p.queued !== true) throw new OpError("busy", "a turn is running");
        }
        const shopAtSend = this.shop;
        const sendGen = this.hostGen;
        const sendThreadGen = this.threadGen.get(key) ?? 0;
        const isGive = text === "/give" || /^\/give\s/.test(text);
        if (isGive) {
          return this.runBuddySend(key, async () => {
            if (isDeleteAllLocalChatsInProgress()) throw new OpError("busy", t("lchat.deleting"));
            if (!this.isBuddyTurnCurrent(key, sendGen, sendThreadGen)) throw new OpError("cancelled", t("lchat.deleting"));
            if (this.shop !== shopAtSend) throw new OpError("shop_moved", t("team.shopMoved"));
            const folder = p.session !== undefined ? this.needFolder(p.session, b.name) : null;
            if (this.turns[key]) throw new OpError("busy", "a turn is running");
            return this.giveDemoJob(key, chatId, text, shopAtSend, folder, input_id);
          });
        }
        await this.runBuddySend(key, async () => {
          if (isDeleteAllLocalChatsInProgress()) {
            throw new OpError("busy", t("lchat.deleting"));
          }
          if (!this.isBuddyTurnCurrent(key, sendGen, sendThreadGen)) return;
          this.refusePaused(b.name);
          const folder = p.session !== undefined ? this.needFolder(p.session, b.name) : null;
          if (p.session !== undefined && this.turns[key] && p.queued !== true) {
            throw new OpError("busy", "a turn is running");
          }
          if (this.turns[key]) {
            // Defer appending queued messages until the current turn writes its answer so disk order stays [U1, A1, U2, A2].
            (this.queues[key] ??= []).push({ text, shop: shopAtSend, deferredBuddy: true });
            return;
          }
          await this.prepareAndStartBuddyTurn(key, chatId, text, shopAtSend, folder, isDemo, sendGen, sendThreadGen);
        });
        return { input_id };
      }
      if (p.session !== undefined) {
        const f = this.needFolder(p.session, b.name);
        const key = turnKey(b.name, p.session);
        if (this.turns[key] && p.queued !== true) throw new OpError("busy", "a turn is running");
        if (f.thread) {
          this.threadHistory.get(p.session)?.push({ id: this.nextId("u"), role: "user", text, ts: this.now() });
          if (!f.title) {
            f.title = firstWords(text);
            const session = p.session;
            this.soon(() => this.broadcast({ event: "session.title", bot: b.name, session, title: f.title }));
          }
        }
        // a message the app held back waits behind a turn that is still running
        if (this.turns[key]) (this.queues[key] ??= []).push({ text, shop: this.shop });
        else this.startTurn(key, text);
        return { input_id };
      }
      this.history[b.name].push({ id: this.nextId("u"), role: "user", text, ts: this.now() });
      if (this.turns[b.name]) (this.queues[b.name] ??= []).push({ text, shop: this.shop });
      else this.startTurn(b.name, text);
      return { input_id };
    },
    // taken while that chat's turn runs, else rejected; never sent another way. A turn of Buddy's agent takes no steer:
    // refused, the app sends the message as the next one once the answer is done, so the agent never misses it
    "chat.steer": (p) => {
      const key = this.target(p);
      this.needText(p.text, "text");
      return { status: this.turns[key] && !this.turns[key].agent ? "queued" : "rejected" };
    },
    "chat.interrupt": (p) => {
      const key = this.target(p);
      if (this.turns[key]?.agent) this.mind.interrupt(key);
      this.turns[key]?.onInterrupt?.();
      if (this.turns[key]) this.endTurn(key, "interrupted", { drop: true });
      return {};
    },
    // An approval settles once: the first answer takes it out of `pending`, and any later answer is `not_found`.
    "approval.respond": (p) => {
      if (typeof p.request_id === "string" && this.shopAsks.has(p.request_id)) return this.answerShopAsk(p.request_id, p.choice);
      const key = this.target(p);
      this.refusePaused(splitKey(key)[0], true);
      const id = this.needText(p.request_id, "request_id");
      if (!CHOICES.includes(p.choice)) throw new OpError("bad_request", "bad choice");
      const wait = this.pending.get(id);
      if (!wait || wait.key !== key || wait.kind !== "approval") throw new OpError("not_found", `no pending approval ${id}`);
      // Checked again as it is answered (item 237m): a Never set while the ask waited, here or in another window, means a yes does
      // nothing. A no is taken as usual.
      if (wait.power && p.choice !== "deny" && this.withdrawnNow(wait.power)) throw new OpError("never", this.withdrawNever(id, wait));
      const record = this.replyAsks.get(id);
      if (record) {
        // The reply's ask is decided by approval-core at the revision the answer names. An answer that names none was given to the
        // first words, so it is refused as changed once the words were changed (item 237n).
        if (p.revision !== undefined && !Number.isSafeInteger(p.revision)) throw new OpError("bad_request", "bad revision");
        const { result, next } = decideTransition(record, { requestId: id, optionId: p.choice, seenRevision: p.revision ?? 1, decidedBy: "practice:owner", role: "owner" }, { running: this.running(key), now: this.nowMs() });
        if (!result.ok || !next) throw new OpError(result.ok ? "not_found" : result.refused, `no pending approval ${id}`);
        this.replyAsks.set(id, next);
        this.pending.delete(id);
        this.resumeApproval(key, p.choice, replyWords(next));
        return {};
      }
      this.pending.delete(id);
      this.resumeApproval(key, p.choice);
      return {};
    },
    // Change (item 237n): the reply ask's words, revised by approval-core's own rule from the revision the person saw. Nothing is sent;
    // the answer that follows at the new revision sends these words.
    "approval.revise": (p) => {
      const key = this.target(p);
      this.refusePaused(splitKey(key)[0], true);
      const id = this.needText(p.request_id, "request_id");
      const wait = this.pending.get(id);
      const record = this.replyAsks.get(id);
      if (!wait || wait.key !== key || !record) throw new OpError("not_found", `no pending approval ${id}`);
      if (!Number.isSafeInteger(p.revision)) throw new OpError("bad_request", "bad revision");
      const words = askWords(p.words);
      if (!words.ok) throw new OpError("bad_request", words.why === "empty" ? "no words" : "the words are too long");
      // reviseTransition revises any pending request; whether this one is still open at the revision the person saw is approval-core's
      // standing, read in the same synchronous step, so an ask that expired, was answered or was changed by someone else is refused.
      const standing = requestStanding(record, { seenRevision: p.revision, running: this.running(key), now: this.nowMs() });
      if (standing.state !== "open") throw new OpError(STANDING_CODE[standing.state], `the ask is ${standing.state}`);
      const { result, next } = reviseTransition(record, { options: record.request.options, turnId: record.request.turnId, ...(record.request.expiresAt !== undefined ? { expiresAt: record.request.expiresAt } : {}), detail: { words: words.words } });
      if (!result.ok || !next) throw new OpError(result.ok ? "not_found" : result.refused, `the ask was not changed`);
      this.replyAsks.set(id, next);
      const command = APPROVAL_SEED.commandOf(words.words);
      this.ev(key, "approval.request", { request_id: id, title: APPROVAL_SEED.title, command, choices: [...CHOICES], words: words.words, how: APPROVAL_SEED.how, revision: next.request.revision, ask_again: true });
      return { revision: next.request.revision, words: words.words, command };
    },
    // Ask again (item 237n): a reply ask that timed out is prepared again as a new ask, in a new turn, with the words it had last. The
    // old ask stays timed out. The same old ask asked again twice gives the one new ask.
    "approval.ask_again": (p) => {
      const key = this.target(p);
      this.refusePaused(splitKey(key)[0]);
      const id = this.needText(p.request_id, "request_id");
      const made = this.askedAgain.get(id);
      if (made && (this.turnAsks.has(made.id) || this.turns[key] === made.turn)) return { request_id: made.id };
      if (made) this.askedAgain.delete(id);
      const old = this.timedOut.get(id);
      if (!old || old.key !== key) throw new OpError("not_found", `no timed-out ask ${id}`);
      if (this.turns[key]) throw new OpError("busy", `${splitKey(key)[0]} is busy`);
      const request_id = this.nextId("approval");
      this.beginTurn(key, APPROVAL_SEED.title);
      this.askedAgain.set(id, { id: request_id, turn: this.turns[key] });
      this.scriptApproval(key, this.shop, old.words, request_id);
      return { request_id };
    },
    "approval.pass_on": (p) => (this.needBot(p), this.passOnShopAsk(this.needText(p.request_id, "request_id"), p.note)),
    "shops.list": () => ({ shops: this.shopRows(), current: this.shop, left: [] }),
    "shops.switch": (p) => {
      if (!this.shopRows().some((shop) => shop.id === p.shop)) throw new OpError("not_found", "no such shop");
      if (p.shop !== this.shop) {
        this.shop = p.shop;
        this.soon(() => this.broadcast({ event: "shops.update", bot: "buddy" }));
      }
      return {};
    },
    "shops.make": (p) => this.makeShop(p),
    "shops.ownerCode": () => this.ownerCode(),
    "clarify.respond": (p) => {
      const key = this.target(p);
      this.refusePaused(splitKey(key)[0], true);
      const id = this.needText(p.request_id, "request_id");
      const answers = p.answers;
      if (answers !== undefined) {
        if (!answers || typeof answers !== "object" || Array.isArray(answers) || !Object.values(answers).every((v) => v === null || typeof v === "string"))
          throw new OpError("bad_request", "answers must map question ids to text or null");
      } else if (typeof p.answer !== "string") throw new OpError("bad_request", "missing answer");
      const wait = this.pending.get(id);
      if (!wait || wait.key !== key || wait.kind !== "clarify") throw new OpError("not_found", `no pending clarification ${id}`);
      this.pending.delete(id);
      if (wait.qids) {
        const given = wait.qids.filter((q) => answers?.[q] != null).length;
        this.resumeClarify(key, `${given} of ${wait.qids.length} answers`);
      } else this.resumeClarify(key, p.answer ?? Object.values(answers ?? {}).find((v) => v !== null) ?? "");
      return {};
    },

    // ---- folder chats and threads: a chat of a member in a folder, its events tagged `session`
    "folder.open": (p) => {
      const b = this.needBot(p);
      const cwd = this.needText(p.cwd, "cwd");
      const session = this.nextId("f");
      const stored = this.nextId("stored-f");
      this.folders.set(session, { bot: b.name, cwd, open: true, stored, thread: false, title: "", titleGen: 0, started: this.now(), archived: false, key: null });
      return { session, stored, recorded: true, cwd, ...this.models[b.name] };
    },
    "folder.resume": (p) => {
      const b = this.needBot(p);
      const cwd = this.needText(p.cwd, "cwd");
      const stored = this.needText(p.stored, "stored");
      const was = [...this.folders.entries()].find(([, f]) => !f.thread && f.stored === stored && f.bot === b.name && f.cwd === cwd);
      if (!was) throw new OpError("not_found", "no such folder chat");
      was[1].open = true;
      return { session: was[0], stored, cwd, ...this.models[b.name], messages: [], running: false };
    },
    "folder.close": (p) => {
      const b = this.needBot(p);
      const f = this.folders.get(p.session);
      if (!f || !f.open || f.bot !== b.name) throw new OpError("not_found", "no such folder chat");
      f.open = false;
      const key = turnKey(f.bot, p.session);
      if (this.turns[key]) this.endTurn(key, "interrupted", { drop: true });
      return {};
    },
    "thread.create": (p) => {
      const b = this.needBot(p);
      this.refusePaused(b.name);
      if (p.title !== undefined && (typeof p.title !== "string" || !p.title.trim())) throw new OpError("bad_request", "title must be text");
      const ownKey = typeof p.key === "string" ? `${b.name}:${p.key}` : null;
      const old = ownKey ? [...this.folders.entries()].find(([, f]) => f.thread && f.key === ownKey) : undefined;
      const thread = old ? old[0] : b.name === "buddy" && this.hasExternalChatLog ? makeLocalThreadId(this.nowMs()) : this.nextId("thread");
      if (!old) {
        const title = p.title?.trim() ?? "";
        this.folders.set(thread, { bot: b.name, cwd: p.cwd ?? "", open: true, stored: thread, thread: true, title, ...(title ? { titleCustom: true } : {}), titleGen: 0, started: this.now(), archived: false, key: ownKey });
        if (b.name !== "buddy") this.threadHistory.set(thread, []);
        // a chat of Manut's own goes on with the AI picked in his main chat (item 383c4b); no other member answers through an agent here
        if (b.name === "buddy") this.mind.begin?.(turnKey(b.name, thread), b.name);
        this.soon(() => this.broadcast({ event: "thread.added", bot: b.name, thread, title }));
      }
      const f = this.folders.get(thread)!;
      return {
        thread,
        title: f.title,
        cwd: f.cwd,
        started_at: f.started,
        running: false,
        needs: false,
        message_count: 0,
        preview: "",
        ...(b.name === "buddy" ? { kind: "chat" as const } : {}),
        ...this.models[b.name],
      };
    },
    "thread.list": (p) => {
      const b = this.needBot(p);
      if (b.name === "buddy") {
        return (async () => {
          const saved = await this.localChats.listThreads();
          for (const s of saved) {
            if (!this.folders.has(s.chat)) {
              this.folders.set(s.chat, {
                bot: "buddy",
                cwd: "",
                open: true,
                stored: s.chat,
                thread: true,
                title: s.preview ? firstWords(s.preview) : "",
                titleGen: 0,
                started: s.started_at > 0 ? s.started_at / 1000 : this.now(),
                archived: false,
                key: null,
              });
            }
          }
          const byId = new Map(saved.map((s) => [s.chat, s]));
          const threads = [...this.folders.entries()]
            .filter(([, f]) => f.thread && f.bot === "buddy" && !f.archived)
            .map(([thread, f]) => {
              const key = turnKey("buddy", thread);
              const disk = byId.get(thread);
              const eph = this.localChats.ephemeralRows(thread);
              return {
                thread,
                title: f.title || (disk?.preview ? firstWords(disk.preview) : ""),
                cwd: f.cwd,
                started_at: disk && disk.started_at > 0 ? disk.started_at / 1000 : f.started,
                ...(disk && disk.updated_at > 0 ? { last: disk.updated_at / 1000 } : {}),
                running: !!this.turns[key],
                needs: [...this.pending.values()].some((w) => w.key === key),
                message_count: disk ? disk.message_count : eph.length,
                preview: disk ? disk.preview : (eph.find((m) => m.role === "user")?.text ?? ""),
                kind: "chat" as const,
              };
            })
            .sort((x, y) => (y.last ?? y.started_at) - (x.last ?? x.started_at));
          return { threads };
        })();
      }
      const threads = [...this.folders.entries()]
        .filter(([, f]) => f.thread && f.bot === b.name && !f.archived)
        .map(([thread, f]) => {
          const key = turnKey(b.name, thread);
          const rows = this.threadHistory.get(thread) ?? [];
          return {
            thread,
            title: f.title,
            cwd: f.cwd,
            started_at: f.started,
            running: !!this.turns[key],
            needs: [...this.pending.values()].some((w) => w.key === key),
            message_count: rows.length,
            preview: rows.find((m) => m.role === "user")?.text ?? "",
          };
        })
        .sort((x, y) => y.started_at - x.started_at);
      return { threads };
    },
    "thread.open": (p) => {
      const b = this.needBot(p);
      if (b.name === "buddy") {
        if (this.isMainChatId(b.name, p.thread)) {
          throw new OpError("bad_request", "that is the main chat, not a thread");
        }
        if (p.thread !== p.thread.toLowerCase()) {
          throw new OpError("not_found", "no such thread");
        }
        return (async () => {
          let f = this.folders.get(p.thread);
          const running = !!this.turns[turnKey(b.name, p.thread)];
          const opened = await this.localChats.open(p.thread, running);
          if (!f || !f.thread || f.bot !== b.name || f.archived) {
            if (opened.hadDiskEntries || opened.unreadable) {
              const firstUser = opened.messages.find((m) => m.role === "user");
              f = {
                bot: "buddy",
                cwd: "",
                open: true,
                stored: p.thread,
                thread: true,
                title: firstUser ? firstWords(firstUser.text) : "",
                titleGen: 0,
                started: firstUser ? firstUser.ts : this.now(),
                archived: false,
                key: null,
              };
              this.folders.set(p.thread, f);
            } else {
              throw new OpError("not_found", "no such thread");
            }
          }
          return {
            thread: p.thread,
            session_id: p.thread,
            title: f.title,
            cwd: f.cwd,
            messages: opened.messages,
            running,
            ...this.models[b.name],
            ...(opened.older !== undefined ? { older: opened.older } : {}),
            ...(opened.unreadable ? { unreadable: true as const } : {}),
          };
        })();
      }
      const f = this.needThread(p.thread, b.name);
      return {
        thread: p.thread,
        session_id: p.thread,
        title: f.title,
        cwd: f.cwd,
        messages: [...(this.threadHistory.get(p.thread) ?? [])],
        running: !!this.turns[turnKey(b.name, p.thread)],
        ...this.models[b.name],
      };
    },
    "thread.older": (p) => {
      const b = this.needBot(p);
      if (b.name === "buddy") return this.localChats.older(p.thread, p.before);
      return { messages: [], older: null };
    },
    // Local Buddy chats delete their sealed file permanently on confirmation (with no server approval object);
    // other Practice members keep their restorable archive.
    "thread.removal.ask": (p) => {
      const b = this.needBot(p);
      if (b.name !== "buddy") throw new OpError("not_yet", t("rt.notYet"));
      if (this.isMainChatId(b.name, p.thread)) {
        throw new OpError("bad_request", "that is the main chat, not a thread");
      }
      this.needThread(p.thread, b.name);
      return { approval: null };
    },
    "thread.removal.decide": () => { throw new OpError("not_yet", t("rt.notYet")); },
    "thread.remove": (p) => {
      const b = this.needBot(p);
      if (this.isMainChatId(b.name, p.thread)) {
        throw new OpError("bad_request", "that is the main chat, not a thread");
      }
      const f = this.needThread(p.thread, b.name);
      const key = turnKey(b.name, p.thread);
      for (const [id, w] of this.pending) {
        if (w.key !== key) continue;
        this.pending.delete(id);
        this.ev(key, "prompt.expired", { request_id: id, reason: "cancelled" });
      }
      const thread = p.thread;
      if (b.name === "buddy") {
        this.threadGen.set(key, (this.threadGen.get(key) ?? 0) + 1);
        this.queues[key] = [];
        if (this.turns[key]?.agent) this.mind.interrupt(key);
        if (this.turns[key]) this.endTurn(key, "interrupted", { drop: true });
        this.mind.close(key);
        return this.localChats.deleteChat(p.thread).then(() => {
          f.archived = true;
          f.open = false;
          this.soon(() => this.broadcast({ event: "thread.removed", bot: b.name, thread }));
          return { thread, archived: false };
        });
      }
      if (this.turns[key]) this.endTurn(key, "interrupted", { drop: true });
      f.archived = true;
      f.open = false;
      this.soon(() => this.broadcast({ event: "thread.removed", bot: b.name, thread }));
      return { thread, archived: true };
    },
    "thread.rename": (p) => {
      if (typeof p.shop === "string" && p.shop !== this.shop) throw new OpError("shop_moved", t("team.shopMoved"));
      const b = this.needBot(p);
      const f = this.needThread(p.thread, b.name);
      const checked = chatTitleToSend(p.title);
      if (!checked.ok) throw new OpError(checked.code === "too_long" ? "title_too_long" : "invalid_title", chatTitleProblemWords(checked.code));
      const next = maskChatTitle(checked.title);
      if (!next) throw new OpError("invalid_title", chatTitleProblemWords("empty"));
      f.title = next;
      f.titleCustom = true;
      f.titleGen += 1;
      const thread = p.thread;
      this.broadcast({ event: "thread.renamed", bot: b.name, thread, title: f.title });
      return { thread, title: f.title };
    },
    "thread.auto_title": async (p) => {
      if (typeof p.shop === "string" && p.shop !== this.shop) throw new OpError("shop_moved", t("team.shopMoved"));
      const b = this.needBot(p);
      const f = this.needThread(p.thread, b.name);
      const thread = p.thread;
      if (f.titleCustom || f.titleGenerated) return { thread, title: f.title, generated: false };
      const settings = titleModel();
      const runner = this.customTitleRun ?? (titlesFor("claude", settings) ? getHost().titleRun?.bind(getHost()) : undefined);
      if (!runner) return { thread, title: f.title, generated: false };
      const rows =
        b.name === "buddy"
          ? await this.localChats.titleRows(thread)
          : (this.threadHistory.get(thread) ?? []).filter(
              (m): m is Msg & { role: "user" | "assistant" } => m.role === "user" || m.role === "assistant",
            );
      if (rows.length > 2) {
        f.titleGenerated = true;
        return { thread, title: f.title, generated: false };
      }
      const material = chatMaterial(rows);
      if (!material) return { thread, title: f.title, generated: false };
      f.titleGenerated = true;
      const gen = f.titleGen;
      const hostGen = this.hostGen;
      const shop = this.shop;
      try {
        const words = await runner(titleRequest("claude", settings, turnKey(b.name, thread), material));
        // Drop late result if the host reset, workspace changed, thread was removed, or the user renamed it meanwhile.
        if (this.hostGen !== hostGen || this.shop !== shop || f.archived || f.titleCustom || f.titleGen !== gen || this.folders.get(thread) !== f) {
          return { thread, title: f.title, generated: false };
        }
        const cleaned = cleanChatAutoTitle(words?.title ?? "");
        if (!cleaned) return { thread, title: f.title, generated: false };
        f.title = cleaned;
        this.broadcast({ event: "thread.renamed", bot: b.name, thread, title: f.title });
        return { thread, title: f.title, generated: true };
      } catch {
        return { thread, title: f.title, generated: false };
      }
    },

    // ---- a member's own details
    "bots.rename": (p) => {
      if (typeof p.shop === "string" && p.shop !== this.shop) throw new OpError("shop_moved", t("team.shopMoved"));
      const b = this.needBot(p);
      if (typeof p.name !== "string") throw new OpError("bad_request", "name must be text");
      const name = p.name.split(/\s+/).filter(Boolean).join(" ");
      if (name.length > 64) throw new OpError("bad_request", `name is too long (${name.length} characters, max 64)`);
      b.display_name = name || (BOT_SEED.find((x) => x.name === b.name)?.display_name ?? b.name);
      this.broadcast({ event: "bots.update", bot: b.name });
      return { display_name: b.display_name };
    },
    "bots.avatar": (p) => {
      const a = this.avatars[this.needBot(p).name];
      return { rev: a?.rev ?? null, data: a?.data ?? null };
    },
    "bots.set_avatar": (p) => {
      const b = this.needBot(p);
      if (p.clear === true) delete this.avatars[b.name];
      else {
        if (typeof p.data !== "string" || !/^data:image\/(png|jpeg|webp);base64,/.test(p.data)) throw new OpError("bad_request", "use a PNG, JPEG or WebP picture");
        if (p.data.length > 2_700_000) throw new OpError("bad_request", "picture is larger than 2 MB");
        this.avatars[b.name] = { rev: ++this.seq, data: p.data };
      }
      this.broadcast({ event: "bots.update", bot: b.name });
      return { avatar_rev: this.avatars[b.name]?.rev ?? null };
    },
    "bots.info": (p) => {
      this.needBot(p);
      return { places: {}, first_active: null, last_active: null, skills: SKILL_SEED.length, routines: 0 };
    },
    "bots.ready": (p) => {
      const b = this.needBot(p);
      return { ok: true, provider: this.models[b.name].provider, model: this.models[b.name].model, error: "" };
    },
    "models.options": (p) => {
      const b = this.needBot(p);
      // Buddy has one model: the coding agent that answers it, whose own model is chosen in that agent
      if (b.name === "buddy") {
        const cur = this.models.buddy;
        return { providers: [{ slug: cur.provider || "none", name: cur.model, models: [cur.model] }], current: { ...cur }, reasoning_levels: [] };
      }
      return { providers: PROVIDERS.map((x) => ({ ...x, models: [...x.models] })), current: { ...this.models[b.name] }, reasoning_levels: [...REASONING_LEVELS] };
    },
    "chat.set_model": (p) => {
      const b = this.needBot(p);
      const cur = this.models[b.name];
      if (b.name === "buddy") {
        const same = (p.model === undefined || p.model === cur.model) && (p.provider === undefined || p.provider === cur.provider || (!cur.provider && p.provider === "none")) && (p.reasoning === undefined || p.reasoning === cur.reasoning);
        if (!same) throw new OpError("bad_request", "Manut answers through your coding agent; its model is chosen in that agent.");
        return { ...cur };
      }
      if (p.provider !== undefined && !PROVIDERS.some((x) => x.slug === p.provider)) throw new OpError("bad_request", `unknown provider ${p.provider}`);
      if (p.reasoning !== undefined && !REASONING_LEVELS.includes(p.reasoning)) throw new OpError("bad_request", `unknown reasoning level ${p.reasoning}`);
      if (p.model !== undefined && typeof p.model !== "string") throw new OpError("bad_request", "model must be a string");
      const next = { model: p.model ?? cur.model, provider: p.provider ?? cur.provider, reasoning: p.reasoning ?? cur.reasoning };
      if (p.session !== undefined) {
        this.needFolder(p.session, b.name); // a thread's model changes for that thread only, so the member keeps its own
        return next;
      }
      this.models[b.name] = next;
      return { ...next };
    },
    // The chat box of a chat that answers through the person's own coding agent: Buddy's, main chat or thread. The models
    // and efforts are what the agent listed (buddy.ts), the approval levels Buddy's own; a member's chat has none.
    "agent.box": (p) => {
      const key = this.target(p);
      return { box: this.needBot(p).name === "buddy" ? this.mind.box(key) : null };
    },
    "agent.set": (p) => {
      const key = this.target(p);
      if (this.needBot(p).name !== "buddy") throw new OpError("bad_request", "only Manut's chat answers through your coding agent");
      const choice = { ...(typeof p.model === "string" ? { model: p.model } : {}), ...(typeof p.effort === "string" ? { effort: p.effort } : {}), ...(typeof p.approval === "string" ? { approval: p.approval } : {}) };
      try {
        return { box: this.mind.set(key, choice) };
      } catch (e) {
        throw new OpError("bad_request", e instanceof Error ? e.message : String(e));
      }
    },
    "skills.list": (p) => (this.needBot(p), { skills: SKILL_SEED.map((x) => ({ ...x })) }),
    // Buddy's `/` menu: the demo's own commands, then the commands and skills the person's agent listed (their own
    // skills run by name, as any other slash command goes to the agent)
    "commands.list": (p) => {
      const b = this.needBot(p);
      const demo = COMMAND_SEED.filter((x) => b.name === "buddy" || x.name !== "give").map((x) => ({ ...x }));
      if (b.name !== "buddy") return { commands: demo };
      const own = this.mind.commands().filter((c) => !(DEMO_COMMANDS as readonly string[]).includes(`/${c.name}`));
      return { commands: [...demo, ...own] };
    },
    // Stages a file for the next message. Buddy's goes to the shell, which keeps a copy outside the folder its agent runs
    // in (buddy_chat.rs), and the message names that copy, so the agent asks before it reads it. A member's demo keeps
    // no bytes: it answers the line a real runtime would add.
    "chat.attach": (p) => {
      const b = this.needBot(p);
      const name = this.needText(p.name, "name");
      const data = this.needText(p.data_base64, "data_base64");
      if (b.name === "buddy") {
        if (p.kind !== "image" && p.kind !== "pdf" && p.kind !== "file") throw new OpError("bad_request", "need kind image|pdf|file");
        const kind = p.kind;
        return this.mind.saveFile(name, bytesOf(data)).then(
          (path) => ({ kind, name, text: "", ref_text: fileLine(path) }),
          (e: unknown) => {
            throw new OpError("internal", e instanceof Error ? e.message : String(e));
          },
        );
      }
      if (p.kind === "image") return { kind: p.kind, name, text: `[User attached image: ${name}]`, ref_text: "" };
      if (p.kind === "pdf") return { kind: p.kind, name, text: `[User attached PDF: ${name}]`, ref_text: "" };
      if (p.kind === "file") return { kind: p.kind, name, text: "", ref_text: `@file:attachments/${name}` };
      throw new OpError("bad_request", "need kind image|pdf|file");
    },
    "media.read": () => {
      throw new OpError("not_found", "not a file this chat sent");
    },

    // ---- the side panel and Plans: nothing has run, so every list is empty
    "panel.terminal": (p) => (this.needBot(p), { runs: [] }),
    "panel.worktrees": (p) => (this.needBot(p), { worktrees: [] }),
    "panel.diff": () => {
      throw new OpError("not_found", "nothing to show yet");
    },
    "runs.list": (p) => (this.needBot(p), { runs: [] }),
    "runs.get": (p) => {
      throw new OpError("not_found", `no run ${p.run}`);
    },
    "runs.prs": () => ({ prs: {} }),
    "runs.cli": () => ({ runs: [], agents: { claude: "no_adapter", codex: "no_adapter", omo: "no_adapter", pi: "no_adapter", omp: "no_adapter", grok: "no_adapter" } }),
    "runs.node_session": (p) => (this.needBot(p), { session: null }),
    "cli.title": () => ({ title: "" }),
    "tasks.linear": (p) => (this.needBot(p), { configured: false, server: "" }),

    // ---- capabilities this runtime does not have: reads are empty, writes are refused
    "elsewhere.list": (p) => (this.needBot(p), { sessions: [] }),
    "elsewhere.peek": () => {
      throw new OpError("not_found", "no such session");
    },
    "links.places": (p) => (this.needBot(p), { places: { slack: {}, discord: {} } }),
    "routines.list": (p) => (this.needBot(p), { routines: [] }),
    // Automations is the same list Customize shows, read as the connected runtime reads it (http/view.ts `automationRows`): the
    // team's routines, so the two pages never disagree. Pause and resume switch the routine itself.
    "automations.list": () => ({ automations: this.routines.map((r) => this.automationView(r)) }),
    "automations.add": () => this.unsupported(),
    "automations.pause": (p) => ({ job: this.switchRoutine(p.job, false).id }),
    "automations.resume": (p) => ({ job: this.switchRoutine(p.job, true).id }),
    "automations.remove": () => this.unsupported(),
    "plugins.list": (p) => (this.needBot(p), { plugins: [] }),
    "plugins.catalog": (p) => (this.needBot(p), { total: 0, matched: 0, entries: [], categories: {}, generated_at: null }),
    "plugins.inspect": () => this.unsupported(),
    "plugins.install": () => this.unsupported(),
    "plugins.toggle": () => this.unsupported(),
    "plugins.update": () => this.unsupported(),
    "plugins.reload": () => this.unsupported(),
    "plugins.remove": () => this.unsupported(),
    "bots.restart": () => ({ outcome: "failed", line: UNSUPPORTED }),
    "bots.restart_scope": (p) => {
      const b = this.needBot(p);
      return { gateway: b.name, bots: [{ name: b.name, display_name: b.display_name }] };
    },
    "peers.probe": () => this.unsupported(),
    "peers.attach": () => this.unsupported(),
    "peers.detach": () => ({}),
    "usage.read": () => ({ providers: [] }),
    "accounts.list": () => ({ groups: [] }),
    "accounts.add": () => this.unsupported(),
    "accounts.set_active": () => this.unsupported(),
    "accounts.remove": () => this.unsupported(),
    "accounts.label": () => this.unsupported(),
    "accounts.discard": () => this.unsupported(),

    // ---- Mission Control: jobs, the activity log and Pause everyone
    "jobs.list": () => ({
      jobs: this.jobs
        .map((j) => this.jobView(j))
        .map(({ id, title, bot, stage, at, rev, tookSeconds, unsent }) => ({
          id,
          title,
          bot,
          stage,
          at,
          ...(rev !== undefined ? { rev } : {}),
          ...(tookSeconds !== null ? { tookSeconds } : {}),
          ...(unsent ? { unsent: true as const } : {}),
        }))
        .sort((x, y) => y.at - x.at),
    }),
    "jobs.get": (p) => {
      const id = this.needText(p.job, "job");
      const job = this.jobs.find((j) => j.id === id);
      if (!job) throw new OpError("not_found", `no job ${id}`);
      return this.jobView(job);
    },
    "jobs.replay": (p) => this.replayJob(this.needText(p.job, "job")),
    "jobs.next": (p) => this.nextJob(p),
    "activity.list": () => ({ events: copy([...this.activity].sort((x, y) => y.at - x.at)), keptMonths: ACTIVITY_KEPT_MONTHS }),
    // Practice's lists hold everything the sample shop has and never say there is more, so no screen asks; if one did, there is
    // nothing older to read.
    "jobs.older": () => ({ older: "end" as const }),
    // What the team made (item 237q): read from the sample jobs and what each made (seed.ts `made`), so an item's status and time
    // are its job's as the job view says them now. Only the sample workspace's team made these: any other workspace the person
    // views (one they help at, one they made) lists nothing of them. Practice keeps every kind, so nothing is missing.
    "made.list": (p) => {
      const all = this.shop === OWN_SHOP ? this.madeItems() : [];
      return { shop: this.shop, ...pageOf(all, typeof p?.after === "string" ? p.after : null), missing: [] };
    },
    "made.rename": (p) => this.madeRename(p),
    "made.removal": (p) => this.madeRemoval(p),
    "made.removalDecision": (p) => this.madeDecide(p),
    "made.remove": (p) => this.madeRemove(p),
    "made.draftAccept": (p) => this.madeDraftAccept(p),
    "made.publishOpen": (p) => this.madePublishOpen(p),
    "made.publishRevise": (p) => this.madePublishRevise(p),
    "made.publishDecision": (p) => this.madePublishDecision(p),
    "made.publishExecute": (p) => this.madePublishExecute(p),
    "made.publishStatus": (p) => this.madePublishStatus(p),
    // Practice's demo jobs are told, not run by a model, so there is nothing to do again: no job view offers it, and an op sent
    // anyway is "not yet" (docs/connected-writes.md, 5: Practice's job view asks the member's demo thread instead).
    "jobs.redo": () => { throw new OpError("not_yet", t("rt.notYet")); },
    "team.state": (p) => {
      if (typeof p?.shop === "string" && p.shop !== this.shop) throw new OpError("shop_moved", t("team.shopMoved"));
      return this.teamState();
    },
    // Pausing is the one op here that acts. Every member but the lead stops at once, except a turn that waits on the
    // owner's answer, which keeps waiting (nothing expires while paused). It touches nothing already done.
    "team.pause": (p) => {
      if (typeof p?.shop === "string" && p.shop !== this.shop) throw new OpError("shop_moved", t("team.shopMoved"));
      if (!this.paused) {
        this.paused = { since: this.now(), stopped: this.runningJobs().map((j) => j.id) };
        this.stopTurnsOf(null);
        this.tellMembers();
      }
      return this.teamState();
    },
    // Stop ends one running demo job at once: it reads cancelled from then on, as a stopped job does on the connected runtime. A job
    // that is not running (done, or held by Pause everyone) answers `already`, as the API's `not_running` does.
    "jobs.stop": (p) => {
      const id = this.needText(p.job, "job");
      const job = this.jobs.find((j) => j.id === id);
      if (!job) throw new OpError("not_found", `no job ${id}`);
      if (job.stage !== "working" || this.heldSince(job) !== null) return { job: id, already: true };
      const at = this.now();
      delete job.plannedSteps;
      if (this.givenDemoJobs.has(job.id)) job.unsent = true;
      job.tookSeconds = Math.max(0, Math.round(at - (job.steps[0]?.at ?? at)));
      this.moveJob(job, "cancelled", at);
      return { job: id, already: false };
    },
    "team.resume": (p) => {
      if (typeof p?.shop === "string" && p.shop !== this.shop) throw new OpError("shop_moved", t("team.shopMoved"));
      if (this.paused) {
        this.paused = null;
        this.tellMembers();
        // A member the owner paused alone stays paused, and its waiting messages keep waiting for its own Resume.
        for (const key of Object.keys(this.queues)) if (!this.stoppedByPause(splitKey(key)[0])) this.startQueued(key);
      }
      return this.teamState();
    },
    // One member paused alone (the redesign's "Pause or remove one member"): Pause everyone's hold, for that member only.
    // Its turns stop at once but one that waits on the owner's answer, and its running jobs read paused. Pausing it again
    // changes nothing and keeps when it began.
    "team.pauseMember": (p) => {
      if (typeof p.shop === "string" && p.shop !== this.shop) throw new OpError("shop_moved", t("team.shopMoved"));
      const bot = this.memberToPause(p.member);
      if (!this.pausedAlone.has(bot)) {
        this.pausedAlone.set(bot, { since: this.now(), stopped: this.jobs.filter((j) => j.bot === bot && j.stage === "working").map((j) => j.id) });
        this.stopTurnsOf(bot);
        this.broadcast({ event: "bots.update", bot });
      }
      return this.teamState();
    },
    "team.resumeMember": (p) => {
      if (typeof p.shop === "string" && p.shop !== this.shop) throw new OpError("shop_moved", t("team.shopMoved"));
      const bot = this.memberToPause(p.member);
      if (this.pausedAlone.delete(bot)) {
        this.broadcast({ event: "bots.update", bot });
        if (!this.stoppedByPause(bot)) for (const key of Object.keys(this.queues)) if (splitKey(key)[0] === bot) this.startQueued(key);
      }
      return this.teamState();
    },
    // A member's powers as the owner chose them (item 237m): Never, or back to Asks first, for each write of Nam, Pim and Ton.
    "team.powers": (p) => this.powersView(this.choosingMember(p)),
    "team.setPower": (p) => this.setPower(p),
    // Practice's sample team is fixed, so it offers no member to add and none to remove (its team state has no `templates`).
    // Choosing the team is the connected runtime's, where the owner adds each member from its template (item 237e).
    "team.add": () => { throw new OpError("not_yet", t("rt.notYet")); },
    "team.removal": () => { throw new OpError("not_yet", t("rt.notYet")); },
    "team.removalDecision": () => { throw new OpError("not_yet", t("rt.notYet")); },
    "team.remove": () => { throw new OpError("not_yet", t("rt.notYet")); },

    // ---- what the team knows: every answer is the package's, with the clock and the units changed at the edge. The list is
    // the shop being viewed; a change acts on the shop its list was read for, as on the connected runtime.
    "memory.list": () => this.atTeam(this.shop, MEMORY_WORDS, () => ({ shop: this.shop, facts: this.memory.facts.map((f) => this.factView(f)) })),
    "memory.remember": (p) => this.atTeam(p.shop, MEMORY_WORDS, () => ({ fact: this.applyMemory(rememberFact(this.memory, p.text, this.nowMs())) })),
    "memory.confirm": (p) => this.atTeam(p.shop, MEMORY_WORDS, () => ({ fact: this.applyMemory(confirmFact(this.memory, this.needText(p.fact, "fact"), this.nowMs())) })),
    // "Which is right?" (item 237w): the package's pick, which answers both sides.
    "memory.pick": (p) => this.atTeam(p.shop, MEMORY_WORDS, () => {
      const picked = pickFact(this.memory, this.needText(p.fact, "fact"), this.nowMs());
      if (!picked.ok) throw new OpError(picked.reason, MEMORY_REFUSAL[picked.reason]);
      this.memory = picked.state;
      return { fact: this.factView(picked.fact), overruled: this.factView(picked.overruled) };
    }),
    "memory.correct": (p) => this.atTeam(p.shop, MEMORY_WORDS, () => ({ fact: this.applyMemory(correctFact(this.memory, this.needText(p.fact, "fact"), p.text, this.nowMs())) })),
    "memory.removal": p => this.atTeam(p.shop, MEMORY_WORDS, async () => {
      const fact = this.memory.facts.find(one => one.id === p.fact);
      if (!fact) throw new OpError("not_found", MEMORY_REFUSAL.not_found);
      if (fact.text !== p.text) throw new OpError("fact_changed", t("rt.change.refused"));
      const id = this.nextId("memory-removal");
      const { result, next } = openTransition(undefined, { id, kind: "command", expiresAt: this.nowMs() + 600_000,
        detail: { action: "memory.forget", tenant: p.shop, factId: fact.id, text: fact.text },
        options: [{ id: "remove", label: "Forget", effect: "approve" }, { id: "keep", label: "Cancel", effect: "decline" }],
      }, this.nowMs());
      if (!result.ok || !next) throw new OpError("approval_required", t("rt.change.refused"));
      this.removalAsks.set(id, next);
      return { id, revision: result.request.revision };
    }),
    "memory.removalDecision": p => this.atTeam(p.shop, MEMORY_WORDS, async () => {
      const record = this.removalAsks.get(p.approval.id);
      if ((record?.request.detail as { tenant?: string })?.tenant !== p.shop) throw new OpError("approval_mismatch", t("rt.change.refused"));
      const { result, next } = decideTransition(record, { requestId: p.approval.id, seenRevision: p.approval.revision,
        optionId: p.approve ? "remove" : "keep", role: "owner", decidedBy: "practice-owner" }, { running: {}, now: this.nowMs() });
      if (!result.ok) throw new OpError(result.refused === "expired" ? "approval_expired" : result.refused, t("rt.change.refused"));
      if (next) this.removalAsks.set(p.approval.id, next);
      return {};
    }),
    "memory.forget": (p) =>
      this.atTeam(p.shop, MEMORY_WORDS, async () => {
        const id = this.needText(p.fact, "fact");
        const current = this.memory.facts.find(one => one.id === id);
        if (!current) throw new OpError("not_found", MEMORY_REFUSAL.not_found);
        const approval = typeof p.approval === "string" ? this.removalAsks.get(p.approval) : undefined;
        const detail = approval?.request.detail as { tenant?: string; factId?: string; text?: string } | undefined;
        if (!approval || approval.status !== "decided" || approval.decision.optionId !== "remove" ||
            detail?.tenant !== p.shop || detail.factId !== id || detail.text !== current.text ||
            !approval.request.expiresAt || approval.request.expiresAt <= this.nowMs() || this.consumedRemovals.has(p.approval!)) {
          throw new OpError("approval_required", t("rt.change.refused"));
        }
        const forgotten = forgetFact(this.memory, id);
        if (!forgotten.ok) throw new OpError(forgotten.reason, MEMORY_REFUSAL[forgotten.reason]);
        this.consumedRemovals.add(p.approval!);
        this.memory = forgotten.state;
        for (const [approvalId, record] of this.removalAsks) {
          const detail = record.request.detail as { factId?: string; text?: string };
          if (detail.factId === id) {
            const { text: _text, ...rest } = detail;
            this.removalAsks.set(approvalId, { ...record, request: { ...record.request, detail: rest } });
          }
        }
        return { fact: id };
      }),

    // ---- the team's routines: the package makes each routine, says its timing and works out its next run. The list is the
    // shop being viewed; a change acts on the shop its list was read for, as on the connected runtime.
    "routine.list": () => this.atTeam(this.shop, ROUTINES_WORDS, () => ({ shop: this.shop, routines: this.routines.map((r) => this.routineView(r)) })),
    "routine.create": (p) =>
      this.atTeam(p.shop, ROUTINES_WORDS, () => {
        // What the API would refuse for the routine's shape is refused first, by the same rule the connected runtime sends nothing for.
        const refused = newRoutineRefusal(p);
        if (refused) throw new OpError(refused, ROUTINE_REFUSAL[refused]);
        // The caller's own timing object is not kept: a routine made from it must not change when the caller later edits it.
        const trigger = typeof p.trigger === "object" && p.trigger !== null ? copy(p.trigger) : p.trigger;
        const made = createRoutine({
          id: "candidate",
          name: p.name,
          action: p.action,
          trigger,
          ...(p.timeZone === undefined ? {} : { timeZone: p.timeZone }),
          ...(p.asksFirst === undefined ? {} : { asksFirst: p.asksFirst }),
        });
        if (!made.ok) throw new OpError(made.reason, ROUTINE_REFUSAL[made.reason]);
        const member = p.member === undefined ? RUN_MEMBER[made.routine.action] : p.member;
        if (typeof member !== "string" || !Object.hasOwn(MEMBER_WORK, member)) {
          throw new OpError("unknown_member", t("routines.problem.member"));
        }
        if (!MEMBER_WORK[member].includes(made.routine.action)) {
          throw new OpError("wrong_member", t("routines.problem.member"));
        }
        const isDraft = p.draft === true;
        const createId = typeof p.createId === "string" ? p.createId : undefined;
        const shopKey = typeof p.shop === "string" ? p.shop : "";
        const canonicalTrigger =
          made.routine.trigger.kind === "weekly"
            ? { kind: "weekly", weekdays: [...new Set(made.routine.trigger.weekdays)].sort((a, b) => a - b), at: made.routine.trigger.at }
            : made.routine.trigger.kind === "daily"
              ? { kind: "daily", at: made.routine.trigger.at }
              : made.routine.trigger.kind === "monthly"
                ? { kind: "monthly", day: made.routine.trigger.day, at: made.routine.trigger.at }
                : made.routine.trigger.kind === "window"
                  ? { kind: "window", from: made.routine.trigger.from, to: made.routine.trigger.to }
                  : { kind: "stockBelow", threshold: made.routine.trigger.threshold };
        const fingerprint = JSON.stringify({
          name: made.routine.name,
          action: made.routine.action,
          trigger: canonicalTrigger,
          timeZone: made.routine.timeZone,
          asksFirst: made.routine.asksFirst,
          member,
          paused: isDraft,
          pausedReason: isDraft ? "draft" : null,
        });
        if (createId !== undefined) {
          const shopRecords = this.routineCreateIds.get(shopKey) ?? [];
          const prior = shopRecords.find((r) => r.id === createId);
          if (prior) {
            if (prior.fingerprint === fingerprint) {
              const existing = this.routines.find((r) => r.routine.id === prior.routineId);
              if (existing) return { routine: this.routineView(existing) };
            }
            throw new OpError("create_id_reused", t("routines.err.createIdReused"));
          }
        }
        if (this.routines.length >= MAX_ROUTINES) throw new OpError("full", `The team already has ${MAX_ROUTINES} routines. Remove one first.`);
        const finalRoutine: Routine = { ...made.routine, id: this.nextId("routine") };
        const stored: StoredRoutine = {
          routine: finalRoutine,
          enabled: !isDraft,
          ...(isDraft ? { pausedReason: "draft" } : {}),
          ...(createId !== undefined ? { createId } : {}),
          member,
        };
        this.routines.push(stored);
        if (createId !== undefined) {
          const shopRecords = this.routineCreateIds.get(shopKey) ?? [];
          this.routineCreateIds.set(
            shopKey,
            [...shopRecords, { id: createId, routineId: finalRoutine.id, fingerprint }].slice(-CREATE_IDS_KEPT),
          );
        }
        return { routine: this.routineView(stored) };
      }),
    // Practice has no model either: its own reader stands in for one (routineWords.ts), and what it cannot read it says.
    "routine.propose": (p) =>
      this.atTeam(p.shop, ROUTINES_WORDS, () => {
        const read = proposeFromWords(typeof p.words === "string" ? p.words : "");
        if (!read.ok) throw new OpError(read.reason, t(WORDS_REFUSAL[read.reason], { max: MAX_WORDS }));
        return { proposal: read.proposal };
      }),
    "routine.run": (p) => this.atTeam(p.shop, ROUTINES_WORDS, () => this.runRoutine(p.routine, p.press, p.pressedAt)),
    "routine.pause": (p) => this.atTeam(p.shop, ROUTINES_WORDS, () => ({ routine: this.switchRoutine(p.routine, false) })),
    "routine.resume": (p) => this.atTeam(p.shop, ROUTINES_WORDS, () => ({ routine: this.switchRoutine(p.routine, true) })),
    // Removing a routine takes the same exact ask as the connected runtime's (item 238b): opened by Customize's Remove question,
    // settled once by its press, and consumed by the removal, with approval-core's own transitions over the demo.
    "routine.removal": (p) =>
      this.atTeam(p.shop, ROUTINES_WORDS, () => {
        const stored = this.routines.find((r) => r.routine.id === p.routine);
        if (!stored) throw new OpError("not_found", "No such routine.");
        if (stored.routine.name !== p.name) throw new OpError("routine_changed", t("rt.change.refused"));
        const id = this.nextId("routine-removal");
        const { result, next } = openTransition(undefined, { id, kind: "command", expiresAt: this.nowMs() + 600_000,
          detail: { action: "routine.remove", tenant: p.shop, routineId: stored.routine.id, name: stored.routine.name },
          options: [{ id: "remove", label: "Remove routine", effect: "approve" }, { id: "keep", label: "Cancel", effect: "decline" }],
        }, this.nowMs());
        if (!result.ok || !next) throw new OpError("approval_required", t("rt.change.refused"));
        this.removalAsks.set(id, next);
        return { id, revision: result.request.revision };
      }),
    "routine.removalDecision": (p) => this.atTeam(p.shop, ROUTINES_WORDS, () => {
      const record = this.removalAsks.get(p.approval.id);
      const detail = record?.request.detail as { action?: string; tenant?: string } | undefined;
      if (detail?.action !== "routine.remove" || detail.tenant !== p.shop) throw new OpError("approval_mismatch", t("rt.change.refused"));
      const { result, next } = decideTransition(record, { requestId: p.approval.id, seenRevision: p.approval.revision,
        optionId: p.approve ? "remove" : "keep", role: "owner", decidedBy: "practice-owner" }, { running: {}, now: this.nowMs() });
      if (!result.ok) throw new OpError(result.refused === "expired" ? "approval_expired" : result.refused, t("rt.change.refused"));
      if (next) this.removalAsks.set(p.approval.id, next);
      return {};
    }),
    "routine.allowNightReplies": (p) => this.atTeam(p.shop, ROUTINES_WORDS, () => ({ routine: this.setNightReplies(p.routine, true) })),
    "routine.stopNightReplies": (p) => this.atTeam(p.shop, ROUTINES_WORDS, () => ({ routine: this.setNightReplies(p.routine, false) })),
    "routine.declineOffer": (p) => this.atTeam(p.shop, ROUTINES_WORDS, () => ({ routine: this.declineOffer(p.routine) })),
    "routine.remove": (p) =>
      this.atTeam(p.shop, ROUTINES_WORDS, () => {
        const key = this.needText(p.routine, "routine");
        const at = this.routines.findIndex((r) => r.routine.id === key);
        if (at < 0) throw new OpError("not_found", "No such routine.");
        const approval = typeof p.approval === "string" ? this.removalAsks.get(p.approval) : undefined;
        const detail = approval?.request.detail as { action?: string; tenant?: string; routineId?: string; name?: string } | undefined;
        if (!approval || approval.status !== "decided" || approval.decision.optionId !== "remove" ||
            detail?.action !== "routine.remove" || detail.tenant !== p.shop || detail.routineId !== key ||
            detail.name !== this.routines[at].routine.name || !approval.request.expiresAt ||
            approval.request.expiresAt <= this.nowMs() || this.consumedRemovals.has(p.approval!)) {
          throw new OpError("approval_required", t("rt.change.refused"));
        }
        this.consumedRemovals.add(p.approval!);
        this.routines.splice(at, 1);
        return { routine: key };
      }),

    // ---- Customize › Connections: the sample vault and outposts, which only the person's own shop has. The list is the
    // shop being viewed; a change acts on the shop its row was read for, as on the connected runtime.
    "connections.list": () => this.atVault(this.shop, () => ({ ok: true, value: this.vault.list(OWN_SHOP) })),
    "connections.add": (p) => this.atVault(p.shop, () => {
      const { shop: _shop, ...fields } = p;
      const added = this.vault.add(fields, this.now());
      return added.ok ? { ok: true, value: { signIn: added.value } } : added;
    }),
    "connections.password": (p) => this.atVault(p.shop, () => {
      const changed = this.vault.password(p.signIn, p.password, this.now());
      return changed.ok ? { ok: true, value: { signIn: changed.value } } : changed;
    }),
    "connections.members": (p) => this.atVault(p.shop, () => {
      const changed = this.vault.members(p.signIn, p.members);
      return changed.ok ? { ok: true, value: { signIn: changed.value } } : changed;
    }),
    "connections.renameSignIn": (p) => this.atVault(p.shop, () => {
      const renamed = this.vault.renameSignIn(p.signIn, p.site);
      return renamed.ok ? { ok: true, value: { signIn: renamed.value } } : renamed;
    }),
    "connections.change": (p) => this.atVault(p.shop, () => {
      const { shop: _shop, signIn, ...fields } = p;
      const changed = this.vault.change(signIn, fields, this.now());
      return changed.ok ? { ok: true, value: { signIn: changed.value } } : changed;
    }),
    "connections.removeSignIn": (p) => this.atVault(p.shop, () => {
      const removed = this.vault.removeSignIn(p.signIn);
      return removed.ok ? { ok: true, value: { signIn: removed.value } } : removed;
    }),
    "connections.rename": (p) => this.atVault(p.shop, () => {
      const renamed = this.vault.rename(p.outpost, p.name);
      return renamed.ok ? { ok: true, value: { outpost: renamed.value } } : renamed;
    }),
    "connections.remove": (p) => this.atVault(p.shop, () => {
      const removed = this.vault.remove(p.outpost);
      return removed.ok ? { ok: true, value: { outpost: removed.value } } : removed;
    }),

    // ---- Customize › Connections, Google Sheets: the sample sheet, which only the person's own shop has (google.ts). Nothing is
    // sent and no window opens; a change acts on the shop its row was read for, as on the connected runtime.
    "google.status": () => this.atGoogle(this.shop, () => ({ ok: true, value: this.google.status(OWN_SHOP, this.now()) })),
    "google.connect": (p) => this.atGoogle(p.shop, () => this.google.connect(this.now())),
    "google.disconnect": (p) => this.atGoogle(p.shop, () => this.google.disconnect()),
    "google.books": (p) => this.atGoogle(p.shop, () => this.google.books(p.month, this.nowMs())),

    // ---- The Artifacts page: Practice publishes nothing. A link is public and belongs to a shop's account on the API, so every
    // op is refused here with words that say so, and nothing is kept or sent.
    "artifacts.list": () => this.practiceLinks(),
    "artifacts.publish": () => this.practiceLinks(),
    "artifacts.publishSkills": () => this.practiceLinks(),
    "artifacts.removal": () => this.practiceLinks(),
    "artifacts.removalDecision": () => this.practiceLinks(),
    "artifacts.remove": () => this.practiceLinks(),
    // Practice keeps no chat on the API, so it shares none (gap-share-chat).
    "chatLinks.target": () => this.practiceLinks(),
    "chatLinks.list": () => this.practiceLinks(),
    "chatLinks.create": () => this.practiceLinks(),
    "chatLinks.stop": () => this.practiceLinks(),

    // ---- Manut's update feed (item 333a): Practice has no shop in the cloud to post from, so its feed is empty, and the Manut page
    // shows only Kit's coding jobs on this Mac.
    "updates.list": () => ({ shop: this.shop, posts: [], next: null }),
    // The daily summary (item 333b) spends from a shop's AI budget, which Practice has none of, so its switch is not shown.
    "updates.summary": () => ({ shop: this.shop, summary: null }),
    "updates.setSummary": () => {
      throw new OpError("unavailable", t("mfeed.err.unavailable"));
    },

    // ---- Settings › People: the sample owner, helper and invite, which only the person's own shop has. The list is the shop
    // being viewed; a change acts on the shop its list was read for, as on the connected runtime.
    "people.list": () => this.atPeople(this.shop, () => ({ ok: true, value: this.people.list(OWN_SHOP, this.now()) })),
    "people.inviteApproval": (p) => this.atPeople(p.shop, () => {
      const opened = this.people.openInviteApproval(p.shop, p.name, p.identity, this.now());
      return opened.ok ? { ok: true, value: { approval: opened.value } } : opened;
    }),
    "people.inviteApprovalDecision": (p) => this.atPeople(p.shop, () => this.people.decideInviteApproval(p.approval, p.approve, this.now())),
    "people.invite": (p) => this.atPeople(p.shop, () => {
      const made = this.people.makeInvite(p.name, p.identity, this.now(), p.approval);
      return made.ok ? { ok: true, value: { invite: made.value } } : made;
    }),
    "people.cancelInvite": (p) => this.atPeople(p.shop, () => {
      const done = this.people.cancelInvite(p.invite);
      return done.ok ? { ok: true, value: { invite: done.value } } : done;
    }),
    "people.remove": (p) => this.atPeople(p.shop, () => this.people.remove(p.helper)),
    "people.setAway": (p) => this.atPeople(p.shop, () => {
      const done = this.people.setAway(p.helper, p.until, this.now());
      return done.ok ? { ok: true, value: { away: done.value } } : done;
    }),
    "people.clearAway": (p) => this.atPeople(p.shop, () => {
      const done = this.people.clearAway();
      return done.ok ? { ok: true, value: { away: done.value } } : done;
    }),
    "people.allowHours": (p) => this.atPeople(p.shop, () => this.people.allowHours(p.helper, p.allowed)),
    "people.security": () => this.atPeople(this.shop, () => ({ ok: true, value: this.people.security(OWN_SHOP) })),
    "people.signOutDevice": (p) => this.atPeople(p.shop, () => this.people.signOutDevice(p.helper, p.device)),
    // The person's own usual hours: only at Ran Pa Noi, which they help at. At a shop of their own they are its owner, who has none.
    "people.mine": () => this.atHelped(this.shop, () => ({ ok: true, value: this.helped.read(HELPED_SHOP) })),
    "people.setHours": (p) => this.atHelped(p.shop, () => this.helped.set(p.hours)),
    "people.setAccess": (p) => this.atPeople(p.shop, () => this.people.setAccess(p.helper, p.access, p.on)),

    // ---- Settings › Permission: the shop's consent to cloud work, of the person's own shop and of each shop they made here. The
    // read is of the shop being viewed; a change acts on the shop its consent was read for, as on the connected runtime.
    "consent.read": () => this.atTeam(this.shop, CONSENT_WORDS, () => this.consent.read(this.shop)),
    "consent.set": (p) => this.atTeam(p.shop, CONSENT_WORDS, () => {
      // The API takes exactly true or false (apps/api/src/shops.ts, `recordConsent`), and so does Practice.
      if (typeof p.cloudWork !== "boolean") throw new OpError("invalid_request", "Say true to allow cloud work or false to take it back.");
      return this.consent.set(p.shop, p.cloudWork, this.now());
    }),
    // ---- Manut's proactive job suggestions (item 383e): cloud-only behind chatJobs; Practice returns none.
    "chat.suggestion": () => ({ shop: this.shop, suggestion: null }),
    "chat.suggestion.dismiss": () => { throw new OpError("not_yet", t("rt.notYet")); },
    "chat.suggestion.accept": () => { throw new OpError("not_yet", t("rt.notYet")); },

    // ---- Settings › How Manut answers (item 237x): readable by both owner and helper (read-only on HELPED_SHOP),
    // writable by owner alone with validation and approval-invariance refusal.
    "answers.read": () => this.answerStyle.read(this.shop, this.shop !== HELPED_SHOP),
    "answers.set": (p) => {
      const target = this.shopRows().find((r) => r.id === p.shop);
      if (!target) throw new OpError("not_found", t("rt.notFound"));
      if (target.role !== "owner") throw new OpError("owner_only", t("ans.err.ownerOnly"));
      return this.answerStyle.set(p.shop, Object.fromEntries(Object.entries(p).filter(([name]) => name !== "shop")), this.now());
    },

    // ---- The side menu's budget pill (item 247b): Practice calls no paid model and keeps no budget, so it has none to show, and a
    // made-up month would be a figure nobody spent.
    "budget.read": () => {
      throw new OpError("no_budget", "Practice spends nothing from an AI budget.");
    },

    // ---- Settings › General's workspace and Security's own devices (item 237u). Only a workspace the person owns here: Noi
    // Photography, which they help at, is refused as the API refuses a helper. Practice has no email, so no deletion link is
    // ever said to be sent.
    "workspace.rename": (p) => {
      const shop = this.ownedHere(p.shop);
      const name = workspaceNameOf(p.name);
      if (!name) throw new OpError("invalid_name", t("wsx.err.failed"));
      this.workspace.rename(shop, name);
      const made = this.made.find((one) => one.id === shop);
      if (made) made.name = name;
      this.soon(() => this.broadcast({ event: "shops.update", bot: "buddy" }));
      return { shop, name };
    },
    "workspace.export": (p) => {
      const shop = this.ownedHere(p.shop);
      const name = this.shopRows().find((one) => one.id === shop)?.name ?? "";
      return { shop, text: this.workspace.exportOf(shop, name, this.now()) };
    },
    "workspace.askDeletion": (p) => {
      this.ownedHere(p.shop);
      throw new OpError("practice", t("wsx.err.failed"));
    },
    "workspace.devices": () => ({ ...this.workspace.list(this.ownedHere(this.shop), this.now()) }),
    "workspace.signOutDevice": (p) => {
      const done = this.workspace.signOut(this.ownedHere(p.shop), p.device, this.now());
      if (done !== "ok") throw new OpError(done, t("wsx.err.failed"));
      return { device: p.device };
    },
    "workspace.signOutOthers": (p) => ({ signedOut: this.workspace.signOutOthers(this.ownedHere(p.shop), this.now()) }),
  };

  /** `shop` when the person owns it here, or the refusal the API would give: `owner_only` at Noi Photography, `not_found` else. */
  private ownedHere(shop: unknown): string {
    const row = this.shopRows().find((one) => one.id === shop);
    if (!row) throw new OpError("not_found", t("rt.notFound"));
    if (row.role !== "owner") throw new OpError("owner_only", t("wsx.err.failed"));
    return row.id;
  }

  /** The person's shops as the switcher lists them: the ones they own first (their own sample shop, then each one they made
   *  here, oldest first), then Noi Photography, which they help at, as the API lists a person's shops. */
  private shopRows(): ShopRow[] {
    const [own, ...helped] = sampleShops();
    // A rename in Settings (item 237u) is kept for as long as the page, as everything in Practice is.
    const renamed = this.workspace.nameOf(own.id);
    return [renamed ? { ...own, name: renamed } : own, ...this.made.map((shop) => ({ ...shop })), ...helped];
  }

  /** Make your shop, in Practice: a shop of the person's own, named as they typed, with no network. It refuses as the API
   *  would (a name it would not keep, a kind it does not have, more than `MADE_SHOPS_LIMIT` made shops), and is then listed
   *  with their other shops and shown on every page, with the demo team, as the API's own shop would be. */
  private makeShop(p: OpMap["shops.make"]["params"]): OpMap["shops.make"]["result"] {
    const name = shopNameOf(p.name);
    if (!name) throw new OpError("invalid_name", "A workspace's name is 1 to 80 characters.");
    const ownerName = shopNameOf(p.ownerName);
    if (!ownerName) throw new OpError("invalid_owner_name", "Your name is 1 to 80 characters.");
    if (p.template !== null && !isShopTemplateId(p.template)) throw new OpError("unknown_template", "There is no such kind of business.");
    if (this.made.length >= MADE_SHOPS_LIMIT) {
      throw new OpError("too_many_shops", `One account can make ${MADE_SHOPS_LIMIT} workspaces, and this one has.`);
    }
    const shop: ShopRow = { id: `${MADE_SHOP}${this.made.length + 1}`, name, owner: ownerName, role: "owner" };
    this.made.push(shop);
    this.shop = shop.id;
    this.soon(() => this.broadcast({ event: "shops.update", bot: "buddy" }));
    return { shop: { ...shop } };
  }

  /** The owner's link code, in Practice: a pretend one that links nothing. There is no API and no operator here, so the same code
   *  comes every time with nothing sent, and it ends after the 15 minutes a real one lasts, so the whole screen can be tried: the
   *  code, its clock, its end and a new code. */
  private ownerCode(): OpMap["shops.ownerCode"]["result"] {
    return { code: PRACTICE_OWNER_CODE, expiresAt: this.now() + OWNER_CODE_LIFE_MS / 1000 };
  }

  /** Runs a Connections op on `shop`'s sample vault: the person's own shop's. At Noi Photography they are a helper, and only Noi,
   *  its owner, sees its sign-ins and outposts, as the API answers a helper's session; any other shop is not theirs. */
  private atVault<T>(shop: unknown, run: () => VaultResult<T>): T {
    if (shop === HELPED_SHOP) throw new OpError("owner_only", "Only Noi, the workspace's owner, sees its sign-ins and outposts.");
    if (this.made.some((one) => one.id === shop)) throw new OpError("not_yet", MADE_IN_PRACTICE);
    if (shop !== OWN_SHOP) throw new OpError("not_found", "no such shop");
    const done = run();
    if (!done.ok) throw new OpError(done.code, done.message);
    return done.value;
  }

  /** Runs a Google Sheets op on `shop`'s sample sheet: the person's own shop's. At Noi Photography they are a helper, and only Noi, its
   *  owner, sees or changes its Google Sheets, as the API answers a helper's session; any other shop is not theirs. */
  private atGoogle<T>(shop: unknown, run: () => GoogleResult<T>): T {
    if (shop === HELPED_SHOP) throw new OpError("owner_only", "Only Noi, the workspace's owner, sees or changes its Google Sheets.");
    if (this.made.some((one) => one.id === shop)) throw new OpError("not_yet", MADE_NO_SHEET);
    if (shop !== OWN_SHOP) throw new OpError("not_found", "no such shop");
    const done = run();
    if (!done.ok) throw new OpError(done.code, done.message);
    return done.value;
  }

  /** Runs a People op on `shop`'s sample people: the person's own shop's. At Noi Photography they are a helper, and only Noi, its owner,
   *  sees or changes who can help there, as the API answers a helper's session; any other shop is not theirs. */
  private atPeople<T>(shop: unknown, run: () => PeopleResult<T>): T {
    if (shop === HELPED_SHOP) throw new OpError("owner_only", "Only Noi, the workspace's owner, sees or changes who can help at Noi Photography.");
    if (this.made.some((one) => one.id === shop)) throw new OpError("not_yet", MADE_IN_PRACTICE);
    if (shop !== OWN_SHOP) throw new OpError("not_found", "no such shop");
    const done = run();
    if (!done.ok) throw new OpError(done.code, done.message);
    return done.value;
  }

  /** Runs a helper's own op on `shop`: only Ran Pa Noi, the sample shop they help at. A shop of their own is refused `helper_only`,
   *  as the API refuses an owner's session; any other shop is not theirs. */
  private atHelped<T>(shop: unknown, run: () => PeopleResult<T>): T {
    if (shop === OWN_SHOP || this.made.some((one) => one.id === shop)) throw new OpError("helper_only", "Only a helper has usual hours here.");
    if (shop !== HELPED_SHOP) throw new OpError("not_found", "no such shop");
    const done = run();
    if (!done.ok) throw new OpError(done.code, done.message);
    return done.value;
  }

  /** Runs an op of the team's memory or routines on `shop`: the person's own sample shop's, or a shop they made here, which has the
   *  demo team as every page shows it. At Noi Photography they are a helper, and only Noi, its owner, sees or changes what its team knows
   *  and its routines, as the API answers a helper's session; any other shop is not theirs. `what` says which, for the words. */
  private atTeam<T>(shop: unknown, what: string, run: () => T): T {
    if (shop === HELPED_SHOP) throw new OpError("owner_only", `Only Noi, the workspace's owner, sees or changes ${what} at Noi Photography.`);
    if (shop !== OWN_SHOP && !this.made.some((one) => one.id === shop)) throw new OpError("not_found", "no such shop");
    return run();
  }

  /** Every artifact op in Practice: a public link needs a shop's account on the API, which Practice has none of. */
  private practiceLinks(): never {
    throw new OpError("practice", t("art.err.practice"));
  }

  private unsupported(): never {
    throw new OpError("unsupported", UNSUPPORTED);
  }
}

/** What `atTeam` says about each half of the team's record in a shop the person only helps at. */
const MEMORY_WORDS = "what the team knows";
const ROUTINES_WORDS = "the team's routines";
const CONSENT_WORDS = "whether the team may work in the cloud";

/** What People and Connections say about a shop made in Practice, which has no sample people or sign-ins of its own. */
const MADE_NO_SHEET = "A workspace you made in Practice has no sample Google Sheet. Switch back to your own workspace to try it.";
const MADE_IN_PRACTICE = "A workspace you made in Practice has no sample helpers or sign-ins. Switch back to your own workspace to try them.";

let shared: MockHost | null = null;
/** The one runtime every adapter in this page talks to, as every client of a real runtime would. */
export function sharedHost(): MockHost {
  // Buddy answers through the coding agent on this computer: the shell's Buddy chat in the app, the stand-in agent in a
  // plain browser (src/sessions/host.ts). Its box's choices are kept past a restart in this page's storage (item 248), for
  // the chats that exist again at the next start (`lastsAcrossRuns`).
  // Item 304: which road answers is the person's choice in Settings › Buddy's AI (ownKey.ts): their own key, kept in the
  // keychain by the shell, or the coding agent; Manut AI's hosted allowance stays "coming soon" here, since Practice has
  // no backend to ask whether it is on.
  if (shared) return shared;
  const chooser = new ChoosingBuddy(
    new AgentBuddy(() => getHost(), pageKeeping(lastsAcrossRuns)),
    new KeyBuddy(() => getHost()),
    {
      choice: aiChoice,
      keys: () => getHost().ownKeyStatus(),
      hosted: async () => false,
    },
    null,
    new SampleBuddy(),
  );
  onAiChoice(() => void chooser.pick());
  return (shared = new MockHost({ buddy: chooser, chatLog: getHost() }));
}
