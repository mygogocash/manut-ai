// The one reducer: every action and every bridge event, applied to the state. Split out of store.ts (item 125d),
// which re-exports what it exported before.
import type { BridgeStatus } from "../lib/bridge";
import type { Place } from "./navigation";
import { t as tr, type Lang } from "../i18n";
import type { FirstHello, FirstRunAskState, FlowState } from "../onboarding/flow";
import type { ShopProfile } from "../onboarding/shop";
import type { FacePick } from "@manut/faces";
import type { SentGiven } from "../lib/protocol";
import type {
  Away,
  ApprovalChoice,
  Bot,
  BridgeEvent,
  ChatOpenResult,
  ClarifyAnswers,
  HelloResult,
  ModelCurrent,
  ModelOptions,
  AgentBox,
  Msg,
  PeekMsg,
  Routine,
  Automation,
  PassedOnNote,
  ShopLeft,
  ShopRow,
} from "../lib/protocol";
import { threadKey, UNKEPT_LINE, type ThreadRow } from "../threads/types";
import {
  isMenuPage,
  type PanelTabId,
  type MessageItem,
  type SentFile,
  type ApprovalItem,
  type ClarifyItem,
  type RoutineAddedItem,
  type PluginAddedItem,
  type BriefNoticeItem,
  type ThreadLinkItem,
  type ThreadRouteItem,
  type HelpersAskItem,
  type HelpersRestartItem,
  type ReachAskItem,
  type ShareAskItem,
  type SystemItem,
  type Turn,
  type Chat,
  type ChatItem,
  type ReplyChip,
  type Theme,
  type Look,
  type MenuPage,
  type Ui,
  type AppState,
  type CanvasRef,
  type HiddenThread,
} from "./types";
import { activityText, THINKING, THINKING_MAX, parsePlan, answerSoFar, shownText, ownBlocksHidden } from "./activity";
import { hasHelperBlock, streamingHelpers } from "../jobs/helperBlocks";
import { hasReachBlock } from "../jobs/reachBlocks";
import { hasShareBlock, type ShareGone } from "../jobs/shareBlocks";
import {
  emptyChat,
  askActFields,
  askerFields,
  shopAskFields,
  givenNoteId,
  givenRow,
  withItems,
  rewind,
  EARLY_STATUS_MS,
  newTurn,
  coreRowId,
  patchTurn,
  patchTurnById,
  withSubagent,
  endTurn,
  lateStepEnd,
  lateUsage,
  touchChat,
  bumpUnread,
  answerSlot,
  applyOpened,
} from "./helpers";
import { folderKey, isCodingKey } from "./chatKeys";
import { liveBeside, unsteer, consumeSteers, lastSent, markRead, ackSteer, reduceQueue, type QueueAction } from "./queue";
import { askOpen } from "./selectors";
import { addUsage, readModelCall, readUsage, upsertModelCall } from "./usage";

// ---- reducer --------------------------------------------------------------------------------

// Three helpers only the reducer reads, moved here from the sections they stood in while this was one file.
// `doneWaiting` reads `askOpen` from the selectors, and the selectors read the chat helpers, so it could not stay
// with those without an import cycle; `backOf` and `FAILED_ROUTINE` stood in the steer queue's section.

/** The person answered a card: the running turn's "Waiting for approval / your answer" goes back to what the turn
 *  was doing (its latest step), or to the plain working line, unless another card still waits. */
function doneWaiting(c: Chat): Chat {
  const t = c.turn;
  if (!t || (t.status !== tr("live.waitApproval") && t.status !== tr("live.waitAnswer"))) return c;
  if (c.items.some((i) => (i.kind === "approval" || i.kind === "clarify") && askOpen(c.items, i))) return c;
  const last = t.steps[t.steps.length - 1];
  return patchTurn(c, (x) => ({ ...x, status: last && last.endedAt === undefined ? activityText(last.name, last.detail) : "" }));
}

/** The view a page returns to: the one it was opened from (the chat, a session or a menu page), or (page to page)
 *  where the first page returns. */
function backOf(ui: Ui): Ui["back"] {
  return ui.view === "chat" || ui.view === "session" || isMenuPage(ui.view) ? ui.view : ui.back;
}

/** The page Settings covers when it opens over `view`, if that is one of the pages with a back arrow of their own. */
function underOf(view: Ui["view"]): Ui["under"] {
  return view === "automations" || view === "plugins" || view === "tasks" || view === "activity" || view === "updates" ? view : undefined;
}

/** Hermes' run states that mean a routine failed (the bridge's FAILED_RUN). */
const FAILED_ROUTINE = new Set(["error", "failed", "failure", "delivery_failed", "blocked_config"]);

/** Upper bound on threads hidden locally while their 8-second delete Undo toast is active (item 368). */
const MAX_HIDDEN_THREADS = 64;

/** Enforces a bounded FIFO cap on `hiddenThreads` so store memory stays bounded across long sessions. */
function withHiddenCap(next: Record<string, HiddenThread>): Record<string, HiddenThread> {
  const keys = Object.keys(next);
  if (keys.length <= MAX_HIDDEN_THREADS) return next;
  const trimmed: Record<string, HiddenThread> = {};
  for (const k of keys.slice(keys.length - MAX_HIDDEN_THREADS)) trimmed[k] = next[k]!;
  return trimmed;
}

