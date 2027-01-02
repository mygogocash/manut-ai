// The protocol between the screens and whatever answers them, version 1: requests by op name, events by name.
//
// This file is the contract of the runtime seam (`src/runtime`). It was written as Oh My Hermes' "UI <-> bridge
// protocol" for its Python bridge in front of Hermes Agent, which is why ops and comments speak of Hermes, profiles,
// gateways and `bridge`. Manut AI keeps the shapes unchanged, so the store, the chat and the cards work as they did,
// and changes only who answers: the in-process runtime (`src/runtime/mock`) today, a real backend later. An op group
// a runtime does not have is declared in its `RuntimeCapabilities`, not removed from here.

import type { AnswerStyleOps } from "../runtime/answerStyle";
import type { ConnectionOps } from "../runtime/connections";
import type { BudgetOps } from "../runtime/budget";
import type { WorkspaceOps } from "../runtime/workspace";
import type { ConsentOps } from "../runtime/consent";
import type { GoogleOps } from "../runtime/google";
import type { ArtifactOps } from "../runtime/artifacts";
import type { MadeOps } from "../runtime/made";
import type { ChatLinkOps } from "../runtime/chatLinks";
import type { MemoryOps } from "../runtime/memory";
import type { MissionOps } from "../runtime/mission";
import type { MakeShopOps } from "../runtime/makeShop";
import type { OwnerCodeOps } from "../runtime/ownerCode";
import type { PeopleOps } from "../runtime/people";
import type { RoutineLastRun, RoutineOps, RoutinePausedReason, RunProgress } from "../runtime/routines";
import type { JobSuggestion, SuggestionEvent, SuggestionOps } from "../runtime/suggestions";
import type { UpdateOps } from "../runtime/updates";
import type { AgentRunSummary, CliAgent, CliAgentStatus, NodePr, RunDetail } from "./runs";

export type { JobSuggestion, SuggestionEvent };

export type BotStatus = "online" | "offline" | "starting";

export interface Bot {
  name: string;
  display_name: string;
  is_default: boolean;
  model: string;
  provider: string;
  description: string;
  status: BotStatus;
  running: boolean;
  /** Pause everyone or an individual member pause stopped this member until resumed; absent or false for a member at work. */
  paused?: boolean;
  /** True only when team-wide Pause everyone is active (as opposed to pausing this member alone). */
  paused_with_everyone?: boolean;
  /** Changes whenever the bot's own picture changes; null = no picture, the built-in face is used. */
  avatar_rev?: number | null;
  /** A bot on another computer, reached over SSH (its name is `<peer>:<profile>`); absent for this computer's bots. */
  host?: BotHost;
}

/** Where a bot on another computer lives: the peer manut's shell links over `ssh`. */
interface BotHost {
  kind: "ssh";
  peer: string;
  label: string;
  host: string;
}

/** What a forwarded peer has, for the confirm card (`peers.probe`: its hello and bots.list only). */
interface PeerProbe {
  version: string;
  hermes: { home: string; version: string };
  bots: { name: string; display_name: string; model: string; provider: string; status: BotStatus }[];
}

/** When a plugin change takes effect for the bot, from Hermes' own answer. live: its next conversation. reload: the
 *  bot's gateway did not reload; one press asks it again (`plugins.reload`). restart: only a restart of
 *  `restart_bot` (the host gateway, unless the bot runs its own) loads it. */
interface PluginLoad {
  load?: "live" | "reload" | "restart";
  restart_bot?: string;
}

/** One live unit Hermes named when it refused: what it is, its name when Hermes gave one, how long it has run, and
 *  whose it is (a chat by its session key, a scheduled job by the bot that holds it; null when Hermes did not say). */
export type WorkUnit = { kind: "chat" | "cron" | "task" | "run" | "work"; name: string | null; secs: number | null; bot: string | null };
export type RestartResult =
  | { outcome: "ok"; bots?: string[] }
  | { outcome: "refused"; work: WorkUnit[] }
  | { outcome: "failed"; line: string };
/** The gateway process that serves a bot (named by the profile that owns it) and every bot on it, it included. */
export type RestartScope = { gateway: string; bots: { name: string; display_name: string }[] };

/** What a bot has done, for its page: sessions per place (slack, discord, cron…), skills, routines. */
export interface BotInfo {
  places: Record<string, number>;
  first_active: number | null;
  last_active: number | null;
  skills: number;
  routines: number;
}

/** One of a bot's skills (a `SKILL.md` under `<profile>/skills`), for the composer's `./` picker. */
/** `{slack: {C0BLC924P1P: "#docs-harness"}, discord: {1544…: "#cron"}}`: names for link chips. */
export interface LinkPlaces {
  slack: Record<string, string>;
  discord: Record<string, string>;
}

export interface Skill {
  name: string;
  /** One line, clipped to about 120 characters; "" when the skill has none. */
  description: string;
}

/** One slash command a bot answers, from Hermes' own registry (`commands.list`): the composer's `/` menu. */
export interface SlashCommand {
  name: string;
  description: string;
  /** The arguments it takes (`<file>`, `[on|off]`), "" for none. */
  hint?: string;
  /** "command" or "skill"; manut lists commands only, the skills come from `skills.list`. */
  kind?: string;
  /** The sigil the person types before the name. */
  prefix?: string;
}

/** One row of a bot's main chat. `ts` is seconds since epoch (float). */
export interface Msg {
  id: string;
  role: "user" | "assistant";
  text: string;
  ts: number;
  /** user rows of a Connected conversation that carried a kept text file (item 238d2): its name and length in characters. */
  files?: { name: string; chars: number }[];
  /** user rows sent with "Reply there": the thread the person pointed the bot at. */
  reply_to?: ReplyRef | null;
  /** assistant rows: the answer to an automation's delivered result (its inbound row is not sent). */
  watch?: WatchTag;
  /** user rows: steered into a running turn (Hermes' mid-turn steer), shown with its "Sent to …" line. */
  steered?: boolean;
  /** steered rows: when the turn read it (the bot's next row's time, unix s), when there is such a row. */
  steer_read?: number;
  /** steered rows: the first line the bot wrote after it in that turn (its note or its answer). */
  steer_reply?: string;
  /** assistant rows about one of the team's jobs (item 325): the job (a `jobs.list` id), and whether the row is the draft that
   *  job wrote. The answer then carries a card that opens the draft, or the job's steps, in the canvas beside the chat. */
  job?: MsgJob;
  /** assistant rows that are no answer (item 383c3a): the message before this one was given to a member of the team as a job. The row
   *  has no words of its own and `job` says which job it is; the chat draws it as one quiet line that shows the member at work. */
  given?: MsgGiven;
  /** item 400: a user message with no answer after a restart, or an answer cut short before finishing. Shows "This answer was cut short"
   *  and a manual "Try again" control without resending automatically. */
  cut_short?: true;
}

/** What a request was given out as: the kind of work and the member who has it, by the codes the API knows them by. */
export interface MsgGiven {
  kind: string;
  member: string;
}

/** What a message of the person's came to when a member of the team has the work now (`chat.send`'s `given`, item 383c3c). */
export interface SentGiven {
  /** The line that stands where the message was given out, as a read of the chat gives it: no words, with its `job` and `given`. */
  line: Msg;
  /** What else the person should know, in words, when there is something. */
  note?: string;
  /** What reading the request cost, in whole satang, when that is known. */
  cost_satang?: number;
}

