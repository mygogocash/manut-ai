/// Per-workspace state for Manut's job suggestions (item 383e), kept in the workspace's TenantObject (`t:${tenant}`)
/// beside its memory, chat and answer style so tenant export reads it and tenant deletion wipes it atomically with
/// the tombstone.
///
/// Stores only bounded suggestion keys that the owner dismissed ("not_yet") or already started ("started", with
/// taskId), plus a bounded retry counter (`tries`) incremented only after definite pre-start refusals so one paused
/// press never permanently blocks a suggestion once the pause lifts. Never stores raw customer messages or workspace
/// facts. Writes require the Worker's `x-suggestions: 1` header, verify a live linked shop session (`sessionHash`)
/// when present, and refuse tombstoned tenants atomically inside `transactionSync`.

import { readJsonBody } from "./body";
import { isValidTenant } from "./companies";
import { shopSessionWorks } from "./people-store";

export type SuggestionEntry = {
  readonly at: number;
  readonly how: "not_yet" | "started";
  readonly taskId?: string;
};

export type StoredSuggestions = {
  readonly dismissed: Readonly<Record<string, SuggestionEntry>>;
  /** Count of definite pre-start refusals per suggestion key, advancing the deterministic task id so a later press
   *  after the refusal clears starts cleanly. Never incremented on `start_unconfirmed`. */
  readonly tries?: Readonly<Record<string, number>>;
};

export const MAX_SUGGESTION_KEYS = 200;
export const SUGGESTION_KEY_RE = /^[a-zA-Z0-9_.:-]{1,128}$/;

const MAX_BODY_BYTES = 4 * 1024;
const MAX_TASK_ID = 128;
const key = (tenant: string) => `suggestions:${encodeURIComponent(tenant)}`;
const tombKey = (tenant: string) => `tomb:${tenant}`;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function isSuggestionKey(value: unknown): value is string {
  return typeof value === "string" && SUGGESTION_KEY_RE.test(value);
}

function readStored(kv: SyncKvStorage, tenant: string): StoredSuggestions {
  const stored = kv.get<StoredSuggestions>(key(tenant));
  if (!stored || !isRecord(stored.dismissed)) return { dismissed: {} };
  const tries = isRecord(stored.tries) ? stored.tries : undefined;
  return tries && Object.keys(tries).length > 0 ? { dismissed: stored.dismissed, tries } : { dismissed: stored.dismissed };
}

function boundedRecord<T>(entries: readonly [string, T][]): Record<string, T> {
  const kept = entries.length > MAX_SUGGESTION_KEYS ? entries.slice(-MAX_SUGGESTION_KEYS) : entries;
  return Object.fromEntries(kept);
}

