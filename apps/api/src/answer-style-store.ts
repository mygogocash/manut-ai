/// Per-workspace answer style (item 237x, Settings › How Manut answers), kept in the workspace's TenantObject
/// (`t:${tenant}`) beside its facts, chat and daily summary switch so tenant export reads it and every tenant wipe
/// removes it.
///
/// Absent means the default style (friendly, normal, no custom instructions, `updatedAt: null`). Only the Worker
/// reaches these paths: writes additionally require the `x-answer-style` header, matching `x-summary` and `x-people`,
/// and validate tone, length, character cap and approval-override rules inside the store before persisting.

import {
  checkAnswerInstructions,
  DEFAULT_ANSWER_STYLE,
  validateAnswerStylePatch,
  type AnswerStyle,
  type AnswerStylePatch,
} from "@manut/agent-prompts";
import { maskSecrets } from "@manut/mask-secrets";
import { readJsonBody } from "./body";
import { isValidTenant } from "./companies";

export type StoredAnswerStyle = AnswerStyle & {
  readonly updatedAt: string | null;
};

const MAX_BODY_BYTES = 4 * 1024;
const key = (tenant: string) => `answer-style:${encodeURIComponent(tenant)}`;
const tombKey = (tenant: string) => `tomb:${tenant}`;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// The workspace's stored answer style, or defaults when the owner has never saved one.
export function readAnswerStyle(kv: SyncKvStorage, tenant: string): StoredAnswerStyle {
  return kv.get<StoredAnswerStyle>(key(tenant)) ?? { ...DEFAULT_ANSWER_STYLE, updatedAt: null };
}

/// `/answer-style` on a TenantObject:
/// - `GET /answer-style?tenant=`: returns the stored answer style (or defaults when unset). Used by chat, workers,
///   owner/helper reads and tenant export.
/// - `POST /answer-style` with `x-answer-style: 1` and `{ tenant, ...fields }`, where the fields are a non-empty subset of
///   `tone`, `length` and `instructions`: masks any pasted secrets, re-validates length and approval-override rules,
///   refuses deleted/tombstoned tenants (`404 not_found`), and merges the fields into the stored style atomically.
export async function answerStyleTenantRoute(
  storage: DurableObjectStorage,
  request: Request,
  url: URL,
): Promise<Response> {
  if (request.method === "GET" && url.pathname === "/answer-style") {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!isValidTenant(tenant)) return json({ error: "invalid_request" }, 400);
    try {
      return json(readAnswerStyle(storage.kv, tenant));
    } catch {
      return json({ error: "answer_style_unavailable" }, 503);
    }
  }
  if (request.headers.get("x-answer-style") !== "1") return json({ error: "forbidden" }, 403);
  if (request.method !== "POST" || url.pathname !== "/answer-style") return json({ error: "not_found" }, 404);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !isValidTenant(body.tenant)) return json({ error: "invalid_request" }, 400);
  // The body is the tenant plus a non-empty subset of the three fields; the merge with what is stored happens inside the
  // transaction below, so two writers each changing one field never undo each other.
  const fields = Object.fromEntries(Object.entries(body).filter(([name]) => name !== "tenant"));
  const checked = validateAnswerStylePatch(fields);
  if (!checked.ok) return json({ error: checked.reason }, 400);
  let patch: AnswerStylePatch = checked.patch;
  // Mask any pasted credentials before persistence so secrets are never stored in DO storage or returned to helpers.
  if (patch.instructions !== undefined) {
    const masked = checkAnswerInstructions(maskSecrets(patch.instructions));
    if (!masked.ok) {
      return json({ error: masked.reason === "invalid_type" ? "invalid_request" : masked.reason }, 400);
    }
    patch = { ...patch, instructions: masked.instructions };
  }
  const tenant = body.tenant;
  const record = storage.transactionSync((): StoredAnswerStyle | null => {
    // Refuse writes once a tenant wipe has tombstoned the workspace so an in-flight PUT cannot outlive deletion.
    if (storage.kv.get(tombKey(tenant)) !== undefined) return null;
    const current = readAnswerStyle(storage.kv, tenant);
    const next: StoredAnswerStyle = {
      tone: patch.tone ?? current.tone,
      length: patch.length ?? current.length,
      instructions: patch.instructions ?? current.instructions,
      updatedAt: new Date().toISOString(),
    };
    storage.kv.put(key(tenant), next);
    return next;
  });
  if (!record) return json({ error: "not_found" }, 404);
  return json(record);
}

/// Part of the TenantObject's tenant wipe: removes the workspace's stored answer style synchronously inside the
/// wipe's tombstone transaction so no concurrent write can commit after deletion.
export function wipeAnswerStyleTenant(storage: DurableObjectStorage, tenant: string): void {
  storage.kv.delete(key(tenant));
}