/** Why a remaining part from a multi-job chat message was not started yet (item 383k). */
export type RemainingJobStatus =
  | "waiting"
  | "member_paused"
  | "member_off"
  | "never"
  | "customer_not_found"
  | "customer_ambiguous";

/** One remaining part from a message that asked for several jobs (item 383k). */
export interface RemainingJobItem {
  kind: string;
  member: string;
  to?: string;
  status: RemainingJobStatus;
}

/** Explicit single-part follow-up passed on `chat.send` when the owner clicks Start on one remaining job (item 383k). */
export interface OnlyJobParam {
  kind: string;
  to?: string;
}

/** Returned by `chat.send` alongside `given` (or alone when zero parts could run) for multi-job messages (item 383k). */
export interface SentRemainingJobs {
  shop: string;
  started: { kind: string; member: string } | null;
  words: string;
  items: RemainingJobItem[];
  thread?: string;
  with_before?: true;
  before_task_id?: string;
  cost_satang?: number;
}

export interface MsgJob {
  id: string;
  draft: boolean;
  /** the member who wrote the draft, by name, when it is not whoever the chat is with: on Connected every task's thread is
   *  Manut's while its draft is Nam's or Pim's, so the card says whose draft it is rather than the chat's name */
  who?: string;
}

/** The automation whose delivered result a Bot Chat answer replies to: its name and when it came in (unix s). */
interface WatchTag {
  name: string;
  ts: number;
}

/** A thread the bot was pointed at (`target` is Hermes' `platform:chat_id[:thread_id]`). */
export interface ReplyRef {
  target: string;
  label: string;
}

/** A session of the bot that lives somewhere else (Slack, Discord, cron…). Read-only in manut. */
export interface Away {
  id: string;
  source: string;
  label: string;
  title: string;
  started_at: number;
  last_active: number;
  message_count: number;
  running: boolean;
  /** Opens the thread in its own app (slack:// or https://discord.com/channels/…), when known. */
  url?: string | null;
  /** Short place name, e.g. "#product-opengateway". */
  place?: string | null;
  /** The bot's last answer in that thread, as one short plain-text paragraph. */
  last_reply?: string | null;
  last_reply_at?: number | null;
  /** Hermes' send target for that thread (`slack:C…:1731…`); null when there is no thread to reply in. */
  reply_target?: string | null;
}

export interface PeekMsg {
  role: string;
  author?: string;
  text: string;
  ts: number;
}

export interface Routine {
  id: string;
  name: string;
  schedule: string;
  next_run_at: number | string | null;
  last_run_at: number | string | null;
  last_status: string | null;
  enabled: boolean;
  /** The zone `schedule` is read in, when it is a routine of a shop's team or a schedule of its own (kept in a time zone of its
   *  own). Left out for a job that runs on this computer's clock, which needs no zone said. */
  time_zone?: string;
  /** Why the routine was turned off automatically (item 365: `"member_removed"` when its team member left). */
  paused_reason?: RoutinePausedReason | null;
  /** True when the routine itself is switched on but held by Pause everyone on the team (item 365). */
  paused_with_everyone?: boolean;
  /** True when a run of this routine currently has an open ask waiting for the owner in Needs you (item 365). */
  waiting_for_you?: boolean;
  /** Partial delivery progress for the newest run when it sent some and not all (item 365: "2 of 3 sent"). */
  last_progress?: RunProgress | null;
  /** Up to the newest 10 runs of this routine, newest first (item 365; API keeps 30). */
  recent_runs?: RoutineLastRun[];
}

export type ApprovalChoice = "once" | "session" | "always" | "deny";

/** The person's role at a shop: its owner, or a helper the owner invited (docs/people.md). */
export type ShopRole = "owner" | "helper";

/** One shop the person is in, as the runtime lists them for the switcher in the account row (`shops.list`). */
export interface ShopRow {
  id: string;
  name: string;
  /** the owner's name, as the shop's record gives it */
  owner: string;
  role: ShopRole;
}

/** A shop the person's place in ended while the app ran, so the app can say so: removed as its helper, unlinked as its
 *  owner's account (each with when, in seconds, when the API said), or gone from their list with nothing said. */
export interface ShopLeft {
  id: string;
  name: string;
  owner: string;
  why: "removed" | "unlinked" | "gone";
  at: number | null;
}

/** The shop an ask comes from, and what the person is there, which says what the ask's card offers. */
export interface AskShop {
  id: string;
  name: string;
  owner: string;
  role: ShopRole;
}

/** A note a helper passed on to the owner with a request (docs/people.md, "Passing a request on"). */
export interface PassedOnNote {
  /** the helper's name, as the owner gave it; "" when the app was not told it */
  name: string;
  note: string;
  /** seconds, when it was passed on, when known */
  at?: number;
}

/** One cron job of a bot for the Automations page (`automations.list`), read from its `cron/jobs.json`. */
export interface Automation extends Routine {
  bot: string;
  paused: boolean;
  /** What the job asks the bot to do (its prompt, up to 2000 characters). */
  prompt: string;
  /** A script job's file name (Hermes runs the script itself, with no prompt and no model); null otherwise. */
  script: string | null;
  /** Hermes' deliver target: `bot-chat[:<profile>]`, `origin`, `local`, or a `platform:place` target. */
  deliver: string;
  /** Where `origin` lands, when the job was made from a messenger: the platform and place name. */
  origin: { platform: string; place: string } | null;
  created_at: number | string | null;
  last_error: string | null;
  repeat: { times: number | null; completed: number };
}

/** A curated plugin catalog entry (the bot profile's `cache/plugin-catalog.json`, read-only). */
export interface CatalogEntry {
  name: string;
  title: string;
  description: string;
  tier: string;
  category: string;
  version: string;
  repo: string;
  maintainer: string;
  platforms: string[];
  tools: string[];
  hooks: string[];
  requires_env: string[];
}

/** One installed plugin of a bot (`plugins.manage list` through the bot's gateway). */
export interface PluginRow {
  name: string;
  key: string;
  /** The catalog's display title, when the plugin came from the catalog ("" otherwise). */
  title: string;
  version: string;
  description: string;
  /** "bundled" ships with Hermes; "user" is installed in the profile. */
  source: string;
  enabled: boolean;
  tier: string;
  category: string;
  catalog_name: string | null;
  tools: number;
  hooks: number;
  /** Tools the plugin registered in the running gateway (an older bridge leaves it out). */
  live_tools?: number;
  update_available: boolean;
  /** Secret settings the plugin needs that are not set yet (env names); it stays off until they are. */
  needs_env: string[];
}

export interface CatalogResult {
  total: number;
  matched: number;
  entries: CatalogEntry[];
  categories: Record<string, number>;
  generated_at: string | null;
}

export interface InspectResult {
  entry: CatalogEntry;
  sha: string;
  agent: boolean;
  desktop: boolean;
  warnings: string[];
}

/** One question of a clarify ask. Hermes' clarify tool asks 1-5 at once ("interview"); `qid` is its id. */
export interface ClarifyQuestion {
  qid: string;
  question: string;
  choices?: string[];
  /** More than one choice may be picked; the answer is then a JSON array of labels. */
  multi_select?: boolean;
}

