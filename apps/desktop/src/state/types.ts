// The app view model's types: a chat and its timeline rows, the UI's own state, the whole AppState, and the few
// fixed lists that name their values (bubble styles, palettes, the menu's pages). Split out of store.ts (item 125d),
// which re-exports every name here, so a UI node still imports the view model from the store alone.
import type { BridgeStatus } from "../lib/bridge";
import type { Lang } from "../i18n";
import type { FirstHello, FirstRunAskState, FlowState } from "../onboarding/flow";
import type { ShopProfile } from "../onboarding/shop";
import type { ThemeId } from "../theme/themes";
import type { FacePick } from "@manut/faces";
import type {
  Away,
  ApprovalChoice,
  Bot,
  ClarifyAnswers,
  ClarifyQuestion,
  HelloResult,
  ModelOptions,
  AgentBox,
  PeekMsg,
  Routine,
  SubagentState,
  AskSubagent,
  AskTool,
  AttachKind,
  Automation,
  DiffFile,
  PlanItem,
  AskShop,
  PassedOnNote,
  ShopLeft,
  ShopRow,
  TurnUsage,
  ModelCall,
  MsgJob,
} from "../lib/protocol";
import type { ChatSpent } from "./usage";
import type { ThreadRow } from "../threads/types";
import type { HelpersAsk } from "../jobs/helperAsks";
import type { BuddyAsk, ReachAsk } from "../jobs/reachAsks";
import type { ShareAsk, ShareGone } from "../jobs/shareBlocks";

export type PanelTabId = "details" | "terminal" | "schedule" | "worktrees" | "diff" | "runs";

// ---- view model types -----------------------------------------------------------------------

export interface Step {
  id: string;
  name: string;
  detail: string;
  startedAt: number; // ms
  endedAt?: number; // ms
  ok?: boolean;
  /** Still running when the person pressed Stop (`ok` false, `endedAt` the Stop). */
  stopped?: boolean;
  /** A stopped step the agent later said it finished (Codex runs a command on after Stop): how it ended and when. */
  late?: { ok: boolean; endedAt: number; ms: number };
  /** delegate_task: the dag parts this call handed out (one plain line each in the activity details). */
  dag?: { run: string; node: string }[];
  /** A file edit's change, per file (SESSIONS agents), for the step's diff view. */
  diff?: DiffFile[];
  /** Read back from a record with no later timestamp (a child's session): its length is unknown, none is shown. */
  untimed?: boolean;
}

export interface Turn {
  id: string;
  startedAt: number; // ms
  endedAt?: number; // ms
  outcome?: "done" | "interrupted" | "ended" | "error";
  error?: string;
  /** Latest tool text ("Reading gateway.log") or status text. */
  status: string;
  steps: Step[];
  skills: string[];
  /** Answer text streamed so far (cleared when the final `message` lands). */
  streaming: string;
  /** Where in `streaming` the text after the latest tool call starts: what came before was the bot's commentary
   *  beside that call ("Now I'll run the tests"), never part of the answer, so it is never shown. */
  cut?: number;
  /** The first message the person sent while this turn's answer was already showing: the answer stays above it
   *  (it was read under the answer being written, and is answered next). A message sent before any of the answer
   *  showed is folded into this turn by Hermes (steer), so the answer lands after it as usual. */
  before?: string;
  /** The fan-outs (delegate_task children) this turn started, as Hermes' subagent events tell them. */
  fanouts?: Fanout[];
  /** The agent's own todo list as it last stood in this turn (SESSIONS agents). */
  plan?: PlanItem[];
  /** What the agent thought, when it sends the text (SESSIONS agents); at most THINKING_MAX characters. */
  thinking?: string;
  /** The words written between the last tool call and a `clarify` ask: the question's context, which the cut below
   *  would otherwise drop. Held until the ask arrives, then kept as its own row above the card. */
  askNote?: string;
  /** A lead lane's turn that started with Helpers on in its box (item 102e, src/jobs/): its helper blocks are the app's to read, so
   *  the chat hides them while the answer streams and takes them out of the answer it keeps (`shownText`). */
  helpers?: true;
  /** A coding chat's turn that started with chats on its "Kit may reach" list (item 102k, src/jobs/reachChats.ts): its reach blocks
   *  are the app's to read, so the chat hides them while the answer streams and takes them out of the answer it keeps. */
  reach?: true;
  /** A coding chat's turn that started while sharing a file was offered there (item 246, src/jobs/shareChats.ts): its share block is
   *  the app's to read, so the chat hides it while the answer streams and takes it out of the answer it keeps. */
  share?: true;
  /** What the turn's model calls used, as its runtime reported on `turn.end` (item 247); absent when it reported nothing. */
  usage?: TurnUsage;
  /** One trace row per model call in this turn, as its runtime reported on `model.call` (item 247c); absent when none arrived. */
  calls?: ModelCall[];
  /** The number the session core gave this turn on its `turn.start` (items 221e and 221f, `session_core/turns.rs`): a lane's own
   *  window's Stop names it, so main stops this turn and no later one. Absent for a runtime whose turns the core does not number. */
  core?: number;
}

