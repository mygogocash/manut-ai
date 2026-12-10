// The second window's own reading of the core (items 221b and 221c): it subscribes to the journal for the one session its lane is, reads
// one page of what came before this run of the app, folds it all with the same fold main's restore uses (`sessions/journalFold.ts`, the
// store's reducer on a chat of its own), and turns the rows into the view's words, and this run's asks into cards, with the same functions
// main's projection uses (`laneWords.ts`, `askRows.ts`). So while main's page reloads, and main's snapshot is not answering, the window
// still shows the conversation as it goes on, and an ask in it can be answered.
//
// It does three things, each only through the core's one path for it and bound to the session and the display the window was shown the
// lane under: it answers an ask (`core_lane_answer`, which goes where main's `core_answer` goes), bound to the ask's generation as this fold
// drew it, so a press on an ask the agent replaced, or one already settled elsewhere, is refused there and said here; and since item 221d it
// sends a message and stops a turn (`core_lane_send`, `core_lane_stop`). Since item 221e a send is held in the core for main's page, which
// sends it through its own send (so the notes, the title and a coding session's snapshot are main's), and a Stop names the turn this fold
// shows running, which the core stops only if it still runs. A send names a command id the core records before it holds the message, and a
// lost answer is said as unconfirmed and never sent again by itself. An ask the core decided, from any surface, reads settled once the
// core's `ask.decided` line comes, a question with the words it was answered with. The fold runs
// any surface, reads settled once the core's `ask.decided` line comes. The fold runs
// no dial, watcher, title or notification, so an entry heard twice, or a turn's end replayed in a catch-up, changes no more than what is
// drawn (rule 3).
import { Channel, invoke } from "@tauri-apps/api/core";
import type { ApprovalChoice } from "../lib/protocol";
import { answersSummary, asClarifyAnswers, isCoreRow } from "../state/helpers";
import { foldJournalItems } from "../sessions/journalFold";
import type { Delivered, Entry, Hello, Read, Subscribed } from "../sessions/journalProtocol.gen";
import type { ApprovalItem, ChatItem, ClarifyItem } from "../state/types";
import { approvalWords, askRow, clarifyWords, questionRow, type AskStamper } from "./askRows";
import { clip, wellFormed, wordRow } from "./laneWords";
import { byteLength, LIMITS, type ViewItem } from "./protocol";
import { OWN_WORDS, questionAnswer } from "./questionParts";
import { t } from "../i18n";
import { MASK } from "../lib/secrets";

/** The most entries the window keeps of its session: the core sends at most this many in one catch-up (`WINDOW_CATCH_UP` in
 *  `session_core/journal.rs`), and past it, live, the oldest goes and the view says it shows only the latest part. */
export const FEED_ENTRIES = 2_000;
/** How many times the window asks the core before it says it cannot read it, and how long it waits between. A window opened a moment
 *  before the shell registered it is refused at first, and the next try is answered. */
export const START_TRIES = 5;
export const RETRY_MS = 1_000;
/** Pages of the journal from before this run that the window reads: one, of at most `journal::READ_MAX` bytes. Older than that, the window
 *  says the main window shows it (item 221c). */
export const OLDER_PAGES = 1;

/** What the core answered a press with (`session_core/agent_asks.rs`, `Receipt`). */
export type CoreReceipt =
  | { readonly status: "accepted" }
  | { readonly status: "refused"; readonly code: string; readonly decided_by?: string; readonly option?: string }
  | { readonly status: "undelivered"; readonly why: string };

/** What the core answered a window's send or stop with (`session_core/lane_commands.rs`, `LaneReceipt`): since item 221e a send is `held` for
 *  main's page, which sends it through its own send. */
export type LaneReceipt = { readonly status: "held" } | { readonly status: "stopped" } | { readonly status: "refused"; readonly code: string };

