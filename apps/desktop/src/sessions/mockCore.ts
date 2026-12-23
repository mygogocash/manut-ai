// A stand-in for the app's session core (`src-tauri/src/session_core/`, `agent_chat/adopt.rs`) for the browser specs' mock host (item
// 218c). It answers what the page reads from the core with the Rust core's own rules: a chat's record that a later page takes up as a
// replay, the journal with its sequence and cursor, the outbox of a turn end's work, and the notice of a turn end that is given once.
// What the Rust core keeps in the app's process lives here in `process` (the page's tab storage: a reload keeps it, as a reload keeps
// the app's process, and `restart` drops it, as a restart does); what it keeps in files lives in `disk` (the page's local storage: both
// a reload and a restart keep it, as they keep `~/.manut/journal/`). The differences from the Rust core are in
// `docs/decisions/218c-mock-core.md`; every number here is a named limit, with its behaviour at it.
import { maskSecrets } from "../lib/secrets";
import type { ChatEvent, HeldChat } from "./host";
import { emptyStream, pushStream, readStream, type MockStream } from "./mockStream";
import type { Entry } from "./journalProtocol.gen";
import type { Class, Effect, Kind, Receipt, State } from "./outbox.gen";
import type { CoreSessions, SessionCommand } from "./sessionTable.gen";
import type { QueueChoice, QueueHoldResult, QueuePickOutcome, SteerItem } from "./steerQueue.gen";
import type { TurnNotice } from "./turnNotice";

/** Where the core's process state is kept (the page's tab storage) and where its files are (the page's local storage). */
export const CORE_PROCESS_KEY = "__manutMockCoreProcess";
export const CORE_DISK_KEY = "__manutMockCoreJournal";
/** Where the mock keeps the durable session table (`session_core/table.rs`, item 218b). */
export const CORE_TABLE_KEY = "__manutMockCoreSessions";
/** Bounds of the core-owned steer queue (`session_core/steer_queue.rs`, item 219b). */
export const MOCK_QUEUE_MAX_PER_SESSION = 64;
export const MOCK_QUEUE_MAX_TOTAL = 1024;
const MOCK_QUEUE_TEXT_MAX = 256 * 1024;
const MOCK_QUEUE_IMAGES_MAX = 16;
const MOCK_QUEUE_ID_MAX = 64;
/** Where the mock keeps what a lane's own window held for main (item 221e), as `session_core/lane_held.rs` keeps it in the shell. */
export const CORE_HELD_KEY = "__manutMockLaneHeld";
/** Where the mock keeps each session's running turn's words as a lane's window reads them (item 221j, `agent_chat/stream.rs`), masked: the
 *  stood-in shell of the window's page answers `core_lane_stream` from it, as the Rust shell answers from the app's process. */
export const CORE_STREAM_KEY = "__manutMockCoreStream";
// The running turn's words are held and settled as the shell's `agent_chat/stream.rs` does them, by its twin (crpm9a).
export { MOCK_STREAM_HOLD, MOCK_STREAM_HOLD_MAX, MOCK_STREAM_MAX } from "./mockStream";

/** One session's running turn's words as `core_lane_stream` gives them. */
export interface MockStreamed {
  turn_id: string;
  after: number;
  text: string;
  cut: boolean;
}

/** The running turns' words kept under `CORE_STREAM_KEY`, by session; an unreadable copy is none. */
export function readStreams(disk: KeyStore): Record<string, MockStreamed> {
  try {
    const v = JSON.parse(disk.getItem(CORE_STREAM_KEY) ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, MockStreamed>) : {};
  } catch {
    return {};
  }
}

/** One held message as the mock keeps it: the fields of `lane_held.rs`'s record. */
export interface MockHeld {
  session: string;
  command_id: string;
  state: "held" | "going" | "with_main" | "not_sent" | "unconfirmed" | "cancelled";
  page?: string;
  text?: string;
}

