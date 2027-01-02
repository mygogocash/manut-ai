// Pick up where the person left off after manut restarts (an update, a quit and reopen, a crash): one snapshot
// under `manut.resume` in this computer's storage, with a version and a time. In the desktop app the SESSIONS list part of it is
// held by the app's process since item 218 (`coreSessions.ts`, `joinResume`), and the page's storage keeps the view alone. It holds the selected bot, and the
// session or Home when one of them filled the main column, the right panel, the Plans full view, the composers' unsent text (the open workspace's,
// and each other workspace's kept apart, item 361), and the SESSIONS list (agent,
// folder, account, view, the agent's own conversation id, whether it was running, and the last messages of its
// chat, which manut draws itself). These functions are pure; resumeBoot.ts reads, writes and applies them.
import { isCharacterId } from "@manut/character-agents";
import type { PanelTabId, Ui } from "../state/store";
import { continues, isAgentId, type AgentId } from "../sessions/agents";
import { isLinkId } from "../sessions/termLink";
import { parseEntries, type ReachEntry } from "../jobs/reachList";
import { cleanShellId } from "../sessions/term/settings";
import { isObj } from "../lib/guards";
import { isSafeKey } from "../lib/safeKey";
import { boundWords, cutDraft, isShopId, MAX_OTHER_DRAFTS } from "./draftCut";
import type { KeptBoxes } from "./drafts";
import { isPreparedThreadId } from "./durableThreads";
import { parseSavedRounds, type SavedRounds } from "../jobs/helperRestore";
import { isDaemonId } from "../sessions/term/daemon";
import { isWorkflowLevel, type WorkflowLevel } from "../workflows/level";

export const RESUME_KEY = "manut.resume";
export const RESUME_VERSION = 1;

const PANEL_TABS: readonly PanelTabId[] = ["details", "terminal", "schedule", "worktrees", "diff", "runs"];
/** Every session is kept, however many there are: a row left out of the snapshot would lose its history and
 *  files at the next boot. Only the newest this many keep their chat's last messages, which is what takes room. */
const MAX_CHATS = 20;
const MAX_MESSAGES = 40;
const MAX_TEXT = 4_000;
/** The most a waiting issue lane's message may be for the snapshot to keep it: the longest template Settings keeps (16 KiB) around one
 *  description (4 KiB), a title and a link is about 21,000 characters. A longer one (a template that repeats the description) is never
 *  cut, since the agent would then be sent less than the person's template says: that lane is not kept as waiting. */
export const MAX_QUEUED_FIRST = 24_000;
/** The most all the waiting issue lanes' messages may come to together. The snapshot is one write shared by every session, and a write the
 *  browser refuses for size leaves the older snapshot in place for all of them, so what the queue adds is bounded: about fifty lanes of the
 *  longest default message, or ten of the longest custom one. The lanes past it come back as the plain drafts they were before item 259. */
export const MAX_QUEUED_TOTAL = 240_000;
const MAX_QUEUED_PLACE = 9_999;
const SESSION_ID = /^s\d{1,9}$/;

let flusher: (() => void) | null = null;
/** The boot says how to write the snapshot at once, once it is live (`resumeBoot.ts`). */
export const onResumeFlush = (write: (() => void) | null): void => {
  flusher = write;
};
/** Write the snapshot now, ahead of its usual short delay. The queue of issue lanes calls it at the two moments a lane's wait ends, so a
 *  crash in that short delay neither starts a lane twice nor revives one the person closed (item 259). A write that fails is tried
 *  again by the next change, as every write is. */
export const flushResume = (): void => {
  try {
    flusher?.();
  } catch {
    /* the next change writes it */
  }
};

export interface SavedMsg {
  id: string;
  role: "user" | "assistant";
  text: string;
  ts: number;
}

/** An issue lane that was waiting for a place on this Mac when the app closed (item 259): the message its agent is sent first, the name the
 *  lane takes once it starts, and its place in the queue (0 starts first). The message was masked before it was queued. */
export interface SavedQueued {
  first: string;
  title: string;
  place: number;
}

