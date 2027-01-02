// The two hashes the task's Durable Object binds things with: a request to its idempotency key (`requestHash`), and an
// approved action to its exact content (`payloadHash` of `actionHashable`). Each hashes a serialization whose key order
// cannot change the digest. They are apart from `task-object.ts` so both read in one place, away from the routes that
// ask for them (rfc7a: moved out of it unchanged). `canonical` and `stableStringify` are one function under two names;
// the move leaves them as they were.
import type { HashedActionFields } from "./task-types";

/// Deterministic serialization for request hashing: object keys sorted
/// recursively, so equivalent payloads hash alike regardless of key order.
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
}

/// Binds an idempotency key to one exact request: method, normalized route,
/// and canonical body. The same key with a different payload is a client bug,
/// answered 409 rather than replaying somebody else's outcome.
export async function requestHash(method: string, route: string, raw: string): Promise<string> {
  let normalized: unknown = raw;
  try {
    normalized = JSON.parse(raw);
  } catch {
    // Unparseable bodies keep their raw form; shape validation answers 400.
  }
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${method}\n${route}\n${canonical(normalized)}`),
  );
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/// Deterministic serialization for hashing: object keys sorted recursively,
/// so equivalent payloads hash alike regardless of key order.
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(",")}}`;
}

export async function payloadHash(content: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stableStringify(content)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/// Everything a human approves, in the one shape that is hashed. Propose
/// hashes the validated request through it and dispatch begin hashes the
/// stored record through it, so the two digests agree exactly when the
/// content is what was approved. Lists are sorted because their order
/// carries no meaning, and absent optionals hash as empty or null so a
/// stored record, which omits them, matches the request that proposed it.
export function actionHashable(fields: HashedActionFields): Record<string, unknown> {
  return {
    connectionId: fields.connectionId,
    providerAccountId: fields.providerAccountId,
    operationType: fields.operationType,
    targetResourceId: fields.targetResourceId,
    resourceScope: [...fields.resourceScope].sort(),
    payload: fields.payload,
    recipients: [...(fields.recipients ?? [])].sort(),
    attachmentHashes: [...(fields.attachmentHashes ?? [])].sort(),
    expectedTargetRevision: fields.expectedTargetRevision ?? null,
    grantRevision: fields.grantRevision,
    expiresAt: fields.expiresAt,
  };
}
