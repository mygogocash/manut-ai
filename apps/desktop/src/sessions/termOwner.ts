// The one owner of a SESSIONS terminal's program, apart from where the terminal is shown (item 163i, from 163a's proof).
//
// What a program does with its terminal is decided here and nowhere else: its output goes into the canonical xterm and is
// acknowledged to the program once each message is parsed (the program's credit); the replies the xterm makes to its queries
// go back to it; the person's keys, pastes and dropped paths reach it through one gate; and its size is told to it from one
// place. The xterm drawn on the page is the main window's display of that terminal, and a copy of its screen in another
// window would be a second display. A display only shows: it never acknowledges, never answers a query, never starts or
// closes a program, and only the display that holds the keys (`active`) may type or resize.
//
// Nothing here starts a program: the sessions store asks the host for one (terminals.ts) and tells its run the id once it
// knows it. The only way a program is closed is `stopProgram`, which no display's coming or going calls.
//
// With no display connected, which is every terminal today, a message goes into the xterm in the tick it arrives, exactly as
// it did before this owner existed. Only a snapshot waits for the messages before it to be parsed (an empty write behind
// them), and meanwhile the ones after it wait outside the xterm, so a display's copy and its later frames agree to the byte.
import type { IDisposable, Terminal } from "@xterm/xterm";
import type { SerializeAddon } from "@xterm/addon-serialize";
import { feed, keepLive, loadSerialize } from "./term/engine";
import { holdsPicture } from "./term/engine-image";
import { terminalInput } from "./term/input-origin";
import { cannotPark, carriedOf, extras, innerOf, type Carried } from "./term/park";
import type { CaptureReason } from "./term/capture-reasons";
import { RESIZE_SETTLE_MS, utf8 } from "./sessionPure";
import type { TermIo } from "./sessionTypes";

const sizeOf = (data: string | Uint8Array) => (typeof data === "string" ? utf8.encode(data).byteLength : data.byteLength);

/** What a display may hold: one snapshot of at most 4 MiB, then at most 64 KiB of later output in at most 32 frames,
 *  the one being delivered included. Past that the display is told to ask for a fresh snapshot, and the terminal's own
 *  bytes are never dropped or left unacknowledged for it. */
export const TRANSFER_LIMITS = { snapshotBytes: 4 * 1024 * 1024, batchBytes: 64 * 1024, batches: 32 } as const;

type Stamp = { generation: number; sequence: number };
export type TransferFrame = Stamp & (
  | { kind: "snapshot"; data: string; carried: Carried; cols: number; rows: number }
  | { kind: "output"; data: string | Uint8Array }
);
export type Capture = { supported: true; frame: TransferFrame } | { supported: false; reason: string };
/** Which display: the window the terminal lives in, or a copy of its screen elsewhere. */
export type Location = "main" | "presentation";

/** What the owner reads and writes of a terminal's record (the sessions store's `Term` is one). */
export interface OwnedTerm {
  /** the canonical xterm: reading it makes a parked one again (term/park.ts) */
  readonly term: Terminal;
  /** the program's id in the host, null while none runs (not started yet, or ended) */
  hostId: number | null;
  closed: boolean;
  /** its row was closed and waits to be undone: its program runs on, hidden, and takes no input */
  held?: boolean;
  io: TermIo;
  /** which program run in this terminal it is: output of a replaced run is not acknowledged to the next */
  run: number;
  told: { cols: number; rows: number } | null;
  reflowed: boolean;
  settle: ReturnType<typeof setTimeout> | null;
}

export interface OwnerHooks {
  /** Bytes from a display went to the program: the person's (`user`) or the terminal's own replies (`reply`). The sessions
   *  store marks a row used from here. */
  input?(data: string, origin: "user" | "reply"): void;
  /** The serialize add-on's constructor, as the engine loads it. Only a test replaces it (a chunk that would not load). A
   *  plain function, not a method: the owner calls it on its own, with no `this`. */
  serialize?: () => Promise<typeof SerializeAddon>;
}

/** One run of the terminal's program, as far as its output goes. */
export interface Run {
  /** One message from this run's program. It is parsed by the canonical xterm, then acknowledged once, to this program
   *  only. Resolves when it was parsed. */
  output(data: string | Uint8Array): Promise<void>;
  /** The host gave this program an id: each message is acknowledged to it as soon as it is parsed, from now on. */
  known(hostId: number): void;
  /** What was parsed before the id was known (owed: the host reads a program no further ahead than its credit allows)
   *  is acknowledged, once. Call it when the program is certainly the one that runs, not when it was closed meanwhile. */
  release(): void;
}