export interface SavedSession {
  id: string;
  /** Its link id (`manut://terminal/<linkId>`); a session saved before links existed has none and gets one back. */
  linkId?: string;
  agent: AgentId;
  cwd: string;
  startedAt: number;
  view: "chat" | "terminal";
  /** Opened as `terminal` (the agent's own terminal, no chat); none = as its agent opens. */
  open?: "chat" | "terminal";
  /** Its program ran (or was starting) when manut closed. */
  running: boolean;
  /** Only a native kept-process event sets this marker; ordinary paused chats stay paused. */
  daemonKept?: boolean;
  /** A New session chat that never started: it comes back as a draft and is never started by the restart. */
  draft?: boolean;
  /** A draft that was an issue lane waiting for its place (item 259): it comes back waiting, in its place, and starts when one frees. */
  queued?: SavedQueued;
  /** An issue lane whose first turn was still running when the app closed, and which the terminal helper kept running (item 259): the
   *  restart that takes it up again holds the place it held, so the issues waiting behind it do not start over this Mac's limit. Only
   *  with `daemonKept`, and only on a row that ran or whose start failed partway (`failed`, item 259b): that row still carries the
   *  helper's flag, so its agent may still be working. */
  placeHeld?: true;
  /** The terminal helper's name for the program its terminal ran, when the helper kept it (item 153f): the next page load takes
   *  that program up again when the helper still has it, and does what a restart always did when it does not. */
  daemon?: string;
  /** Ended ones: how. */
  failed?: boolean;
  /** Its CLI could not continue its conversation: it also offers a new one (SessionRec `resumeFailed`). */
  resumeFailed?: boolean;
  /** Its conversation was used (SessionRec `used`). */
  used?: boolean;
  exitCode?: number | null;
  error?: string;
  /** The agent's own conversation id (Claude Code session, Codex thread). */
  agentSession?: string;
  /** A pending conversation copy. Never resume this id without the fork operation. */
  forkFrom?: string;
  /** The Settings › Accounts login it ran as. */
  account?: string;
  /** oh-my-hermes: the bot it ran on. */
  bot?: string;
  model?: string;
  /** Its name: the person's (Rename), the agent's own title, a summary of the first message (SessionRec). */
  title?: string;
  agentTitle?: string;
  modelTitle?: string;
  promptTitle?: string;
  /** The permission mode and reasoning effort the person picked: set again when it starts. */
  mode?: string;
  effort?: string;
  /** The chat's last messages, text only. */
  messages?: SavedMsg[];
  /** A Shell row's shell id (`shells_available`). */
  shell?: string;
  /** A chat's lane: its branch, the branch it was made from, and its own working folder (src/code/laneBranch.ts), so a lane
   *  that comes back works where it did, never in the developer's folder. */
  lane?: SavedLane;
  /** A lane a workflow started: the workflow's name (SessionRec `workflow`), so it keeps asking before every change. */
  workflow?: string;
  /** Item 273: its workflow's level (SessionRec `workflowLevel`). */
  workflowLevel?: WorkflowLevel;
  /** Helpers is on in the lane's box (SessionRec `helpers`, item 102e). */
  helpers?: true;
  /** The "Kit may reach" list under the chat's box (SessionRec `reach`, item 102k). */
  reach?: ReachEntry[];
  /** Continue with… (item 97, continueWith.ts): the link id of the chat this one continues, and of the chat that continues this
   *  one, each shown as a quiet line linking the other. */
  continuedFrom?: string;
  continuedIn?: string;
  /** A continued chat's model picked in Continue with: set as its agent starts, before the first message goes. */
  modelWant?: string;
  /** The job (Ask several agents, item 102a) whose one message started this lane. */
  job?: string;
  /** A helper lane's lead, job, round and place in it (SessionRec `helperOf`, item 102h). */
  helperOf?: { lead: string; job: string; round: string; index: number };
  /** A lead lane's helper rounds open when the app closed (item 102j-2, src/jobs/helperRestore.ts). */
  helperRounds?: SavedRounds;
}

interface SavedLane {
  name: string;
  base: string;
  /** Where its agent works, and the worktree that holds it: both, or neither (a lane made before lanes had folders). */
  dir?: string;
  worktree?: string;
  sparseError?: string;
}

