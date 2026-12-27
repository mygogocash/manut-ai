/// Manut's proactive job suggestions (item 383e; docs/design/team-first/README.md, "383e"; docs/pilot-api.md,
/// "Manut's job suggestions").
///
/// Rules kept here:
/// - Deterministic, pure read-only selection from Bangkok calendar dates and what the team already knows (confirmed
///   non-private facts in `packages/shop-memory`, yesterday's recorded payments, and waiting unanswered customer
///   messages). Zero model calls on GET.
/// - At most one suggestion at a time, waiting for the owner's word.
/// - Owner-only, behind `chatJobs`, `buddyChat`, and `officeCloud` switches (`chatJobs` stays off by default), and
///   skipped/refused for self-serve workspaces waiting for operator inclusion (`waitsForOperator`).
/// - Never suggests `books_sheet` (waits for the owner's decision on creating the first Drive spreadsheet).
/// - Never exposes customer message text or unconfirmed/private facts, and never puts a customer's LINE display name
///   into `asked.words` (which reaches the worker inside `owner-note` instruction markers).
/// - "Not yet" persists in TenantObject (`suggestion-store.ts`), included in workspace export and wiped atomically
///   on tenant deletion.
/// - Saying yes (`POST /v1/chat/suggestions/accept`) takes ONLY `{ key, requestId, expectedShop }` — never client-
///   supplied job kind, member, topic, or messageId — re-validates live state (caller, switches, consent, shop wait,
///   team pause, and Bangkok calendar day) right before starting work strictly through `startRun` / `runWorker` under
///   a deterministic task id per suggestion key and try count. Keeps the given-work line in a chat of its own
///   (`thread: null`) so Recents lists it and reloads keep it.

import { maskSecrets } from "@manut/mask-secrets";
import type { Fact } from "@manut/shop-memory";
import { sha256Hex } from "./auth";
import { readJsonBody } from "./body";
import { readPayments } from "./books-sheet";
import { chatWrite, expectedShopRefusal, shopConsented, type ChatEnv } from "./chat";
import { jobTaskId, type ChatJobsEnv, type ChatJobsFlags, type ChatJobsOptions } from "./chat-jobs";
import { CHAT_SWITCHES, startRun } from "./job-run-object";
import { usableFacts } from "./memory";
import { isRequestKey } from "./model-meter";
import { bearer, callerOf, hasExactly, isShopSession, ownerActor, readShop } from "./people";
import { bangkokDay } from "./pilot-gate";
import type { InboundMessage } from "./pilot-store";
import { readRoutines } from "./routine-setup";
import { heldFor, type Team } from "./routine-store";
import { NOT_COUNTED_IN, waitsForOperator } from "./shop-waits";
import { isSuggestionKey, type StoredSuggestions } from "./suggestion-store";
import { readListing } from "./task-list";
import { neverStarted } from "./task-listing";
import { tenantCall } from "./tenant-data";
import { kindOfTitle, memberFor, readIndex, type WorkerJob } from "./workers";

export const CHAT_SUGGESTIONS_PATH = "/v1/chat/suggestions";
export const CHAT_SUGGESTIONS_DISMISS_PATH = "/v1/chat/suggestions/dismiss";
export const CHAT_SUGGESTIONS_ACCEPT_PATH = "/v1/chat/suggestions/accept";

const SWITCHES = [...CHAT_SWITCHES, "officeCloud"] as const;
const MAX_BODY_BYTES = 4 * 1024;
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SEASON_LEAD_DAYS = 21;
const MAX_RECENT_JOB_SCAN = 60;
const JOB_SCAN_BATCH = 15;
const MAX_CUSTOMER_LABEL = 64;

export type SeasonalEvent = "new_year" | "valentine" | "songkran" | "mothers_day" | "double_11" | "double_12";

export type SuggestableKind = "post" | "daily_summary" | "reply";

export type JobSuggestion =
  | {
      readonly key: string;
      readonly reason: "upcoming_date";
      readonly event: SeasonalEvent;
      readonly daysUntil: number;
      readonly job: { readonly kind: "post"; readonly member: "pim" };
    }
  | {
      readonly key: string;
      readonly reason: "yesterday_sales";
      readonly day: string;
      readonly job: { readonly kind: "daily_summary"; readonly member: "ton" };
    }
  | {
      readonly key: string;
      readonly reason: "waiting_customer";
      readonly waitingCount: number;
      readonly customerName?: string;
      readonly job: { readonly kind: "reply"; readonly member: "nam" };
    };