export type Action =
  | { type: "conn"; status: BridgeStatus; now?: number }
  | { type: "chat.failed"; bot: string; message: string }
  | { type: "hello"; hello: HelloResult }
  | { type: "error"; message: string | null }
  | { type: "bots"; bots: Bot[] }
  | { type: "bots.failed" }
  | { type: "select"; bot: string; behind?: boolean }
  | { type: "chat.opened"; bot: string; res: ChatOpenResult; now: number; since?: number }
  /** Automation answers that came in while manut was closed (or not attached): `count` more unread. */
  | { type: "watch.missed"; bot: string; count: number }
  | {
      type: "local.user";
      bot: string;
      id: string;
      text: string;
      now: number;
      reply?: { source: string; label: string };
      files?: SentFile[];
      sent?: string;
      skills?: string[];
      /** Typed while a turn ran: held in the steer queue, not sent yet. */
      held?: boolean;
      /** Held, and steered into the running turn at once: it joins that turn, so the answer is not kept above it. */
      steer?: boolean;
      /** A message sent in an earlier run that a restored chat shows again (its files read back from this computer): the
       *  row is drawn as any other, but it is not something the person sends now, so the prompt log never learns it. */
      replay?: boolean;
      /** Posted for the person by the app after they pressed a card (another chat's content, an agent's message sent on, the
       *  brief a lane starts with), not typed by them: the row is drawn as any other and its chat can walk it, but the prompt
       *  log never learns it, because the card's scope and approval would not follow its words into another chat's box. */
      posted?: boolean;
      /** Shown before it is handed to the agent: no turn that starts meanwhile has read it (see `local.handoff`). */
      preparing?: boolean;
      /** On its way out for the person and not handed over yet, so a deliberate sign-out takes it (the row's `leaving`, item 377); the
       *  hand-over (`local.handoff`) or a failure clears it. */
      leaving?: boolean;
    }
  /** Row `id` is being handed to the agent now: it can be the row a turn starts with (refreshing `ts` and final wire `sent` when supplied). */
  | { type: "local.handoff"; bot: string; id: string; now?: number; sent?: string }
  | { type: "reply.set"; bot: string; chip: ReplyChip | null }
  | QueueAction
  /** The runtime did not take the message, or (`unsure`) nobody knows whether it did (the row's `unsure`). */
  | { type: "send.failed"; bot: string; id: string; error: string; unsure?: true }
  /** chat.send went through: the bot has the message (its "Read" mark). `given`: a member of the team has the work it asked for, and nobody
   *  answers it in words (item 383c3c). `remainingOnly`: multi-job message with all parts blocked, explained on the card (item 383k).
   *  `followUp`: explicit Start of a remaining part from the same owner message (item 383k). */
  | { type: "send.ok"; bot: string; id: string; now: number; given?: SentGiven; remainingOnly?: true; followUp?: true }
  | { type: "event"; ev: BridgeEvent; now: number }
  | {
      type: "approval.resolved";
      bot: string;
      request_id: string;
      choice: ApprovalChoice;
      by?: string;
      via?: "phone" | "link";
      resolvedAt?: number;
      delivery?: "sent" | "failed" | "unknown";
      sendFailed?: string;
      ask_gen?: number;
    }
  | { type: "approval.passed"; bot: string; request_id: string; passed: PassedOnNote }
  /** The runtime took a Change (item 237n): the ask waits at `revision` in these words. */
  | { type: "approval.revised"; bot: string; request_id: string; ask_gen?: number; revision: number; words: string; command: string }
  | { type: "shops"; list: ShopRow[]; current: string | null; left: ShopLeft[] }
  | { type: "shops.renamed"; shop: string; name: string }
  | { type: "shops.dismiss"; id: string }
  | { type: "shops.switching"; to: string | null }
  | { type: "shop.switched" }
  /** A deliberate sign-out cleared what was half done (item 377, app/signOutClear.ts). */
  | { type: "drafts.cleared" }
  | { type: "clarify.resolved"; bot: string; request_id: string; answer: string; answers?: ClarifyAnswers; ask_gen?: number }
  | { type: "elsewhere"; bot: string; sessions: Away[] }
  | { type: "peek.loading"; id: string }
  | { type: "peek.loaded"; id: string; messages: PeekMsg[]; total: number }
  | { type: "peek.failed"; id: string; error: string }
  | { type: "routines"; bot: string; routines: Routine[] }
  | { type: "automations"; automations: Automation[] }
  | { type: "ui.automations"; job?: string | null }
  | { type: "ui.plugins"; bot?: string | null }
  | { type: "ui.tasks" }
  /** The canvas beside the place shown: a job or its draft, or null to close it (item 325). The activity log, after it, is a page that returns to where it was opened from. */
  | { type: "ui.canvas"; canvas: CanvasRef | null }
  | { type: "ui.activity" }
  /** Manut's update feed (item 333a), returning to where it was opened from. */
  | { type: "ui.updates" }
  /** A page of the side menu fills the main column; `find` also asks History's search box for the focus. */
  | { type: "ui.page"; page: MenuPage; find?: boolean; query?: string; tab?: "memory" | "connections"; night?: { shop: string | null; routine: string } }
  | { type: "ui.customizeNight.clear" }
  | { type: "ui.customizeTab.clear" }
  /** A history move restores navigation fields only. It never replays the action that opened the place. */
  | { type: "ui.navigate"; place: Place }
  | { type: "ui.lang"; lang: Lang }
  /** The person and their shop as now kept on this computer (the first-run setup). */
  | { type: "ui.shop"; shop: ShopProfile }
  /** The first-run setup moved, opened again from Settings, or ended (null). */
  | { type: "ui.firstRun"; flow: FlowState | null }
  | { type: "ui.hello"; hello: FirstHello | null }
  /** Manut's one-time in-chat follow-up for skipped first-run chip questions became pending or settled (item 329b). */
  | { type: "ui.firstRunAsk"; ask: FirstRunAskState }
  | { type: "models"; bot: string; options: ModelOptions }
  | { type: "agentBox"; key: string; box: AgentBox | null }
  /** The person's pick of a model or a level was taken: `change` is what they picked, `current` what is in force now. */
  | { type: "model.set"; bot: string; current: ModelCurrent; change: { model?: string; reasoning?: string } }
  | { type: "ui.panel"; open?: boolean }
  | { type: "ui.panelTab"; tab: PanelTabId }
  | { type: "ui.run"; run: string | null }
  | { type: "ui.panelMax"; open: boolean; tab?: PanelTabId }
  | { type: "ui.draft"; bot: string; text: string }
  | { type: "ui.theme"; theme: Theme }
  | { type: "ui.look"; look: Partial<Look> }
  | { type: "ui.settings"; page?: string }
  | { type: "ui.closeSettings"; keep?: boolean }
  | { type: "system.note"; bot: string; text: string; now: number; detail?: { label: string; text: string } }
  | { type: "ui.pin"; bot: string; on: boolean }
  /** A member's look as the look editor saved it (item 322), or null to draw the member in its own default look again. */
  | { type: "ui.face"; team: string; bot: string; pick: FacePick | null }
  | { type: "ui.roster"; roster: string[] }
  /** A sidebar row moved (drag or ⌥↑/⌥↓): the pin list and roster in their new order. */
  | { type: "ui.order"; pinned: string[]; roster: string[] }
  | { type: "ui.focusAsk"; bot: string; id: string; button?: boolean }
  /** Opens My team with AddMember pre-filled on a role from chat (item 327b); never adds silently. */
  | { type: "ui.addMemberDraft"; template: string | null; shop: string | null }
  | { type: "ui.addMemberDraft.clear" }
  /** Shows My team with Pause everyone's own question open, asked for from Settings › Security (item 359); it pauses nothing. */
  | { type: "ui.pauseAsk"; shop: string | null }
  | { type: "ui.pauseAsk.clear" }
  | { type: "ui.memberOpen"; shop: string | null; bot: string }
  | { type: "ui.memberOpen.clear" }
  | { type: "ui.session"; id: string | null }
  /** After a restart: the panel, Plans view and open session as they were (resume.ts). */
  | { type: "ui.restore"; ui: Pick<Ui, "panelOpen" | "panelTab" | "runId"> & { runsFull: boolean; session: string | null } }
  /** Drop a chat that is gone for good (a closed SESSIONS chat): its open asks go with it. */
  | { type: "chat.forget"; bot: string }
  /** Re-keys a local prepared thread chat (`chat-new-...`) onto its durable API thread id after verified same-account re-sign-in. */
  | { type: "chat.rekey"; from: string; to: string; bot: string; fromThread: string; toThread: string }
  /** A SESSIONS chat ended with `error`: its last turn, failed with that same reason, no longer repeats it (the
   *  Ended line above the composer says it once, beside Restart). */
  | { type: "turn.reasonMoved"; bot: string; error: string }
  /** A page of older messages read for a conversation (Show older, item 102l-6): its rows go above everything the chat holds, the
   *  ones it already holds skipped, and `older` is the cursor of the page before them (null: these reach the first message). */
  | { type: "chat.older"; bot: string; messages: Pick<Msg, "id" | "role" | "text" | "ts" | "files" | "job" | "given" | "cut_short">[]; older: string | null }
  /** Messages the journal kept after the last one a chat shows, put at its end (only where the chat could not be taken up live). */
  | {
      type: "chat.newer";
      bot: string;
      messages: { id: string; role: "user" | "assistant"; text: string; ts: number; files?: { name: string; chars: number }[] }[];
      /** The ids the chat showed before this fill began. A tail message is dropped only when one of these has its id, and not because
       *  the same fill's `chat.older` put a message with that id above (page ids such as `local-s1` start over with each run). */
      known?: readonly string[];
    }
  /** A bot's threads as `thread.list` read them (rows the app already holds keep their live title and time). */
  | { type: "threads"; bot: string; threads: ThreadRow[] }
  /** The start or a switch of shop begins (`on`) or has ended reading the members' lists (`State.threadsLoading`). */
  | { type: "threads.loading"; on: boolean }
  /** One thread joined (made here, or the bot opened one) or changed (named, active). */
  | { type: "thread.upsert"; bot: string; row: ThreadRow }
  /** One thread's title changed (manual rename or one-time auto-title): updates only its title without moving its day/order. */
  | { type: "thread.renamed"; bot: string; thread: string; title: string }
  /** Temporarily hides a thread while its 8-second delete Undo window is open (item 368). */
  | { type: "thread.hide"; bot: string; thread: string }
  /** Restores a pending-delete thread to its original position after Undo or a failed delete commit (item 368). */
  | { type: "thread.restore"; bot: string; thread: string }
  /** A thread was archived: its row, its chat and the asks in it go. */
  | { type: "thread.gone"; bot: string; thread: string }
  /** Show a thread of `bot` in the main column (null: the bot's main chat). */
  | { type: "ui.thread"; bot: string; thread: string | null }
  /** A link line or a route card under the main-chat answer `message` of `bot` (once per id). */
  | { type: "thread.note"; bot: string; message: string; item: ThreadLinkItem | ThreadRouteItem }
  /** The person answered a route card. */
  | { type: "thread.routed"; bot: string; id: string; done?: "sent" | "kept"; error?: string }
  /** A lead lane's Start helpers card, at the end of its chat (item 102e, src/jobs/leadLanes.ts). */
  | { type: "helpers.ask"; bot: string; item: HelpersAskItem }
  /** What became of a Start helpers card: started, Not now, or gone (the person wrote again). Only an open card changes. */
  | { type: "helpers.done"; bot: string; id: string; done: NonNullable<HelpersAskItem["done"]> }
  /** A lead's helper rounds put back after a restart: the Land what they did / Report to Kit card at the end of its chat (item 102j-2). */
  | { type: "helpers.restart"; bot: string; item: HelpersRestartItem }
  /** A reach card, at the end of the asking chat (item 102k, src/jobs/reachChats.ts). */
  | { type: "reach.ask"; bot: string; item: ReachAskItem }
  /** What became of a reach card: pressed yes (then the lane it opened, or what went wrong), pressed no, or gone. Only an open card
   *  changes, but for a yes's outcome. */
  | { type: "reach.done"; bot: string; id: string; done: NonNullable<ReachAskItem["done"]>; lane?: string; thread?: string; error?: string; unsure?: true }
  /** A share card, at the end of the asking chat (item 246, src/jobs/shareChats.ts). */
  | { type: "share.ask"; bot: string; item: ShareAskItem }
  /** What became of a share card: pressed yes (then the link's address, or what went wrong publishing), pressed no, or taken back
   *  unanswered and why. Only an open card changes: a card is settled once. */
  | { type: "share.done"; bot: string; id: string; done: NonNullable<ShareAskItem["done"]>; why?: ShareGone; url?: string | null; error?: string };

/** The bots whose "will brief you here" line was already shown (`localStorage["manut.briefNoticed"]`). */
export function briefNoticed(): string[] {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem("manut.briefNoticed") : null;
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function saveBriefNoticed(bots: string[]): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem("manut.briefNoticed", JSON.stringify([...new Set(bots)]));
  } catch {
    /* storage is best effort */
  }
}

/** While a lead lane's answer streams with a helper block in it (item 102e), the hidden block's place in the activity line: how many
 *  helper lanes it asks for so far, from the whole helpers written yet (`streamingHelpers`). Nothing starts from it. Any other turn,
 *  or an answer with no block, is as it was. */
function askingHelpers(t: Turn): Turn {
  if (!t.helpers || !t.streaming.includes("```")) return t;
  const text = t.streaming.slice(t.cut ?? 0);
  if (!hasHelperBlock(text)) return t;
  const so = streamingHelpers(text);
  const n = so.kind === "helpers" || so.kind === "partial" ? so.helpers.length : 0;
  const status = n === 0 ? tr("helpers.writing") : n === 1 ? tr("helpers.writing.one") : tr("helpers.writing.many", { n });
  return t.status === status ? t : { ...t, status };
}

/** While a coding chat's answer streams with a reach block in it (item 102k), the hidden block's place in the activity line. Nothing
 *  happens from it: the card comes once the turn ends. Any other turn, or an answer with no block, is as it was. */
function askingReach(t: Turn): Turn {
  if (!t.reach || !t.streaming.includes("```") || !hasReachBlock(t.streaming.slice(t.cut ?? 0))) return t;
  const status = tr("reach.writing");
  return t.status === status ? t : { ...t, status };
}

/** While a coding chat's answer streams with a share block in it (item 246), the hidden block's place in the activity line. Nothing
 *  is asked or published from it: the card comes once the turn ends. Any other turn, or an answer with no block, is as it was. */
function askingShare(t: Turn): Turn {
  if (!t.share || !t.streaming.includes("```") || !hasShareBlock(t.streaming.slice(t.cut ?? 0))) return t;
  const status = tr("ashare.writing");
  return t.status === status ? t : { ...t, status };
}

/** The longest a `turn.start` may say its work began before it (`since`): well past the longest a model call is waited for. */
const SINCE_MAX_MS = 10 * 60_000;

/** One kind of bridge event, by its name. */
type Ev<K extends BridgeEvent["event"]> = Extract<BridgeEvent, { event: K }>;

function reduceEvent(state: AppState, ev: BridgeEvent, now: number): AppState {
  if (ev.session && ev.event !== "folder.closed") {
    if (ev.event === "bot.status") return state; // a folder chat's turn never moves the bot's own status
    return reduceEvent(state, { ...ev, bot: folderKey(ev.bot, ev.session), session: undefined }, now);
  }
  const bot = ev.bot;
  switch (ev.event) {
    // A turn starts only on turn.start (or a chat found running on open). Every other live event belongs to the
    // running turn and is dropped without one: an agent's own status after its turn ended (OmO's setStatus after
    // agent_end) must not start a turn that nothing ends.
    case "turn.start":
      return onTurnStart(state, ev, now);
    case "status": {
      // the agent's own retry of this turn: the line says which try, in the person's language
      const text = ev.retry ? tr("live.retrying", { n: ev.retry.attempt, max: ev.retry.max }) : ev.text;
      return touchChat(state, bot, (c) => (c.turn ? patchTurn(c, (t) => ({ ...t, status: text })) : { ...c, early: { text, at: now } }));
    }
    case "thinking":
      return onThinking(state, ev);
    case "tool.diff":
      return onToolDiff(state, ev);
    case "plan":
      return touchChat(state, bot, (c) => patchTurn(c, (t) => ({ ...t, plan: parsePlan(ev.items) })));
    case "rewound":
      return touchChat(state, bot, (c) => rewind(c, ev.id));
    case "tool.start":
      return onToolStart(state, ev, now);
    case "tool.end":
      return onToolEnd(state, ev, now);
    case "subagent": {
      const c = state.chats[bot];
      const next = c && withSubagent(c, ev, now);
      return next && next !== c ? { ...state, chats: { ...state.chats, [bot]: next } } : state;
    }
    case "skill":
      return touchChat(state, bot, (c) =>
        patchTurn(c, (t) => (t.skills.includes(ev.name) ? t : { ...t, skills: [...t.skills, ev.name] })),
      );
    case "delta":
      return touchChat(state, bot, (c) => patchTurn(c, (t) => askingShare(askingReach(askingHelpers({ ...t, streaming: t.streaming + ev.text })))));
    case "message":
      return onMessage(state, ev, now);
    case "approval.request":
      return onApprovalRequest(state, ev, now);
    case "clarify.request":
      return onClarifyRequest(state, ev, now);
    case "prompt.expired":
      return onPromptExpired(state, ev);
    case "approval.delivery":
      return onApprovalDelivery(state, ev);
    case "turn.end":
      return onTurnEnd(state, ev, now);
    case "turn.usage": {
      const usage = readUsage(ev.usage);
      return usage && state.chats[bot] ? touchChat(state, bot, (c) => lateUsage(c, usage, ev.replay !== true)) : state;
    }
    case "model.call": {
      const call = readModelCall(ev);
      return call ? touchChat(state, bot, (c) => (c.turn ? patchTurn(c, (t) => ({ ...t, calls: upsertModelCall(t.calls, call) })) : c)) : state;
    }
    case "bot.status":
      return {
        ...state,
        bots: state.bots.map((b) => (b.name === bot ? { ...b, status: ev.status, running: ev.running } : b)),
      };
    case "elsewhere.update":
    case "bots.update":
    case "agent.box":
    case "bot.restarted":
    case "accounts.update":
      return state; // the store refetches; nothing to change here
    case "routine.added":
      return onRoutineAdded(state, ev, now);
    case "brief.ready":
      return onBriefReady(state, ev, now);
    case "plugin.added":
      return onPluginAdded(state, ev, now);
    case "routine.ran":
      return onRoutineRan(state, ev);
    // a message sent while a turn ran (a SESSIONS chat): waiting until the agent takes it, or thrown away by Stop
    case "message.queued":
    case "message.taken":
    case "message.dropped":
      return onMessageQueue(state, ev, now);
    default:
      return state;
  }
}

