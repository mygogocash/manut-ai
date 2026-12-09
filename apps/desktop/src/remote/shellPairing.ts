// "Pair a phone" in the desktop app (item 206h): the shell makes the code, reads every frame of the pairing door's stream
// on every road, checks the digits, makes K and the grant and writes the new phone to the keychain
// (src-tauri/src/remote_pairing.rs). The page holds none of it. What it is handed is only what it draws or registers:
//
// - the link the QR code shows and when it expires, the door's id and its token's hash (the relay and the doors must be
//   told which device may open the door);
// - that the pairing moved on (`checking`, `code`, `registered`) or ended (`paired` with the phone's name and id, or
//   `failed` with one word);
// - the new phone's id, name and token hash once the keychain holds it, so its own door can be registered.
//
// The page keeps its two checks on the pairing (`may`: the switch, the person still on the page that asked), and says
// them to the shell as words: `keep` before the keychain write and `finish` after it, each within the shell's
// `KEEP_WAIT`. A pairing the page refuses is forgotten by the shell, the keychain record included.
//
// Without the shell (the web build's preview, and tests that hand in none) pairing.ts's `PairingDoor` does all of this in
// the page, as before.
import type { RemoteVault } from "./keys";
import type { Grant } from "./levels";
import { DEFAULT_GRANT } from "./levels";
import type { PairingFailure, PairingRole, PairingView } from "./pairing";

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/** What the shell's pairing needs of the rest of the page. */
export interface ShellPairingDeps {
  readonly invoke: Invoke;
  /** A Tauri channel whose messages go to `onEvent`, or a promise of one: the app's imports Tauri's `Channel` only when it
   *  is first needed (state.ts), and Tauri cannot send a promise to the shell, so `start` awaits it before the call. */
  channel(onEvent: (event: unknown) => void): unknown;
  readonly vault: RemoteVault;
  allowDevice(id: string, tokenHash: string): void;
  revokeDevice(id: string): void;
  tailnet?(): string | null;
  onView(view: PairingView): void;
  onPaired(id: string): void;
}

/** The words the shell ends a pairing with, as the page shows them. Anything else is `refused`. */
const REASONS = new Set<PairingFailure>(["wrong_code", "expired", "refused", "full", "taken", "cancelled"]);

function reasonOf(word: unknown): PairingFailure {
  return typeof word === "string" && REASONS.has(word as PairingFailure) ? (word as PairingFailure) : "refused";
}

interface Open {
  readonly pairing: number;
  readonly doorId: string;
  readonly expiresAt: number;
  /** The step the shell last said. `code` is the only one the digits are taken in. */
  phase: "showing" | "checking" | "code" | "finishing" | "keeping";
  may: () => string | null;
  allowMay: () => string | null;
  /** The new phone once the keychain holds it, until the shell says it is paired or refused. */
  kept: string | null;
}

export class ShellPairing implements PairingRole {
  readonly #deps: ShellPairingDeps;
  #open: Open | null = null;
  #view: PairingView = { phase: "idle" };
  /** Bumped by each start and cancel, so a start whose answer comes after a later cancel ends the pairing it made. */
  #turn = 0;
  /** The last cancel sent to the shell, settled either way. Each command runs on a task of its own in the shell, so a
   *  start sent before it settles can find the cancelled pairing still open and be refused `busy` with nothing shown
   *  (CodeRabbit on #908): a start waits for it first. */
  #cancelling: Promise<void> = Promise.resolve();

  constructor(deps: ShellPairingDeps) {
    this.#deps = deps;
  }

  get view(): PairingView {
    return this.#view;
  }

  get doorId(): string | null {
    return this.#open?.doorId ?? null;
  }