/** One subagent of a fan-out, as its latest event left it. */
export interface SubagentRow {
  id: string;
  index: number;
  goal: string;
  /** Which agent reported it (a session's CLI) and its name or type, when the agent gives them. */
  agent?: string;
  name?: string;
  /** Its recent steps, oldest first (at most SUB_STEPS): what the row shows when opened. A file edit carries its
   *  change per file. */
  steps?: { tool?: string; text: string; diff?: DiffFile[] }[];
  model?: string;
  dag?: { run: string; node: string };
  state: SubagentState;
  tool?: string;
  step?: string;
  summary?: string;
  /** Its own run time when it ended (Hermes'), else counted from `startedAt`. */
  seconds?: number;
  startedAt: number; // ms
  endedAt?: number; // ms
}

/** One fan-out of a turn: the children of one delegate_task call. */
export interface Fanout {
  /** The delegation id once Hermes names it; until then a local key. */
  key: string;
  delegation?: string;
  count: number;
  startedAt: number; // ms
  /** When its last event came (ms): a fan-out no event moved for a while is not shown as running. */
  updatedAt: number;
  subs: SubagentRow[];
}

/** Timeline items. `ts` is seconds since epoch so chat rows and away lines sort together. */
export type MessageItem = {
  kind: "user" | "assistant";
  id: string;
  ts: number;
  text: string;
  /** assistant rows only: the answer to an automation's delivered result, drawn under a "Watch · <name>" line. */
  watch?: { name: string; ts: number };
  /** assistant rows only: the team's job the answer is about (item 325), whose card under it opens the job's steps, or with
   *  `draft` the draft it wrote, in the canvas beside the chat. */
  job?: MsgJob;
  /** assistant rows only: the words that were written when the turn was stopped (`stopped`) or failed (`failed`) before the answer was
   *  whole. They stay in the chat as they were shown, marked so (the flow's "Stopped answers keep what was written", item 324), and the
   *  answer's row offers Try again in Regenerate's place. A finished answer has none. Kept for this run only: a history read back from
   *  the runtime holds what the runtime kept. */
  partial?: "stopped" | "failed";
  /** item 400: a message with no answer after a restart, or an answer cut short before finishing. */
  cutShort?: true;
  /** user rows only: the send failed (text of the bridge error). */
  error?: string;
  /** user rows only, with `error`: its answer was lost or could not be read, so nobody knows whether it was taken (item 383c3b). `error` says
   *  so whole, and it is never said that the message did not go. */
  unsure?: true;
  /** user rows only: sent while a turn ran, and the agent has not taken it yet (`queued`), or Stop threw it away
   *  before the agent read it (`dropped`). */
  wait?: "queued" | "dropped";
  /** user rows only (a bot's main chat): typed while a turn ran, so manut holds it and sends it when the turn ends
   *  (steer queue). Not sent to Hermes yet: it can still be sent now, steered in, edited or deleted. */
  held?: boolean;
  /** user rows only, with `held`: typed while a turn runs and being steered into it (messenger style: the bot keeps
   *  working and takes it in). It reads as a plain sent message; a refused or unanswered steer drops this and the
   *  row waits with its ↵ ↓ × buttons, sent after the turn. */
  autoSteer?: boolean;
  /** user rows only: shown, but not yet handed to the agent (a phone's file waiting on the rewind snapshot). A turn that starts
   *  meanwhile did not start with it, so it is never chosen as the row the turn read; `local.handoff` clears it. */
  preparing?: boolean;
  /** user rows only: a message the app sends for the person and has not handed over yet: a held one taken out of the queue to send (its
   *  files are read and attached, or its session's files kept, first), or one a lane's own window held that main sends (sessions.ts `send`).
   *  `local.handoff` clears it right before the hand-over, and `send.failed` when it failed. A deliberate sign-out takes such a row at once
   *  (`drafts.cleared`, item 377): its words never went. */
  leaving?: boolean;
  /** user rows only: steered into the running turn (Hermes' `session.steer`) instead of sent as a new turn. */
  steered?: boolean;
  /** user rows only: the bot has it (chat.send went through, its turn started, or Hermes queued the steer), at this
   *  time (ms); 0 when the time is not known. Messenger-style "Read" under the person's last message. A send that
   *  failed, a refused or uncertain steer, or one the turn dropped unread never carries it. */
  readAt?: number;
  /** user rows only, with `steered`: the first line the bot wrote after reading it (the note before its next tool
   *  call, or the answer), so the person sees how it took the steer. */
  steerReply?: string;
  /** user rows only (held): a steer whose answer never came back (the bridge dropped, the bot went offline, a
   *  timeout). Hermes may have taken it, so it is never sent again on its own: the person picks Send or Delete. */
  steerUnknown?: boolean;
  /** user rows only, with `steerUnknown`: steered in, then Stop or Send now ended the turn before it read the text
   *  (Hermes drops an unread steer then): not used, it waits for Send or Delete. */
  steerUnused?: boolean;
  /** user rows only: sent with "Reply there" (where the person pointed the bot). */
  reply?: { source: string; label: string };
  /** user rows only: files sent with it, shown from the local copies (never read back). */
  files?: SentFile[];
  /** user rows only: the text files a conversation read back says went with it (item 238d2), by name and length in characters. Drawn
   *  only where `files` (the local copies) is absent, as the words themselves are never read back. */
  kept?: { name: string; chars: number }[];
  /** user rows only: the prompt text actually sent when it differs from `text` (files add `@file:` refs). */
  sent?: string;
  /** user rows only: the skills its `$name` tokens called, drawn as pills in the bubble. */
  skills?: string[];
  /** user rows only: posted for the person by the app after they pressed a card, not typed by them (`local.user`'s `posted`).
   *  The prompt log never learns its words. */
  posted?: boolean;
};

