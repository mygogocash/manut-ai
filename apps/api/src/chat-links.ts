/// Chat links, from the Worker's side (docs/pilot-api.md, "Chat links"; docs/decisions/gap-share-chat.md): a read-only copy of
/// one of Buddy's conversations, which anyone with the link can read for seven days. Built switched off, as artifact links
/// are: until the operator turns `chatLinks` on, making a link answers 403 `feature_disabled` and every link answers 404.
/// The records are the shop's TenantObject's (chat-link-store.ts).
///
/// - The owner's routes take the shop's session (`callerOf`): `GET /v1/chat-links` lists the open links, `POST /v1/chat-links`
///   `{ thread, includeDetails }` makes one, `POST /v1/chat-links/stop` `{ id }` stops one. The desktop asks the person first
///   (approval-core, `src/runtime/artifactAsks.ts`), as it does before an artifact link. The copy is made here from the
///   conversation the shop keeps, never from anything the desktop sends, so a link can only ever show what the chat said.
/// - A helper can share only what they made (account.md, "Sharing a chat or an artifact"). Buddy's conversations are the
///   owner's (chat.ts refuses a helper any chat), so a helper is refused `not_yours` before anything is read, sees only the
///   links they made in the list, and can stop only those. A person's own sign-in, which is no shop, is answered 404.
/// - Listing and stopping stay open while the switch is off, so an owner can always take a link down.
/// - The public read, `GET /v1/public/chats/{link}`, needs no sign-in and reads no cookie or header but the path. Every request
///   on it counts against ARTIFACT_READ_LIMITER first (index.ts), the artifact page's own limit, per source address. It
///   answers JSON the web page (apps/web, `/shared/{link}`) draws as plain text, with headers that keep it out of every
///   cache and index. It only reads: nothing a visitor sends reaches a write but the open count, and no route takes a
///   link's secret as a way to change anything.
///
/// Nothing here logs, so no link, title or message can reach a log from here.

import { objectIdHex } from "./artifacts";
import { readJsonBody } from "./body";
import { CHAT_LINK_ID } from "./chat-link-store";
import { THREAD_ID } from "./chat-store";
import { callerOf, hasExactly, ownerActor, queryNamesSession, readShop, type PeopleEnv } from "./people";
import { OWNER_SESSION } from "./owner-session";
import { tenantCall } from "./tenant-data";

export type ChatLinkEnv = PeopleEnv & { WEB_ORIGIN?: string };
export type ChatLinkFlags = () => Promise<{ chatLinks: boolean }>;

