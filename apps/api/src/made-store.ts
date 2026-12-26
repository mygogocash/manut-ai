/// What a member made and the app keeps (item 237q2; docs/pilot-api.md, "What the team made"): a page (HTML or Markdown) or a
/// sheet (rows of cells) a member of the AI team wrote in a job, kept in the workspace's TenantObject (`t:${tenant}`) beside its
/// artifact links, so tenant export reads them and tenant deletion wipes them. Nothing here is public: an item is read only
/// through the workspace's own session, and sharing one is the artifact links' publish ask, as before.
///
/// Two jobs make them on Connected (item 237q3, workers.ts): Pim's page and Ton's price list. Each worker reaches
/// `POST /made/keep` through its port's `keepMade` (job-flow.ts) and `keepMade` (made.ts), once per attempt.
///
/// Five kinds of key, each with the tenant in it as every other store here has:
///
/// - `made:${tenant}:${id}`, the record a list reads: its id, kind, format, name, member, task, attempt, size and times. The id is
///   a sortable id minted here (`made-…`).
/// - `made-body:${tenant}:${id}`, what it holds, read by a list's page and the export.
/// - `made-source:${tenant}:${attemptId}`, the id the attempt's keep made, so a second delivery of the same keep answers the
///   item it already made and never a second one (rule 3). Or, once the owner's Stop fenced the attempt before it kept anything,
///   `{ stoppedAt }` (`POST /made/fence`, below), so no keep of that attempt lands after Stop's end.
/// - `made-fence:${tenant}:${stoppedAt padded to 15 digits}:${attemptId}`, the index of fences by time, one per fence, so the
///   oldest are found and pruned without scanning every source key (below).
/// - `made-removal:${tenant}:${approval}`, a removal ask (removal-approval.ts).
///
/// Atomicity. A keep, a rename and a removal each run inside `transactionSync` with the synchronous KV API: the count against the
/// cap, the keys and the audit entry are written together or not at all. A rename and a removal name the exact name the person
/// saw, and are refused `made_changed` when the item's name is no longer that, so a late request cannot undo a newer one.
///
/// The fence against Stop (CodeRabbit on #929; docs/decisions/crkeep-keep-stop-fence.md). A keep is checked by the attempt's
/// heartbeat in the task object, then written here: two Durable Objects with no transaction between them, so the owner's Stop
/// could end the attempt after the heartbeat and before this write. This object is where the two meet instead. Stop
/// (job-flow.ts `cancelAttempt`) calls `POST /made/fence` before it ends the attempt, and a keep and a fence each run in one
/// `transactionSync` over the attempt's source key, so one of them is first: a keep that committed first stands, and the fence
/// answers its item (`kept`); a fence that is first leaves `{ stoppedAt }`, and every keep of the attempt after it is refused
/// 409 `stopped_before_kept`, a second delivery included. `POST /made/kept` reads the source key and writes nothing: it is how a
/// retry of a keep whose attempt has since ended learns what its first delivery did.
///
/// A fence is kept for `KEEP_FENCE_KEEP_MS`, then pruned (docs/decisions/crfence-keep-fence-prune.md). The next fence or keep of the
/// workspace deletes up to `MAX_FENCE_PRUNE` fences older than that, oldest first, through the index above, in its own
/// transaction. At most `MAX_FENCES` are held: a fence past it drops the oldest one, never refuses, since Stop must always stop.
/// A kept item's source key is never touched.
///
/// Only the Worker reaches these paths, with its `x-made` header, the same defence in depth as `x-artifacts`.

import { decideTransition, mayDecide, openTransition, reviseTransition, type ApprovalRecord, type Role } from "@manut/approval-core";
import { actorOr, auditPutSync, type AuditActor } from "./audit-log";
import { isArtifactTitle } from "./artifact-store";
import { readJsonBody } from "./body";
import { isValidTenant } from "./companies";
import { madeRemoval } from "./removal-approval";
import { OWNER_SESSION } from "./owner-session";
import { shopSessionWorks } from "./people-store";
import { keyPages, sortableId } from "./storage-ids";

/// The most one item may hold, in UTF-8 bytes of its body as JSON: 128 KiB, the size of an artifact link's page
/// (artifact-store.ts), so any page kept here can also be shared as a link.
export const MAX_MADE_BYTES = 128 * 1024;
/// The most items one workspace keeps at a time. A keep past it is refused `too_many`, and the member's job says so; nothing
/// older is dropped to make room, since every item is the owner's to delete. With the size above, at most 12.5 MiB.
export const MAX_MADE = 100;
/// The most items one list answers: the canvas's Artifacts board's "50 at a time" (the desktop's `MADE_PAGE`).
export const MADE_PAGE = 50;
/// The most body bytes one list answers. A page stops before the item that would pass it (and always holds at least one item),
/// so a page is at most 1 MiB and one item, well inside what the desktop's shell reads in one answer (16 MiB).
export const MADE_PAGE_BYTES = 1024 * 1024;
/// The most rows and cells a sheet holds. The size above is the real bound; these keep a sheet one the app can show.
export const MAX_SHEET_ROWS = 1000;
export const MAX_SHEET_COLS = 50;
/// How long a Stop's fence stands: 24 hours. What it guards against is one keep request already in flight at Stop, which lands or
/// is refused within seconds, and an ended attempt's keep is refused by the heartbeat first (the attempt is no longer active)
/// whether or not a fence stands. A day is far longer than any request or retry backoff, and short enough that fences do not pile up.
export const KEEP_FENCE_KEEP_MS = 24 * 60 * 60 * 1000;
/// The most fences one call prunes, so a write never does unbounded work. A backlog is cleared over the next calls.
export const MAX_FENCE_PRUNE = 20;
/// The most fences one workspace holds at once. Past it the oldest is dropped to make room (even within its retention), and the
/// fence being written is always written: Stop never refuses. A dropped fence only matters to a keep of that long-stopped attempt,
/// which the heartbeat refuses anyway.
export const MAX_FENCES = 1000;