/** What became of a send through the core, as the window says it: `held` (item 221e: it waits for main's page, which sends it, and the
 *  window lists it, `heldSends.ts`); `full` (the lane holds as many as it may, and nothing was held); `not_sent` (refused, nothing held);
 *  `unconfirmed` (it went and no answer came back, so it may be held, and it is never sent again by itself); and `unavailable` (the window
 *  could not ask: the feed has ended, or it has no display to name). */
export type CoreSendOutcome = "held" | "full" | "not_sent" | "unconfirmed" | "unavailable";
/** What became of a Stop through the core: `stopped`; `nothing_to_stop` (no turn ran, and nothing was done); `ended` (item 221e: the turn
 *  the window was shown has ended and another runs, which is not stopped); `not_stopped` (refused); `unconfirmed`; `unavailable`. */
export type CoreStopOutcome = "stopped" | "nothing_to_stop" | "ended" | "not_stopped" | "unconfirmed" | "unavailable";

/** Where one message the window held for main is (`session_core/lane_held.rs`, `HeldView`), with its words while the window may take them
 *  back. */
export interface HeldView {
  readonly command_id: string;
  readonly state: "held" | "going" | "not_sent" | "unconfirmed" | "cancelled" | "with_main" | "expired";
  readonly text?: string;
}

/** One press as the core reads it (`agent_asks::Answer`). Who decided is the shell's to say, not the page's. */
export interface CoreAnswer {
  readonly command_id: string;
  readonly request_id: string;
  readonly option: string;
  readonly answer?: string;
  readonly seen_revision: 1;
  readonly ask_gen: number;
  readonly by: "local:owner";
}

/** What a window may ask of the core: its two reads and the older pages of its session, and an answer to one of that session's asks. The
 *  shell narrows each to the lane the window shows (`CORE_WINDOW_COMMANDS` in `windows.rs`). */
export interface CoreReader {
  hello(): Promise<Hello>;
  subscribe(page: number, after: number, started: string, onEvent: (d: Delivered) => void): Promise<Subscribed>;
  read(session: string, before: number | undefined): Promise<Read>;
  answer(session: string, display: number, command: CoreAnswer): Promise<CoreReceipt>;
  /** A message to the lane, held for main's page (items 221d and 221e, `core_lane_send`), and a Stop of the turn the window names
   *  (`core_lane_stop`). */
  send(session: string, display: number, commandId: string, text: string): Promise<LaneReceipt>;
  stop(session: string, display: number, turn: number): Promise<LaneReceipt>;
  /** Where the window's held messages are, and taking one back before main took it (item 221e, `core_lane_held`, `core_lane_unsend`). */
  held(session: string, display: number): Promise<HeldView[]>;
  unsend(session: string, display: number, commandId: string): Promise<HeldView | null>;
}

export const shellCore: CoreReader = {
  hello: () => invoke<Hello>("core_hello"),
  subscribe(page, after, started, onEvent) {
    const channel = new Channel<Delivered>();
    channel.onmessage = onEvent;
    return invoke<Subscribed>("core_subscribe", { page, after, started, onEvent: channel });
  },
  read: (session, before) => invoke<Read>("journal_read", { session, ...(before === undefined ? {} : { before }) }),
  answer: (session, display, command) => invoke<CoreReceipt>("core_lane_answer", { session, display, command }),
  send: (session, display, commandId, text) => invoke<LaneReceipt>("core_lane_send", { session, display, commandId, text }),
  stop: (session, display, turn) => invoke<LaneReceipt>("core_lane_stop", { session, display, turn }),
  held: (session, display) => invoke<HeldView[]>("core_lane_held", { session, display }),
  unsend: (session, display, commandId) => invoke<HeldView | null>("core_lane_unsend", { session, display, commandId }),
};

/** The shell's words when a window names a lane it does not show, or no longer shows (`NOT_SHOWN` in `lib.rs`): nothing was decided. */
export const NOT_SHOWN = "this window does not show that lane";
/** The shell's words when the lane's session has no running chat: its asks are gone with it. */
const NO_SESSION = "no such session";