/** Per-question answers of an interview: the text (or JSON array for multi-select), null = skipped. */
export type ClarifyAnswers = Record<string, string | null>;

export interface ModelProvider {
  slug: string;
  name: string;
  models: string[];
}

export interface ModelCurrent {
  model: string;
  provider: string;
  reasoning: string;
}

/** `bots.ready`: Hermes' own readiness probe for a bot (`setup.runtime_check`). `unknown`: the gateway could not say
 *  (an older Hermes, or still checking), which the chat treats as ready. */
export interface BotReady {
  ok: boolean;
  provider: string;
  model: string;
  error: string;
  unknown?: boolean;
}

export interface ModelOptions {
  providers: ModelProvider[];
  current: ModelCurrent;
  reasoning_levels: string[];
  /** Connected only, for a team the person owns (item 238ib): each model's price in whole satang for a million tokens, by model.
   *  Its presence also says the choice is the whole team's, not one chat's, so the menu has no reasoning control. */
  prices?: Record<string, { inputSatangPerMillion: number; outputSatangPerMillion: number }>;
}

/** The chat box's choices for a chat that answers through the person's own coding agent (Buddy in Practice,
 *  `agent.box`): the models and effort levels that agent itself listed, the approval levels it may run at, and what this
 *  chat chose. Nothing here is a list of ours: an empty `models` means the agent has not listed any yet. */
export interface AgentBox {
  /** the agent that answers (`claude`), "" when none can */
  agent: string;
  /** its name as the model line says it ("Claude Code", "No coding agent") */
  label: string;
  /** the models it listed, as it named them */
  models: { id: string; label: string; detail?: string }[];
  /** this chat's model (an id of `models`), "" for the agent's own choice */
  model: string;
  /** the model the agent says it runs now, as it names it ("" while it does not run) */
  running: string;
  /** its effort levels, and this chat's ("" for the agent's own) */
  efforts: string[];
  effort: string;
  /** `effort` is this chat's own pick: absent or false, it is what the agent runs at of its own accord, which the box's button does not say
   *  (item 382d) */
  effortPicked?: boolean;
  /** the approval levels it may run at (its own permission modes), and this chat's */
  approvals: string[];
  approval: string;
  /** the MCP servers the agent said it connected, by name, without Manut's own computer use, for Bypass's card (item 356):
   *  absent or null before it said; `more` when it connected others besides those named */
  servers?: { names: string[]; more: boolean } | null;
}

// ---- requests -------------------------------------------------------------------------------

export interface HelloResult {
  bridge: "real" | "mock";
  version: string;
  hermes: { home: string; version?: string };
}

export interface ChatOpenResult {
  session_id: string;
  messages: Msg[];
  running: boolean;
  model: string;
  provider: string;
  reasoning: string;
  /** A chat whose runtime pages its messages (`thread.open` on Connected or local chats on this computer, items 102l-6
   *  and 400) says here that there are older messages than `messages`, as the cursor `thread.older` reads from. */
  older?: string;
  /** item 400: true when a local sealed chat file could not be read (tampered, renamed, missing key, or newer version). */
  unreadable?: true;
}

/** A Hermes chat the bridge created in a picked folder (SESSIONS > oh-my-hermes). */
export interface FolderOpenResult {
  session: string;
  /** Hermes' stored id of that session: what `folder.resume` takes after a restart (an older bridge sends none). */
  stored?: string;
  /** False when manut's folder chat record could not be written: `folder.resume` will refuse it after a restart,
   *  so the row is not attached again by itself (an older bridge sends none). */
  recorded?: boolean;
  cwd: string;
  model: string;
  provider: string;
  reasoning: string;
}

/** A folder chat `folder.open` made before a restart, attached again (`folder.resume`): its messages come back. */
export interface FolderResumeResult extends FolderOpenResult {
  stored: string;
  messages: Msg[];
  running: boolean;
}

/** op name -> { params, result }. `bot` is always the profile name. `session` (optional) names a folder chat
 *  the bridge created with `folder.open`; without it an op acts on the bot's main chat. `id` is the frame's
 *  own request id, so no op takes a param named `id` (accounts use `account`). Mission Control's ops (jobs, the activity
 *  log, Pause everyone) are declared in `src/runtime/mission.ts` and joined here, and so are the Customize page's (what the
 *  team knows, in `src/runtime/memory.ts`, its routines, in `src/runtime/routines.ts`, and its Connections tab, the shop's
 *  vault and outposts, in `src/runtime/connections.ts`; Settings › People, the helpers around the shop, in
 *  `src/runtime/people.ts`; Settings › Permission, the shop's consent to cloud work, in `src/runtime/consent.ts`; and the
 *  owner's link code, in `src/runtime/ownerCode.ts`; the side menu's budget pill, in `src/runtime/budget.ts`). */