/// What the Worker forwards: a body at its cap, escaped as JSON at worst six characters for one, and the rest.
const MAX_BODY_BYTES = 6 * MAX_MADE_BYTES + 16 * 1024;
const SYSTEM: AuditActor = { kind: "system" };

export const MADE_KINDS = ["page", "sheet"] as const;
export type MadeKind = (typeof MADE_KINDS)[number];

/// Existing public channels supported for promotional copy publication (item #1154, UX B03). No new channels are created.
export const PROMO_CHANNELS = ["facebook_page", "instagram_feed", "line_oa_broadcast"] as const;
export type PromoChannel = (typeof PROMO_CHANNELS)[number];

/// Explicit public audience labels displayed in the separate `public_post` review.
export const PROMO_AUDIENCES = ["public_followers", "line_friends", "public_shop_visitors"] as const;
export type PromoAudience = (typeof PROMO_AUDIENCES)[number];

const PUBLISH_TTL_MS = 10 * 60 * 1000;
const MAX_PROMO_TEXT = 4000;
const IMAGE_VERSION = /^[A-Za-z0-9._:-]{1,64}$/;
const PUBLISH_OP_ID = /^pubop-[a-zA-Z0-9._-]{1,64}$/;

type StoredPromoDraft = {
  id: string;
  text: string;
  imageVersion: string;
  draftRevision: number;
  acceptedAt: number;
  updatedAt: number;
};

type PublishAskDetail = {
  action: "made.publish";
  tenant: string;
  shopName: string;
  madeId: string;
  text: string;
  channel: PromoChannel;
  audience: PromoAudience;
  imageVersion: string;
  draftRevision: number;
};

type PublishExecution = {
  opId: string;
  approval: string;
  madeId: string;
  revision: number;
  draftRevision: number;
  channel: PromoChannel;
  audience: PromoAudience;
  imageVersion: string;
  status: "published_simulated";
  publishedAt: number;
  dispatchCount: 1;
  standingGrant: false;
};

type StoredPublishAsk = {
  owner: string;
  record: ApprovalRecord;
  opId?: string;
  consumedAt?: number;
  execution?: PublishExecution;
};

/// What an item holds: a page's words as HTML or Markdown, or a sheet's rows, its first row the header.
export type MadeBody = { format: "html" | "markdown"; text: string } | { format: "rows"; rows: string[][] };

/// One item as this object keeps it.
/// What an attempt's source key holds: the id of the item its keep made, or the owner's Stop's fence when Stop came first.
type Source = string | { stoppedAt: number };

type StoredMade = {
  id: string;
  kind: MadeKind;
  name: string;
  /// The member who made it, by roster code (`pim`), and the task and attempt it came from.
  member: string;
  taskId: string;
  attemptId: string;
  bytes: number;
  createdAt: number;
  updatedAt: number;
};

/// One item as a list answers it: the record and what it holds.
export type MadeView = Omit<StoredMade, "attemptId"> & { body: MadeBody };

const enc = encodeURIComponent;
const keys = {
  records: (tenant: string) => `made:${enc(tenant)}:`,
  record: (tenant: string, id: string) => `made:${enc(tenant)}:${id}`,
  body: (tenant: string, id: string) => `made-body:${enc(tenant)}:${id}`,
  sources: (tenant: string) => `made-source:${enc(tenant)}:`,
  source: (tenant: string, attemptId: string) => `made-source:${enc(tenant)}:${attemptId}`,
  fences: (tenant: string) => `made-fence:${enc(tenant)}:`,
  fence: (tenant: string, stoppedAt: number, attemptId: string) =>
    `made-fence:${enc(tenant)}:${String(stoppedAt).padStart(FENCE_TIME_DIGITS, "0")}:${attemptId}`,
  drafts: (tenant: string) => `made-draft:${enc(tenant)}:`,
  draft: (tenant: string, id: string) => `made-draft:${enc(tenant)}:${id}`,
  publishes: (tenant: string) => `made-publish:${enc(tenant)}:`,
  publish: (tenant: string, approval: string) => `made-publish:${enc(tenant)}:${approval}`,
  publishOps: (tenant: string) => `made-publish-op:${enc(tenant)}:`,
  publishOp: (tenant: string, opId: string) => `made-publish-op:${enc(tenant)}:${opId}`,
};
/// Wide enough for any millisecond time to year 33658, so the index sorts as time does.
const FENCE_TIME_DIGITS = 15;

/// A roster code, as a draft's `member` is (task-object.ts).
const MEMBER = /^[a-z][a-z0-9_]{0,31}$/;
/// A task's or an attempt's id, as the task objects mint them.
const SOURCE_ID = /^[A-Za-z0-9._:-]{1,128}$/;
/// The id a cursor names: an item's id, or a draft's the desktop lists beside them (runtime/http/made.ts `CURSOR_ID`).
export const MADE_CURSOR_ID = /^[A-Za-z0-9._:-]{1,200}$/;
const CURSOR_ID = MADE_CURSOR_ID;
/// An item's id as this object mints it, which is all a rename or a removal may name.
export const MADE_ID = /^made-[a-z0-9]{9}-[a-z0-9]{3}-[0-9a-f]{8}$/;
/// A NUL or a lone surrogate: what a binary file read as text has, and what no page or sheet does.
const BINARY = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// The one rule for an item's name, on a keep and a rename alike: an artifact link's title rule (1 to 120 characters once
/// trimmed, no control character), so any item can be shared under its own name. The desktop checks the same
/// (`madeNameRefusal`, src/runtime/made.ts).
export const isMadeName = isArtifactTitle;

export function isPromoChannel(value: unknown): value is PromoChannel {
  return typeof value === "string" && (PROMO_CHANNELS as readonly string[]).includes(value);
}

export function isPromoAudience(value: unknown): value is PromoAudience {
  return typeof value === "string" && (PROMO_AUDIENCES as readonly string[]).includes(value);
}

export function isPromoText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= MAX_PROMO_TEXT && !BINARY.test(value);
}

export function isImageVersion(value: unknown): value is string {
  return typeof value === "string" && IMAGE_VERSION.test(value);
}

export function isPublishOpId(value: unknown): value is string {
  return typeof value === "string" && PUBLISH_OP_ID.test(value);
}

