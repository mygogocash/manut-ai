// The second window's own reading of the core (item 221b): it subscribes to the journal for the one session its lane is, folds what
// comes with the same fold main's restore uses (`sessions/journalFold.ts`, the store's reducer on a chat of its own), and turns the rows
// into the view's words with the same functions main's projection uses (`laneWords.ts`). So while main's page reloads, and main's
// snapshot is not answering, the window still shows the conversation as it goes on.
//
// It acts on nothing. The fold runs no dial, watcher, title or notification, and nothing here calls anything but the core's two reads,
// so an entry heard twice, or a turn's end replayed in a catch-up, changes no more than what is drawn (rule 3).
import { Channel, invoke } from "@tauri-apps/api/core";
import { foldJournalItems } from "../sessions/journalFold";
import type { Delivered, Entry, Hello, Subscribed } from "../sessions/journalProtocol.gen";
import { wordRow } from "./laneWords";
import { LIMITS, type ViewItem } from "./protocol";

/** The most entries the window keeps of its session: the core sends at most this many in one catch-up (`WINDOW_CATCH_UP` in
 *  `session_core/journal.rs`), and past it, live, the oldest goes and the view says it shows only the latest part. */
export const FEED_ENTRIES = 2_000;
/** How many times the window asks the core before it says it cannot read it, and how long it waits between. A window opened a moment
 *  before the shell registered it is refused at first, and the next try is answered. */
export const START_TRIES = 5;
export const RETRY_MS = 1_000;

/** The core's two reads a window may make (`core_hello`, `core_subscribe`); the shell narrows the second to the window's own lane. */
export interface CoreReader {
  hello(): Promise<Hello>;
  subscribe(page: number, after: number, started: string, onEvent: (d: Delivered) => void): Promise<Subscribed>;
}

export const shellCore: CoreReader = {
  hello: () => invoke<Hello>("core_hello"),
  subscribe(page, after, started, onEvent) {
    const channel = new Channel<Delivered>();
    channel.onmessage = onEvent;
    return invoke<Subscribed>("core_subscribe", { page, after, started, onEvent: channel });
  },
};

/** What the feed holds: `reading` until the core answered, `live` after, `failed` once every try was refused. `rows` is the newest
 *  `LIMITS.items` rows of words; `cut` says older entries of this run were left out. */
export interface FeedState {
  readonly status: "reading" | "live" | "failed";
  readonly rows: readonly ViewItem[];
  readonly cut: boolean;
}

export interface CoreFeed {
  getSnapshot(): FeedState;
  subscribe(listener: () => void): () => void;
  /** Ends the feed: nothing it was waiting for, and nothing the core still sends on its channel, changes it after this. */
  stop(): void;
}

const READING: FeedState = Object.freeze({ status: "reading", rows: Object.freeze([]), cut: false });

export interface FeedOptions {
  readonly retryMs?: number;
  /** When to tell listeners that entries came, once for a burst; a test tells them at once. */
  readonly later?: (tell: () => void) => void;
}

/** The rows the window draws from `entries` of one session, oldest first: at most `LIMITS.items`, the newest. */
export function rowsOf(entries: readonly Entry[]): ViewItem[] {
  const rows: ViewItem[] = [];
  for (const item of foldJournalItems(entries)) {
    const row = wordRow(item);
    if (row) rows.push(row);
  }
  return rows.slice(-LIMITS.items);
}

export function createCoreFeed(session: string, reader: CoreReader = shellCore, options: FeedOptions = {}): CoreFeed {
  const retryMs = options.retryMs ?? RETRY_MS;
  const later = options.later ?? queueMicrotask;
  let state = READING;
  let status: FeedState["status"] = "reading";
  let entries: Entry[] = [];
  // the newest cursor folded, of run `started`: an entry at or before it was had already and is passed over
  let last = 0;
  let started: string | null = null;
  let cut = false;
  // Entries came since the rows were last folded. The fold runs when the rows are read, and the lane reads them only while main's
  // snapshot is not answering, so a window whose main answers folds nothing (a fold of a long session takes milliseconds).
  let dirty = false;
  // Each start, and the stop, takes the next generation; whatever answers for an older one is dropped (rule 1).
  let generation = 0;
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
      cut = true;
    }
    dirty = true;
    changed(mine);
  };
  const start = async (tries: number) => {
    const mine = ++generation;
    try {
      const hello = await reader.hello();
      if (mine !== generation) return;
      // another run of the app's process numbers its cursors anew: what this feed held is folded again from that run's catch-up
      if (started !== null && hello.started !== started) {
        entries = [];
        last = 0;
        cut = false;
        dirty = true;
      }
      started = hello.started;
      const sub = await reader.subscribe(hello.page, last, hello.started, heard(mine));
      if (mine !== generation) return;
      if (sub.missing.includes(session)) cut = true;
      status = "live";
      dirty = true;
      tell();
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

  return {
    getSnapshot() {
      if (dirty) {
        dirty = false;
        // a feed that could not read the core keeps the rows it had read before, never an empty list in their place (rule 2)
        state = { status, rows: status === "failed" ? state.rows : rowsOf(entries), cut };
      }
      return state;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    stop() {
      generation++;
      if (timer) clearTimeout(timer);
      timer = null;
      listeners.clear();
    },
  };
}

/** The lane's rows while main's snapshot is not answering (`stale`): the snapshot's rows older than the first one the core's fold also
 *  holds, then the fold's rows, which are this run's and newer, then the snapshot's asks after that point, which the fold keeps no card
 *  of. With no row in common the fold is wholly newer than the snapshot (a restored chat's rows carry other ids), so it follows all of
 *  it. Nothing is shown twice: a row the fold holds is drawn from the fold alone. At most `LIMITS.items` rows, the newest. */
export function withCore(items: readonly ViewItem[], rows: readonly ViewItem[]): readonly ViewItem[] {
  if (!rows.length) return items;
  const folded = new Set(rows.map((r) => r.itemId));
  const first = items.findIndex((i) => folded.has(i.itemId));
  const older = (first === -1 ? items : items.slice(0, first)).filter((i) => !folded.has(i.itemId));
  const asks = first === -1 ? [] : items.slice(first).filter((i) => i.kind === "ask" && !folded.has(i.itemId));
  return [...older, ...rows, ...asks].slice(-LIMITS.items);
}