export type RecentJobSummary = {
  readonly kind: string;
  readonly createdAt: number;
};

export type SuggestionInput = {
  readonly nowMs: number;
  readonly usableFacts: readonly Fact[];
  readonly waitingMessages: readonly InboundMessage[];
  readonly recentJobs: readonly RecentJobSummary[];
  /** Message ids already drafted by a recent reply task (e.g. in practice mode before an approval action exists). */
  readonly draftedMessageIds?: ReadonlySet<string>;
  readonly hasYesterdayPayments: boolean;
  readonly dismissed: ReadonlySet<string>;
  readonly team: Team;
};

type ResolvedSuggestion = {
  readonly suggestion: JobSuggestion;
  readonly workerJob: WorkerJob;
  /** Fixed neutral words passed as both the chat request line and `asked.words` — never contains customer text or names. */
  readonly ownerWords: string;
};

// One neutral topic used for both `workerJob.topic` and `ownerWords` so the started job matches what the owner agreed
// to without inventing business-specific offers (such as gift sets for a clinic).
const SEASONAL_MILESTONES: readonly {
  readonly event: SeasonalEvent;
  readonly month: number; // 1..12
  readonly day: number;   // 1..31
  readonly label: (year: number) => string;
}[] = [
  { event: "new_year", month: 1, day: 1, label: (y) => `New Year ${y} post` },
  { event: "valentine", month: 2, day: 14, label: (y) => `Valentine's Day ${y} post` },
  { event: "songkran", month: 4, day: 13, label: (y) => `Songkran ${y} post` },
  { event: "mothers_day", month: 8, day: 12, label: (y) => `Mother's Day ${y} post` },
  { event: "double_11", month: 11, day: 11, label: (y) => `11.11 ${y} post` },
  { event: "double_12", month: 12, day: 12, label: (y) => `12.12 ${y} post` },
];

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Bangkok calendar date (UTC+7, fixed offset) as `{ year, month, day, iso, dayNum }`. */
function bangkokDate(ms: number): { year: number; month: number; day: number; iso: string; dayNum: number } {
  const shifted = new Date(ms + BANGKOK_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { year, month, day, iso, dayNum: bangkokDay(ms) };
}

function bangkokDayOf(year: number, month: number, day: number): number {
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

function upcomingMilestone(nowMs: number): {
  readonly event: SeasonalEvent;
  readonly year: number;
  readonly daysUntil: number;
  readonly label: string;
} | null {
  const today = bangkokDate(nowMs);
  let best: { event: SeasonalEvent; year: number; daysUntil: number; label: string } | null = null;
  for (const m of SEASONAL_MILESTONES) {
    for (const y of [today.year, today.year + 1]) {
      const targetDay = bangkokDayOf(y, m.month, m.day);
      const diff = targetDay - today.dayNum;
      if (diff >= 1 && diff <= SEASON_LEAD_DAYS) {
        if (!best || diff < best.daysUntil) {
          best = { event: m.event, year: y, daysUntil: diff, label: m.label(y) };
        }
      }
    }
  }
  return best;
}

function safeCustomerName(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const clean = maskSecrets(name).replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ").trim();
  if (!clean) return undefined;
  return [...clean].slice(0, MAX_CUSTOMER_LABEL).join("");
}

/** Distinct waiting customers whose newest message has no proposed or drafted reply yet, ordered by when their
 *  unbroken unanswered wait began (`since`, oldest first) so sending a follow-up message never drops their place.
 *  `messages` arrives newest-first from `/pilot/messages`. */
function waitingCustomers(
  messages: readonly InboundMessage[],
  draftedMessageIds: ReadonlySet<string>,
  dismissed: ReadonlySet<string>,
): InboundMessage[] {
  const byCustomer = new Map<string, { newest: InboundMessage; sinceMs: number; closed: boolean }>();
  for (const m of messages) {
    const k = JSON.stringify([m.connectionId, m.lineUserId]);
    const answered = m.replyActionId !== undefined || draftedMessageIds.has(m.id);
    const ms = Date.parse(m.receivedAt);
    const ts = Number.isFinite(ms) ? ms : 0;
    const entry = byCustomer.get(k);
    if (!entry) {
      byCustomer.set(k, { newest: m, sinceMs: ts, closed: answered });
    } else if (!entry.closed) {
      if (answered) {
        // Older messages before an already-answered message belong to an earlier exchange, not this wait.
        entry.closed = true;
      } else if (ts < entry.sinceMs) {
        entry.sinceMs = ts;
      }
    }
  }
  return [...byCustomer.values()]
    .filter((entry) => {
      if (entry.newest.replyActionId !== undefined || draftedMessageIds.has(entry.newest.id)) return false;
      const key = `reply:${entry.newest.id}`;
      return isSuggestionKey(key) && !dismissed.has(key);
    })
    .sort((a, b) => a.sinceMs - b.sinceMs)
    .map((entry) => entry.newest);
}

/** Builds ordered candidate suggestions ignoring team pause so accept can distinguish a paused team from a stale key. */
function orderedCandidates(input: Omit<SuggestionInput, "team">): ResolvedSuggestion[] {
  const out: ResolvedSuggestion[] = [];
  const today = bangkokDate(input.nowMs);
  const yesterday = bangkokDate(input.nowMs - DAY_MS);

  // 1. Upcoming seasonal milestone paired with confirmed workspace knowledge -> Pim post.
  const milestone = upcomingMilestone(input.nowMs);
  if (milestone && input.usableFacts.length > 0) {
    const key = `season:${milestone.event}:${milestone.year}`;
    const alreadyRanPost = input.recentJobs.some(
      (j) => j.kind === "post" && input.nowMs - j.createdAt <= SEASON_LEAD_DAYS * DAY_MS,
    );
    if (!input.dismissed.has(key) && !alreadyRanPost) {
      out.push({
        suggestion: {
          key,
          reason: "upcoming_date",
          event: milestone.event,
          daysUntil: milestone.daysUntil,
          job: { kind: "post", member: "pim" },
        },
        workerJob: { kind: "post", topic: milestone.label },
        ownerWords: milestone.label,
      });
    }
  }

  // 2. Yesterday's recorded sales payments with no daily_summary yet today -> Ton daily_summary.
  if (input.hasYesterdayPayments) {
    const key = `daily_summary:${yesterday.iso}`;
    const ranToday = input.recentJobs.some(
      (j) => j.kind === "daily_summary" && bangkokDay(j.createdAt) === today.dayNum,
    );
    if (!input.dismissed.has(key) && !ranToday) {
      out.push({
        suggestion: {
          key,
          reason: "yesterday_sales",
          day: yesterday.iso,
          job: { kind: "daily_summary", member: "ton" },
        },
        workerJob: { kind: "daily_summary" },
        ownerWords: `Yesterday's sales summary (${yesterday.iso})`,
      });
    }
  }

  // 3. Waiting unanswered customer message -> Nam reply.
  // Never leaks customer message text, and NEVER places a customer's LINE displayName into `ownerWords`
  // (which reaches Nam inside `owner-note` instruction markers); `messageId` already identifies the customer.
  const drafted = input.draftedMessageIds ?? new Set<string>();
  const waiting = waitingCustomers(input.waitingMessages, drafted, input.dismissed);
  if (waiting.length > 0) {
    const first = waiting[0]!;
    const key = `reply:${first.id}`;
    const customerName = safeCustomerName(first.displayName);
    out.push({
      suggestion: {
        key,
        reason: "waiting_customer",
        waitingCount: waiting.length,
        ...(customerName ? { customerName } : {}),
        job: { kind: "reply", member: "nam" },
      },
      workerJob: { kind: "reply", messageId: first.id },
      ownerWords: "Draft a reply to the waiting customer",
    });
  }

  return out;
}

/** Pure selector: returns at most one eligible job suggestion given Bangkok time, confirmed team knowledge,
 *  dismissed keys, and team pause state. Never suggests `books_sheet`. */
export function pickSuggestion(input: SuggestionInput): JobSuggestion | null {
  for (const cand of orderedCandidates(input)) {
    if (heldFor(input.team, cand.suggestion.job.member) !== null) continue;
    return cand.suggestion;
  }
  return null;
}

async function switchedOff(flags: ChatJobsFlags): Promise<(typeof SWITCHES)[number] | null> {
  const on = await flags();
  return SWITCHES.find((feature) => !on[feature]) ?? null;
}

async function readStoredSuggestions(env: ChatEnv, tenant: string): Promise<StoredSuggestions | null> {
  const res = await tenantCall(env, tenant, `/suggestions?tenant=${encodeURIComponent(tenant)}`).catch(() => null);
  if (!res?.ok) {
    await res?.body?.cancel();
    return null;
  }
  const body = (await res.json().catch(() => null)) as StoredSuggestions | null;
  return body && isRecord(body.dismissed) ? body : null;
}

async function readWaitingMessages(env: ChatEnv, tenant: string): Promise<InboundMessage[] | null> {
  const res = await tenantCall(env, tenant, `/pilot/messages?tenant=${encodeURIComponent(tenant)}`).catch(() => null);
  if (!res?.ok) {
    await res?.body?.cancel();
    return null;
  }
  const body = (await res.json().catch(() => null)) as { messages?: unknown } | null;
  return Array.isArray(body?.messages) ? (body.messages as InboundMessage[]) : null;
}

/** Scans recent worker tasks (bounded to `MAX_RECENT_JOB_SCAN` newest `worker-task-` ids, stopping early past the
 *  21-day seasonal window) to collect recent finished/started job summaries and any customer message ids already
 *  drafted by Nam (even when no approval action was proposed, e.g. in practice mode). */
async function readRecentJobs(
  env: ChatJobsEnv,
  tenant: string,
  nowMs: number,
): Promise<{ jobs: RecentJobSummary[]; draftedMessageIds: Set<string> } | null> {
  const index = await readIndex(env, tenant);
  if (!index) return null;
  const workerIds = [...index].filter((id) => id.startsWith("worker-task-")).reverse().slice(0, MAX_RECENT_JOB_SCAN);
  const cutoffMs = nowMs - SEASON_LEAD_DAYS * DAY_MS;
  const jobs: RecentJobSummary[] = [];
  const draftedMessageIds = new Set<string>();

  for (let i = 0; i < workerIds.length; i += JOB_SCAN_BATCH) {
    const batch = workerIds.slice(i, i + JOB_SCAN_BATCH);
    const listings = await Promise.all(batch.map((id) => readListing(env, tenant, id)));
    let allOlderThanCutoff = batch.length > 0;
    for (const item of listings) {
      if (item === undefined) return null;
      if (!item || neverStarted(item)) continue;
      const kind = kindOfTitle(item.task.title);
      const beganAt = item.events.find((e) => e.kind === "created")?.at ?? item.task.updatedAt;
      const createdAt = Date.parse(beganAt);
      if (Number.isFinite(createdAt)) {
        if (createdAt >= cutoffMs) allOlderThanCutoff = false;
        if (kind) jobs.push({ kind, createdAt });
      }
      if (kind === "reply") {
        if (typeof item.task.asked?.messageId === "string" && item.task.asked.messageId) {
          draftedMessageIds.add(item.task.asked.messageId);
        }
        for (const draft of item.drafts) {
          const msgId = draft.about?.messageId;
          if (typeof msgId === "string" && msgId) draftedMessageIds.add(msgId);
        }
      }
    }
    if (allOlderThanCutoff) break;
  }
  return { jobs, draftedMessageIds };
}

async function gatherContext(env: ChatJobsEnv, tenant: string, nowMs: number): Promise<{
  readonly stored: StoredSuggestions;
  readonly team: Team;
  readonly input: Omit<SuggestionInput, "team">;
} | null> {
  const [stored, factsRes, routines, messages, payments, recent] = await Promise.all([
    readStoredSuggestions(env, tenant),
    usableFacts(env, tenant),
    readRoutines(env, tenant),
    readWaitingMessages(env, tenant),
    readPayments(env, tenant),
    readRecentJobs(env, tenant, nowMs),
  ]);
  if (!stored || !factsRes.ok || !routines || messages === null || payments === null || recent === null) {
    return null;
  }
  const yesterdayDay = bangkokDay(nowMs - DAY_MS);
  const hasYesterdayPayments = payments.some((p) => {
    const ms = Date.parse(p.confirmedAt);
    return Number.isFinite(ms) && bangkokDay(ms) === yesterdayDay;
  });
  return {
    stored,
    team: routines.team,
    input: {
      nowMs,
      usableFacts: factsRes.facts,
      waitingMessages: messages,
      recentJobs: recent.jobs,
      draftedMessageIds: recent.draftedMessageIds,
      hasYesterdayPayments,
      dismissed: new Set(Object.keys(stored.dismissed)),
    },
  };
}

/// Deterministic task id for one accepted suggestion and attempt number so duplicate presses never start a second job,
/// while a definite pre-start refusal (e.g. paused team) advances `attempt` so a later retry starts cleanly.
export function suggestionTaskId(tenant: string, key: string, attempt = 0): Promise<string> {
  const seed = attempt > 0 ? `suggestion:${key}:try:${attempt}` : `suggestion:${key}`;
  return jobTaskId(tenant, seed);
}

async function suggestionKeepRequestId(key: string): Promise<string> {
  const hex = await sha256Hex(`suggest:${key}`);
  return `sug-${hex.slice(0, 32)}`;
}

async function keepSuggestionInChat(
  env: ChatEnv,
  tenant: string,
  suggestionKey: string,
  ownerWords: string,
  job: { kind: string; member: string; taskId: string },
  nowMs: number,
  actor: ReturnType<typeof ownerActor>,
): Promise<Record<string, unknown>> {
  const keepReqId = await suggestionKeepRequestId(suggestionKey);
  // Keep in a chat of its own (`thread: null`), as `/v1/chat/jobs` does, so desktop Recents lists it and reloads preserve it.
  const kept = await chatWrite(env, tenant, "/chat/jobs/keep", {
    requestId: keepReqId,
    thread: null,
    owner: ownerWords,
    job,
    nowMs,
    actor,
  })
    .then(async (response) => ({ status: response.status, body: await response.json<Record<string, unknown>>() }))
    .catch(() => null);
  if (kept?.status === 201 || kept?.status === 200) return kept.body;
  return { notKept: kept?.status === 404 || kept?.status === 409 ? kept.body.error : "chat_unavailable" };
}

async function recordStarted(
  env: ChatEnv,
  tenant: string,
  suggestionKey: string,
  taskId: string,
  nowMs: number,
  sessionHash: string | undefined,
): Promise<void> {
  await tenantCall(env, tenant, "/suggestions/start", {
    method: "POST",
    headers: { "content-type": "application/json", "x-suggestions": "1" },
    body: JSON.stringify({
      tenant,
      key: suggestionKey,
      taskId,
      nowMs,
      ...(sessionHash === undefined ? {} : { sessionHash }),
    }),
  })
    .then((r) => r.body?.cancel())
    .catch(() => undefined);
}

async function recordPreStartRefusal(
  env: ChatEnv,
  tenant: string,
  suggestionKey: string,
  expectedTry: number,
  nowMs: number,
  sessionHash: string | undefined,
): Promise<void> {
  await tenantCall(env, tenant, "/suggestions/fail", {
    method: "POST",
    headers: { "content-type": "application/json", "x-suggestions": "1" },
    body: JSON.stringify({
      tenant,
      key: suggestionKey,
      expectedTry,
      nowMs,
      ...(sessionHash === undefined ? {} : { sessionHash }),
    }),
  })
    .then((r) => r.body?.cancel())
    .catch(() => undefined);
}

/// Public route handler for `/v1/chat/suggestions*`, or null for any other path.
export async function chatSuggestionsRoute(
  request: Request,
  url: URL,
  env: ChatJobsEnv,
  flags: ChatJobsFlags,
  options: ChatJobsOptions = {},
): Promise<Response | null> {
  const path = url.pathname;
  if (path !== CHAT_SUGGESTIONS_PATH && path !== CHAT_SUGGESTIONS_DISMISS_PATH && path !== CHAT_SUGGESTIONS_ACCEPT_PATH) {
    return null;
  }
  const answer = handleSuggestions(request, url, env, flags, options);
  if (path === CHAT_SUGGESTIONS_ACCEPT_PATH) {
    // Keep going if the app closes after pressing yes, so starting and keeping the line finish cleanly.
    options.waitUntil?.(answer.catch(() => undefined));
  }
  return answer;
}

async function handleSuggestions(
  request: Request,
  url: URL,
  env: ChatJobsEnv,
  flags: ChatJobsFlags,
  options: ChatJobsOptions,
): Promise<Response> {
  const path = url.pathname;
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  if (caller.role !== "owner") return json({ error: "owner_only" }, 403);
  if (url.search !== "") return json({ error: "invalid_request" }, 400);

  if (path === CHAT_SUGGESTIONS_PATH) {
    if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
    const off = await switchedOff(flags);
    if (off) return json({ error: "feature_disabled", feature: off }, 403);
    const tenant = caller.shop;
    let shop: Awaited<ReturnType<typeof readShop>>;
    try {
      shop = await readShop(env, tenant);
    } catch {
      return json({ error: "suggestions_unavailable" }, 503);
    }
    if (!shop) return json({ error: "not_found" }, 404);
    if (waitsForOperator(shop)) return json({ suggestion: null });
    const consented = await shopConsented(env, tenant);
    if (consented === null) return json({ error: "suggestions_unavailable" }, 503);
    if (!consented) return json({ error: "consent_required" }, 403);
    const nowMs = (options.now ?? Date.now)();
    const ctx = await gatherContext(env, tenant, nowMs);
    if (!ctx) return json({ error: "suggestions_unavailable" }, 503);
    return json({ suggestion: pickSuggestion({ ...ctx.input, team: ctx.team }) });
  }

  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  if (!isRecord(parsed.value)) return json({ error: "invalid_request" }, 400);
  const body = parsed.value;
  const tenant = caller.shop;
  const now = options.now ?? Date.now;
  const token = bearer(request);
  const sessionHash = isShopSession(token) ? await sha256Hex(token) : undefined;

  if (path === CHAT_SUGGESTIONS_DISMISS_PATH) {
    if (!hasExactly(body, ["key", "expectedShop"]) || !isSuggestionKey(body.key)) {
      return json({ error: "invalid_request" }, 400);
    }
    const elsewhere = expectedShopRefusal(body, tenant);
    if (elsewhere) return elsewhere;
    const off = await switchedOff(flags);
    if (off) return json({ error: "feature_disabled", feature: off }, 403);
    let shop: Awaited<ReturnType<typeof readShop>>;
    try {
      shop = await readShop(env, tenant);
    } catch {
      return json({ error: "suggestions_unavailable" }, 503);
    }
    if (!shop) return json({ error: "not_found" }, 404);
    const res = await tenantCall(env, tenant, "/suggestions/dismiss", {
      method: "POST",
      headers: { "content-type": "application/json", "x-suggestions": "1" },
      body: JSON.stringify({
        tenant,
        key: body.key,
        nowMs: now(),
        ...(sessionHash === undefined ? {} : { sessionHash }),
      }),
    }).catch(() => null);
    if (!res) return json({ error: "suggestions_unavailable" }, 503);
    if (!res.ok) {
      const code = res.status;
      await res.body?.cancel();
      if (code === 401) return json({ error: "unauthorized" }, 401);
      if (code === 404) return json({ error: "not_found" }, 404);
      return json({ error: "suggestions_unavailable" }, 503);
    }
    return json(await res.json());
  }

  // POST /v1/chat/suggestions/accept — client supplies ONLY { key, requestId, expectedShop }.
  if (!hasExactly(body, ["key", "requestId", "expectedShop"]) || !isSuggestionKey(body.key) || !isRequestKey(body.requestId)) {
    return json({ error: "invalid_request" }, 400);
  }
  const elsewhere = expectedShopRefusal(body, tenant);
  if (elsewhere) return elsewhere;
  const off = await switchedOff(flags);
  if (off) return json({ error: "feature_disabled", feature: off }, 403);
  let shop: Awaited<ReturnType<typeof readShop>>;
  try {
    shop = await readShop(env, tenant);
  } catch {
    return json({ error: "suggestions_unavailable" }, 503);
  }
  if (!shop) return json({ error: "not_found" }, 404);
  if (waitsForOperator(shop)) return json({ error: NOT_COUNTED_IN }, 403);
  const consented = await shopConsented(env, tenant);
  if (consented === null) return json({ error: "suggestions_unavailable" }, 503);
  if (!consented) return json({ error: "consent_required" }, 403);

  const suggestionKey = body.key;
  const actor = ownerActor(caller);
  const nowMs = now();

  const stored = await readStoredSuggestions(env, tenant);
  if (!stored) return json({ error: "suggestions_unavailable" }, 503);
  const attempt = stored.tries?.[suggestionKey] ?? 0;
  const storedStarted = stored.dismissed[suggestionKey]?.how === "started" ? stored.dismissed[suggestionKey]?.taskId : undefined;
  const deterministicTaskId = storedStarted ?? (await suggestionTaskId(tenant, suggestionKey, attempt));

  // Idempotency: if this suggestion key already started its deterministic task, return it without starting a second job.
  const existingTask = await readListing(env, tenant, deterministicTaskId);
  if (existingTask === undefined) return json({ error: "suggestions_unavailable" }, 503);
  if (existingTask && !neverStarted(existingTask)) {
    const existingKind = kindOfTitle(existingTask.task.title);
    if (existingKind && existingKind !== "books_sheet") {
      const job = { kind: existingKind, member: memberFor(existingKind) };
      await recordStarted(env, tenant, suggestionKey, deterministicTaskId, now(), sessionHash);
      const kept = await keepSuggestionInChat(
        env,
        tenant,
        suggestionKey,
        existingTask.task.objective || existingTask.task.title,
        { ...job, taskId: deterministicTaskId },
        nowMs,
        actor,
      );
      return json({ job, taskId: deterministicTaskId, ...kept, already: true });
    }
  }

  const ctx = await gatherContext(env, tenant, nowMs);
  if (!ctx) return json({ error: "suggestions_unavailable" }, 503);

  // Recompute live candidates server-side; client never picks job kind, member, topic, or messageId.
  const candidates = orderedCandidates(ctx.input);
  const match = candidates.find((c) => c.suggestion.key === suggestionKey);
  if (!match) return json({ error: "suggestion_stale" }, 409);

  // Re-check auth, switches, consent, shop wait, team pause, and Bangkok midnight right before starting work.
  const [still, offNow, consentedNow, routinesNow, shopNow] = await Promise.all([
    callerOf(request, env),
    switchedOff(flags),
    shopConsented(env, tenant),
    readRoutines(env, tenant),
    readShop(env, tenant).catch(() => undefined),
  ]);
  if (still instanceof Response) return still;
  if (still.role !== "owner" || still.shop !== tenant) return json({ error: "owner_only" }, 403);
  if (offNow) return json({ error: "feature_disabled", feature: offNow }, 403);
  if (consentedNow === null || !routinesNow || shopNow === undefined) return json({ error: "suggestions_unavailable" }, 503);
  if (!shopNow) return json({ error: "not_found" }, 404);
  if (waitsForOperator(shopNow)) return json({ error: NOT_COUNTED_IN }, 403);
  if (!consentedNow) return json({ error: "consent_required" }, 403);
  if (match.suggestion.reason === "yesterday_sales" && bangkokDate(now() - DAY_MS).iso !== match.suggestion.day) {
    return json({ error: "suggestion_stale" }, 409);
  }
  const held = heldFor(routinesNow.team, match.suggestion.job.member);
  if (held) return json({ error: held, job: match.suggestion.job }, 409);

  const started = await startRun(
    env,
    {
      tenant,
      member: match.suggestion.job.member,
      job: match.workerJob,
      startedBy: actor,
      fresh: { taskId: deterministicTaskId },
      asked: { words: match.ownerWords },
    },
    options.startMs,
  );
  if (!started.ok) {
    if (started.error === "start_unconfirmed") {
      return json({ error: started.error, job: match.suggestion.job, taskId: deterministicTaskId }, started.status);
    }
    // Definite pre-start refusal (e.g. pause raced inside runWorker): bump try count so the next press after lifting
    // the refusal gets a fresh task id instead of hitting the refused task or cached JobRunObject.
    await recordPreStartRefusal(env, tenant, suggestionKey, attempt, now(), sessionHash);
    return json(
      { error: started.error, ...(started.feature ? { feature: started.feature } : {}), job: match.suggestion.job },
      started.status,
    );
  }

  // Persist "started" so GET no longer offers this suggestion, and keep the given-work line in its own chat.
  await recordStarted(env, tenant, suggestionKey, deterministicTaskId, now(), sessionHash);

  const kept = await keepSuggestionInChat(
    env,
    tenant,
    suggestionKey,
    match.ownerWords,
    { ...match.suggestion.job, taskId: deterministicTaskId },
    now(),
    actor,
  );
  return json({ job: match.suggestion.job, taskId: deterministicTaskId, ...kept });
}