/** The held messages kept under `CORE_HELD_KEY`; an unreadable copy is none. */
export function readHeld(disk: KeyStore): MockHeld[] {
  try {
    const v = JSON.parse(disk.getItem(CORE_HELD_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as MockHeld[]) : [];
  } catch {
    return [];
  }
}

/** Entries a session's journal keeps; past it the oldest go, as the file's bound drops them, and the sequence goes on. */
export const MOCK_JOURNAL_ENTRIES = 200;
/** Sessions the journal keeps a file for; an event of one more is not kept (and says so on the console), never another's dropped. */
export const MOCK_JOURNAL_SESSIONS = 32;
/** Entries one `journal_read` returns, newest first up to this many, so a long journal is read page by page. */
export const MOCK_JOURNAL_PAGE = 50;
/** Chat records the process holds; a start past it is refused, as a process past its chats cannot start one. */
export const MOCK_CHATS = 16;
/** Events a chat's record keeps (the Rust record's byte bound, counted in events); past it the oldest go, the chat says its history is
 *  missing, and only its open asks and turn ends are kept apart from the bound. */
export const MOCK_CHAT_EVENTS = 300;
/** Turn ends kept apart from the bound whose work the outbox still holds. */
export const MOCK_HELD_ENDS = 8;
/** Turn ends' notices no page took; past it the oldest go. */
export const MOCK_NOTICES = 8;
/** How much of a turn's last message a notice keeps, in UTF-16 units. */
export const MOCK_NOTICE_TEXT = 2_000;
/** Effects one session holds in the outbox; past it the oldest go (each only reads or records, so it is the one to lose). */
export const MOCK_SESSION_EFFECTS = 64;
/** Commands one turn's pull request link carries, and how much of each one's output (from its end, in UTF-16 units). */
export const MOCK_PULL_COMMANDS = 8;
export const MOCK_PULL_OUTPUT = 4_096;
/** Test commands one turn's `test_lines` effect carries, and how much of each output (from its end, in UTF-16 units). */
export const MOCK_TEST_COMMANDS = 8;
export const MOCK_TEST_OUTPUT = 12_000;
const MOCK_RECEIPTS = 512;
const MOCK_COMMAND_ID_MAX = 128;
const MOCK_COMPLETED = 4_096;

/** The first id of a chat the host makes that the core does not record. The core's ids count up from 1 and it holds at most `MOCK_CHATS`
 *  chats, so an id from here never meets one of its own, in this page or after a reload that gives a core its old counter back. */
export const MOCK_PLAIN_CHAT_BASE = 1_000_000;

/** The agents whose chats the core records and the page takes up again (`Adapter::adoptable`). */
export const CORE_AGENTS: readonly string[] = ["claude", "codex"];

export interface KeyStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface ChatRec {
  id: number;
  session: string;
  agent: string;
  cwd: string;
  /** a page listens on it now; a page that loads detaches it */
  attached: boolean;
  exit: { code: number | null; error: string } | null;
  /** the ordinal of the last recorded event: `chat_seq` of a message and a turn end */
  seq: number;
  events: { n: number; e: ChatEvent }[];
  dropped: boolean;
  asks: Record<string, { n: number; e: ChatEvent }>;
  /** The asks (`requestId:ask_gen`) the core decided, and the ones that already have the page's words (item 221i). */
  decidedAsks?: Set<string>;
  saidAsks?: Set<string>;
  ends: { n: number; e: ChatEvent }[];
  notices: { n: number; notice: TurnNotice }[];
  said: string;
  pulls: ChatEvent[];
  tests?: ChatEvent[];
  /** The number of its latest turn (item 221e). */
  turn?: number;
  /** Whether that turn runs now (item 221f, `Turns::running`). */
  running?: boolean;
  /** Item 221j: the running turn's words (the newest as the agent sent them, the masker's state, as `stream.rs` holds it: never read out
   *  unmasked; the older settled, masked, crpm9a), the turn's row id, and how many points of the turn started its answer again before them. */
  stream?: MockStream | null;
}

interface Held {
  id: string;
  session: string;
  turn: number;
  kind: Kind;
  outcome: string;
  /** the page (`pageSeq`) that took or decided it, or 0 while it waits / is uncertain */
  page: number;
  payload: unknown;
  /** true once an acting effect or a settled card lost its page before `done` */
  uncertain?: boolean;
  /** a card's settled answer, once `settleWork` accepted a press */
  answer?: string | null;
}

interface Process {
  started: string;
  cursor: number;
  pageSeq: number;
  nextChat: number;
  chats: ChatRec[];
  effects: Held[];
  /** Settled card receipts keyed by command id, matching `outbox.rs`. */
  receipts?: Record<string, Receipt>;
  receiptOrder?: string[];
  /** Completed effect ids remembered so re-posting an already finished effect changes nothing. */
  completed?: string[];
  /** The newest generation an ask was stamped with (`AgentAsks::stamp`), counted across the process's chats; absent in a process kept
   *  before item 221c, and read as 0. */
  askGen?: number;
  /** How many turns of every chat have started (item 221e, `Turns`); absent in a process kept before it, and read as 0. */
  turns?: number;
  /** This process's mark in each turn's row id (item 221g, `row_id` in `turns.rs`): sixteen hex digits, drawn once; absent in a process kept
   *  before it, and drawn then. */
  mark?: string;
  /** Sign-out generation for the core steer queue (`steer_queue.rs`, #1180). */
  steerGen?: number;
  /** Core-held waiting steer-queue items by session id (item 219b). */
  steerQueue?: Record<string, { id: string; text: string; images: string[]; gen: number }[]>;
  /** Sessions with an active Send now interrupt, mapped to the generation it was pressed under. */
  steerSendingNow?: Record<string, number>;
}

type Journal = Record<string, { seq: number; entries: Entry[] }>;

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const isAsk = (kind: string) => kind === "approval.request" || kind === "clarify.request";
/** The id of a SESSIONS row (`s<digits>`), the only name a journal file has. */
const validSession = (s: string) => /^s\d{1,12}$/.test(s);

/** Mask every string of `v` but an id's, as item 205's masker is applied to each journal entry. */
function masked(v: unknown, key = ""): unknown {
  if (typeof v === "string") return key === "event" || key === "id" || key === "request_id" || key === "daemon_event" ? v : maskSecrets(v);
  if (Array.isArray(v)) return v.map((x) => masked(x, key));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, masked(x, k)]));
  return v;
}

/** `turn_end::pull_candidate`: a command that ran with `gh pr create` or `glab mr create` among its words, and the end of its output. */
export function pullCandidate(e: ChatEvent): ChatEvent | null {
  if (e.event !== "tool.end" || e.ok === false || e.declined === true) return null;
  const command = typeof e.command === "string" ? e.command : "";
  const words = command.split(/[\s;&|()]+/).filter(Boolean);
  const opens = words.some((_, i) => (words[i] === "gh" && words[i + 1] === "pr" && words[i + 2] === "create") || (words[i] === "glab" && words[i + 1] === "mr" && words[i + 2] === "create"));
  if (!opens) return null;
  const output = typeof e.output === "string" ? e.output : "";
  return { event: "tool.end", command, output: output.slice(Math.max(0, output.length - MOCK_PULL_OUTPUT)) };
}

const READS: readonly Kind[] = ["finished", "agent_title", "branch", "title_run", "test_lines", "pull_link"];
const CARDS: readonly Kind[] = ["start_helpers", "reach"];
const classOf = (kind: Kind): Class => (READS.includes(kind) ? "reads" : CARDS.includes(kind) ? "card" : "acts");

const TEST_DIRECT = new Set(["vitest", "jest", "pytest", "mocha", "ava", "uvu", "rspec", "phpunit", "playwright", "cypress", "ctest", "gotestsum", "unittest"]);
const TEST_RUNNERS = new Set(["cargo", "go", "npm", "pnpm", "yarn", "bun", "deno", "dotnet", "mvn", "gradle", "swift", "mix", "flutter", "zig", "node", "make", "just", "uv"]);
const TEST_SUB = new Set(["test", "nextest", "--test", "test:unit", "test:e2e"]);

/** `turn_end::test_candidate`: coarse check for a test command carried in `Kind::TestLines` (item 219a). */
export function testCandidate(e: ChatEvent): ChatEvent | null {
  if (e.event !== "tool.end" || e.declined === true) return null;
  const command = typeof e.command === "string" ? e.command : "";
  if (!command) return null;
  const words = command
    .split(/[\s;&|()]+/)
    .filter(Boolean)
    .map((w) => w.split("/").pop() ?? w);
  const direct = words.some((w) => TEST_DIRECT.has(w));
  const withSub = words.some((w) => TEST_RUNNERS.has(w)) && words.some((w) => TEST_SUB.has(w));
  if (!direct && !withSub) return null;
  const output = typeof e.output === "string" ? e.output : "";
  return {
    event: "tool.end",
    command,
    output: output.slice(Math.max(0, output.length - MOCK_TEST_OUTPUT)),
    ...(typeof e.ok === "boolean" ? { ok: e.ok } : {}),
    ...(typeof e.tool_id === "string" && e.tool_id ? { tool_id: e.tool_id } : {}),
  };
}

/** `turn_end::is_lane_change`: whether `e` marks a file edit in the lane. */
function isLaneChange(e: ChatEvent): boolean {
  if (e.event === "tool.diff") return true;
  if (e.event === "tool.start") return e.name === "patch";
  if (e.event === "subagent") return Array.isArray(e.diff) && e.diff.length > 0;
  return false;
}

export class MockCore {
  private proc: Process;
  /** What a live page is sent: set while a page listens, as a chat's channel is. */
  private out = new Map<number, (ev: ChatEvent) => void>();

