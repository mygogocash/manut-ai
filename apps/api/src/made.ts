/// What a member made and the app keeps, from the Worker's side (item 237q2; docs/pilot-api.md, "What the team made"; the store
/// is made-store.ts).
///
/// - `GET /v1/made?at=&id=` lists the workspace's items, newest first, a page at a time, each with what it holds. The owner reads
///   it, and a helper reads it once the owner lets them see chats (`callerSees(caller, "chats")`), as `GET /v1/tasks` is read:
///   an item is a job's, and a helper sees the jobs that switch shows them. Any other helper is told 403 `owner_only`.
/// - `POST /v1/made/rename` with exactly `{ id, name, was }` renames one; the three removal steps (`/v1/made/removal` with
///   exactly `{ id, name }`, `/removal/decision` with `{ approval, seenRevision, approve }`, `/remove` with `{ id, approval }`)
///   ask, decide and consume an exact approval-core approval, as an artifact link's removal does. Each is the owner's alone: a
///   helper sees and does not change (item 237q's rule), and is told 403 `owner_only`.
/// - `keepMade` is the producer's way in: a member's job that makes a page or a sheet keeps it here once per attempt, through
///   its port (job-flow.ts `keepMade`). Pim's page and Ton's price list do (item 237q3, workers.ts).
///
/// Nothing here logs, so no name or word of an item can reach a log from here.

import { mayDecide } from "@manut/approval-core";
import { maskSecrets } from "@manut/mask-secrets";
import { sha256Hex } from "./auth";
import { readJsonBody } from "./body";
import {
  isImageVersion,
  isMadeName,
  isPromoAudience,
  isPromoChannel,
  isPromoText,
  isPublishOpId,
  MADE_CURSOR_ID,
  MADE_ID,
  type MadeBody,
  type MadeKind,
  type MadeView,
} from "./made-store";
import { OWNER_SESSION } from "./owner-session";
import { bearer, callerOf, callerSees, hasExactly, ownerActor, queryNamesSession, readShop, type PeopleEnv } from "./people";
import { tenantCall } from "./tenant-data";

const MADE_PATH = "/v1/made";
const RENAME_PATH = "/v1/made/rename";
const REMOVAL_PATH = "/v1/made/removal";
const DECISION_PATH = "/v1/made/removal/decision";
const REMOVE_PATH = "/v1/made/remove";
const DRAFT_ACCEPT_PATH = "/v1/made/draft/accept";
const PUBLISH_OPEN_PATH = "/v1/made/publish/open";
const PUBLISH_REVISE_PATH = "/v1/made/publish/revise";
const PUBLISH_DECISION_PATH = "/v1/made/publish/decision";
const PUBLISH_EXECUTE_PATH = "/v1/made/publish/execute";
const PUBLISH_STATUS_PATH = "/v1/made/publish/status";
const PUBLISH_PATHS: ReadonlySet<string> = new Set([
  PUBLISH_OPEN_PATH,
  PUBLISH_REVISE_PATH,
  PUBLISH_DECISION_PATH,
  PUBLISH_EXECUTE_PATH,
  PUBLISH_STATUS_PATH,
]);
const PATHS: ReadonlySet<string> = new Set([
  MADE_PATH,
  RENAME_PATH,
  REMOVAL_PATH,
  DECISION_PATH,
  REMOVE_PATH,
  DRAFT_ACCEPT_PATH,
  ...PUBLISH_PATHS,
]);
/// The most an owner's request may be: promotional copy (up to 4 KB), channel/audience metadata and ids.
const MAX_BODY_BYTES = 16 * 1024;
const NO_STORE = { "cache-control": "no-store" };

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(data, { status, headers });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// The fields each write takes, exactly. The session names the workspace and the owner; nothing in the body may.
const FIELDS: Readonly<Record<string, readonly string[]>> = {
  [RENAME_PATH]: ["id", "name", "was"],
  [REMOVAL_PATH]: ["id", "name"],
  [DECISION_PATH]: ["approval", "seenRevision", "approve"],
  [REMOVE_PATH]: ["id", "approval"],
  [DRAFT_ACCEPT_PATH]: ["id", "text", "imageVersion", "draftRevision"],
  [PUBLISH_OPEN_PATH]: ["id", "text", "channel", "audience", "imageVersion", "draftRevision"],
  [PUBLISH_REVISE_PATH]: ["approval", "text", "imageVersion", "draftRevision"],
  [PUBLISH_DECISION_PATH]: ["approval", "seenRevision", "approve"],
  [PUBLISH_EXECUTE_PATH]: ["id", "approval", "seenRevision", "opId"],
};