export type SavedChatCharacters = Record<string, Record<string, string | null>>;

export interface ResumeSnap {
  v: typeof RESUME_VERSION;
  /** ms since epoch */
  at: number;
  bot: string | null;
  /** What filled the main column: the selected member's chat, a terminal session, or Home. */
  view: "chat" | "session" | "home";
  /** The chat of `bot`'s own that was open (`ui.thread`, item 383c4e) while `view` is `"chat"`. Absent in older
   *  snapshots and whenever a main chat, Home or a session was open. */
  thread?: string;
  session: string | null;
  panelOpen: boolean;
  panelTab: PanelTabId;
  runsFull: boolean;
  runId: string | null;
  /** Unsent composer text by chat key (a bot's name, or a session chat's `agent:<id>`). The members' are the open workspace's (`shop`);
   *  a coding chat's belongs to no workspace. */
  drafts: Record<string, string>;
  /** The chats among `drafts` whose draft was put back short of some of its words (item 324, drafts.ts `draftLeftOut`), so the box
   *  still says so after a restart. Absent in a snapshot written before it was kept, and then no draft says so. */
  leftOut?: string[];
  /** The words of files made by Attach as file that were in a chat's box unsent (drafts.ts `setUnsentWords`), by chat key: a restart
   *  puts them in front of that chat's draft, as leaving the chat does. Absent when there are none, and in older snapshots. */
  unsent?: Record<string, string>;
  /** The workspace that was open when this was written, which `drafts`, `leftOut` and `unsent` are the members' words of (item 361,
   *  draftScope.ts). Absent when no workspace was known (a runtime that lists none, or the list not read yet) and in a snapshot written
   *  before drafts knew their workspace: those words then belong to none, and the first workspace shown takes them. */
  shop?: string;
  /** What each of the other workspaces keeps in its boxes, by workspace id (drafts.ts `otherDrafts`), so a draft typed in a workspace that
   *  was not open when the app closed is there when it opens. At most `MAX_OTHER_DRAFTS` drafts. Absent when there are none, and in older
   *  snapshots. */
  others?: Record<string, KeptBoxes>;
  /** Selected custom character per own chat (`fold:<bot>:<thread>` -> characterId or null for default Manut), keyed by workspace id
   *  so reopening or restarting keeps that character (item 383m). Absent when empty and in older snapshots. */
  chatCharacters?: SavedChatCharacters;
  sessions: SavedSession[];
}

/** The chats in `v` (a list of keys) that have a draft in `drafts`: the mark that a draft came back short means nothing without it. */
const shortOf = (v: unknown, drafts: Record<string, string>): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((k): k is string => typeof k === "string" && Object.hasOwn(drafts, k)))] : [];
/** The drafts in `v` (chat key to text), each cut as the store cuts it (`cutDraft`), up to `room` of them. */
const draftsOf = (v: unknown, room = Infinity): Record<string, string> => {
  if (!isObj(v)) return {};
  const out: Record<string, string> = {};
  let n = 0;
  for (const [k, d] of Object.entries(v)) {
    if (n >= room) break;
    if (isSafeKey(k) && typeof d === "string" && d) {
      out[k] = cutDraft(d);
      n += 1;
    }
  }
  return out;
};
/** The unsent words in `v` (chat key to words) of the chats `keep` says are known, each bounded as the store bounds them (`boundWords`): no more of
 *  it can come back (drafts.ts `setUnsentWords`). At most `room` of them. */
const wordsOf = (v: unknown, keep: (k: string) => boolean, room = Infinity): Record<string, string> => {
  if (!isObj(v)) return {};
  const out: Record<string, string> = {};
  let n = 0;
  for (const [k, w] of Object.entries(v)) {
    if (n >= room) break;
    if (isSafeKey(k) && keep(k) && typeof w === "string" && w.trim()) {
      out[k] = boundWords(w);
      n += 1;
    }
  }
  return out;
};
/** `{ unsent }` when there are any, so a snapshot with none is as it was before they were kept. */
const withUnsent = (unsent: Record<string, string>) => (Object.keys(unsent).length ? { unsent } : {});
/** A workspace's id as the snapshot keeps it, or undefined when it cannot name one: the store's own check (`isShopId`: empty, past
 *  `MAX_SHOP_ID`, or holding the separator of a slot) and `__proto__`, which the store keeps safely and a snapshot leaves out. It is asked
 *  before a box is counted against the limits, so a box the store would refuse cannot use up what a workspace it keeps has. */