  constructor(
    private process: KeyStore,
    private disk: KeyStore,
    private now: () => number = Date.now,
  ) {
    this.proc = this.load();
    // a process that began again holds no running turn's words: what an earlier one kept for a window is gone with it (item 221j)
    if (this.proc.pageSeq === 0) this.disk.removeItem(CORE_STREAM_KEY);
    // a page loaded: the chats the last page listened on are let go of, and what it took from the outbox and never finished waits again
    // (`Page::detach`, `Outbox::page_gone`)
    this.proc.pageSeq += 1;
    for (const c of this.proc.chats) c.attached = false;
    this.releaseOlderPages();
  }

  private load(): Process {
    try {
      const raw = this.process.getItem(CORE_PROCESS_KEY);
      const p = raw ? (JSON.parse(raw) as Process) : null;
      if (p && typeof p.started === "string" && Array.isArray(p.chats) && Array.isArray(p.effects)) return p;
    } catch {
      /* a record that does not parse is a process that began again */
    }
    return { started: `run-${Math.random().toString(16).slice(2, 10)}`, cursor: 0, pageSeq: 0, nextChat: 0, chats: [], effects: [] };
  }
  private save() {
    try {
      this.process.setItem(CORE_PROCESS_KEY, JSON.stringify(this.proc));
    } catch {
      /* no storage: the core then holds nothing past this page */
    }
  }
  /** Save a claim that must last (a notice given, work done): when the write fails the claim is undone and the caller sees the failure,
   *  so a reload never offers the same notice again after a page was told it had it, and finished work never comes back unnoticed. */
  private saveClaim(undo: () => void) {
    try {
      this.process.setItem(CORE_PROCESS_KEY, JSON.stringify(this.proc));
    } catch {
      undo();
      throw new Error("the core could not save what it was told");
    }
  }
  /** The app's process starting again: what it held in memory is gone, what it wrote to files stays. */
  static restart(process: KeyStore): void {
    process.removeItem(CORE_PROCESS_KEY);
  }

  // ---- the journal (`session_core/journal.rs`) ---------------------------------------------------------------------
  private readDisk(): Journal {
    const raw = this.disk.getItem(CORE_DISK_KEY);
    if (!raw) return {};
    // a file that exists and does not parse is an error, never an empty journal (the Rust read's rule)
    const j = JSON.parse(raw) as Journal;
    if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("the journal could not be read");
    return j;
  }

  /** Keep `event` of `session` and number it. Null for what is not kept: a session id that is none of the page's, a streamed `delta`,
   *  a replay (the journal holds it already), or a session past `MOCK_JOURNAL_SESSIONS`. */
  private append(session: string, event: ChatEvent): Entry | null {
    if (!validSession(session) || typeof event.event !== "string" || event.event === "delta" || event.replay === true) return null;
    let j: Journal;
    try {
      j = this.readDisk();
    } catch {
      // not a new journal: starting one over a file that could not be read would number the next entry 1 after the file's own
      return null;
    }
    const file = j[session] ?? (Object.keys(j).length < MOCK_JOURNAL_SESSIONS ? { seq: 0, entries: [] } : null);
    if (!file) return null;
    this.proc.cursor += 1;
    file.seq += 1;
    const entry: Entry = { cursor: this.proc.cursor, session, seq: file.seq, at: this.now(), event: masked(event) as Entry["event"] };
    file.entries.push(entry);
    if (file.entries.length > MOCK_JOURNAL_ENTRIES) file.entries.splice(0, file.entries.length - MOCK_JOURNAL_ENTRIES);
    j[session] = file;
    try {
      this.disk.setItem(CORE_DISK_KEY, JSON.stringify(j));
    } catch {
      return null;
    }
    return entry;
  }

  /** `journal_read`: the newest entries before seq `before` (all, when none), oldest first, `MOCK_JOURNAL_PAGE` at most. */
  journalRead(session: string, before?: number): { entries: Entry[]; more: boolean } {
    if (!validSession(session)) return { entries: [], more: false };
    const all = this.readDisk()[session]?.entries ?? [];
    const older = all.filter((e) => before === undefined || e.seq < before);
    const entries = older.slice(-MOCK_JOURNAL_PAGE);
    return { entries, more: entries.length > 0 && entries[0].seq > 1 };
  }

  /** `journal_prune`: forget every session not in `keep`, and prune the steer queue alongside (`lib.rs::journal_prune`). */
  journalPrune(keep: readonly string[]): void {
    const j = this.readDisk();
    for (const k of Object.keys(j)) if (!keep.includes(k)) delete j[k];
    this.disk.setItem(CORE_DISK_KEY, JSON.stringify(j));
    this.queuePrune(keep);
  }

  // ---- chats: the record each one keeps for a page that loads later (`agent_chat/adopt.rs`) -------------------------------
  private chat(id: number): ChatRec | undefined {
    return this.proc.chats.find((c) => c.id === id);
  }

  /** The id the next `start` gives, so a caller can log it before the chat is made. */
  nextId(): number {
    return this.proc.nextChat + 1;
  }

  /** The folder and the agent's conversation id a chat was started with, for the stand-in agent a page that adopts it goes on with. */
  where(id: number): { cwd: string; agent: string } | null {
    const c = this.chat(id);
    return c ? { cwd: c.cwd, agent: c.agent } : null;
  }

  /** The conversation id the agent reported for chat `id` (`session.info`'s `agent_session`), or undefined before it did. */
  agentSession(id: number): string | undefined {
    const c = this.chat(id);
    for (const { e } of [...(c?.events ?? [])].reverse()) if (e.event === "session.info" && typeof e.agent_session === "string") return e.agent_session;
    return undefined;
  }

  /** The highest `m<n>` id of an answer the chat's record holds, 0 for none: the stand-in agent a page takes the chat up with goes on from it. */
  lastMessage(id: number): number {
    const c = this.chat(id);
    return Math.max(0, ...(c?.events ?? []).map(({ e }) => (e.event === "message" ? Number(/^m(\d+)$/.exec(String(e.id))?.[1]) || 0 : 0)));
  }

  /** A chat the page started for SESSIONS row `session`: its record is made and its id given. Throws past `MOCK_CHATS`. */
  start(agent: string, session: string, deliver: (ev: ChatEvent) => void, cwd = ""): number {
    if (this.proc.chats.length >= MOCK_CHATS) throw new Error(`the app is holding ${MOCK_CHATS} chats already`);
    const id = ++this.proc.nextChat;
    this.proc.chats.push({ id, session, agent, cwd, attached: true, exit: null, seq: 0, events: [], dropped: false, asks: {}, ends: [], notices: [], said: "", pulls: [] });
    this.out.set(id, deliver);
    this.save();
    return id;
  }

  list(): HeldChat[] {
    return this.proc.chats.map((c) => ({ id: c.id, session: c.session, agent: c.agent, exited: c.exit !== null }));
  }