/** A file the person sent, as their own bubble shows it. `url` is a blob URL for pictures and video. */
export interface SentFile {
  name: string;
  size: number;
  kind: "image" | "video" | "file";
  url: string | null;
}

/** One file to send: the Hermes attach call it takes, its bytes, and how the bubble shows it. */
export interface OutFile extends SentFile {
  attach: AttachKind;
  read: () => Promise<string>;
  /** The file's own bytes, where `read` gives them changed (a picture sent smaller). Set aside saves these, so a draft keeps the
   *  original and the smaller copy is made only when the message goes (item 324b). */
  readOriginal?: () => Promise<string>;
  /** When the file was last changed (ms), where the box knows it. Set aside keeps it with the saved copy, so the file comes back from
   *  Drafts as the same file (`fileSig`) and not as one made at the moment it was read back. */
  modified?: number;
  /** The local File handle the chip was made from, when known: kept in memory only on a confirmed send refusal so Try again can restore it. */
  file?: File;
}
export type ActivityItem = { kind: "activity"; id: string; ts: number; turn: Turn };
/** Why an ask stopped waiting without an answer from manut: the gateway timed it out, withdrew it, or it was
 *  answered somewhere else (another Hermes window, Slack). */
export type AskExpiry = "timeout" | "cancelled" | "resolved";
export type ApprovalItem = {
  kind: "approval";
  id: string;
  ts: number;
  request_id: string;
  title: string;
  command: string;
  /** `command` is read whole before it is approved (a browser write's sentence): shown with nothing cut or scrolled away. */
  whole?: boolean;
  choices: ApprovalChoice[];
  /** The folder the command runs in, when the agent says. */
  cwd?: string;
  /** The plan the agent asks to start on (plan mode), as markdown. */
  plan?: string;
  /** What the agent asked to do, as the shell read it from the agent's own message, for Kit's dial (src/code/ask.ts).
   *  Never shown: its command line can hold a key. */
  tool?: AskTool;
  /** Asked inside a subagent: which one. */
  subagent?: AskSubagent;
  /** Asked while no turn ran in a coding-agent session (a background subagent after the turn's end): no turn's end
   *  closes it. */
  outside?: boolean;
  /** This app cannot answer it (a kind or a state this version does not know): no answer is offered, and the card says
   *  to update the app. */
  /** The core's stamp for this ask (`ask_gen`), sent back with each press so it never settles a later ask that reused the request id. */
  ask_gen?: number;
  outdated?: boolean;
  resolved?: ApprovalChoice;
  /** Milliseconds since epoch when the approval settled, shown beside the settled status ("Sent · 14:02", item 363). */
  resolvedAt?: number;
  /** Confirmed delivery status after an approval was taken (item 363): "sent" only once delivery is confirmed, "failed" on refusal, "unknown" when unconfirmed. */
  delivery?: "sent" | "failed" | "unknown";
  /** Plain-language refusal shown on the settled card when the provider refused delivery after approval (item 363). */
  sendFailed?: string;
  /** Who settled it, when it was not the person at this Mac: a paired phone's device id (src/remote/serve.ts). */
  decidedBy?: string;
  /** Where the approval was answered when not on this desktop card ("phone" or "link"), so the card never falls back to generic "Answered elsewhere" (item 363). */
  decidedVia?: "phone" | "link";
  expired?: AskExpiry;
  /** Why it stopped waiting, in words, when the runtime said more than the reason ("Already decided by Mint at 19:42"). */
  expiredNote?: string;
  /** The shop it comes from, when the runtime shows several (docs/several-shops.md): the card names it, and what it
   *  offers follows the person's role there. */
  shop?: AskShop;
  /** The team member asking (display name) and the recipient or target shown on Connected cards (item 363). */
  member?: string;
  /** That member as the team lists them, when it is not the member whose chat the ask is in (item 381a): whose ask it is (`asksOf`). */
  memberId?: string;
  recipient?: string;
  /** Unsent text carried for Copy the text if a send fails after approval (item 363). */
  copyText?: string;
  /** How its words go out, without the words ("Send on LINE"), said over the message on the card (item 380b). */
  how?: string;
  /** The sum a yes would pay, a whole number of satang above zero: the button names it (item 380b). */
  amountSatang?: number;
  /** The person may not decide it at that shop but may pass it on to the owner with a note (`approval.pass_on`). */
  passOn?: boolean;
  /** A note a helper passed on with it. */
  passedOn?: PassedOnNote;
  /** approval-core's kind, for an ask of one of several shops: what the card says only the owner may decide. */
  approvalKind?: string;
  /** The words the member would send and the ask's revision, when its runtime can change them (item 237n): the card offers Change,
   *  and every answer names this revision, so it settles only the words the person saw. */
  words?: string;
  revision?: number;
  /** Once timed out, the member can prepare it again as a new ask (item 237n): the card offers Ask again. */
  askAgain?: boolean;
  /** Optional grouping id for up to three LINE replies prepared together by one member for different customers (item 383d). */
  batchId?: string;
};
export type ClarifyItem = {
  kind: "clarify";
  id: string;
  ts: number;
  request_id: string;
  question: string;
  choices?: string[];
  /** Several picks allowed (single question). */
  multi?: boolean;
  /** The workspace it is about, when the runtime names one (item 381a). */
  shopId?: string;
  /** An interview: every question of the ask (2-5), answered in one card. */
  questions?: ClarifyQuestion[];
  ask_gen?: number;
  subagent?: AskSubagent;
  outside?: boolean;
  answer?: string;
  /** Interview answers per question id (null = skipped). */
  answers?: ClarifyAnswers;
  expired?: AskExpiry;
};
export type RoutineItem = {
  kind: "routine";
  id: string;
  ts: number;
  routine_id: string;
  name: string;
  status: string;
  /** Failed runs of this routine folded into this one line, back to back with nothing between them (1 = this run). */
  count?: number;
  /** The first of those runs (`ts` is the latest). */
  since?: number;
};
/** A card for an automation the bot made from this chat (`routine.added`): what, when, where it delivers. */
export type RoutineAddedItem = {
  kind: "routineAdded";
  id: string;
  ts: number;
  routine_id: string;
  name: string;
  schedule: string;
  next_run_at: number | string | null;
  deliver: string;
  origin: { platform: string; place: string } | null;
};
/** A card for a plugin the bot installed from this chat (`plugin.added`). */
export type PluginAddedItem = { kind: "pluginAdded"; id: string; ts: number; name: string; title: string; tools: number; hooks: number };
/** manut set up its Slack briefing for this bot: one gray line, once per bot, with Turn off (the job's pause). */
export type BriefNoticeItem = { kind: "briefNotice"; id: string; ts: number; bot: string };
/** One quiet line from manut itself (e.g. "Switched to Claude #2 (limit on #1)"); never sent to the bot. `detail`: a longer text
 *  the line can open, under its own label (the helpers' report the app sent the lead, item 102j: "Show what was sent"). */
