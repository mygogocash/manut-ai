// The server's exact removal request stays in this live runtime, never in its offline read. A local publishing ask
// cannot substitute for it: opening, the owner's decision and consumption are separate operations.
import { decodeDecision, decodeRequest, toKnownRequest, type ApprovalRequest } from "@manut/approval-core";
import { isObj } from "../../lib/guards";
import type { RemovalApproval } from "../removalIntent";

export class RemovalRequests {
  private readonly requests = new Map<string, { shop: string; target: string; request: ApprovalRequest; approved: boolean }>();

  opened(json: unknown, shop: string, target: string, detail: Record<string, string>): RemovalApproval | null {
    try {
      const request = isObj(json) ? toKnownRequest(decodeRequest(json.request)) : undefined;
      if (!request || request.kind !== "command" || !request.expiresAt || request.expiresAt <= Date.now() ||
          !isObj(request.detail) || request.detail.tenant !== shop ||
          !Object.entries(detail).every(([key, value]) => (request.detail as Record<string, unknown>)[key] === value) ||
          !request.options.some(o => o.id === "remove" && o.effect === "approve") ||
          !request.options.some(o => o.id === "keep" && o.effect === "decline")) return null;
      this.requests.set(request.id, { shop, target, request, approved: false });
      return { id: request.id, revision: request.revision };
    } catch { return null; }
  }

  consumed(id: string): void {
    const forgotten = this.requests.get(id);
    if (!forgotten) return;
    for (const [key, held] of this.requests) {
      if (held.shop === forgotten.shop && held.target === forgotten.target) this.requests.delete(key);
    }
  }

  get(id: string, shop?: string, target?: string) {
    const stored = this.requests.get(id);
    return stored && (shop === undefined || stored.shop === shop) && (target === undefined || stored.target === target) ? stored : null;
  }

  decided(id: string, json: unknown, approve: boolean): boolean {
    try {
      const held = this.get(id);
      const decision = isObj(json) ? decodeDecision(json.decision) : null;
      if (!held || !decision || decision.requestId !== id || decision.seenRevision !== held.request.revision ||
          decision.role !== "owner" || !decision.decidedBy || decision.optionId !== (approve ? "remove" : "keep")) return false;
      held.approved = approve;
      return true;
    } catch { return false; }
  }
}