  /** A chat's event as its recorder takes it (`Held::take`): numbered, its turn end's work raised, kept in the journal, and sent to
   *  the page that listens (none while a page loads). Returns what was sent. */
  record(id: number, ev: ChatEvent, away = false): ChatEvent {
    const c = this.chat(id);
    if (!c) return ev;
    // a replay is history the record and the journal hold already: it changes neither, so a second delivery of a turn end raises no
    // second effect or notice (the away hook may carry a page's replay back in)
    if (ev.replay === true) return ev;
    const e: ChatEvent = { ...ev };
    // An ask is stamped with the generation of its record before anything keeps or hears it, as `observed` in `agent_chat/live.rs` stamps
    // it (item 221c): the same ask emitted again while it waits keeps its generation, and a request id used again after its ask was over
    // gets a new one, so a press on the old ask cannot stand for the new.
    const asked = typeof e.request_id === "string" ? e.request_id : "";
    if (isAsk(e.event) && asked) {
      const waiting = c.asks[asked]?.e.ask_gen;
      if (typeof waiting === "number") e.ask_gen = waiting;
      else e.ask_gen = this.proc.askGen = (this.proc.askGen ?? 0) + 1;
    }
    // Each turn is numbered once for the process and stamped on its start and end, as `Turns::observe_stamp` does (item 221e): a lane's
    // own window names the number when it presses Stop.
    if (e.event === "turn.start") {
      c.turn = this.proc.turns = (this.proc.turns ?? 0) + 1;
      c.running = true;
      e.turn = c.turn;
      e.turn_id = this.rowId(c.turn);
    } else if (e.event === "turn.end") {
      c.running = false;
      if (typeof c.turn === "number") {
        e.turn = c.turn;
        e.turn_id = this.rowId(c.turn);
      }
    }
    this.keepStream(c, e);
    this.append(c.session, e);
    c.seq += 1;
    const n = c.seq;
    const kind = e.event;
    if (kind === "turn.start") {
      c.said = "";
      c.pulls = [];
      c.tests = [];
    } else if (kind === "tool.end") {
      if (c.pulls.length < MOCK_PULL_COMMANDS) {
        const p = pullCandidate(e);
        if (p) c.pulls.push(p);
      }
      const tests = (c.tests ??= []);
      const t = testCandidate(e);
      if (t) {
        while (tests.filter((x) => x.event === "tool.end").length >= MOCK_TEST_COMMANDS) {
          const pos = tests.findIndex((x) => x.event === "tool.end");
          if (pos < 0) break;
          tests.splice(pos, 1);
          while (tests[0]?.event === "tool.diff") tests.shift();
        }
        tests.push(t);
      }
    } else if (kind === "message") {
      const text = typeof e.text === "string" ? e.text : "";
      if (text.trim()) c.said = clip(text, MOCK_NOTICE_TEXT);
      e.chat_seq = n;
    } else if (kind === "turn.end") {
      e.chat_seq = n;
      e.outbox = this.ended(c.session, n, typeof e.outcome === "string" ? e.outcome : "", c.pulls, c.tests ?? []);
      c.pulls = [];
      c.tests = [];
      c.ends.push({ n, e: { ...e } });
      const error = typeof e.error === "string" ? e.error : "";
      c.notices.push({ n, notice: { outcome: String(e.outcome ?? ""), ...(error ? { error } : {}), text: c.said } });
      c.said = "";
      if (c.notices.length > MOCK_NOTICES) c.notices.splice(0, c.notices.length - MOCK_NOTICES);
      this.trimEnds(c);
    } else if (c.tests?.length && isLaneChange(e)) {
      if (c.tests[c.tests.length - 1]?.event !== "tool.diff") c.tests.push({ event: "tool.diff" });
    }
    const rid = typeof e.request_id === "string" ? e.request_id : "";
    if (isAsk(kind) && rid) c.asks[rid] = { n, e: { ...e } };
    else if (["prompt.expired", "approval.resolved", "clarify.resolved"].includes(kind)) delete c.asks[rid];
    c.events.push({ n, e: { ...e } });
    if (c.events.length > MOCK_CHAT_EVENTS) {
      c.events.splice(0, c.events.length - MOCK_CHAT_EVENTS);
      c.dropped = true;
    }
    this.save();
    if (!away && c.attached) this.out.get(id)?.(e);
    return e;
  }

  /** The running turn's words (item 221j), heard before the journal, as `Stream::observe` hears them: a numbered turn's start begins them,
   *  a message, a tool call or a question starts them again and is counted, a delta adds to them, the turn's end or the chat's drops them.
   *  The words are held and settled as `stream.rs` does them (`mockStream.ts`), so what the process state keeps is bounded, and what the
   *  window reads is written masked, the newest `MOCK_STREAM_MAX`. */
  private keepStream(c: ChatRec, e: ChatEvent): void {
    const kind = e.event;
    if (kind === "turn.start") c.stream = typeof e.turn_id === "string" ? emptyStream(e.turn_id, 0) : null;
    else if (kind === "turn.end" || kind === "exit") c.stream = null;
    else if (!c.stream) return;
    else if (kind === "message" || kind === "tool.start" || kind === "clarify.request") c.stream = emptyStream(c.stream.turn_id, c.stream.after + 1);
    else if (kind === "delta" && typeof e.text === "string") c.stream = pushStream(c.stream, e.text);
    else return;
    this.writeStream(c.session, c.stream ?? null);
  }
  private writeStream(session: string, stream: MockStream | null): void {
    const all = readStreams(this.disk);
    const read = stream ? readStream(stream) : null;
    if (stream && read) all[session] = { turn_id: stream.turn_id, after: stream.after, text: read.text, cut: read.cut };
    else delete all[session];
    try {
      this.disk.setItem(CORE_STREAM_KEY, JSON.stringify(all));
    } catch {
      /* no storage: the window then reads no words, as for a chat with none */
    }
  }

  /** How a Stop that names turn `turn` of chat `id` is judged (item 221f, `ChatSessions::stop_turn`): `stop` only while that very turn
   *  runs, `ended` while another runs, `not_running` with none. */
  /** Turn `n`'s row id, as the Rust core gives it (item 221g): main's store and the window's fold both name the turn's row by it. */
  private rowId(n: number): string {
    this.proc.mark ??= Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    return `ct-${this.proc.mark}-${n}`;
  }

  stopTurn(id: number, turn: number): "stop" | "ended" | "not_running" {
    const c = this.chat(id);
    if (!c?.running) return "not_running";
    return c.turn === turn ? "stop" : "ended";
  }

  /** The session of the chat that holds `session`, if the process has one: where a test's away events go. */
  chatOf(session: string): number | undefined {
    return this.proc.chats.find((c) => c.session === session)?.id;
  }

  /** The session id that chat `id` belongs to, if the process holds it. */
  chatSession(id: number): string | undefined {
    return this.chat(id)?.session;
  }