function onTurnStart(state: AppState, ev: Ev<"turn.start">, now: number): AppState {
  return touchChat(state, ev.bot, (c) => {
    const early = c.early && now - c.early.at <= EARLY_STATUS_MS ? c.early.text : "";
    // its turn started: the bot has the person's last sent message
    const got = markRead(c, lastSent(c)?.id, now);
    // the turn's row takes the id the core gave it (item 221g), the one a lane's own window's fold gives it too
    const started = newTurn(endTurn(got, now, "done"), ev.bot, now, early, coreRowId(ev.turn_id))[0];
    // a lead lane's turn with Helpers on: its helper blocks are hidden and read by the app (item 102e)
    // a coding chat's turn with chats on its "Kit may reach" list: its reach blocks likewise (item 102k)
    // and one while sharing a file is offered there: its share block likewise (item 246)
    const marks = {
      ...(ev.helpers === true ? { helpers: true as const } : {}),
      ...(ev.reach === true ? { reach: true as const } : {}),
      ...(ev.share === true ? { share: true as const } : {}),
      // the core's number of the turn (item 221f), which a lane's own window's Stop names; a value that is not a whole number from one is none
      ...(typeof ev.turn === "number" && Number.isSafeInteger(ev.turn) && ev.turn >= 1 ? { core: ev.turn } : {}),
    };
    const marked = marks.helpers || marks.reach || marks.share || marks.core ? patchTurn(started, (t) => ({ ...t, ...marks })) : started;
    // the work began before the runtime could say a turn had (`since`): the line counts from then. Only a time just
    // behind this one is taken, so a wrong clock can never show a turn that ran for a day or one that ends before it began.
    const since = typeof ev.since === "number" && ev.since < now && now - ev.since <= SINCE_MAX_MS ? ev.since : null;
    const turn = since === null ? marked : patchTurn(marked, (t) => ({ ...t, startedAt: since }));
    return { ...turn, early: null, pendingTurn: null, steeredUnread: undefined, steerAck: null };
  });
}

function onThinking(state: AppState, ev: Ev<"thinking">): AppState {
  return touchChat(state, ev.bot, (c) => {
    if (!c.turn) return c;
    const text = typeof ev.text === "string" ? ev.text : "";
    const had = c.turn.thinking ?? "";
    const kept = text && had.length < THINKING_MAX ? (had + text).slice(0, THINKING_MAX) : had;
    if (c.turn.status && kept === had) return c;
    return patchTurn(c, (t) => ({ ...t, ...(t.status ? {} : { status: THINKING }), ...(kept ? { thinking: kept } : {}) }));
  });
}

function onToolDiff(state: AppState, ev: Ev<"tool.diff">): AppState {
  const files = Array.isArray(ev.files) ? ev.files.filter((f) => f && typeof f.path === "string" && Array.isArray(f.lines)) : [];
  if (!files.length) return state;
  // the step's line says the same counts as its change (`calc.py +4`, `a.ts +3 -1, b.ts +1`)
  const detail = files.map((f) => `${f.path}${f.added ? ` +${f.added}` : ""}${f.removed ? ` -${f.removed}` : ""}`).join(", ");
  return touchChat(state, ev.bot, (c) =>
    patchTurn(c, (t) => ({ ...t, steps: t.steps.map((s) => (s.id === ev.tool_id ? { ...s, diff: files, detail } : s)) })),
  );
}

function onToolStart(state: AppState, ev: Ev<"tool.start">, now: number): AppState {
  return touchChat(state, ev.bot, (c0) => {
    // the note written before this call is the bot's first word on a steer it read
    const c = c0.steerAck && c0.turn ? ackSteer(c0, c0.turn.streaming.slice(c0.steerAck.from)) : c0;
    // an ask is a tool call too, and the words just before it are what the person has to read to answer:
    // keep them before the cut takes them (they show right above the card, see clarify.request)
    const ask = ev.name === "clarify";
    return patchTurn(c, (t) => ({
      ...t,
      status: activityText(ev.name, ev.detail),
      ...(ask ? { askNote: shownText(t, t.streaming.slice(t.cut ?? 0).trim()) } : {}),
      // what was written before this call was commentary on it, not the answer
      cut: t.streaming.length,
      steps: [
        ...t.steps,
        { id: ev.tool_id, name: ev.name, detail: ev.detail, startedAt: now, ...(ev.dag?.length ? { dag: ev.dag } : {}) },
      ],
    }));
  });
}

function onToolEnd(state: AppState, ev: Ev<"tool.end">, now: number): AppState {
  // a tool step ended: Hermes hands what was steered in to the model with its result
  return touchChat(state, ev.bot, (c0) => {
    const c = c0.steeredUnread ? consumeSteers({ ...c0, steeredUnread: undefined }, c0.steeredUnread) : c0;
    return c.turn?.steps.some((s) => s.id === ev.tool_id)
      ? patchTurn(c, (t) => ({
          ...t,
          steps: t.steps.map((s) => (s.id === ev.tool_id ? { ...s, endedAt: now, ok: ev.ok } : s)),
        }))
      : lateStepEnd(c, ev, now);
  });
}

function onMessage(state: AppState, ev: Ev<"message">, now: number): AppState {
  const bot = ev.bot;
  // an answer that was only blocks the app reads itself, a lead lane's helper blocks (item 102e), a coding chat's reach blocks
  // (item 102k) or its share block (item 246): nothing to show, and nothing unread
  const live = state.chats[bot]?.turn;
  const onlyBlocks = !!(live?.helpers || live?.reach || live?.share) && !ownBlocksHidden(live, ev.text);
  const next = touchChat(state, bot, (c) => {
    // the answer came: a steer Hermes took by now runs in this turn or right after it (never dropped by a Stop)
    const read = c.steeredUnread ? consumeSteers(c, c.steeredUnread) : c;
    // a steer read before this answer, with no note since: the answer is the bot's first word on it
    const acked = read.steerAck ? ackSteer(read, ev.text) : read;
    const cleared = patchTurn({ ...acked, steeredUnread: undefined, steerAck: null }, (t) => ({ ...t, streaming: "", cut: undefined }));
    // a lead lane's helper blocks never stay in the answer kept (item 102e): the app has read them for its card. An answer that
    // was only blocks leaves no bubble.
    const text = ownBlocksHidden(c.turn, ev.text);
    const exists = cleared.items.some((i) => i.kind === "assistant" && i.id === ev.id);
    if (onlyBlocks && !exists) return cleared;
    const msg: MessageItem = { kind: "assistant", id: ev.id, ts: now / 1000, text, ...(ev.watch ? { watch: ev.watch } : {}) };
    const slot = answerSlot(cleared);
    const items = exists
      ? cleared.items.map((i) => (i.kind === "assistant" && i.id === ev.id ? { ...i, text } : i))
      : [...cleared.items.slice(0, slot), msg, ...cleared.items.slice(slot)];
    return withItems(cleared, items);
  });
  const existed = state.chats[bot]?.items.some((i) => i.kind === "assistant" && i.id === ev.id);
  return existed || onlyBlocks ? next : bumpUnread(next, bot);
}

/** The most messages of one chat remembered as answered by work given out (`Chat.gave`). The oldest is forgotten first. An answer is told again,
 *  if ever, soon after it was told, and a person cannot send this many meanwhile. */
const GAVE_KEPT = 50;

/** Message `id` came to work that a member of the team has now (item 383c3c). The line that says so goes right under the message, where a read of
 *  the chat has it, and what else there is to know right under the line; what was typed since stays below both. It does what a turn does for a
 *  message that is answered in words: the chat no longer waits for one, what it cost is counted, and it is unread in a chat that is not open.
 *  A chat that does not have the message any more gets nothing of it (its workspace is not the one shown, it was closed), and one that was
 *  read again meanwhile has both rows by now. Told a second time, the same answer changes nothing. */
function onGiven(state: AppState, bot: string, id: string, { line, note, cost_satang }: SentGiven, followUp = false): AppState {
  const { items, gave = [] } = state.chats[bot];
  if (!followUp && gave.includes(id)) return state;
  const row = givenRow(line);
  if (followUp && row && items.some((i) => i.kind === "given" && i.job.id === row.job.id)) return state;
  const has = (of: string) => items.some((i) => i.id === of);
  const at = items.findIndex((i) => i.kind === "user" && i.id === id);
  // The same request sent again after its answer was lost is the same line, which the chat may show already: this message has one of its own.
  const own = row && has(row.id) ? `${UNKEPT_LINE}${row.job.id}` : line.id;
  const puts = row !== null && at >= 0 && !has(own);
  const told = puts || (row !== null && has(row.id));
  const next = touchChat(state, bot, (c) => {
    const free = c.pendingTurn === id ? { ...c, pendingTurn: null } : c;
    if (!told) return free;
    const nextGave = gave.includes(id) ? gave : [...gave, id].slice(-GAVE_KEPT);
    const counted = { ...free, gave: nextGave, ...(cost_satang === undefined ? {} : { spent: addUsage(free.spent, { cost_satang }) }) };
    if (!puts) return counted;
    // two clocks: the message has this computer's time and the line the service's, and a line is never older than its message
    let insertAt = at + 1;
    if (followUp) {
      while (insertAt < items.length && (items[insertAt].kind === "given" || items[insertAt].kind === "system")) {
        insertAt += 1;
      }
    }
    const ts = Math.max(row.ts, items[at].ts);
    const said: SystemItem[] = note ? [{ kind: "system", id: givenNoteId(own), ts, text: note }] : [];
    return withItems(counted, [...items.slice(0, insertAt), { ...row, id: own, ts, fresh: true }, ...said, ...items.slice(insertAt)]);
  });
  return puts ? bumpUnread(next, bot) : next;
}

/** An ask's revision when it can be changed (item 237n): a whole revision of 1 or more together with words that are text. Anything
 *  else is an ask that offers no Change, so a broken event never shows an editor the runtime would refuse. */