/** What waits its turn: text for the xterm, or a point everything before which must have been parsed. */
type Op =
  | { kind: "text"; data: string | Uint8Array; credit?: (bytes: number) => void; done: () => void }
  | { kind: "barrier"; state: "idle" | "waiting" | "ready"; prepare: Promise<unknown>; run: () => void; abandon: () => void };

export class TermOwner {
  private queue: Op[] = [];
  private frames: TransferFrame[] = [];
  private bytes = 0;
  private acknowledged = -1;
  private connected = false;
  private resizing = false;
  private disposed = false;
  /** the terminal is held out of parking because a display may be reading it (item 163j, `link`) */
  private linked = false;
  private readonly listeners = new Set<() => void>();
  /** the xterm says which of its bytes the person typed: without that no display is ever offered */
  private provenance = false;
  generation = 0;
  sequence = 0;
  active: Location | null = "main";
  needsSnapshot = false;

  constructor(private readonly t: OwnedTerm, private readonly hooks: OwnerHooks = {}) {}

  // ---- the program's output and its credit -------------------------------------------------------------------------

  /** The owner's side of one run of the program, which acknowledges to `io` (the host it was asked of). */
  forRun(run: number, io: TermIo): Run {
    let pty: number | null = null;
    let owed = 0;
    const credit = (bytes: number) => {
      // a replaced run's output is drawn but not acknowledged to the program that took its place
      if (this.t.run !== run) return;
      if (pty === null) owed += bytes;
      else io.ack(pty, bytes);
    };
    return {
      output: (data) => this.output(data, credit),
      known: (hostId) => void (pty = hostId),
      release: () => {
        if (pty === null) return;
        if (owed) io.ack(pty, owed);
        owed = 0;
      },
    };
  }

  /** One message from the program: into the xterm now, or after a snapshot being taken, then `credit` with its UTF-8 size,
   *  once, when the xterm has parsed it. A display never calls this. */
  output(data: string | Uint8Array, credit?: (bytes: number) => void): Promise<void> {
    return new Promise<void>((done) => this.submit({ kind: "text", data: this.own(data), credit, done }));
  }

  /** Text the app draws in the terminal (a notice that the program ended, an error): not the program's output, so no
   *  credit, but a display needs it as much as the program's own. */
  print(text: string | Uint8Array): Promise<void> {
    return new Promise<void>((done) => this.submit({ kind: "text", data: this.own(text), done }));
  }

  /** A message waiting behind a snapshot, or kept for a display's frame, must not change under its sender. */
  private own(data: string | Uint8Array): string | Uint8Array {
    return typeof data === "string" || !(this.connected || this.queue.length) ? data : data.slice();
  }

  private submit(op: Op): void {
    // nothing waits for a snapshot: arrival order is the program's order, and no hop of any kind comes between them
    if (op.kind === "text" && !this.queue.length) return this.take(op);
    this.queue.push(op);
    this.pump();
  }

  private take(op: Extract<Op, { kind: "text" }>): void {
    const bytes = sizeOf(op.data);
    const sequence = ++this.sequence;
    feed(this.t.term, op.data, () => {
      op.credit?.(bytes);
      op.done();
    });
    if (!this.connected || this.needsSnapshot) return;
    if (this.frames.length >= TRANSFER_LIMITS.batches || this.bytes + bytes > TRANSFER_LIMITS.batchBytes) {
      this.invalidate();
      return;
    }
    this.frames.push({ kind: "output", data: op.data, generation: this.generation, sequence });
    this.bytes += bytes;
    this.changed();
  }

  private pump(): void {
    for (;;) {
      const op = this.queue[0];
      if (!op) return;
      if (op.kind === "text") {
        this.queue.shift();
        this.take(op);
        continue;
      }
      if (op.state === "idle") {
        op.state = "waiting";
        // an empty write is behind everything the xterm was given, so its callback says those were parsed; what comes
        // after waits in the queue, outside the xterm, until this point has run
        const parsed = new Promise<void>((done) => feed(this.t.term, "", done));
        // a point that cannot be prepared (a chunk that would not load) still runs and says so: the terminal's output never
        // waits on it for ever
        const go = () => {
          op.state = "ready";
          this.pump();
        };
        void Promise.all([parsed, op.prepare]).then(go, go);
      }
      if (op.state !== "ready") return;
      this.queue.shift();
      op.run();
    }
  }