  /** The chat ended (the agent's exit): the record says so, and a page that adopts it is told. */
  exit(id: number, code: number | null, error: string, away = false): void {
    const c = this.chat(id);
    if (!c) return;
    // a chat whose program ended runs no turn (`Turns::ended`)
    c.running = false;
    c.exit = { code, error };
    if (c.stream) {
      c.stream = null;
      this.writeStream(c.session, null);
    }
    // the journal keeps the exit as `agent_chat` writes one: the fold reads it as the end of a turn that never sent its own
    this.append(c.session, { event: "exit", code, error });
    this.save();
    if (!away && c.attached) this.out.get(id)?.({ event: "exit", code, error });
  }

  /** An answer to chat `id`'s ask `requestId` was decided (`ChatSessions::answer`, item 221d): the journal keeps one `ask.decided` line
   *  naming the exact ask by its generation, before the answer goes to the agent, so a lane's own window learns the ask is over. An ask
   *  the core holds no record of (it is over already) adds nothing. The mock decides on the page's press alone: a second press of an
   *  ask still waiting, which approval-core refuses in the Rust core, is not refused here. */
  decided(id: number, requestId: string, option: string, answer?: unknown): void {
    const c = this.chat(id);
    const gen = c?.asks[requestId]?.e.ask_gen;
    if (!c || typeof gen !== "number") return;
    (c.decidedAsks ??= new Set()).add(`${requestId}:${gen}`);
    // a question's answer words are kept on the line (item 221e), as the person's own messages are, and masked with them
    this.append(c.session, { event: "ask.decided", request_id: requestId, ask_gen: gen, option, ...(answer === undefined ? {} : { answer }) });
    this.save();
  }

  /** Main's page gives the words it reads under a command for `session`'s ask (`ChatSessions::lane_says`, item 221i): one `ask.says` line
   *  per ask and generation, masked as the journal masks, and only while that very ask waits. The mock keeps at most `SAYS_LINES` lines. */
  says(session: string, requestId: string, askGen: number, lines: readonly string[]): "kept" | "already" | "gone" | "empty" {
    const c = this.proc.chats.find((x) => x.session === session && !x.exit);
    const kept = lines.filter((l) => l.trim() !== "").slice(0, 4);
    if (!c) return "gone";
    if (kept.length === 0) return "empty";
    const key = `${requestId}:${askGen}`;
    if (c.asks[requestId]?.e.ask_gen !== askGen || c.decidedAsks?.has(key)) return "gone";
    if (c.saidAsks?.has(key)) return "already";
    (c.saidAsks ??= new Set()).add(key);
    this.append(c.session, { event: "ask.says", request_id: requestId, ask_gen: askGen, says: kept });
    this.save();
    return "kept";
  }

  /** Main's page takes `session`'s messages a lane's own window held for it (item 221e, `LaneHeld::take`): each is marked going for page
   *  `page` before it is returned, and one an older page took and never settled becomes unconfirmed. The stood-in shell of the window's
   *  page (e2e/window-core.spec.ts) holds them under `CORE_HELD_KEY`, in the browser's local storage both pages share. */
  laneTake(session: string, page: string): { session: string; command_id: string; text: string }[] {
    const all = readHeld(this.disk);
    const out: { session: string; command_id: string; text: string }[] = [];
    for (const r of all) {
      if (r.session !== session) continue;
      if (r.state === "going" && r.page !== page) r.state = "unconfirmed";
      else if (r.state === "held") {
        r.state = "going";
        r.page = page;
        out.push({ session: r.session, command_id: r.command_id, text: r.text ?? "" });
      }
    }
    this.disk.setItem(CORE_HELD_KEY, JSON.stringify(all));
    return out;
  }

  /** Main's page `page` says what became of a held message it took (`LaneHeld::settle`): only that page, once. */
  laneSettle(session: string, commandId: string, page: string, sent: boolean): void {
    const all = readHeld(this.disk);
    const r = all.find((x) => x.session === session && x.command_id === commandId);
    if (!r || r.state !== "going" || r.page !== page) return;
    r.state = sent ? "with_main" : "not_sent";
    if (sent) delete r.text;
    this.disk.setItem(CORE_HELD_KEY, JSON.stringify(all));
  }

  /** What the person sent, once the chat took it (`ChatSessions::input`): the journal alone keeps it, never the chat's record. */
  userMessage(id: number, text: string, bubble: string): void {
    const c = this.chat(id);
    if (c) this.append(c.session, { event: "user.message", id: bubble, text });
    this.save();
  }

  /** Record a steer-queue message drained while no page listens (`adopt.rs::record_away_user_message`): kept in the journal and in
   *  the chat's replay ring so the adopting page draws the user bubble once. */
  recordAwayUserMessage(id: number, bubble: string, text: string): void {
    const c = this.chat(id);
    if (!c) return;
    this.append(c.session, { event: "user.message", id: bubble, text });
    if (!c.attached) {
      c.seq += 1;
      c.events.push({ n: c.seq, e: { event: "user.message", id: bubble, text: maskSecrets(text) } });
      if (c.events.length > MOCK_CHAT_EVENTS) {
        c.events.splice(0, c.events.length - MOCK_CHAT_EVENTS);
        c.dropped = true;
      }
    }
    this.save();
  }

  /** Keep only the newest `MOCK_HELD_ENDS` ends whose work the outbox holds, and every end whose notice still waits. */
  private trimEnds(c: ChatRec) {
    const waiting = c.notices.map((x) => x.n);
    const holding = c.ends.map((x) => x.n).filter((n) => this.holds(c.session, n));
    c.ends = c.ends.filter((x) => holding.includes(x.n) || waiting.includes(x.n));
    let held = c.ends.filter((x) => holding.includes(x.n)).length;
    c.ends = c.ends.filter((x) => {
      if (holding.includes(x.n) && !waiting.includes(x.n) && held > MOCK_HELD_ENDS) {
        held -= 1;
        return false;
      }
      return true;
    });
  }

