import { InMemoryApprovalStore } from "@manut/approval-core";
import type { ApprovalChoice } from "../lib/protocol";
import type { ChatEvent } from "./host";

/** Kept lanes retain the agent's request identity across fresh adapters. Opening the same request again cannot
 * reset a decision, and no decision is delivered merely because its lines were replayed. */
export class DaemonLaneAsks {
  private readonly store = new InMemoryApprovalStore();
  private readonly known = new Set<string>();
  private key(lane: string, request: string): string { return JSON.stringify([lane, request]); }

  observe(lane: string, event: ChatEvent): void {
    if (typeof event.request_id !== "string") return;
    const id = this.key(lane, event.request_id);
    if (event.event === "approval.request" && Array.isArray(event.choices)) {
      const choices = event.choices.filter((choice): choice is ApprovalChoice => choice === "deny" || choice === "once" || choice === "session");
      // approval-core holds no request without an option, so one with no choice it knows is never registered here: it
      // stays with the adapter's own once-only answer instead of becoming an ask nobody can settle
      if (choices.length === 0) return;
      this.known.add(id);
      void this.store.open({ id, kind: "command", options: choices.map((choice) => ({ id: choice, label: choice, effect: choice === "deny" ? "decline" : "approve" })),
        detail: { request_id: event.request_id, title: event.title ?? "", command: event.command ?? "" } });
    } else if (event.event === "clarify.request") {
      this.known.add(id);
      void this.store.open({ id, kind: "command", options: [{ id: "answer", label: "answer", effect: "approve" }],
        detail: { request_id: event.request_id, question: event.question ?? "", questions: event.questions ?? [] } });
    } else if (event.event === "prompt.expired" || event.event === "approval.resolved" || event.event === "clarify.resolved") {
      void this.store.withdraw(id);
    }
  }

  has(lane: string, request: string): boolean { return this.known.has(this.key(lane, request)); }

  /** A failed delivery stays decided: an uncertain reply must never be automatically retried. */
  async settle(lane: string, request: string, choice: ApprovalChoice | "answer", deliver: () => Promise<void>): Promise<void> {
    const result = await this.store.decide({ requestId: this.key(lane, request), optionId: choice, seenRevision: 1,
      decidedBy: "local:owner", role: "owner" }, { running: {} });
    if (!result.ok) throw Object.assign(new Error(result.refused), { code: result.refused });
    await deliver();
  }
}
