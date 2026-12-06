/// The shop's full-text search (item 348a; docs/pilot-api.md, "Search"): `POST /v1/search` with `{ q, scope?, limit? }` and a
/// shop session finds the words asked for in what that session may read, and answers each place they appear with a short masked snippet
/// and what it opens. The phone's Search overlay (item 340) calls it through `POST /v1/web/search` (web-session.ts).
///
/// What each role searches. Exactly what its reads show today, read through the same code:
/// - the owner (the shop's own session or an owner session): the waiting approvals as `GET /v1/approvals?state=open` lists
///   them (`listApprovals`), the chat's thread titles and messages, the routines, and every remembered fact;
/// - a helper: the waiting approvals alone, as their own `GET /v1/approvals` lists them, an append of the books already
///   replaced by the detail a helper may see (`helperBooksDetail`). The chat, routines and memory are the owner's only
///   (`owner_only` on their routes), so a helper's search never reads them, and asking for one of those scopes is refused.
///
/// Order. Waiting approvals come first, newest first, since each is something the person can act on now; then every other
/// hit, newest first. One `limit` (1 to 50, 20 when absent) bounds the whole answer.
///
/// Bounded work. The approvals, the routines and the memory are a few records each. The chat is one key per message, so the
/// shop's object scans it with fixed bounds (chat-store.ts, `searchChat`) and says `partial: true` when it stopped at one
/// with history left unread, so the screen can say it shows recent results.
///
/// What is never kept. The words asked for come in the request's body, never its URL (Cloudflare's request logs keep each
/// URL), are folded, and go to the shop's object in a body too, never in a URL the Worker builds; they are written to no record, no audit entry and no log line, and a read writes no audit
/// entry at all. Every snippet is cut from text the app's one masker has masked (search-match.ts).

import { maskSecrets } from "@manut/mask-secrets";
import { listApprovals } from "./approvals";
import { SEARCH_MAX_HITS, type ChatSearchHit } from "./chat-store";
import { readJsonBody } from "./body";
import { callerOf, queryNamesSession, readShop, type Caller, type PeopleEnv } from "./people";
import { foldQuery, MAX_QUERY_CHARS, snippetOf } from "./search-match";
import { tenantCall, type TenantDataEnv } from "./tenant-data";

export const SEARCH_PATH = "/v1/search";
export type SearchEnv = PeopleEnv & Pick<TenantDataEnv, "TASK" | "TENANT">;

const SCOPES = ["all", "approvals", "chat", "routines", "memory"] as const;
type Scope = (typeof SCOPES)[number];
const DEFAULT_LIMIT = 20;
/// The body keys this route reads: `q` is required, the others optional, and no other is read. The body is as small as the
/// other small reads' (a query is at most 100 characters, a few hundred bytes of UTF-8 at most).
const BODY_KEYS = ["q", "scope", "limit"];
const MAX_BODY_BYTES = 16 * 1024;
/// How many string fields of an approval's detail are read, and how many characters of them in all: a detail is a reply's
/// text, a form's values or a month's sheet, and this keeps one strange detail from costing more than a message does.
const DETAIL_FIELDS = 64;
const DETAIL_CHARS = 8_000;
/// A detail's fields that hold ids, hashes and codes, never words a person wrote or reads: not searched.
const OPAQUE_FIELD = /(?:^id$|Id$|^hash$|Hash$|^operationType$|^recipient$|^url$)/;
/// Every answer may hold the shop's words, so no browser or proxy keeps a copy.
const NO_STORE = { "cache-control": "no-store" };

/// What a hit opens on the screen.
export type SearchOpens =
  | { kind: "approval"; taskId: string; requestId: string }
  | { kind: "thread"; threadId: string; messageId?: string }
  | { kind: "routine"; routineId: string }
  | { kind: "fact"; factId: string };

export type SearchHit = {
  kind: "approval" | "thread" | "message" | "routine" | "fact";
  id: string;
  opens: SearchOpens;
  at: string;
  snippet: string;
};

export type SearchAnswer = { hits: SearchHit[]; partial: boolean };

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: NO_STORE });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// A hit before its time is written, so hits of every kind sort on one number.
type Found = Omit<SearchHit, "at"> & { atMs: number; waiting?: true };

