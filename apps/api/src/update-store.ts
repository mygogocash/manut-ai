/// Manut's update feed (item 333a; docs/pilot-api.md, "Manut's updates"; the design canvas's Manut page, step 4): short
/// posts from the team about what already happened at the shop, kept in the shop's TenantObject (`t:${tenant}`) beside
/// its other records, so the tenant export reads them and every tenant wipe removes them.
///
/// A post is derived, never a record of its own. Each one is written where the event it describes is already recorded (a
/// routine's run, a job's end, a night reply the owner's allowance approved, a helper's sign-in, the month's crossing of
/// 80% of its AI budget), after that record, so the event's own record stays the truth and the post only points at it.
/// That is why the store keeps only the newest MAX_POSTS: dropping the oldest loses nothing the shop has not kept
/// elsewhere, and the feed never grows.
///
/// What a post holds. `{ id, kind, member, at, opens, params }`: which fixed sentence it is (`kind`, one per kind in the
/// app's dictionaries, so no model is called and nothing is spent to write one), the member it is from, when, what a
/// click opens, and `params`, which hold only counts, ids, codes and times. Never a customer's name, a message's words, a
/// routine's name or anything else a person typed: `checkParams` refuses any other value, so a producer that tried could
/// not write one. The one exception is Manut's daily summary (item 333b, daily-summary.ts), off by default: a `summary` post
/// carries the model's `text`, masked and capped here, and every other kind is refused with one.
///
/// Who sees which post. `AUDIENCE` says, per kind, whether a helper may see it and under which of the owner's switches
/// (`callerSees`, people.ts): a job's end to a helper the owner lets see chats, as `GET /v1/tasks` is; the budget to a
/// helper the owner lets see sales, as `GET /v1/budget` is; everything else (routines, a helper's new device, a long
/// pause) to the owner alone, as their own routes are.
///
/// Once, and counted. A post may carry a `once` key (the budget's month, the pause it reminds of): a key the shop has
/// posted before is never posted again, even after its post has fallen off the end. A post may instead carry a `merge`
/// key (a night's replies under one routine's allowance): the post with that key is counted up rather than posted again,
/// so one night is one line however many replies went out.
///
/// Fail-safe. A post is never part of its event: `postSync` catches every error, and a producer in another object posts
/// with `postUpdate`, which answers false rather than throws. A post that cannot be written leaves the event as it was.
///
/// Only the Worker and the shop's own objects reach these paths, and a post also needs the `x-updates` header, the same
/// defence in depth as `x-memory` and `x-people`.

// The app's one masker, which a summary's words pass through before they are kept (item 333b).
import { maskSecrets } from "@manut/mask-secrets";
import { readJsonBody } from "./body";
import { isValidTenant } from "./companies";
import { sortableId } from "./storage-ids";
import { tenantCall, type TenantDataEnv } from "./tenant-data";

/// The most posts a shop keeps: the newest.
export const MAX_POSTS = 200;
/// The most once-keys a shop remembers: one a month for the budget and one for each long pause, so this is years of them.
const MAX_ONCE = 100;
/// A page of the feed: the default and the most.
export const PAGE_DEFAULT = 50;
export const PAGE_MAX = 100;
const MAX_BODY_BYTES = 8 * 1024;

/// Every kind of post, each one fixed sentence in the app's dictionaries (`upd.kind.<kind>`).
export const UPDATE_KINDS = [
  "job.done",
  "job.failed",
  "routine.done",
  "routine.failed",
  "night.replied",
  "team.paused_long",
  "device.new",
  "budget.near",
  // The daily summary Manut writes with the model when the owner turns it on (item 333b, daily-summary.ts): the one kind
  // with words of its own (`text`), and the fixed line said instead when the AI budget was the reason there is none.
  "summary",
  "summary.skipped",
] as const;
type UpdateKind = (typeof UPDATE_KINDS)[number];

/// The longest a summary's text may be, in characters (code points). The call's own output cap keeps it far shorter; this
/// is the store's limit whatever a producer hands in.
export const MAX_SUMMARY_CHARS = 600;