  /** `chat_adopt`: the record as a replay, `session.kept` first and `session.live` last, then the exit if the chat ended. Refused while a
   *  page listens on it. The caller then wires the chat's live events to `deliver`. */
  adopt(id: number, session: string, deliver: (ev: ChatEvent) => void): ChatEvent[] {
    const c = this.chat(id);
    if (!c || c.session !== session) throw new Error("no such session");
    if (c.attached) throw new Error("the chat is already taken up");
    const at = (n: number) => ({ replay: true, daemon_event: `chat-${id}:${n}` });
    const chosen: { n: number; e: ChatEvent }[] = c.dropped
      ? [
          ...Object.values(c.asks),
          ...c.ends.filter((x) => this.holds(c.session, x.n) || c.notices.some((m) => m.n === x.n)),
        ].sort((a, b) => a.n - b.n)
      : // an open ask is replayed once, as its latest version (the stored ordinal), as `adopt.rs` compares it
        c.events.filter(({ n, e }) => !isAsk(e.event) || c.asks[String(e.request_id)]?.n === n);
    const replay: ChatEvent[] = chosen.map(({ n, e }) => ({
      ...e,
      ...at(n),
      // a turn end whose notice no page took: the adopting page takes it, once
      ...(e.event === "turn.end" && c.notices.some((m) => m.n === n) ? { notice: true } : {}),
    }));
    c.attached = true;
    this.out.set(id, deliver);
    this.save();
    const out: ChatEvent[] = [{ event: "session.kept", history_missing: c.dropped, idle: false, adopted: true, local: true }, ...replay, { event: "session.live" }];
    if (c.exit) out.push({ event: "exit", code: c.exit.code, error: c.exit.error });
    return out;
  }

  /** `chat_notice`: the notice of the turn end numbered `seq`, to the first page that asks and never again. */
  takeNotice(id: number, seq: number): TurnNotice | null {
    const c = this.chat(id);
    const at = c?.notices.findIndex((x) => x.n === seq) ?? -1;
    if (!c || at < 0) return null;
    const before = { notices: [...c.notices], ends: [...c.ends] };
    const [taken] = c.notices.splice(at, 1);
    this.trimEnds(c);
    this.saveClaim(() => {
      c.notices = before.notices;
      c.ends = before.ends;
    });
    return taken.notice;
  }

  /** The chat is closed: its record and any waiting steer-queue items go. */
  close(id: number): void {
    // the chat's running turn's words go with it (item 221j)
    const closing = this.chat(id);
    if (closing?.stream) this.writeStream(closing.session, null);
    if (closing) this.queueClearSession(closing.session);
    this.proc.chats = this.proc.chats.filter((c) => c.id !== id);
    this.out.delete(id);
    this.save();
  }

  /** A page's `reset`: every chat but those of the sessions in `keep` is closed, as `chat_close_all` closes them. */
  closeAll(keep: readonly string[] = []): void {
    for (const c of [...this.proc.chats]) if (!keep.includes(c.session)) this.close(c.id);
  }

  // ---- the outbox (`session_core/outbox.rs`) -----------------------------------------------------------------------------
  /** `TurnEnd::ended`: the effects only the page can run, raised once each, plus `pull_link` and `test_lines` when relevant. */
  private ended(session: string, turn: number, outcome: string, pulls: ChatEvent[], tests: ChatEvent[] = []): string[] {
    const kinds: Kind[] = ["finished", "agent_title", "branch", ...(outcome === "done" ? (["title_run"] as Kind[]) : [])];
    const ids = kinds.map((k) => this.raise(session, turn, k, outcome, null));
    if (pulls.length) ids.push(this.raise(session, turn, "pull_link", outcome, { commands: pulls }));
    if (tests.length) ids.push(this.raise(session, turn, "test_lines", outcome, { events: tests }));
    return ids;
  }
  private raise(session: string, turn: number, kind: Kind, outcome: string, payload: unknown): string {
    const id = `${session}:${turn}:${kind}`;
    const completed = this.proc.completed ?? [];
    if (this.proc.effects.some((x) => x.id === id) || completed.includes(id)) return id;
    this.proc.effects.push({ id, session, turn, kind, outcome, page: 0, payload });
    // Past the session's bound the oldest reads go first, then non-cards, keeping unsettled cards last (matching `outbox.rs`).
    while (this.proc.effects.filter((x) => x.session === session).length > MOCK_SESSION_EFFECTS) {
      const mine = this.proc.effects.filter((x) => x.session === session);
      const victim = mine.find((x) => classOf(x.kind) === "reads") ?? mine.find((x) => classOf(x.kind) !== "card") ?? mine[0];
      if (!victim) break;
      this.proc.effects = this.proc.effects.filter((y) => y !== victim);
    }
    return id;
  }
  private holds(session: string, turn: number): boolean {
    return this.proc.effects.some((x) => x.session === session && x.turn === turn);
  }

  /** `core_outbox_post`: page posts a card or acting step into the outbox under the same rules as `outbox.rs`. */
  postWork(session: string, turn: number, kind: Kind, outcome: string, payload: unknown = null): string {
    if (!validSession(session)) throw new Error("no such session");
    const id = this.raise(session, turn, kind, outcome, payload);
    this.save();
    return id;
  }

  /** `core_outbox_settle`: decide a card once under `commandId`, returning its receipt (`outbox.rs::settle`). */
  settleWork(id: string, commandId: string, answer: string): Receipt {
    const known = commandId.length > 0 && commandId.length <= MOCK_COMMAND_ID_MAX;
    const receipts = (this.proc.receipts ??= {});
    const order = (this.proc.receiptOrder ??= []);
    if (known && receipts[commandId]) return receipts[commandId];
    const item = this.proc.effects.find((x) => x.id === id);
    let receipt: Receipt;
    if (!item) receipt = { status: "refused", code: "not_found", answer: null };
    else if (classOf(item.kind) !== "card") receipt = { status: "refused", code: "not_a_card", answer: null };
    else if (item.answer !== undefined && item.answer !== null) receipt = { status: "refused", code: "already_decided", answer: item.answer };
    else {
      item.answer = answer;
      item.page = this.proc.pageSeq;
      item.uncertain = false;
      receipt = { status: "accepted", answer };
    }
    if (known) {
      receipts[commandId] = receipt;
      order.push(commandId);
      while (order.length > MOCK_RECEIPTS) {
        const old = order.shift();
        if (old) delete receipts[old];
      }
    }
    this.save();
    return receipt;
  }

  /** `core_outbox_take`: what waits for `session`, each marked taken by this page before it is handed over. `again`: the last take got
   *  no answer, so the reading work this page already holds is handed over once more. */
  takeWork(session: string, again = false): Effect[] {
    const out: Effect[] = [];
    for (const x of this.proc.effects) {
      if (x.session !== session) continue;
      const cls = classOf(x.kind);
      let state: State | null = null;
      if (x.uncertain) {
        state = "uncertain";
      } else if (x.answer !== undefined && x.answer !== null) {
        if (x.page === 0) state = "uncertain";
      } else if (x.page === 0) {
        x.page = this.proc.pageSeq;
        state = "taken";
      } else if (again && x.page === this.proc.pageSeq && cls === "reads") {
        state = "taken";
      }
      if (!state) continue;
      out.push({ id: x.id, session: x.session, turn: x.turn, kind: x.kind, class: cls, outcome: x.outcome, state, payload: x.payload, answer: x.answer ?? null });
    }
    this.save();
    return out;
  }

