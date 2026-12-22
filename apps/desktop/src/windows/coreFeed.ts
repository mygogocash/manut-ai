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
import type { ApprovalChoice, ClarifyAnswers } from "../lib/protocol";
import { answersSummary, asClarifyAnswers, coreRowId, isCoreRow } from "../state/helpers";
import { foldJournalItems } from "../sessions/journalFold";
import type { Delivered, Entry, Hello, Read, Subscribed } from "../sessions/journalProtocol.gen";
import type { ApprovalItem, ChatItem, ClarifyItem } from "../state/types";
import { approvalWords, askRow, clarifyWords, plainCard, questionRow, type AskStamper } from "./askRows";
import { clip, MARK, wellFormed, wordRow } from "./laneWords";
import { carriesId, LIMITS, type AskShown, type ClarificationPayload, type ViewItem } from "./protocol";
import { clarificationAnswer, OWN_WORDS } from "./questionParts";
import { t } from "../i18n";
import { MASK } from "../lib/secrets";

/** The most entries the window keeps of its session: the core sends at most this many in one catch-up (`WINDOW_CATCH_UP` in
 *  `session_core/journal.rs`), and past it, live, the oldest goes and the view says it shows only the latest part. */
export const FEED_ENTRIES = 2_000;
/** How many times the window asks the core before it says it cannot read it, and how long it waits between. A window opened a moment
 *  before the shell registered it is refused at first, and the next try is answered. */
export const START_TRIES = 5;
export const RETRY_MS = 1_000;
/** The most pages of the journal from before this run that the window keeps, the first read at the start included. A page is at most
 *  `journal::READ_MAX` bytes of entries (the core's cut, not the window's). Past it, or past `FEED_ENTRIES` entries or `FEED_ROWS` rows, the
 *  window reads no more by itself or by a press, and says the main window shows the rest (items 221c and 221h). */
export const OLDER_PAGES_MAX = 20;
/** The most rows the window draws from the core: the newest. It is the window's own limit and not `LIMITS.items`, which bounds a snapshot
 *  main sends, so that paging back can show more than the newest hundred (item 221h). Twice `FEED_ENTRIES` would never be reached, since a
 *  row is made of at least one entry. */
export const FEED_ROWS = 1_000;
/** How often the window reads the running turn's streamed words from the core (item 221j, `core_lane_stream`): only while a turn the core
 *  numbered runs, the window draws the lane from the core (main is away), and the feed is live. The loop ends by itself when any of those
 *  stops being so. Main's own chat shows the words a whole line at a time, so half a second is no slower than a person sees there. */
export const STREAM_POLL_MS = 500;

/** The running turn's words as the core keeps them (`agent_chat/stream.rs`, `Streamed`): masked, the newest `STREAM_MAX` bytes, after the
 *  `after`-th point of turn `turn_id` that started its answer again (a `message`, a `tool.start`, a `clarify.request`). */
