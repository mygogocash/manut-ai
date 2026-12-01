// The second window's side of one session terminal (item 163j): it takes in what the owner published, shows it in a passive
// terminal, and sends back what the person does there. It owns nothing of the program. It never starts, closes or signals one,
// never acknowledges its output, never answers its queries and never marks anything used: every effect is a request to the owner in
// the main window (the closed `terminal-*` intents), which decides, once, with its own checks.
//
// What it is allowed to type or resize is gated here and again by the owner. Here: only while the owner said (a `state` message) the
// display holds the keys at the generation of the screen shown, the program takes input, and the shell answers. There: only the
// display the owner made active, at the generation it was given (termOwner.ts `user`, `userResize`). A key typed on a screen that is
// since out of date reaches neither the program nor a later screen.
//
// This file has no DOM and imports no owner (windows/secondary.test.ts keeps the second window's import graph so): the page's own
// terminal is made and opened through `surface` (terminalSurface.ts), which a test replaces with an unopened one.
import type { ViewState } from "./viewClient";
import { type Action, type Receipt, type Result, type SnapshotIdentity } from "./types";
import { Assembler, decode, type EndWhy, type Message } from "./terminalWire";
import { TransferPresentation, type PresentationOptions } from "./terminalPresentation";

/** The part of the view client a display uses: what main published, and the intents it may send. */
export interface DisplayClient {
  getSnapshot(): ViewState;
  subscribe(listener: () => void): () => void;
  send(input: unknown): Promise<Result<Receipt>>;
}

/** What the page says of the terminal: nothing yet, a screen being taken in, the screen live (with whether the program takes input),
 *  the display ended by the owner (why, and for a refusal which state it was), or main's pages that could not be read. */
export type Phase =
  | { readonly kind: "waiting" }
  | { readonly kind: "syncing" }
  | { readonly kind: "live"; readonly input: boolean }
  | { readonly kind: "end"; readonly why: EndWhy; readonly reason?: string }
  | { readonly kind: "unreadable" };

export interface TerminalDisplay {
  readonly getSnapshot: () => Phase;
  readonly subscribe: (listener: () => void) => () => void;
  /** The person asks for the terminal back in the main window (or the page is closing and says so, if it still can). */
  readonly giveBack: () => void;
  /** The box this display sits in can hold `cols` by `rows` cells. It is asked of the owner, once the display holds the size. */
  readonly fitted: (cols: number, rows: number) => void;
  /** The window is done with the display: no more reads, sends or timers. Sends no intent: the owner hears of a window that went
   *  from the shell and from silence (terminalBinding.ts). */
  readonly stop: () => void;
  readonly presentation: TransferPresentation;
}

export interface DisplayOptions {
  /** How long the box's size settles before it is asked for (a drag gives one size per frame). */
  settleMs?: number;
  /** How long a page waits for the owner before its receipt is sent again. */
  retryMs?: number;
}

export const SETTLE_MS = 150;
export const RETRY_MS = 1500;
/** The most one key intent carries, in bytes: well under the protocol's 32 KiB, and a paste is cut into several. */
const KEYS_BYTES = 16 * 1024;
/** The most typed text kept while the owner is not answering; beyond it new text is dropped, not queued without end. */
const OUTBOX_BYTES = 1024 * 1024;
const START_WINDOW_MS = 10_000;
const encoder = new TextEncoder();

/** `text` in pieces of at most `limit` bytes, never splitting a character. */
export function pieces(text: string, limit: number = KEYS_BYTES): string[] {
  const parts: string[] = [];
  let start = 0;
  let bytes = 0;
  for (let i = 0; i < text.length; ) {
    const point = text.codePointAt(i)!;
    const width = point > 0xffff ? 2 : 1;
    const size = point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
    if (bytes + size > limit) {
      parts.push(text.slice(start, i));
      start = i;
      bytes = 0;
    }
    bytes += size;
    i += width;
  }
  if (start < text.length) parts.push(text.slice(start));
  return parts;
}

const samePhase = (a: Phase, b: Phase) => a.kind === b.kind && JSON.stringify(a) === JSON.stringify(b);