function revisionOf(ev: { words?: unknown; revision?: unknown }): number | undefined {
  return typeof ev.words === "string" && Number.isSafeInteger(ev.revision) && (ev.revision as number) >= 1 ? (ev.revision as number) : undefined;
}

/** An open ask in its new words, when `next` is a later revision than the card shows. A settled or ended card keeps what it said, and
 *  an older or repeated revision (a replay, or an event that arrives after the reply that already applied it) changes nothing. */
function revisedAsk(item: ApprovalItem, next: { revision: number; words: string; command: string }, act?: ReturnType<typeof askActFields>): ApprovalItem {
  if (item.resolved || item.expired || item.revision === undefined || next.revision <= item.revision) return item;
  // The ask's own event says how the new words go and what they pay, so those it no longer names go too (item 380b); the reply to a
  // Change carries only the words, and leaves them as they were.
  const { how: _how, amountSatang: _amount, ...rest } = item;
  // Keep copyText aligned with revised words so a refused send after Change copies the edited text, not the initial draft.
  return {
    ...(act ? { ...rest, ...act } : item),
    revision: next.revision,
    words: next.words,
    command: next.command,
    ...(item.copyText !== undefined ? { copyText: next.words } : {}),
  };
}

function onApprovalRequest(state: AppState, ev: Ev<"approval.request">, now: number): AppState {
  const bot = ev.bot;
  return touchChat(state, bot, (c) => {
    // chat.open replays asks that are still waiting; the card is already there. An ask of one of several shops that
    // comes again says how it shows now (a note passed on since, a role that moved), which its open card takes.
    const known = c.items.find((i): i is ApprovalItem => i.kind === "approval" && i.request_id === ev.request_id);
    // An ask the core opened again under a request id this page already shows, with another stamp, is a new ask: its card takes the
    // new content and the new stamp together, in place, so a press on it is never sent with the old ask's stamp (and the core
    // refuses it as superseded). The same stamp, or none, is the replay of the card already there.
    const reopened = known && typeof ev.ask_gen === "number" && ev.ask_gen !== known.ask_gen;
    // The same ask at a higher revision is the same ask in new words (item 237n): its card takes them in place, still waiting.
    const rev = revisionOf(ev);
    if (known && !reopened && rev !== undefined) return withItems(c, c.items.map((i) => (i === known ? revisedAsk(known, { revision: rev, words: ev.words as string, command: ev.command }, askActFields(ev)) : i)));
    if (known && !reopened) {
      if (ev.shop && !known.resolved && !known.expired) {
        return withItems(c, c.items.map((i) => (i === known ? shopAskFields(known, ev) : i)));
      }
      const nextAsker = askerFields(ev);
      const nextRecipient = ev.recipient || undefined;
      const nextCopyText = ev.copy_text;
      const nextBatchId = ev.kind === "reply" && typeof ev.batch_id === "string" && ev.batch_id.trim() ? ev.batch_id.trim() : undefined;
      const nextAct = askActFields(ev);
      const actChanged = nextAct.how !== known.how || nextAct.amountSatang !== known.amountSatang;
      const wordsChanged = ev.title !== known.title || ev.command !== known.command;
      if (!known.resolved && !known.expired && (wordsChanged || actChanged || nextAsker.member !== known.member || nextAsker.memberId !== known.memberId || nextRecipient !== known.recipient || nextCopyText !== known.copyText || nextBatchId !== known.batchId)) {
        return withItems(
          c,
          c.items.map((i) => {
            if (i !== known) return i;
            // Drop prior optional metadata before re-applying present fields so a re-emitted request without them clears stale values.
            const { member: _member, memberId: _memberId, recipient: _recipient, copyText: _copyText, batchId: _batchId, how: _how, amountSatang: _amount, ...baseKnown } = known;
            return {
              ...baseKnown,
              title: ev.title,
              command: ev.command,
              ...nextAct,
              ...nextAsker,
              ...(nextRecipient ? { recipient: nextRecipient } : {}),
              ...(nextCopyText !== undefined ? { copyText: nextCopyText } : {}),
              ...(nextBatchId ? { batchId: nextBatchId } : {}),
            };
          }),
        );
      }
      return c;
    }
    // A shop's request is no turn's: it does not make a running turn wait, and no turn's end closes it.
    const base = ev.shop ? c : patchTurn(c, (t) => ({ ...t, status: tr("live.waitApproval") }));
    const asked = typeof ev.asked_at === "number" && Number.isFinite(ev.asked_at) && ev.asked_at > 0 ? ev.asked_at : null;
    const item: ApprovalItem = shopAskFields(
      {
        kind: "approval",
        id: `approval-${ev.request_id}`,
        ts: asked ?? now / 1000,
        request_id: ev.request_id,
        title: ev.title,
        command: ev.command,
        ...(ev.whole ? { whole: true } : {}),
        choices: ev.choices,
        ...(ev.kind ? { approvalKind: ev.kind } : {}),
        ...askerFields(ev),
        ...(ev.recipient ? { recipient: ev.recipient } : {}),
        ...(ev.copy_text !== undefined ? { copyText: ev.copy_text } : {}),
        ...(ev.kind === "reply" && typeof ev.batch_id === "string" && ev.batch_id.trim() ? { batchId: ev.batch_id.trim() } : {}),
        ...askActFields(ev),
        ...(ev.cwd ? { cwd: ev.cwd } : {}),
        ...(typeof ev.plan === "string" && ev.plan.trim() ? { plan: ev.plan } : {}),
        // kept as it came, a broken one too: the dial reads an ask by its words only when it named nothing
        ...(ev.tool !== undefined ? { tool: ev.tool } : {}),
        ...(ev.subagent?.id ? { subagent: ev.subagent } : {}),
        ...(c.turn || !bot.startsWith("agent:") ? {} : { outside: true }),
        ...(ev.outdated ? { outdated: true } : {}),
        ...(typeof ev.ask_gen === "number" ? { ask_gen: ev.ask_gen } : {}),
        ...(rev !== undefined ? { words: ev.words, revision: rev } : {}),
        ...(ev.ask_again === true ? { askAgain: true } : {}),
      },
      ev,
    );
    return withItems(base, reopened ? base.items.map((i) => (i === known ? item : i)) : [...base.items, item]);
  });
}

function onClarifyRequest(state: AppState, ev: Ev<"clarify.request">, now: number): AppState {
  const bot = ev.bot;
  return touchChat(state, bot, (c) => {
    // chat.open replays questions that are still waiting; the card is already there. A question that comes again in other words
    // (one of several shops, told with its shop's name now that the person has a second shop, or without it once they are down to
    // one) is read by its open card as it says now, so a card never names a shop the others do not. A card already answered or
    // over keeps what it said when it was, and an interview keeps its questions.
    const known = c.items.find((i): i is ClarifyItem => i.kind === "clarify" && i.request_id === ev.request_id);
    // As for an approval: another stamp is a new ask, and its card is replaced whole so content and stamp never disagree.
    const reopened = known && typeof ev.ask_gen === "number" && ev.ask_gen !== known.ask_gen;
    if (known && !reopened) {
      const reworded = ev.question.trim() !== "" && ev.question !== known.question && known.answer === undefined && !known.expired && !known.questions;
      return reworded ? withItems(c, c.items.map((i) => (i === known ? { ...known, question: ev.question } : i))) : c;
    }
    // The words written right before the question are its context. Hermes asks through a tool call, and the
    // commentary beside a tool call is dropped (`cut`, see tool.start), so the card used to arrive alone with
    // the explanation the person was supposed to read gone. Keep that commentary as a row above the card.
    const note = c.turn?.askNote ?? "";
    const asked = patchTurn(c, (t) => ({ ...t, status: tr("live.waitAnswer") }));
    const qs = (ev.questions ?? []).filter((q) => q && typeof q.question === "string" && q.question.trim());
    const item: ClarifyItem = {
      kind: "clarify",
      id: `clarify-${ev.request_id}`,
      ts: now / 1000,
      request_id: ev.request_id,
      question: ev.question || qs[0]?.question || "",
      choices: ev.choices,
      ...(ev.multi_select ? { multi: true } : {}),
      ...(ev.shop_id ? { shopId: ev.shop_id } : {}),
      ...(typeof ev.ask_gen === "number" ? { ask_gen: ev.ask_gen } : {}),
      ...(qs.length > 1 ? { questions: qs } : {}),
      ...(ev.subagent?.id ? { subagent: ev.subagent } : {}),
      ...(c.turn || !bot.startsWith("agent:") ? {} : { outside: true }),
    };
    const noted: MessageItem = { kind: "assistant", id: `clarify-note-${ev.request_id}`, ts: now / 1000, text: note };
    // A reopened question keeps the context it is asked with now: its earlier context row takes the new words, or, with none, the
    // row goes in just before the card, so the replacement never sits beside the old question's context (CodeRabbit, PR 428).
    const withNote = !note
      ? reopened ? withItems(asked, asked.items.filter((i) => i.id !== noted.id)) : asked
      : !reopened
        ? withItems(asked, [...asked.items, noted])
        : asked.items.some((i) => i.id === noted.id)
          ? withItems(asked, asked.items.map((i) => (i.id === noted.id ? { ...i, text: note } : i)))
          : withItems(asked, asked.items.flatMap((i) => (i === known ? [noted, i] : [i])));
    const base = withItems(withNote, reopened ? withNote.items.map((i) => (i === known ? item : i)) : [...withNote.items, item]);
    // the note now lives in its own row: it is not the answer still being written
    return note ? patchTurn(base, (t) => ({ ...t, streaming: "", cut: undefined, askNote: undefined })) : base;
  });
}

function onPromptExpired(state: AppState, ev: Ev<"prompt.expired">): AppState {
  // An undelivered expiry names the generation of the press that failed: an adapter may have opened a new ask under the same
  // request id since, and that one stays open (CodeRabbit, PR 428). An expiry with no generation closes by id, as before.
  const gen = typeof ev.ask_gen === "number" ? ev.ask_gen : undefined;
  const mine = (i: { ask_gen?: number }) => gen === undefined || i.ask_gen === gen;
  return touchChat(state, ev.bot, (c) =>
    withItems(
      c,
      c.items.map((i) => {
        if (i.kind === "approval" && i.request_id === ev.request_id && !i.resolved && mine(i)) {
          return { ...i, expired: ev.reason, ...(ev.note ? { expiredNote: ev.note } : {}), ...(ev.via ? { decidedVia: ev.via } : {}) };
        }
        if (i.kind === "clarify" && i.request_id === ev.request_id && i.answer === undefined && mine(i)) return { ...i, expired: ev.reason };
        return i;
      }),
    ),
  );
}

/** Applies a post-approval delivery update to an already-approved card without ever reopening a settled approval (item 363). */
function onApprovalDelivery(state: AppState, ev: Ev<"approval.delivery">): AppState {
  return touchChat(state, ev.bot, (c) =>
    withItems(
      c,
      c.items.map((i) => {
        if (i.kind !== "approval" || i.request_id !== ev.request_id || !i.resolved || i.resolved === "deny") return i;
        return {
          ...i,
          delivery: ev.delivery,
          ...(ev.reason ? { sendFailed: ev.reason } : {}),
          ...(typeof ev.at === "number" && Number.isFinite(ev.at) && ev.at > 0 ? { resolvedAt: ev.at } : {}),
        };
      }),
    ),
  );
}

