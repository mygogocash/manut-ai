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
      if (opened.ok && !this.approved) await this.actions.decide(opened.approval, false);
    } catch (error) {
      // A terminal request or lost authority cannot settle later. A transport failure still needs a retry of Cancel.
      if (!isBridgeError(error) || !["approval_expired", "approval_not_found", "already_decided", "superseded", "approval_mismatch",
        "approval_owner_mismatch", "signed_out", "not_found", "removed", "unlinked", "owner_only", "no_shop"].includes(error.code)) throw error;
    } finally { this.busy = false; }
  }

  async perform(current: () => boolean, consume: (approval: RemovalApproval) => Promise<unknown>): Promise<boolean> {
    const approval = await this.approve();
    if (this.cancelled || !current()) return false;
    await consume(approval);
    return current();
  }

  async approve(): Promise<RemovalApproval> {
    if (this.busy || this.cancelled) throw new Error(t("rt.change.refused"));
    this.busy = true;
    try {
      const opened = await this.opening;
      if (!opened.ok) throw opened.error;
      if (!this.approved) {
        await this.actions.decide(opened.approval, true);
        this.approved = true;
      }
      return opened.approval;
    } finally { this.busy = false; }
  }
}
