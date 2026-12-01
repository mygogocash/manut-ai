import type { WindowBridge } from "./bridge";
import { decodeReceipt, type Action, type Intent, type Receipt, type Refusal, type Result, type Snapshot, type SnapshotIdentity, type ViewItem } from "./protocol";
import type { ViewState } from "./viewClient";

// What a person does in a lane's window, as checked intents for main to carry out (item 163g, docs/second-window.md "A small shell
// bridge, not arbitrary remote method calls"). Nothing here sends a message, stops an agent or answers an ask: it asks main to, through
// the shell's mailbox, and then reads what became of the request. The composer's words are the owner's draft: they are passed to main
// as typed, and a move back to main finds them there.
//
// A message goes once. Each action is one operation with an id of its own; a press while one is going is no second operation; an intent the
// shell refuses before it queued it, or main refuses before it began, had no effect and may be made again against what the view now
// holds; and an outcome nobody can know (the answer was lost, or main did not finish in time) is never tried again by itself.
// This module imports nothing of the owner, so it is part of a secondary's page.

/** Typing reaches main this long after the last key, so a burst of keys is one draft intent and not one for each. Each one is a new view
 *  of the lane that main publishes. */
export const DRAFT_MS = 300;
/** And at least this often while the person keeps typing, so a window that goes loses at most this much of what was typed. */
export const DRAFT_MAX_MS = 1_500;
/** By when main must have begun an intent, or it refuses it with no effect. The shell allows 30 s at most (`startWindowMs`). */
export const DEADLINE_MS = 15_000;
/** How long the page waits for main to finish an intent it has begun. Past it the outcome is unknown, and nothing is sent again. */
export const SETTLE_MS = 20_000;
/** How often a refused-before-it-began intent is made again against a view read again. */
const ATTEMPTS = 3;
/** How long a return waits for the words in the box to reach main before it gives up and leaves the lane where it is. */
export const FLUSH_MS = 3_000;
/** The most the box holds, which is what main's own draft keeps (app/drafts.ts, held equal by laneActions.test.ts). */
export const MAX_DRAFT_CHARS = 20_000;

/** What became of one action. `done` is main's word that it carried it out; `refused` that it did nothing; `unknown` that it may or may not
 *  have; and `unavailable` that the view could not carry it at all, so nothing was asked. */
export type Outcome =
  | { readonly kind: "done" }
  | { readonly kind: "refused"; readonly reason: Refusal }
  | { readonly kind: "unknown" }
  | { readonly kind: "unavailable" };

/** What a person is told beside the box, by the key `second.note*` of its words. */
export type BoxNote = "not_sent" | "unconfirmed" | "not_saved" | "nothing_to_stop" | "return_failed";
/** What a person is told beside an ask's buttons. */
export type AskNote = "not_taken" | "unconfirmed";

export interface LaneState {
  /** What the box shows. Typed here, and held by main as the lane's draft. */
  readonly text: string;
  /** A send is going: Send is not offered again until it ends, so a second press is no second message. */
  readonly sending: boolean;
  readonly stopping: boolean;
  /** Return was asked for and main took it: the window is about to close. */
  readonly returning: boolean;
  readonly note: BoxNote | null;
  /** The asks whose answer is going. */
  readonly answering: readonly string[];
  readonly askNotes: Readonly<Record<string, AskNote>>;
}

export interface LaneActions {
  getState(): LaneState;
  subscribe(listener: () => void): () => void;
  /** The box's text changed. Held here at once, and passed on to main as the draft shortly. */
  type(text: string): void;
  /** Sends the box's words. One at a time: a press while a send is going does nothing. */
  send(): Promise<Outcome>;
  stop(): Promise<Outcome>;
  /** Answers an ask with one of the choices it offers. One at a time for each ask. */
  answer(itemId: string, choiceId: string): Promise<Outcome>;
  /** Passes on any words not yet held by main, then asks main to give the lane back. The lane is not returned when the words could not be
   *  passed on, since the window would take them with it. */
  giveBack(): Promise<Outcome>;
  /** Ends the timers. The words typed and not yet passed on are not sent from here once it is called. */
  dispose(): void;
}

interface LaneActionsDeps {
  readonly client: {
    getSnapshot(): ViewState;
    send(input: unknown): Promise<Result<Receipt>>;
    resync(): Promise<void>;
  };
  /** For reading the receipt of an intent that was queued. */
  readonly bridge: Pick<WindowBridge, "receipt">;
  /** What main held as the lane's draft in the first view this page got, which is what the box starts with. After that the box is the
   *  only thing that changes it, so a later view's words (which main masks) are never taken back into the box. */
  readonly draft: string;
  readonly now?: () => number;
}

// Refusals that mean the intent was not carried out and the view was simply older than main's: read it again and make the intent against
// what it holds. Every other refusal is passed on as it is.
const AGAIN: ReadonlySet<Refusal> = new Set<Refusal>(["stale_sequence", "sequence_gap", "snapshot_required", "expired"]);

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const none: readonly string[] = Object.freeze([]);
const noNotes: Readonly<Record<string, AskNote>> = Object.freeze({});

