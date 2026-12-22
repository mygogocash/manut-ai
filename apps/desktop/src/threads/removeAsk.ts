// The one confirmation for removing a Buddy conversation. Opening records an exact approval; only the destructive
// button settles a yes and consumes it. Cancel, Escape and the veil settle a no. Failed writes are never retried here.
import { isBridgeError } from "../lib/protocol";
import type { RemovalApproval } from "./types";
import { t } from "../i18n";

/** The conversation a question is about: the member whose thread it is, its id, and the name the question gives it ("" until a message
 *  named it). */
export interface ConversationRef {
  bot: string;
  thread: string;
  title: string;
  /** Whether a turn is currently running in this conversation and must be asked to stop first (item 368). */
  running?: boolean;
}

export interface RemoveState {
  asked: ConversationRef | null;
  /** The removal is on its way: nothing else can be pressed. */
  busy: boolean;
  /** Why the last press did not remove it, in the runtime's words; null otherwise. */
  error: string | null;
}

const IDLE: RemoveState = { asked: null, busy: false, error: null };

/** A refusal as the question says it: the runtime's own sentence, or a plain one for a failure that has none. */
function words(e: unknown): string {
  if (isBridgeError(e) && typeof e.message === "string" && e.message) return e.message;
  return e instanceof Error && e.message ? e.message : t("rt.chat.removeRefused");
}

/** The one question, over `remove` (the store's `removeThread`: it forgets the conversation's chat and row once the runtime has
 *  removed it). Tests make their own; the app has one (`removeAsk`). */
export class RemoveAsk {
  private state: RemoveState = IDLE;
  private readonly subs = new Set<() => void>();

  private opening: Promise<{ ok: true; approval: RemovalApproval | null } | { ok: false; error: unknown }> | null = null;
  private approved = false;
  private gen = 0;

  constructor(private readonly actions: {
    open(c: ConversationRef): Promise<RemovalApproval | null>;
    decide(c: ConversationRef, approval: RemovalApproval, approve: boolean): Promise<void>;
    remove(c: ConversationRef, approval: RemovalApproval | null): Promise<void>;
    /** Returns whether the conversation currently has a running turn that must be stopped before deleting (item 368). */
    isRunning?(c: ConversationRef): boolean;
    /** Stops a running turn before hiding or removing the conversation (item 368). */
    stop?(c: ConversationRef): Promise<void>;
    /** Schedules an 8-second deferred-commit Undo flow instead of removing immediately (item 368). */
    schedule?(c: ConversationRef, approval: RemovalApproval | null): void;
  }) {}

  readonly get = (): RemoveState => this.state;

  readonly subscribe = (fn: () => void): (() => void) => {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  };

  private set(next: RemoveState): void {
    this.state = next;
    for (const fn of [...this.subs]) fn();
  }

  /** The row opens the exact ask without choosing an answer. Its title is the one this question shows. */
  ask(c: ConversationRef): void {
    if (this.state.asked) return;
    const mine = ++this.gen;
    this.approved = false;
    this.opening = this.actions.open(c).then(
      approval => ({ ok: true as const, approval }),
      error => {
        if (this.gen === mine && this.state.asked === c) this.set({ asked: c, busy: this.state.busy, error: words(error) });
        return { ok: false as const, error };
      },
    );
    this.set({ asked: c, busy: false, error: null });
  }

  /** Closes any open dialog on workspace switch or deliberate sign-out so in-flight calls never leak across scopes. */
  resetForScopeChange(decline: boolean): void {
    this.gen += 1;
    const prev = this.state.asked;
    const prevOpening = this.opening;
    const wasApproved = this.approved;
    this.opening = null;
    this.approved = false;
    if (prev) this.set(IDLE);
    if (decline && prev && prevOpening && !wasApproved) {
      void prevOpening
        .then((opened) => (opened?.ok && opened.approval ? this.actions.decide(prev, opened.approval, false) : undefined))
        .catch(() => {});
    }
  }

  /** A press made while the request is opening waits for it, so an early Cancel still settles a no. */
  async cancel(): Promise<void> {
    const { asked, busy } = this.state;
    if (!asked || busy) return;
    const mine = this.gen;
    this.set({ asked, busy: true, error: null });
    const opened = await this.opening;
    if (this.gen !== mine) return;
    try {
      if (opened?.ok && opened.approval && !this.approved) await this.actions.decide(asked, opened.approval, false);
      if (this.gen !== mine) return;
      this.opening = null;
      this.set(IDLE);
    } catch (e) {
      if (this.gen !== mine) return;
      if (isBridgeError(e) && ["approval_expired", "approval_not_found", "already_decided", "superseded", "approval_mismatch", "approval_owner_mismatch", "signed_out", "not_found", "removed", "unlinked", "owner_only", "no_shop"].includes(e.code)) {
        this.opening = null;
        this.set(IDLE);
        return;
      }
      this.set({ asked, busy: false, error: words(e) });
    }
  }

  /** Only this press approves or schedules deletion. Stops a running turn first when active, and reuses the same approval on retry. */
  async confirm(): Promise<void> {
    const { asked, busy } = this.state;
    if (!asked || busy) return;
    const mine = this.gen;
    this.set({ asked, busy: true, error: null });
    try {
      const opened = await this.opening;
      if (this.gen !== mine) return;
      if (!opened?.ok) throw opened?.error;
      // Stop a running turn before hiding or deleting the conversation so background work stops cleanly first (item 368).
      const running = this.actions.isRunning ? this.actions.isRunning(asked) : !!asked.running;
      if (running && this.actions.stop) {
        await this.actions.stop(asked);
        if (this.gen !== mine) return;
      }
      if (this.actions.schedule) {
        this.opening = null;
        this.set(IDLE);
        this.actions.schedule(asked, opened.approval);
        return;
      }
      if (opened.approval && !this.approved) {
        await this.actions.decide(asked, opened.approval, true);
        if (this.gen !== mine) return;
        this.approved = true;
      }
      await this.actions.remove(asked, opened.approval);
      if (this.gen !== mine) return;
      this.opening = null;
      this.set(IDLE);
    } catch (e) {
      if (this.gen !== mine) return;
      this.set({ asked, busy: false, error: words(e) });
    }
  }
}