const LINKS_PATH = "/v1/chat-links";
const STOP_PATH = "/v1/chat-links/stop";
/// Where a link's copy is read, by the web page, with no sign-in.
export const PUBLIC_CHAT_PREFIX = "/v1/public/chats/";
/// Where the web app draws a link: the path a link names, on the web app's origin.
export const WEB_CHAT_PREFIX = "/shared/";
/// A link's last part: the shop's object id (32 bytes) and the secret (24 bytes), each in base64url.
const LINK = /^([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{32})$/;
const MAX_BODY_BYTES = 4 * 1024;
/// How long one Worker keeps its read of the switch for the public read, as artifacts.ts does: turning it off stops every link
/// within 30 seconds, and a busy link never slows anyone's sign-in.
const SWITCH_READ_MS = 30 * 1000;

/// What every public answer carries: never kept by any cache, never indexed, no Referer sent on, nothing sniffed, and no
/// origin of its own if a browser is ever pointed straight at it.
export const PUBLIC_CHAT_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "content-security-policy": "sandbox; default-src 'none'",
};
const NO_STORE = { "cache-control": "no-store" };

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(data, { status, headers });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// The web app's origin, or null while none is set: a link is drawn there.
function webOrigin(env: ChatLinkEnv): string | null {
  if (!env.WEB_ORIGIN) return null;
  try {
    const parsed = new URL(env.WEB_ORIGIN);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

let switchRead: { at: number; on: boolean } | null = null;

/// Forgets this Worker's read of the switch, so the next visit reads it again. Tests turn the switch on and off at once.
export function forgetChatLinkSwitch(): void {
  switchRead = null;
}

async function linksOn(flags: ChatLinkFlags): Promise<boolean> {
  const now = Date.now();
  if (switchRead && now - switchRead.at < SWITCH_READ_MS) return switchRead.on;
  const on = (await flags()).chatLinks;
  switchRead = { at: now, on };
  return on;
}

/// Whether a path is the public read's.
export function isPublicChatPath(pathname: string): boolean {
  return pathname.startsWith(PUBLIC_CHAT_PREFIX);
}

/// The owner's three routes and the public read. Answers null for any other path. The owner's keep the order every owner's
/// route keeps: who is asking (401 or 503), the method (405), the query and the body (400), the role (403), then for a new
/// link the switch (403 `feature_disabled`) and the web origin (503), and only then the shop's records.
export async function chatLinksRoute(request: Request, url: URL, env: ChatLinkEnv, flags: ChatLinkFlags):
  Promise<Response | null> {
  if (isPublicChatPath(url.pathname)) return publicRead(request, url, env, flags);
  const stopping = url.pathname === STOP_PATH;
  if (url.pathname !== LINKS_PATH && !stopping) return null;
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  const allowed = stopping ? ["POST"] : ["GET", "POST"];
  if (!allowed.includes(request.method)) return json({ error: "method_not_allowed" }, 405);
  if (queryNamesSession(url)) return json({ error: "invalid_request" }, 400);
  let body: Record<string, unknown> | null = null;
  if (request.method === "POST") {
    const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
    // The session names the shop and the person. Nothing in the body may, so a body with any other field is refused.
    if (!isRecord(parsed.value) || !hasExactly(parsed.value, stopping ? ["id"] : ["thread", "includeDetails"])) {
      return json({ error: "invalid_request" }, 400);
    }
    body = parsed.value;
    if (stopping ? typeof body.id !== "string" || !CHAT_LINK_ID.test(body.id)
      : typeof body.thread !== "string" || !THREAD_ID.test(body.thread) || typeof body.includeDetails !== "boolean") {
      return json({ error: "invalid_request" }, 400);
    }
  }
  const creating = body !== null && !stopping;
  // A helper made none of Buddy's conversations, so a helper can share none of them.
  if (creating && caller.role !== "owner") return json({ error: "not_yours" }, 403);
  const origin = webOrigin(env);
  if (creating) {
    if (!(await flags()).chatLinks) return json({ error: "feature_disabled", feature: "chatLinks" }, 403);
    if (!origin) return json({ error: "web_origin_not_configured" }, 503);
  }
  try {
    if (!(await readShop(env, caller.shop))) return json({ error: "not_found" }, 404);
  } catch {
    return json({ error: "chat_links_unavailable" }, 503);
  }
  const shop = caller.shop;
  const by = caller.role === "owner" ? (caller.accountId ?? OWNER_SESSION) : caller.helperId;
  const actor = caller.role === "owner" ? ownerActor(caller) : { kind: "helper" as const, id: caller.helperId };
  if (body === null) {
    const query = `tenant=${encodeURIComponent(shop)}${caller.role === "owner" ? "" : `&by=${encodeURIComponent(by)}`}`;
    const answer = await tenantCall(env, shop, `/chat-links?${query}`, { headers: { "x-chat-links": "1" } }).catch(() => null);
    const read = answer?.ok ? ((await answer.json().catch(() => null)) as { links?: unknown[] } | null) : null;
    if (!read || !Array.isArray(read.links)) return json({ error: "chat_links_unavailable" }, 503);
    const on = await flags();
    const publishing = !on.chatLinks ? "feature_disabled" : origin ? "on" : "web_origin_not_configured";
    return json({ publishing, links: read.links }, 200, NO_STORE);
  }
  const path = stopping ? "/chat-links/stop" : "/chat-links/create";
  const sent = stopping ? { tenant: shop, id: body.id, ...(caller.role === "owner" ? {} : { by }), actor }
    : { tenant: shop, thread: body.thread, includeDetails: body.includeDetails, by, actor };
  const answer = await tenantCall(env, shop, path, { method: "POST",
    headers: { "content-type": "application/json", "x-chat-links": "1" }, body: JSON.stringify(sent) }).catch(() => null);
  if (!answer) return json({ error: "chat_links_unavailable" }, 503);
  const read = (await answer.json().catch(() => null)) as Record<string, unknown> | null;
  if (answer.ok && read) {
    if (stopping) return json({ id: read.id });
    return json({ link: { ...(read.link as Record<string, unknown>), url: `${origin}${WEB_CHAT_PREFIX}${String(read.key)}` } },
      200, NO_STORE);
  }
  if (read && [400, 404, 409].includes(answer.status)) return json(read, answer.status);
  return json({ error: "chat_links_unavailable" }, 503);
}

/// `GET /v1/public/chats/{link}`, after its rate limit: the copy, 410 with why for a link that ended, or one 404 for every
/// path that is not a link, an unknown link, and any link while the switch is off. Only the method and the path are read.
async function publicRead(request: Request, url: URL, env: Pick<ChatLinkEnv, "TENANT">, flags: ChatLinkFlags):
  Promise<Response> {
  const notFound = () => json({ error: "not_found" }, 404, { ...PUBLIC_CHAT_HEADERS });
  const match = LINK.exec(url.pathname.slice(PUBLIC_CHAT_PREFIX.length));
  if (!match) return notFound();
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, { ...PUBLIC_CHAT_HEADERS, allow: "GET" });
  if (!(await linksOn(flags))) return notFound();
  const hex = objectIdHex(match[1]!);
  if (!hex) return notFound();
  let stub: DurableObjectStub;
  try {
    // An id that is not one of this namespace's is refused here, before any object is reached.
    stub = env.TENANT.get(env.TENANT.idFromString(hex));
  } catch {
    return notFound();
  }
  const answer = await stub.fetch(new Request("https://tenant/chat-links/open",
    { headers: { "x-chat-links": "1", "x-chat-link-secret": match[2]! } })).catch(() => null);
  const read = answer ? ((await answer.json().catch(() => null)) as Record<string, unknown> | null) : null;
  if (answer?.status === 404) return notFound();
  if (answer?.status === 410 && (read?.error === "switched_off" || read?.error === "expired")) {
    return json({ error: read.error }, 410, { ...PUBLIC_CHAT_HEADERS });
  }
  if (!answer?.ok || !read || !Array.isArray(read.messages)) {
    return json({ error: "unavailable" }, 503, { ...PUBLIC_CHAT_HEADERS });
  }
  return json({ title: read.title, createdAt: read.createdAt, expiresAt: read.expiresAt, cut: read.cut === true,
    messages: read.messages }, 200, { ...PUBLIC_CHAT_HEADERS });
}