const APPROVAL_ID = /^[a-zA-Z0-9._-]{1,64}$/;

/// Why a write's fields cannot be taken, or null. Checked before anything is read or written.
function fieldsRefusal(path: string, body: Record<string, unknown>): string | null {
  if (path === DRAFT_ACCEPT_PATH) {
    if (typeof body.id !== "string" || !MADE_CURSOR_ID.test(body.id) || !isPromoText(body.text) ||
        !isImageVersion(body.imageVersion) || !Number.isSafeInteger(body.draftRevision) || Number(body.draftRevision) < 1) {
      return "invalid_request";
    }
    return null;
  }
  if (path === PUBLISH_OPEN_PATH) {
    if (typeof body.id !== "string" || !MADE_CURSOR_ID.test(body.id) || !isPromoText(body.text) ||
        !isPromoChannel(body.channel) || !isPromoAudience(body.audience) || !isImageVersion(body.imageVersion) ||
        !Number.isSafeInteger(body.draftRevision) || Number(body.draftRevision) < 1) {
      return "invalid_request";
    }
    return null;
  }
  if (path === PUBLISH_REVISE_PATH) {
    if (typeof body.approval !== "string" || !APPROVAL_ID.test(body.approval) || !isPromoText(body.text) ||
        !isImageVersion(body.imageVersion) || !Number.isSafeInteger(body.draftRevision) || Number(body.draftRevision) < 1) {
      return "invalid_request";
    }
    return null;
  }
  if (path === PUBLISH_DECISION_PATH) {
    if (typeof body.approval !== "string" || !APPROVAL_ID.test(body.approval) || typeof body.approve !== "boolean" ||
        !Number.isSafeInteger(body.seenRevision) || Number(body.seenRevision) < 1) {
      return "invalid_request";
    }
    return null;
  }
  if (path === PUBLISH_EXECUTE_PATH) {
    if (typeof body.id !== "string" || !MADE_CURSOR_ID.test(body.id) || typeof body.approval !== "string" ||
        !APPROVAL_ID.test(body.approval) || !Number.isSafeInteger(body.seenRevision) || Number(body.seenRevision) < 1 ||
        !isPublishOpId(body.opId)) {
      return "invalid_request";
    }
    return null;
  }
  if (path !== DECISION_PATH && (typeof body.id !== "string" || !MADE_ID.test(body.id))) return "invalid_request";
  if (path === RENAME_PATH) {
    if (!isMadeName(body.name)) return "invalid_name";
    if (typeof body.was !== "string" || body.was.length > 1024) return "invalid_request";
  }
  if (path === REMOVAL_PATH && (typeof body.name !== "string" || body.name.length > 1024)) return "invalid_request";
  if ((path === DECISION_PATH || path === REMOVE_PATH) && (typeof body.approval !== "string" || !APPROVAL_ID.test(body.approval))) {
    return "invalid_request";
  }
  if (path === DECISION_PATH && (typeof body.approve !== "boolean" || !Number.isSafeInteger(body.seenRevision) ||
      Number(body.seenRevision) < 1)) return "invalid_request";
  return null;
}