  /** Runs `run` between two messages: after every one given before this call is parsed, before any given after it. */
  private ordered<T>(run: () => T, abandoned: T, prepare: Promise<unknown> = Promise.resolve()): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push({
        kind: "barrier",
        state: "idle",
        prepare,
        run: () => {
          try {
            resolve(run());
          } catch (e) {
            reject(e);
          }
        },
        abandon: () => resolve(abandoned),
      });
      this.pump();
    });
  }

  // ---- the keys, the pastes and the replies ---------------------------------------------------------------------------

  /** Wires the canonical xterm's own events to this owner: what it sends the program (the person's keys and its replies)
   *  and its size changing. Called for each xterm the terminal gets, a parked one made again included. */
  watch(term: Terminal): IDisposable {
    const subs: IDisposable[] = [term.onResize(() => this.resized())];
    try {
      subs.push(terminalInput(term, (data, origin) => this.fromTerminal(data, origin)));
      this.provenance = true;
    } catch {
      // an xterm that does not say where a byte came from: all of them go through as the person's, as before this owner,
      // and no display is offered, since the keys could not be told from the replies
      this.provenance = false;
      subs.push(term.onData((data) => this.fromTerminal(data, "user")));
    }
    return { dispose: () => subs.forEach((s) => s.dispose()) };
  }

  /** The program takes input: it runs, and its row is not waiting to be undone. */
  accepts(): boolean {
    return this.t.hostId !== null && !this.t.closed && !this.t.held;
  }

  private fromTerminal(data: string, origin: "user" | "reply"): void {
    // one writer: the person's keys on the page are refused while another display holds them, but the terminal's own
    // replies are the program's and always go
    if (origin === "user" && this.active !== "main") return;
    void this.forward(data, origin);
  }

  private forward(data: string, origin: "user" | "reply"): boolean {
    if (!this.accepts()) return false;
    this.hooks.input?.(data, origin);
    void this.t.io.write(this.t.hostId!, data).catch(() => undefined);
    return true;
  }

  /** The sessions store's own typing (a dropped file's path, a bot prompt the person allowed): main's policy, so it goes
   *  whichever display holds the keys, through the same gate. Rejects as the host's write does. */
  write(data: string): Promise<void> {
    return this.accepts() ? this.t.io.write(this.t.hostId!, data) : Promise.resolve();
  }

  /** A display typed (`user`): only the one holding the keys, at the generation it was given. */
  user(location: Location, generation: number, data: string): boolean {
    if (location !== this.active || generation !== this.generation) return false;
    return this.forward(data, "user");
  }

  // ---- the size ------------------------------------------------------------------------------------------------------

  /** The canonical xterm changed size: whoever resized it (the page's fit, or a display through `resize`). */
  private resized(): void {
    const t = this.t;
    t.reflowed = true;
    // the size it ends on is sent, once (a drag gives one size per frame)
    if (t.settle !== null) clearTimeout(t.settle);
    t.settle = setTimeout(() => this.tellSize(), RESIZE_SETTLE_MS);
    // a screen that changed size reflowed: a copy of it is stale and needs a fresh one (`resize` does this itself first)
    if (this.connected && !this.resizing) this.invalidate();
  }

  /** Tell the program its terminal's size, if it is not the one it was last told. */
  tellSize(): void {
    const t = this.t;
    t.settle = null;
    if (t.hostId === null || t.closed) return;
    const { cols, rows } = t.term;
    const same = t.told?.cols === cols && t.told.rows === rows;
    const reflowed = t.reflowed;
    t.reflowed = false;
    if (same && !reflowed) return;
    t.told = { cols, rows };
    const hostId = t.hostId;
    // Back at the size the program knows after xterm changed it and back (a show re-fits in the DOM renderer's cells,
    // then in the GPU's): xterm reflowed and trimmed its screen, the program saw no change and would never redraw it,
    // and a pty resize to the size it has sends no SIGWINCH. One size off and then the real one does, in that order.
    if (same) {
      void t.io
        .resize(hostId, cols + 1, rows)
        .catch(() => undefined)
        .then(() => t.io.resize(hostId, cols, rows))
        .catch(() => undefined);
      return;
    }
    void t.io.resize(hostId, cols, rows).catch(() => undefined);
  }

  /** The page may fit the terminal to its box: no other display holds the size. */
  mayFit(): boolean {
    return this.active !== "presentation";
  }

  /** A display's size, after the messages before it: the canonical xterm and the program change together, before another
   *  screen is published. */
  resize(cols: number, rows: number): Promise<void> {
    const generation = this.generation;
    return this.ordered(() => {
      // A capture queued after this resize already has a newer generation and will see its resulting size.
      if (this.connected && generation === this.generation) this.invalidate();
      this.resizing = true;
      try {
        this.t.term.resize(cols, rows);
      } finally {
        this.resizing = false;
      }
      // the program hears it now, not after the drag's settle: the display is waiting for the screen it makes
      if (this.t.settle !== null) clearTimeout(this.t.settle);
      this.tellSize();
      this.sequence++;
    }, undefined);
  }

  userResize(location: Location, generation: number, cols: number, rows: number): Promise<boolean> {
    if (location !== this.active || generation !== this.generation) return Promise.resolve(false);
    return this.resize(cols, rows).then(() => true);
  }

  // ---- a display of the terminal ---------------------------------------------------------------------------------------

  private invalidate(): void {
    this.generation++;
    this.frames = [];
    this.bytes = 0;
    this.acknowledged = -1;
    this.active = null;
    this.needsSnapshot = true;
    this.changed();
  }

  /** Tells whoever carries this terminal's frames to its display (windows/terminalBinding.ts) that there is something to do: a
   *  frame waits, the copy of the screen ended and needs a fresh one, or the display was taken back or the terminal went. It is
   *  only a wake-up: what to send is read from the owner when the listener runs. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  private changed(): void {
    for (const fn of [...this.listeners]) fn();
  }

  /** A display may be reading this terminal, or none is: a terminal with one is kept from parking in the main window, which keeps
   *  no pending wrap and so would leave the display's screen differing from the terminal's (item 163j). Reading `t.term` makes a
   *  parked terminal again, which is the one thing wanted when a display is asked for, so a terminal is only read this way when
   *  it is being linked, never when a display that was never linked goes. */
  private link(on: boolean): void {
    if (on === this.linked) return;
    this.linked = on;
    keepLive(this.t.term, on);
  }

  /** The program's end, or the terminal's removal, has happened: nothing more will come of this owner. */
  get gone(): boolean {
    return this.disposed;
  }

  /** The canonical screen's size. Reads the terminal, which makes a parked one again: ask only while a display holds it (`link`). */
  get size(): { cols: number; rows: number } {
    return { cols: this.t.term.cols, rows: this.t.term.rows };
  }

  /** A picture was placed in the canonical xterm (term/engine.ts `PICTURE_EVENT`). A copy of the screen has no image
   *  add-on, so what follows would drift from it: the display needs a fresh snapshot, which `holdsPicture` then refuses. */
  pictureAdded(): void {
    if (this.connected) this.invalidate();
  }

  /** Freeze synchronously, then capture between ordered output messages. No await splits serialization. */
  capture(): Promise<Capture> {
    this.connected = true;
    this.link(true);
    this.invalidate();
    const generation = this.generation;
    let Serialize: typeof SerializeAddon | undefined;
    const prepare = (this.hooks.serialize ?? loadSerialize)().then((ctor) => void (Serialize = ctor));
    return this.ordered<Capture>(
      () => {
        if (!this.connected || this.generation !== generation) return { supported: false, reason: "superseded" };
        const fail = (reason: CaptureReason): Capture => {
          this.connected = false;
          this.link(false);
          this.active = "main";
          this.needsSnapshot = false;
          this.changed();
          return { supported: false, reason };
        };
        const canonical = this.t.term;
        const inner = innerOf(canonical);
        const carried = carriedOf(canonical);
        if (!inner || !carried) return fail("unknown engine state");
        const reason = cannotPark(inner);
        if (reason) return fail(reason);
        if (!this.provenance) return fail("input provenance");
        // Parking drops image pixels and pending wrap. A live transfer cannot silently lose either. Pictures on with none
        // placed (the default) lose nothing, so only a picture still held in the scrollback refuses (item 163i).
        if (holdsPicture(canonical)) return fail("images");
        const buffers = [canonical.buffer.normal, canonical.buffer.alternate];
        if (buffers.some((buffer) => buffer.cursorX >= canonical.cols)) return fail("pending wrap");
        // A continuation at the scrollback cap has no preceding row for SerializeAddon to wrap from.
        if (buffers.some((buffer) => buffer.getLine(0)?.isWrapped)) return fail("truncated wrapped scrollback");
        if (inner.modes.win32InputMode) return fail("win32 input mode");
        if (!Serialize) return fail("serialization failed");
        const addon = new Serialize();
        let data: string;
        try {
          canonical.loadAddon(addon);
          const at = canonical.buffer.active;
          data = addon.serialize() + `\x1b[${at.cursorY + 1};${at.cursorX + 1}H` + extras(inner);
        } catch {
          return fail("serialization failed");
        } finally {
          addon.dispose();
        }
        if (sizeOf(data) + sizeOf(JSON.stringify(carried)) > TRANSFER_LIMITS.snapshotBytes) return fail("snapshot limit");
        const frame: TransferFrame = { kind: "snapshot", data, carried, cols: canonical.cols, rows: canonical.rows, generation, sequence: this.sequence };
        this.frames = [frame];
        this.needsSnapshot = false;
        return { supported: true, frame };
      },
      { supported: false, reason: "closed" },
      prepare,
    );
  }

  /** Retain the in-flight frame until delivery is acknowledged, so even a stalled receiver stays bounded. */
  next(): TransferFrame | null {
    return this.frames[0] ? structuredClone(this.frames[0]) : null;
  }

  /** What waits for the display, from the head: a snapshot alone, or the run of output frames behind the head up to `maxBytes`
   *  (the first is always taken, so one large message is never stuck). A copy, so what is sent cannot change what is kept. The
   *  frames stay queued until each is `delivered`: a stalled display holds no more than the owner's own bounds. */
  peek(maxBytes: number): TransferFrame[] {
    const head = this.frames[0];
    if (!head) return [];
    if (head.kind === "snapshot") return [structuredClone(head)];
    const run: TransferFrame[] = [];
    let used = 0;
    for (const frame of this.frames) {
      if (frame.kind !== "output") break;
      const size = sizeOf(frame.data);
      if (run.length && used + size > maxBytes) break;
      run.push(structuredClone(frame));
      used += size;
    }
    return run;
  }

  delivered(stamp: Stamp): boolean {
    const head = this.frames[0];
    if (!head || stamp.generation !== this.generation || stamp.generation !== head.generation || stamp.sequence !== head.sequence) return false;
    this.frames.shift();
    if (head.kind === "output") this.bytes -= sizeOf(head.data);
    this.acknowledged = stamp.sequence;
    return true;
  }

  ready(stamp: Stamp): boolean {
    if (!this.connected || this.needsSnapshot || this.frames.length || stamp.generation !== this.generation || stamp.sequence !== this.sequence || stamp.sequence !== this.acknowledged) return false;
    this.active = "presentation";
    return true;
  }

  /** The display is gone (closed, failed, or the terminal was taken back): the keys and the size are the page's again. */
  close(): void {
    this.connected = false;
    this.link(false);
    this.invalidate();
    this.needsSnapshot = false;
    this.active = "main";
    this.changed();
  }

  get queued() {
    return { frames: this.frames.length, bytes: this.bytes };
  }

  // ---- the program's end ---------------------------------------------------------------------------------------------

  /** The row's terminal goes (its row closed, or the terminal is made again): its program is closed once. A display coming
   *  or going never does this. */
  stopProgram(): void {
    const t = this.t;
    if (t.hostId !== null && !t.closed) void t.io.close(t.hostId).catch(() => undefined);
    t.closed = true;
  }

  /** Close the program and say whether it has exited (a window that must not start a second writer on the program's conversation waits
   *  for this, CodeRabbit on #526 and #615). A program already closed, or never started, counts as closed. True only when the host
   *  answers that the program exited (item crfj): the host's acceptance of the close is not proof, since the program has a grace before
   *  its hard kill. A close the host refuses, or whose exit it could not confirm in time (its answer false, an error, or the macOS
   *  helper's terminal, whose end never reaches the app), leaves the terminal marked as still holding its program, so the caller starts
   *  nothing beside it; when the program does end later, its exit marks it closed as any end does. A second ask while one waits shares
   *  its answer, so it sends no second close. */
  closeProgram(): Promise<boolean> {
    const t = this.t;
    const hostId = t.hostId;
    if (hostId === null || t.closed) return Promise.resolve(true);
    if (this.closing?.hostId === hostId) return this.closing.answer;
    const answer = (async () => {
      let exited = false;
      try {
        exited = (await t.io.close(hostId)) === true;
      } catch {
        exited = false;
      }
      // Checked again after the wait: a terminal given another program meanwhile is not the one this answer is about.
      if (!exited || t.hostId !== hostId) return false;
      t.closed = true;
      return true;
    })();
    this.closing = { hostId, answer };
    // Cleared once settled, so a later ask after an unconfirmed close asks the host again instead of reading this answer.
    void answer.finally(() => {
      if (this.closing?.answer === answer) this.closing = null;
    });
    return answer;
  }
  /** The close `closeProgram` waits on, by the program it is for. */
  private closing: { hostId: number; answer: Promise<boolean> } | null = null;

  /** The owner goes with its terminal: no display is left, and nothing waits in its queue. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.close();
    for (const op of this.queue.splice(0)) {
      if (op.kind === "barrier") op.abandon();
      else op.done();
    }
    this.listeners.clear();
  }
}