  #show(view: PairingView): void {
    this.#view = view;
    this.#deps.onView(view);
  }

  /** Asks the shell for a new code. Refused (false) while one is open here, or when the shell refused it. */
  async start(may: () => string | null = () => null): Promise<boolean> {
    if (may() || this.#open) return false;
    const turn = ++this.#turn;
    let started: { pairing?: unknown; doorId?: unknown; tokenHash?: unknown; link?: unknown; expiresAt?: unknown };
    try {
      // Events of any other pairing, an older one included, are dropped by their number.
      const events: unknown = await this.#deps.channel((event) => this.#event(event));
      // Cancelled or started again while the channel was made: nothing was asked of the shell, so nothing is ended.
      if (turn !== this.#turn) return false;
      await this.#cancelling;
      // Checked again after that wait: a later cancel or start, or the switch going off, may have come during it.
      if (turn !== this.#turn || this.#open || may()) return false;
      started = await this.#deps.invoke("remote_pairing_start", { tailnet: this.#deps.tailnet?.() ?? null, events });
    } catch (error) {
      if (turn === this.#turn && error === "full") this.#show({ phase: "failed", reason: "full" });
      return false;
    }
    const { pairing, doorId, tokenHash, link, expiresAt } = started ?? {};
    if (typeof pairing !== "number" || typeof doorId !== "string" || typeof tokenHash !== "string" || typeof link !== "string" || typeof expiresAt !== "number") {
      if (typeof pairing === "number") this.#cancelAt(pairing);
      return false;
    }
    // Cancelled, started again or switched off while the shell made it: the code is never shown.
    if (turn !== this.#turn || this.#open || may()) {
      this.#cancelAt(pairing);
      return false;
    }
    this.#open = { pairing, doorId, expiresAt, phase: "showing", may, allowMay: () => null, kept: null };
    this.#deps.allowDevice(doorId, tokenHash);
    this.#show({ phase: "showing", link, expiresAt });
    return true;
  }

  /** Ends the open pairing, if any, and forgets its outcome. */
  cancel(): void {
    this.#turn += 1;
    const open = this.#open;
    if (open) {
      this.#end(open);
      this.#cancelAt(open.pairing);
    }
    this.#show({ phase: "idle" });
  }

  #cancelAt(pairing: number): void {
    const cancelling = Promise.resolve(this.#deps.invoke("remote_pairing_cancel", { pairing })).then(
      () => undefined,
      () => undefined,
    );
    this.#cancelling = Promise.all([this.#cancelling, cancelling]).then(() => undefined);
  }

  /** The shell reads the pairing door's streams on every road: the page is never handed one. */
  takeStream(_stream: number, _device: string): boolean {
    return false;
  }

  ownsStream(_stream: number): boolean {
    return false;
  }

  streamClosed(): void {}

  onFrame(): void {}

  /** The four digits the person typed from the phone, and what the new phone may do. Taken once. */
  async typeCode(typed: string, grant: Grant = DEFAULT_GRANT, may: () => string | null = () => null): Promise<boolean> {
    const open = this.#open;
    if (!open || open.phase !== "code") return false;
    if (open.may() || may()) {
      this.#refuse(open);
      return false;
    }
    open.allowMay = may;
    open.phase = "finishing";
    this.#show({ phase: "finishing" });
    try {
      await this.#deps.invoke("remote_pairing_allow", { pairing: open.pairing, code: typed, grant: { level: grant.level, terminal: grant.terminal, manage: grant.manage } });
      return true;
    } catch (error) {
      // A wrong or late code ends the pairing in the shell, which says so on the channel too; whichever comes first ends it
      // here. `closed` means the shell was not waiting for digits, and the pairing's own event says what happened.
      if (this.#open === open && error !== "closed") this.#fail(open, reasonOf(error));
      return false;
    }
  }

  #event(event: unknown): void {
    const e = event as { t?: unknown; pairing?: unknown; phase?: unknown; reason?: unknown; name?: unknown; id?: unknown } | null;
    const open = this.#open;
    if (!e || e.t !== "pairing" || !open || e.pairing !== open.pairing) return;
    switch (e.phase) {
      case "checking":
        if (open.phase !== "showing") return;
        open.phase = "checking";
        this.#show({ phase: "checking", expiresAt: open.expiresAt });
        return;
      case "code":
        if (open.phase !== "checking") return;
        open.phase = "code";
        this.#show({ phase: "code", expiresAt: open.expiresAt });
        return;
      case "registered":
        if (open.phase !== "finishing") return;
        open.phase = "keeping";
        void this.#keep(open);
        return;
      case "paired": {
        const name = typeof e.name === "string" ? e.name : "";
        const id = open.kept;
        this.#end(open, true);
        this.#show({ phase: "paired", name });
        if (id) this.#deps.onPaired(id);
        return;
      }
      case "failed":
        this.#fail(open, reasonOf(e.reason));
        return;
      default:
    }
  }

  /** The phone's passkey checked out in the shell: the page's own checks hold, so the shell keeps the phone; the page
   *  holds its record (no K) and registers its door, and then tells the shell to finish. */
  async #keep(open: Open): Promise<void> {
    if (open.may() || open.allowMay()) return this.#refuse(open);
    let kept: { id?: unknown; name?: unknown; tokenHash?: unknown };
    try {
      kept = await this.#deps.invoke("remote_pairing_keep", { pairing: open.pairing });
    } catch (error) {
      if (this.#open === open && error !== "closed") this.#fail(open, reasonOf(error));
      return;
    }
    const { id, tokenHash } = kept ?? {};
    if (typeof id !== "string" || typeof tokenHash !== "string") {
      if (this.#open === open) this.#refuse(open);
      return;
    }
    open.kept = id;
    const held = await this.#deps.vault.adopt(id).then(() => true, () => false);
    if (this.#open !== open) {
      // Cancelled while the keychain wrote or the page read it back: the shell's cancel forgot the phone, and so did `#end`
      // here, perhaps before the read held it, so it is forgotten again.
      void this.#deps.vault.remove(id).catch(() => undefined);
      return this.#finish(open.pairing, false);
    }
    // Switched off, or the page's check failed, while the keychain wrote or the page read it back: the shell forgets the
    // phone at the word no, and `#end` forgets it here.
    if (!held || open.may() || open.allowMay()) {
      this.#finish(open.pairing, false);
      if (this.#open === open) this.#fail(open, "refused");
      return;
    }
    this.#deps.allowDevice(id, tokenHash);
    this.#finish(open.pairing, true);
  }

  #finish(pairing: number, yes: boolean): void {
    // The shell's answer comes on the channel too (`paired` or `failed`), and that is what the page shows.
    void this.#deps.invoke("remote_pairing_finish", { pairing, yes }).catch(() => undefined);
  }

  /** The page's own check failed: the shell is told to end the pairing, and the page shows it refused. */
  #refuse(open: Open): void {
    this.#cancelAt(open.pairing);
    this.#fail(open, "refused");
  }

  #fail(open: Open, reason: PairingFailure): void {
    if (this.#open !== open) return;
    this.#end(open);
    this.#show({ phase: "failed", reason });
  }

  /** Ends a pairing here: its door is revoked, and a phone kept by it and not paired is forgotten here too (the shell has
   *  already forgotten it in the keychain, or does when it is told no). */
  #end(open: Open, paired = false): void {
    if (this.#open !== open) return;
    this.#open = null;
    this.#deps.revokeDevice(open.doorId);
    if (open.kept !== null && !paired) {
      this.#deps.revokeDevice(open.kept);
      void this.#deps.vault.remove(open.kept).catch(() => undefined);
    }
  }
}