/// `POST /v1/search`. Answers null for any other path. The order every session route keeps: the ingress limit (in the
/// Worker's gate, before this runs), who is asking (401 or 503), the method (405, with no body or query read), the body
/// (400, 413), the role against the scope (403 `owner_only`), and only then a read. The URL must carry no query at all:
/// the words belong in the body, and a `GET` that put them in the URL is refused without looking at them.
export async function searchRoute(request: Request, url: URL, env: SearchEnv): Promise<Response | null> {
  if (url.pathname !== SEARCH_PATH) return null;
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return withNoStore(caller);
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (queryNamesSession(url) || url.search !== "") return json({ error: "invalid_request" }, 400);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !("q" in body) || !Object.keys(body).every((key) => BODY_KEYS.includes(key)) ||
      typeof body.q !== "string") {
    return json({ error: "invalid_request" }, 400);
  }
  const query = body.q.trim();
  if ([...query].length > MAX_QUERY_CHARS) return json({ error: "query_too_long", maxChars: MAX_QUERY_CHARS }, 400);
  const needle = foldQuery(query);
  if (needle === "") return json({ error: "invalid_query" }, 400);
  const scopeValue = body.scope ?? "all";
  if (typeof scopeValue !== "string" || !(SCOPES as readonly string[]).includes(scopeValue)) {
    return json({ error: "invalid_scope" }, 400);
  }
  const scope = scopeValue as Scope;
  const limit = body.limit ?? DEFAULT_LIMIT;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > SEARCH_MAX_HITS) {
    return json({ error: "invalid_limit" }, 400);
  }
  if (caller.role === "helper" && scope !== "all" && scope !== "approvals") return json({ error: "owner_only" }, 403);
  if (caller.role === "owner") {
    // A person's own sign-in is an owner of a tenant that is no shop: as on the chat's routes, there is nothing to search.
    try {
      if (!(await readShop(env, caller.shop))) return json({ error: "not_found" }, 404);
    } catch {
      return json({ error: "search_unavailable" }, 503);
    }
  }
  const answer = await search(env, caller, query, needle, scope, limit);
  return answer ? json(answer) : json({ error: "search_unavailable" }, 503);
}

/// The refusals `callerOf` makes, with the header every answer here carries.
function withNoStore(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  return new Response(response.body, { status: response.status, headers });
}

/// Every source the caller may read and the scope asks for, read side by side; null when any of them cannot be read, so an
/// answer never quietly leaves a whole kind out.
async function search(env: SearchEnv, caller: Caller, query: string, needle: string, scope: Scope, limit: number):
  Promise<SearchAnswer | null> {
  const wants = (one: Scope) => scope === "all" || scope === one;
  const owner = caller.role === "owner";
  const [approvals, chat, routines, memory] = await Promise.all([
    wants("approvals") ? approvalHits(env, caller, needle) : [],
    owner && wants("chat") ? chatHits(env, caller.shop, query, limit) : { hits: [], partial: false },
    owner && wants("routines") ? routineHits(env, caller.shop, needle) : [],
    owner && wants("memory") ? factHits(env, caller.shop, needle) : [],
  ]);
  if (!approvals || !chat || !routines || !memory) return null;
  const newest = (a: Found, b: Found) => b.atMs - a.atMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const rest = [...chat.hits, ...routines, ...memory].sort(newest);
  const hits = [...approvals.sort(newest), ...rest].slice(0, limit);
  return {
    hits: hits.map(({ atMs, waiting: _waiting, ...hit }) => ({ ...hit, at: new Date(atMs).toISOString() })),
    partial: chat.partial,
  };
}

/// The waiting approvals, read exactly as the caller's own `GET /v1/approvals?state=open` reads them, so a helper's books
/// detail is already the helper's, and what is searched is the request's detail and a note passed on with it.
async function approvalHits(env: SearchEnv, caller: Caller, needle: string): Promise<Found[] | null> {
  const listed = await listApprovals(env, caller.shop, new URL("https://search/?state=open"), caller.role).catch(() => null);
  if (!listed?.ok) {
    await listed?.body?.cancel();
    return null;
  }
  const body = (await listed.json()) as { approvals: { taskId: string; record: { request: Record<string, unknown> };
    passedOn?: { note: string } }[] };
  const hits: Found[] = [];
  for (const entry of body.approvals) {
    const request = entry.record.request;
    if (typeof request.id !== "string" || typeof request.createdAt !== "number") continue;
    const words = [...detailWords(request.detail), ...(entry.passedOn ? [entry.passedOn.note] : [])];
    const snippet = firstSnippet(words, needle);
    if (snippet === null) continue;
    hits.push({ kind: "approval", id: request.id, opens: { kind: "approval", taskId: entry.taskId, requestId: request.id },
      atMs: request.createdAt, snippet, waiting: true });
  }
  return hits;
}

