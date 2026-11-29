/// Removal uses the same approval-core transitions as the shop deletion confirmation (pilot-store.ts).
/// Its record lives beside the data so consuming a yes and deleting the target can commit in one transaction.
import { decideTransition, openTransition, type ApprovalRecord } from "@manut/approval-core";

export const REMOVAL_TTL_MS = 10 * 60 * 1000;
export const removalKey = (tenant: string, id: string) => `memory-removal:${encodeURIComponent(tenant)}:${id}`;
export type RemovalDetail = { action: "memory.forget"; tenant: string; shopName: string; factId: string; text: string };
export type Removal = { owner: string; record: ApprovalRecord; consumedAt?: number };
type Answer = { status: number; body: unknown };
const refused = (error: string, status = 409): Answer => ({ status, body: { error } });

export function openRemoval(kv: SyncKvStorage, owner: string, detail: RemovalDetail, now: number): Answer {
  const id = crypto.randomUUID();
  const key = removalKey(detail.tenant, id);
  const { result, next } = openTransition(kv.get<Removal>(key)?.record, {
    id, kind: "command", detail, expiresAt: now + REMOVAL_TTL_MS,
    options: [{ id: "remove", label: "Forget fact", effect: "approve" }, { id: "keep", label: "Cancel", effect: "decline" }],
  }, now);
  if (!result.ok || !next) throw new Error("removal_not_opened");
  kv.put(key, { owner, record: next } satisfies Removal);
  return { status: 200, body: { request: result.request } };
}

export function decideRemoval(kv: SyncKvStorage, tenant: string, owner: string, id: string, seenRevision: number,
  approve: boolean, now: number): Answer {
  const key = removalKey(tenant, id);
  const stored = kv.get<Removal>(key);
  if (!stored) return refused("approval_not_found", 404);
  if (stored.owner !== owner) return refused("approval_owner_mismatch", 403);
  const { result, next } = decideTransition(stored.record, {
    requestId: id, optionId: approve ? "remove" : "keep", seenRevision, decidedBy: owner, role: "owner",
  }, { running: {}, now });
  if (!result.ok) return refused(result.refused === "expired" ? "approval_expired" : result.refused,
    result.refused === "expired" ? 410 : 409);
  if (next) kv.put(key, { ...stored, record: next });
  return { status: 200, body: { decision: result.decision } };
}

/// Checks the settled yes at the final trusted boundary. The caller writes consumedAt only with the successful deletion.
export function removalPermission(kv: SyncKvStorage, tenant: string, owner: string, id: string, approval: string, now: number):
  { ok: true; stored: Removal } | { ok: false; answer: Answer } {
  const fail = (error: string, status = 409) => ({ ok: false as const, answer: refused(error, status) });
  const stored = kv.get<Removal>(removalKey(tenant, approval));
  if (!stored) return fail("approval_not_found", 404);
  if (stored.owner !== owner) return fail("approval_owner_mismatch", 403);
  const { record } = stored;
  const detail = record.request.detail as RemovalDetail | undefined;
  if (record.request.id !== approval || record.request.kind !== "command" || detail?.action !== "memory.forget" ||
      detail.tenant !== tenant || detail.factId !== id) return fail("approval_mismatch");
  if (stored.consumedAt !== undefined) return fail("approval_consumed");
  if (record.request.expiresAt === undefined || now >= record.request.expiresAt) return fail("approval_expired", 410);
  if (record.status !== "decided") return fail("approval_required");
  if (record.decision.role !== "owner" || record.decision.decidedBy !== owner ||
      record.decision.requestId !== approval || record.decision.seenRevision !== record.request.revision) return fail("approval_mismatch");
  if (record.request.options.find(option => option.id === record.decision.optionId)?.effect !== "approve") return fail("approval_declined");
  return { ok: true, stored };
}

/// Forget must remove the words from abandoned asks too, while retaining decisions and replay protection.
export function forgetRemovalWords(kv: SyncKvStorage, tenant: string, factId: string): void {
  for (const [key, stored] of kv.list<Removal>({ prefix: `memory-removal:${encodeURIComponent(tenant)}:` })) {
    const detail = stored.record.request.detail as RemovalDetail;
    if (detail.factId !== factId) continue;
    kv.put(key, { ...stored, record: { ...stored.record, request: { ...stored.record.request, detail: { ...detail, text: "" } } } });
  }
}