export interface Streamed {
  readonly turn_id: string;
  readonly after: number;
  readonly text: string;
  readonly cut: boolean;
}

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
  readonly answer?: string | ClarifyAnswers;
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
   *  (`core_lane_stop`: a numeric `turn` for an app-owned chat, or a `cl-` `turn_id` for a kept daemon lane, item 221l). */
  send(session: string, display: number, commandId: string, text: string): Promise<LaneReceipt>;
  stop(session: string, display: number, turn: number | string): Promise<LaneReceipt>;
  /** Where the window's held messages are, and taking one back before main took it (item 221e, `core_lane_held`, `core_lane_unsend`). */
  held(session: string, display: number): Promise<HeldView[]>;
  unsend(session: string, display: number, commandId: string): Promise<HeldView | null>;
  /** The running turn's streamed words of the lane (item 221j, `core_lane_stream`), which the journal never keeps; null while none. */
  stream(session: string, display: number): Promise<Streamed | null>;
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
  stop: (session, display, turn) =>
    invoke<LaneReceipt>("core_lane_stop", typeof turn === "number" ? { session, display, turn } : { session, display, turnId: turn }),
  held: (session, display) => invoke<HeldView[]>("core_lane_held", { session, display }),
  unsend: (session, display, commandId) => invoke<HeldView | null>("core_lane_unsend", { session, display, commandId }),
  stream: (session, display) => invoke<Streamed | null>("core_lane_stream", { session, display }),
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
 *  `FEED_ROWS` rows of words and cards. `cut` says entries between the first row and the last are missing (a limit was hit, or the
 *  core's sequence has a gap); `older` says what came before the first row: nothing (`none`), or more than this window read, which the
 *  main window shows (`in_main`). `asks` are the ask cards this window can answer, by item id. */
export interface FeedState {
  readonly status: "reading" | "live" | "failed";
  readonly rows: readonly ViewItem[];
  readonly cut: boolean;
  readonly older: "none" | "in_main";
  readonly asks: ReadonlySet<string>;
  readonly answers: CoreAskState;
  /** Item 221h: the read of an older page, if one is going (`reading`) or the last one failed (`failed`, and `showOlder` tries again),
   *  and whether a page before the first row can be read now: the journal has more, and no limit was met. */
  readonly olderRead: "idle" | "reading" | "failed";
  readonly canOlder: boolean;
}

export interface CoreFeed {
  getSnapshot(): FeedState;
  subscribe(listener: () => void): () => void;
  /** Answers ask `itemId` as this feed drew it with choice `choice` (a choice id string or a structured clarification payload, item 265b),
   *  through the core. `shown` is the stamp of the card the person pressed on, which names the generation the core gave the ask: the press is
   *  made only while the feed still draws that generation, so a press on an ask the agent opened again under the same request id is never
   *  an answer to the new one (it is `unavailable`, with nothing sent, and the card drawn now says so). One at a time for each ask; nothing
   *  is sent again by itself. */
  answer(itemId: string, shown: AskShown, choice: string | ClarificationPayload, text?: string): Promise<CoreAskNote | "accepted" | "unavailable">;
  /** Sends `text` to the lane through the core (item 221d), under a command id of its own for this one press, which the core records
   *  before it holds the message for main's page (item 221e), so the call is acted on once. Nothing is sent again by itself; a press again
   *  is a new send with a new id. */
  send(text: string): Promise<CoreSendOutcome>;
  /** Stops the turn this feed shows running, by the number the core gave it (item 221e). A turn already over is not stopped, nor is the
   *  turn after it, and said so. */
  stopTurn(): Promise<CoreStopOutcome>;
  /** Reads the page of the journal before the oldest row drawn and puts it above (item 221h), one at a time and only while `canOlder`. A
   *  read that fails changes nothing drawn and says so in `olderRead`; the next press tries again. */
  showOlder(): Promise<void>;
  /** The core's reads of the messages this window held for main, and the taking back of one, bound to the lane and the display this feed
   *  names (item 221e, `heldSends.ts`). Null with no display to name. */
  heldReader(): { held(): Promise<HeldView[]>; unsend(commandId: string): Promise<HeldView | null> } | null;
  /** Ends the feed: nothing it was waiting for, and nothing the core still sends on its channel, changes it after this. */
  stop(): void;
}

const NO_ASKS: ReadonlySet<string> = Object.freeze(new Set<string>());
const NO_ANSWERS: CoreAskState = Object.freeze({ answering: Object.freeze([]), notes: Object.freeze({}) });
const READING: FeedState = Object.freeze({ status: "reading", rows: Object.freeze([]), cut: false, older: "none", asks: NO_ASKS, answers: NO_ANSWERS, olderRead: "idle", canOlder: false });

export interface FeedOptions {
  readonly retryMs?: number;
  /** When to tell listeners that entries came, once for a burst; a test tells them at once. */
  readonly later?: (tell: () => void) => void;
  /** The display generation the shell showed this window the lane under; an answer names it, and the shell refuses it once it changed. */
  readonly display?: number;
  /** A command id for one press. */
  readonly commandId?: () => string;
  /** The most older pages kept; a test sets a small one to try the limit and one past it. */
  readonly pagesMax?: number;
  /** How often the running turn's words are read (`STREAM_POLL_MS`); a test sets its own. */
  readonly streamMs?: number;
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

/** What a window's Stop names to the core (items 221e and 221l): this run's numeric `turn` for a chat the app runs itself, or the `cl-`
 *  `turn_id` for a lane the terminal helper keeps (`turns::lane_row_id`). A kept lane's turn can outlive a restart of the app, so its
 *  `turn.start` may sit in `older` (the journal pages from before this run); a local chat never outlives a restart, so an older page's
 *  numeric `turn` is ignored. Null when no stoppable turn is shown running. */
export function runningStopTarget(entries: readonly Entry[], older: readonly Entry[] = []): number | string | null {
  const first = entries[0]?.seq ?? Infinity;
  const before = older.filter((e) => e.seq < first);
  for (let i = entries.length - 1; i >= 0; i--) {
    const ev = entries[i]!.event as { event?: unknown; turn?: unknown; turn_id?: unknown } | null;
    if (ev?.event === "turn.start") {
      if (typeof ev.turn === "number" && Number.isSafeInteger(ev.turn) && ev.turn > 0) return ev.turn;
      const row = coreRowId(ev.turn_id);
      return row?.startsWith("cl-") ? row : null;
    }
    if (ev?.event === "turn.end" || ev?.event === "exit") return null;
  }
  for (let i = before.length - 1; i >= 0; i--) {
    const ev = before[i]!.event as { event?: unknown; turn_id?: unknown } | null;
    if (ev?.event === "turn.start") {
      const row = coreRowId(ev.turn_id);
      return row?.startsWith("cl-") ? row : null;
    }
    if (ev?.event === "turn.end" || ev?.event === "exit") return null;
  }
  return null;
}

/** The kinds after which main's reducer starts the answer being written again (`state/reducer.ts`): a message repeats the words whole, a
 *  tool call makes what came before it commentary, a question's note takes them. The core counts the same kinds (`agent_chat/stream.rs`). */
const RESTARTS: ReadonlySet<string> = new Set(["message", "tool.start", "clarify.request"]);
/** The kinds that end the turn a stream belongs to. */
const ENDS: ReadonlySet<string> = new Set(["turn.end", "exit", "turn.start"]);

/** The row id of the turn `entries` show running (the `turn_id` the core put on its `turn.start`, items 221g and 221k), or null. */
export function runningTurnId(entries: readonly Entry[]): string | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const ev = entries[i]!.event as { event?: unknown; turn_id?: unknown } | null;
    if (ev?.event === "turn.start") return typeof ev.turn_id === "string" && ev.turn_id ? ev.turn_id : null;
    if (ev?.event === "turn.end" || ev?.event === "exit") return null;
  }
  return null;
}