const shopIdOf = (v: unknown): string | undefined => (typeof v === "string" && isSafeKey(v) && isShopId(v) ? v : undefined);
/** What the other workspaces keep in their boxes, read from `v` (`others`): each workspace's id and chat keys checked, each draft cut as the
 *  store cuts it, a workspace with nothing left out, and no more than `MAX_OTHER_DRAFTS` drafts, and as many of their files' words, all told,
 *  in the order written (`otherDrafts` writes the newest first). So a snapshot that was changed to hold more cannot bring back more than the
 *  store keeps. Undefined when there is nothing. */
function othersOf(v: unknown): Record<string, KeptBoxes> | undefined {
  if (!isObj(v)) return undefined;
  const out: Record<string, KeptBoxes> = {};
  let drafts = 0;
  let words = 0;
  for (const [id, box] of Object.entries(v)) {
    const shop = shopIdOf(id);
    if (!shop || !isObj(box)) continue;
    const mine = draftsOf(box.drafts, MAX_OTHER_DRAFTS - drafts);
    const unsent = wordsOf(box.unsent, () => true, MAX_OTHER_DRAFTS - words);
    drafts += Object.keys(mine).length;
    words += Object.keys(unsent).length;
    if (!Object.keys(mine).length && !Object.keys(unsent).length) continue;
    const short = shortOf(box.leftOut, mine);
    out[shop] = { drafts: mine, ...(short.length ? { leftOut: short } : {}), ...withUnsent(unsent) };
  }
  return Object.keys(out).length ? out : undefined;
}
const str = (v: unknown, max = 4096): string | undefined => (typeof v === "string" && v && v.length <= max ? v : undefined);
const THREAD_REFUSED = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const MAX_CHAT_CHARACTER_SHOPS = 20;
const MAX_CHAT_CHARACTERS_PER_SHOP = 200;
/** A chat thread id kept in the snapshot, or undefined when empty, over-long, unsafe as an object key, or multi-line. */
const threadIdOf = (v: unknown): string | undefined =>
  typeof v === "string" && v.length > 0 && v.length <= 200 && isSafeKey(v) && !THREAD_REFUSED.test(v) ? v : undefined;
/** Whether `k` is a durable own-chat key (`fold:<bot>:<thread>`) safe for persistence in `chatCharacters`. */
const isDurableOwnChatKey = (k: string): boolean => {
  if (!isSafeKey(k) || !k.startsWith("fold:")) return false;
  const colon = k.indexOf(":", 5);
  if (colon <= 5 || colon >= k.length - 1) return false;
  const bot = k.slice(5, colon);
  const thread = k.slice(colon + 1);
  return isSafeKey(bot) && !bot.includes("\0") && !!threadIdOf(thread) && !isPreparedThreadId(thread);
};
/** Validated per-chat character bindings by workspace id, bounded and stripped of unlinked prepared ids and unsafe keys (item 383m). */
function chatCharactersOf(v: unknown): SavedChatCharacters | undefined {
  if (!isObj(v)) return undefined;
  const out: SavedChatCharacters = {};
  let shops = 0;
  for (const [rawShop, rawMap] of Object.entries(v)) {
    if (shops >= MAX_CHAT_CHARACTER_SHOPS) break;
    const shop = shopIdOf(rawShop);
    if (!shop || !isObj(rawMap)) continue;
    const entries: Record<string, string | null> = {};
    let count = 0;
    for (const [chatKey, charId] of Object.entries(rawMap)) {
      if (count >= MAX_CHAT_CHARACTERS_PER_SHOP) break;
      if (!isDurableOwnChatKey(chatKey)) continue;
      if (charId !== null && !isCharacterId(charId)) continue;
      entries[chatKey] = charId;
      count += 1;
    }
    if (count > 0) {
      out[shop] = entries;
      shops += 1;
    }
  }
  return Object.keys(out).length ? out : undefined;
}
/** Whether a draft key is an own-chat key (`fold:<bot>:<thread>`) belonging to a listed member in `bots`. */
const ownChatDraftFor = (k: string, bots: readonly string[]): boolean => {
  if (!k.startsWith("fold:")) return false;
  const colon = k.indexOf(":", 5);
  return colon > 5 && colon < k.length - 1 && bots.includes(k.slice(5, colon));
};
const cut = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s);
const withoutMessages = ({ messages: _, ...s }: SavedSession): SavedSession => s;