/// The list, the rename, the three removal steps, private promotional draft acceptance, and the separate owner-only
/// `public_post` publication workflow. Answers null for any other path. In the order every owner's route keeps:
/// who is asking (401 or 503), the role (403), the method (405), the query and the body (400 or 413), and only then the
/// workspace's record, so nothing is read or written for a request any of those refuse.
export async function madeRoute(request: Request, url: URL, env: PeopleEnv): Promise<Response | null> {
  if (!PATHS.has(url.pathname)) return null;
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  const listing = url.pathname === MADE_PATH;
  const statusRead = url.pathname === PUBLISH_STATUS_PATH;
  const isPublish = PUBLISH_PATHS.has(url.pathname);
  if (isPublish) {
    if (!mayDecide(caller.role, "public_post")) return json({ error: "not_permitted" }, 403);
  } else if (listing ? !callerSees(caller, "chats") : caller.role !== "owner") {
    return json({ error: "owner_only" }, 403);
  }
  const wantMethod = listing || statusRead ? "GET" : "POST";
  if (request.method !== wantMethod) return json({ error: "method_not_allowed" }, 405);
  if (queryNamesSession(url)) return json({ error: "invalid_request" }, 400);
  const shop = caller.shop;
  if (listing) return list(env, shop, url);
  if (statusRead) return readPublishStatus(env, shop, url);
  // Every mutating route below belongs strictly to the workspace owner.
  if (caller.role !== "owner") return json({ error: isPublish ? "not_permitted" : "owner_only" }, 403);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  let body = parsed.value;
  if (!isRecord(body) || !hasExactly(body, FIELDS[url.pathname]!)) return json({ error: "invalid_request" }, 400);
  const refused = fieldsRefusal(url.pathname, body);
  if (refused) return json({ error: refused }, 400);
  if (url.pathname === REMOVAL_PATH || url.pathname === PUBLISH_OPEN_PATH) {
    // The ask names the workspace it acts on. A person's own sign-in has no shop record, and its ask names none.
    try {
      const record = await readShop(env, shop);
      body = { ...body, shopName: record ? maskSecrets(record.name) : "" };
    } catch {
      return json({ error: "made_unavailable" }, 503);
    }
  }
  const path = url.pathname.slice("/v1".length);
  const authority = {
    owner: caller.accountId ?? OWNER_SESSION,
    role: caller.role,
    ...(caller.accountId ? { ownerSessionHash: await sha256Hex(bearer(request)) } : {}),
  };
  const answer = await tenantCall(env, shop, path, { method: "POST", headers: { "content-type": "application/json", "x-made": "1" },
    body: JSON.stringify({ tenant: shop, ...(body as Record<string, unknown>), ...authority, actor: ownerActor(caller) }) })
    .catch(() => null);
  if (!answer) return json({ error: "made_unavailable" }, 503);
  const read = (await answer.json().catch(() => null)) as Record<string, unknown> | null;
  if (answer.ok && read) return json(read, 200, NO_STORE);
  // The object's own refusals: an item that is not there, a draft that changed, an approval it would not take.
  if (read && [400, 403, 404, 409, 410].includes(answer.status)) return json(read, answer.status);
  return json({ error: "made_unavailable" }, 503);
}

/// Read-only reconciliation lookup for a `public_post` publish operation id (`GET /v1/made/publish/status?opId=...`).
async function readPublishStatus(env: PeopleEnv, shop: string, url: URL): Promise<Response> {
  const opId = url.searchParams.get("opId");
  if (!isPublishOpId(opId) || [...url.searchParams.keys()].some((name) => name !== "opId")) {
    return json({ error: "invalid_request" }, 400);
  }
  const query = new URLSearchParams({ tenant: shop, opId });
  const answer = await tenantCall(env, shop, `/made/publish/status?${query.toString()}`, { headers: { "x-made": "1" } }).catch(() => null);
  const read = answer?.ok ? ((await answer.json().catch(() => null)) as Record<string, unknown> | null) : null;
  if (!read) return json({ error: "made_unavailable" }, 503);
  return json(read, 200, NO_STORE);
}

/// A page of the workspace's items after the cursor the query names (`at` and `id`, both or neither).
async function list(env: PeopleEnv, shop: string, url: URL): Promise<Response> {
  const query = new URLSearchParams({ tenant: shop });
  for (const name of ["at", "id"]) {
    const value = url.searchParams.get(name);
    if (value !== null) query.set(name, value);
  }
  if ([...url.searchParams.keys()].some((name) => name !== "at" && name !== "id")) return json({ error: "invalid_request" }, 400);
  const answer = await tenantCall(env, shop, `/made?${query.toString()}`, { headers: { "x-made": "1" } }).catch(() => null);
  if (answer?.status === 400) return json({ error: "invalid_request" }, 400);
  const read = answer?.ok ? ((await answer.json().catch(() => null)) as { items?: unknown; next?: unknown } | null) : null;
  if (!read || !Array.isArray(read.items)) return json({ error: "made_unavailable" }, 503);
  return json({ items: read.items, next: read.next ?? null }, 200, NO_STORE);
}