/** What the window says under an ask it answered through the core, by what the core said. `elsewhere`, `gone` and `undelivered` close
 *  the card: it was decided by someone else, it is over, or it was decided and never reached the agent. `not_taken` (nothing changed)
 *  and `unconfirmed` (the answer went and no reply came back) leave its buttons, since the core decides an ask once whatever is sent. */
export type CoreAskNote = "elsewhere" | "gone" | "undelivered" | "not_taken" | "unconfirmed";
export const CLOSING_NOTES: ReadonlySet<CoreAskNote> = new Set(["elsewhere", "gone", "undelivered"]);

/** Where an answer is: going, or what became of it. Keyed by `askKey`, so an ask the agent opened again under the same request id starts
 *  with nothing. */
export interface CoreAskState {
  readonly answering: readonly string[];
  readonly notes: Readonly<Record<string, CoreAskNote>>;
}

/** What the feed holds: `reading` until the core answered, `live` after, `failed` once every try was refused. `rows` is the newest
 *  `LIMITS.items` rows of words and cards. `cut` says entries between the first row and the last are missing (a limit was hit, or the
 *  core's sequence has a gap); `older` says what came before the first row: nothing (`none`), or more than this window read, which the
 *  main window shows (`in_main`). `asks` are the ask cards this window can answer, by item id. */
export interface FeedState {
  readonly status: "reading" | "live" | "failed";
  readonly rows: readonly ViewItem[];
  readonly cut: boolean;
  readonly older: "none" | "in_main";
  readonly asks: ReadonlySet<string>;
  readonly answers: CoreAskState;
}

export interface CoreFeed {
  getSnapshot(): FeedState;
  subscribe(listener: () => void): () => void;
  /** Answers ask `itemId` as this feed drew it with choice `choiceId` (and, for a question's own-words option, `text`), through the core.
   *  One at a time for each ask; nothing is sent again by itself. */
  answer(itemId: string, choiceId: string, text?: string): Promise<CoreAskNote | "accepted" | "unavailable">;
  /** Sends `text` to the lane through the core (item 221d), under a command id of its own for this one press, which the core records
   *  before it holds the message for main's page (item 221e), so the call is acted on once. Nothing is sent again by itself; a press again
   *  is a new send with a new id. */
  send(text: string): Promise<CoreSendOutcome>;
  /** Stops the turn this feed shows running, by the number the core gave it (item 221e). A turn already over is not stopped, nor is the
   *  turn after it, and said so. */
  stopTurn(): Promise<CoreStopOutcome>;
  /** The core's reads of the messages this window held for main, and the taking back of one, bound to the lane and the display this feed
   *  names (item 221e, `heldSends.ts`). Null with no display to name. */
  heldReader(): { held(): Promise<HeldView[]>; unsend(commandId: string): Promise<HeldView | null> } | null;
  /** Ends the feed: nothing it was waiting for, and nothing the core still sends on its channel, changes it after this. */
  stop(): void;
}

const NO_ASKS: ReadonlySet<string> = Object.freeze(new Set<string>());
const NO_ANSWERS: CoreAskState = Object.freeze({ answering: Object.freeze([]), notes: Object.freeze({}) });
const READING: FeedState = Object.freeze({ status: "reading", rows: Object.freeze([]), cut: false, older: "none", asks: NO_ASKS, answers: NO_ANSWERS });

export interface FeedOptions {
  readonly retryMs?: number;
  /** When to tell listeners that entries came, once for a burst; a test tells them at once. */
  readonly later?: (tell: () => void) => void;
  /** The display generation the shell showed this window the lane under; an answer names it, and the shell refuses it once it changed. */
  readonly display?: number;
  /** A command id for one press. */
  readonly commandId?: () => string;
}

type Ask = ApprovalItem | ClarifyItem;
/** What this window's own answers chose, by `askKey`: an approval's choice or a question's answer. */
type Decided = Map<string, { readonly choice?: ApprovalChoice; readonly answer?: string }>;

