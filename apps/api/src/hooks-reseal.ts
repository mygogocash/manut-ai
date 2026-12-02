/// The operator's re-seal of every webhook address, after a rotation of the vault's key (item 109a).
///
/// Each address keeps its signing secret sealed under `CRED_KEY` (hook-object.ts) and seals it again by itself at its next
/// delivery or its daily check, but nothing then tells the operator that every one has, and an address still sealed under
/// the previous key stops opening once `CRED_KEY_PREVIOUS` is deleted. `POST /v1/admin/hooks/reseal` walks the index of
/// addresses (hook-index.ts) a page at a time, has each address seal its secret again now, and adds up what they did.
/// Once every page has answered `remaining` 0, no address needs the previous key. The steps are in docs/pilot-api.md,
/// "Re-sealing the vault after a key rotation".

import { readJsonBody } from "./body";
import { keyTag } from "./cred-crypto";
import { HOOK_INDEX_NAME } from "./hook-index";
import { HOOK_ID } from "./hooks";

const MAX_BODY_BYTES = 1024;

export type HooksResealEnv = { HOOK: DurableObjectNamespace; HOOK_INDEX: DurableObjectNamespace; CRED_KEY?: string };

/// What one page of the walk did. `addresses`: how many it reached that hold a claim, or that did not answer.
/// `resealed`: sealed again under the current key. `current`: already under it. `unreadable`: sealed under a key neither
/// setting holds, so its deliveries are answered 503 until its Mac gives it a new secret; it needs no key that is set.
/// `remaining`: still sealed under the previous key, or not answering, so a page with an address that did not answer
/// never reads as done. `next`: the id to go on after, or null when this was the last page.
type Walked = { addresses: number; resealed: number; current: number; unreadable: number; remaining: number; next: string | null };

/// One address's answer to `/reseal`, as hook-object.ts gives it.
type Answer = { held: false } | { held: true; resealed: number; current: number; unreadable: number; remaining: number };

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function answerOf(value: unknown): Answer | null {
  if (!isRecord(value)) return null;
  if (value.held === false) return { held: false };
  const { resealed, current, unreadable, remaining } = value;
  return value.held === true && [resealed, current, unreadable, remaining].every((n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0)
    ? { held: true, resealed: resealed as number, current: current as number, unreadable: unreadable as number, remaining: remaining as number }
    : null;
}

/// `POST /v1/admin/hooks/reseal`, behind the admin gate (index.ts), with `{}` for the first page and `{ after }`, the last
/// answer's `next`, for each one after it. Answers a `Walked`. Addresses that hold no claim any more leave the index on
/// the way. 503 `vault_not_configured` when the vault has no usable key, `hooks_unavailable` when the index did not
/// answer. Nothing it names is a shop's, so no shop's audit log hears of it. Answers null for any other method or path.
export async function hooksResealRoute(request: Request, url: URL, env: HooksResealEnv): Promise<Response | null> {
  if (request.method !== "POST" || url.pathname !== "/v1/admin/hooks/reseal") return null;
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || Object.keys(body).some((key) => key !== "after") ||
      (body.after !== undefined && (typeof body.after !== "string" || !HOOK_ID.test(body.after)))) {
    return json({ error: "invalid_request" }, 400);
  }
  const after = body.after as string | undefined;
  try {
    await keyTag(env.CRED_KEY ?? "");
  } catch {
    return json({ error: "vault_not_configured" }, 503);
  }
  const index = env.HOOK_INDEX.get(env.HOOK_INDEX.idFromName(HOOK_INDEX_NAME));
  const page = await index.fetch(new Request(`https://hook-index/addresses${after === undefined ? "" : `?after=${after}`}`))
    .then(async (answer) => (answer.ok ? ((await answer.json()) as { ids: string[]; next: string | null }) : null))
    .catch(() => null);
  if (!page) return json({ error: "hooks_unavailable" }, 503);
  const answers = await Promise.all(page.ids.map(async (id) => {
    try {
      const answer = await env.HOOK.get(env.HOOK.idFromName(`hook:${id}`)).fetch(new Request("https://hook/reseal", { method: "POST" }));
      return answer.ok ? answerOf(await answer.json()) : null;
    } catch {
      return null;
    }
  }));
  const walked: Walked = { addresses: 0, resealed: 0, current: 0, unreadable: 0, remaining: 0, next: page.next };
  const gone: string[] = [];
  answers.forEach((answer, i) => {
    if (answer?.held === false) {
      gone.push(page.ids[i]!);
      return;
    }
    walked.addresses++;
    if (answer === null) {
      walked.remaining++;
      return;
    }
    walked.resealed += answer.resealed;
    walked.current += answer.current;
    walked.unreadable += answer.unreadable;
    // The vault's count of what still carries another key's seal includes a seal no key opens, which needs no key set.
    walked.remaining += Math.max(0, answer.remaining - answer.unreadable);
  });
  if (gone.length > 0) {
    await index.fetch(new Request("https://hook-index/addresses", {
      method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: gone }),
    })).catch(() => undefined);
  }
  return json(walked);
}