/// Who a post is from: one of the team, or Manut, the lead, for what is the shop's own (a pause, a device, the budget).
export const UPDATE_MEMBERS = ["manut", "nam", "pim", "ton"] as const;
type UpdateMember = (typeof UPDATE_MEMBERS)[number];

/// What a click on a post opens: a job's page, a routine, or one of the app's own pages.
export type UpdateOpens = { task: string } | { routine: string } | { page: "people" | "team" | "budget" };
/// Counts, ids, codes and times only.
type UpdateParams = Record<string, string | number>;

/// `text` is a summary's alone (`summary`): the model's words, masked by the app's one masker and capped at MAX_SUMMARY_CHARS.
/// Every other kind is refused with it, so a fixed-sentence post still cannot carry words.
export type UpdatePost = { id: string; kind: UpdateKind; member: UpdateMember; at: string; opens: UpdateOpens;
  params: UpdateParams; text?: string };
/// A post as it is kept: with the key that merges or the key it was posted once under, which no read shows.
type KeptPost = UpdatePost & { merge?: string; once?: string };

/// What a producer hands in. `at` is when the event happened (ms); the store mints the id.
export type UpdateDraft = { kind: UpdateKind; member: UpdateMember; at: number; opens: UpdateOpens; params?: UpdateParams;
  merge?: string; once?: string; text?: string };

/// Whom each kind is for: the owner always; a helper only with the owner's switch named here, and never with null.
export const AUDIENCE: Readonly<Record<UpdateKind, "chats" | "sales" | null>> = {
  "job.done": "chats",
  "job.failed": "chats",
  "routine.done": null,
  "routine.failed": null,
  "night.replied": "chats",
  "team.paused_long": null,
  "device.new": null,
  "budget.near": "sales",
  // A day's summary is told from every kind, the owner's own among them, so it is the owner's alone.
  summary: null,
  "summary.skipped": null,
};

/// The params each kind may carry, by name, and what each must be. Anything else is refused, which is how no post can carry
/// words: there is no field for them.
const ID = /^[A-Za-z0-9._:-]{1,128}$/;
const CODE = /^[a-z][a-z0-9_]{0,63}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
type ParamRule = "id" | "code" | "count" | "percent" | "month" | "day" | "time";
const PARAMS: Readonly<Record<UpdateKind, Readonly<Record<string, ParamRule>>>> = {
  "job.done": { taskId: "id" },
  "job.failed": { taskId: "id", reason: "code" },
  "routine.done": { routineId: "id", taskId: "id" },
  "routine.failed": { routineId: "id", taskId: "id", reason: "code" },
  "night.replied": { routineId: "id", count: "count", waiting: "count", failed: "count" },
  "team.paused_long": { since: "time", hours: "count" },
  "device.new": { helperId: "id", sessionId: "id" },
  "budget.near": { percent: "percent", month: "month" },
  summary: { day: "day" },
  "summary.skipped": { reason: "code", month: "month" },
};

const enc = encodeURIComponent;
const keys = {
  posts: (tenant: string) => `updates:${enc(tenant)}`,
  once: (tenant: string) => `updates-once:${enc(tenant)}`,
};