/** `entries` with the turn's streamed words put in as one `delta`, exactly where the core heard them (item 221j): after the `after`-th point
 *  of turn `turn_id` that started its answer again, and before the next one, or before the turn's end, or last. So the fold draws them as
 *  main's chat draws a running turn's words (a whole line at a time, `answerSoFar`), and once the journal holds the message that repeats
 *  them, the message comes after them and takes their place, as live, with no row drawn twice; a turn stopped halfway keeps them as main's
 *  kept answer does, under the same row id. Unchanged when the entries do not hold that turn, or have not reached the point yet (the
 *  window's subscription is behind the core's read, and the words wait for it). The stream itself is never journalled. */
export function withStream(entries: readonly Entry[], stream: Streamed | null): readonly Entry[] {
  const at = streamAt(entries, stream);
  if (at === -1 || !stream) return entries;
  const before = entries[at - 1]!;
  // the words were cut at the core's limit: a line of the mark says so above the newest, as a cut row does
  const text = stream.cut ? `${MARK}\n${stream.text}` : stream.text;
  const words = { cursor: before.cursor, session: before.session, seq: before.seq, at: before.at, event: { event: "delta", text } } as unknown as Entry;
  return [...entries.slice(0, at), words, ...entries.slice(at)];
}

/** Where `withStream` puts the words in `entries`: the position they go before, or -1 when they go nowhere. */
export function streamAt(entries: readonly Entry[], stream: Streamed | null): number {
  if (!stream || !stream.text) return -1;
  let start = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    const ev = entries[i]!.event as { event?: unknown; turn_id?: unknown } | null;
    if (ev?.event === "turn.start" && ev.turn_id === stream.turn_id) {
      start = i;
      break;
    }
  }
  if (start === -1) return -1;
  let seen = 0;
  let at = -1;
  for (let i = start + 1; i < entries.length && at === -1; i++) {
    const kind = (entries[i]!.event as { event?: unknown } | null)?.event;
    if (typeof kind !== "string") continue;
    if (RESTARTS.has(kind)) {
      if (seen === stream.after) at = i;
      seen++;
    } else if (ENDS.has(kind)) {
      if (seen !== stream.after) return -1;
      at = i;
    }
  }
  if (at !== -1) return at;
  return seen === stream.after ? entries.length : -1;
}