export type SystemItem = { kind: "system"; id: string; ts: number; text: string; detail?: { label: string; text: string } };
/** The line where a message of the person's was given to a member of the team (item 383c3a, src/chat/given/GivenLine.tsx): `job` is the
 *  job it became, `work` the kind of work and `member` who has it, by the codes the API knows them by. The API keeps it as a message of
 *  Manut's with no words, and it holds that message's place, id and time. How the job stands is never kept here: the jobs are read for
 *  that, so a chat opened a week later says how it ended and not how it began. `fresh`: the message was sent from here and this came of it
 *  just now, which is said aloud once (src/chat/given/given.ts `hearGiven`); a line that was read with its chat has none. */
export type GivenItem = { kind: "given"; id: string; ts: number; job: MsgJob; work: string; member: string; fresh?: true };
/** "→ thread: <title>" under a main-chat answer: the bot opened `thread` (or the person sent a message there). */
export type ThreadLinkItem = { kind: "threadLink"; id: string; ts: number; bot: string; thread: string; title: string };
/** "Send this to <title>?" under a main-chat answer whose bot thought the person's message belongs in `thread`.
 *  `text` is that message; nothing is sent until Send there. `done`: what the person chose. */
export type ThreadRouteItem = {
  kind: "threadRoute";
  id: string;
  ts: number;
  bot: string;
  thread: string;
  title: string;
  text: string;
  done?: "sent" | "kept";
  error?: string;
};
/** A lead lane's Start helpers card (item 102e, src/jobs/HelpersCard.tsx): the round of helper lanes its agent asked for, one
 *  approval settled once through approval-core (src/jobs/helperAsks.ts). `done`: what became of it here, for the line it collapses
 *  to. Never saved: after a restart the card is gone and nothing of it starts. */