function json(data: unknown, status = 200): Response {
  // A shop's own news: no browser or proxy keeps a copy.
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function paramFits(rule: ParamRule, value: unknown): boolean {
  switch (rule) {
    case "id":
      return typeof value === "string" && ID.test(value);
    case "code":
      return typeof value === "string" && CODE.test(value);
    case "count":
      return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
    case "percent":
      return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 100;
    case "month":
      return typeof value === "string" && MONTH.test(value);
    case "day":
      return typeof value === "string" && DAY.test(value);
    case "time":
      return typeof value === "string" && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value;
  }
}

/// Whether `params` holds only what `kind` may carry, each value its own shape.
function checkParams(kind: UpdateKind, params: unknown): params is UpdateParams {
  if (!isRecord(params)) return false;
  const rules = PARAMS[kind];
  return Object.entries(params).every(([name, value]) => {
    const rule = rules[name];
    return rule !== undefined && paramFits(rule, value);
  });
}

function isOpens(value: unknown): value is UpdateOpens {
  if (!isRecord(value) || Object.keys(value).length !== 1) return false;
  if ("task" in value) return typeof value.task === "string" && ID.test(value.task);
  if ("routine" in value) return typeof value.routine === "string" && ID.test(value.routine);
  return value.page === "people" || value.page === "team" || value.page === "budget";
}

const isKind = (value: unknown): value is UpdateKind => (UPDATE_KINDS as readonly unknown[]).includes(value);
const isMember = (value: unknown): value is UpdateMember => (UPDATE_MEMBERS as readonly unknown[]).includes(value);
const isKey = (value: unknown): value is string => typeof value === "string" && ID.test(value);

/// A draft as a producer or the Worker hands it in, checked whole; null for anything else.
export function draftOf(value: unknown): UpdateDraft | null {
  if (!isRecord(value)) return null;
  const allowed = new Set(["kind", "member", "at", "opens", "params", "merge", "once", "text"]);
  if (Object.keys(value).some((name) => !allowed.has(name))) return null;
  const { kind, member, at, opens, params, merge, once, text } = value;
  if (!isKind(kind) || !isMember(member) || !isTime(at) || !isOpens(opens)) return null;
  if (params !== undefined && !checkParams(kind, params)) return null;
  if ((merge !== undefined && !isKey(merge)) || (once !== undefined && !isKey(once))) return null;
  if (merge !== undefined && once !== undefined) return null;
  if (!textFits(kind, text)) return null;
  return { kind, member, at, opens, ...(params !== undefined ? { params: params as UpdateParams } : {}),
    ...(merge !== undefined ? { merge } : {}), ...(once !== undefined ? { once } : {}),
    ...(typeof text === "string" ? { text } : {}) };
}

/// Whether `text` is what `kind` may carry: a summary's words (something in them, at most MAX_SUMMARY_CHARS), and nothing at
/// all for every other kind.
function textFits(kind: UpdateKind, text: unknown): boolean {
  if (kind !== "summary") return text === undefined;
  return typeof text === "string" && text.trim() !== "" && [...text].length <= MAX_SUMMARY_CHARS;
}

/// A summary's words as they are kept: masked by the app's one masker and cut back to MAX_SUMMARY_CHARS, since a mask can be
/// longer than what it hides. The producer masks them too; this is the store's own guard whatever it is handed.
export function keptSummaryText(text: string): string {
  return [...maskSecrets(text.trim())].slice(0, MAX_SUMMARY_CHARS).join("").trim();
}

function readPosts(kv: SyncKvStorage, tenant: string): KeptPost[] {
  return kv.get<KeptPost[]>(keys.posts(tenant)) ?? [];
}

const view = ({ merge: _merge, once: _once, ...post }: KeptPost): UpdatePost => post;

/// Writes one post, merging or skipping as its keys say, and answers whether anything changed. Synchronous, for a producer
/// inside the shop's object to call in the transaction that recorded its event, or after it.
function post(kv: SyncKvStorage, tenant: string, draft: UpdateDraft): boolean {
  if (!checkParams(draft.kind, draft.params ?? {}) || !textFits(draft.kind, draft.text)) return false;
  const text = draft.text === undefined ? undefined : keptSummaryText(draft.text);
  if (text === "") return false;
  const posts = readPosts(kv, tenant);
  const seen = draft.once !== undefined ? (kv.get<string[]>(keys.once(tenant)) ?? []) : [];
  if (draft.once !== undefined && seen.includes(draft.once)) return false;
  const at = new Date(draft.at).toISOString();
  let next: KeptPost;
  const index = draft.merge !== undefined ? posts.findIndex((kept) => kept.merge === draft.merge && kept.kind === draft.kind) : -1;
  if (index >= 0) {
    const kept = posts[index]!;
    const hasNamedCount = (p: UpdateParams | undefined) =>
      typeof p?.count === "number" || typeof p?.waiting === "number" || typeof p?.failed === "number";
    const count = (typeof kept.params.count === "number" ? kept.params.count : hasNamedCount(kept.params) ? 0 : 1) +
      (typeof draft.params?.count === "number" ? draft.params.count : hasNamedCount(draft.params) ? 0 : 1);
    const waiting = (typeof kept.params.waiting === "number" ? kept.params.waiting : 0) +
      (typeof draft.params?.waiting === "number" ? draft.params.waiting : 0);
    const failed = (typeof kept.params.failed === "number" ? kept.params.failed : 0) +
      (typeof draft.params?.failed === "number" ? draft.params.failed : 0);
    const mergedParams: UpdateParams = {
      ...kept.params,
      count,
      ...(waiting > 0 ? { waiting } : {}),
      ...(failed > 0 ? { failed } : {}),
    };
    if (waiting === 0) delete mergedParams.waiting;
    if (failed === 0) delete mergedParams.failed;
    // The counted post takes the later of its two times and is placed again by it below, so the feed stays in time order
    // even when a reply is recorded after a newer post of another kind.
    posts.splice(index, 1);
    next = { ...kept, at: kept.at > at ? kept.at : at, params: mergedParams };
  } else {
    const initialParams: UpdateParams = { ...draft.params };
    if (draft.kind === "night.replied") {
      if (initialParams.waiting === 0) delete initialParams.waiting;
      if (initialParams.failed === 0) delete initialParams.failed;
    }
    next = { id: sortableId("upd", draft.at, 0), kind: draft.kind, member: draft.member, at,
      opens: draft.opens, params: initialParams, ...(text !== undefined ? { text } : {}), ...(draft.merge !== undefined ? { merge: draft.merge } : {}),
      ...(draft.once !== undefined ? { once: draft.once } : {}) };
  }
  // Newest last, by when the event happened, so a post written late still sits where it belongs.
  let place = posts.length;
  while (place > 0 && posts[place - 1]!.at > next.at) place -= 1;
  posts.splice(place, 0, next);
  kv.put(keys.posts(tenant), posts.slice(-MAX_POSTS));
  // The once key is kept only after its post is: a post that could not be written (a record it could not read) is tried
  // again at the next chance rather than lost for good, as `postSync` swallows the error inside its caller's transaction.
  if (draft.once !== undefined) kv.put(keys.once(tenant), [...seen, draft.once].slice(-MAX_ONCE));
  return true;
}

/// The shops whose feed has a post its sockets have not been pinged for. The TenantObject takes them after each request it
/// answers (`takeUnheard`) and pings its feed, so a producer deep in another store (the model meter's crossing) needs no way
/// to the feed of its own. An isolate may hold more than one shop's object, so the mark is kept by the object's own storage,
/// which is one object's alone: a request in one shop never takes another shop's ping.
const unheard = new WeakSet<SyncKvStorage>();

/// Whether a post was written into this object's storage since its last take, and forgets it.
export function takeUnheard(kv: SyncKvStorage): boolean {
  const any = unheard.has(kv);
  unheard.delete(kv);
  return any;
}

/// `post`, for a producer inside the shop's object, in the transaction it is already in: never throws, so the event it
/// describes is never failed by it.
export function postSync(kv: SyncKvStorage, tenant: string, draft: UpdateDraft): boolean {
  try {
    const posted = post(kv, tenant, draft);
    if (posted) unheard.add(kv);
    return posted;
  } catch {
    return false;
  }
}

/// `postSync` in a transaction of its own, after the event's own write: the event is stored whatever happens here.
export function postSafely(storage: DurableObjectStorage, tenant: string, draft: UpdateDraft): boolean {
  try {
    return storage.transactionSync(() => postSync(storage.kv, tenant, draft));
  } catch {
    return false;
  }
}

/// A post from a producer in another object (a routine's runner, a job's run): one call to the shop's object, which pings
/// the shop's live feed when the post is new. Answers whether it was written, and never throws.
export async function postUpdate(env: Pick<TenantDataEnv, "TENANT">, tenant: string, draft: UpdateDraft): Promise<boolean> {
  if (!isValidTenant(tenant)) return false;
  try {
    const response = await tenantCall(env, tenant, "/updates/post", { method: "POST",
      headers: { "content-type": "application/json", "x-updates": "1" }, body: JSON.stringify({ tenant, ...draft }) });
    const answer = response.ok ? ((await response.json().catch(() => null)) as { posted?: unknown } | null) : null;
    if (!answer) await response.body?.cancel();
    return answer?.posted === true;
  } catch {
    return false;
  }
}

/// Who reads, as the Worker checked the session: the owner, or a helper with the owner's two switches.
export type Reader = { role: "owner" } | { role: "helper"; sees: { sales: boolean; chats: boolean } };

/// Whether `reader` may see a post of `kind`.
export function mayRead(reader: Reader, kind: UpdateKind): boolean {
  if (reader.role === "owner") return true;
  const access = AUDIENCE[kind];
  return access !== null && reader.sees[access] === true;
}

/// `/updates*` on a TenantObject:
/// - `GET /updates?tenant=&role=&sales=&chats=&before=&limit=`: a page of the posts the reader may see, newest first, with
///   the id to ask the next page before (`next`, null at the end). `role` and the switches are the Worker's, from the session.
/// - `GET /updates/export?tenant=`: every post, newest first, for the tenant export.
/// - `GET /updates/day?tenant=&from=&to=`: how many of each kind happened between two times (ms), for the daily summary.
/// - `POST /updates/post` with `x-updates` and `{ tenant, ...draft }`: one post (`postSync`), answered `{ posted }`.
/// `beforeRead` lets the routines store post a long pause's reminder before a read (routine-store.ts, `pausedReminder`). A
/// post that changed something is pinged by the TenantObject (`takeUnheard`).
export async function updatesTenantRoute(storage: DurableObjectStorage, request: Request, url: URL,
  beforeRead: (kv: SyncKvStorage, tenant: string, nowMs: number) => void): Promise<Response> {
  if (request.method === "GET") {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!isValidTenant(tenant)) return json({ error: "invalid_request" }, 400);
    if (url.pathname === "/updates/export") {
      // A record the store cannot read answers in the export's own words (a part that failed), never by throwing through the
      // call, which would reject the whole export instead of naming this part.
      try {
        return json({ posts: readPosts(storage.kv, tenant).map(view).reverse() });
      } catch {
        return json({ error: "updates_unavailable" }, 503);
      }
    }
    if (url.pathname === "/updates/day") {
      const from = Number(url.searchParams.get("from"));
      const to = Number(url.searchParams.get("to"));
      if (!isTime(from) || !isTime(to) || to <= from) return json({ error: "invalid_request" }, 400);
      try {
        return json({ counts: dayCounts(readPosts(storage.kv, tenant), from, to) });
      } catch {
        return json({ error: "updates_unavailable" }, 503);
      }
    }
    if (url.pathname !== "/updates") return json({ error: "not_found" }, 404);
    const role = url.searchParams.get("role");
    const reader: Reader | null = role === "owner" ? { role: "owner" }
      : role === "helper" ? { role: "helper", sees: { sales: url.searchParams.get("sales") === "1",
        chats: url.searchParams.get("chats") === "1" } } : null;
    if (!reader) return json({ error: "invalid_request" }, 400);
    const page = pageOf(url);
    if (!page) return json({ error: "invalid_request" }, 400);
    try {
      storage.transactionSync(() => beforeRead(storage.kv, tenant, Date.now()));
    } catch {
      // A reminder that cannot be written is left for the next read; the feed is still read.
    }
    try {
      return json(readPage(storage.kv, tenant, reader, page));
    } catch {
      // A record this build cannot read is said to be unreadable, never read as an empty feed.
      return json({ error: "updates_unavailable" }, 503);
    }
  }
  if (request.headers.get("x-updates") !== "1") return json({ error: "forbidden" }, 403);
  if (request.method !== "POST" || url.pathname !== "/updates/post") return json({ error: "not_found" }, 404);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  if (!isRecord(parsed.value) || !isValidTenant(parsed.value.tenant)) return json({ error: "invalid_request" }, 400);
  const { tenant, ...rest } = parsed.value;
  const draft = draftOf(rest);
  if (!draft) return json({ error: "invalid_request" }, 400);
  return json({ posted: storage.transactionSync(() => postSync(storage.kv, tenant, draft)) });
}