/** The stamp of a card drawn from the core: the generation the core gave the ask, as its receipt and its version. The core never revises
 *  an ask in place (`session_core/agent_asks.rs`: a request id used again opens a record of its own), so one generation is one
 *  presentation, and a press names it back (`answer`). */
const coreStamp = (askGen: number): AskShown => ({ renderReceipt: `core-${askGen}`, presentationVersion: askGen });

// How the window stamps the cards it draws from the core. The stamp names the generation the core gave the ask, which an answer sends back;
// there is no receipt of main's behind it, since main is not part of this answer. Nothing is "pending": a press on its way is the feed's.
const STAMP: AskStamper = {
  live: (item) => coreStamp(item.ask_gen ?? 0),
  settled: (item) => ({ renderReceipt: "settled", presentationVersion: item.ask_gen ?? 0 }),
  pending: () => false,
  questions: true,
  // the journal masks as prose, so a command or a choice it changed is not offered as a button (askRows.ts)
  journalMasked: true,
  // No `card` here: the plain card's buttons, and no line of Kit's under a command. Kit's reading is main's (the session's folder, its keys
  // and the project's settings, through `code/kitAsks.ts`), and the window's own checks keep the command reader out of its bundle
  // (`secondary.test.ts`). Main's page gives the core the line it draws (item 221i, `ask.says`), which `stampWith` draws under the
  // command; an ask that has none is drawn plain, as main draws an ask Kit's words do not cover.
};

/** Kit's words for the asks the core kept them for, by `coreKey` (item 221i): at most `SAYS_LINES` lines of text, each cut to `SAYS_UNITS`
 *  UTF-16 units, the core's own limits again, since a line of the journal is only as trusted as its shape. */
export type Says = ReadonlyMap<string, readonly string[]>;
export const SAYS_LINES = 4;
export const SAYS_UNITS = 600;

/** The stamper with Kit's words drawn for the asks that have them. Buttons stay the plain card's, and no rule is offered: this is words on a
 *  card, never a new way to answer. */
function stampWith(says: Says): AskStamper {
  if (says.size === 0) return STAMP;
  return {
    ...STAMP,
    card: (item) => {
      // main's card reads Kit only for an open ask (`kitCardNow`), so a settled one keeps no line
      const open = !(item.resolved || item.expired || item.outdated);
      const lines = open && typeof item.ask_gen === "number" ? says.get(coreKey(item.request_id, item.ask_gen)) : undefined;
      return lines ? { ...plainCard(item), says: lines } : plainCard(item);
    },
  };
}

/** What the core's `ask.says` lines give, for the run's asks: the lines of strings, bounded, the last line for an ask winning. */
export function saysFrom(entries: readonly Entry[]): Map<string, readonly string[]> {
  const out = new Map<string, readonly string[]>();
  for (const e of entries) {
    const ev = e.event as { event?: unknown; request_id?: unknown; ask_gen?: unknown; says?: unknown } | null;
    if (ev?.event !== "ask.says" || typeof ev.request_id !== "string" || typeof ev.ask_gen !== "number" || !Array.isArray(ev.says)) continue;
    const lines = ev.says.filter((l): l is string => typeof l === "string" && l.trim() !== "").slice(0, SAYS_LINES).map((l) => (l.length > SAYS_UNITS ? l.slice(0, SAYS_UNITS) : l));
    if (lines.length > 0) out.set(coreKey(ev.request_id, ev.ask_gen), lines);
  }
  return out;
}

/** An ask the window cannot draw as a card, as words: whole when they fit a row, else cut with a mark. It has no buttons, so nothing is
 *  answered from words that were cut. */
function askWordsRow(item: Ask): ViewItem | null {
  const text = wellFormed(item.kind === "approval" ? approvalWords(item) : clarifyWords(item));
  return text && carriesId(item.id) ? { kind: "text", itemId: item.id, text: clip(text, LIMITS.textBytes) } : null;
}

/** The rows the window draws from the fold's `items`, oldest first, at most `FEED_ROWS`, the newest; and the asks among them it can
 *  answer. An ask with no generation from the core (an event no core stamped) is words only, since an answer could not name it. Another
 *  shop's ask is no part of a lane's view, as in main's projection. */