function onTurnEnd(state: AppState, ev: Ev<"turn.end">, now: number): AppState {
  return touchChat(state, ev.bot, (c) => {
    let base = c;
    // A done turn that streamed text but never sent the final message: keep what was said.
    // Only what came after the latest tool call: the text before it was commentary on that call, not the answer.
    // A turn that was stopped or failed halfway keeps what the person watched being written, marked `partial` (item 324, the
    // flow's "Stopped answers keep what was written" and "the answer keeps what arrived"): whole lines, as `answerSoFar` showed
    // them, so a line that was still being typed or a code block left open is never put in front of them as if it had been
    // said. A session that simply ended (`ended`) has no answer to keep.
    const said = c.turn ? shownText(c.turn, c.turn.streaming.slice(c.turn.cut ?? 0).trim()) : "";
    const halfway = ev.outcome === "interrupted" || ev.outcome === "error";
    const kept = !c.turn ? "" : ev.outcome === "done" ? said : halfway ? answerSoFar(c.turn) : "";
    if (c.turn && kept) {
      const slot = answerSlot(c);
      // cut short with a reason of its own (the runtime says why) is not the person's stop: it reads as failed, as turnEnd.ts says
      const partial = halfway ? { partial: ev.outcome === "interrupted" && !ev.error?.trim() ? ("stopped" as const) : ("failed" as const) } : {};
      base = withItems(c, [...c.items.slice(0, slot), { kind: "assistant", id: `${c.turn.id}-a`, ts: now / 1000, text: kept, ...partial }, ...c.items.slice(slot)]);
      base = patchTurn(base, (t) => ({ ...t, streaming: "", cut: undefined }));
    }
    // a steer read with no note before the end: what the turn said last is the bot's word on it
    if (ev.outcome === "done" && c.turn && c.steerAck) base = ackSteer(base, c.turn.streaming.slice(c.steerAck.from));
    // stopped before the turn read what was steered in: Hermes dropped it, so it says so and waits for Send / Delete
    if (ev.outcome === "interrupted" && c.steeredUnread?.length) base = unsteer(base, c.steeredUnread);
    // what the turn used, when its runtime said (item 247): kept on the turn for its activity line, and added to the chat's
    // tally for the header's cost line; a turn that reported nothing adds nothing, and is never counted as free
    const usage = c.turn ? readUsage(ev.usage) : null;
    // A replayed turn (a chat taken up after a reload) keeps its usage on its line but is not added to the tally: the header
    // calls that tally "since opened", and what was used before the reload is not that.
    if (usage) base = { ...patchTurn(base, (t) => ({ ...t, usage })), ...(ev.replay === true ? {} : { spent: addUsage(base.spent, usage) }) };
    return { ...endTurn(base, now, ev.outcome, ev.error), early: null, pendingTurn: null, steeredUnread: undefined, steerAck: null };
  });
}

function onRoutineAdded(state: AppState, ev: Ev<"routine.added">, now: number): AppState {
  const bot = ev.bot;
  const id = `routine-added-${ev.routine_id}`;
  if (state.chats[bot]?.items.some((i) => i.id === id)) return state;
  const item: RoutineAddedItem = {
    kind: "routineAdded",
    id,
    ts: ev.ts || now / 1000,
    routine_id: ev.routine_id,
    name: ev.name,
    schedule: ev.schedule,
    next_run_at: ev.next_run_at,
    deliver: ev.deliver,
    origin: ev.origin,
  };
  return bumpUnread(touchChat(state, bot, (c) => withItems(c, [...c.items, item])), bot);
}

function onBriefReady(state: AppState, ev: Ev<"brief.ready">, now: number): AppState {
  const bot = ev.bot;
  // once per bot on this computer: the line never comes back after it was shown
  if (briefNoticed().includes(bot) || state.chats[bot]?.items.some((i) => i.kind === "briefNotice")) return state;
  saveBriefNoticed([...briefNoticed(), bot]);
  const item: BriefNoticeItem = { kind: "briefNotice", id: `brief-notice-${bot}`, ts: now / 1000, bot };
  return touchChat(state, bot, (c) => withItems(c, [...c.items, item]));
}

function onPluginAdded(state: AppState, ev: Ev<"plugin.added">, now: number): AppState {
  const bot = ev.bot;
  const id = `plugin-added-${ev.name}-${ev.ts}`;
  if (state.chats[bot]?.items.some((i) => i.id === id)) return state;
  const item: PluginAddedItem = { kind: "pluginAdded", id, ts: ev.ts || now / 1000, name: ev.name, title: ev.title, tools: ev.tools, hooks: ev.hooks };
  return bumpUnread(touchChat(state, bot, (c) => withItems(c, [...c.items, item])), bot);
}

function onRoutineRan(state: AppState, ev: Ev<"routine.ran">): AppState {
  const bot = ev.bot;
  // a delivered bot-chat run: its answer comes as that chat's message, which is the line and the unread
  if (ev.delivered) return state;
  // a run that went fine says nothing in the chat (a 30-minute job would fill it); Automations shows its last run.
  // Only a failed run draws a line and an unread.
  if (!FAILED_ROUTINE.has(String(ev.status ?? "").trim().toLowerCase())) return state;
  // the same routine failing again with nothing between: one line counts the runs (×12 · 03:56–09:37), no new
  // unread; the first failure drew the unread already
  const tail = state.chats[bot]?.items.at(-1);
  if (tail?.kind === "routine" && tail.routine_id === ev.routine_id) {
    if (ev.ts <= tail.ts) return state;
    return touchChat(state, bot, (c) =>
      withItems(c, [
        ...c.items.slice(0, -1),
        { ...tail, ts: ev.ts, status: ev.status, count: (tail.count ?? 1) + 1, since: tail.since ?? tail.ts },
      ]),
    );
  }
  const next = touchChat(state, bot, (c) =>
    withItems(c, [
      ...c.items,
      {
        kind: "routine",
        id: `routine-${ev.routine_id}-${ev.ts}`,
        ts: ev.ts,
        routine_id: ev.routine_id,
        name: ev.name,
        status: ev.status,
      },
    ]),
  );
  return bumpUnread(next, bot);
}

function onMessageQueue(state: AppState, ev: Ev<"message.queued" | "message.taken" | "message.dropped">, now: number): AppState {
  const bot = ev.bot;
  const id = (ev as { id?: unknown }).id;
  if (typeof id !== "string" || !state.chats[bot]?.items.some((i) => i.kind === "user" && i.id === id)) return state;
  const wait = ev.event === "message.queued" ? ("queued" as const) : ev.event === "message.dropped" ? ("dropped" as const) : undefined;
  return touchChat(state, bot, (c) =>
    withItems(
      c,
      c.items.map((i) => {
        if (i.kind !== "user" || i.id !== id) return i;
        const { wait: old, ...rest } = i;
        if (wait) return { ...rest, wait };
        // The agent took from its own queue a message it had said it queued: its session has it now, and this is when (item
        // 343b, the read acknowledgement a paired phone shows as Seen). Only after its own `message.queued`, since the app's
        // steer queue also says `message.taken` when it hands a held message over, which the agent has not read yet; that
        // one is marked by the turn it starts.
        // A handover is marked `handover` by the steer queue itself, so it clears the wait and nothing more (CodeRabbit, PR 537).
        return old === "queued" && rest.readAt === undefined && !(ev as { handover?: unknown }).handover ? { ...rest, readAt: now } : rest;
      }),
    ),
  );
}

/** The reducer is one switch in five parts, each a family of actions: a part returns `undefined` for an action that is
 *  not its own, and the next part is asked. No action is in two parts, so the order only decides how soon a common one
 *  is found, and an action no part knows leaves the state as it was. */
export function reduce(state: AppState, a: Action): AppState {
  return reduceSend(state, a) ?? reduceCards(state, a) ?? reduceThreads(state, a) ?? reduceApp(state, a) ?? reduceUi(state, a) ?? state;
}

/** What is sent, queued and heard: the person's own messages, the steer queue and the bridge's events. */
function reduceSend(state: AppState, a: Action): AppState | undefined {
  switch (a.type) {
    case "local.user":
      return touchChat(state, a.bot, (c0) => {
        // the running turn's answer stays above this message (answerSlot) when it is held (it goes out after the
        // turn, so the answer never covers it) or typed once the answer already shows; one steered in joins the
        // turn, so the answer and the live dots come under it, as in a messenger
        const c = c0.turn && !c0.turn.before && !a.steer && (a.held || answerSoFar(c0.turn)) ? patchTurn(c0, (t) => ({ ...t, before: a.id })) : c0;
        const next = withItems(c, [
          ...c.items,
          {
            kind: "user",
            id: a.id,
            ts: a.now / 1000,
            text: a.text,
            ...(a.reply ? { reply: a.reply } : {}),
            ...(a.files?.length ? { files: a.files } : {}),
            ...(a.sent !== undefined && a.sent !== a.text ? { sent: a.sent } : {}),
            ...(a.skills?.length ? { skills: a.skills } : {}),
            ...(a.posted ? { posted: true } : {}),
            ...(a.preparing ? { preparing: true } : {}),
            ...(a.leaving ? { leaving: true } : {}),
            ...(a.held ? { held: true } : {}),
            ...(a.held && a.steer ? { autoSteer: true } : {}),
          },
        ]);
        const queued = a.held ? { ...next, queue: [...(c.queue ?? []), a.id] } : next;
        return a.held && a.steer ? liveBeside(queued, a.id, 1) : queued;
      });
    case "local.handoff":
      return state.chats[a.bot]?.items.some((i) => i.kind === "user" && i.id === a.id && (i.preparing || i.leaving))
        ? touchChat(state, a.bot, (c) =>
            withItems(
              c,
              c.items.map((i) =>
                i.kind === "user" && i.id === a.id
                  ? (({ preparing: _p, leaving: _l, ...m }) => ({
                      ...m,
                      ...(a.now !== undefined ? { ts: a.now / 1000 } : {}),
                      ...(a.sent !== undefined ? { sent: a.sent } : {}),
                    }))(i)
                  : i,
              ),
            ),
          )
        : state;
    case "reply.set":
      return { ...state, replyTo: { ...state.replyTo, [a.bot]: a.chip } };
    case "send.ok": {
      if (!state.chats[a.bot]) return state;
      const read = touchChat(state, a.bot, (c) => {
        const marked = markRead(c, a.id, a.now);
        return (a.given || a.remainingOnly) && marked.pendingTurn === a.id ? { ...marked, pendingTurn: null } : marked;
      });
      return a.given ? onGiven(read, a.bot, a.id, a.given, a.followUp === true) : read;
    }
    case "send.failed":
      return touchChat(state, a.bot, (c) => ({
        ...withItems(
          c,
          c.items.map((i) => (i.kind === "user" && i.id === a.id ? (({ readAt: _r, leaving: _l, ...m }) => ({ ...m, error: a.error, ...(a.unsure ? { unsure: a.unsure } : {}) }))(i) : i)),
        ),
        ...(c.pendingTurn === a.id ? { pendingTurn: null } : {}),
      }));
    case "queue.take":
    case "queue.front":
    case "queue.drop":
    case "queue.steering":
    case "queue.steered":
    case "queue.resend":
    case "queue.idle":
    case "queue.rehold":
    case "queue.unsent":
      return state.chats[a.bot] ? touchChat(state, a.bot, (c) => reduceQueue(c, a)) : state;
    case "event":
      return reduceEvent(state, a.ev, a.now);
    default:
      return undefined;
  }
}