export type HelpersAskItem = {
  kind: "helpersAsk";
  id: string;
  ts: number;
  ask: HelpersAsk;
  done?: "started" | "notNow" | "gone";
};
/** A reach card (item 102k, src/jobs/ReachCards.tsx): a coding chat's agent asks to read a chat on its "Kit may reach" list, to
 *  send one a message, or to open a new lane. One approval of the asking chat, settled once through approval-core
 *  (src/jobs/reachAsks.ts). `done`: what became of it here (`yes` pressed, `no` pressed, `gone` taken back); `lane`: the lane Start
 *  lane opened; `error`: what went wrong after a yes. Never saved: after a restart the card is gone and nothing of it happens.
 *  On the Connected runtime Buddy's chats carry the same cards (item 102l-3, `BuddyAsk`, src/jobs/buddyReach.ts); `thread` is the
 *  conversation its Start conversation made. */
export type ReachAskItem = {
  kind: "reachAsk";
  id: string;
  ts: number;
  ask: ReachAsk | BuddyAsk;
  done?: "yes" | "no" | "gone";
  lane?: string;
  thread?: string;
  error?: string;
  /** with `error`: what the yes posted may have been taken, as a message's own mark says (item 383c3b) */
  unsure?: true;
};
/** A share card (item 246, src/jobs/ShareCards.tsx): a coding chat's agent asks the owner to publish one file of its lane as a public
 *  link. It is the ask the Artifacts page opens (src/runtime/artifactAsks.ts), one approval settled once through approval-core, and
 *  shows the file's whole text as the ask holds it. `done`: what became of it here (`yes` pressed, `no` pressed, `gone` taken back
 *  unanswered, and `why`; `unknown` after a yes whose outcome is unclear); after a yes, the link's address (`url`, null while the API has none) or what went wrong (`error`). Never
 *  saved: after a restart the card is gone, and its ask with it, so nothing of it is published. */
export type ShareAskItem = {
  kind: "shareAsk";
  id: string;
  ts: number;
  ask: ShareAsk;
  done?: "yes" | "no" | "gone" | "unknown";
  why?: ShareGone;
  url?: string | null;
  error?: string;
};
/** A lead lane's helper rounds put back after a restart (item 102j-2, src/jobs/HelpersRestartCard.tsx): Land what they did and
 *  Report to Kit, each a press; what became of them is the sessions store's (`restartOf`). Never saved itself: the rounds are, and
 *  the card is made again from them at the next restart. */
export type HelpersRestartItem = { kind: "helpersRestart"; id: string; ts: number; lead: string };
export type ChatItem =
  | MessageItem
  | HelpersRestartItem
  | ActivityItem
  | ApprovalItem
  | ClarifyItem
  | RoutineItem
  | RoutineAddedItem
  | PluginAddedItem
  | SystemItem
  | GivenItem
  | BriefNoticeItem
  | ThreadLinkItem
  | ThreadRouteItem
  | HelpersAskItem
  | ReachAskItem
  | ShareAskItem;
export type TimelineItem = ChatItem;