function parseMsg(v: unknown): SavedMsg | null {
  if (!isObj(v)) return null;
  const id = str(v.id, 200);
  if (!id || (v.role !== "user" && v.role !== "assistant") || typeof v.text !== "string" || typeof v.ts !== "number") return null;
  return { id, role: v.role, text: cut(v.text, MAX_TEXT), ts: v.ts };
}

const absolute = (p: string | undefined): p is string => !!p && (p.startsWith("/") || /^[A-Za-z]:[\\/]/.test(p));

function parseLane(v: unknown): SavedLane | null {
  if (!isObj(v)) return null;
  const name = str(v.name, 200);
  const base = str(v.base, 200);
  if (!name?.startsWith("kit/") || !base) return null;
  const dir = str(v.dir);
  const worktree = str(v.worktree);
  const sparseError = str(v.sparseError, 200);
  return absolute(dir) && absolute(worktree) ? { name, base, dir, worktree, ...(sparseError ? { sparseError } : {}) } : { name, base };
}

/** A helper lane's `helperOf` read back: its lead's session id, a job's id the shell takes, the round's id and its place, else null. */
function parseHelperOf(v: unknown): SavedSession["helperOf"] | null {
  if (!isObj(v)) return null;
  const lead = str(v.lead, 12);
  const job = str(v.job, 40);
  const round = str(v.round, 200);
  const index = v.index;
  if (!lead || !SESSION_ID.test(lead) || !job || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(job) || !round) return null;
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index > 99) return null;
  return { lead, job, round, index };
}

/** A waiting issue lane's wait read back, or null: the message must fit what `MAX_QUEUED_FIRST` keeps and the place be a whole number,
 *  else the lane comes back as the plain draft it was before item 259 rather than as a wait that would send something other than it said. */
function parseQueued(v: unknown): SavedQueued | null {
  if (!isObj(v)) return null;
  const first = str(v.first, MAX_QUEUED_FIRST);
  const title = str(v.title, 200);
  const place = v.place;
  if (!first?.trim() || !title || typeof place !== "number" || !Number.isInteger(place) || place < 0 || place > MAX_QUEUED_PLACE) return null;
  return { first, title, place };
}

