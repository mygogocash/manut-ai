/// Settings › How Manut answers (item 237x): per-workspace tone, answer length and bounded style instructions kept in
/// the workspace's TenantObject (`answer-style-store.ts`) and passed into Manut's and the team's prompts
/// (`@manut/agent-prompts`).
///
/// - `GET /v1/answers/style`: readable by both the workspace owner and a helper of that workspace so helpers see the
///   owner's choices read-only (`docs/design/redesign/flows/account.md:179`).
/// - `PUT /v1/answers/style` with exact `{ tone, length, instructions }`: owner only (`403 owner_only` for helpers).
///   Refuses unknown tones/lengths (`400 invalid_request`), instructions over 500 code points (`400 too_long`) and any
///   instructions that attempt to weaken approvals or bypass asking first (`400 weakens_approvals`).

import {
  checkAnswerInstructions,
  isAnswerLength,
  isAnswerTone,
  MAX_ANSWER_INSTRUCTIONS_CHARS,
  validateAnswerStyle,
} from "@manut/agent-prompts";
import { maskSecrets } from "@manut/mask-secrets";
import type { StoredAnswerStyle } from "./answer-style-store";
import { readJsonBody } from "./body";
import { callerOf, readShop, type PeopleEnv } from "./people";
import { tenantCall, type TenantDataEnv } from "./tenant-data";

export const ANSWER_STYLE_PATH = "/v1/answers/style";
const MAX_BODY_BYTES = 4 * 1024;
const BODY_KEYS = ["tone", "length", "instructions"] as const;

export type AnswerStyleEnv = PeopleEnv & Pick<TenantDataEnv, "TENANT">;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(body: Record<string, unknown>, allowed: readonly string[]): boolean {
  const keys = Object.keys(body);
  return keys.length === allowed.length && allowed.every((name) => Object.hasOwn(body, name));
}

function parseStoredAnswerStyle(value: unknown): StoredAnswerStyle | null {
  if (!isRecord(value)) return null;
  if (!isAnswerTone(value.tone) || !isAnswerLength(value.length) || typeof value.instructions !== "string") return null;
  if (value.updatedAt !== null && typeof value.updatedAt !== "string") return null;
  return {
    tone: value.tone,
    length: value.length,
    instructions: value.instructions,
    updatedAt: value.updatedAt,
  };
}

/// Reads the workspace's stored answer style from its TenantObject for chat, workers and the settings GET route.
export async function readWorkspaceAnswerStyle(
  env: Pick<TenantDataEnv, "TENANT">,
  tenant: string,
): Promise<{ ok: true; style: StoredAnswerStyle } | { ok: false }> {
  try {
    const response = await tenantCall(env, tenant, `/answer-style?tenant=${encodeURIComponent(tenant)}`);
    if (!response.ok) {
      await response.body?.cancel();
      return { ok: false };
    }
    const decoded = parseStoredAnswerStyle(await response.json());
    // Fail closed if the Durable Object returns an unexpected shape rather than silently substituting defaults.
    if (!decoded) return { ok: false };
    return { ok: true, style: decoded };
  } catch {
    return { ok: false };
  }
}

/// `/v1/answers/style`, or null for any other path. Order follows the API's shop routes: who is asking (401/503), role
/// on writes (403 `owner_only` for helpers on non-GET), method (405), query/body (400/413), then workspace (404).
export async function answerStyleRoute(
  request: Request,
  url: URL,
  env: AnswerStyleEnv,
): Promise<Response | null> {
  if (url.pathname !== ANSWER_STYLE_PATH) return null;
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  // Helpers may read the workspace's answer style so Settings shows it read-only, but only the owner may change it.
  if (caller.role !== "owner" && request.method !== "GET") return json({ error: "owner_only" }, 403);
  if (request.method !== "GET" && request.method !== "PUT") return json({ error: "method_not_allowed" }, 405);
  if (url.search !== "") return json({ error: "invalid_request" }, 400);

  let validated: ReturnType<typeof validateAnswerStyle> | null = null;
  if (request.method === "PUT") {
    const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
    const body = parsed.value;
    if (!isRecord(body) || !hasExactKeys(body, BODY_KEYS)) return json({ error: "invalid_request" }, 400);
    validated = validateAnswerStyle(body);
    if (!validated.ok) {
      return validated.reason === "too_long"
        ? json({ error: "too_long", maxChars: MAX_ANSWER_INSTRUCTIONS_CHARS }, 400)
        : json({ error: validated.reason }, 400);
    }
    // Mask pasted secrets before forwarding to the Durable Object and re-verify length and approval-override bounds.
    const masked = checkAnswerInstructions(maskSecrets(validated.style.instructions));
    if (!masked.ok) {
      return masked.reason === "too_long"
        ? json({ error: "too_long", maxChars: MAX_ANSWER_INSTRUCTIONS_CHARS }, 400)
        : json({ error: masked.reason === "invalid_type" ? "invalid_request" : masked.reason }, 400);
    }
    validated = { ok: true, style: { ...validated.style, instructions: masked.instructions } };
  }

  let shop: Awaited<ReturnType<typeof readShop>>;
  try {
    shop = await readShop(env, caller.shop);
  } catch {
    return json({ error: "answer_style_unavailable" }, 503);
  }
  if (!shop) return json({ error: "not_found" }, 404);

  if (request.method === "GET") {
    const read = await readWorkspaceAnswerStyle(env, caller.shop);
    return read.ok ? json(read.style) : json({ error: "answer_style_unavailable" }, 503);
  }

  if (!validated || !validated.ok) return json({ error: "invalid_request" }, 400);
  try {
    const response = await tenantCall(env, caller.shop, "/answer-style", {
      method: "POST",
      headers: { "content-type": "application/json", "x-answer-style": "1" },
      body: JSON.stringify({
        tenant: caller.shop,
        tone: validated.style.tone,
        length: validated.style.length,
        instructions: validated.style.instructions,
      }),
    });
    if (!response.ok) {
      if (response.status === 400) return json(await response.json(), 400);
      await response.body?.cancel();
      if (response.status === 404) return json({ error: "not_found" }, 404);
      return json({ error: "answer_style_unavailable" }, 503);
    }
    const saved = parseStoredAnswerStyle(await response.json());
    return saved ? json(saved) : json({ error: "answer_style_unavailable" }, 503);
  } catch {
    return json({ error: "answer_style_unavailable" }, 503);
  }
}