export interface Chat {
  /** user / assistant / given / activity / approval / clarify / routine rows in arrival order. */
  items: ChatItem[];
  /** The user/assistant subset of `items`, as plain messages. */
  messages: { id: string; role: "user" | "assistant"; text: string; ts: number }[];
  turn: Turn | null;
  lastTurn: Turn | null;
  /** What this chat's turns used since it was opened in this app, from each turn's reported usage (item 247): the header's cost
   *  line. Absent until a turn reports any. */
  spent?: ChatSpent;
  /** The messages whose answer said that a member has the work they asked for (item 383c3c), the newest last: told again, that answer puts no
   *  second line, cost or unread mark, also once the chat was read again and has its own rows in their place (`onGiven`, reducer.ts). */
  gave?: readonly string[];
  model: string;
  provider: string;
  reasoning: string;
  /** Which of the three above the person picked in this chat since the app started (chat/model/ModelPicker.slot.tsx, item 382d). The runtime
   *  answers what is in force and not who chose it, and a demo member's model is nobody's choice. */
  picked?: { model?: true; reasoning?: true };
  loaded: boolean;
  sessionId: string | null;
  turnSeq: number;
  /** A chat whose runtime pages its messages (Connected threads or local chats on this computer, items 102l-6 and 400)
   *  says here that it has older ones than `items` holds: the cursor `thread.older` reads the page before the oldest
   *  message shown with. Absent once the first message is shown, and in every chat that is given whole; Show older is
   *  drawn only while it is set. */
  older?: string;
  /** Set when chat.open failed (bot offline, gateway refused); the timeline shows it instead of loading forever. */
  openError?: string | null;
  /** item 400: set when a local sealed chat file could not be read (tampered, renamed, missing key, or newer version). */
  unreadable?: true;
  /** A status that came while no turn ran (Hermes says "Resuming interrupted turn…" just before the turn starts):
   *  never shown on its own; a turn that starts within EARLY_STATUS_MS opens with it. */
  early?: { text: string; at: number } | null;
  /** Steer queue (a bot's main chat): the held user rows' ids in the order they go out (head first). */
  queue?: string[];
  /** The id of a held message just sent whose turn has not started yet: nothing else goes out until it does. */
  pendingTurn?: string | null;
  /** The bridge dropped: the chat is re-read (chat.open) before anything held goes out. */
  stale?: boolean;
  /** The held row being steered right now: nothing goes out until Hermes answers. */
  steering?: string | null;
  /** Rows steered into the running turn that it has not read yet (no tool step ended and no message came since):
   *  a Stop or Send now before then makes Hermes drop them, so they are marked not used (Send / Delete). */
  steeredUnread?: string[];
  /** The last steered row the turn consumed, waiting for the bot's first words after it: they start at `from` in the
   *  turn's `streaming` and end at its next tool call (or are the answer). */
  steerAck?: { id: string; from: number } | null;
}

/** The composer's "Reply there" chip: a thread elsewhere the next message points the bot at. */
export interface ReplyChip {
  session_id: string;
  source: string;
  /** "#og-dev" (or the source name when the place is unknown). */
  place: string;
  kind: "thread" | "channel";
}

export interface Peek {
  messages: PeekMsg[];
  total: number;
  loading: boolean;
  error?: string;
}

export type Theme = "system" | "dark" | "light";
/** The look's colours: the brand's ("manut", the default) or one of the person's own themes, by its id (item 99b: the owner
 *  chose full themes on 27 Nov 2026, lifting item 85i's "no accent for the person to pick"; src/theme/themes.ts). A look
 *  saved with one of the five sets the app once offered (graphite, ocean, forest, sunset, rose) is read, found not to be
 *  either, and read as the brand's. */
export type Palette = "manut" | ThemeId;
/** soft = both sides in tinted bubbles; solid = your bubble in the accent colour; open = the bot writes on the page
 *  and only your messages are bubbles (the default since item 85f: the Chat board's look). */
export type BubbleStyle = "soft" | "solid" | "open";
export const BUBBLE_STYLES: BubbleStyle[] = ["soft", "solid", "open"];
export type TextSize = "small" | "medium" | "large" | "largest";
export const TEXT_SIZES: TextSize[] = ["small", "medium", "large", "largest"];
/** How wide the conversation's column runs (item 99b): medium is the Chat board's 696px, the default. */
export type ChatWidth = "narrow" | "medium" | "wide";
export const CHAT_WIDTHS: ChatWidth[] = ["narrow", "medium", "wide"];
/** Whether the team's faces move (item 322, the "Faces move" switch): "move" lets a working face bob and a face that is
 *  done or joins play its once-only move; "still" stands every face on its state's still drawing, as the system's reduced
 *  motion does. */
export type FaceMoves = "move" | "still";
/** The interface font (item 99e, updated for New Look N2): Manut ("manut", the default, using public OFL Mitr with
 *  IBM Plex Sans Thai and system fallbacks), the computer's own ("system"), Geist, or Source Serif 4. Geist and Source
 *  Serif are bundled (src/theme/fonts.css), so every choice works offline. */
export type FontChoice = "manut" | "system" | "geist" | "serif";
export const FONT_CHOICES: FontChoice[] = ["manut", "system", "geist", "serif"];
export interface Look {
  palette: Palette;
  bubbles: BubbleStyle;
  text: TextSize;
  width: ChatWidth;
  faces: FaceMoves;
  font: FontChoice;
}
/** The looks the app itself has: the brand's. The person's own themes are kept beside it on this Mac (src/theme/library.ts). */
export const PALETTES: Palette[] = ["manut"];

/** The pages of the side menu (src/sidebar/menu.ts) that fill the main column, in the menu's order: Home, which the New
 *  row and the brand mark open and where the app starts, then each row's own page. They are places of their own, like
 *  the chat: a page opened from one of them (Settings, Automations, Plugins, Tasks) returns to it. */