/// The words of an approval's detail: its string fields, depth first, skipping the fields that hold ids and hashes, within
/// DETAIL_FIELDS fields and DETAIL_CHARS characters. Each field is masked before the budget cuts it: a key cut through its
/// middle would leave a fragment the masker no longer recognizes, which a search for its prefix could then return.
export function detailWords(detail: unknown): string[] {
  const words: string[] = [];
  let chars = 0;
  const walk = (value: unknown, key: string, depth: number) => {
    if (words.length >= DETAIL_FIELDS || chars >= DETAIL_CHARS || depth > 6) return;
    if (typeof value === "string") {
      if (OPAQUE_FIELD.test(key) || value.trim() === "") return;
      const kept = maskSecrets(value).slice(0, DETAIL_CHARS - chars);
      words.push(kept);
      chars += kept.length;
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item, key, depth + 1);
    } else if (isRecord(value)) {
      for (const [name, item] of Object.entries(value)) walk(item, name, depth + 1);
    }
  };
  walk(detail, "", 0);
  return words;
}

function firstSnippet(words: readonly string[], needle: string): string | null {
  for (const text of words) {
    const snippet = snippetOf(text, needle);
    if (snippet !== null) return snippet;
  }
  return null;
}

/// The chat's hits from the shop's object, which scans with its own bounds. The words go in the body (chat-store.ts).
async function chatHits(env: SearchEnv, tenant: string, query: string, limit: number):
  Promise<{ hits: Found[]; partial: boolean } | null> {
  const response = await tenantCall(env, tenant, "/chat/search", {
    method: "POST",
    headers: { "content-type": "application/json", "x-chat": "1" },
    body: JSON.stringify({ tenant, q: query, limit }),
  }).catch(() => null);
  if (!response?.ok) {
    await response?.body?.cancel();
    return null;
  }
  const answer = (await response.json()) as { hits: ChatSearchHit[]; partial: boolean };
  return {
    partial: answer.partial === true,
    hits: answer.hits.map((hit): Found => hit.kind === "thread"
      ? { kind: "thread", id: hit.threadId, opens: { kind: "thread", threadId: hit.threadId }, atMs: hit.at,
        snippet: hit.snippet }
      : { kind: "message", id: `${hit.threadId}/${hit.messageId}`,
        opens: { kind: "thread", threadId: hit.threadId, messageId: hit.messageId }, atMs: hit.at, snippet: hit.snippet }),
  };
}

/// Routines by name. A shop keeps at most 50, in one record.
async function routineHits(env: SearchEnv, tenant: string, needle: string): Promise<Found[] | null> {
  const state = await tenantJson<{ routines: { id: string; name: string; createdAt: string }[] }>(env, tenant,
    `/routines?tenant=${encodeURIComponent(tenant)}`);
  if (!state || !Array.isArray(state.routines)) return null;
  return state.routines.flatMap((routine): Found[] => {
    const snippet = snippetOf(routine.name, needle);
    const atMs = Date.parse(routine.createdAt);
    return snippet === null ? [] : [{ kind: "routine", id: routine.id, opens: { kind: "routine", routineId: routine.id },
      atMs: Number.isFinite(atMs) ? atMs : 0, snippet }];
  });
}

/// Remembered facts, waiting ones included, as the owner's `GET /v1/memory` shows them. A shop keeps at most 200, in one
/// record.
async function factHits(env: SearchEnv, tenant: string, needle: string): Promise<Found[] | null> {
  const memory = await tenantJson<{ facts: { id: string; text: string; updatedAt: number }[] }>(env, tenant,
    `/memory?tenant=${encodeURIComponent(tenant)}`);
  if (!memory || !Array.isArray(memory.facts)) return null;
  return memory.facts.flatMap((fact): Found[] => {
    const snippet = snippetOf(fact.text, needle);
    return snippet === null ? [] : [{ kind: "fact", id: fact.id, opens: { kind: "fact", factId: fact.id },
      atMs: fact.updatedAt, snippet }];
  });
}

async function tenantJson<T>(env: SearchEnv, tenant: string, path: string): Promise<T | null> {
  const response = await tenantCall(env, tenant, path).catch(() => null);
  if (!response?.ok) {
    await response?.body?.cancel();
    return null;
  }
  return ((await response.json().catch(() => null)) as T | null);
}