export function isMadeKind(value: unknown): value is MadeKind {
  return typeof value === "string" && (MADE_KINDS as readonly string[]).includes(value);
}

/// The body `kind` holds, or null when `value` is not one: a page's non-empty text as HTML or Markdown, or a sheet's 1 to
/// `MAX_SHEET_ROWS` rows of 1 to `MAX_SHEET_COLS` text cells, none of them binary. Nothing but those fields is taken.
export function madeBodyOf(kind: MadeKind, value: unknown): MadeBody | null {
  if (!isRecord(value)) return null;
  if (kind === "page") {
    if (Object.keys(value).length !== 2 || (value.format !== "html" && value.format !== "markdown")) return null;
    if (typeof value.text !== "string" || value.text.trim().length === 0 || BINARY.test(value.text)) return null;
    return { format: value.format, text: value.text };
  }
  if (Object.keys(value).length !== 2 || value.format !== "rows" || !Array.isArray(value.rows)) return null;
  const rows = value.rows as unknown[];
  if (rows.length === 0 || rows.length > MAX_SHEET_ROWS) return null;
  for (const row of rows) {
    if (!Array.isArray(row) || row.length === 0 || row.length > MAX_SHEET_COLS) return null;
    if (!row.every((cell) => typeof cell === "string" && !BINARY.test(cell))) return null;
  }
  return { format: "rows", rows: rows as string[][] };
}

/// The size of a body as it is stored and counted against `MAX_MADE_BYTES`.
export function madeBytes(body: MadeBody): number {
  return new TextEncoder().encode(JSON.stringify(body)).length;
}

/// Newest first, then by id, as the desktop orders them (`madeOrder`), so a cursor read here and there agree.
const newestFirst = (a: StoredMade, b: StoredMade): number =>
  b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function records(kv: SyncKvStorage, tenant: string): StoredMade[] {
  return [...kv.list<StoredMade>({ prefix: keys.records(tenant) })].map(([, value]) => value);
}

const view = (record: StoredMade, body: MadeBody): MadeView => {
  const { attemptId: _attempt, ...rest } = record;
  return { ...rest, body };
};

/// A list's cursor: the item after which the page starts, by its time and id. Both or neither. The id may be one this store
/// never minted: the desktop lists a task's draft beside these (`t1:draft`) and pages both with one cursor, so any id of the
/// cursor's characters is taken, and only compared.
type Cursor = { at: number; id: string } | null;

function cursorOf(url: URL): Cursor | "invalid" {
  const at = url.searchParams.get("at");
  const id = url.searchParams.get("id");
  if (at === null && id === null) return null;
  if (at === null || id === null || !/^\d{1,15}$/.test(at) || !CURSOR_ID.test(id)) return "invalid";
  return { at: Number(at), id };
}

/// One page of the workspace's items after `cursor`: at most `MADE_PAGE` items and `MADE_PAGE_BYTES` of what they hold (at least
/// one item), and the cursor to read after next, or null at the end.
function page(kv: SyncKvStorage, tenant: string, cursor: Cursor): { items: MadeView[]; next: { at: number; id: string } | null } {
  const all = records(kv, tenant).sort(newestFirst);
  const from = cursor === null ? 0 : all.findIndex((r) => r.createdAt < cursor.at || (r.createdAt === cursor.at && r.id > cursor.id));
  const rest = from < 0 ? [] : all.slice(from);
  const items: MadeView[] = [];
  let bytes = 0;
  let read = 0;
  for (; read < rest.length; read++) {
    const record = rest[read]!;
    if (items.length >= MADE_PAGE) break;
    if (items.length > 0 && bytes + record.bytes > MADE_PAGE_BYTES) break;
    const body = kv.get<MadeBody>(keys.body(tenant, record.id));
    // A record and its body are written and deleted in one transaction, so one without the other is never left by this store;
    // should one be, it is left out rather than shown empty.
    if (!body) continue;
    bytes += record.bytes;
    items.push(view(record, body));
  }
  const last = rest[read - 1];
  return { items, next: read < rest.length && last ? { at: last.createdAt, id: last.id } : null };
}

type SyncAnswer = { status: number; body: unknown };