/// What a member's job made, as it hands it to `keepMade`: the attempt that made it, which keeps it once.
export type NewMade = { member: string; taskId: string; attemptId: string; kind: MadeKind; name: string; body: MadeBody };

/// Keeps what a member's job made in its workspace, once per attempt (made-store.ts, `POST /made/keep`). Answers the kept item,
/// or the refusal: `too_many` at the workspace's cap, `too_large` over `MAX_MADE_BYTES` (made-store.ts), `invalid_request` or `invalid_body`.
/// A second call for the same attempt answers the item the first kept (`again`), or null if the owner deleted it since.
/// 409 `stopped_before_kept` when the owner's Stop fenced the attempt first (made-store.ts, "The fence against Stop"). A call whose
/// answer was lost is `made_unknown`: the keep may have landed, so the caller reads `keptMade` before anything else.
export async function keepMade(env: Pick<PeopleEnv, "TENANT">, tenant: string, made: NewMade): Promise<KeepAnswer> {
  return madeCall(env, tenant, "/made/keep", { tenant, ...made });
}

type KeepAnswer = { ok: true; item: MadeView | null; again: boolean } | { ok: false; error: string; status: number };

/// What an attempt's keep did, read without writing: its item (`again: true`, `item: null` once deleted), or the refusal:
/// 409 `stopped_before_kept`, 404 `not_kept` (nothing landed for it), or `made_unknown` when the read's answer was lost.
export async function keptMade(env: Pick<PeopleEnv, "TENANT">, tenant: string, attemptId: string): Promise<KeepAnswer> {
  return madeCall(env, tenant, "/made/kept", { tenant, attemptId });
}

async function madeCall(env: Pick<PeopleEnv, "TENANT">, tenant: string, path: string, body: Record<string, unknown>):
  Promise<KeepAnswer> {
  const answer = await tenantCall(env, tenant, path, { method: "POST",
    headers: { "content-type": "application/json", "x-made": "1" }, body: JSON.stringify(body) }).catch(() => null);
  // The request may have reached the store and its answer been lost, so this is unknown, never "nothing was kept".
  if (!answer) return { ok: false, error: "made_unknown", status: 503 };
  const read = (await answer.json().catch(() => null)) as Record<string, unknown> | null;
  if (answer.ok && read) return { ok: true, item: (read.item ?? null) as MadeView | null, again: read.again === true };
  return { ok: false, error: typeof read?.error === "string" ? read.error : "made_unknown", status: answer.status };
}

/// How the owner's Stop left an attempt's keep: `fenced` (nothing landed, and nothing will), `kept` (its keep landed first and
/// stands), or `unknown` (the store gave no answer in `KEEP_FENCE_TRIES` calls of at most `KEEP_FENCE_MS` each).
export type KeepFence = "fenced" | "kept" | "unknown";

/// How long Stop waits on the store for one fence call. Stop must always end the attempt, so a store that does not answer
/// in time is given up on, never waited on for longer.
export const KEEP_FENCE_MS = 2_000;
/// How many fence calls Stop makes before it gives up and ends the attempt anyway. The fence is idempotent, so a second
/// call after a lost answer is the re-read rule 7 asks for, and changes nothing the first did.
export const KEEP_FENCE_TRIES = 2;

/// The owner's Stop's fence (made-store.ts `POST /made/fence`), called before the attempt is ended: once it answers, no keep of
/// the attempt can land, while one that landed first stands. Bounded by the two limits above.
export async function fenceKeep(env: Pick<PeopleEnv, "TENANT">, tenant: string, attemptId: string): Promise<KeepFence> {
  for (let tried = 0; tried < KEEP_FENCE_TRIES; tried++) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), KEEP_FENCE_MS); });
    const call = tenantCall(env, tenant, "/made/fence", { method: "POST",
      headers: { "content-type": "application/json", "x-made": "1" }, body: JSON.stringify({ tenant, attemptId }) })
      .then(async (answer) => (answer.ok ? (await answer.json().catch(() => null)) as { fenced?: unknown } | null : null))
      .catch(() => null);
    const read = await Promise.race([call, late]).finally(() => clearTimeout(timer));
    if (read?.fenced === true) return "fenced";
    if (read?.fenced === false) return "kept";
  }
  return "unknown";
}