/** The key of one ask's answer state: its item and the generation the core stamped on it. */
export const askKey = (itemId: string, askGen: number): string => `${itemId}:${askGen}`;
/** The key of one decision the core journalled: the ask's request id and generation, which the core's line names. */
const coreKey = (requestId: string, askGen: number): string => `${askGen}:${requestId}`;

/** What the core's `ask.decided` line says of one decision: the option, and a question's answer words (item 221e), which are the person's
 *  own words in their own chat, as main's card shows them. */
interface ByCore {
  readonly option: string;
  readonly answer?: string;
}

/** An ask as it reads once the core decided it: an approval settled with that choice, a question answered with the words it was answered
 *  with. A line from before item 221e keeps no words, and the answer then reads as shown in main. Null for an approval decided with a
 *  choice it does not offer, which is then words only. */
function settledByCore(item: Ask, core: ByCore): Ask | null {
  if (item.kind === "clarify") return { ...item, answer: core.answer ?? t("second.answerInMain") };
  return item.choices.includes(core.option as ApprovalChoice) ? { ...item, resolved: core.option as ApprovalChoice } : null;
}

/** A question's answer as a decision line carries it: its words; for a structured answer (several questions in one ask, item 221f), the
 *  words main's card reads once it is answered, "2 of 3" (`answersSummary`), which hold none of the answers' own text; anything else, nothing
 *  the window can draw. */
export function answerWords(v: unknown): string | undefined {
  if (typeof v === "string") return v;
  const answers = asClarifyAnswers(v);
  return answers ? answersSummary(answers) : undefined;
}

/** The turn the window is shown running (item 221e): the number the core stamped on this run's newest `turn.start`, when no `turn.end` of it
 *  or the chat's exit came after. Null when no turn is shown running. */
export function runningTurn(entries: readonly Entry[]): number | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const ev = entries[i]!.event as { event?: unknown; turn?: unknown } | null;
    if (ev?.event === "turn.start") return typeof ev.turn === "number" ? ev.turn : null;
    if (ev?.event === "turn.end" || ev?.event === "exit") return null;
  }
  return null;
}

// How the window stamps the cards it draws from the core. The stamp names the generation the core gave the ask, which an answer sends back;
// there is no receipt of main's behind it, since main is not part of this answer. Nothing is "pending": a press on its way is the feed's.
const STAMP: AskStamper = {
  live: (item) => ({ renderReceipt: `core-${item.ask_gen ?? 0}`, presentationVersion: item.ask_gen ?? 0 }),
  settled: (item) => ({ renderReceipt: "settled", presentationVersion: item.ask_gen ?? 0 }),
  pending: () => false,
  questions: true,
  // the journal masks as prose, so a command or a choice it changed is not offered as a button (askRows.ts)
  journalMasked: true,
};

/** An ask the window cannot draw as a card, as words: whole when they fit a row, else cut with a mark. It has no buttons, so nothing is
 *  answered from words that were cut. */
function askWordsRow(item: Ask): ViewItem | null {
  const text = wellFormed(item.kind === "approval" ? approvalWords(item) : clarifyWords(item));
  return text && item.id && byteLength(item.id) <= LIMITS.idBytes ? { kind: "text", itemId: item.id, text: clip(text, LIMITS.textBytes) } : null;
}

/** The rows the window draws from the fold's `items`, oldest first, at most `LIMITS.items`, the newest; and the asks among them it can
 *  answer. An ask with no generation from the core (an event no core stamped) is words only, since an answer could not name it. Another
 *  shop's ask is no part of a lane's view, as in main's projection. */