/// `/made/*` on a TenantObject.
export async function madeTenantRoute(storage: DurableObjectStorage, request: Request, url: URL): Promise<Response> {
  if (request.headers.get("x-made") !== "1") return json({ error: "forbidden" }, 403);
  const route = `${request.method} ${url.pathname}`;
  if (request.method === "GET") {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!isValidTenant(tenant)) return json({ error: "invalid_request" }, 400);
    if (route === "GET /made") {
      const cursor = cursorOf(url);
      if (cursor === "invalid") return json({ error: "invalid_request" }, 400);
      return json(page(storage.kv, tenant, cursor));
    }
    // The export: every item with what it holds, oldest first, and the attempt that made it.
    if (route === "GET /made/export") {
      return json({ made: records(storage.kv, tenant).map((record) =>
        ({ ...record, body: storage.kv.get<MadeBody>(keys.body(tenant, record.id)) ?? null })) });
    }
    if (route === "GET /made/publish/status") {
      const opId = url.searchParams.get("opId") ?? "";
      if (!isPublishOpId(opId)) return json({ error: "invalid_request" }, 400);
      return json(publishStatus(storage.kv, tenant, opId, Date.now()));
    }
    return json({ error: "not_found" }, 404);
  }
  if (request.method !== "POST") return json({ error: "not_found" }, 404);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !isValidTenant(body.tenant)) return json({ error: "invalid_request" }, 400);
  const tenant = body.tenant;
  if (route === "POST /made/keep") return keep(storage, tenant, body);
  if (route === "POST /made/fence" || route === "POST /made/kept") {
    if (typeof body.attemptId !== "string" || !SOURCE_ID.test(body.attemptId)) return json({ error: "invalid_request" }, 400);
    const attemptId = body.attemptId;
    const answer = storage.transactionSync((): SyncAnswer => route === "POST /made/fence"
      ? fence(storage.kv, tenant, attemptId) : kept(storage.kv, tenant, attemptId));
    return json(answer.body, answer.status);
  }
  const owned = [
    "POST /made/rename",
    "POST /made/removal",
    "POST /made/removal/decision",
    "POST /made/remove",
    "POST /made/draft/accept",
    "POST /made/publish/open",
    "POST /made/publish/revise",
    "POST /made/publish/decision",
    "POST /made/publish/execute",
  ];
  if (!owned.includes(route)) return json({ error: "not_found" }, 404);
  if (typeof body.owner !== "string") return json({ error: "invalid_request" }, 400);
  const owner = body.owner;
  const role: Role = body.role === "helper" ? "helper" : "owner";
  const actor = actorOr(body.actor, SYSTEM);
  const answer = storage.transactionSync((): SyncAnswer => {
    const kv = storage.kv;
    if (route.startsWith("POST /made/publish/") && !mayDecide(role, "public_post")) {
      return { status: 403, body: { error: "not_permitted" } };
    }
    // Authority is checked again in the same transaction as the write, so an owner session that unlinking ended a moment ago
    // cannot still rename, delete, accept or publish.
    if (owner !== OWNER_SESSION && (typeof body.ownerSessionHash !== "string" ||
        !shopSessionWorks(kv, tenant, body.ownerSessionHash, Date.now()))) {
      return { status: 403, body: { error: "approval_owner_mismatch" } };
    }
    if (route === "POST /made/draft/accept") {
      return acceptDraft(kv, tenant, body, actor, Date.now());
    }
    if (route === "POST /made/publish/open") {
      return openPublish(kv, tenant, owner, body, Date.now());
    }
    if (route === "POST /made/publish/revise") {
      return revisePublish(kv, tenant, owner, body, Date.now());
    }
    if (route === "POST /made/publish/decision") {
      return decidePublish(kv, tenant, owner, role, body, actor, Date.now());
    }
    if (route === "POST /made/publish/execute") {
      return executePublish(kv, tenant, owner, body, actor, Date.now());
    }
    if (route === "POST /made/removal/decision") {
      if (typeof body.approval !== "string" || typeof body.approve !== "boolean" || !Number.isSafeInteger(body.seenRevision)) {
        return { status: 400, body: { error: "invalid_request" } };
      }
      return madeRemoval.decide(kv, tenant, owner, body.approval, body.seenRevision as number, body.approve, Date.now());
    }
    if (typeof body.id !== "string" || !MADE_ID.test(body.id)) return { status: 400, body: { error: "invalid_request" } };
    const id = body.id;
    if (route === "POST /made/rename") return rename(kv, tenant, id, body.name, body.was, actor);
    if (route === "POST /made/removal") {
      if (typeof body.name !== "string" || typeof body.shopName !== "string") return { status: 400, body: { error: "invalid_request" } };
      const current = kv.get<StoredMade>(keys.record(tenant, id));
      if (!current) return { status: 404, body: { error: "not_found" } };
      if (current.name !== body.name) return { status: 409, body: { error: "made_changed" } };
      return madeRemoval.open(kv, owner, { tenant, shopName: body.shopName, madeId: id, name: current.name }, Date.now());
    }
    if (typeof body.approval !== "string") return { status: 400, body: { error: "invalid_request" } };
    return remove(kv, tenant, id, owner, body.approval, actor);
  });
  return json(answer.body, answer.status);
}

/// Keeps what an attempt made, once: a second keep from the same attempt answers the item the first made, whatever it carries.
/// Refused `too_many` once the workspace keeps `MAX_MADE`, and `too_large` over `MAX_MADE_BYTES`.
function keep(storage: DurableObjectStorage, tenant: string, body: Record<string, unknown>): Response {
  const { member, taskId, attemptId, kind, name } = body;
  if (typeof member !== "string" || !MEMBER.test(member) || typeof taskId !== "string" || !SOURCE_ID.test(taskId) ||
      typeof attemptId !== "string" || !SOURCE_ID.test(attemptId) || !isMadeKind(kind) || !isMadeName(name)) {
    return json({ error: "invalid_request" }, 400);
  }
  const made = madeBodyOf(kind, body.body);
  if (!made) return json({ error: "invalid_body" }, 400);
  const bytes = madeBytes(made);
  if (bytes > MAX_MADE_BYTES) return json({ error: "too_large", max: MAX_MADE_BYTES }, 413);
  const answer = storage.transactionSync((): SyncAnswer => {
    const kv = storage.kv;
    // A keep delivered again, or one the owner's Stop fenced first: answered from the source key, and nothing is written.
    if (kv.get<Source>(keys.source(tenant, attemptId)) !== undefined) return kept(kv, tenant, attemptId);
    if ([...kv.list({ prefix: keys.records(tenant), limit: MAX_MADE })].length >= MAX_MADE) {
      return { status: 409, body: { error: "too_many", max: MAX_MADE } };
    }
    const nowMs = Date.now();
    pruneFences(kv, tenant, nowMs);
    const record: StoredMade = { id: sortableId("made", nowMs, 0), kind, name: name.trim(), member, taskId, attemptId, bytes,
      createdAt: nowMs, updatedAt: nowMs };
    kv.put(keys.record(tenant, record.id), record);
    kv.put(keys.body(tenant, record.id), made);
    kv.put(keys.source(tenant, attemptId), record.id);
    auditPutSync(kv, tenant, { actor: { kind: "worker", attemptId }, action: "made.kept",
      subject: { madeId: record.id, taskId }, outcome: "ok" }, "made.kept");
    return { status: 200, body: { item: view(record, made), again: false } };
  });
  return json(answer.body, answer.status);
}

/// What the attempt's keep did, read inside the caller's transaction: its item (`again: true`), or `item: null` once the owner
/// deleted it, which stays deleted; 409 `stopped_before_kept` when the owner's Stop fenced the attempt first; 404 `not_kept`
/// when neither happened.
function kept(kv: SyncKvStorage, tenant: string, attemptId: string): SyncAnswer {
  const source = kv.get<Source>(keys.source(tenant, attemptId));
  if (source === undefined) return { status: 404, body: { error: "not_kept" } };
  if (typeof source !== "string") return { status: 409, body: { error: "stopped_before_kept" } };
  const record = kv.get<StoredMade>(keys.record(tenant, source));
  const body = record ? kv.get<MadeBody>(keys.body(tenant, source)) : undefined;
  if (!record || !body) return { status: 200, body: { item: null, again: true } };
  return { status: 200, body: { item: view(record, body), again: true } };
}