function parseSession(v: unknown): SavedSession | null {
  if (!isObj(v)) return null;
  const id = str(v.id, 12);
  const cwd = str(v.cwd);
  if (!id || !SESSION_ID.test(id) || !isAgentId(v.agent) || !cwd || typeof v.startedAt !== "number") return null;
  const out: SavedSession = {
    id,
    agent: v.agent,
    cwd,
    startedAt: v.startedAt,
    view: v.view === "terminal" ? "terminal" : "chat",
    running: v.running === true,
    ...(v.daemonKept === true ? { daemonKept: true } : {}),
  };
  if (isLinkId(v.linkId)) out.linkId = v.linkId;
  // a name the helper could have made, only for a terminal that ran: anything else is left out, and the row is read as it always was
  if (isDaemonId(v.daemon) && v.running === true && v.view === "terminal") out.daemon = v.daemon;
  if (v.open === "chat" || v.open === "terminal") out.open = v.open;
  if (v.failed === true) out.failed = true;
  if (v.resumeFailed === true && v.running !== true) out.resumeFailed = true;
  // a place is held only by a lane that the helper kept and that ran, or whose start then failed partway (item 259b): a Resume clears
  // the pause before it asks the helper, so a helper that fails partway leaves the row failed, not running, with the helper's flag
  // still on it, and the agent it may still run is no less there for that. Anything else could never be taken up again (item 259)
  if (v.placeHeld === true && v.daemonKept === true && (v.running === true || v.failed === true)) out.placeHeld = true;
  if (v.used === true) out.used = true;
  if (v.draft === true) {
    out.draft = true;
    out.running = false;
    // only a draft can be waiting: a lane that has started is never put back into the queue (item 259)
    const queued = parseQueued(v.queued);
    if (queued) out.queued = queued;
  }
  if (typeof v.exitCode === "number" || v.exitCode === null) out.exitCode = v.exitCode;
  const error = str(v.error, MAX_TEXT);
  if (error) out.error = error;
  for (const k of ["agentSession", "forkFrom", "account", "bot", "model", "title", "modelTitle", "agentTitle", "promptTitle", "mode", "effort", "workflow", "continuedFrom", "continuedIn", "modelWant", "job"] as const) {
    const s = str(v[k], 200);
    if (s) out[k] = s;
  }
  // item 273: a workflow's lane's level, only one a workflow may name; anything else leaves it asking every time
  if (out.workflow && isWorkflowLevel(v.workflowLevel)) out.workflowLevel = v.workflowLevel;
  const shell = cleanShellId(v.shell);
  if (shell) out.shell = shell;
  const lane = parseLane(v.lane);
  if (lane) out.lane = lane;
  // only a lane with a folder of its own may have Helpers on (item 102e)
  if (v.helpers === true && lane?.dir) out.helpers = true;
  // a helper lane keeps what names its lead and its round (item 102h); one that cannot be read is an ordinary lane
  const helperOf = parseHelperOf(v.helperOf);
  if (helperOf && lane?.dir) out.helperOf = helperOf;
  // a lead lane's open helper rounds, each part checked; a lane that is itself a helper has none (item 102j-2)
  const helperRounds = lane?.dir && !out.helperOf ? parseSavedRounds(v.helperRounds) : null;
  if (helperRounds) out.helperRounds = helperRounds;
  // the chats the person listed under its box, each checked as it is read back; one that cannot be read is left out (item 102k)
  const reach = parseEntries(v.reach);
  if (reach.length) out.reach = reach;
  if (Array.isArray(v.messages)) {
    const msgs = v.messages.map(parseMsg).filter((m): m is SavedMsg => !!m).slice(-MAX_MESSAGES);
    if (msgs.length) out.messages = msgs;
  }
  return out;
}

/** The saved snapshot, or null when there is none, it is malformed, or it is from another version. */
export function parseResume(raw: string | null | undefined): ResumeSnap | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(v) || v.v !== RESUME_VERSION || typeof v.at !== "number" || !Number.isFinite(v.at)) return null;
  if (v.bot !== null && typeof v.bot !== "string") return null;
  if (!Array.isArray(v.sessions) || !isObj(v.drafts)) return null;
  const sessions: SavedSession[] = [];
  for (const s of v.sessions.map(parseSession)) if (s && !sessions.some((x) => x.id === s.id)) sessions.push(s);
  const drafts = draftsOf(v.drafts);
  const leftOut = shortOf(v.leftOut, drafts);
  const shop = shopIdOf(v.shop);
  const others = othersOf(v.others);
  const chatCharacters = chatCharactersOf(v.chatCharacters);
  // A snapshot whose sessions the core holds (item 218) names the session shown without listing it: the store reads the view from
  // here alone, and the core's list was saved with it in the same write.
  const inCore = v.sessionsIn === SESSIONS_IN_CORE && sessions.length === 0;
  const session = typeof v.session === "string" && (sessions.some((s) => s.id === v.session) || (inCore && SESSION_ID.test(v.session))) ? v.session : null;
  const bot = v.bot || null;
  const view = v.view === "session" && session ? "session" : v.view === "home" ? "home" : "chat";
  const thread = view === "chat" && bot ? threadIdOf(v.thread) : undefined;
  return {
    v: RESUME_VERSION,
    at: v.at,
    bot,
    view,
    ...(thread ? { thread } : {}),
    session,
    panelOpen: v.panelOpen === true,
    panelTab: PANEL_TABS.includes(v.panelTab as PanelTabId) ? (v.panelTab as PanelTabId) : "details",
    runsFull: v.runsFull === true,
    runId: typeof v.runId === "string" && v.runId ? v.runId : null,
    drafts,
    ...(leftOut.length ? { leftOut } : {}),
    ...withUnsent(wordsOf(v.unsent, () => true)),
    ...(shop ? { shop } : {}),
    ...(others ? { others } : {}),
    ...(chatCharacters ? { chatCharacters } : {}),
    sessions: sessions.map((s, n) => (n < MAX_CHATS ? s : withoutMessages(s))),
  };
}