export function coreRows(items: readonly ChatItem[], decided: Decided = new Map(), byCore: ReadonlyMap<string, ByCore> = new Map()): { rows: ViewItem[]; asks: Map<string, Ask>; truncated: boolean } {
  const rows: ViewItem[] = [];
  const asks = new Map<string, Ask>();
  for (const found of items) {
    if (found.kind === "approval" || found.kind === "clarify") {
      if (found.kind === "approval" && found.shop) continue;
      const stamped = typeof found.ask_gen === "number";
      // an ask this window answered reads as main's card reads once its answer was taken: settled, with what was chosen
      const mine = stamped ? decided.get(askKey(found.id, found.ask_gen!)) : undefined;
      // an ask the core decided, whoever decided it (main, a phone, this window before it was loaded again), reads settled too (item 221d)
      const core = stamped && !mine ? byCore.get(coreKey(found.request_id, found.ask_gen!)) : undefined;
      const item: Ask | null = mine
        ? found.kind === "approval"
          ? { ...found, ...(mine.choice ? { resolved: mine.choice } : {}) }
          : { ...found, answer: mine.answer ?? "" }
        : core === undefined
          ? found
          : settledByCore(found, core);
      if (!item) {
        // decided with an option this card does not offer: no card and no buttons, only its words
        const words = askWordsRow(found);
        if (words) rows.push(words);
        continue;
      }
      // The journal keeps what the agent's adapter sent, and a shape the card's words cannot read (a missing title) is refused as a
      // card and as words: nothing is drawn for it here, and nothing answers it, while the rest of the conversation is still drawn.
      try {
        const card = stamped ? (item.kind === "approval" ? askRow(item, null, items, STAMP) : questionRow(item, null, items, STAMP)) : null;
        const row = card ?? askWordsRow(item);
        if (card && card.kind === "ask" && card.state === "open") asks.set(item.id, item);
        if (row) rows.push(row);
      } catch {
        // an ask this window cannot read is no card of it
      }
      continue;
    }
    const row = wordRow(found);
    if (row) rows.push(row);
  }
  // `truncated`: the newest rows are all that are kept, so the older ones went to main's view alone and the feed must say so
  return { rows: rows.slice(-LIMITS.items), asks, truncated: rows.length > LIMITS.items };
}

/** The rows the window draws from `entries` of one session, oldest first: at most `LIMITS.items`, the newest. Asks are folded from position
 *  `asksFrom` on (this run's entries), as `foldJournalItems` says. */
export function rowsOf(entries: readonly Entry[], asksFrom: number = Infinity): ViewItem[] {
  return coreRows(foldJournalItems(entries, asksFrom)).rows;
}

let made = 0;
const newCommandId = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? `window-${c.randomUUID()}` : `window-${Date.now()}-${++made}`;
};

const words = (e: unknown): string => (typeof e === "string" ? e : e instanceof Error ? e.message : "");

/** What the window says of a receipt that was not `accepted`. */
export function noteOf(r: Exclude<CoreReceipt, { status: "accepted" }>): CoreAskNote {
  if (r.status === "undelivered") return "undelivered";
  if (r.code === "already_decided") return "elsewhere";
  if (r.code === "superseded" || r.code === "not_found" || r.code === "expired") return "gone";
  return "not_taken";
}