/** The cards in a chat and what became of them: the helper, reach, share, approval and question cards, and a system note. */
function reduceCards(state: AppState, a: Action): AppState | undefined {
  switch (a.type) {
    case "helpers.ask":
      // a lead lane's Start helpers card, after the answer that asked (item 102e)
      return touchChat(state, a.bot, (c) => (c.items.some((i) => i.id === a.item.id) ? c : withItems(c, [...c.items, a.item])));
    case "helpers.restart":
      // a lead's helper rounds put back after a restart, with their two presses (item 102j-2)
      return touchChat(state, a.bot, (c) => (c.items.some((i) => i.id === a.item.id) ? c : withItems(c, [...c.items, a.item])));
    case "helpers.done":
      return touchChat(state, a.bot, (c) =>
        withItems(
          c,
          c.items.map((i) => (i.kind === "helpersAsk" && i.id === a.id && !i.done ? { ...i, done: a.done } : i)),
        ),
      );
    case "reach.ask":
      // a reach card, after the answer that asked (item 102k)
      return touchChat(state, a.bot, (c) => (c.items.some((i) => i.id === a.item.id) ? c : withItems(c, [...c.items, a.item])));
    case "reach.done":
      return touchChat(state, a.bot, (c) =>
        withItems(
          c,
          // an open card takes what became of it; a card already pressed yes takes only what its press then did (the lane or, on
          // Connected, the conversation it opened, or what went wrong)
          c.items.map((i) =>
            i.kind === "reachAsk" && i.id === a.id && (!i.done || (i.done === "yes" && a.done === "yes"))
              ? {
                  ...i,
                  done: a.done,
                  ...(a.lane ? { lane: a.lane } : {}),
                  ...(a.thread ? { thread: a.thread } : {}),
                  ...(a.error ? { error: a.error, ...(a.unsure ? { unsure: a.unsure } : {}) } : {}),
                }
              : i,
          ),
        ),
      );
    case "share.ask":
      // a share card, after the answer that asked (item 246)
      return touchChat(state, a.bot, (c) => (c.items.some((i) => i.id === a.item.id) ? c : withItems(c, [...c.items, a.item])));
    case "share.done":
      return touchChat(state, a.bot, (c) =>
        withItems(
          c,
          // only an open card takes what became of it: its ask settles once, so a card never says two things
          c.items.map((i) =>
            i.kind === "shareAsk" && i.id === a.id && !i.done
              ? { ...i, done: a.done, ...(a.why ? { why: a.why } : {}), ...(a.url !== undefined ? { url: a.url } : {}), ...(a.error ? { error: a.error } : {}) }
              : i,
          ),
        ),
      );
    case "approval.passed":
      return touchChat(state, a.bot, (c) =>
        withItems(
          c,
          c.items.map((i) => {
            if (i.kind !== "approval" || i.request_id !== a.request_id) return i;
            const { passOn: _passOn, ...rest } = i;
            return { ...rest, passedOn: a.passed };
          }),
        ),
      );
    case "approval.revised":
      return touchChat(state, a.bot, (c) => withItems(c, c.items.map((i) => (i.kind === "approval" && i.request_id === a.request_id && i.ask_gen === a.ask_gen ? revisedAsk(i, a) : i))));
    case "approval.resolved":
      return touchChat(state, a.bot, (c) =>
        doneWaiting(
          withItems(
            c,
            c.items.map((i) =>
              i.kind === "approval" && i.request_id === a.request_id && i.ask_gen === a.ask_gen
                ? {
                    ...i,
                    resolved: a.choice,
                    ...(a.by ? { decidedBy: a.by } : {}),
                    ...(a.via ? { decidedVia: a.via } : {}),
                    ...(a.resolvedAt !== undefined ? { resolvedAt: a.resolvedAt } : {}),
                    ...(a.delivery ? { delivery: a.delivery } : {}),
                    ...(a.sendFailed ? { sendFailed: a.sendFailed } : {}),
                  }
                : i,
            ),
          ),
        ),
      );
    case "clarify.resolved":
      return touchChat(state, a.bot, (c) =>
        doneWaiting(
          withItems(
            c,
            c.items.map((i) =>
              i.kind === "clarify" && i.request_id === a.request_id && i.ask_gen === a.ask_gen
                ? { ...i, answer: a.answer, ...(a.answers ? { answers: a.answers } : {}) }
                : i,
            ),
          ),
        ),
      );
    case "system.note":
      return touchChat(state, a.bot, (c) =>
        withItems(c, [...c.items, { kind: "system", id: `system-${a.now}-${c.items.length}`, ts: a.now / 1000, text: a.text, ...(a.detail ? { detail: a.detail } : {}) }]),
      );
    default:
      return undefined;
  }
}

/** A chat's threads and its history: the lists, the notes under an answer, the older and newer pages, and opening and forgetting a chat. */
function reduceThreads(state: AppState, a: Action): AppState | undefined {
  switch (a.type) {
    case "chat.failed":
      // read again (or tried): the steer queue no longer waits on a re-read that is not coming
      return touchChat(state, a.bot, (c) => ({ ...c, loaded: true, openError: a.message, stale: false }));
    case "ui.thread":
      return {
        ...state,
        selectedBot: a.bot,
        unread: a.thread ? state.unread : { ...state.unread, [a.bot]: 0 },
        ui: { ...state.ui, view: "chat", thread: a.thread },
      };
    case "threads": {
      const hidden = state.hiddenThreads ?? {};
      const had = new Map((state.threads[a.bot] ?? []).map((r) => [r.thread, r]));
      let nextHidden: Record<string, HiddenThread> | null = null;
      const rows: ThreadRow[] = [];
      for (const r of a.threads) {
        const key = threadKey(a.bot, r.thread);
        const stashed = hidden[key];
        const old = stashed ? stashed.row : had.get(r.thread);
        // a re-list keeps what the app already learned: the name, the last activity, and the folder thread.open gave
        const merged = old ? { ...r, title: r.title || old.title, cwd: r.cwd || old.cwd, last: Math.max(old.last ?? 0, r.last ?? 0) || undefined } : r;
        if (stashed) {
          // Keep pending-delete threads hidden across background thread.list refreshes until Undo or commit settles.
          nextHidden ??= { ...hidden };
          nextHidden[key] = { ...stashed, row: merged };
        } else {
          rows.push(merged);
        }
      }
      return { ...state, threads: { ...state.threads, [a.bot]: rows }, ...(nextHidden ? { hiddenThreads: nextHidden } : {}) };
    }
    case "threads.loading":
      // the same state back when nothing changes, so the sidebar is not drawn again for the end of a read that was not begun
      return state.threadsLoading === a.on ? state : { ...state, threadsLoading: a.on };
    case "thread.upsert": {
      const key = threadKey(a.bot, a.row.thread);
      const stashed = state.hiddenThreads?.[key];
      if (stashed) {
        // Keep a late turn.end or title update on the stashed row so it stays hidden while Undo is active.
        const merged = { ...stashed.row, ...a.row, title: a.row.title || stashed.row.title };
        return { ...state, hiddenThreads: { ...state.hiddenThreads, [key]: { ...stashed, row: merged } } };
      }
      const list = state.threads[a.bot] ?? [];
      const i = list.findIndex((r) => r.thread === a.row.thread);
      const rows = i < 0 ? [a.row, ...list] : list.map((r, j) => (j === i ? { ...r, ...a.row, title: a.row.title || r.title } : r));
      return { ...state, threads: { ...state.threads, [a.bot]: rows } };
    }
    case "thread.renamed": {
      const key = threadKey(a.bot, a.thread);
      const stashed = state.hiddenThreads?.[key];
      if (stashed) {
        return stashed.row.title === a.title
          ? state
          : { ...state, hiddenThreads: { ...state.hiddenThreads, [key]: { ...stashed, row: { ...stashed.row, title: a.title } } } };
      }
      const list = state.threads[a.bot];
      if (!list) return state;
      let changed = false;
      const rows = list.map((r) => {
        if (r.thread !== a.thread || r.title === a.title) return r;
        changed = true;
        return { ...r, title: a.title };
      });
      return changed ? { ...state, threads: { ...state.threads, [a.bot]: rows } } : state;
    }
    case "thread.hide": {
      const key = threadKey(a.bot, a.thread);
      const open = state.selectedBot === a.bot && state.ui.thread === a.thread;
      if (state.hiddenThreads?.[key]) {
        return open ? { ...state, ui: { ...state.ui, thread: null } } : state;
      }
      const list = state.threads[a.bot] ?? [];
      const index = list.findIndex((r) => r.thread === a.thread);
      if (index < 0) {
        return open ? { ...state, ui: { ...state.ui, thread: null } } : state;
      }
      const row = list[index];
      const hiddenThreads = withHiddenCap({ ...state.hiddenThreads, [key]: { bot: a.bot, row, index } });
      return {
        ...state,
        threads: { ...state.threads, [a.bot]: list.filter((r) => r.thread !== a.thread) },
        hiddenThreads,
        ui: open ? { ...state.ui, thread: null } : state.ui,
      };
    }
    case "thread.restore": {
      const key = threadKey(a.bot, a.thread);
      const entry = state.hiddenThreads?.[key];
      if (!entry) return state;
      const { [key]: _removed, ...restHidden } = state.hiddenThreads!;
      const list = state.threads[a.bot] ?? [];
      const rows = list.some((r) => r.thread === a.thread)
        ? list
        : [...list.slice(0, Math.min(entry.index, list.length)), entry.row, ...list.slice(Math.min(entry.index, list.length))];
      return {
        ...state,
        threads: { ...state.threads, [a.bot]: rows },
        hiddenThreads: restHidden,
      };
    }
    case "thread.note":
      return touchChat(state, a.bot, (c) => {
        if (c.items.some((i) => i.id === a.item.id)) return c;
        // right under the answer and the lines already under it; at the end when that answer is not here
        let at = c.items.findIndex((i) => i.id === a.message);
        if (at < 0) at = c.items.length;
        else {
          at += 1;
          while (at < c.items.length && (c.items[at].kind === "threadLink" || c.items[at].kind === "threadRoute")) at += 1;
        }
        return withItems(c, [...c.items.slice(0, at), a.item, ...c.items.slice(at)]);
      });
    case "thread.routed":
      return touchChat(state, a.bot, (c) =>
        withItems(
          c,
          c.items.map((i) => (i.kind === "threadRoute" && i.id === a.id ? { ...i, done: a.done, error: a.error } : i)),
        ),
      );
    case "chat.older":
      // a page that lands after its chat was removed or forgotten brings no chat back
      if (!state.chats[a.bot]) return state;
      return touchChat(state, a.bot, (c) => {
        const have = new Set(c.items.map((i) => i.id));
        const rows: ChatItem[] = a.messages
          .filter((m) => !have.has(m.id))
          .map((m) => givenRow(m) ?? { kind: m.role, id: m.id, ts: m.ts, text: m.text, ...(m.role === "user" && m.files?.length ? { kept: m.files } : {}), ...(m.cut_short ? { cutShort: true as const } : {}) });
        const { older: _older, ...rest } = withItems(c, [...rows, ...c.items]);
        return a.older === null ? rest : { ...rest, older: a.older };
      });
    case "chat.newer":
      // the same rules as `chat.older`, at the other end: messages the journal kept after the snapshot was saved
      if (!state.chats[a.bot]) return state;
      return touchChat(state, a.bot, (c) => {
        const have = new Set(a.known ?? c.items.map((i) => i.id));
        // A message the chat did not show before the fill but whose id a row now holds (the fill's older half put one there) is a
        // different message that the page numbered the same way. Both stay, and the later one takes its time as a suffix, as the
        // page's own fill does, so no two rows share a React key or a `data-row` (CodeRabbit, PR 428).
        const taken = new Set(c.items.map((i) => i.id));
        const rows: MessageItem[] = [];
        for (const m of a.messages) {
          if (have.has(m.id)) continue;
          let id = taken.has(m.id) ? `${m.id}~${m.ts}` : m.id;
          while (taken.has(id)) id = `${id}~`;
          taken.add(id);
          rows.push({ kind: m.role, id, ts: m.ts, text: m.text, ...(m.role === "user" && m.files?.length ? { kept: m.files } : {}) });
        }
        return withItems(c, [...c.items, ...rows]);
      });
    case "thread.gone": {
      const list = state.threads[a.bot];
      const key = threadKey(a.bot, a.thread);
      const hasHidden = !!state.hiddenThreads?.[key];
      if (!list?.some((r) => r.thread === a.thread) && !state.chats[key] && state.ui.thread !== a.thread && !hasHidden) return state;
      const chats = { ...state.chats };
      delete chats[key];
      const hiddenThreads = hasHidden ? (({ [key]: _gone, ...rest }) => rest)(state.hiddenThreads!) : state.hiddenThreads;
      const open = state.selectedBot === a.bot && state.ui.thread === a.thread;
      return {
        ...state,
        chats,
        threads: { ...state.threads, [a.bot]: (list ?? []).filter((r) => r.thread !== a.thread) },
        ...(hiddenThreads !== state.hiddenThreads ? { hiddenThreads } : {}),
        ui: open ? { ...state.ui, thread: null } : state.ui,
      };
    }
    case "watch.missed":
      return a.count > 0 && a.bot !== state.selectedBot
        ? { ...state, unread: { ...state.unread, [a.bot]: (state.unread[a.bot] ?? 0) + a.count } }
        : state;
    case "chat.opened":
      return touchChat(state, a.bot, (c) => ({ ...applyOpened(c, a.res, a.now, a.bot, a.since), openError: null }));
    case "turn.reasonMoved": {
      const c = state.chats[a.bot];
      const last = c?.lastTurn;
      if (!c || !last || last.outcome !== "error" || last.error?.trim() !== a.error.trim()) return state;
      return { ...state, chats: { ...state.chats, [a.bot]: patchTurnById(c, last.id, ({ error: _, ...t }) => t) } };
    }
    case "chat.forget": {
      if (!state.chats[a.bot]) return state;
      const chats = { ...state.chats };
      delete chats[a.bot];
      return { ...state, chats };
    }
    case "chat.rekey": {
      const existing = state.chats[a.from];
      if (!existing || a.from === a.to) return state;
      const target = state.chats[a.to];
      const chats = { ...state.chats };
      delete chats[a.from];
      if (target && (target.items.length > 0 || (target.queue?.length ?? 0) > 0)) {
        const targetQueue = target.queue ?? [];
        const existingQueue = existing.queue ?? [];
        const mergedQueueIds = [...new Set([...existingQueue, ...targetQueue])];
        const itemById = new Map<string, ChatItem>();
        for (const item of existing.items) itemById.set(item.id, item);
        for (const item of target.items) itemById.set(item.id, item);
        const existingIdx = new Map(existingQueue.map((id, idx) => [id, idx]));
        const targetIdx = new Map(targetQueue.map((id, idx) => [id, idx]));
        const seqOf = (id: string): number => {
          const m = /^local-(\d+)$/.exec(id);
          return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
        };
        const orderKey = (id: string) => {
          const it = itemById.get(id);
          const ts = it && "ts" in it && typeof it.ts === "number" ? it.ts : Number.MAX_SAFE_INTEGER;
          const seq = seqOf(id);
          const fromExisting = existingIdx.has(id);
          const pos = fromExisting ? existingIdx.get(id)! : (targetIdx.get(id) ?? Number.MAX_SAFE_INTEGER);
          return { ts, seq, bucket: fromExisting ? 0 : 1, pos };
        };
        const compareWaiting = (x: string, y: string): number => {
          const aKey = orderKey(x);
          const bKey = orderKey(y);
          if (aKey.ts !== bKey.ts) return aKey.ts - bKey.ts;
          if (aKey.seq !== bKey.seq) return aKey.seq - bKey.seq;
          if (aKey.bucket !== bKey.bucket) return aKey.bucket - bKey.bucket;
          return aKey.pos - bKey.pos;
        };
        const mergedQueue = [...mergedQueueIds].sort(compareWaiting);
        const waitingSet = new Set(mergedQueue);
        for (const item of existing.items) {
          if (item.kind === "user" && (item.held || item.leaving)) waitingSet.add(item.id);
        }
        for (const item of target.items) {
          if (item.kind === "user" && (item.held || item.leaving)) waitingSet.add(item.id);
        }
        const stableTarget = target.items.filter((i) => !waitingSet.has(i.id));
        const waitingItems = [...waitingSet]
          .sort(compareWaiting)
          .map((id) => itemById.get(id))
          .filter((i): i is ChatItem => i !== undefined);
        chats[a.to] = {
          ...withItems(target, [...stableTarget, ...waitingItems]),
          queue: mergedQueue,
          stale: target.stale || existing.stale,
        };
      } else {
        chats[a.to] = existing;
      }
      const viewing = state.selectedBot === a.bot && state.ui.thread === a.fromThread;
      const movedDraft = state.ui.draft?.bot === a.from ? { ...state.ui.draft, bot: a.to } : state.ui.draft;
      const uiChanged = viewing || movedDraft !== state.ui.draft;
      return {
        ...state,
        chats,
        ui: uiChanged ? { ...state.ui, ...(viewing ? { thread: a.toThread } : {}), draft: movedDraft } : state.ui,
      };
    }
    default:
      return undefined;
  }
}