/// The kinds a day's summary is told from: every kind but the summary's own, so a summary never counts summaries.
export type DayCounts = Partial<Record<Exclude<UpdateKind, "summary" | "summary.skipped">, number>>;

/// How many of each kind the posts between `fromMs` (inclusive) and `toMs` (exclusive) say happened: one a post, and a night's
/// replies by their count. Only kinds and counts come out, never an id or a time, so a summary is written from nothing a person
/// typed and nothing that names anyone.
export function dayCounts(posts: readonly UpdatePost[], fromMs: number, toMs: number): DayCounts {
  const counts: DayCounts = {};
  for (const kept of posts) {
    if (kept.kind === "summary" || kept.kind === "summary.skipped") continue;
    const at = Date.parse(kept.at);
    if (!(at >= fromMs && at < toMs)) continue;
    const add = kept.kind === "night.replied" && typeof kept.params.count === "number" ? kept.params.count : 1;
    if (add > 0) counts[kept.kind] = (counts[kept.kind] ?? 0) + add;
  }
  return counts;
}

type Page = { before: string | null; limit: number };

/// `before` (a post's id) and `limit` (1 to PAGE_MAX) from a read's query, or null when either is not one.
export function pageOf(url: URL): Page | null {
  const before = url.searchParams.get("before");
  const limitText = url.searchParams.get("limit");
  if (before !== null && !ID.test(before)) return null;
  if (limitText !== null && !/^[1-9][0-9]{0,2}$/.test(limitText)) return null;
  const limit = limitText === null ? PAGE_DEFAULT : Number(limitText);
  if (limit > PAGE_MAX) return null;
  return { before, limit };
}

