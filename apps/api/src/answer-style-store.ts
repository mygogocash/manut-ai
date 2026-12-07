/// Per-workspace answer style (item 237x, Settings › How Manut answers), kept in the workspace's TenantObject
/// (`t:${tenant}`) beside its facts, chat and daily summary switch so tenant export reads it and every tenant wipe
/// removes it.
///
/// Absent means the default style (friendly, normal, no custom instructions, `updatedAt: null`). Only the Worker
/// reaches these paths: writes additionally require the `x-answer-style` header, matching `x-summary` and `x-people`,
/// and validate tone, length, character cap and approval-override rules inside the store before persisting.

import {
  DEFAULT_ANSWER_STYLE,
  validateAnswerStyle,
  type AnswerStyle,
} from "@manut/agent-prompts";
import { readJsonBody } from "./body";
import { isValidTenant } from "./companies";

export type StoredAnswerStyle = AnswerStyle & {
  readonly updatedAt: string | null;
};

const MAX_BODY_BYTES = 4 * 1024;
const key = (tenant: string) => `answer-style:${encodeURIComponent(tenant)}`;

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
/// - `POST /answer-style` with `x-answer-style: 1` and `{ tenant, tone, length, instructions }`: validates and stores
///   the workspace's answer style atomically.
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
  const checked = validateAnswerStyle(body);
  if (!checked.ok) return json({ error: checked.reason }, 400);
  const tenant = body.tenant;
  const style = checked.style;
  const record = storage.transactionSync((): StoredAnswerStyle => {
    const next: StoredAnswerStyle = {
      tone: style.tone,
      length: style.length,
      instructions: style.instructions,
      updatedAt: new Date().toISOString(),
    };
    storage.kv.put(key(tenant), next);
    return next;
  });
  return json(record);
}

/// Part of the TenantObject's tenant wipe: removes the workspace's stored answer style.
export async function wipeAnswerStyleTenant(storage: DurableObjectStorage, tenant: string): Promise<void> {
  await storage.delete(key(tenant));
}