export interface OpMap extends MissionOps, MemoryOps, RoutineOps, ConnectionOps, PeopleOps, GoogleOps, ConsentOps, AnswerStyleOps, MakeShopOps, OwnerCodeOps, ArtifactOps, MadeOps, ChatLinkOps, UpdateOps, BudgetOps, WorkspaceOps, SuggestionOps {
  hello: { params: Record<string, never>; result: HelloResult };
  "bots.list": { params: Record<string, never>; result: { bots: Bot[] } };
  "chat.open": { params: { bot: string; existing_only?: boolean }; result: ChatOpenResult };
  /** `reply_to` = an elsewhere session id: the bridge adds that thread as context for the bot.
   *  manut posts nothing. */
  /** `queued`: a held message (steer queue); a still-busy Hermes runs it after its current work, never steers it. */
  /** `note`: on the Connected runtime, Buddy's note naming the conversations it may reach (item 102l-3, src/jobs/reachMarks.ts), which
   *  the runtime posts as the message's `note`, a field of its own that the API gives the model and never keeps in the words (item
   *  102l-5); every other runtime has no such list, and nothing sends it there. `sent_on_from`: on the Connected runtime, the title of the
   *  conversation whose words (`text`, and nothing else) a reach card's Send there or Start conversation posts, posted as `sentOnFrom`
   *  for the API to give the model as the mark, now and in every later turn; every other runtime has no reach cards on Connected's
   *  conversations, and nothing sends it there. `files`: on the Connected runtime, the ids `chat.attach` answered for the text files
   *  this message carries (at most one), posted as the message's `file`, never inside `text` (item 238d); other runtimes stage their
   *  files and ignore it. `may_give`: on the Connected runtime, the person typed these words for Manut themselves, so Manut may give what
   *  they ask for to a member of the team, whose work then starts (item 383c3c). The store sets it only on words a person sent from a box,
   *  and only for a runtime that has `chatJobs`: never on a message an app's button writes, an answer asked for again, or another chat's
   *  words. `given`: a member has the work, and no answer in words follows, so no turn starts. */
  "chat.send": {
    params: { bot: string; text: string; session?: string; reply_to?: string; queued?: boolean; note?: string; sent_on_from?: string; files?: string[]; may_give?: true; only_job?: OnlyJobParam; with_before?: true; before_task_id?: string };
    result: { input_id: string; given?: SentGiven; remaining_jobs?: SentRemainingJobs };
  };
  "chat.interrupt": { params: { bot: string; session?: string }; result: Record<string, never> };
  /** Steer the main chat's running turn (Hermes' `session.steer`): `queued` = taken, `rejected` = not (no turn runs,
   *  or Hermes refused). The bridge never sends a refused steer another way. */
  /** queued = taken; rejected = no agent saw it (safe to send normally); uncertain = may already be with the agent */
  "chat.steer": { params: { bot: string; text: string; session?: string }; result: { status: "queued" | "rejected" | "uncertain" } };
  /** `revision`: the revision of the ask the person answered, sent only for an ask whose event carried one (item 237n). The
   *  runtime decides at that revision, so an answer given to words that were changed since is refused (`changed`), never moved
   *  onto the new words. The result carries delivery status and decision time when the runtime knows them (item 363). */
  "approval.respond": {
    params: { bot: string; request_id: string; choice: ApprovalChoice; session?: string; revision?: number };
    result: { send_failed?: string; delivery?: "sent" | "failed" | "unknown"; resolved_at?: number };
  };
  /** Change on an approval card (item 237n): the waiting ask's words become `words`, through approval-core's revise rule, and the
   *  ask waits again at the next revision, which the result names. Only an ask whose event carried `words` and `revision` takes it.
   *  Refused `changed` when `revision` is no longer the ask's own (someone else changed it first), `already_decided` or
   *  `not_found` when it is over, and `bad_request` for words that are empty or longer than `ASK_WORDS_MAX` (lib/askWords.ts). Nothing is sent by it:
   *  the answer that follows, at the new revision, is what sends. */
  "approval.revise": {
    params: { bot: string; request_id: string; revision: number; words: string; session?: string };
    /** The ask as it now waits: its revision, its words as the runtime keeps them, and its command written from them. */
    result: { revision: number; words: string; command: string };
  };
  /** Ask again on an approval card that timed out (item 237n): the member prepares the ask again as a new one, with a new request id,
   *  which the result names. The old ask is never reopened. Asking again for the same old ask twice gives the same new ask, once. */
  "approval.ask_again": {
    params: { bot: string; request_id: string; session?: string };
    result: { request_id: string };
  };
  /** A helper hands the shop's owner an ask they may not decide, with a note (1 to 500 characters once trimmed). It decides
   *  nothing: the ask keeps waiting for the owner. Only an ask whose event offered `pass_on` takes it. */
  "approval.pass_on": {
    params: { bot: string; request_id: string; note: string };
    result: { passed_on: PassedOnNote };
  };
  /** The shops the person is in, the ones they own first, the one being viewed, and any the person's place in ended while
   *  the app ran. A runtime that is not one person's view of several shops lists none. */
  "shops.list": { params: Record<string, never>; result: { shops: ShopRow[]; current: string | null; left: ShopLeft[] } };
  /** Shows `shop` on every page from now on. Asks keep coming from every shop: they are one Needs you across the shops. */
  "shops.switch": { params: { shop: string }; result: Record<string, never> };
  /** One answer (`answer`) for a single question, or every answer of an interview at once (`answers`). */
  "clarify.respond": {
    params: { bot: string; request_id: string; answer?: string; answers?: ClarifyAnswers; session?: string };
    result: Record<string, never>;
  };
  "folder.open": { params: { bot: string; cwd: string }; result: FolderOpenResult };
  "folder.close": { params: { bot: string; session: string }; result: Record<string, never> };
  /** Only a session the bridge made for that folder (its saved title `manut · <folder name>`); any other: not_found. */
  "folder.resume": { params: { bot: string; cwd: string; stored: string }; result: FolderResumeResult };
  "elsewhere.list": { params: { bot: string }; result: { sessions: Away[] } };
  "elsewhere.peek": {
    params: { bot: string; session_id: string; limit?: number };
    result: { messages: PeekMsg[]; total: number };
  };
  "routines.list": { params: { bot: string }; result: { routines: Routine[] } };
  /** Every bot's cron jobs, each tagged with its bot (read from files; no gateway). */
  "automations.list": { params: Record<string, never>; result: { automations: Automation[] } };
  /** These four go through the bot's own `cron.manage` (add, pause, resume, remove) and nothing else. `deliver` is
   *  the bot's own chat (`bot-chat:<bot>`) or left out (where the job was made). */
  "automations.add": {
    params: { bot: string; name: string; schedule: string; prompt: string; deliver?: string };
    result: { job: string; name: string };
  };
  "automations.pause": { params: { bot: string; job: string }; result: { job: string } };
  "automations.resume": { params: { bot: string; job: string }; result: { job: string } };
  /** On Connected the row is one of the team's routines and `approval` is the settled yes its Delete question holds (item 238c);
   *  without it nothing is removed. Hermes' bots ignore it. */
  "automations.remove": { params: { bot: string; job: string; approval?: string }; result: { job: string } };
  /** The bot's installed plugins, through its own `plugins.manage list`. */
  "plugins.list": { params: { bot: string }; result: { plugins: PluginRow[] } };
  /** The curated catalog from the profile's cache file (read-only), official tier first. */
  "plugins.catalog": {
    params: { bot: string; query?: string; category?: string; limit?: number };
    result: CatalogResult;
  };
  /** Hermes reads the catalog entry at its pin (installs nothing); `sha` goes back with `plugins.install`. Only a
   *  name the catalog cache lists is accepted: no Git URL, no `owner/repo`. */
  "plugins.inspect": { params: { bot: string; catalog_name: string }; result: InspectResult };
  "plugins.install": {
    params: { bot: string; catalog_name: string; inspected_sha: string };
    result: { name: string; enabled: boolean; restart_required: boolean; warnings: string[]; missing_env: string[] } & PluginLoad;
  };
  "plugins.toggle": { params: { bot: string; key: string; enable: boolean }; result: { name: string; restart_required: boolean } & PluginLoad };
  "plugins.update": {
    params: { bot: string; name: string };
    result: { name: string; unchanged: boolean; restart_required: boolean } & PluginLoad;
  };
  /** Hermes' own `reload-plugins` on the bot's gateway: restarts nothing, interrupts nothing. */
  "plugins.reload": { params: { bot: string; name?: string }; result: { load: "live" | "restart" | "failed"; line?: string; missing?: string[]; restart_bot?: string } };
  /** Hermes' own `hermes -p <gateway> gateway restart` of the process that serves `bot` (`--yes` only with
   *  `interrupt`, right after a refusal); ok names every bot that went down with it. */
  "bots.restart": { params: { bot: string; interrupt?: boolean }; result: RestartResult };
  /** Which gateway process serves `bot` and every bot that restarts with it. */
  "bots.restart_scope": { params: { bot: string }; result: RestartScope };
  /** A forwarded peer's hello and bots.list, for the confirm card; attaches nothing. */
  "peers.probe": { params: { url: string; label?: string }; result: PeerProbe };
  /** The shell's link to a peer is up: its bots join bots.list as `<peer>:<name>`. */
  "peers.attach": { params: { peer: string; label: string; host: string; url: string }; result: { peer: string; bots: Bot[] } };
  "peers.detach": { params: { peer: string }; result: Record<string, never> };
  "plugins.remove": { params: { bot: string; name: string }; result: { name: string } };
  "models.options": { params: { bot: string }; result: ModelOptions };
  /** A chat's box when it answers through the person's own coding agent (Buddy in Practice), else null. */
  "agent.box": { params: { bot: string; session?: string }; result: { box: AgentBox | null } };
  /** A choice in that box: a model or effort level the agent listed, or one of its approval levels. Anything else is
   *  refused, and the chat keeps what it had. */
  "agent.set": { params: { bot: string; session?: string; model?: string; effort?: string; approval?: string }; result: { box: AgentBox } };
  /** Can the bot answer (read-only)? With `provider` (openai-codex, anthropic or nous) the strict check for it. */
  "bots.ready": { params: { bot: string; provider?: string }; result: BotReady };
  "chat.set_model": {
    params: { bot: string; model?: string; provider?: string; reasoning?: string; session?: string };
    result: ModelCurrent;
  };
  /** Display name only; "" goes back to the profile's own name. The profile id never changes. */
  "bots.rename": { params: { bot: string; name: string; shop?: string }; result: { display_name: string } };
  "bots.avatar": { params: { bot: string }; result: { rev: number | null; data: string | null } };
  "bots.set_avatar": {
    params: { bot: string; data?: string; clear?: boolean };
    result: { avatar_rev: number | null };
  };
  "bots.info": { params: { bot: string }; result: BotInfo };
  /** The bot's skills from its profile folder (read-only), sorted by name. */
  "skills.list": { params: { bot: string }; result: { skills: Skill[] } };
  /** The slash commands Hermes answers for this bot, from Hermes' own registry (read-only). */
  "commands.list": { params: { bot: string }; result: { commands: SlashCommand[] } };
  /** Channel names the bot already knows from its own Slack / Discord sessions, by channel id (read-only). */
  "links.places": { params: { bot: string }; result: { places: LinkPlaces } };
  /** Side panel, all read-only: the bot's latest terminal runs, the git worktrees it worked in, one diff. */
  "panel.terminal": { params: { bot: string }; result: { runs: TerminalRun[] } };
  "panel.worktrees": { params: { bot: string }; result: { worktrees: Worktree[] } };
  "panel.diff": { params: { bot: string; path: string }; result: WorktreeDiff };
  /** A file the bot named in a `MEDIA:` line of its own answers (read-only). `info` skips the bytes. */
  "media.read": { params: { bot: string; path: string; info?: boolean }; result: MediaFile };
  /** One file the person picked, for the next `chat.send`. It names no chat. A gateway stages it for the bot's main chat, so the message of
   *  a chat of its own takes none there. Practice answers a line about the file for the message to carry, and Connected an id for it to
   *  name in `files`, so with those it goes with whichever chat's message says it (`threadFiles`, runtime/adapter.ts, item 383c4a). */
  "chat.attach": { params: { bot: string; kind: AttachKind; name: string; data_base64: string }; result: AttachResult };
  /** Runs tab, read-only: the bot's agent runs (OMH dag runs today) and one run with its handoffs. */
  "runs.list": { params: { bot: string }; result: { runs: AgentRunSummary[] } };
  "runs.get": { params: { bot: string; run: string }; result: RunDetail };
  /** The GitHub state of each PR the run's nodes name, by node id; asked apart from `runs.get` (it waits on `gh`). */
  "runs.prs": { params: { bot: string; run: string }; result: { prs: Record<string, NodePr> } };
  /** CLI agent sessions with sub-runs on this machine (Claude Code subagents, Codex sub-agents), read-only. A run's
   *  detail comes from `runs.get` with its id. `since` is epoch seconds (the last week when absent). */
  "runs.cli": {
    params: { agent?: CliAgent; cwd?: string; since?: number };
    result: { runs: AgentRunSummary[]; agents: Record<CliAgent, CliAgentStatus> };
  };
  /** The title a Claude Code or Codex conversation has in the agent's own session files (`""` when none yet). */
  "cli.title": { params: { agent: "claude" | "codex"; session: string; cwd?: string }; result: { title: string } };
  /** Subscription usage of the CLIs on this machine, from their own session files (read-only). */
  "usage.read": { params: Record<string, never>; result: { providers: UsageProvider[] } };
  /** The coding CLIs on this computer with their logins: the CLI's own home first, then manut's added ones. */
  "accounts.list": { params: Record<string, never>; result: { groups: AccountGroup[] } };
  /** A new empty folder ~/.manut/accounts/<cli>/<id>/; the app then runs the CLI's own sign-in with it. */
  "accounts.add": { params: { cli: AccountCli; label: string }; result: { id: string; dir: string } };
  /** The account new sessions of the CLI start with (running sessions are untouched). */
  "accounts.set_active": { params: { cli: AccountCli; account: string }; result: Record<string, never> };
  /** Deletes ~/.manut/accounts/<cli>/<id>/ and nothing else. */
  "accounts.remove": { params: { cli: AccountCli; account: string }; result: Record<string, never> };
  /** The person's own name for a row ("" clears it); `default` = the CLI's own login. */
  "accounts.label": { params: { cli: AccountCli; account: string; label: string }; result: Record<string, never> };
  /** A cancelled sign-in: removes the new folder; refused when the CLI did sign in there. */
  "accounts.discard": { params: { cli: AccountCli; account: string }; result: Record<string, never> };
}

