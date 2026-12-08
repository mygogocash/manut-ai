// Full-text search against the cloud API (`POST /v1/web/search`, item 348a and 348c): typed request scopes, strict
// field-by-field parsing of the response, and refusal classification shared by the iPhone app and the web app at `/app/`.
//
// Snippets returned by the API are already masked by `@manut/mask-secrets` on the server and are kept verbatim so nothing
// unmasks or alters them. Malformed entries are dropped rather than guessed, and every limit matches apps/api/src/search.ts.
import type { CloudAnswer, CloudResult } from "./client";
import { endsSession } from "./reads";

/** Scopes accepted by `POST /v1/search` and `POST /v1/web/search` (apps/api/src/search.ts). */
export const CLOUD_SEARCH_SCOPES = ["all", "approvals", "chat", "routines", "memory"] as const;
export type CloudSearchScope = (typeof CLOUD_SEARCH_SCOPES)[number];

/** Maximum hits accepted from one search response, matching the API's `SEARCH_MAX_HITS`. */
export const CLOUD_SEARCH_MAX_HITS = 50;

/** Maximum snippet length accepted from one search hit, matching the Mac client's `SNIPPET_CHARS`. */
export const CLOUD_SEARCH_MAX_SNIPPET = 400;

/** Maximum length accepted for an entity id in a search hit. */
const CLOUD_SEARCH_MAX_ID = 256;

export type CloudSearchOpens =
  | { readonly kind: "approval"; readonly taskId: string; readonly requestId: string }
  | { readonly kind: "thread"; readonly threadId: string; readonly messageId?: string }
  | { readonly kind: "routine"; readonly routineId: string }
  | { readonly kind: "fact"; readonly factId: string };

export interface CloudSearchHit {
  readonly kind: "approval" | "thread" | "message" | "routine" | "fact";
  readonly id: string;
  readonly opens: CloudSearchOpens;
  /** Epoch milliseconds parsed from the API's ISO `at` timestamp. */
  readonly at: number;
  /** Masked snippet exactly as the API returned it. */
  readonly snippet: string;
}

export interface CloudSearchAnswer {
  readonly hits: readonly CloudSearchHit[];
  /** True when the server stopped at a scan bound with older history unread. */
  readonly partial: boolean;
}

/** Classified outcome of one cloud search call so screens never mistake an error, refusal or sign-out for zero matches. */
export type CloudSearchOutcome =
  | { readonly state: "ok"; readonly answer: CloudSearchAnswer }
  | { readonly state: "offline" }
  | { readonly state: "rate_limited"; readonly retryAfter?: number }
  | { readonly state: "owner_only" }
  | { readonly state: "ended" }
  | { readonly state: "too_long" }
  | { readonly state: "failed" };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const plainId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= CLOUD_SEARCH_MAX_ID;

function readOpens(kind: CloudSearchHit["kind"], raw: unknown): CloudSearchOpens | null {
  if (!isObj(raw)) return null;
  if (kind === "approval") {
    if (raw.kind !== "approval" || !plainId(raw.taskId) || !plainId(raw.requestId)) return null;
    return { kind: "approval", taskId: raw.taskId, requestId: raw.requestId };
  }
  if (kind === "thread" || kind === "message") {
    if (raw.kind !== "thread" || !plainId(raw.threadId)) return null;
    if (raw.messageId !== undefined && !plainId(raw.messageId)) return null;
    return raw.messageId === undefined
      ? { kind: "thread", threadId: raw.threadId }
      : { kind: "thread", threadId: raw.threadId, messageId: raw.messageId };
  }
  if (kind === "routine") {
    if (raw.kind !== "routine" || !plainId(raw.routineId)) return null;
    return { kind: "routine", routineId: raw.routineId };
  }
  if (raw.kind !== "fact" || !plainId(raw.factId)) return null;
  return { kind: "fact", factId: raw.factId };
}

const VALID_KINDS: ReadonlySet<string> = new Set(["approval", "thread", "message", "routine", "fact"]);

/** Reads a `POST /v1/web/search` 200 JSON body field by field. Returns null when the outer envelope is invalid; invalid
 *  individual hit entries are dropped and the remaining hits are capped at `CLOUD_SEARCH_MAX_HITS`. */
export function cloudSearchOf(body: unknown): CloudSearchAnswer | null {
  if (!isObj(body) || !Array.isArray(body.hits) || typeof body.partial !== "boolean") return null;
  const hits: CloudSearchHit[] = [];
  for (const raw of body.hits.slice(0, CLOUD_SEARCH_MAX_HITS)) {
    if (!isObj(raw)) continue;
    if (typeof raw.kind !== "string" || !VALID_KINDS.has(raw.kind) || !plainId(raw.id)) continue;
    if (typeof raw.at !== "string" || typeof raw.snippet !== "string" || raw.snippet.length > CLOUD_SEARCH_MAX_SNIPPET) continue;
    const at = Date.parse(raw.at);
    if (Number.isNaN(at)) continue;
    const kind = raw.kind as CloudSearchHit["kind"];
    const opens = readOpens(kind, raw.opens);
    if (!opens) continue;
    hits.push({ kind, id: raw.id, opens, at, snippet: raw.snippet });
  }
  return { hits, partial: body.partial };
}

/** Classifies a raw HTTP status + JSON body from `POST /v1/web/search` into a `CloudSearchOutcome`. */
export function readCloudSearchAnswer(answer: CloudAnswer): CloudSearchOutcome {
  const code = isObj(answer.body) && typeof answer.body.error === "string" ? answer.body.error : null;
  if (answer.status === 403 && code === "owner_only") return { state: "owner_only" };
  if (endsSession(answer)) return { state: "ended" };
  if (answer.status === 429) return { state: "rate_limited" };
  if (answer.status === 400 && code === "query_too_long") return { state: "too_long" };
  if (answer.status !== 200) return { state: "failed" };
  const parsed = cloudSearchOf(answer.body);
  return parsed ? { state: "ok", answer: parsed } : { state: "failed" };
}

/** Classifies a `CloudClient.search` result into a `CloudSearchOutcome`. */
export function readCloudSearch(result: CloudResult<CloudAnswer>): CloudSearchOutcome {
  if (!result.ok) {
    if (result.refusal.kind === "offline") return { state: "offline" };
    if (result.refusal.kind === "refused" && result.refusal.status === 429) {
      return result.refusal.retryAfter === undefined
        ? { state: "rate_limited" }
        : { state: "rate_limited", retryAfter: result.refusal.retryAfter };
    }
    return { state: "failed" };
  }
  return readCloudSearchAnswer(result.value);
}