export function createTerminalDisplay(client: DisplayClient, surface: PresentationOptions = {}, options: DisplayOptions = {}): TerminalDisplay {
  const settleMs = options.settleMs ?? SETTLE_MS;
  const retryMs = options.retryMs ?? RETRY_MS;
  let phase: Phase = Object.freeze({ kind: "waiting" });
  const listeners = new Set<() => void>();
  const set = (next: Phase) => {
    if (samePhase(phase, next)) return;
    phase = Object.freeze(next);
    for (const fn of [...listeners]) fn();
  };
  let stopped = false;
  // Counted from the clock, as the lane's runner counts (intentRunner.ts): a page made again (a reload, a crashed view WebKit loaded
  // again) keeps the window's registration, and the shell answers an id it has seen with the receipt it holds, so ids counted
  // from 0 again would make the new page's requests replays of the old page's, and its Return would never run (163j review).
  let operation = Math.floor(Date.now() * 1000);
  const assembler = new Assembler();
  // the protocol sequence of the page last taken in; the page in the view is read again by every wake, and only a newer one is new
  let taken = 0;
  // the owner said the display holds the keys at the generation shown, and that the program takes them
  let live = false;
  let input = false;
  let failed = false;
  let ended = false;
  // the receipt of the page last taken in, sent again when the view still shows that page after `retryMs`: a receipt is cheap to
  // repeat (the owner takes only the one for the page it waits on) and a lost one would otherwise stall the screen
  let unacked: { identity: SnapshotIdentity; at: number; tries: number } | null = null;
  let retry: ReturnType<typeof setInterval> | undefined;

  const presentation = new TransferPresentation((generation, data) => typed(generation, data), surface);
  presentation.setTyping(false);

  // ---- sending -----------------------------------------------------------------------------------------------------------

  const latest = (): SnapshotIdentity | null => {
    const state = client.getSnapshot();
    return state.ready && state.snapshot ? state.snapshot.identity : null;
  };
  function send(action: Action, seen: SnapshotIdentity): Promise<Result<Receipt>> {
    return client.send({ kind: "intent", operationId: ++operation, startDeadline: Date.now() + START_WINDOW_MS, seen, action });
  }

  function ack(identity: SnapshotIdentity): void {
    unacked = { identity, at: Date.now(), tries: 0 };
    retry ??= setInterval(() => {
      if (stopped || !unacked) return;
      const now = latest();
      // the owner moved on (a newer page is in the view), or there is no one to tell
      if (!now || now.sequence !== unacked.identity.sequence) {
        if (now && now.sequence > unacked.identity.sequence) unacked = null;
        return;
      }
      // twice at most per page: an owner with nothing more to send leaves the last page in the view, which is no reason to repeat
      if (Date.now() - unacked.at >= retryMs && unacked.tries < 2) {
        unacked.at = Date.now();
        unacked.tries++;
        void send({ kind: "terminal-delivered" }, now);
      }
    }, Math.max(50, Math.floor(retryMs / 3)));
    void send({ kind: "terminal-delivered" }, identity);
  }

  // The person's keys: kept in order, cut to what an intent may carry, sent one at a time. A refusal because the shell's queue is
  // full waits and tries again with a new operation id (nothing ran); any other answer is final, and what it refused is dropped,
  // since text typed on a screen that is gone must not reach the program later.
  const outbox: { generation: number; data: string }[] = [];
  let queued = 0;
  let flushing = false;
  function typed(generation: number, data: string): void {
    if (stopped || !live || !input) return;
    for (const part of pieces(data)) {
      const size = encoder.encode(part).length;
      if (queued + size > OUTBOX_BYTES) return;
      outbox.push({ generation, data: part });
      queued += size;
    }
    void flush();
  }
  async function flush(): Promise<void> {
    if (flushing) return;
    flushing = true;
    try {
      while (outbox.length && !stopped) {
        const seen = latest();
        // not reachable now: held, and tried again when the client changes (below)
        if (!seen) return;
        const item = outbox[0];
        const result = await send({ kind: "terminal-input", generation: item.generation, data: item.data }, seen);
        const reason = !result.ok ? result.reason : result.value.state === "refused" ? result.value.reason : null;
        if (reason === "queue_full") {
          await new Promise((resolve) => setTimeout(resolve, 50));
          continue;
        }
        queued -= encoder.encode(item.data).length;
        outbox.shift();
      }
    } finally {
      flushing = false;
    }
  }

  // ---- the size ----------------------------------------------------------------------------------------------------------

  let wanted: { cols: number; rows: number } | null = null;
  // the size asked of the owner for the screen shown: once, since the answer is a new screen (which clears this), and another fit of the
  // same box meanwhile is not another request
  let asked = "";
  let settle: ReturnType<typeof setTimeout> | undefined;
  function fitted(cols: number, rows: number): void {
    if (stopped) return;
    wanted = { cols, rows };
    clearTimeout(settle);
    settle = setTimeout(askSize, settleMs);
  }
  function askSize(): void {
    settle = undefined;
    // asked once the display holds the size: a screen being taken in, or a program that cannot be told, is not asked
    if (!wanted || !live || stopped) return;
    const term = presentation.term;
    if (wanted.cols === term.cols && wanted.rows === term.rows) return;
    const key = `${wanted.cols}x${wanted.rows}`;
    if (key === asked) return;
    const seen = latest();
    if (!seen) return;
    asked = key;
    void send({ kind: "terminal-resize", generation: presentation.stamp.generation, columns: wanted.cols, rows: wanted.rows }, seen).then((result) => {
      // a shell with no room for it did not take it: the next fit of the box asks again
      if ((result.ok && result.value.state === "refused" && result.value.reason === "queue_full") || (!result.ok && result.reason === "queue_full")) asked = "";
    });
  }

  // ---- taking in what the owner published -------------------------------------------------------------------------------

  function typing(): void {
    presentation.setTyping(live && input && !ended && !failed && latest() !== null);
  }

  function unreadable(): void {
    failed = true;
    live = false;
    typing();
    set({ kind: "unreadable" });
    // the owner is asked to take the terminal back, since this window cannot show it
    const seen = latest();
    if (seen) void send({ kind: "return" }, seen);
  }

  async function apply(message: Message): Promise<boolean> {
    switch (message.t) {
      case "frames":
        for (const frame of message.frames) {
          if (frame.kind === "snapshot") {
            // a new screen: nothing is typed on it until the owner says this display holds the keys at its generation
            live = false;
            input = false;
            asked = "";
            typing();
          }
          try {
            await presentation.receive(frame);
          } catch {
            unreadable();
            return false;
          }
        }
        // A run of output while the display is live changes nothing it says; only a screen taken in (which put `live` out) is a sync.
        if (!ended && !live) set({ kind: "syncing" });
        return true;
      case "state":
        if (message.generation === presentation.stamp.generation && !ended) {
          live = message.live;
          input = message.input;
          typing();
          set(live ? { kind: "live", input } : { kind: "syncing" });
          if (live) askSize();
        } else if (presentation.stamp.generation < 0 && !ended) {
          // A display with no screen hears main hold one for it: this page was made again (a reload, or a crashed view WebKit
          // loaded again, which keeps the registration) and missed the screen. It can show nothing and type nothing, while main
          // keeps the keys for it, so the terminal is given back, as one this window cannot show (163j review).
          unreadable();
          return false;
        }
        return true;
      case "end":
        ended = true;
        live = false;
        typing();
        set({ kind: "end", why: message.why, ...(message.reason === undefined ? {} : { reason: message.reason }) });
        return true;
    }
  }

  let pumping = false;
  let again = false;
  async function pump(): Promise<void> {
    if (pumping) {
      again = true;
      return;
    }
    pumping = true;
    try {
      do {
        again = false;
        await step();
      } while (again && !stopped);
    } finally {
      pumping = false;
    }
  }

  async function step(): Promise<void> {
    if (stopped || failed) return;
    const state = client.getSnapshot();
    typing();
    const snap = state.snapshot;
    if (!state.ready || !snap || snap.view.kind !== "terminal") return;
    const identity = snap.identity;
    if (identity.sequence <= taken) return;
    const view = snap.view;
    const got = assembler.take({ offset: view.offset, totalBytes: view.totalBytes, data: view.data });
    if (got.kind === "bad") return unreadable();
    taken = identity.sequence;
    if (got.kind === "more") return ack(identity);
    const message = decode(got.wire);
    if (!message) return unreadable();
    if (await apply(message)) ack(identity);
  }

  const off = client.subscribe(() => {
    void pump();
    // what waited because the owner could not be reached goes now
    if (outbox.length) void flush();
  });
  void pump();

  return {
    getSnapshot: () => phase,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    giveBack() {
      const seen = latest();
      if (seen && !stopped) void send({ kind: "return" }, seen);
    },
    fitted,
    stop() {
      if (stopped) return;
      stopped = true;
      off();
      clearInterval(retry);
      clearTimeout(settle);
      outbox.length = 0;
      listeners.clear();
      presentation.dispose();
    },
    presentation,
  };
}