/// The owner's Stop, before it ends the attempt: `{ fenced: true }` when no keep of the attempt has landed, after which none
/// will (a fence already there answers the same, so a Stop pressed again or retried after a lost answer changes nothing), or
/// `{ fenced: false, madeId }` when its keep landed first, which stands. One small key (and its index entry) per stopped attempt
/// that kept nothing, pruned after `KEEP_FENCE_KEEP_MS` and held at most `MAX_FENCES` at once.
function fence(kv: SyncKvStorage, tenant: string, attemptId: string): SyncAnswer {
  const source = kv.get<Source>(keys.source(tenant, attemptId));
  if (typeof source === "string") return { status: 200, body: { fenced: false, madeId: source } };
  if (source !== undefined) return { status: 200, body: { fenced: true } };
  const stoppedAt = Date.now();
  pruneFences(kv, tenant, stoppedAt);
  kv.put(keys.source(tenant, attemptId), { stoppedAt } satisfies Source);
  const written = keys.fence(tenant, stoppedAt, attemptId);
  kv.put(written, true);
  // Over the cap the oldest goes, fence or not within its retention, but never the one just written: with a clock that has not
  // moved its key can sort first (same time, smaller attempt id), and dropping it would answer `fenced` for a fence that is gone.
  const held = [...kv.list({ prefix: keys.fences(tenant), limit: MAX_FENCES + 1 })].map(([key]) => key);
  if (held.length > MAX_FENCES) dropFence(kv, tenant, held.find((key) => key !== written)!);
  return { status: 200, body: { fenced: true } };
}

/// Deletes a fence and its index entry, given the index key. The source key goes only while it still holds that very fence, so a
/// kept item's source key, or a fence written again, is never touched.
function dropFence(kv: SyncKvStorage, tenant: string, indexKey: string): void {
  const rest = indexKey.slice(keys.fences(tenant).length);
  const stoppedAt = Number(rest.slice(0, FENCE_TIME_DIGITS));
  const attemptId = rest.slice(FENCE_TIME_DIGITS + 1);
  const source = kv.get<Source>(keys.source(tenant, attemptId));
  if (source !== undefined && typeof source !== "string" && source.stoppedAt === stoppedAt) kv.delete(keys.source(tenant, attemptId));
  kv.delete(indexKey);
}

/// Prunes up to `MAX_FENCE_PRUNE` fences older than `KEEP_FENCE_KEEP_MS`, oldest first, inside the caller's transaction. The index
/// is ordered by time, so it stops at the first fence still inside its retention.
function pruneFences(kv: SyncKvStorage, tenant: string, now: number): void {
  const prefix = keys.fences(tenant);
  for (const [key] of [...kv.list({ prefix, limit: MAX_FENCE_PRUNE })]) {
    if (Number(key.slice(prefix.length, prefix.length + FENCE_TIME_DIGITS)) > now - KEEP_FENCE_KEEP_MS) break;
    dropFence(kv, tenant, key);
  }
}

/// Renames an item to `name`, only while its name is still `was`, the name the person saw. A name the same as now changes
/// nothing and writes nothing.
function rename(kv: SyncKvStorage, tenant: string, id: string, name: unknown, was: unknown,
  actor: AuditActor | undefined): SyncAnswer {
  if (!isMadeName(name) || typeof was !== "string") return { status: 400, body: { error: "invalid_name" } };
  const record = kv.get<StoredMade>(keys.record(tenant, id));
  if (!record) return { status: 404, body: { error: "not_found" } };
  const next = name.trim();
  if (record.name === next) return { status: 200, body: { id, name: next, updatedAt: record.updatedAt } };
  if (record.name !== was) return { status: 409, body: { error: "made_changed" } };
  const updatedAt = Date.now();
  kv.put(keys.record(tenant, id), { ...record, name: next, updatedAt } satisfies StoredMade);
  auditPutSync(kv, tenant, actor ? { actor, action: "made.renamed", subject: { madeId: id }, outcome: "ok" } : null, "made.renamed");
  return { status: 200, body: { id, name: next, updatedAt } };
}

/// Consumes a matching yes with the record, its body and the audit entry, inside the caller's transaction. The attempt's source
/// key stays, so a late second keep from the same attempt never brings the item back.
function remove(kv: SyncKvStorage, tenant: string, id: string, owner: string, approval: string,
  actor: AuditActor | undefined): SyncAnswer {
  const now = Date.now();
  const permission = madeRemoval.permission(kv, tenant, owner, id, approval, now);
  if (!permission.ok) return permission.answer;
  const record = kv.get<StoredMade>(keys.record(tenant, id));
  if (!record) return { status: 404, body: { error: "not_found" } };
  if (permission.detail.name !== record.name) return { status: 409, body: { error: "made_changed" } };
  kv.put(madeRemoval.key(tenant, approval), madeRemoval.consumed(permission.stored, now));
  // The owner may have opened more than one ask for this item: each holds the name, and only the consumed one was blanked.
  // The others keep their decisions and replay markers and lose the words, so the deleted name does not outlive the item.
  madeRemoval.forgetWords(kv, tenant, id);
  kv.delete(keys.record(tenant, id));
  kv.delete(keys.body(tenant, id));
  auditPutSync(kv, tenant, actor ? { actor, action: "made.removed", subject: { madeId: id }, outcome: "ok" } : null, "made.removed");
  return { status: 200, body: { id } };
}