export function coreRows(items: readonly ChatItem[], decided: Decided = new Map(), byCore: ReadonlyMap<string, ByCore> = new Map(), says: Says = new Map()): { rows: ViewItem[]; asks: Map<string, Ask>; truncated: boolean } {
  const rows: ViewItem[] = [];
  const asks = new Map<string, Ask>();
  const stamp = stampWith(says);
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
        const card = stamped ? (item.kind === "approval" ? askRow(item, null, items, stamp) : questionRow(item, null, items, stamp)) : null;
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
  return { rows: rows.slice(-FEED_ROWS), asks, truncated: rows.length > FEED_ROWS };
}

/** The rows the window draws from `entries` of one session, oldest first: at most `FEED_ROWS`, the newest. Asks are folded from position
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

/** Whether any agent choice selected in `payload` was masked in the journal, so a press on it would answer with the mask instead of the
 *  agent's real choice string (items 221c and 265b). The person's own `"other"` text is not checked here. */
function picksMaskedChoice(ask: ClarifyItem, payload: ClarificationPayload): boolean {
  const maskedAt = (choices: readonly string[] | undefined, ids: readonly string[]): boolean => {
    const clean = choices?.filter((c) => c.trim()) ?? [];
    for (const id of ids) {
      if (id === OWN_WORDS) continue;
      const m = /^c(0|[1-9]\d*)$/.exec(id);
      if (m && clean[Number(m[1])]?.includes(MASK)) return true;
    }
    return false;
  };
  if ("answers" in payload) {
    const qs = ask.questions ?? [];
    for (const entry of payload.answers) {
      const m = /^q(0|[1-9]\d*)$/.exec(entry.questionId);
      if (m && maskedAt(qs[Number(m[1])]?.choices, entry.choiceIds)) return true;
    }
    return false;
  }
  if ("choiceIds" in payload) return maskedAt(ask.choices, payload.choiceIds);
  return maskedAt(ask.choices, [payload.choiceId]);
}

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
  const pagesMax = options.pagesMax ?? OLDER_PAGES_MAX;
  const streamMs = options.streamMs ?? STREAM_POLL_MS;
  let state = READING;
  let status: FeedState["status"] = "reading";
  // this run's entries, as the subscription delivered them, and the older ones read before them, oldest first, by `seq` and each once
  let entries: Entry[] = [];
  let older: Entry[] = [];
  let olderMore = false;
  // whether the first older page was asked for in this run: the start asks for it, and a press asks for each page after
  let olderAsked = false;
  // pages read for this run, and where the read of the next one is (one at a time)
  let olderPages = 0;
  let olderRead: FeedState["olderRead"] = "idle";
  // the fold's rows reached `FEED_ROWS`, so a page before them would only be cut off
  let rowsFull = false;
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
  // Item 221j: the newest words the core gave of a running turn, kept until another read gives newer ones or another run of the app starts.
  // A read that answers null (the turn's words went into a message, or it ended) or fails leaves them: the fold puts them before the
  // message or the end that took their place, which is where main's chat had them, so they never blink out before the journal says what
  // replaced them (rule 2). One value, so it is bounded by the core's own limit on it.
  let streamed: Streamed | null = null;
  let streamTimer: ReturnType<typeof setTimeout> | null = null;
  // each read takes the next number; an answer to an older one, or one from before a stop or a new start, is dropped (rule 1)
  let streamAsk = 0;
  let streamBusy = false;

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
    watchStream();
  };
  // Item 221j: whether the running turn's words are worth reading now: someone draws the feed (the lane reads it only while main is away),
  // it is live, it can name the display, and what it folds shows a turn the core numbered running. An older page counts as the fold counts
  // it (item 221k), for a lane the terminal helper keeps alone: such a lane can run one turn across a restart of the app, whose start is
  // then the run before's, while a chat of the app's own never outlives the app's run, so a turn of one that started before this run's
  // entries ended with the run before (an app that stopped mid-turn), and is never read.
  const streamWanted = () => {
    if (stopped || listeners.size === 0 || status !== "live" || display === undefined) return false;
    const first = entries[0]?.seq ?? Infinity;
    const running = runningTurnId([...older.filter((e) => e.seq < first), ...entries]);
    return running !== null && (running.startsWith("cl-") || runningTurnId(entries) !== null);
  };
  const readStream = async () => {
    streamTimer = null;
    if (!streamWanted() || streamBusy || display === undefined) return;
    const mine = generation;
    const asked = ++streamAsk;
    streamBusy = true;
    try {
      const got = await reader.stream(session, display);
      if (mine !== generation || asked !== streamAsk) return;
      if (got && (got.turn_id !== streamed?.turn_id || got.after !== streamed.after || got.text !== streamed.text || got.cut !== streamed.cut)) {
        streamed = got;
        dirty = true;
        changed(mine);
      }
    } catch {
      // a refusal (the window shows another lane now) or a lost answer changes nothing drawn; the next read tries again while wanted
    } finally {
      if (asked === streamAsk) streamBusy = false;
    }
    watchStream();
  };
  // The read loop: one read at a time, `streamMs` apart, and none once it is not wanted. Started again by an entry, a listener and a start.
  const watchStream = () => {
    if (streamTimer !== null || streamBusy || !streamWanted()) return;
    streamTimer = setTimeout(() => void readStream(), streamMs);
  };
  const unwatchStream = () => {
    if (streamTimer !== null) clearTimeout(streamTimer);
    streamTimer = null;
    streamAsk++;
    streamBusy = false;
  };
  // Whether a page before the oldest entry held can be read now: the core said there is more, no limit is met and none is going. A limit
  // met is said as older history in main (rule 6).
  const canPage = () => olderAsked && olderMore && olderPages < pagesMax && older.length + entries.length < FEED_ENTRIES && !rowsFull && olderRead !== "reading";
  // One page of what the journal holds before the oldest entry held (this run's first, or the oldest older one), merged by `seq` so no
  // entry, and so no row, is held twice. A read that fails changes nothing held and is said as more that main shows, never as nothing
  // (rule 2); a read from before a stop or a new run is dropped (rule 1).
  const readOlder = async (mine: number) => {
    olderAsked = true;
    olderRead = "reading";
    dirty = true;
    tell();
    const before = older[0]?.seq ?? entries[0]?.seq;
    try {
      const page = await reader.read(session, before);
      if (mine !== generation) return;
      const edge = older[0]?.seq ?? Infinity;
      const fresh = page.entries.filter((e) => e.session === session && e.seq < edge).sort((a, b) => a.seq - b.seq);
      // the newest the limit allows stay; the cursor then stops moving, since no page is read past the limit
      older = [...fresh, ...older].slice(-FEED_ENTRIES);
      olderMore = page.more;
      olderPages++;
      olderRead = "idle";
    } catch {
      if (mine !== generation) return;
      olderMore = true;
      olderRead = "failed";
    }
    dirty = true;
    tell();
    // the page may hold the start of a turn that still runs, a kept lane's from before a restart of the app (item 221k)
    watchStream();
  };
  const start = async (tries: number) => {
    const mine = ++generation;
    // a read of an older generation is dropped when it answers, so it no longer holds the next one up
    olderRead = "idle";
    try {
      const hello = await reader.hello();
      if (mine !== generation) return;
      // another run of the app's process numbers its cursors anew: what this feed held is folded again from that run's catch-up
      if (started !== null && hello.started !== started) {
        entries = [];
        older = [];
        olderMore = false;
        olderAsked = false;
        olderPages = 0;
        rowsFull = false;
        last = 0;
        dropped = false;
        missing = false;
        // the words of another run's turn are no words of this one's
        streamed = null;
        unwatchStream();
        dirty = true;
      }
      started = hello.started;
      const sub = await reader.subscribe(hello.page, last, hello.started, heard(mine));
      if (mine !== generation) return;
      if (sub.missing.includes(session)) missing = true;
      status = "live";
      dirty = true;
      tell();
      watchStream();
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
    // the running turn's words, which the journal never holds, go in where the core heard them (item 221j); the fold's asks are counted
    // by position, so the one entry put in before them moves where this run's begin by one
    const at = streamAt(all, streamed);
    const items = foldJournalItems(withStream(all, streamed), at !== -1 && at <= asksFrom ? asksFrom + 1 : asksFrom);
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
    const built = coreRows(items, decided, byCore, saysFrom(all.slice(asksFrom)));
    asks = built.asks;
    rowsFull = built.truncated;
    const reachesStart = (all[0]?.seq ?? 1) <= 1;
    return {
      status,
      rows: built.rows,
      cut: dropped || gap || (unfilled && entries.length > 0),
      older: olderAsked && !olderMore && reachesStart && !trimmed && !dropped && !built.truncated ? "none" : "in_main",
      asks: new Set(asks.keys()),
      answers,
      olderRead,
      canOlder: canPage(),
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
      watchStream();
      return () => {
        listeners.delete(listener);
        if (!listeners.size) unwatchStream();
      };
    },
    async answer(itemId, shown, choice, text = "") {
      // the ask as this feed draws it now, with the generation the core gave it
      if (dirty) this.getSnapshot();
      const ask = asks.get(itemId);
      if (stopped || display === undefined || !ask || typeof ask.ask_gen !== "number") return "unavailable";
      const askGen = ask.ask_gen;
      const key = askKey(itemId, askGen);
      // one answer at a time for each ask: a second press while one is going is no second answer (rule 3)
      if (answers.answering.includes(key)) return "unavailable";
      // The card pressed on was drawn from this generation, or it was another ask (item 265b): the agent opened the request again after the
      // person saw it, and a pick on the old words is never sent as a pick on the new ones. Said under the card drawn now, as main's path
      // says it (`askNotes`), so the press is not lost in silence, and that card can be answered.
      const drawn = coreStamp(askGen);
      if (shown.renderReceipt !== drawn.renderReceipt || shown.presentationVersion !== drawn.presentationVersion) {
        setAnswers({ answering: answers.answering, notes: { ...answers.notes, [key]: "not_taken" } });
        return "unavailable";
      }
      let option: string;
      let answer: string | ClarifyAnswers | undefined;
      if (ask.kind === "approval") {
        if (typeof choice !== "string" || !ask.choices.includes(choice as ApprovalChoice)) return "unavailable";
        option = choice;
      } else {
        const payload: ClarificationPayload = typeof choice === "string" ? { choiceId: choice, text } : choice;
        // a choice the journal masked is not the agent's own choice: the card leaves it out, and a press on it is refused here too
        if (picksMaskedChoice(ask, payload)) return "unavailable";
        const said = clarificationAnswer(ask, payload);
        if (said === null) return "unavailable";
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
        const summary = answer === undefined ? "" : typeof answer === "string" ? answer : answersSummary(answer);
        decided.set(key, ask.kind === "approval" ? { choice: option as ApprovalChoice } : { answer: summary });
        setAnswers({ answering, notes: answers.notes });
      } else {
        setAnswers({ answering, notes: { ...answers.notes, [key]: result } });
      }
      return result;
    },
    async showOlder() {
      if (dirty) this.getSnapshot();
      if (stopped || status !== "live" || !canPage()) return;
      await readOlder(generation);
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
      // the turn this window is shown running, read from what it holds at the press: the core stops that turn and no other (items 221e and 221l)
      const target = runningStopTarget(entries, older);
      if (target === null) return "nothing_to_stop";
      try {
        const r = await reader.stop(session, display, target);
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
      unwatchStream();
      listeners.clear();
    },
  };
}

/** The lane and the number of a turn of a lane the terminal helper keeps, as a row the core named for it says them (item 221k): `cl-`, the
 *  lane's sixteen digits, the number, and `-a` on the turn's kept answer. Null for any other row. */
function laneTurn(itemId: string): { lane: string; n: string } | null {
  const id = coreRowId(itemId.endsWith("-a") ? itemId.slice(0, -2) : itemId);
  return id?.startsWith("cl-") ? { lane: id.slice(3, 19), n: id.slice(20) } : null;
}

/** Whether turn number `a` is at or below `b`, both written as the core writes them (a whole number from one, no leading zero). Compared
 *  as written: twenty digits can be past what a number holds exactly. */
function atMost(a: string, b: string): boolean {
  return a.length < b.length || (a.length === b.length && a <= b);
}

/** The lane's rows while main's snapshot is not answering (`stale`): the snapshot's rows older than the first one the core's fold also
 *  holds, then the fold's rows, which are this run's and newer, then the snapshot's asks after that point, which the fold keeps no card
 *  of. With no row in common the fold is wholly newer than the snapshot (a restored chat's rows carry other ids), so it follows all of
 *  it. Nothing is shown twice: a row the fold holds is drawn from the fold alone. At most `FEED_ROWS` rows, the newest.
 *
 *  Item 221g: a turn's rows are named by the core (`isCoreRow`), alike in main's store and the fold, so a row of such a turn that only
 *  main holds after that point (the answer a turn stopped halfway kept, which no journal line holds, since what streams is never
 *  journalled; a turn main heard of before the fold read it) is known to be no row of the fold's, and is kept, right after the nearest
 *  earlier row of main's the fold holds too. Any other row of main's there is left out as before: with an id of main's own count (a
 *  snapshot from before the change, a turn the core did not number) it cannot be told from a fold row named otherwise, so keeping it
 *  could draw one turn twice.
 *
 *  Item 221k: a lane the terminal helper keeps has its turns named by the core too (`cl-`), and main names every turn a replay of the lane
 *  brings, while the journal may hold the lane's earlier turns from a build before that item, unnumbered, which the fold names by its own
 *  count. So such a row of main's is kept only when the fold holds a row of the same lane numbered at or below it: from that turn on the
 *  journal names each turn as main does. The rows of a lane whose turns the fold holds none of yet are left out until it does. */
export function withCore(items: readonly ViewItem[], rows: readonly ViewItem[]): readonly ViewItem[] {
  if (!rows.length) return items;
  const folded = new Set(rows.map((r) => r.itemId));
  const first = items.findIndex((i) => folded.has(i.itemId));
  const older = (first === -1 ? items : items.slice(0, first)).filter((i) => !folded.has(i.itemId));
  if (first === -1) return [...older, ...rows].slice(-FEED_ROWS);
  // the lowest number of each kept lane's turns the fold names as the core does
  const numbered = new Map<string, string>();
  for (const r of rows) {
    const turn = laneTurn(r.itemId);
    if (!turn) continue;
    const low = numbered.get(turn.lane);
    if (low === undefined || !atMost(low, turn.n)) numbered.set(turn.lane, turn.n);
  }
  const keeps = (itemId: string) => {
    const turn = laneTurn(itemId);
    if (!turn) return isCoreRow(itemId);
    const low = numbered.get(turn.lane);
    return low !== undefined && atMost(low, turn.n);
  };
  const asks: ViewItem[] = [];
  // main's own core-named rows, by the id of the fold's row they follow
  const after = new Map<string, ViewItem[]>();
  let anchor = items[first]!.itemId;
  for (const i of items.slice(first + 1)) {
    if (folded.has(i.itemId)) anchor = i.itemId;
    else if (i.kind === "ask") asks.push(i);
    else if (keeps(i.itemId)) after.set(anchor, [...(after.get(anchor) ?? []), i]);
  }
  const merged: ViewItem[] = [];
  for (const r of rows) {
    merged.push(r);
    // taken once, so a fold that held one id twice still draws main's rows after it once
    const mine = after.get(r.itemId);
    if (mine) merged.push(...mine);
    after.delete(r.itemId);
  }
  return [...older, ...merged, ...asks].slice(-FEED_ROWS);
}

export interface FeedRecoveryInfo {
  readonly kind: "live" | "reconnecting" | "queued" | "interrupted";
  readonly history: "complete" | "truncated";
  readonly queuedCount: number;
  readonly showNotice: boolean;
}

/** Derive restart/reconnection and history-truncation recovery state for a detached lane window (UX E07, #1121). */
export function feedRecoveryInfo(feed: Pick<FeedState, "status" | "cut" | "older"> | null, waiting: boolean, heldCount: number): FeedRecoveryInfo {
  const safeHeld = Math.max(0, Math.min(50, heldCount));
  const history: FeedRecoveryInfo["history"] = feed && (feed.cut || feed.older === "in_main") ? "truncated" : "complete";
  if (waiting || feed?.status === "reading") {
    return { kind: "reconnecting", history, queuedCount: safeHeld, showNotice: true };
  }
  if (feed?.status === "failed") {
    return { kind: "interrupted", history, queuedCount: safeHeld, showNotice: true };
  }
  if (safeHeld > 0) {
    return { kind: "queued", history, queuedCount: safeHeld, showNotice: true };
  }
  return { kind: "live", history, queuedCount: 0, showNotice: history === "truncated" };
}
