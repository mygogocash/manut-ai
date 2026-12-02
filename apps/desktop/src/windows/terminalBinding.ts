// The owner's side of one session terminal shown in the second window (item 163j): it carries the terminal's screen to the window and
// carries out what the window asks, through the owner of the terminal (sessions/termOwner.ts) and nothing else.
//
// The owner decides everything about the program: its output and credit, the replies to its queries, who may type or resize, the one
// place it is closed. This binding only moves bytes between that owner and the shell's bridge. It never starts a program, never
// closes one (`stopProgram` is the sessions store's alone, on the row's own close), never acknowledges output and never types for
// the person: a display's keys reach the program through the owner's `user`, at the generation the display saw, and only while the
// owner has made that display the one that holds the keys (`ready`). The display going, for any reason (it asked to return, its
// window closed or crashed, it stopped answering, the terminal changed to a state it cannot show), is `finish`, which gives the keys
// and the size back to the main window and touches nothing else.
//
// What is sent, and in what order: the screen (a snapshot frame), then each run of output the program printed since, then a state
// that says the display holds the keys. Each message is paged into the protocol's `terminal` view (terminalWire.ts), a page is
// published as its own snapshot, and the next page waits for the display's `terminal-delivered` (its receipt of the page in the
// shell's one slot). Only a whole message taken in lets the owner drop its frames, so a stalled display never grows a queue: the
// owner's own bounds hold, and past them it asks for a fresh screen.
import type { TermOwner } from "../sessions/termOwner";
import type { Delivery, WindowBridge } from "./bridge";
import { decodeIntent, decodeReceipt, generationRefusal, isTerminalTarget, sameTarget, startRefusal, type Generation, type Intent, type Receipt, type Refusal, type Result, type Snapshot, type SnapshotIdentity } from "./protocol";
import { encode, pagesOf, type EndWhy, type Message, type Page } from "./terminalWire";

/** A display that took in nothing for this long is gone or hung: the terminal is the main window's again. Generous, since a window
 *  that is minimised or in the background still answers, only more slowly. */
export const STALL_MS = 30_000;
/** An idle display is sent its state this often, which is also how the shell's refusal of a window that no longer exists is heard
 *  (a publish to a revoked registration fails), so a window closed or crashed with nothing printing is noticed within seconds. */
export const KEEPALIVE_MS = 2000;
/** The owner is read again this often whatever was heard, so a change nobody announced (the program ended) still reaches the view. */
export const POLL_MS = 1000;
/** Finished receipts kept for the window to read; older ones are released to the shell, which keeps its high-water mark. */
export const KEEP_RECEIPTS = 4;
/** How much output goes in one message (raw bytes; the pages that carry it are larger by JSON and base64). */
export const RUN_BYTES = 16 * 1024;
/** Intents handled in one pass, so a flood of keys cannot hold the pass that publishes the screen. */
const PER_PASS = 16;
/** How many times the end tells the shell an outcome main holds, a poll apart, before it gives up (train 18 review): as a page the shell
 *  did not answer is published again (`refused`), so a passing refusal does not hold the shell's one slot. */
export const END_TELLS = 3;

type Stamp = { generation: number; sequence: number };

interface Outgoing {
  readonly pages: readonly Page[];
  /** the owner's frames this message carries, in order: delivered once the display has taken the whole message in */
  readonly stamps: readonly Stamp[];
  /** pages the display took in */
  acked: number;
  /** the page in the shell's slot that waits for the display's receipt of it; null between pages */
  inSlot: { sequence: number; at: number } | null;
}

export interface BindOptions {
  /** Told once, when the display has ended and the terminal is the main window's again. */
  onEnd?: (why: EndWhy, reason?: string) => void;
  /** Names what the terminal is read under; a change of it ends the display (163m's shop and runtime switch). */
  scope?: () => string;
  now?: () => number;
  /** The timings above, replaced only by a test that runs in real time. */
  stallMs?: number;
  keepaliveMs?: number;
  pollMs?: number;
}

export interface TerminalBinding {
  resync(): Promise<void>;
  /** The terminal is the main window's again, as when the display asked to return. Safe to call at any time, any number of times. */
  stop(): Promise<void>;
  /** Settles with why it ended. */
  readonly ended: Promise<EndWhy>;
}