/** Which Hermes attach call a file takes: `image.attach_bytes`, `pdf.attach` or `file.attach`. */
export type AttachKind = "image" | "pdf" | "file";

export interface AttachResult {
  kind: AttachKind;
  name: string;
  /** Hermes' own line for it, e.g. `[User attached image: upload_1.png]`. */
  text: string;
  /** `@file:…` for a staged file; the prompt must carry it. Empty for images and PDFs. */
  ref_text: string;
  /** The Connected runtime's id for a text file it holds for the next message (item 238d), which `chat.send` names in `files`. */
  id?: string;
}

export interface MediaFile {
  /** The real file (symlinks resolved). */
  path: string;
  name: string;
  mime: string;
  size: number;
  /** The bytes; absent when `info` was asked or the file is over 25 MB (`too_big`). */
  data_base64?: string;
  too_big?: boolean;
  /** The file is on another computer (a bot over SSH): its bytes came over the link, and its path is not opened here. */
  remote?: boolean;
}

export type AccountCli = "claude" | "codex" | "pi" | "omp" | "grok" | "gemini";
/** login = nobody is signed in there (yet). */
type AccountState = "active" | "ready" | "limited" | "login";

export interface Account {
  /** "default" = the CLI's own home on this computer; otherwise the manut folder name. Never a token. */
  id: string;
  label: string;
  /** Claude Code's signed-in email (from its own `.claude.json`), else "". */
  email: string;
  state: AccountState;
  /** Limited accounts: when the limit resets (seconds). */
  resets_at?: number | null;
  /** manut accounts: the folder new sessions use. */
  dir?: string | null;
  /** The usage record found in that account's own folder. */
  usage?: UsageProvider | null;
  /** "cpa": a login a local CLIProxyAPI holds, listed from its auth file name only (id `cpa:<n>`). Read-only:
   *  no folder, never used for a session, no usage record on this computer. */
  source?: "cpa";
  /** This login (Claude Code's own or an manut one) is also one of CLIProxyAPI's. */
  in_cpa?: boolean;
}

