/// Chat links, from the Worker's side (docs/pilot-api.md, "Chat links"; docs/decisions/gap-share-chat.md): a read-only copy of
/// one of Buddy's conversations, which anyone with the link can read for seven days. Built switched off, as artifact links
/// are: until the operator turns `chatLinks` on, making a link answers 403 `feature_disabled` and every link answers 404.
/// The records are the shop's TenantObject's (chat-link-store.ts).
///
/// - The owner's routes take the shop's session (`callerOf`): `GET /v1/chat-links` lists the open links and
///   `POST /v1/chat-links/stop` `{ id }` stops one. A link is made only through the server-held ask (item 331f,
///   docs/decisions/331f-share-ask.md): `POST /v1/chat-links/ask` `{ thread, includeDetails }` opens an approval-core
///   `public_post` ask naming the exact conversation, the title the link will show, who can open it and for how long, and
///   `POST /v1/chat-links/ask/decision` `{ approval, seenRevision, approve }` settles it once; its yes makes the link in the
///   same transaction. `POST /v1/chat-links` makes nothing (405), so no device, the phone included, has a way round the
///   ask. The copy is made from the conversation the shop keeps, never from anything a device sends, so a link can only
///   ever show what the chat said.
/// - A helper can share only what they made (account.md, "Sharing a chat or an artifact"). Buddy's conversations are the
///   owner's (chat.ts refuses a helper any chat), so a helper's ask or decision is refused `not_yours` before anything is read, sees only the
///   links they made in the list, and can stop only those. A person's own sign-in, which is no shop, is answered 404.
/// - Listing and stopping stay open while the switch is off, so an owner can always take a link down.
/// - The public read, `GET /v1/public/chats/{link}`, needs no sign-in and reads no cookie or header but the path. Every request
///   on it counts against ARTIFACT_READ_LIMITER first (index.ts), the artifact page's own limit, per source address. It
///   answers JSON the web page (apps/web, `/shared/{link}`) draws as plain text, with headers that keep it out of every
///   cache and index. It only reads: nothing a visitor sends reaches a write but the open count, and no route takes a
///   link's secret as a way to change anything.
///
/// Nothing here logs, so no link, title or message can reach a log from here.

import { maskSecrets } from "@manut/mask-secrets";
import { objectIdHex } from "./artifacts";
import { sha256Hex } from "./auth";
import { readJsonBody } from "./body";
import { CHAT_LINK_ID } from "./chat-link-store";
import { THREAD_ID } from "./chat-store";
import { bearer, callerOf, hasExactly, ownerActor, queryNamesSession, readShop, type PeopleEnv } from "./people";
import { OWNER_SESSION } from "./owner-session";
import { tenantCall } from "./tenant-data";

export type ChatLinkEnv = PeopleEnv & { WEB_ORIGIN?: string };
export type ChatLinkFlags = () => Promise<{ chatLinks: boolean }>;

const LINKS_PATH = "/v1/chat-links";
const STOP_PATH = "/v1/chat-links/stop";
const ASK_PATH = "/v1/chat-links/ask";
const DECISION_PATH = "/v1/chat-links/ask/decision";
/// The owner's writes and exactly the fields each takes. The shop and the person are the session's.
const BODY_FIELDS: Readonly<Record<string, readonly string[]>> = {
  [STOP_PATH]: ["id"],
  [ASK_PATH]: ["thread", "includeDetails"],
  [DECISION_PATH]: ["approval", "seenRevision", "approve"],
};
/// An ask's id, as the shop's object mints it (chat-link-store.ts, `openAsk`).
const ASK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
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