/** The core's session list (item 218, `session_core/table.rs`) as `core_sessions` answers it. */
export interface CoreList {
  saved: boolean;
  at: number;
  list: unknown[];
}

/**
 * The snapshot to restore when the core holds the session list (item 218): the view from the page's own storage (`raw`), and the
 * sessions from the core, each read by the same `parseSession` as before. A snapshot that holds the list itself (one written
 * before item 218, or after a save to the core failed, which carries no `sessionsIn`) wins when it is as new as or newer than the core's
 * list or the core has none yet, which is how the list first moves there. With no view saved, the core's sessions come back
 * with an empty view.
 */
export function joinResume(raw: string | null | undefined, core: CoreList | null): ResumeSnap | null {
  const own = parseResume(raw);
  if (!core?.saved || !Number.isFinite(core.at) || !Array.isArray(core.list)) return own;
  let view: Record<string, unknown> = { v: RESUME_VERSION, at: core.at, bot: null, drafts: {} };
  if (own) {
    try {
      view = JSON.parse(raw!) as Record<string, unknown>;
    } catch {
      /* parseResume read it, so it parses */
    }
    if (view.sessionsIn !== SESSIONS_IN_CORE && own.at >= core.at) return own;
  }
  // the view joined with the core's list is checked against that list, as a snapshot that held its own always was
  const { sessionsIn: _, ...rest } = view;
  return parseResume(JSON.stringify({ ...rest, at: Math.max(own?.at ?? 0, core.at), sessions: core.list }));
}

/** Whether `raw` is a snapshot that leaves its sessions to the core (item 218): with the core unread it holds no list at all, which is
 *  not the same as an empty one. */
export function leavesListToCore(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    return (JSON.parse(raw) as { sessionsIn?: unknown } | null)?.sessionsIn === SESSIONS_IN_CORE;
  } catch {
    return false;
  }
}

/** What a snapshot whose sessions the core holds says in `sessionsIn` (item 218); its own `sessions` are then empty. */
export const SESSIONS_IN_CORE = "core";

/** The snapshot as the page's storage keeps it once the core holds the list: the view alone (item 218). */
export const viewOnly = (snap: ResumeSnap): ResumeSnap & { sessionsIn: typeof SESSIONS_IN_CORE } => ({ ...snap, sessions: [], sessionsIn: SESSIONS_IN_CORE });

/** What the store restores once the bot list is known: a bot that is gone takes its panel, Plans view and
 *  draft with it (the app then opens the first bot as on a fresh start). */
export function forBots(snap: ResumeSnap, bots: readonly string[]): ResumeSnap {
  const known = !!snap.bot && bots.includes(snap.bot);
  const sessionKeys = new Set(snap.sessions.map((s) => `agent:${s.id}`));
  const listed = (k: string) => bots.includes(k) || ownChatDraftFor(k, bots) || sessionKeys.has(k);
  const drafts = Object.fromEntries(Object.entries(snap.drafts).filter(([k]) => listed(k)));
  const { leftOut: _, unsent: __, thread: savedThread, ...rest } = snap;
  const short = shortOf(snap.leftOut, drafts);
  const kept = { ...rest, drafts, ...(short.length ? { leftOut: short } : {}), ...withUnsent(wordsOf(snap.unsent, listed)) };
  return known
    ? { ...kept, ...(savedThread ? { thread: savedThread } : {}) }
    : { ...kept, bot: null, panelOpen: false, runsFull: false, runId: null };
}