/// What a click opens for this reader. A night reply's routine is the owner's to open (Automations is owner-only), so a helper
/// who may see the summary is sent to the team's page instead of a button that lands on an owner-only state.
function forReader(reader: Reader, one: UpdatePost): UpdatePost {
  if (reader.role === "helper" && "routine" in one.opens) return { ...one, opens: { page: "team" } };
  return one;
}

/// A page's cursor: the boundary post's time in ms and its id, `1733000000000.upd-...`. The feed is ordered by time and then by
/// id, newest first, so the cursor is a point in that order and is compared on its own: a post that moves up the feed (a night's
/// count merging a later reply), even the boundary post itself, neither repeats on the next page nor hides an unread one that
/// shared its time. A bare id, the cursor before this, still works and is found by its place now.
const CURSOR = /^([0-9]{10,16})\.(.+)$/;

function readPage(kv: SyncKvStorage, tenant: string, reader: Reader, page: Page): { posts: UpdatePost[]; next: string | null } {
  const newestFirst = readPosts(kv, tenant).filter((kept) => mayRead(reader, kept.kind))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  let start = 0;
  if (page.before !== null) {
    const cursor = CURSOR.exec(page.before);
    if (cursor) {
      const boundaryAt = Number(cursor[1]);
      // Posts after the boundary in the feed's order: strictly older, or of the very same time and an id below the boundary's.
      const first = newestFirst.findIndex((kept) => {
        const at = Date.parse(kept.at);
        return at < boundaryAt || (at === boundaryAt && kept.id < cursor[2]!);
      });
      start = first < 0 ? newestFirst.length : first;
    } else {
      const index = newestFirst.findIndex((kept) => kept.id === page.before);
      // A post that fell off the end, or one this reader may not see, ends the feed rather than starting it again.
      start = index < 0 ? newestFirst.length : index + 1;
    }
  }
  const slice = newestFirst.slice(start, start + page.limit);
  const more = start + page.limit < newestFirst.length;
  const last = slice[slice.length - 1];
  return { posts: slice.map((kept) => forReader(reader, view(kept))), next: more && last ? `${Date.parse(last.at)}.${last.id}` : null };
}

/// Part of the TenantObject's tenant wipe: every post and every once-key.
export async function wipeUpdatesTenant(storage: DurableObjectStorage, tenant: string): Promise<void> {
  await storage.delete([keys.posts(tenant), keys.once(tenant)]);
}