/// Revises every non-expired pending `public_post` approval for `madeId` whose bound content differs, so no sibling tab
/// can settle an older revision after the private draft changed.
function revisePendingPublishesForMade(
  kv: SyncKvStorage,
  tenant: string,
  madeId: string,
  text: string,
  imageVersion: string,
  draftRevision: number,
  now: number,
  excludeApproval?: string,
): { id: string; revision: number } | undefined {
  let revisedApproval: { id: string; revision: number } | undefined;
  for (const [storageKey, stored] of kv.list<StoredPublishAsk>({ prefix: keys.publishes(tenant) })) {
    if (excludeApproval && stored.record.request.id === excludeApproval) continue;
    const detail = stored.record.request.detail as PublishAskDetail | undefined;
    if (!detail || detail.madeId !== madeId || stored.record.status !== "pending") continue;
    if (stored.record.request.expiresAt !== undefined && now >= stored.record.request.expiresAt) continue;
    if (detail.text === text && detail.imageVersion === imageVersion && detail.draftRevision === draftRevision) continue;
    const nextDetail: PublishAskDetail = { ...detail, text, imageVersion, draftRevision };
    const { result, next } = reviseTransition(stored.record, {
      options: stored.record.request.options,
      detail: nextDetail,
      ...(stored.record.request.expiresAt !== undefined ? { expiresAt: stored.record.request.expiresAt } : {}),
    });
    if (result.ok && next) {
      kv.put(storageKey, { ...stored, record: next } satisfies StoredPublishAsk);
      revisedApproval = { id: next.request.id, revision: next.request.revision };
    }
  }
  return revisedApproval;
}

/// Saves or accepts a private promotional draft locally (UX B03, #1154). Triggers zero public dispatch and zero publish
/// approval; if any open `public_post` approval exists for the same item and the copy or image changed, revises it via
/// `reviseTransition` so stale tabs holding the previous revision fail closed with 409 `changed`.
function acceptDraft(kv: SyncKvStorage, tenant: string, body: Record<string, unknown>, actor: AuditActor | undefined,
  now: number): SyncAnswer {
  const { id, text, imageVersion, draftRevision } = body;
  if (typeof id !== "string" || !CURSOR_ID.test(id) || !isPromoText(text) || !isImageVersion(imageVersion) ||
      !Number.isSafeInteger(draftRevision) || Number(draftRevision) < 1) {
    return { status: 400, body: { error: "invalid_request" } };
  }
  const existing = kv.get<StoredPromoDraft>(keys.draft(tenant, id));
  const revNum = Number(draftRevision);
  if (existing && (revNum < existing.draftRevision ||
      (revNum === existing.draftRevision && (existing.text !== text || existing.imageVersion !== imageVersion)))) {
    return { status: 409, body: { error: "changed", currentDraftRevision: existing.draftRevision } };
  }
  const changed = !existing || existing.text !== text || existing.imageVersion !== imageVersion || existing.draftRevision !== revNum;
  const nextDraft: StoredPromoDraft = {
    id,
    text,
    imageVersion,
    draftRevision: revNum,
    acceptedAt: now,
    updatedAt: now,
  };
  kv.put(keys.draft(tenant, id), nextDraft);
  const revisedApproval = changed ? revisePendingPublishesForMade(kv, tenant, id, text, imageVersion, revNum, now) : undefined;
  auditPutSync(kv, tenant, actor ? { actor, action: "made.kept", subject: { madeId: id }, outcome: "ok" } : null, "made.kept");
  return { status: 200, body: { id, draftRevision: revNum, acceptedAt: now, dispatchCount: 0, ...(revisedApproval ? { revisedApproval } : {}) } };
}

/// Opens a separate owner-only `public_post` approval naming exact channel, audience, text and image version. Opening
/// triggers zero public dispatch and grants no standing permission.
function openPublish(kv: SyncKvStorage, tenant: string, owner: string, body: Record<string, unknown>, now: number): SyncAnswer {
  const { id, text, channel, audience, imageVersion, draftRevision, shopName } = body;
  if (typeof id !== "string" || !CURSOR_ID.test(id) || !isPromoText(text) || !isPromoChannel(channel) ||
      !isPromoAudience(audience) || !isImageVersion(imageVersion) || !Number.isSafeInteger(draftRevision) ||
      Number(draftRevision) < 1 || typeof shopName !== "string") {
    return { status: 400, body: { error: "invalid_request" } };
  }
  const revNum = Number(draftRevision);
  const existing = kv.get<StoredPromoDraft>(keys.draft(tenant, id));
  if (existing && (existing.draftRevision !== revNum || existing.text !== text || existing.imageVersion !== imageVersion)) {
    return { status: 409, body: { error: "made_changed", currentDraftRevision: existing.draftRevision } };
  }
  const approvalId = crypto.randomUUID();
  const detail: PublishAskDetail = {
    action: "made.publish",
    tenant,
    shopName,
    madeId: id,
    text,
    channel,
    audience,
    imageVersion,
    draftRevision: revNum,
  };
  const { result, next } = openTransition(kv.get<StoredPublishAsk>(keys.publish(tenant, approvalId))?.record, {
    id: approvalId,
    kind: "public_post",
    detail,
    expiresAt: now + PUBLISH_TTL_MS,
    options: [
      { id: "publish", label: "Publish", effect: "approve" },
      { id: "cancel", label: "Cancel", effect: "decline" },
    ],
  }, now);
  if (!result.ok || !next) return { status: 500, body: { error: "made_unavailable" } };
  kv.put(keys.publish(tenant, approvalId), { owner, record: next } satisfies StoredPublishAsk);
  return { status: 200, body: { request: result.request } };
}