/** What the snapshot is built from (resumeBoot.ts reads the app store, SESSIONS and the drafts). */
export interface ResumeInput {
  bot: string | null;
  bots: readonly string[];
  view: Ui["view"];
  thread?: string | null;
  session: string | null;
  panelOpen: boolean;
  panelTab: PanelTabId;
  runsFull: boolean;
  runId: string | null;
  drafts: Record<string, string>;
  /** The chats whose draft was put back short (drafts.ts `leftOutKeys`). */
  leftOut?: readonly string[];
  /** The words of files made by Attach as file, unsent, by chat key (drafts.ts `allUnsentWords`). */
  unsent?: Record<string, string>;
  /** The workspace the members' drafts above are the open ones of (draftScope.ts `draftShop`); none when no workspace is known. */
  shop?: string;
  /** What the other workspaces keep in their boxes (drafts.ts `otherDrafts`). The open workspace's members are the only ones whose team is
   *  known, so these are kept as they are, and a member that has left is left out when that workspace is open and the snapshot is built. */
  others?: Record<string, KeptBoxes>;
  /** Selected character per own chat by workspace id (`characters.ts` `exportAllChatCharacters`), canonicalized to durable thread ids. */
  chatCharacters?: SavedChatCharacters;
  sessions: Omit<SavedSession, "messages">[];
  /** A session chat's messages by session id. */
  messages: (id: string) => SavedMsg[] | undefined;
}

export function buildResume(i: ResumeInput, now: number): ResumeSnap {
  const sessions: SavedSession[] = i.sessions.map((s, n) => {
    if (n >= MAX_CHATS) return { ...s };
    const msgs = i
      .messages(s.id)
      ?.filter((m) => m.text)
      .slice(-MAX_MESSAGES)
      .map((m) => ({ id: m.id, role: m.role, text: cut(m.text, MAX_TEXT), ts: m.ts }));
    return msgs?.length ? { ...s, messages: msgs } : { ...s };
  });
  const ids = new Set(sessions.map((s) => s.id));
  const session = i.view === "session" && i.session && ids.has(i.session) ? i.session : null;
  const keep = (k: string) => i.bots.includes(k) || ownChatDraftFor(k, i.bots) || (k.startsWith("agent:") && ids.has(k.slice(6)));
  const drafts = Object.fromEntries(Object.entries(i.drafts).filter(([k, d]) => d && keep(k)).map(([k, d]) => [k, cutDraft(d)]));
  const leftOut = shortOf(i.leftOut, drafts);
  const shop = shopIdOf(i.shop);
  const others = othersOf(i.others);
  const chatCharacters = chatCharactersOf(i.chatCharacters);
  // Settings and the other menu pages are places you pass through: a restart opens the chat (or session) behind
  // them. Home is where the app starts, so a restart that left it open comes back to it.
  const view = session ? "session" : i.view === "home" ? "home" : "chat";
  const thread = view === "chat" && i.bot ? threadIdOf(i.thread) : undefined;
  return {
    v: RESUME_VERSION,
    at: now,
    bot: i.bot,
    view,
    ...(thread ? { thread } : {}),
    session,
    panelOpen: i.panelOpen,
    panelTab: i.panelTab,
    runsFull: i.runsFull,
    runId: i.runId,
    drafts,
    ...(leftOut.length ? { leftOut } : {}),
    ...withUnsent(wordsOf(i.unsent, keep)),
    ...(shop ? { shop } : {}),
    ...(others ? { others } : {}),
    ...(chatCharacters ? { chatCharacters } : {}),
    sessions,
  };
}

/** Chats whose agent continues a conversation (Claude Code, Codex, OmO: `CONTINUES`; a generic ACP agent whose row
 *  says so) continue it by themselves after a restart; anything else waits for Resume. The caller checks the agent
 *  runs as a chat on this machine. */
export const continuesItself = (s: Pick<SavedSession, "agent" | "view" | "agentSession" | "forkFrom">): boolean =>
  continues(s.agent) && !!(s.agentSession || s.forkFrom);