export async function bindTerminalOwner(assigned: Generation, bridge: WindowBridge, owner: TermOwner, options: BindOptions = {}): Promise<TerminalBinding> {
  // a session's terminal or a pane of the bottom panel (item 163k): the binding carries whatever owner it is given and never asks where it
  // came from, so the one kind of target it refuses is a lane's
  if (!isTerminalTarget(assigned.target)) throw new Error("terminal_required");
  const target = assigned.target;
  const clock = options.now ?? Date.now;
  const stall = options.stallMs ?? STALL_MS;
  const keepalive = options.keepaliveMs ?? KEEPALIVE_MS;
  const scope = options.scope?.() ?? "";
  let finished = false;
  let seq = 0;
  let current: Snapshot | null = null;
  let out: Outgoing | null = null;
  // "capture": the display needs a screen; "stream": it has one and is being sent what came since
  let mode: "capture" | "stream" = "capture";
  // the owner made the display the one that holds the keys, and the last frame the display took in (what `ready` is asked of)
  let live = false;
  let last: Stamp | null = null;
  let shownState = "";
  let lastPublished = 0;
  let captures = 0;
  let failures = 0;
  let returning: { why: EndWhy; reason?: string } | null = null;
  let completion: Receipt | null = null;
  let told = false;
  const finishedIds: number[] = [];
  let releaseThrough: number | null = null;
  let busy: Promise<void> | null = null;
  let dirty = false;
  let resolveEnded!: (why: EndWhy) => void;
  const ended = new Promise<EndWhy>((resolve) => (resolveEnded = resolve));

  // ---- publishing ------------------------------------------------------------------------------------------------------

  const startMessage = (message: Message, stamps: readonly Stamp[] = []): void => {
    out = { pages: pagesOf(encode(message)), stamps, acked: 0, inSlot: null };
  };

  /** Publishes the next page of the message in hand as the shell's snapshot. False when the shell refused it. */
  async function publishPage(): Promise<boolean> {
    const message = out;
    if (!message) return true;
    const page = message.pages[message.acked];
    const size = owner.size;
    const sequence = seq + 1;
    const next: Snapshot = {
      kind: "snapshot",
      identity: { ...assigned, sequence },
      view: { kind: "terminal", offset: page.offset, totalBytes: page.totalBytes, data: page.data, columns: size.cols, rows: size.rows },
    };
    const result = await bridge.publish(next);
    if (!result.ok) return refused(result.reason);
    failures = 0;
    seq = sequence;
    current = next;
    lastPublished = clock();
    message.inSlot = { sequence, at: lastPublished };
    await bridge.hint("secondary");
    return true;
  }

  /** The shell would not take a page. An assignment that moved on or a window that is gone ends the display at once; a shell that
   *  merely did not answer is tried again, and only a run of such refusals ends it. */
  function refused(reason: Refusal): boolean {
    if (reason === "not_available") {
      if (++failures < 3) return false;
    }
    void finish(reason === "too_large" || reason === "malformed" ? "refused" : "lost", reason === "too_large" || reason === "malformed" ? "snapshot limit" : undefined);
    return false;
  }

  // ---- what to send next -----------------------------------------------------------------------------------------------

  /** A whole message was taken in: the owner may drop the frames it carried. False when the owner's copy moved on meanwhile. */
  function taken(done: Outgoing): boolean {
    for (const stamp of done.stamps) if (!owner.delivered(stamp)) return false;
    if (done.stamps.length) last = done.stamps[done.stamps.length - 1];
    return true;
  }

  /** Starts the next message, if there is one to send. False when there is nothing to send now. */
  async function nextMessage(): Promise<boolean> {
    // The terminal was taken back by someone else (the owner's `close` has no other caller): the display holds nothing any more.
    if (mode === "stream" && owner.active === "main") {
      await finish("returned");
      return false;
    }
    if (mode === "stream" && owner.needsSnapshot) mode = "capture";
    if (mode === "capture") {
      live = false;
      last = null;
      shownState = "";
      // a screen already taken (the probe that asked whether the terminal can move, or one made while the window opened) is used
      // as it is while it is still the head of what the owner keeps
      let head = owner.needsSnapshot ? [] : owner.peek(RUN_BYTES);
      if (!head.length || head[0].kind !== "snapshot") {
        const got = await owner.capture();
        if (finished) return false;
        if (!got.supported) {
          // superseded: another capture or a size change came between; looked at again a few times before it is given up
          if (got.reason === "superseded" && ++captures < 4) return true;
          await finish("refused", got.reason);
          return false;
        }
        head = owner.peek(RUN_BYTES);
      }
      captures = 0;
      if (!head.length) return false;
      try {
        startMessage({ t: "frames", frames: head }, head.map(({ generation, sequence }) => ({ generation, sequence })));
      } catch {
        await finish("refused", "snapshot limit");
        return false;
      }
      mode = "stream";
      return true;
    }
    const run = owner.peek(RUN_BYTES);
    if (run.length) {
      startMessage({ t: "frames", frames: run }, run.map(({ generation, sequence }) => ({ generation, sequence })));
      return true;
    }
    // caught up: the display holds the keys once the owner agrees (no frame waits, nothing came since the last it took in)
    if (!live && last && owner.ready(last)) live = true;
    if (!live) return false;
    const state = { t: "state", generation: owner.generation, live: true, input: owner.accepts() } as const;
    const key = JSON.stringify(state);
    if (key === shownState && clock() - lastPublished < keepalive) return false;
    shownState = key;
    startMessage(state);
    return true;
  }

  /** One step of what goes out: a page waits for its receipt, the next page goes, or the next message starts. */
  async function advance(): Promise<void> {
    for (let step = 0; step < 8 && !finished; step++) {
      if (owner.gone) return await finish("removed");
      if (options.scope && options.scope() !== scope) return await finish("lost");
      const now = clock();
      if (out?.inSlot) {
        // waiting for the display's receipt of the page in the slot; a display that never answers is gone
        if (now - out.inSlot.at > stall) await finish("lost");
        return;
      }
      if (out && out.acked < out.pages.length) {
        // an owner that needs a fresh screen makes what is half sent obsolete: the display starts over at the next first page
        if (owner.needsSnapshot) out = null;
        else {
          if (await publishPage()) continue;
          return;
        }
      }
      if (out) {
        const done = out;
        out = null;
        if (!taken(done)) mode = "capture";
      }
      if (!(await nextMessage())) return;
      if (out) {
        await publishPage();
        return;
      }
    }
  }

  // ---- what the display asks ------------------------------------------------------------------------------------------

  /** Everything checked before an effect. It only reads, so what it refuses is exact: nothing ran. */
  function check(delivery: Delivery, identity: SnapshotIdentity | undefined): Intent | Refusal {
    const decoded = decodeIntent(delivery.intent);
    const started = decodeReceipt(delivery.receipt);
    if (!identity) return "not_available";
    if (!decoded.ok || !started.ok) return "malformed";
    const intent = decoded.value;
    if (delivery.sender !== "secondary" || !sameTarget(delivery.target, target)) return "wrong_target";
    const reason = generationRefusal(intent.seen, assigned) ?? startRefusal(intent, identity, clock());
    if (reason) return reason;
    if (started.value.operationId !== intent.operationId || started.value.state !== "pending" || started.value.reason !== "started" || generationRefusal(started.value.identity, assigned)) return "malformed";
    if (options.scope && options.scope() !== scope) return "stale_scope";
    return intent;
  }

  async function execute(delivery: Delivery): Promise<Receipt> {
    const identity = current?.identity;
    const base = { kind: "receipt" as const, operationId: delivery.intent.operationId };
    const refuse = (reason: Refusal): Receipt => ({ ...base, identity: identity ?? delivery.receipt.identity, state: "refused", reason });
    let checked: Intent | Refusal;
    try {
      checked = check(delivery, identity);
    } catch {
      return refuse("not_available");
    }
    if (typeof checked === "string") return refuse(checked);
    const intent = checked;
    const done: Receipt = { ...base, identity: identity!, state: "accepted", reason: "completed" };
    try {
      switch (intent.action.kind) {
        case "terminal-delivered": {
          // the page the display took in is the one in the slot: any other is an old receipt, which says nothing of this one
          const slot = out?.inSlot;
          if (!out || !slot || intent.seen.sequence !== slot.sequence) return refuse("stale_sequence");
          out.acked++;
          out.inSlot = null;
          dirty = true;
          return done;
        }
        case "terminal-input":
          // only the display that holds the keys, at the generation it was given: the owner decides, and says no to a stale one
          return owner.user("presentation", intent.action.generation, intent.action.data) ? done : refuse("stale_display");
        case "terminal-resize":
          return (await owner.userResize("presentation", intent.action.generation, intent.action.columns, intent.action.rows)) ? done : refuse("stale_display");
        case "return":
          returning = { why: "returned" };
          return done;
        default:
          // a focus, and every lane action: not a terminal's, and refused with no effect
          return refuse("not_available");
      }
    } catch {
      // The owner ran what it was asked or it did not; either way the shell must be told, or its one active slot is held for good.
      return refuse("not_available");
    }
  }

  /** Tells the shell the receipt main holds, once. False when it did not take it. */
  async function tell(): Promise<boolean> {
    if (!completion || told) return true;
    const result = await bridge.complete(completion);
    if (!result.ok) return false;
    told = true;
    await bridge.hint("secondary");
    finishedIds.push(completion.operationId);
    completion = null;
    told = false;
    if (finishedIds.length > KEEP_RECEIPTS) releaseThrough = finishedIds.shift()!;
    return true;
  }

  async function tick(): Promise<void> {
    try {
      if (!(await tell())) return;
      if (releaseThrough !== null && current) {
        const released = await bridge.forget(current.identity, releaseThrough);
        if (!released.ok) return;
        releaseThrough = null;
      }
      // The shell takes no request before there is a snapshot, so the first page goes out first.
      if (!current) await advance();
      for (let handled = 0; !completion && !finished && handled < PER_PASS; handled++) {
        const next: Result<Delivery | null> = await bridge.drain();
        if (!next.ok) {
          if (next.reason !== "snapshot_required") refused(next.reason);
          break;
        }
        if (!next.value) break;
        completion = await execute(next.value);
        told = false;
        if (!(await tell())) break;
      }
      if (returning && !finished) {
        const { why, reason } = returning;
        await finish(why, reason);
        return;
      }
      if (!finished) await advance();
    } catch {
      // Leave any receipt as it is: the next pass tells the shell again, and runs nothing again.
    }
  }

  function resync(): Promise<void> {
    if (finished) return Promise.resolve();
    dirty = true;
    return (busy ??= (async () => {
      try {
        do {
          dirty = false;
          await tick();
        } while (dirty && !finished);
      } finally {
        busy = null;
      }
    })());
  }

  const wake = () => void resync();

  // ---- the end -----------------------------------------------------------------------------------------------------------

  /** The display is over, and the terminal is the main window's again: the keys and the size first (so nothing the display typed
   *  after this is taken), then what the window shows of it. Nothing here closes the program, which goes on as it was. */
  async function finish(why: EndWhy, reason?: string): Promise<void> {
    if (finished) return;
    finished = true;
    off();
    owner.close();
    // An outcome main drained and ran is told to the shell even now: the shell keeps its one active slot until it hears it, and no
    // second window can be made while it does (163j review). A shell that does not take it is told again, a poll apart, up to
    // `END_TELLS` times (train 18 review); one that takes none of them keeps its slot until the app restarts, as before.
    for (let tries = 1; !(await tell().catch(() => false)) && tries < END_TELLS; tries++) {
      await new Promise((done) => setTimeout(done, options.pollMs ?? POLL_MS));
    }
    try {
      // the window may already be gone: a notice nobody reads is no loss
      const message: Message = reason === undefined ? { t: "end", why } : { t: "end", why, reason };
      const page = pagesOf(encode(message))[0];
      const size = owner.gone ? { cols: 80, rows: 24 } : owner.size;
      const result = await bridge.publish({ kind: "snapshot", identity: { ...assigned, sequence: seq + 1 }, view: { kind: "terminal", offset: page.offset, totalBytes: page.totalBytes, data: page.data, columns: size.cols, rows: size.rows } });
      if (result.ok) await bridge.hint("secondary");
    } catch {
      // nothing more to tell
    }
    options.onEnd?.(why, reason);
    resolveEnded(why);
  }

  let unlisten: () => void = () => undefined;
  let unsubscribe: () => void = () => undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  function off(): void {
    unlisten();
    unsubscribe();
    clearInterval(timer);
  }

  // A listener that could not be installed costs only time: the timer reads all the same.
  unlisten = await bridge.listen(wake).catch(() => () => undefined);
  // what the owner announces: a frame waits, its copy of the screen ended, or the display was taken back or the terminal went. While a
  // page waits for its receipt there is nothing to do but hear the display's hint, so the program's own output does not wake this.
  unsubscribe = owner.subscribe(() => {
    if (!out?.inSlot) wake();
  });
  timer = setInterval(wake, options.pollMs ?? POLL_MS);
  await resync();
  return {
    resync,
    stop: () => finish("returned"),
    ended,
  };
}
