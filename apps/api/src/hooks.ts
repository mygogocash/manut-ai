import { readBodyBytes } from "./body";
import { relayEnabled } from "./relay";

/// Webhook addresses (item 109, docs/remote-access.md "Threads started by a webhook"). An address is
/// `POST /v1/inbound/hook/<id>`: the id is 32 random bytes the Mac made, base64url, and names no Mac, since host ids
/// stay unpublished (threat model RT-2). It is no credential either. Each address has a Durable Object of its own
/// (hook-object.ts, `hook:<id>`) that knows which Mac it belongs to, checks every delivery's signature with the
/// address's secret, refuses a stale or repeated one, and hands the Mac's relay object (relay-object.ts) a delivery's id,
/// event and time, which hold it for the Mac for up to a day. Nothing of a delivery's body goes further than the
/// address's object, which keeps none of it.
///
/// The route is public, so it says as little as it can: a refusal carries no body, and an address that does not exist
/// answers what a wrong signature answers.

export type HookKind = "github" | "stripe";

/// The event each kind of address starts a workflow on, as the workflow's file names it (apps/desktop/src/workflows/
/// file.ts `webhook`). One for each kind, so an address's kind is its event.
export const HOOK_EVENTS: Readonly<Record<HookKind, string>> = {
  github: "github.pull_request.opened",
  stripe: "stripe.payment_intent.succeeded",
};

export const HOOK_KINDS: ReadonlySet<string> = new Set(Object.keys(HOOK_EVENTS));

/// An address's id: base64url of 32 bytes, always 43 characters, as a host id is.
export const HOOK_ID = /^[A-Za-z0-9_-]{43}$/;

/// One `hook` of the Mac's, by the version it names (item 109b): base64url of 16 random bytes, 22 characters, made for each
/// ask. The relay's answer names it, so the Mac never takes a late answer for its next ask's, and `confirm` names it, so the
/// address's object settles only the secret the Mac showed. It is no credential: only the Mac's own socket carries it.
export const HOOK_ASK = /^[A-Za-z0-9_-]{22}$/;

/// What a relay object answers an address's object that asks about an address its Mac no longer keeps (`/hook-check`, a
/// delivery to `/hook-delivery`), so the address forgets everything (item 109b): 410, an answer of its own. A relay object
/// answers 404 for a path it does not know, and one still running code from before a path was added would otherwise
/// have every address that asks it forget itself while the Mac's card says Ready.
export const HOOK_NOT_KEPT = 410;

/// One delivery's id, always signed content: Stripe's event id (`evt_...`), or for GitHub the hex SHA-256 of its signed
/// body, since GitHub signs no header (hook-object.ts `checkGitHub`). The address remembers it to refuse a second copy,
/// and the Mac hears it.
export const DELIVERY_ID = /^[A-Za-z0-9_-]{1,128}$/;

/// What an address's secret may be: printable ASCII, no spaces, 16 to 256 characters. The Mac makes GitHub's (43
/// base64url characters); Stripe makes its own (`whsec_...`), which the person pastes.
export const HOOK_SECRET = /^[\x21-\x7e]{16,256}$/;

/// The ceiling every other body the Worker accepts has.
export const MAX_HOOK_BODY_BYTES = 256 * 1024;

/// The only request headers handed to an address's object: what its checks read, and nothing else of the request.
export const HOOK_HEADERS = ["x-hub-signature-256", "x-github-event", "stripe-signature"] as const;

const HOOK_PATH = /^\/v1\/inbound\/hook\/([^/]*)$/;

/// Whether addresses are taken at all. Both switches must be exactly "1": `HOOKS_ENABLED`, which no environment sets
/// until the owner turns webhooks on, and the relay's own `RELAY_ENABLED`, since a delivery reaches the Mac only through
/// its relay object. Unset, empty or anything else keeps every address closed.
export function hooksEnabled(env: { HOOKS_ENABLED?: string; RELAY_ENABLED?: string }): boolean {
  return env.HOOKS_ENABLED === "1" && relayEnabled(env);
}

/// The address's id in `/v1/inbound/hook/<id>`, or null for any other path, an id of the wrong shape included.
export function hookAddress(pathname: string): string | null {
  const match = HOOK_PATH.exec(pathname);
  const id = match?.[1] ?? "";
  return HOOK_ID.test(id) ? id : null;
}

function empty(status: number): Response {
  return new Response(null, { status });
}

/// `POST /v1/inbound/hook/<id>`, once the Worker has counted it and found both switches on. The body is read with a
/// bounded reader whatever the declared length says, and handed to the address's object with only the headers its checks
/// read. Whatever the object answers, the sender gets that status and no body. An object that cannot answer is 503, so a
/// sender that retries (Stripe does) tries again.
export async function receiveHook(request: Request, env: { HOOK: DurableObjectNamespace }, id: string): Promise<Response> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MAX_HOOK_BODY_BYTES) return empty(413);
  const body = await readBodyBytes(request, MAX_HOOK_BODY_BYTES);
  if (!body.ok) return empty(body.status);
  const headers = new Headers();
  for (const name of HOOK_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  try {
    const answer = await env.HOOK.get(env.HOOK.idFromName(`hook:${id}`)).fetch(
      new Request("https://hook/delivery", { method: "POST", headers, body: body.value }),
    );
    return empty(answer.status);
  } catch {
    return empty(503);
  }
}