  /** `core_outbox_done`: forget effects finished by this page (or uncertain); an unsettled card cannot be marked done (`outbox.rs`). */
  doneWork(ids: readonly string[]): void {
    const before = this.proc.effects;
    const beforeCompleted = [...(this.proc.completed ?? [])];
    const completed = (this.proc.completed ??= []);
    const removable = new Set<string>();
    for (const x of before) {
      if (!ids.includes(x.id)) continue;
      const cls = classOf(x.kind);
      const finished = x.uncertain === true
        || (cls === "card" && x.answer !== undefined && x.answer !== null && (x.page === 0 || x.page === this.proc.pageSeq))
        || (cls !== "card" && x.page === this.proc.pageSeq);
      if (finished) {
        removable.add(x.id);
        if (!completed.includes(x.id)) completed.push(x.id);
      }
    }
    while (completed.length > MOCK_COMPLETED) completed.shift();
    this.proc.effects = before.filter((x) => !removable.has(x.id));
    this.saveClaim(() => {
      this.proc.effects = before;
      this.proc.completed = beforeCompleted;
    });
  }

  /** A page's load (`Outbox::page_gone`): reads wait again, acts become uncertain, unsettled cards wait again, settled cards whose
   *  carrying-out was cut short become uncertain. */
  releaseOlderPages(): void {
    for (const x of this.proc.effects) {
      if (x.page === 0 || x.page >= this.proc.pageSeq) continue;
      const cls = classOf(x.kind);
      x.page = 0;
      if (cls === "acts" || (cls === "card" && x.answer !== undefined && x.answer !== null)) x.uncertain = true;
    }
    this.save();
  }

  // ---- the steer queue (`session_core/steer_queue.rs`, item 219b) -------------------------------------------------------
  /** Hold message `id` in session `session`'s core steer queue, enforcing the same bounds as `steer_queue.rs`. */
  queueHold(session: string, id: string, text: string, images: readonly string[] = []): QueueHoldResult {
    if (!validSession(session) || !id || id.length > MOCK_QUEUE_ID_MAX || text.length > MOCK_QUEUE_TEXT_MAX || images.length > MOCK_QUEUE_IMAGES_MAX) {
      return { status: "refused", code: "invalid" };
    }
    const map = (this.proc.steerQueue ??= {});
    let total = 0;
    for (const q of Object.values(map)) total += q.length;
    if (total >= MOCK_QUEUE_MAX_TOTAL) return { status: "refused", code: "full" };
    const q = (map[session] ??= []);
    if (q.some((x) => x.id === id)) return { status: "refused", code: "duplicate" };
    if (q.length >= MOCK_QUEUE_MAX_PER_SESSION) return { status: "refused", code: "full" };
    q.push({ id, text, images: [...images], gen: this.proc.steerGen ?? 0 });
    this.save();
    return { status: "held", id };
  }

  /** List waiting messages held by the core for `session` in FIFO order. */
  queueList(session: string): SteerItem[] {
    return (this.proc.steerQueue?.[session] ?? []).map(({ id, text, images }) => ({ id, text, images: [...images] }));
  }

  /** Whether generation `gen` is still current (no deliberate sign-out since it was held, #1180). */
  isSteerGenCurrent(gen: number): boolean {
    return (this.proc.steerGen ?? 0) === gen;
  }

  /** Clear every waiting message and bump the sign-out generation (#1180), emitting `message.dropped` for live chats. */
  queueClear(): { session: string; id: string }[] {
    this.proc.steerGen = (this.proc.steerGen ?? 0) + 1;
    const dropped: { session: string; id: string }[] = [];
    for (const [session, q] of Object.entries(this.proc.steerQueue ?? {})) {
      for (const item of q) dropped.push({ session, id: item.id });
    }
    this.proc.steerQueue = {};
    this.proc.steerSendingNow = {};
    this.save();
    for (const d of dropped) {
      const chatId = this.chatOf(d.session);
      if (chatId !== undefined) this.record(chatId, { event: "message.dropped", id: d.id });
    }
    return dropped;
  }

  /** Drop waiting steer-queue items for one closed session. */
  queueClearSession(session: string): void {
    if (this.proc.steerQueue) delete this.proc.steerQueue[session];
    if (this.proc.steerSendingNow) delete this.proc.steerSendingNow[session];
    this.save();
  }

  /** Forget waiting steer-queue items for sessions not in `keep`. */
  queuePrune(keep: readonly string[]): void {
    if (this.proc.steerQueue) {
      for (const s of Object.keys(this.proc.steerQueue)) if (!keep.includes(s)) delete this.proc.steerQueue[s];
    }
    if (this.proc.steerSendingNow) {
      for (const s of Object.keys(this.proc.steerSendingNow)) if (!keep.includes(s)) delete this.proc.steerSendingNow[s];
    }
    this.save();
  }

  /** Apply `choice` (`now` | `steer` | `edit` | `delete`) to waiting message `id` in `session`, enforcing #1122 and #1180 atomically. */
  queuePick(
    chatId: number,
    session: string,
    id: string,
    choice: QueueChoice,
    steers: boolean,
  ): { outcome: QueuePickOutcome; steerText?: string; interrupt?: boolean } {
    const q = this.proc.steerQueue?.[session];
    const idx = q?.findIndex((x) => x.id === id) ?? -1;
    if (!q || idx < 0) return { outcome: { status: "not_found" } };
    const item = q[idx];
    if (choice === "edit" || choice === "delete") {
      q.splice(idx, 1);
      if (!q.length) delete this.proc.steerQueue![session];
      this.save();
      return { outcome: { status: "removed", text: item.text } };
    }
    const gen = this.proc.steerGen ?? 0;
    if (item.gen !== gen) return { outcome: { status: "stale_gen" } };
    const c = this.chat(chatId);
    // UX E08 (#1122): if the running turn ended mid-click, drop the held row and return its text for editBack without sending or interrupting.
    if (!c?.running) {
      q.splice(idx, 1);
      if (!q.length) delete this.proc.steerQueue![session];
      this.save();
      return { outcome: { status: "turn_ended", text: item.text } };
    }
    if (choice === "now") {
      q.splice(idx, 1);
      q.unshift(item);
      const nowMap = (this.proc.steerSendingNow ??= {});
      if (nowMap[session] === gen) {
        this.save();
        return { outcome: { status: "front" } };
      }
      nowMap[session] = gen;
      this.save();
      return { outcome: { status: "interrupt" }, interrupt: true };
    }
    if (!steers) return { outcome: { status: "unsupported" } };
    if (item.images.length > 0) {
      q.splice(idx, 1);
      q.unshift(item);
      this.save();
      return { outcome: { status: "front" } };
    }
    q.splice(idx, 1);
    if (!q.length) delete this.proc.steerQueue![session];
    this.save();
    return { outcome: { status: "steered" }, steerText: item.text };
  }

  /** Roll back a `now` interrupt mark when `chatInput(interrupt)` fails. */
  queueCancelSendingNow(session: string): void {
    if (this.proc.steerSendingNow) delete this.proc.steerSendingNow[session];
    this.save();
  }