export function createCoreFeed(session: string, reader: CoreReader = shellCore, options: FeedOptions = {}): CoreFeed {
  const retryMs = options.retryMs ?? RETRY_MS;
  const later = options.later ?? queueMicrotask;
  const display = options.display;
  const commandId = options.commandId ?? newCommandId;
  let state = READING;
  let status: FeedState["status"] = "reading";
  // this run's entries, as the subscription delivered them, and the page of older ones read once for this run
  let entries: Entry[] = [];
  let older: Entry[] = [];
  let olderMore = false;
  // whether the older page was read for this run (or could not be): read once per run
  let olderAsked = false;
  // the newest cursor folded, of run `started`: an entry at or before it was had already and is passed over
  let last = 0;
  let started: string | null = null;
  // a limit dropped entries, or the core said it could not send them all
  let dropped = false;
  let missing = false;
  let asks = new Map<string, Ask>();
  let answers: CoreAskState = NO_ANSWERS;
  // What this window answered and the core accepted, by `askKey`: the card is drawn settled with it, as main's card is once its answer
  // was taken, since the journal keeps no line of a decision and the ask would otherwise read open until its turn moved on.
  const decided: Decided = new Map();
  // Entries came since the rows were last folded. The fold runs when the rows are read, and the lane reads them only while main's
  // snapshot is not answering, so a window whose main answers folds nothing (a fold of a long session takes milliseconds).
  let dirty = false;
  // Each start, and the stop, takes the next generation; whatever answers for an older one is dropped (rule 1).
  let generation = 0;
  let stopped = false;
  let telling = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<() => void>();

  const tell = () => {
    for (const fn of [...listeners]) fn();
  };
  const changed = (mine: number) => {
    if (telling) return;
    telling = true;
    later(() => {
      telling = false;
      if (mine === generation) tell();
    });
  };
  const heard = (mine: number) => (d: Delivered) => {
    // a late entry of a subscription this feed has left, another session's (which the shell never sends), or one had already
    if (mine !== generation || d.session !== session || d.cursor <= last) return;
    last = d.cursor;
    entries.push({ cursor: d.cursor, session: d.session, seq: d.seq, at: d.at, event: d.event });
    if (entries.length > FEED_ENTRIES) {
      entries = entries.slice(-FEED_ENTRIES);
      dropped = true;
    }
    dirty = true;
    changed(mine);
  };
  // One page of what the journal holds before this run's first entry, read once for each run. A read that fails is said as more that
  // main shows, never as nothing (rule 2).
  const readOlder = async (mine: number) => {
    olderAsked = true;
    try {
      const page = await reader.read(session, entries[0]?.seq);
      if (mine !== generation) return;
      older = page.entries.filter((e) => e.session === session);
      olderMore = page.more;
    } catch {
      if (mine !== generation) return;
      older = [];
      olderMore = true;
    }
    dirty = true;
    tell();
  };
  const start = async (tries: number) => {
    const mine = ++generation;
    try {
      const hello = await reader.hello();
      if (mine !== generation) return;
      // another run of the app's process numbers its cursors anew: what this feed held is folded again from that run's catch-up
      if (started !== null && hello.started !== started) {
        entries = [];
        older = [];
        olderMore = false;
        olderAsked = false;
        last = 0;
        dropped = false;
        missing = false;
        dirty = true;
      }
      started = hello.started;
      const sub = await reader.subscribe(hello.page, last, hello.started, heard(mine));
      if (mine !== generation) return;
      if (sub.missing.includes(session)) missing = true;
      status = "live";
      dirty = true;
      tell();
      if (!olderAsked) void readOlder(mine);
    } catch {
      if (mine !== generation) return;
      if (tries + 1 >= START_TRIES) {
        status = "failed";
        dirty = true;
        tell();
        return;
      }
      timer = setTimeout(() => {
        timer = null;
        if (mine === generation) void start(tries + 1);
      }, retryMs);
    }
  };
  void start(0);

  const setAnswers = (next: CoreAskState) => {
    answers = next;
    dirty = true;
    tell();
  };

  const fold = (): FeedState => {
    // the older page holds only what is before this run's first entry; one it shares is this run's (the subscription's)
    const first = entries[0]?.seq ?? Infinity;
    const before = older.filter((e) => e.seq < first);
    let all = [...before, ...entries];
    // past the limit the oldest go, which is older history that main shows; entries of this run that went are a part cut out (`dropped`)
    let trimmed = false;
    if (all.length > FEED_ENTRIES) {
      all = all.slice(-FEED_ENTRIES);
      trimmed = true;
    }
    const asksFrom = Math.max(0, all.length - entries.length);
    // a gap in the core's sequence between two entries the window holds is a part it was not sent, never silence
    const gap = all.some((e, i) => i > 0 && e.seq !== all[i - 1]!.seq + 1);
    // the core could not send all of this run, and the older page did not reach back to where this run's entries begin
    const unfilled = missing && (before.length === 0 || before[before.length - 1]!.seq + 1 !== entries[0]?.seq);
    const items = foldJournalItems(all, asksFrom);
    // a decision whose ask left the fold is forgotten, so the map is bounded by the asks this feed draws
    const held = new Set(items.flatMap((i) => (i.kind === "approval" || i.kind === "clarify" ? [askKey(i.id, i.ask_gen ?? 0)] : [])));
    for (const key of [...decided.keys()]) if (!held.has(key)) decided.delete(key);
    // what the core decided of this run's asks (item 221d): one `ask.decided` line for each decision, kept before the answer went
    const byCore = new Map<string, ByCore>();
    for (const e of all.slice(asksFrom)) {
      const ev = e.event as { event?: unknown; request_id?: unknown; ask_gen?: unknown; option?: unknown; answer?: unknown } | null;
      if (ev?.event !== "ask.decided" || typeof ev.request_id !== "string" || typeof ev.ask_gen !== "number" || typeof ev.option !== "string") continue;
      // and since item 221e a question's words, which the window draws as main's card does
      const words = answerWords(ev.answer);
      byCore.set(coreKey(ev.request_id, ev.ask_gen), words === undefined ? { option: ev.option } : { option: ev.option, answer: words });
    }
    const built = coreRows(items, decided, byCore);
    asks = built.asks;
    const reachesStart = (all[0]?.seq ?? 1) <= 1;
    return {
      status,
      rows: built.rows,
      cut: dropped || gap || (unfilled && entries.length > 0),
      older: olderAsked && !olderMore && reachesStart && !trimmed && !dropped && !built.truncated ? "none" : "in_main",
      asks: new Set(asks.keys()),
      answers,
    };
  };

  return {
    getSnapshot() {
      if (dirty) {
        dirty = false;
        // a feed that could not read the core keeps the rows it had read before, never an empty list in their place (rule 2)
        state = status === "failed" ? { ...state, status, answers } : fold();
      }
      return state;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async answer(itemId, choiceId, text = "") {
      // the ask as this feed last drew it: the one the person was shown, with the generation the core gave it
      if (dirty) this.getSnapshot();
      const ask = asks.get(itemId);
      if (stopped || display === undefined || !ask || typeof ask.ask_gen !== "number") return "unavailable";
      const askGen = ask.ask_gen;
      const key = askKey(itemId, askGen);
      // one answer at a time for each ask: a second press while one is going is no second answer (rule 3)
      if (answers.answering.includes(key)) return "unavailable";
      let option: string;
      let answer: string | undefined;
      if (ask.kind === "approval") {
        if (!ask.choices.includes(choiceId as ApprovalChoice)) return "unavailable";
        option = choiceId;
      } else {
        const said = questionAnswer(ask, choiceId, text);
        // a choice the journal masked is not the agent's own choice: the card leaves it out, and a press on it is refused here too
        if (said === null || (choiceId !== OWN_WORDS && said.includes(MASK))) return "unavailable";
        option = "answer";
        answer = said;
      }
      const { [key]: _gone, ...rest } = answers.notes;
      setAnswers({ answering: [...answers.answering, key], notes: rest });
      const command: CoreAnswer = { command_id: commandId(), request_id: ask.request_id, option, ...(answer === undefined ? {} : { answer }), seen_revision: 1, ask_gen: askGen, by: "local:owner" };
      let result: CoreAskNote | "accepted";
      try {
        const receipt = await reader.answer(session, display, command);
        result = receipt.status === "accepted" ? "accepted" : noteOf(receipt);
      } catch (e) {
        // the shell refused before the core read it: the window no longer shows the lane, or its chat has ended. Anything else went and
        // no reply came back, so it may have been decided: it is said so, and never sent again by itself (rule 7)
        const said = words(e);
        result = said === NOT_SHOWN ? "not_taken" : said === NO_SESSION ? "gone" : "unconfirmed";
      }
      // a feed stopped meanwhile (the page went) changes nothing (rule 1)
      if (stopped) return result;
      const answering = answers.answering.filter((k) => k !== key);
      if (result === "accepted") {
        decided.set(key, ask.kind === "approval" ? { choice: option as ApprovalChoice } : { answer: answer ?? "" });
        setAnswers({ answering, notes: answers.notes });
      } else {
        setAnswers({ answering, notes: { ...answers.notes, [key]: result } });
      }
      return result;
    },
    async send(text) {
      if (stopped || display === undefined || !text.trim()) return "unavailable";
      try {
        const r = await reader.send(session, display, commandId(), text);
        if (r.status === "held") return "held";
        return r.status === "refused" && r.code === "full" ? "full" : "not_sent";
      } catch (e) {
        // the shell refused before the core read it (the window no longer shows the lane): nothing was held. Anything else went and no
        // reply came back, so it may be held: said so, and never sent again by itself (rule 7)
        return words(e) === NOT_SHOWN ? "not_sent" : "unconfirmed";
      }
    },
    async stopTurn() {
      if (stopped || display === undefined) return "unavailable";
      // the turn this window is shown running, read from what it holds at the press: the core stops that turn and no other (item 221e)
      const turn = runningTurn(entries);
      if (turn === null) return "nothing_to_stop";
      try {
        const r = await reader.stop(session, display, turn);
        if (r.status === "stopped") return "stopped";
        if (r.status === "refused" && r.code === "not_running") return "nothing_to_stop";
        return r.status === "refused" && r.code === "ended" ? "ended" : "not_stopped";
      } catch (e) {
        return words(e) === NOT_SHOWN ? "not_stopped" : "unconfirmed";
      }
    },
    heldReader() {
      if (display === undefined) return null;
      const shown = display;
      return {
        held: () => (stopped ? Promise.reject(new Error("the feed has ended")) : reader.held(session, shown)),
        unsend: (commandId: string) => (stopped ? Promise.resolve(null) : reader.unsend(session, shown, commandId)),
      };
    },
    stop() {
      generation++;
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
      listeners.clear();
    },
  };
}

/** The lane's rows while main's snapshot is not answering (`stale`): the snapshot's rows older than the first one the core's fold also
 *  holds, then the fold's rows, which are this run's and newer, then the snapshot's asks after that point, which the fold keeps no card
 *  of. With no row in common the fold is wholly newer than the snapshot (a restored chat's rows carry other ids), so it follows all of
 *  it. Nothing is shown twice: a row the fold holds is drawn from the fold alone. At most `LIMITS.items` rows, the newest.
 *
 *  Item 221g: a turn's rows are named by the core (`isCoreRow`), alike in main's store and the fold, so a row of such a turn that only
 *  main holds after that point (the answer a turn stopped halfway kept, which no journal line holds, since what streams is never
 *  journalled; a turn main heard of before the fold read it) is known to be no row of the fold's, and is kept, right after the nearest
 *  earlier row of main's the fold holds too. Any other row of main's there is left out as before: with an id of main's own count (a
 *  snapshot from before the change, a turn the core did not number) it cannot be told from a fold row named otherwise, so keeping it
 *  could draw one turn twice. */
export function withCore(items: readonly ViewItem[], rows: readonly ViewItem[]): readonly ViewItem[] {
  if (!rows.length) return items;
  const folded = new Set(rows.map((r) => r.itemId));
  const first = items.findIndex((i) => folded.has(i.itemId));
  const older = (first === -1 ? items : items.slice(0, first)).filter((i) => !folded.has(i.itemId));
  if (first === -1) return [...older, ...rows].slice(-LIMITS.items);
  const asks: ViewItem[] = [];
  // main's own core-named rows, by the id of the fold's row they follow
  const after = new Map<string, ViewItem[]>();
  let anchor = items[first]!.itemId;
  for (const i of items.slice(first + 1)) {
    if (folded.has(i.itemId)) anchor = i.itemId;
    else if (i.kind === "ask") asks.push(i);
    else if (isCoreRow(i.itemId)) after.set(anchor, [...(after.get(anchor) ?? []), i]);
  }
  const merged: ViewItem[] = [];
  for (const r of rows) {
    merged.push(r);
    // taken once, so a fold that held one id twice still draws main's rows after it once
    const mine = after.get(r.itemId);
    if (mine) merged.push(...mine);
    after.delete(r.itemId);
  }
  return [...older, ...merged, ...asks].slice(-LIMITS.items);
}