/// The owner's routes and the public read. Answers null for any other path. The owner's keep the order every owner's route
/// keeps: who is asking (401 or 503), the method (405), the query and the body (400), the role (403), then for an ask or its
/// decision the switch (403 `feature_disabled`) and the web origin (503), and only then the shop's records.
export async function chatLinksRoute(request: Request, url: URL, env: ChatLinkEnv, flags: ChatLinkFlags):
  Promise<Response | null> {
  if (isPublicChatPath(url.pathname)) return publicRead(request, url, env, flags);
  const fields = BODY_FIELDS[url.pathname];
  if (url.pathname !== LINKS_PATH && !fields) return null;
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  // The list is the only thing `/v1/chat-links` itself answers. A new link is made only by the ask's yes, so a POST here,
  // which once made one on the conversation's id alone, is refused whatever it carries.
  if (request.method !== (fields ? "POST" : "GET")) {
    return json({ error: "method_not_allowed" }, 405, { allow: fields ? "POST" : "GET" });
  }
  if (queryNamesSession(url)) return json({ error: "invalid_request" }, 400);
  let body: Record<string, unknown> | null = null;
  if (fields) {
    const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
    // The session names the shop and the person. Nothing in the body may, so a body with any other field is refused.
    if (!isRecord(parsed.value) || !hasExactly(parsed.value, fields) || !bodyFits(url.pathname, parsed.value)) {
      return json({ error: "invalid_request" }, 400);
    }
    body = parsed.value;
  }
  const asking = url.pathname === ASK_PATH || url.pathname === DECISION_PATH;
  // A helper made none of Buddy's conversations, so a helper can share none of them, and can settle no ask to.
  if (asking && caller.role !== "owner") return json({ error: "not_yours" }, 403);
  const origin = webOrigin(env);
  if (asking) {
    if (!(await flags()).chatLinks) return json({ error: "feature_disabled", feature: "chatLinks" }, 403);
    if (!origin) return json({ error: "web_origin_not_configured" }, 503);
  }
  let shopRecord: Awaited<ReturnType<typeof readShop>>;
  try {
    shopRecord = await readShop(env, caller.shop);
  } catch {
    return json({ error: "chat_links_unavailable" }, 503);
  }
  if (!shopRecord) return json({ error: "not_found" }, 404);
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
  let sent: Record<string, unknown>;
  if (url.pathname === STOP_PATH) {
    sent = { tenant: shop, id: body.id, ...(caller.role === "owner" ? {} : { by }), actor };
  } else {
    // The owner the object checks again, inside the transaction that opens or settles the ask: the shop's own session, or
    // a linked owner by the hash of the session they are using now, so a session ended in between cannot settle it.
    const owner = { owner: by, ...(caller.role === "owner" && caller.accountId ? { ownerSessionHash: await sha256Hex(bearer(request)) } : {}) };
    sent = url.pathname === ASK_PATH
      ? { tenant: shop, thread: body.thread, includeDetails: body.includeDetails, shopName: maskSecrets(shopRecord.name), ...owner, actor }
      : { tenant: shop, approval: body.approval, seenRevision: body.seenRevision, approve: body.approve, ...owner, actor };
  }
  const answer = await tenantCall(env, shop, url.pathname.slice("/v1".length), { method: "POST",
    headers: { "content-type": "application/json", "x-chat-links": "1" }, body: JSON.stringify(sent) }).catch(() => null);
  if (!answer) return json({ error: "chat_links_unavailable" }, 503);
  const read = (await answer.json().catch(() => null)) as Record<string, unknown> | null;
  if (answer.ok && read) {
    if (url.pathname === STOP_PATH) return json({ id: read.id });
    if (url.pathname === ASK_PATH) return json({ request: read.request }, 200, NO_STORE);
    // A yes answers the link, shown this once; a no answers the decision alone.
    if (!isRecord(read.link)) return json({ decision: read.decision }, 200, NO_STORE);
    return json({ decision: read.decision,
      link: { ...read.link, url: `${origin}${WEB_CHAT_PREFIX}${String(read.key)}` } }, 200, NO_STORE);
  }
  if (read && [400, 403, 404, 409, 410].includes(answer.status)) return json(read, answer.status);
  return json({ error: "chat_links_unavailable" }, 503);
}

/// Whether a body's fields have the shapes the shop's object takes: a link's id, a conversation's id and a yes or no for
/// details, or an ask's id, the revision the owner saw (from 1) and their yes or no.
function bodyFits(path: string, body: Record<string, unknown>): boolean {
  if (path === STOP_PATH) return typeof body.id === "string" && CHAT_LINK_ID.test(body.id);
  if (path === ASK_PATH) return typeof body.thread === "string" && THREAD_ID.test(body.thread) && typeof body.includeDetails === "boolean";
  return typeof body.approval === "string" && ASK_ID.test(body.approval) && typeof body.approve === "boolean" &&
    Number.isSafeInteger(body.seenRevision) && (body.seenRevision as number) >= 1;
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