/** What the app holds beside its chats: the connection, the team, the shops, the models, the peeks, the routines. */
function reduceApp(state: AppState, a: Action): AppState | undefined {
  switch (a.type) {
    case "conn": {
      if (a.status === "open" || a.status === state.conn) return { ...state, conn: a.status };
      // The bridge went away: whatever was running is no longer observed. End live turns as interrupted
      // now, so the activity line and Stop do not stay up for the whole outage (a later chat.open with
      // running:false must not turn them into "done").
      const t = a.now ?? Date.now();
      const chats: AppState["chats"] = {};
      // agent:<id> chats run in the desktop shell, not through Hermes: a bridge outage does not touch them
      for (const [b, c] of Object.entries(state.chats)) {
        const ended = c.turn && !b.startsWith("agent:") ? endTurn(c, t, "interrupted", tr("live.lost")) : c;
        // what Hermes / Connected runs is not known until the chat is read again: the steer queue waits for that
        chats[b] = isCodingKey(b) ? ended : { ...ended, stale: true, pendingTurn: null, steeredUnread: undefined, steerAck: null };
      }
      return { ...state, conn: a.status, chats };
    }
    case "hello":
      return { ...state, hello: a.hello };
    case "error":
      return { ...state, lastError: a.message };
    case "bots":
      return { ...state, bots: a.bots, botsRead: "read" };
    case "bots.failed":
      // a list read before stays (stale, but a team); only a list never read becomes "failed"
      return state.botsRead === "pending" ? { ...state, botsRead: "failed" } : state;
    case "select":
      // `behind`: the member is chosen behind the page shown, which stays (the app starting while the person already opened one)
      return a.behind
        ? { ...state, selectedBot: a.bot }
        : { ...state, selectedBot: a.bot, unread: { ...state.unread, [a.bot]: 0 }, ui: { ...state.ui, view: "chat", thread: null } };
    case "shops":
      return { ...state, shops: { ...state.shops, list: a.list, current: a.current, left: a.left, loaded: true } };
    case "shops.renamed":
      return {
        ...state,
        shops: {
          ...state.shops,
          list: state.shops.list.map((s) => (s.id === a.shop ? { ...s, name: a.name } : s)),
        },
      };
    case "shops.dismiss":
      return state.shops.dismissed.includes(a.id) ? state : { ...state, shops: { ...state.shops, dismissed: [...state.shops.dismissed, a.id] } };
    case "shops.switching":
      return state.shops.switching === a.to ? state : { ...state, shops: { ...state.shops, switching: a.to } };
    case "shop.switched": {
      // Every page shows another shop now: what the last one's pages showed goes (its chats, threads, schedules, places, models),
      // and is read again for the new one. Every shop's asks stay, since Needs you is one across the shops.
      const chats = Object.fromEntries(
        Object.entries(state.chats).map(([k, c]) => [k, withItems(emptyChat(), c.items.filter((i) => i.kind === "approval" && !!i.shop))]),
      );
      // A job of the last shop is not one of this shop's, so its canvas, any Add-member draft and any Pause everyone ask close. Words the app
      // was putting in a member's box that no box has taken (`ui.draft`, which is by chat key alone) are the last shop's too: the same member's
      // box in this one must not take them. A coding chat's box is the same in every shop (`isCodingKey`, chatKeys.ts), so what waits
      // for it still waits. The words of a thread whose removal failed are kept in the draft of their own shop as well (createStore.ts
      // `removeThread`), so letting go of the event loses none.
      const draft = state.ui.draft && isCodingKey(state.ui.draft.bot) ? state.ui.draft : null;
      const ui = {
        ...state.ui,
        thread: null,
        canvas: null,
        addMemberDraft: null,
        pauseAsk: null,
        memberOpen: null,
        customizeTab: null,
        customizeNight: null,
        draft,
      };
      return { ...state, botsRead: "pending", chats, threads: {}, hiddenThreads: {}, routines: {}, automations: null, elsewhere: {}, peeks: {}, models: {}, unread: {}, replyTo: {}, ui };
    }
    case "drafts.cleared": {
      // A deliberate sign-out (item 377): the messages each chat holds to send after its running answer, and the steers that may not have
      // reached the bot, are words the person wrote that have not gone. A restart would put them back in the box (`heldDrafts`), and a
      // sign-in would send the held ones once the chat is read again, so they leave the chat as Delete takes one (`queue.drop`). Words the
      // app was putting in a box that no box has taken (`ui.draft`) go too. A steer already on its way to the bot cannot be called back: its row goes
      // like the others (`queue.drop` ends the steering, so a message typed after it can be steered at once), and its late answer changes
      // nothing, since its steer compares the sign-out count it was held under and drops the answer (createStore.ts `queueSteer`; CodeRabbit on
      // #1180).
      // A held message the app took out of the queue to send and has not handed over yet (`leaving`: its files are read and attached, or its
      // session's files kept, first) goes now too, with the chat's wait for its turn (`queue.unsent`), rather than when that work ends: its send
      // stops at its next look at `draftGen` (CodeRabbit on #1180). One handed over stays, as what became of it is the bot's to say.
      // So does each box's "Reply there" chip (`replyTo`): it is part of the next message, which it would send into the conversation the person
      // picked, and the box made again after the sign-out reads it from here, not from its own state. Only this cleanup dispatches the action,
      // so a session that only ran out keeps its chips with its typing.
      let changed = false;
      const chats: AppState["chats"] = {};
      for (const [k, c] of Object.entries(state.chats)) {
        const waiting = [...(c.queue ?? []), ...c.items.flatMap((i) => (i.kind === "user" && i.steerUnknown ? [i.id] : []))];
        const leaving = c.items.flatMap((i) => (i.kind === "user" && i.leaving ? [i.id] : []));
        const dropped = waiting.reduce((at, id) => reduceQueue(at, { type: "queue.drop", bot: k, id }), c);
        chats[k] = leaving.reduce((at, id) => reduceQueue(at, { type: "queue.unsent", bot: k, id }), dropped);
        if (chats[k] !== c) changed = true;
      }
      const chipped = Object.values(state.replyTo).some((chip) => chip !== null);
      const hasHidden = !!state.hiddenThreads && Object.keys(state.hiddenThreads).length > 0;
      if (!changed && !state.ui.draft && !chipped && !hasHidden) return state;
      return {
        ...state,
        chats: changed ? chats : state.chats,
        replyTo: chipped ? {} : state.replyTo,
        ...(hasHidden ? { hiddenThreads: {} } : {}),
        ui: state.ui.draft ? { ...state.ui, draft: null } : state.ui,
      };
    }
    case "elsewhere":
      return {
        ...state,
        elsewhere: { ...state.elsewhere, [a.bot]: [...a.sessions].sort((x, y) => y.last_active - x.last_active) },
      };
    case "peek.loading":
      return {
        ...state,
        peeks: {
          ...state.peeks,
          [a.id]: { messages: state.peeks[a.id]?.messages ?? [], total: state.peeks[a.id]?.total ?? 0, loading: true },
        },
      };
    case "peek.loaded":
      return { ...state, peeks: { ...state.peeks, [a.id]: { messages: a.messages, total: a.total, loading: false } } };
    case "peek.failed":
      return {
        ...state,
        peeks: {
          ...state.peeks,
          [a.id]: { messages: state.peeks[a.id]?.messages ?? [], total: state.peeks[a.id]?.total ?? 0, loading: false, error: a.error },
        },
      };
    case "routines":
      return { ...state, routines: { ...state.routines, [a.bot]: a.routines } };
    case "automations":
      return { ...state, automations: a.automations };
    case "models":
      return { ...state, models: { ...state.models, [a.bot]: a.options } };
    case "agentBox":
      return { ...state, agentBox: { ...state.agentBox, [a.key]: a.box } };
    case "model.set": {
      const next = touchChat(state, a.bot, (c) => ({
        ...c,
        model: a.current.model,
        provider: a.current.provider,
        reasoning: a.current.reasoning,
        picked: { ...c.picked, ...(a.change.model === undefined ? {} : { model: true }), ...(a.change.reasoning === undefined ? {} : { reasoning: true }) },
      }));
      return {
        ...next,
        bots: next.bots.map((b) =>
          b.name === a.bot ? { ...b, model: a.current.model, provider: a.current.provider } : b,
        ),
        models: next.models[a.bot]
          ? { ...next.models, [a.bot]: { ...next.models[a.bot], current: a.current } }
          : next.models,
      };
    }
    default:
      return undefined;
  }
}