/** The ask rows of a view, by their item id. */
function askOf(snapshot: Snapshot, itemId: string): Extract<ViewItem, { kind: "ask" }> | null {
  if (snapshot.view.kind !== "lane") return null;
  const row = snapshot.view.items.find((i) => i.kind === "ask" && i.itemId === itemId);
  return row && row.kind === "ask" ? row : null;
}

export function createLaneActions(deps: LaneActionsDeps): LaneActions {
  const { client, bridge } = deps;
  const now = deps.now ?? Date.now;
  // Operation ids only grow within a window's registration, and the shell refuses one it has already passed as unknown, never running it. A
  // page that is loaded again starts counting again, so the count starts from the clock (in microseconds, which stays under the safe
  // integers until the year 2255) and never from one: whatever the last page used is behind it.
  let operation = Math.floor(now() * 1000);
  const next = () => ++operation;

  let state: LaneState = Object.freeze({ text: deps.draft, sending: false, stopping: false, returning: false, note: null, answering: none, askNotes: noNotes });
  const listeners = new Set<() => void>();
  const set = (patch: Partial<LaneState>) => {
    state = Object.freeze({ ...state, ...patch });
    for (const fn of [...listeners]) fn();
  };

  // The words main holds as the draft, as far as this page knows: null when that is not known (a send has just used them up). Typed words
  // that differ from it are on their way.
  let held: string | null = deps.draft;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // when the words in the box first differed from what main holds, while the person has not paused: a draft goes by `DRAFT_MAX_MS` from it
  let typingSince: number | null = null;
  let giving = false;
  let pumping: Promise<boolean> | null = null;
  let failures = 0;
  let disposed = false;

  // Intents go one at a time from this page, each made against what the view holds when its turn comes: the shell hands main one at a
  // time anyway, and one made earlier would be refused for an older sequence as soon as the one before it changed the lane.
  let tail: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    tail = run.catch(() => {});
    return run;
  };

  /** Reads a queued intent's receipt until it is final, or until the wait is over, when it is unknown to this page. */
  async function finish(intent: Intent, first: Receipt): Promise<Receipt> {
    let receipt = first;
    const until = now() + SETTLE_MS;
    for (let wait = 40; receipt.state === "pending" && now() < until; wait = Math.min(wait * 2, 400)) {
      await pause(wait);
      const read = await bridge.receipt(intent.seen, intent.operationId);
      if (!read.ok) continue;
      const decoded = decodeReceipt(read.value);
      if (decoded.ok && decoded.value.operationId === intent.operationId) receipt = decoded.value;
    }
    return receipt;
  }

  /** One action as one operation. `make` builds it from the view held at the moment it is made, and says nothing when what it was about is
   *  gone, so every attempt carries what the person can see now and never what they saw first. */
  function run(make: (view: Snapshot) => Action | null): Promise<Outcome> {
    return inTurn(async () => {
      for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
        const view = client.getSnapshot();
        if (!view.ready || !view.snapshot) return { kind: "unavailable" };
        const action = make(view.snapshot);
        if (!action) return { kind: "refused", reason: "not_available" };
        const intent = { kind: "intent", operationId: next(), startDeadline: now() + DEADLINE_MS, seen: view.snapshot.identity, action } as Intent;
        const queued = await client.send(intent);
        let receipt: Receipt;
        if (queued.ok) receipt = queued.value.state === "pending" ? await finish(intent, queued.value) : queued.value;
        else receipt = { kind: "receipt", operationId: intent.operationId, identity: intent.seen as SnapshotIdentity, state: "refused", reason: queued.reason };
        if (receipt.state === "accepted") return { kind: "done" };
        if (receipt.state === "refused") {
          // nothing was carried out, so making the intent again against a view read again is safe, and a refusal that is not about an older
          // view ends the action
          if (AGAIN.has(receipt.reason) && attempt + 1 < ATTEMPTS) {
            await client.resync();
            continue;
          }
          return { kind: "refused", reason: receipt.reason };
        }
        // pending past the wait, or unknown: it may have been carried out, and it is not made again
        return { kind: "unknown" };
      }
      return { kind: "refused", reason: "stale_sequence" };
    });
  }

  // ---- the box --------------------------------------------------------------------------------------------------------

  const dirty = () => held === null || state.text !== held;
  const schedule = (ms: number) => {
    if (disposed || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      typingSince = null;
      void pump();
    }, ms);
  };
  /** Another key: the draft goes after a pause, or by the longest wait since the person started typing. */
  const typed = () => {
    if (disposed) return;
    typingSince ??= now();
    clearTimeout(timer);
    timer = undefined;
    schedule(Math.max(0, Math.min(DRAFT_MS, typingSince + DRAFT_MAX_MS - now())));
  };

  /** Passes the box's words to main as the draft until main holds what the box shows. False when it could not. */
  function pump(): Promise<boolean> {
    if (pumping) return pumping;
    const work = (async () => {
      while (!disposed && !state.sending && dirty()) {
        const words = state.text;
        const outcome = await run(() => ({ kind: "draft", text: words }));
        if (outcome.kind === "done") {
          held = words;
          failures = 0;
          if (state.note === "not_saved") set({ note: null });
          continue;
        }
        // The draft is the same words however often it is set, so setting it again is safe, unlike a send. A window that is not answering
        // is tried again every second, and said so once it has failed a few times in a row.
        failures += 1;
        if (failures >= 3 && state.note !== "not_saved") set({ note: "not_saved" });
        schedule(1000);
        return false;
      }
      return !dirty();
    })().finally(() => {
      pumping = null;
    });
    pumping = work;
    return work;
  }

  /** Waits, for at most `FLUSH_MS`, for main to hold the words in the box. */
  async function flush(): Promise<boolean> {
    clearTimeout(timer);
    timer = undefined;
    typingSince = null;
    let give: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<boolean>((resolve) => (give = setTimeout(() => resolve(false), FLUSH_MS)));
    // a pump that is going is awaited, and one more is started for words typed while it ran
    const settled = (async () => {
      for (let round = 0; round < 3; round++) {
        if (!(await pump())) return false;
        if (!dirty()) return true;
      }
      return !dirty();
    })();
    return Promise.race([settled, limit]).finally(() => clearTimeout(give));
  }

  const actions: LaneActions = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    type(text) {
      const words = text.length > MAX_DRAFT_CHARS ? text.slice(0, MAX_DRAFT_CHARS) : text;
      if (words === state.text) return;
      // a note about the last send is about words that are not the words in the box any more
      set({ text: words, ...(state.note === "not_sent" || state.note === "unconfirmed" ? { note: null } : {}) });
      typed();
    },
    async send() {
      const words = state.text;
      if (state.sending || !words.trim()) return { kind: "unavailable" };
      set({ sending: true, note: null });
      clearTimeout(timer);
      timer = undefined;
      typingSince = null;
      // the draft in flight, if any, ends first: it is the same words, and main's send uses the draft up
      if (pumping) await pumping;
      const outcome = await run(() => ({ kind: "send", text: words }));
      if (outcome.kind === "done") {
        // words typed since are the person's own and stay; the words that went are cleared, from the box and, by the next pump, from main
        held = null;
        set({ sending: false, ...(state.text === words ? { text: "" } : {}) });
      } else {
        set({ sending: false, note: outcome.kind === "unknown" ? "unconfirmed" : "not_sent" });
      }
      schedule(0);
      return outcome;
    },
    async stop() {
      if (state.stopping) return { kind: "unavailable" };
      set({ stopping: true, note: null });
      const outcome = await run(() => ({ kind: "interrupt" }));
      // main says there was nothing to stop when no turn runs, and did nothing
      set({ stopping: false, note: outcome.kind === "refused" && outcome.reason === "not_available" ? "nothing_to_stop" : null });
      return outcome;
    },
    async answer(itemId, choiceId) {
      if (state.answering.includes(itemId)) return { kind: "unavailable" };
      const { [itemId]: _gone, ...rest } = state.askNotes;
      set({ answering: [...state.answering, itemId], askNotes: rest });
      // built from the ask as the view shows it when its turn comes, so a receipt that moved on is the one sent, and an ask that is no longer
      // open or no longer offers the choice is no answer at all
      const outcome = await run((view) => {
        const row = askOf(view, itemId);
        if (!row || row.state !== "open" || !row.options.some((o) => o.id === choiceId)) return null;
        return { kind: "approval-response", itemId: row.itemId, requestId: row.requestId, renderReceipt: row.renderReceipt, presentationVersion: row.presentationVersion, choiceId };
      });
      const answering = state.answering.filter((id) => id !== itemId);
      // an answer that was carried out needs no note: the ask's own row says what became of it
      set({ answering, askNotes: outcome.kind === "done" ? state.askNotes : { ...state.askNotes, [itemId]: outcome.kind === "unknown" ? "unconfirmed" : "not_taken" } });
      return outcome;
    },
    async giveBack() {
      // one return however often it is pressed: the first is going, or main has taken it
      if (state.returning || giving) return { kind: "unavailable" };
      giving = true;
      try {
        set({ note: null });
        // the words in the box reach main first: the window takes whatever is not there with it
        if (!(await flush())) {
          set({ note: "not_saved" });
          return { kind: "unavailable" };
        }
        const outcome = await run(() => ({ kind: "return" }));
        if (outcome.kind === "done") set({ returning: true });
        else set({ note: "return_failed" });
        return outcome;
      } finally {
        giving = false;
      }
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      timer = undefined;
      listeners.clear();
    },
  };
  return actions;
}