/// Revises an open `public_post` approval after the private draft changed, bumping its approval-core revision so any
/// older tab attempting to confirm the previous revision fails closed with 409 `changed`.
function revisePublish(kv: SyncKvStorage, tenant: string, owner: string, body: Record<string, unknown>, now: number): SyncAnswer {
  const { approval, text, imageVersion, draftRevision } = body;
  if (typeof approval !== "string" || !isPromoText(text) || !isImageVersion(imageVersion) ||
      !Number.isSafeInteger(draftRevision) || Number(draftRevision) < 1) {
    return { status: 400, body: { error: "invalid_request" } };
  }
  const storageKey = keys.publish(tenant, approval);
  const stored = kv.get<StoredPublishAsk>(storageKey);
  if (!stored) return { status: 404, body: { error: "approval_not_found" } };
  if (stored.owner !== owner) return { status: 403, body: { error: "approval_owner_mismatch" } };
  const detail = stored.record.request.detail as PublishAskDetail | undefined;
  if (stored.record.request.kind !== "public_post" || detail?.action !== "made.publish" || detail.tenant !== tenant) {
    return { status: 409, body: { error: "approval_mismatch" } };
  }
  // Fail closed on expired approvals before revising or overwriting the stored private draft.
  if (stored.record.request.expiresAt !== undefined && now >= stored.record.request.expiresAt) {
    return { status: 410, body: { error: "approval_expired" } };
  }
  const revNum = Number(draftRevision);
  if (revNum < detail.draftRevision ||
      (revNum === detail.draftRevision && (detail.text !== text || detail.imageVersion !== imageVersion))) {
    return { status: 409, body: { error: "changed", currentRevision: stored.record.request.revision } };
  }
  // Reject stale or conflicting edits against the latest accepted private draft before revising approvals or overwriting it.
  const existingDraft = kv.get<StoredPromoDraft>(keys.draft(tenant, detail.madeId));
  if (existingDraft && (revNum < existingDraft.draftRevision ||
      (revNum === existingDraft.draftRevision && (existingDraft.text !== text || existingDraft.imageVersion !== imageVersion)))) {
    return { status: 409, body: { error: "changed", currentRevision: stored.record.request.revision } };
  }
  const nextDetail: PublishAskDetail = { ...detail, text, imageVersion, draftRevision: revNum };
  const { result, next } = reviseTransition(stored.record, {
    options: stored.record.request.options,
    detail: nextDetail,
    ...(stored.record.request.expiresAt !== undefined ? { expiresAt: stored.record.request.expiresAt } : {}),
  });
  if (!result.ok || !next) {
    const status = result.ok ? 500 : 409;
    return { status, body: { error: result.ok ? "made_unavailable" : result.refused } };
  }
  kv.put(storageKey, { ...stored, record: next } satisfies StoredPublishAsk);
  kv.put(keys.draft(tenant, detail.madeId), {
    id: detail.madeId,
    text,
    imageVersion,
    draftRevision: revNum,
    acceptedAt: kv.get<StoredPromoDraft>(keys.draft(tenant, detail.madeId))?.acceptedAt ?? now,
    updatedAt: now,
  } satisfies StoredPromoDraft);
  // Also revise any sibling pending publish approvals for the same item so no older tab can settle stale content.
  revisePendingPublishesForMade(kv, tenant, detail.madeId, text, imageVersion, revNum, now, approval);
  return { status: 200, body: { request: result.request } };
}

/// Settles an open `public_post` approval once via approval-core's `decideTransition`. Enforces `mayDecide(role, "public_post")`
/// and exact `seenRevision`. Approving binds a single-use `opId` for execution and reconciliation; declining leaves the
/// private draft intact with zero public dispatch.
function decidePublish(kv: SyncKvStorage, tenant: string, owner: string, role: Role, body: Record<string, unknown>,
  actor: AuditActor | undefined, now: number): SyncAnswer {
  const { approval, seenRevision, approve } = body;
  if (typeof approval !== "string" || typeof approve !== "boolean" || !Number.isSafeInteger(seenRevision) || Number(seenRevision) < 1) {
    return { status: 400, body: { error: "invalid_request" } };
  }
  const storageKey = keys.publish(tenant, approval);
  const stored = kv.get<StoredPublishAsk>(storageKey);
  if (!stored) return { status: 404, body: { error: "approval_not_found" } };
  if (stored.owner !== owner) return { status: 403, body: { error: "approval_owner_mismatch" } };
  const detail = stored.record.request.detail as PublishAskDetail | undefined;
  if (stored.record.request.kind !== "public_post" || detail?.action !== "made.publish" || detail.tenant !== tenant) {
    return { status: 409, body: { error: "approval_mismatch" } };
  }
  if (approve && stored.record.status === "pending") {
    // Fail closed if the private draft diverged from what this approval names, before settling or minting an opId.
    const currentDraft = kv.get<StoredPromoDraft>(keys.draft(tenant, detail.madeId));
    if (currentDraft && (currentDraft.draftRevision !== detail.draftRevision || currentDraft.text !== detail.text ||
        currentDraft.imageVersion !== detail.imageVersion)) {
      return { status: 409, body: { error: "changed", currentRevision: stored.record.request.revision, currentDraftRevision: currentDraft.draftRevision } };
    }
  }
  const { result, next } = decideTransition(stored.record, {
    requestId: approval,
    optionId: approve ? "publish" : "cancel",
    seenRevision: Number(seenRevision),
    decidedBy: owner,
    role,
  }, { running: {}, now });
  if (!result.ok) {
    if (result.refused === "already_decided") {
      return { status: 409, body: { error: "already_decided", decision: result.decision, ...(stored.opId ? { opId: stored.opId } : {}) } };
    }
    if (result.refused === "changed") {
      return { status: 409, body: { error: "changed", currentRevision: result.currentRevision } };
    }
    if (result.refused === "not_permitted") return { status: 403, body: { error: "not_permitted" } };
    if (result.refused === "expired") return { status: 410, body: { error: "approval_expired" } };
    return { status: 409, body: { error: result.refused } };
  }
  if (!next) return { status: 500, body: { error: "made_unavailable" } };
  const opId = approve ? `pubop-${crypto.randomUUID()}` : undefined;
  kv.put(storageKey, { ...stored, record: next, ...(opId ? { opId } : {}) } satisfies StoredPublishAsk);
  if (opId) kv.put(keys.publishOp(tenant, opId), approval);
  auditPutSync(kv, tenant, actor ? {
    actor,
    action: "approval.decided",
    subject: { madeId: detail.madeId, requestId: approval },
    outcome: approve ? "approved" : "declined",
  } : null, "approval.decided");
  return { status: 200, body: { decision: result.decision, ...(opId ? { opId } : {}) } };
}