export interface AccountGroup {
  cli: AccountCli;
  /** On the bridge's PATH (the desktop app re-checks the install folders). */
  installed: boolean;
  /** The account new sessions start with. */
  active: string | null;
  accounts: Account[];
  /** Another tool on this computer that holds logins for this CLI (only counted, managed there). */
  also?: { name: string; accounts: number };
}

type UsageState = "ok" | "near" | "limited" | "stale" | "connected";

export interface UsageWindow {
  /** "5 hours", "Weekly", "2d"… */
  label: string;
  /** Only when the source gave one (Codex's session files, manut's own record of what Claude Code reported). */
  used_percent?: number;
  /** Seconds since epoch. */
  resets_at?: number;
  /** The reset time has passed since the source was written: no number is shown. */
  stale?: boolean;
}

export interface UsageProvider {
  id: "codex" | "claude" | "grok" | "gemini";
  plan?: string;
  windows: UsageWindow[];
  state: UsageState;
  /** mtime of the file the numbers came from; null when only the CLI was found on PATH. */
  source_mtime: number | null;
  /** Claude only, with two or more logins on this computer: each one and only its own usage record. */
  accounts?: UsageAccount[];
}

export interface UsageAccount {
  email: string;
  label: string;
  /** cli = Claude Code's own login, manut = added in manut, cpa = a local CLIProxyAPI's. */
  source: "cli" | "manut" | "cpa";
  in_cpa: boolean;
  /** "no_record": nothing on this computer says how much of this login is used. */
  state: UsageState | "no_record";
  /** Limited: when the limit lifts. Otherwise the reset of the fullest window, beside its `used_percent`. */
  resets_at?: number;
  /** The fullest live window's %, only when this login's own record gave one. */
  used_percent?: number;
}

export interface TerminalRun {
  id: string;
  command: string;
  output: string;
  exit_code: number | null;
  cwd: string;
  /** Where the run happened: "tui" (manut / desktop), "slack", "discord", "cron", … */
  source: string;
  session_id: string;
  ts: number;
}

export interface Worktree {
  path: string;
  branch: string;
  head: string;
  repo: string;
  /** Changed files, or null when git could not tell. */
  dirty: number | null;
  /** Newest terminal run of the bot in this worktree (seconds). */
  last: number;
}

export interface WorktreeDiff {
  path: string;
  branch: string;
  repo: string;
  /** "uncommitted" (vs HEAD) or "last commit" when the tree is clean. */
  scope: string;
  /** Changed files; `untracked` ones are new files git does not track yet (listed without content). */
  files: { path: string; add: number; del: number; untracked?: boolean }[];
  patch: string;
  truncated: boolean;
}

export type Op = keyof OpMap;
export type OpParams<K extends Op> = OpMap[K]["params"];
export type OpResult<K extends Op> = OpMap[K]["result"];

export interface BridgeError {
  code: string;
  message: string;
}

// ---- events ---------------------------------------------------------------------------------

/** What one turn's model calls used, as its runtime reports it (item 247). Each field is there only when the runtime knows it:
 *  Connected knows what its answer cost (`cost_satang`, the gateway's price rounded up to whole satang), a coding agent knows its
 *  tokens and nothing it charged, since it runs on the person's own plan. Money is integer satang, never a float. */
export interface TurnUsage {
  input_tokens?: number;
  output_tokens?: number;
  cost_satang?: number;
}

/** One model call inside a turn, reported by a coding agent (item 247c). Counts are whole, non-negative integers; coding
 *  agents run on the person's own plan or key, so no baht or satang estimate is carried. */
export interface ModelCall {
  id: string;
  model?: string;
  input_tokens?: number;
  output_tokens?: number;
}

interface EventBase {
  bot: string;
  /** Set on events of a folder chat (`folder.open`); absent for the bot's main chat. */
  session?: string;
  /** Set on an event a chat taken up after a reload replays from its stored history: it rebuilds the page, but it is not
   *  something that happened since the page opened. */
  replay?: boolean;
}

export type SubagentState = "queued" | "running" | "thinking" | "done" | "failed" | "cancelled";
/** The subagent an approval or question came from. */
export type AskSubagent = { id: string; name: string };

/** What a coding agent asked to do, as the shell read it from the agent's own message (src-tauri/src/ask_tool.rs:
 *  Claude Code's permission request, Codex's request and its file change, an ACP agent's tool call, oh-my-pi's tool
 *  call), never from the ask's title. A part the shell could not read whole is left out. Kit's dial reads it
 *  (src/code/ask.ts). `line` can hold a key: it is never shown, logged or sent anywhere; the card shows `command`,
 *  masked. */
export type AskTool = {
  /** A shell command, a file edit, a file write, a file read or a search, a delete, a web fetch, or anything else. A
   *  newer shell may name a kind this build does not know, which is read as anything else. */
  kind: "command" | "edit" | "write" | "read" | "delete" | "fetch" | "other";
  /** The agent's own name for the tool (`Bash`, `Edit`, `write`). */
  name?: string;
  /** A command's whole line as the agent runs it: never cut, its line breaks kept. */
  line?: string;
  /** A command line too long for the dial to read, sent whole for the card alone: the dial never decides on it. */
  shownLine?: string;
  /** Every path the step names, as the agent wrote it. */
  paths?: string[];
  /** The folder the step runs in. */
  cwd?: string;
  /** An MCP tool's server (Claude Code's `mcp__<server>__<tool>`): shown beside the tool, never decided on. */
  server?: string;
  /** A computer use ask (item 82): what will be done, and exactly where and with what, which the card draws in the
   *  person's language (src/chat/cards/computerCard.ts). Kit's dial never decides one: its kind is `other`. */
  computer?: ComputerAsk;
};

/** What a computer use card shows, as the shell sent it (src-tauri/src/computer/room.rs `Shown`). */
export type ComputerAsk = {
  /** `set` types into an empty field; `append` adds to the end without replacing; `replace` puts the text in place of everything a field holds (`replaces`). */
  act: "look" | "click" | "set" | "append" | "replace" | "key" | "menu" | "scroll";
  app: string;
  window?: string;
  control?: string;
  text?: string;
  keys?: string;
  menu?: string[];
  /** For `replace`, how many characters the field holds at the ask, all of which the text takes the place of. */
  replaces?: number;
  /** For `replace` on a rich text area (`AXTextArea`), replacing the whole value drops bold, colours and links. */
  rich?: boolean;
  /** For `key`, the target app will be brought to the front before the key is pressed. */
  bringsFront?: boolean;
  /** A small picture of the control at the moment of the ask, a PNG in base64, when Screen capture is on. */
  picture?: string;
};