/** What the person sees around the chat: the pages, the panel, the canvas, Settings, the look and the roster. */
function reduceUi(state: AppState, a: Action): AppState | undefined {
  switch (a.type) {
    case "ui.automations":
      return { ...state, ui: { ...state.ui, view: "automations", back: backOf(state.ui), ...(a.job !== undefined ? { automation: a.job } : {}) } };
    case "ui.plugins":
      return { ...state, ui: { ...state.ui, view: "plugins", back: backOf(state.ui), ...(a.bot ? { pluginsBot: a.bot } : {}) } };
    case "ui.tasks":
      return { ...state, ui: { ...state.ui, view: "tasks", back: backOf(state.ui) } };
    case "ui.canvas":
      // The canvas and the side panel share the room right of the chat, and only one stands there (the redesign has no
      // standing right panel): opening the canvas closes the panel, and the panel closes the canvas (below).
      return { ...state, ui: { ...state.ui, canvas: a.canvas, ...(a.canvas ? { panelOpen: false, panelMax: false } : {}) } };
    case "ui.updates":
      return { ...state, ui: { ...state.ui, view: "updates", back: backOf(state.ui) } };
    case "ui.activity":
      return { ...state, ui: { ...state.ui, view: "activity", back: backOf(state.ui) } };
    case "ui.navigate":
      return { ...state, selectedBot: a.place.selectedBot, ui: { ...state.ui, ...a.place.ui } };
    case "ui.page":
      // A menu page is a place of its own, not a page in front of one, so it keeps no way back: the shortcuts that
      // leave a page for the chat (⌘., ⌘⇧G) call closeSettings, and from here that must land on the chat.
      return {
        ...state,
        ui: {
          ...state.ui,
          view: a.page,
          back: "chat",
          ...(a.find ? { findSeq: state.ui.findSeq + 1, findQuery: a.query ?? "" } : {}),
          ...(a.page === "customize"
            ? { customizeTab: a.tab === "connections" ? "connections" : null, customizeNight: a.night ?? null }
            : {}),
        },
      };
    case "ui.customizeNight.clear":
      return state.ui.customizeNight === null ? state : { ...state, ui: { ...state.ui, customizeNight: null } };
    case "ui.customizeTab.clear":
      return state.ui.customizeTab === null ? state : { ...state, ui: { ...state.ui, customizeTab: null } };
    case "ui.lang":
      return { ...state, ui: { ...state.ui, lang: a.lang } };
    case "ui.shop":
      return { ...state, ui: { ...state.ui, shop: a.shop } };
    case "ui.firstRun":
      return { ...state, ui: { ...state.ui, firstRun: a.flow } };
    case "ui.hello":
      return { ...state, ui: { ...state.ui, hello: a.hello } };
    case "ui.firstRunAsk":
      return { ...state, ui: { ...state.ui, firstRunAsk: a.ask } };
    case "ui.panel": {
      const open = a.open ?? !state.ui.panelOpen;
      // closing the panel also restores it: it opens again at its own width
      return { ...state, ui: { ...state.ui, panelOpen: open, ...(open ? { canvas: null } : { panelMax: false }) } };
    }
    case "ui.panelTab":
      return { ...state, ui: { ...state.ui, panelOpen: true, canvas: null, panelTab: a.tab } };
    case "ui.run":
      return { ...state, ui: { ...state.ui, panelOpen: true, canvas: null, panelTab: "runs", runId: a.run } };
    case "ui.panelMax":
      return {
        ...state,
        ui: { ...state.ui, panelMax: a.open, ...(a.open ? { panelOpen: true, canvas: null, ...(a.tab ? { panelTab: a.tab } : {}) } : {}) },
      };
    case "ui.draft":
      return { ...state, ui: { ...state.ui, draft: { bot: a.bot, text: a.text, n: (state.ui.draft?.n ?? 0) + 1 } } };
    case "ui.theme":
      return { ...state, ui: { ...state.ui, theme: a.theme } };
    case "ui.look":
      return { ...state, ui: { ...state.ui, look: { ...state.ui.look, ...a.look } } };
    case "ui.settings":
      // Opened over a page that has a way back of its own, the page is kept under the window (`under`), not replaced by where it
      // returns to: the window's close lands on the page, and the page stays mounted with the pages it had loaded.
      return { ...state, ui: { ...state.ui, view: "settings", back: backOf(state.ui),
        under: state.ui.view === "settings" ? state.ui.under : underOf(state.ui.view), settingsPage: a.page ?? state.ui.settingsPage } };
    case "ui.closeSettings":
      // The Settings window's own close (`keep`) returns to the page it covered. Every other caller (the shortcuts that leave a
      // page for the chat, a page's back arrow) goes back as before.
      if (a.keep && state.ui.view === "settings" && state.ui.under) {
        return { ...state, ui: { ...state.ui, view: state.ui.under, under: undefined } };
      }
      // Back to the menu page or the session the page was opened from (a session only while it is still open),
      // otherwise to the chat.
      return { ...state, ui: { ...state.ui, view: state.ui.back === "session" && !state.ui.session ? "chat" : state.ui.back, back: "chat" } };
    case "ui.restore": {
      const { session, runsFull, ...rest } = a.ui;
      // the snapshot's `runsFull` carries the maximised panel
      const max = runsFull && rest.panelOpen;
      return { ...state, ui: { ...state.ui, ...rest, panelMax: max, ...(session ? { view: "session" as const, session } : {}) } };
    }
    case "ui.session":
      return a.id
        ? { ...state, ui: { ...state.ui, view: "session", session: a.id } }
        : { ...state, ui: { ...state.ui, view: state.ui.view === "session" ? "chat" : state.ui.view, session: null } };
    case "ui.pin": {
      const rest = state.ui.pinned.filter((b) => b !== a.bot);
      return { ...state, ui: { ...state.ui, pinned: a.on ? [...rest, a.bot] : rest } };
    }
    case "ui.face": {
      // The team's looks are a new object each time, so every face that reads them draws again, and only then (src/ui/face.ts
      // lookIn); another team's stay the same objects. A team left with no look of its own is dropped.
      const { [a.team]: was = {}, ...others } = state.ui.faces;
      const { [a.bot]: _gone, ...rest } = was;
      const team = a.pick ? { ...rest, [a.bot]: a.pick } : rest;
      return { ...state, ui: { ...state.ui, faces: Object.keys(team).length ? { ...others, [a.team]: team } : others } };
    }
    case "ui.roster":
      return { ...state, ui: { ...state.ui, roster: a.roster } };
    case "ui.order":
      return { ...state, ui: { ...state.ui, pinned: a.pinned, roster: a.roster } };
    case "ui.focusAsk":
      return { ...state, ui: { ...state.ui, focusAsk: { bot: a.bot, id: a.id, seq: (state.ui.focusAsk?.seq ?? 0) + 1, ...(a.button ? { button: true } : {}) } } };
    case "ui.addMemberDraft":
      return {
        ...state,
        ui: {
          ...state.ui,
          view: "team",
          back: "chat",
          addMemberDraft: { template: a.template, shop: a.shop, seq: (state.ui.addMemberDraft?.seq ?? 0) + 1 },
        },
      };
    case "ui.addMemberDraft.clear":
      return state.ui.addMemberDraft === null ? state : { ...state, ui: { ...state.ui, addMemberDraft: null } };
    case "ui.pauseAsk":
      // Like a menu page, My team keeps no way back: it is a place of its own, and the window that asked for it is gone.
      return { ...state, ui: { ...state.ui, view: "team", back: "chat", pauseAsk: { shop: a.shop, seq: (state.ui.pauseAsk?.seq ?? 0) + 1 } } };
    case "ui.pauseAsk.clear":
      return state.ui.pauseAsk === null ? state : { ...state, ui: { ...state.ui, pauseAsk: null } };
    case "ui.memberOpen":
      // My team is a place of its own, as a menu page is (`ui.page`): the page the ask was made from is left.
      return { ...state, ui: { ...state.ui, view: "team", back: "chat", memberOpen: { shop: a.shop, bot: a.bot, seq: (state.ui.memberOpen?.seq ?? 0) + 1 } } };
    case "ui.memberOpen.clear":
      return state.ui.memberOpen === null ? state : { ...state, ui: { ...state.ui, memberOpen: null } };
    default:
      return undefined;
  }
}
