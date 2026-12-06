// Opening a confirmation only opens its exact request. Only its destructive press settles yes; an early Cancel
// waits for opening and settles no. An uncertain consume reuses that same approval on a later press.
import { isBridgeError } from "../lib/protocol";
import { t } from "../i18n";

export interface RemovalApproval { id: string; revision: number }

export class RemovalIntent {
  private readonly opening: Promise<{ ok: true; approval: RemovalApproval } | { ok: false; error: unknown }>;
  private approved = false;
  /** A yes has been sent at least once, so its answer may have been lost after the server recorded it. */
  private yesSent = false;
  private cancelled = false;
  private busy = false;
  private declined = false;
  private openFailed = false;
  private consumedOnce = false;

  /** True once opening the request failed. Nothing was asked and nothing is approved, so the owner's next press needs a new
   *  intent rather than this one's cached failure. A failure after the yes was sent is not this: that intent keeps its approval. */
  get failedToOpen(): boolean { return this.openFailed; }

  constructor(private readonly actions: {
    open(): Promise<RemovalApproval>;
    decide(approval: RemovalApproval, approve: boolean): Promise<void>;
  }) {
    this.opening = actions.open().then(approval => ({ ok: true, approval }), error => ({ ok: false, error }));
  }

  async cancel(): Promise<void> {
    // Marked before the busy check: a Keep pressed while the approval is still being decided cannot undo that decision, but
    // it must stop `perform` from consuming it (CodeRabbit, 4 Dec 2026), or the member leaves after the owner said keep.
    this.cancelled = true;
    if (this.busy) return;
    this.busy = true;
    try {
      const opened = await this.opening;
      if (opened.ok && !this.approved && !this.declined) {
        await this.actions.decide(opened.approval, false);
        this.declined = true;
      }
    } catch (error) {
      // A terminal request or lost authority cannot settle later. A transport failure still needs a retry of Cancel.
      if (!isBridgeError(error) || !["approval_expired", "approval_not_found", "already_decided", "superseded", "approval_mismatch",
        "approval_owner_mismatch", "signed_out", "not_found", "removed", "unlinked", "owner_only", "no_shop"].includes(error.code)) throw error;
    } finally { this.busy = false; }
  }

  async perform(current: () => boolean, consume: (approval: RemovalApproval) => Promise<unknown>): Promise<boolean> {
    let approval: RemovalApproval;
    try {
      approval = await this.approve();
    } catch (error) {
      // A press that was cancelled while opening settled no and is simply not carried out; any other failure is the caller's.
      // If that no itself failed in transit, the page has already let go of this intent and nobody will press Cancel again, so
      // settle it here: a repeat that succeeds ends the ask, and one that fails is thrown for the caller to report, never lost
      // (CodeRabbit, 6 Dec 2026).
      if (this.cancelled) {
        await this.cancel();
        return false;
      }
      throw error;
    }
    if (this.cancelled || !current()) return false;
    await consume(approval);
    // Recorded before `current` is asked: a Keep pressed while the consume was in flight cannot undo it, so the page still
    // has to read the list again (CodeRabbit, 6 Dec 2026).
    this.consumedOnce = true;
    return current();
  }

  /** True once the consume resolved, whether or not the question was still the open one by then. */
  get consumed(): boolean { return this.consumedOnce; }

  async approve(): Promise<RemovalApproval> {
    if (this.busy || this.cancelled) throw new Error(t("rt.change.refused"));
    this.busy = true;
    try {
      const opened = await this.opening;
      if (!opened.ok) {
        this.openFailed = true;
        throw opened.error;
      }
      // A Cancel that came while opening was still pending could not settle no, because this press held `busy`; it only marked
      // `cancelled`. Settle no here, before any yes is sent, so the ask never ends yes after the owner left (CodeRabbit, 6 Dec 2026).
      if (this.cancelled && !this.approved) {
        if (!this.declined) {
          await this.actions.decide(opened.approval, false);
          this.declined = true;
        }
        throw new Error(t("rt.change.refused"));
      }
      if (!this.approved) {
        const retry = this.yesSent;
        this.yesSent = true;
        try {
          await this.actions.decide(opened.approval, true);
        } catch (error) {
          // A repeat of a yes whose answer was lost finds it already recorded: `already_decided` then means our own yes stands, and
          // the consume that follows is the gate, since the server refuses it if the decision was in fact a no. The first press
          // never takes this way out, so another device's earlier answer is still reported. approval-core's contract is unchanged.
          if (!(retry && isBridgeError(error) && error.code === "already_decided")) throw error;
        }
        this.approved = true;
      }
      return opened.approval;
    } finally { this.busy = false; }
  }
}

// The one removal a page has open. A page holds the intent here so that a removal whose dialog was replaced by another member's, or
// whose page was left, can no longer be carried out when its approval comes back (CodeRabbit, 4 Dec 2026): `perform` asks
// `isCurrent`, and a replaced or released intent is also cancelled so its request settles no.
export class RemovalSlot {
  private held: RemovalIntent | null = null;

  hold(intent: RemovalIntent): void {
    this.drop();
    this.held = intent;
  }

  isCurrent(intent: RemovalIntent): boolean {
    return this.held === intent;
  }

  /** Forgets the held intent and settles its request no. A transport failure of that Cancel is left for the approval to expire. */
  drop(): void {
    const old = this.held;
    this.held = null;
    if (old) void old.cancel().catch(() => undefined);
  }

  /** Forgets `intent` without cancelling it, for a removal that was carried out, while it is still the one held. The owner may have opened
   *  the question for another member while it was carried out: that one is held now, and forgetting it would stop its removal from being
   *  carried out when its approval comes back (CodeRabbit, 5 Dec 2026). */
  clear(intent: RemovalIntent): void {
    if (this.held === intent) this.held = null;
  }
}

/** The removal dialog still open once `done`'s removal was carried out: none if the open one was that removal's, and another member's,
 *  opened while it was carried out, stays open, as its question has not been answered (CodeRabbit, 5 Dec 2026). */
export const leftOpen = <T extends { intent: RemovalIntent }>(open: T | null, done: RemovalIntent): T | null => (open?.intent === done ? null : open);
