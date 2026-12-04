// Opening a confirmation only opens its exact request. Only its destructive press settles yes; an early Cancel
// waits for opening and settles no. An uncertain consume reuses that same approval on a later press.
import { isBridgeError } from "../lib/protocol";
import { t } from "../i18n";

export interface RemovalApproval { id: string; revision: number }

export class RemovalIntent {
  private readonly opening: Promise<{ ok: true; approval: RemovalApproval } | { ok: false; error: unknown }>;
  private approved = false;
  private cancelled = false;
  private busy = false;
  private openFailed = false;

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
    if (this.busy) return;
    this.busy = true;
    this.cancelled = true;
    try {
      const opened = await this.opening;
      if (opened.ok && !this.approved) await this.actions.decide(opened.approval, false);
    } catch (error) {
      // A terminal request or lost authority cannot settle later. A transport failure still needs a retry of Cancel.
      if (!isBridgeError(error) || !["approval_expired", "approval_not_found", "already_decided", "superseded", "approval_mismatch",
        "approval_owner_mismatch", "signed_out", "not_found", "removed", "unlinked", "owner_only", "no_shop"].includes(error.code)) throw error;
    } finally { this.busy = false; }
  }

  async perform(current: () => boolean, consume: (approval: RemovalApproval) => Promise<unknown>): Promise<boolean> {
    const approval = await this.approve();
    if (!current()) return false;
    await consume(approval);
    return current();
  }

  async approve(): Promise<RemovalApproval> {
    if (this.busy || this.cancelled) throw new Error(t("rt.change.refused"));
    this.busy = true;
    try {
      const opened = await this.opening;
      if (!opened.ok) {
        this.openFailed = true;
        throw opened.error;
      }
      if (!this.approved) {
        await this.actions.decide(opened.approval, true);
        this.approved = true;
      }
      return opened.approval;
    } finally { this.busy = false; }
  }
}
