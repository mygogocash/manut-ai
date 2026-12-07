/// The operator's re-seal of every webhook address, after a rotation of the vault's key (item 109a).
///
/// Each address keeps its signing secret sealed under `CRED_KEY` (hook-object.ts) and seals it again by itself at its next
/// delivery or its daily check, but nothing then tells the operator that every one has, and an address still sealed under
/// the previous key stops opening once `CRED_KEY_PREVIOUS` is deleted. `POST /v1/admin/hooks/reseal` walks the index of
/// addresses (hook-index.ts) a page at a time, has each address seal its secret again now, and adds up what they did.
/// Once every page has answered `remaining` 0, no address needs the previous key. The steps are in docs/pilot-api.md,
/// "Re-sealing the vault after a key rotation". Each page is written to the platform's audit log (item 109b): who walked
/// it, when, and its counts, nothing else.

import { appendAudit } from "./audit-log";
import { readJsonBody } from "./body";
import { keyTag } from "./cred-crypto";
import { HOOK_INDEX_NAME } from "./hook-index";
import { HOOK_ID } from "./hooks";
import { operatorIdentity } from "./pilot";

const MAX_BODY_BYTES = 1024;

/// The audit log the walk writes to (item 109b). The walk belongs to no shop: an address is a Mac's, and a Mac's host id
/// names no shop (threat model RT-2), so it goes to a log of the platform's own, in the same store and read the same way
/// as a shop's (`GET /v1/admin/audit?tenant=platform:hooks`). No shop's tenant has this form: theirs are minted as
/// `pilot:<uuid>`, `apple:<subject>` and the like.
export const HOOKS_AUDIT_TENANT = "platform:hooks";

export type HooksResealEnv = {
  HOOK: DurableObjectNamespace;
  HOOK_INDEX: DurableObjectNamespace;
  TENANT: DurableObjectNamespace;
  CRED_KEY?: string;
};

/// What one page of the walk did. `addresses`: how many it reached that hold a claim, or that did not answer.
/// `resealed`: secrets sealed again under the current key. `current`: already under it. `unreadable`: sealed under a key
/// neither setting holds, so its deliveries are answered 503 until its Mac gives it a new secret; it needs no key that
/// is set. `remaining`: still sealed under the previous key, or not answering, so a page with an address that did not
/// answer never reads as done. The four count secrets, not addresses: an address keeps the secret before its newest
/// beside it until its Mac confirms the new one (item 109b), and both must leave the previous key. `next`: the id to go
/// on after, or null when this was the last page.
type Walked = { addresses: number; resealed: number; current: number; unreadable: number; remaining: number; next: string | null };

/// One address's answer to `/reseal`, as hook-object.ts gives it: `remaining` and `unreadable` count apart, from the claim as
/// stored once its re-seal was done.
type Answer = { held: false } | { held: true; resealed: number; current: number; unreadable: number; remaining: number };

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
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
/// answer's `next`, for each one after it. Answers a `Walked`. Addresses that hold no claim any more take themselves out
/// of the index on the way (hook-object.ts `resealNow`, item 109b): the walk does not, since an id it read as holding no
/// claim may hold one by the time its page has answered. 503 `vault_not_configured` when the vault has no usable key,
/// `hooks_unavailable` when the index did not answer. A page that answered is written to the platform's audit log as
/// `hooks.resealed`, by the operator, with its counts and no id. Answers null for any other method or path.
export async function hooksResealRoute(request: Request, url: URL, env: HooksResealEnv, ctx: ExecutionContext):
  Promise<Response | null> {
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
    .then(async (answer) => {
      if (!answer.ok) {
        await answer.body?.cancel().catch(() => undefined);
        return null;
      }
      return (await answer.json()) as { ids: string[]; next: string | null };
    })
    .catch(() => null);
  if (!page) return json({ error: "hooks_unavailable" }, 503);
  const answers = await Promise.all(page.ids.map(async (id) => {
    try {
      const answer = await env.HOOK.get(env.HOOK.idFromName(`hook:${id}`)).fetch(new Request("https://hook/reseal", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      }));
      if (!answer.ok) {
        await answer.body?.cancel().catch(() => undefined);
        return null;
      }
      return answerOf(await answer.json());
    } catch {
      return null;
    }
  }));
  const walked: Walked = { addresses: 0, resealed: 0, current: 0, unreadable: 0, remaining: 0, next: page.next };
  for (const answer of answers) {
    if (answer?.held === false) continue;
    walked.addresses++;
    if (answer === null) {
      walked.remaining++;
      continue;
    }
    walked.resealed += answer.resealed;
    walked.current += answer.current;
    walked.unreadable += answer.unreadable;
    // Apart already, each from the claim as stored once its re-seal was done (hook-object.ts `resealNow`, item 109b), so
    // one is never taken from the other.
    walked.remaining += answer.remaining;
  }
  const { next: _next, ...counts } = walked;
  await appendAudit(env, HOOKS_AUDIT_TENANT, { actor: { kind: "operator", email: await operatorIdentity(ctx) },
    action: "hooks.resealed", subject: {}, outcome: "ok", counts });
  return json(walked);
}