export const MENU_PAGES = ["home", "needs", "team", "code", "artifacts", "customize", "history"] as const;
export type MenuPage = (typeof MENU_PAGES)[number];
export const isMenuPage = (view: string): view is MenuPage => (MENU_PAGES as readonly string[]).includes(view);

/** What the canvas beside the chat shows (item 325). Both read the same job: `job` leads with its steps and controls, `draft`
 *  with the words a member wrote, for reading at full size. */
export interface CanvasRef {
  kind: "job" | "draft";
  job: string;
}

export interface Ui {
  panelOpen: boolean;
  panelTab: PanelTabId;
  /** The run the Runs tab shows (a full id, or a dag run name from a chat line); null = the first in its list. */
  runId: string | null;
  /** The side panel is maximised in place: it takes every pixel right of the sidebar and the chat column folds to 0
   *  (still mounted). Closing the panel restores it. */
  panelMax: boolean;
  /** Text put into a bot's composer for the person to edit and send (never sent by manut). */
  draft: { bot: string; text: string; n: number } | null;
  theme: Theme;
  look: Look;
  /** "session" = a terminal session (listed on the Code page) fills the main column; `session` names it.
   *  "automations" and "plugins" are entries of the Customize page; "activity" is the shop's activity log, opened from
   *  History, Home or a member's page and returning to where it was opened from; "updates" is Manut's update feed (item 333a), opened from Manut's chat and returning there; the menu's own pages are `MenuPage`. A
   *  job is not a place: it opens as the canvas beside whichever of these shows (`canvas`, item 325). */
  view: "chat" | "settings" | "session" | "automations" | "plugins" | "tasks" | "activity" | "updates" | MenuPage;
  /** Where a page's back arrow (and Settings' ×) returns: the chat, the session or the menu page it was opened from. */
  back: "chat" | "session" | MenuPage;
  /** The page Settings was opened over while that page is no menu page, chat or session (Updates, Automations, Plugins, Tasks,
   *  Activity): it stays mounted behind the window, and the window's own close returns to it, with its loaded pages and
   *  scroll. `back` stays where the page itself returns. Read only while `view` is "settings". */
  under?: "automations" | "plugins" | "tasks" | "activity" | "updates";
  /** Bumped by the command palette's "Search History for ..." row: the History page's search box takes the focus on each new value. */
  findSeq: number;
  /** The words the last such press carried; History puts them in its box when it takes the focus. */
  findQuery: string;
  /** Automations: the job the detail panel shows (`<bot>:<id>`); Plugins: the bot whose plugins the page shows. */
  automation: string | null;
  /** The canvas beside the place shown (item 325): a member's job with its steps, or the draft a job wrote, by its
   *  `jobs.list` id. Null while none is open. It is not a place of its own, so going back and forth never reopens one. */
  canvas: CanvasRef | null;
  pluginsBot: string | null;
  /** The UI language (Settings › General › Language), saved as `manut.lang`. */
  lang: Lang;
  settingsPage: string;
  /** Sidebar: bots pinned to the top (in pin order). Saved on this computer. */
  pinned: string[];
  /** Each member's look as the person chose it in the look editor (item 322): a colour of the fixed set and a thing to
   *  wear, by team (runtime/index.ts `teamKey`: the runtime and the shop it was chosen in), then by member, since every
   *  team has a Nam. Kept on this computer as `manut.faces`; a member with no look in the team being viewed is drawn in
   *  its own default look (src/ui/face.ts). */
  faces: Readonly<Record<string, Readonly<Record<string, FacePick>>>>;
  /** The roster: the bots the sidebar lists, in the order they joined (`manut.roster`). null until the first run of
   *  this build has chosen it (seedRoster). Others join from Settings › All bots. */
  roster: string[] | null;
  /** The ask card to scroll to and focus (set by the Needs-you strip and ⌘J); `seq` re-triggers the same one. */
  focusAsk: FocusAsk | null;
  session: string | null;
  /** The thread under `selectedBot` the main column shows (`view` "chat"); null = the bot's main chat. */
  thread: string | null;
  /** The person and their shop as the first-run setup took them, kept on this computer as `manut.shop`
   *  (src/onboarding/shop.ts). The account row at the bottom of the menu names them, and Home names the shop. */
  shop: ShopProfile;
  /** The first-run setup while it fills the window (src/onboarding), or null. `view` stays where the app will be when
   *  the setup ends, which is Home. */
  firstRun: FlowState | null;
  /** The first chat's hello, shown once after a first run (src/onboarding/flow.ts `FirstHello`), or null. */
  hello: FirstHello | null;
  /** Pre-filled Add-member handoff opened from chat (item 327b): opens My team with AddMember on `template` for `shop`,
   *  never adding silently and always cleared on workspace switch. */
  addMemberDraft: { template: string | null; shop: string | null; seq: number } | null;
  /** One-shot ask from Settings › Security (item 359): show My team and open its own Pause everyone question, for `shop`. It only asks:
   *  nothing is paused until the question's own Pause is pressed on My team. Cleared once My team has read it (whether it could open the
   *  question or not), when My team is left unread, and on a workspace switch. */
  pauseAsk: { shop: string | null; seq: number } | null;
  /** One-shot ask from the command menu (item 359, "⌘K, then type a member's name"): show My team with `bot`'s own page open, for `shop`.
   *  Cleared once My team has read it (whether the page could open or not), when My team is left unread, and on a workspace switch. */
  memberOpen: { shop: string | null; bot: string; seq: number } | null;
  /** One-shot Customize tab hint when opening Customize directly to Connections (e.g. from a tile's Connect button). */
  customizeTab: "connections" | null;
  /** One-shot hint from the Manut page's allowance offer (item 237p): open Customize with this routine's night-replies confirm open,
   *  for the workspace the offer was read for. It grants nothing; the confirm's own Turn on does. Cleared once read, and on a
   *  workspace switch. */
  customizeNight: { shop: string | null; routine: string } | null;
  /** Whether Manut still owes its one-time in-chat follow-up for chip questions skipped during the first run (item 329b). */
  firstRunAsk: FirstRunAskState;
}