export type BridgeEvent =
  /** `helpers`: set by the app (never by an agent) on a lead lane's turn that starts with Helpers on (item 102e, src/jobs/). `reach`:
   *  set by the app on a coding chat's turn that starts with chats on its "Kit may reach" list (item 102k). `share`: set by the app on
   *  a coding chat's turn that starts while sharing a file is offered there (item 246). `since` (ms): when the work this turn shows
   *  began, from a runtime that learns there is a turn only once its answer came (Connected's chat: the API answers a message whole,
   *  and a refused message is no turn), so the line says how long the answer took, not "0s". `turn` and `turn_id`: the session core's
   *  number for the turn (item 221e) and the id its row takes in main's store and in a lane's own window alike (item 221g). A lane the
   *  terminal helper keeps has a `turn_id` and no `turn`: its id is the lane's own (`cl-`, item 221k), the same in every replay of it. */
  | (EventBase & { event: "turn.start"; helpers?: true; reach?: true; share?: true; since?: number; turn?: number; turn_id?: string })
  /** `retry`: the agent tries the turn again by itself (OmO's `auto_retry_start`); the line says which try. */
  | (EventBase & { event: "status"; text: string; retry?: { attempt: number; max: number } })
  /** The agent is thinking; `text` is what it thought, when the agent sends it (SESSIONS agents). */
  | (EventBase & { event: "thinking"; text?: string })
  | (EventBase & {
      event: "tool.start";
      tool_id: string;
      name: string;
      detail: string;
      /** delegate_task only: the `[dag:<run>/<node>]` parts it hands out. */
      dag?: { run: string; node: string }[];
    })
  /** `output`: the end of what a command printed, for a SESSIONS chat's lane to read a test run's result from
   *  (src/code/testRun.ts). It is read as the step ends and is not kept in the chat or logged, since it can hold anything a
   *  command prints. The one thing kept is the end of a test run's own output, which the lane holds in memory for its Tests
   *  view after hiding any key in it and cutting it short (src/code/lane.ts `keptOutput`). `declined`: the person said no,
   *  so the command never ran. `command`: the whole command line, which the step's start cuts short. Only a command's
   *  step carries them. */
  | (EventBase & { event: "tool.end"; tool_id: string; name: string; ok: boolean; ms: number; output?: string; declined?: boolean; command?: string })
  /** A subagent's latest state, in ONE agent-neutral shape: Hermes' `subagent.*` events of a bot's turn (clipped by the
   *  bridge), and every SESSIONS agent's subagents (Claude Code Agent/Task, Codex sub-agent threads, OmO `task`; any
   *  later agent emits the same). The same `id` updates the same row; `delegation` groups one fan-out. */
  | (EventBase & {
      event: "subagent";
      id: string;
      /** Which agent reported it (a session's CLI: "claude", "codex", "omo", …); absent for a bot's own. */
      agent?: string;
      /** Its name or type ("general-purpose", "first-line"), when the agent gives one apart from its task. */
      name?: string;
      /** The fan-out it belongs to (absent on the first, queued event). */
      delegation?: string;
      index: number;
      count: number;
      goal: string;
      dag?: { run: string; node: string };
      model?: string;
      state: SubagentState;
      /** The tool it is running and that tool's line, or its batched progress. */
      tool?: string;
      step?: string;
      /** A file edit step's change per file (as `tool.diff` gives it for the session's own edits). */
      diff?: DiffFile[];
      /** Its result line (done) or error (failed). */
      summary?: string;
      seconds?: number;
    })
  | (EventBase & { event: "skill"; name: string })
  | (EventBase & { event: "delta"; text: string })
  | (EventBase & { event: "message"; id: string; text: string; watch?: WatchTag; stopReason?: string })
  /** A folder chat's name from Hermes (its titler or /title); `session` names the folder chat. */
  | (EventBase & { event: "session.title"; title: string })
  | (EventBase & {
      event: "approval.request";
      request_id: string;
      title: string;
      command: string;
      /** `command` must be read whole before it is approved (a browser write's sentence, naming the site, the page, the form
       *  and every value): every surface shows it with nothing cut or scrolled away, and a notification approves it only when
       *  its body is that text, shown whole (notify-rules' `shownWhole`). */
      whole?: boolean;
      /** What a notification says in place of the whole text, when the text is too long for one and the ask is one no notification
       *  approves (Ton's append of the books to the owner's Google Sheet): one line, and the title says the same. The text stays
       *  `command`, which the card shows whole. */
      brief?: string;
      choices: ApprovalChoice[];
      /** Asked inside a subagent: which one (its id and name or task). */
      subagent?: AskSubagent;
      /** The folder the command runs in (agent sessions say it). */
      cwd?: string;
      /** Seconds the gateway waits before giving up on it, when it says. */
      timeout_s?: number;
      /** The plan the agent asks to start on (Claude Code's plan mode), as the markdown it wrote. */
      plan?: string;
      /** What the agent asked to do, from its own message: a coding session's asks carry it, and Kit's dial reads it
       *  before `title` and `command`, which are for the person. */
      tool?: AskTool;
      /** This app cannot answer it: its kind, an answer it offers or where it stands is one this version does not know.
       *  It is shown, with no answer offered, and says to update the app (the connected runtime's approvals). */
      outdated?: boolean;
      /** approval-core's kind of the request, as text (`message`, `reply`, `money`, …; one this build does not know is the
       *  text the API sent): what a notification may offer depends on it (notify-rules). Only the connected runtime's asks
       *  carry one; any other ask has none, which a notification reads as owner-only. */
      kind?: string;
      /** The shop it comes from, when the runtime is one person's view of several shops: the card names it, and what the
       *  card offers follows the person's role there. */
      shop?: AskShop;
      /** Optional grouping id for up to three LINE replies prepared together by one member for different customers (item 383d). */
      batch_id?: string;
      /** Seconds, when it was asked, when the runtime knows: the card keeps it, so asks from several shops sort by it. */
      asked_at?: number;
      /** The person may not decide it at that shop (a helper, and money, a public post, a payment or a command), but may
       *  pass it on to the owner with a note (`approval.pass_on`). */
      pass_on?: boolean;
      /** A note a helper passed on with it, shown with the ask. */
      passed_on?: PassedOnNote;
      /** The generation the core stamped on this ask of an app chat (`AgentAsks::stamp`); a press carries it back so it can settle only this ask. */
      ask_gen?: number;
      /** The words the member would send, the one part of the ask a person may change, and the ask's revision in approval-core
       *  (item 237n). Both present: the card offers Change (`approval.revise`), and every answer carries the revision back. An ask
       *  sent again with a higher revision is the same ask in new words. A runtime that cannot revise an ask sends neither. */
      words?: string;
      revision?: number;
      /** Once it has timed out, the member can prepare this ask again as a new one (`approval.ask_again`): the card offers Ask again. */
      ask_again?: boolean;
      /** Connected mode: the display name of the team member asking, the recipient or target resource, and the plain text to copy if a send is refused (item 363). */
      member?: string;
      /** The member asking, by the name the team lists them under, when that is not the member whose chat the ask is in (item 381a). Absent
       *  for a member the team does not list, so an ask is never put on somebody who is not there. */
      member_id?: string;
      recipient?: string;
      copy_text?: string;
      /** How the words go out, without the words ("Send on LINE", "Reply to Mali by email"): the card says it over the message, which it
       *  draws apart from `command` (item 380b). A runtime that leaves it out has its whole `command` said there instead. */
      how?: string;
      /** The sum a yes would pay, as a whole number of satang above zero from the ask's own record, never a float and never read out of a
       *  sentence: the card's button then says "Pay ฿1,480.00" (item 380b). Only a payment carries one: a refund and a changed order are
       *  `money` too, and Pay would be false on them. No runtime sends one yet. Money without it, or with any other value, says "Approve". */
      amount_satang?: number;
    })
  | (EventBase & {
      event: "clarify.request";
      request_id: string;
      question: string;
      subagent?: AskSubagent;
      choices?: string[];
      multi_select?: boolean;
      /** The workspace it is about, when the runtime shows one person's several (item 381a): a question of another workspace is no
       *  member's of the one shown. */
      shop_id?: string;
      /** Set when the bot asks several questions at once (an interview); `question` is then the first. */
      questions?: ClarifyQuestion[];
      timeout_s?: number;
      /** The generation the core stamped on this ask; see `approval.request`. */
      ask_gen?: number;
    })
  /** An approval or question is no longer waiting (timed out, withdrawn, or answered somewhere else). `note`, when the
   *  runtime knows more than the reason, says it in words ("Already decided by Mint at 19:42"). `via` names the phone or
   *  web link when the runtime knows how it was answered without a longer note (item 363). */
  | (EventBase & { event: "prompt.expired"; request_id: string; reason: "timeout" | "cancelled" | "resolved"; note?: string; via?: "phone" | "link"; ask_gen?: number })
  /** Post-approval delivery status reported asynchronously after a decision settled (item 363): updates a resolved card
   *  when a send completes, is refused, or ends unconfirmed, without ever reopening the approval. */
  | (EventBase & { event: "approval.delivery"; request_id: string; delivery: "sent" | "failed" | "unknown"; reason?: string; at?: number })
  /** `ended`: a SESSIONS agent exited cleanly (code 0) in the middle of a turn. `usage`: what the turn's model calls used, when the
   *  runtime knows (item 247); absent when it does not, which is never read as nothing used. */
  | (EventBase & { event: "turn.end"; outcome: "done" | "interrupted" | "ended" | "error"; error?: string; /** Queued message text returned to the composer box when a deferred local write fails. */ unsent_text?: string; /** Workspace where the failed deferred queued message originated so restoration never targets a different workspace. */ shop?: string; usage?: TurnUsage })
  /** What a turn the person stopped used, reported after its `turn.end` (item 247): the runtime learns the figures only once the
   *  agent's own last message arrives. It is read only for the newest turn when that turn was stopped and no turn is running. */
  | (EventBase & { event: "turn.usage"; usage: TurnUsage })
  /** One model call inside the running turn, reported as each coding-agent request finishes (item 247c). Repeated events
   *  sharing `call_id` update that trace row in place so one model call is never drawn twice. */
  | (EventBase & { event: "model.call"; call_id: string; model?: string; input_tokens?: number; output_tokens?: number })
  | (EventBase & { event: "bot.status"; status: BotStatus; running: boolean })
  | (EventBase & { event: "elsewhere.update" })
  | (EventBase & { event: "bots.update" })
  /** What a bot's chat boxes offer, or one of them chose, may have changed (`agent.box` says how they stand now). */
  | (EventBase & { event: "agent.box" })
  /** The person's shops changed: one was added, left, or is now the one viewed. `shops.list` says how they stand. */
  | (EventBase & { event: "shops.update"; signedOut?: "expired" | "manual" })
  /** A helper signed in on a new device at a shop the person owns (docs/people.md, "A helper's new device"): said once for
   *  each sign-in the app has not said yet, and never for what it found the first time it looked at the shop. `id` is the
   *  API's id for the sign-in, `helper` the name the owner gave them ("" when none), `at` seconds. */
  | (EventBase & { event: "device.new"; id: string; helper: string; shop: { id: string; name: string }; at: number })
  /** After `bots.restart` said ok: the bot is attached again (`ok`), or did not come back in time. Also `ok` when a
   *  bot whose gateway went away without manut restarting it (an update, a relaunch) is attached again. */
  | (EventBase & { event: "bot.restarted"; ok: boolean })
  /** manut accounts changed (added, removed, made active); the Accounts views re-read accounts.list. */
  | (EventBase & { event: "accounts.update" })
  | (EventBase & { event: "folder.closed"; reason?: string })
  | (EventBase & {
      event: "routine.ran";
      routine_id: string;
      name: string;
      status: string;
      ts: number;
      /** A bot-chat automation's run that handed its result to this Bot Chat: the answer arrives as a `message`
       *  with `watch`, so the run itself draws no line. A silent run sends no `routine.ran` at all. */
      delivered?: string;
    })
  /** A bot's jobs.json changed (a run, a pause, an edit): the Automations page re-reads. */
  | (EventBase & { event: "routines.update" })
  /** A job id the bot made itself (from chat) appeared: its chat shows a card. */
  | (EventBase & {
      event: "routine.added";
      routine_id: string;
      name: string;
      schedule: string;
      next_run_at: number | string | null;
      deliver: string;
      origin: { platform: string; place: string } | null;
      ts: number;
    })
  /** A plugin folder appeared in the bot's profile (the bot installed it from chat). */
  | (EventBase & { event: "plugin.added"; name: string; title: string; tools: number; hooks: number; ts: number })
  | (EventBase & { event: "plugins.update" })
  /** manut set up its Slack briefing for this bot (the `manut-brief` automation); `owner_name`: whom it briefs. */
  | (EventBase & { event: "brief.ready"; owner_name: string | null })
  // a SESSIONS chat: a message sent while a turn ran waits until the agent takes it (or Stop drops it)
  | (EventBase & { event: "message.queued" | "message.taken" | "message.dropped"; id: string; /** Said by the app's own steer queue as it hands a held message over, not by the agent: the agent has not read it yet. */ handover?: true })
  /** A SESSIONS file edit's change, per file (replaces what an earlier `tool.diff` of the same step said). */
  | (EventBase & { event: "tool.diff"; tool_id: string; files: DiffFile[] })
  /** A SESSIONS agent's own todo list or plan as it stands now (the whole list each time). */
  | (EventBase & { event: "plan"; items: PlanItem[] })
  /** A SESSIONS agent took back the person's last message and what came after it (its own rewind); `text` is
   *  that message as the agent read it, when it says. */
  /** `id`: the person's message a rewind to a turn took back, with everything after it (none: the last message) */
  | (EventBase & { event: "rewound"; text?: string; id?: string });

/** One file's change in the diff view. `lines` start with `+`, `-`, ` ` or `@@`; `more` lines were not sent. */
export interface DiffFile {
  path: string;
  kind: "add" | "delete" | "update";
  lines: string[];
  added: number;
  removed: number;
  more?: number;
  /** Only in what a lane's folder says (code/laneFolder.ts): the file's old path when git paired it as a rename, and why it has
   *  no lines when it has none (a binary file, a diff too large to show, or the answer's budget ran out before it). */
  from?: string;
  note?: "binary" | "too_large" | "left_out";
  /** Local identity of the full bounded diff, before its displayed lines are trimmed (laneFolder.ts). */
  diffHash?: string;
  /** Only when the existing diff answer already carries git's generated attribute. */
  generated?: boolean;
}

/** One row of an agent's todo list. */
export interface PlanItem {
  text: string;
  status: "pending" | "in_progress" | "completed";
}

export type EventName = BridgeEvent["event"];
export type EventOf<K extends EventName> = Extract<BridgeEvent, { event: K }>;

export function isBridgeError(x: unknown): x is BridgeError {
  return typeof x === "object" && x !== null && typeof (x as BridgeError).code === "string";
}
