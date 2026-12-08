/// Settings › How Manut answers (item 237x): per-workspace tone, answer length and bounded style instructions kept in
/// the workspace's TenantObject (`answer-style-store.ts`) and passed into Manut's and the team's prompts
/// (`@manut/agent-prompts`).
///
/// - `GET /v1/answers/style`: readable by both the workspace owner and a helper of that workspace so helpers see the
///   owner's choices read-only (`docs/design/redesign/flows/account.md:179`).
/// - `PUT /v1/answers/style` with a non-empty subset of `{ tone, length, instructions }`, merged into the stored record
///   by the Durable Object: owner only (`403 owner_only` for helpers).
///   Refuses unknown tones/lengths (`400 invalid_request`), instructions over 500 code points (`400 too_long`) and any
///   instructions that attempt to weaken approvals or bypass asking first (`400 weakens_approvals`).

import {
  checkAnswerInstructions,
  isAnswerLength,
  isAnswerTone,
  MAX_ANSWER_INSTRUCTIONS_CHARS,
  validateAnswerStylePatch,
  type AnswerStylePatch,
  type AnswerStyleRefusal,
} from "@manut/agent-prompts";
import { maskSecrets } from "@manut/mask-secrets";
import type { StoredAnswerStyle } from "./answer-style-store";
import { readJsonBody } from "./body";
import { sha256Hex } from "./auth";
import { bearer, callerOf, isShopSession, readShop, type PeopleEnv } from "./people";
import { tenantCall, type TenantDataEnv } from "./tenant-data";

export const ANSWER_STYLE_PATH = "/v1/answers/style";
// Sized for the largest permitted encoding: 500 supplementary characters escaped as \uXXXX\uXXXX take 12 bytes each.
const MAX_BODY_BYTES = 8 * 1024;

export type AnswerStyleEnv = PeopleEnv & Pick<TenantDataEnv, "TENANT">;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function refusalResponse(reason: AnswerStyleRefusal): Response {
  return reason === "too_long"
    ? json({ error: "too_long", maxChars: MAX_ANSWER_INSTRUCTIONS_CHARS }, 400)
    : json({ error: reason }, 400);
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

  let patch: AnswerStylePatch | null = null;
  if (request.method === "PUT") {
    const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
    // A save may carry any non-empty subset of the three fields, and the Durable Object merges it into the stored
    // record, so a change to one field never rewrites the others from a client's older copy.
    const validated = validateAnswerStylePatch(parsed.value);
    if (!validated.ok) return refusalResponse(validated.reason);
    patch = validated.patch;
    // Mask pasted secrets before forwarding to the Durable Object and re-verify length and approval-override bounds.
    if (patch.instructions !== undefined) {
      const masked = checkAnswerInstructions(maskSecrets(patch.instructions));
      if (!masked.ok) return refusalResponse(masked.reason === "invalid_type" ? "invalid_request" : masked.reason);
      patch = { ...patch, instructions: masked.instructions };
    }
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

  if (!patch) return json({ error: "invalid_request" }, 400);
  // A shop session (an owner's linked-account session) is checked again by the object inside the write's transaction, so an
  // operator's unlink between `callerOf` above and the commit still stops the write. The shop's own session has no record
  // to check and is covered by the tombstone.
  const token = bearer(request);
  const sessionHash = isShopSession(token) ? await sha256Hex(token) : undefined;
  try {
    const response = await tenantCall(env, caller.shop, "/answer-style", {
      method: "POST",
      headers: { "content-type": "application/json", "x-answer-style": "1" },
      body: JSON.stringify({
        tenant: caller.shop,
        ...(sessionHash === undefined ? {} : { sessionHash }),
        ...patch,
      }),
    });
    if (!response.ok) {
      if (response.status === 400) return json(await response.json(), 400);
      await response.body?.cancel();
      if (response.status === 404) return json({ error: "not_found" }, 404);
      if (response.status === 401) return json({ error: "unauthorized" }, 401);
      return json({ error: "answer_style_unavailable" }, 503);
    }
    const saved = parseStoredAnswerStyle(await response.json());
    return saved ? json(saved) : json({ error: "answer_style_unavailable" }, 503);
  } catch {
    return json({ error: "answer_style_unavailable" }, 503);
  }
}