export interface FocusAsk {
  bot: string;
  id: string;
  seq: number;
  /** Focus the card's first button, not the card (Esc on a turn that waits, item 357). */
  button?: boolean;
}

/** The person's shops, as the runtime lists them for the switcher in the account row (`shops.list`). */
export interface ShopsState {
  /** the ones they own first; empty on a runtime that shows no shops, and the switcher shows only with two or more */
  list: ShopRow[];
  /** the shop every page shows */
  current: string | null;
  /** shops the person's place in ended while the app ran, newest first */
  left: ShopLeft[];
  /** the ids of `left` the person dismissed */
  dismissed: string[];
  /** whether the list was read once: a change of `current` after that is a switch, and the pages are read again */
  loaded: boolean;
  /** The shop a switch is on its way to, from the press until a list read after the runtime answered says which shop it shows, or names this
   *  one. Meanwhile the shop on the screen may not be the runtime's, and the team ops name no shop, so the team is neither read nor changed
   *  (state/createStore.ts `whileShown`). Null when the app and the runtime show the same shop. */
  switching: string | null;
}

export interface AppState {
  conn: BridgeStatus;
  hello: HelloResult | null;
  lastError: string | null;
  bots: Bot[];
  /** Whether `bots.list` has been read for the shop shown: "pending" until its first answer, "failed" when that answer never came. An empty
   *  `bots` means "no team" only once this is "read" (a press on Manut waits on it, docs/decisions/offer-race.md). */
  botsRead: "pending" | "read" | "failed";
  selectedBot: string | null;
  chats: Record<string, Chat>;
  unread: Record<string, number>;
  elsewhere: Record<string, Away[]>;
  peeks: Record<string, Peek>;
  routines: Record<string, Routine[]>;
  /** Every bot's automations (`automations.list`, read from each profile's cron/jobs.json); null until read. */
  automations: Automation[] | null;
  models: Record<string, ModelOptions>;
  /** Per chat (a bot's main chat by its name, a thread by its `fold:` key): the chat box's own choices when the chat
   *  answers through the person's coding agent (`agent.box`, Buddy in Practice), null when it does not; absent until
   *  read. */
  agentBox: Record<string, AgentBox | null>;
  /** Per bot: the composer's "Reply there" chip, if any. */
  replyTo: Record<string, ReplyChip | null>;
  /** Per bot: its threads (bridge `thread.list`), newest first; absent until read. */
  threads: Record<string, ThreadRow[]>;
  /** Threads hidden locally during the 8-second delete Undo window, keyed by `threadKey(bot, thread)` (item 368). */
  hiddenThreads?: Record<string, HiddenThread>;
  /** The start, or a switch of shop, is still reading the members' lists: the sidebar draws quiet bars where the chats will be. It
   *  ends with those reads, whether a list came, the read failed, or none was asked for (an offline member's). A list that is
   *  absent says nothing about whether it is still coming, so this is its own state and not read from `threads`. */
  threadsLoading: boolean;
  shops: ShopsState;
  ui: Ui;
}

/** A thread row stashed during the 8-second delete Undo window so Undo or a failed commit restores it in place (item 368). */
export interface HiddenThread {
  bot: string;
  row: ThreadRow;
  index: number;
}