/// Executes a settled, owner-approved `public_post` once (simulated dispatch; never sends outbound provider traffic or
/// grants standing permission). Retrying with the same `opId` reconciles idempotently with `again: true` and dispatchCount 1.
function executePublish(kv: SyncKvStorage, tenant: string, owner: string, body: Record<string, unknown>,
  actor: AuditActor | undefined, now: number): SyncAnswer {
  const { id, approval, seenRevision, opId } = body;
  if (typeof id !== "string" || !CURSOR_ID.test(id) || typeof approval !== "string" ||
      !Number.isSafeInteger(seenRevision) || Number(seenRevision) < 1 || !isPublishOpId(opId)) {
    return { status: 400, body: { error: "invalid_request" } };
  }
  const storageKey = keys.publish(tenant, approval);
  const stored = kv.get<StoredPublishAsk>(storageKey);
  if (!stored) return { status: 404, body: { error: "approval_not_found" } };
  if (stored.owner !== owner) return { status: 403, body: { error: "approval_owner_mismatch" } };
  const { record } = stored;
  const detail = record.request.detail as PublishAskDetail | undefined;
  if (record.request.id !== approval || record.request.kind !== "public_post" || detail?.action !== "made.publish" ||
      detail.tenant !== tenant || detail.madeId !== id) {
    return { status: 409, body: { error: "approval_mismatch" } };
  }
  if (stored.execution && stored.execution.opId === opId && stored.execution.revision === Number(seenRevision)) {
    return { status: 200, body: { ...stored.execution, again: true } };
  }
  if (stored.consumedAt !== undefined) return { status: 409, body: { error: "approval_consumed" } };
  if (record.request.expiresAt === undefined || now >= record.request.expiresAt) return { status: 410, body: { error: "approval_expired" } };
  if (record.status !== "decided") return { status: 409, body: { error: "approval_required" } };
  if (record.decision.role !== "owner" || record.decision.decidedBy !== owner || stored.opId !== opId) {
    return { status: 409, body: { error: "approval_mismatch" } };
  }
  if (record.request.revision !== Number(seenRevision) || record.decision.seenRevision !== Number(seenRevision)) {
    return { status: 409, body: { error: "changed", currentRevision: record.request.revision } };
  }
  if (record.request.options.find((option) => option.id === record.decision.optionId)?.effect !== "approve") {
    return { status: 409, body: { error: "approval_declined" } };
  }
  // Fail closed if the private draft changed after the publish approval was decided.
  const currentDraft = kv.get<StoredPromoDraft>(keys.draft(tenant, id));
  if (currentDraft && (currentDraft.draftRevision !== detail.draftRevision || currentDraft.text !== detail.text ||
      currentDraft.imageVersion !== detail.imageVersion)) {
    return { status: 409, body: { error: "changed", currentDraftRevision: currentDraft.draftRevision } };
  }
  const execution: PublishExecution = {
    opId,
    approval,
    madeId: id,
    revision: Number(seenRevision),
    draftRevision: detail.draftRevision,
    channel: detail.channel,
    audience: detail.audience,
    imageVersion: detail.imageVersion,
    status: "published_simulated",
    publishedAt: now,
    dispatchCount: 1,
    standingGrant: false,
  };
  kv.put(storageKey, { ...stored, consumedAt: now, execution } satisfies StoredPublishAsk);
  auditPutSync(kv, tenant, actor ? {
    actor,
    action: "dispatch.settled",
    subject: { madeId: id, requestId: approval, actionId: opId },
    outcome: "ok",
  } : null, "dispatch.settled");
  return { status: 200, body: { ...execution, again: false } };
}

/// Read-only status lookup by `opId` for reconciling an uncertain publish outcome without re-dispatching.
function publishStatus(kv: SyncKvStorage, tenant: string, opId: string, now: number): Record<string, unknown> {
  const approval = kv.get<string>(keys.publishOp(tenant, opId));
  if (!approval) return { opId, status: "not_found", dispatchCount: 0, publishedAt: null };
  const stored = kv.get<StoredPublishAsk>(keys.publish(tenant, approval));
  if (!stored) return { opId, status: "not_found", dispatchCount: 0, publishedAt: null };
  const detail = stored.record.request.detail as PublishAskDetail;
  if (stored.execution) {
    return {
      opId,
      approval,
      madeId: detail.madeId,
      revision: stored.execution.revision,
      draftRevision: stored.execution.draftRevision,
      channel: stored.execution.channel,
      audience: stored.execution.audience,
      imageVersion: stored.execution.imageVersion,
      status: stored.execution.status,
      publishedAt: stored.execution.publishedAt,
      dispatchCount: stored.execution.dispatchCount,
      standingGrant: false,
    };
  }
  const rec = stored.record;
  const expired = rec.request.expiresAt !== undefined && now >= rec.request.expiresAt;
  const status = rec.status === "decided"
    ? (rec.request.options.find((o) => o.id === rec.decision.optionId)?.effect === "approve" ? (expired ? "expired" : "pending") : "declined")
    : (expired ? "expired" : "pending");
  return {
    opId,
    approval,
    madeId: detail.madeId,
    revision: stored.record.request.revision,
    draftRevision: detail.draftRevision,
    channel: detail.channel,
    audience: detail.audience,
    imageVersion: detail.imageVersion,
    status,
    publishedAt: null,
    dispatchCount: 0,
    standingGrant: false,
  };
}

/// Part of the TenantObject's tenant wipe: every record, body, source, removal ask, private draft and publish ask of the workspace.
export async function wipeMadeTenant(storage: DurableObjectStorage, tenant: string): Promise<void> {
  const doomed: string[] = [];
  for (const prefix of [
    keys.records(tenant),
    `made-body:${enc(tenant)}:`,
    keys.sources(tenant),
    `made-removal:${enc(tenant)}:`,
    keys.fences(tenant),
    keys.drafts(tenant),
    keys.publishes(tenant),
    keys.publishOps(tenant),
  ]) {
    for await (const keyPage of keyPages(storage, prefix)) doomed.push(...keyPage);
  }
  // Durable Object storage takes at most 128 keys per delete call.
  for (let i = 0; i < doomed.length; i += 128) await storage.delete(doomed.slice(i, i + 128));
}
