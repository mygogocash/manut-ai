/// Removal approvals live beside their targets so the stores can consume a yes and delete in one transaction.
/// Each kind keeps its existing storage namespace and displayed detail while sharing approval-core's transitions.
import { decideTransition, openTransition, type ApprovalRecord } from "@manut/approval-core";

const REMOVAL_TTL_MS = 10 * 60 * 1000;
type RemovalDetails = {
  chat: { action: "chat.thread.remove"; threadId: string; title: string };
  artifact: { action: "artifact.remove"; artifactId: string; title: string };
  memory: { action: "memory.forget"; factId: string; text: string };
  routine: { action: "routine.remove"; routineId: string; name: string };
  /// A member of the AI team taken off it (item 237e): the roster id and the name the owner was asked about.
  member: { action: "team.member.remove"; memberId: string; name: string };
  /// A page or a sheet a member made and the app keeps (item 237q2): its id and the name the owner was asked about.
  made: { action: "made.remove"; madeId: string; name: string };
};
export type RemovalDetail<K extends keyof RemovalDetails = keyof RemovalDetails> =
  { tenant: string; shopName: string } & RemovalDetails[K];
export type Removal = { owner: string; record: ApprovalRecord; consumedAt?: number };
type Answer = { status: number; body: unknown };
const refused = (error: string, status = 409): Answer => ({ status, body: { error } });

function removalApproval<K extends keyof RemovalDetails>(kind: {
  prefix: string;
  action: RemovalDetail<K>["action"];
  idField: keyof RemovalDetail<K>;
  label: string;
  blank?: (detail: RemovalDetail<K>) => RemovalDetail<K>;
}) {
  const prefix = (tenant: string) => `${kind.prefix}:${encodeURIComponent(tenant)}:`;
  const key = (tenant: string, id: string) => `${prefix(tenant)}${id}`;
  const blankWords = (stored: Removal): Removal => kind.blank ? {
    ...stored, record: { ...stored.record, request: { ...stored.record.request,
      detail: kind.blank(stored.record.request.detail as RemovalDetail<K>) } },
  } : stored;

  return {
    key,
    open(kv: SyncKvStorage, owner: string, detail: Omit<RemovalDetail<K>, "action">, now: number): Answer {
      const id = crypto.randomUUID();
      const storageKey = key(detail.tenant, id);
      const { result, next } = openTransition(kv.get<Removal>(storageKey)?.record, {
        id, kind: "command", detail: { action: kind.action, ...detail }, expiresAt: now + REMOVAL_TTL_MS,
        options: [{ id: "remove", label: kind.label, effect: "approve" }, { id: "keep", label: "Cancel", effect: "decline" }],
      }, now);
      if (!result.ok || !next) throw new Error("removal_not_opened");
      kv.put(storageKey, { owner, record: next } satisfies Removal);
      return { status: 200, body: { request: result.request } };
    },

    decide(kv: SyncKvStorage, tenant: string, owner: string, id: string, seenRevision: number,
      approve: boolean, now: number): Answer {
      const storageKey = key(tenant, id);
      const stored = kv.get<Removal>(storageKey);
      if (!stored) return refused("approval_not_found", 404);
      if (stored.owner !== owner) return refused("approval_owner_mismatch", 403);
      const { result, next } = decideTransition(stored.record, {
        requestId: id, optionId: approve ? "remove" : "keep", seenRevision, decidedBy: owner, role: "owner",
      }, { running: {}, now });
      // A repeat of a yes whose answer was lost hears the decision that stands, so the caller can check it was its own yes and
      // not another device's no before it goes on.
      if (!result.ok && result.refused === "already_decided") {
        return { status: 409, body: { error: "already_decided", decision: result.decision } };
      }
      if (!result.ok) return refused(result.refused === "expired" ? "approval_expired" : result.refused,
        result.refused === "expired" ? 410 : 409);
      if (next) kv.put(storageKey, { ...stored, record: next });
      return { status: 200, body: { decision: result.decision } };
    },

    /// The permission check never consumes. The caller writes the marker only with the successful deletion.
    permission(kv: SyncKvStorage, tenant: string, owner: string, id: string, approval: string, now: number):
      { ok: true; stored: Removal; detail: RemovalDetail<K> } | { ok: false; answer: Answer } {
      const fail = (error: string, status = 409) => ({ ok: false as const, answer: refused(error, status) });
      const stored = kv.get<Removal>(key(tenant, approval));
      if (!stored) return fail("approval_not_found", 404);
      if (stored.owner !== owner) return fail("approval_owner_mismatch", 403);
      const { record } = stored;
      const detail = record.request.detail as RemovalDetail<K> | undefined;
      if (record.request.id !== approval || record.request.kind !== "command" || detail?.action !== kind.action ||
          detail.tenant !== tenant || detail[kind.idField] !== id) return fail("approval_mismatch");
      if (stored.consumedAt !== undefined) return fail("approval_consumed");
      if (record.request.expiresAt === undefined || now >= record.request.expiresAt) return fail("approval_expired", 410);
      if (record.status !== "decided") return fail("approval_required");
      if (record.decision.role !== "owner" || record.decision.decidedBy !== owner ||
          record.decision.requestId !== approval || record.decision.seenRevision !== record.request.revision) return fail("approval_mismatch");
      if (record.request.options.find(option => option.id === record.decision.optionId)?.effect !== "approve") return fail("approval_declined");
      return { ok: true, stored, detail };
    },

    /// This only prepares the value; its write stays in the store's deletion transaction.
    consumed(stored: Removal, now: number): Removal {
      return { ...blankWords(stored), consumedAt: now };
    },

    /// Forget removes words from abandoned asks too, retaining their decisions and replay protection.
    forgetWords(kv: SyncKvStorage, tenant: string, id: string): void {
      for (const [storageKey, stored] of kv.list<Removal>({ prefix: prefix(tenant) })) {
        const detail = stored.record.request.detail as RemovalDetail<K>;
        if (detail[kind.idField] !== id) continue;
        kv.put(storageKey, blankWords(stored));
      }
    },
  };
}

export const chatRemoval = removalApproval<"chat">({
  prefix: "chat-removal", action: "chat.thread.remove", idField: "threadId", label: "Remove conversation",
});
export const artifactRemoval = removalApproval<"artifact">({
  prefix: "artifact-removal", action: "artifact.remove", idField: "artifactId", label: "Remove link",
});
export const memoryRemoval = removalApproval<"memory">({
  prefix: "memory-removal", action: "memory.forget", idField: "factId", label: "Forget fact",
  blank: detail => ({ ...detail, text: "" }),
});
/// A routine's name is the owner's own words but no secret the team was told, so it stays with the consumed marker as a
/// conversation's title does (item 238b).
export const routineRemoval = removalApproval<"routine">({
  prefix: "routine-removal", action: "routine.remove", idField: "routineId", label: "Remove routine",
});
/// Something a member made (item 237q2). Its name goes with it once it is deleted: a name is a member's words about the
/// workspace's own work, so the consumed marker keeps only the id, as a forgotten fact keeps no text.
export const madeRemoval = removalApproval<"made">({
  prefix: "made-removal", action: "made.remove", idField: "madeId", label: "Delete",
  blank: detail => ({ ...detail, name: "" }),
});
export const memberRemoval = removalApproval<"member">({
  prefix: "member-removal", action: "team.member.remove", idField: "memberId", label: "Remove from team",
});