/// `/suggestions*` on a TenantObject:
/// - `GET /suggestions?tenant=` and `GET /suggestions/export?tenant=`: returns `{ dismissed, tries? }` (empty when
///   never written or wiped).
/// - `POST /suggestions/dismiss` (`x-suggestions: 1`): atomically records `{ at, how: "not_yet" }` for `key`.
/// - `POST /suggestions/start` (`x-suggestions: 1`): atomically records `{ at, how: "started", taskId }` for `key`,
///   preserving an existing `started` entry so duplicate starts never overwrite the first task id.
/// - `POST /suggestions/fail` (`x-suggestions: 1`): atomically increments `tries[key]` after a definite pre-start
///   refusal (never on `start_unconfirmed` and never for a key already marked `started`).
export async function suggestionTenantRoute(
  storage: DurableObjectStorage,
  request: Request,
  url: URL,
): Promise<Response> {
  if (request.method === "GET" && (url.pathname === "/suggestions" || url.pathname === "/suggestions/export")) {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!isValidTenant(tenant)) return json({ error: "invalid_request" }, 400);
    try {
      return json(readStored(storage.kv, tenant));
    } catch {
      return json({ error: "suggestions_unavailable" }, 503);
    }
  }
  if (request.headers.get("x-suggestions") !== "1") return json({ error: "forbidden" }, 403);
  if (
    request.method !== "POST" ||
    (url.pathname !== "/suggestions/dismiss" &&
      url.pathname !== "/suggestions/start" &&
      url.pathname !== "/suggestions/fail")
  ) {
    return json({ error: "not_found" }, 404);
  }
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !isValidTenant(body.tenant) || !isSuggestionKey(body.key) || !isTime(body.nowMs)) {
    return json({ error: "invalid_request" }, 400);
  }
  const sessionHash = body.sessionHash;
  if (sessionHash !== undefined && (typeof sessionHash !== "string" || !/^[0-9a-f]{64}$/.test(sessionHash))) {
    return json({ error: "invalid_request" }, 400);
  }
  const isStart = url.pathname === "/suggestions/start";
  const isFail = url.pathname === "/suggestions/fail";
  const taskId = isStart ? body.taskId : undefined;
  if (isStart && (typeof taskId !== "string" || taskId.length === 0 || taskId.length > MAX_TASK_ID)) {
    return json({ error: "invalid_request" }, 400);
  }
  const rawExpectedTry = isFail ? body.expectedTry : undefined;
  if (isFail && rawExpectedTry !== undefined && (typeof rawExpectedTry !== "number" || !Number.isSafeInteger(rawExpectedTry) || rawExpectedTry < 0)) {
    return json({ error: "invalid_request" }, 400);
  }
  const expectedTry = typeof rawExpectedTry === "number" ? rawExpectedTry : undefined;

  const tenant = body.tenant;
  const suggestionKey = body.key;
  const nowMs = body.nowMs;

  type SyncResult = { status: 200; body: Record<string, unknown> } | { status: 401 | 404; error: string };
  const result = storage.transactionSync((): SyncResult => {
    if (sessionHash !== undefined && !shopSessionWorks(storage.kv, tenant, sessionHash, Date.now())) {
      return { status: 401, error: "unauthorized" };
    }
    if (storage.kv.get(tombKey(tenant)) !== undefined) {
      return { status: 404, error: "not_found" };
    }
    const current = readStored(storage.kv, tenant);
    const existing = Object.hasOwn(current.dismissed, suggestionKey) ? current.dismissed[suggestionKey] : undefined;

    if (isFail) {
      if (existing?.how === "started") {
        return { status: 200, body: { ok: true, key: suggestionKey, already: true } };
      }
      const prevTries = current.tries ?? {};
      const curTry = Object.hasOwn(prevTries, suggestionKey) ? (prevTries[suggestionKey] ?? 0) : 0;
      const nextTry = expectedTry !== undefined && curTry > expectedTry ? curTry : curTry + 1;
      const restTries = Object.entries(prevTries).filter(([k]) => k !== suggestionKey);
      const next: StoredSuggestions = {
        dismissed: current.dismissed,
        tries: boundedRecord([...restTries, [suggestionKey, nextTry]]),
      };
      storage.kv.put(key(tenant), next);
      return { status: 200, body: { ok: true, key: suggestionKey, tries: nextTry } };
    }

    if (isStart && existing?.how === "started" && existing.taskId) {
      return { status: 200, body: { ok: true, key: suggestionKey, taskId: existing.taskId, already: true } };
    }
    const nextEntry: SuggestionEntry = isStart
      ? { at: nowMs, how: "started", taskId: taskId as string }
      : existing?.how === "started"
        ? existing
        : { at: nowMs, how: "not_yet" };
    const rest = Object.entries(current.dismissed).filter(([k]) => k !== suggestionKey);
    const restTries = current.tries ? Object.entries(current.tries).filter(([k]) => k !== suggestionKey) : [];
    const next: StoredSuggestions = {
      dismissed: boundedRecord([...rest, [suggestionKey, nextEntry]]),
      ...(restTries.length > 0 ? { tries: boundedRecord(restTries) } : {}),
    };
    storage.kv.put(key(tenant), next);
    return {
      status: 200,
      body: isStart ? { ok: true, key: suggestionKey, taskId: nextEntry.taskId } : { ok: true, key: suggestionKey },
    };
  });

  if (result.status !== 200) return json({ error: result.error }, result.status);
  return json(result.body);
}

/// Removes the workspace's stored suggestion state synchronously inside TenantObject's tombstone transaction.
export function wipeSuggestionsTenant(storage: DurableObjectStorage, tenant: string): void {
  storage.kv.delete(key(tenant));
}