  /** Put a message back at the front of `session`'s steer queue (e.g. when `steer` input failed). */
  queuePutFront(session: string, id: string, text: string, images: readonly string[] = []): void {
    const map = (this.proc.steerQueue ??= {});
    const q = (map[session] ??= []);
    q.unshift({ id, text, images: [...images], gen: this.proc.steerGen ?? 0 });
    this.save();
  }

  /** Decide what happens to `session`'s steer queue when a turn ends (`SteerQueue::on_turn_end`). */
  onTurnEndQueue(session: string, interrupted: boolean): { kind: "none" } | { kind: "drop"; ids: string[] } | { kind: "send"; item: SteerItem; gen: number } {
    const gen = this.proc.steerGen ?? 0;
    const nowGen = this.proc.steerSendingNow?.[session];
    if (this.proc.steerSendingNow) delete this.proc.steerSendingNow[session];
    const wasNow = nowGen !== undefined && nowGen === gen;
    const q = this.proc.steerQueue?.[session];
    if (!q?.length) {
      this.save();
      return { kind: "none" };
    }
    if (interrupted && !wasNow) {
      const ids = q.map((x) => x.id);
      delete this.proc.steerQueue![session];
      this.save();
      return { kind: "drop", ids };
    }
    const next = q.shift()!;
    if (!q.length) delete this.proc.steerQueue![session];
    this.save();
    if (next.gen !== gen) return { kind: "none" };
    return { kind: "send", item: { id: next.id, text: next.text, images: [...next.images] }, gen: next.gen };
  }

  // ---- the durable session table (`session_core/table.rs`, item 218b) ---------------------------------------------------
  private readTableDisk(): { v: number; saved: boolean; at: number; manualHold: boolean; list: Record<string, unknown>[] } {
    try {
      const raw = this.disk.getItem(CORE_TABLE_KEY);
      if (!raw) return { v: 1, saved: false, at: 0, manualHold: false, list: [] };
      const parsed = JSON.parse(raw) as { v?: number; saved?: boolean; at?: number; manualHold?: boolean; list?: unknown[] };
      if (parsed && parsed.v === 1 && Array.isArray(parsed.list)) {
        return {
          v: 1,
          saved: parsed.saved === true,
          at: typeof parsed.at === "number" ? parsed.at : 0,
          manualHold: parsed.manualHold === true,
          list: parsed.list.filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && !Array.isArray(r)),
        };
      }
    } catch {
      /* corrupt table reads as unsaved */
    }
    return { v: 1, saved: false, at: 0, manualHold: false, list: [] };
  }

  private writeTableDisk(t: { v: number; saved: boolean; at: number; manualHold: boolean; list: Record<string, unknown>[] }): CoreSessions {
    this.disk.setItem(CORE_TABLE_KEY, JSON.stringify(t));
    return { v: t.v, saved: t.saved, at: t.at, list: t.list };
  }

  /** `core_sessions_read`: read the mock core's durable session table. */
  sessionsRead(): CoreSessions {
    const t = this.readTableDisk();
    return { v: t.v, saved: t.saved, at: t.at, list: t.list };
  }

  /** Whether `set_hold` is currently enabled in the mock core's durable session table. */
  manualHold(): boolean {
    return this.readTableDisk().manualHold;
  }

  /** `core_sessions_save`: whole-list save with monotonic `at` and secret masking. */
  sessionsSave(at: number, list: unknown[]): CoreSessions {
    const cur = this.readTableDisk();
    if (cur.saved && at < cur.at) return { v: cur.v, saved: cur.saved, at: cur.at, list: cur.list };
    const clean = list
      .filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && !Array.isArray(r) && typeof (r as { id?: unknown }).id === "string")
      .map((r) => masked(r) as Record<string, unknown>);
    return this.writeTableDisk({ ...cur, saved: true, at, list: clean });
  }

  /** `core_session_command`: immediate targeted session mutation with masking and `session.*` journalling. */
  sessionCommand(at: number, command: SessionCommand): CoreSessions {
    const cur = this.readTableDisk();
    const nextAt = Math.max(at, cur.at + 1);
    const list = [...cur.list];
    let journalEv: { session: string; event: string } | null = null;
    switch (command.kind) {
      case "upsert": {
        const rec = masked(command.record) as Record<string, unknown>;
        const id = typeof rec.id === "string" ? rec.id : "";
        if (!id) throw new Error("session record has no id");
        const idx = list.findIndex((x) => x.id === id);
        if (idx >= 0) {
          list[idx] = rec;
          journalEv = { session: id, event: "session.updated" };
        } else {
          list.unshift(rec);
          journalEv = { session: id, event: "session.created" };
        }
        break;
      }
      case "patch": {
        const idx = list.findIndex((x) => x.id === command.id);
        if (idx >= 0) {
          const updated: Record<string, unknown> = { ...list[idx] };
          for (const [k, v] of Object.entries(command.patch)) {
            if (v === null) delete updated[k];
            else updated[k] = masked(v, k);
          }
          list[idx] = updated;
          journalEv = { session: command.id, event: "session.updated" };
        }
        break;
      }
      case "remove": {
        const before = list.length;
        const filtered = list.filter((x) => x.id !== command.id);
        if (filtered.length !== before) {
          list.length = 0;
          list.push(...filtered);
          journalEv = { session: command.id, event: "session.removed" };
        }
        break;
      }
      case "move": {
        if (command.id !== command.to) {
          const fromIdx = list.findIndex((x) => x.id === command.id);
          if (fromIdx >= 0 && list.some((x) => x.id === command.to)) {
            const [item] = list.splice(fromIdx, 1);
            const toIdx = list.findIndex((x) => x.id === command.to);
            if (toIdx >= 0) {
              list.splice(command.after ? toIdx + 1 : toIdx, 0, item);
              journalEv = { session: command.id, event: "session.moved" };
            }
          }
        }
        break;
      }
      case "replace": {
        const clean = command.list
          .filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && !Array.isArray(r) && typeof (r as { id?: unknown }).id === "string")
          .map((r) => masked(r) as Record<string, unknown>);
        list.length = 0;
        list.push(...clean);
        break;
      }
      case "set_hold": {
        return this.writeTableDisk({ ...cur, saved: cur.saved, at: nextAt, manualHold: command.hold });
      }
    }
    const res = this.writeTableDisk({ ...cur, saved: true, at: nextAt, list });
    if (journalEv) this.append(journalEv.session, { event: journalEv.event });
    this.save();
    return res;
  }

  /** The greeting (`core_hello`): the process's own token and the newest cursor. */
  hello(): { protocol: number; started: string; cursor: number; page: number } {
    return { protocol: 1, started: this.proc.started, cursor: this.proc.cursor, page: this.proc.pageSeq };
  }
}
