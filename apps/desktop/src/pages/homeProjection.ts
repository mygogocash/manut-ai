// Workspace-keyed Thai-first Home chat projection and #1155 surface contract (UX H01, #1150).
//
// Keeps one shared, workspace-scoped model of what Home shows for an empty shop (one starter and a composer) versus a
// returning shop (current thread, signed reply, one next action, and a clear route to review), while keeping the current
// shop visible, Code reachable, and offline/failed refreshes anchored to the last known context with its age.
//
// Exports `WorkspaceSurfaceScope`, `WorkCounts`, and `SourceReturnTarget` as the stable seam that UX C01 (#1155) stacks
// on without rewriting Home or the mobile shell. Every cache here is keyed strictly by workspace id (never shop name,
// CodeRabbit rule 5), bounded by `MAX_KEPT_HOME_SHOPS` (rule 6), and cleared on deliberate sign-out via `onDraftGen`.
import { draftGen, onDraftGen } from "../app/draftScope";
import { dayTime } from "../app/time";
import { maskSecrets } from "../lib/secrets";
import type { ShopRow } from "../lib/protocol";
import type { Ask } from "../state/store";
import type { Chat, MessageItem } from "../state/types";
import type { ThreadRow } from "../threads/types";
import type { JobRow, JobStage } from "../runtime/mission";
import { countUnreadResults } from "./unreadResults";

/** Freshness of a workspace's projected surface. */
export type SurfaceFreshness = "live" | "partial" | "stale" | "failed" | "restricted" | "empty";

/** Stable workspace-scoped snapshot header shared with #1155 (UX C01) so counts compare only within one shop, role and refresh. */
export interface WorkspaceSurfaceScope {
  readonly shopId: string;
  readonly shopName: string;
  readonly role: "owner" | "helper";
  readonly refreshSeq: number;
  readonly refreshedAt: number | null;
  readonly status: SurfaceFreshness;
  /** Short disambiguator shown when two workspaces share an identical name. */
  readonly disambiguator: string | null;
}

/** Distinct keyed counts (never card counts), designed for #1155 to populate with full job/decision/result projections. */
export interface WorkCounts {
  readonly waitingJobs: number;
  readonly openDecisions: number;
  readonly unreadResults: number;
}

/** Stable return-to-source target so opening review/jobs/results can restore the originating conversation and anchor. */
export interface SourceReturnTarget {
  readonly shopId: string;
  readonly chatKey: string;
  readonly threadId?: string;
  readonly anchorId?: string;
}

/** Thai-first top-level surface names required by UX H01 (#1150); zero polite particles per i18n rules. */
export const THAI_SURFACE_LABELS = Object.freeze({
  chat: "แชต",
  jobs: "งาน",
  results: "ผลงาน",
});

/** Maximum workspaces retained in the in-memory last-known Home context cache (CodeRabbit rule 6). */
export const MAX_KEPT_HOME_SHOPS = 20;

/** Maximum UTF-16 length kept for a signed reply excerpt on Home. */
export const REPLY_EXCERPT_MAX = 140;

export interface HomeCurrentThread {
  readonly title: string;
  readonly target: SourceReturnTarget;
  readonly updatedAt: number | null;
}

export interface HomeSignedReply {
  readonly memberKey: string;
  readonly senderName: string;
  readonly excerpt: string;
  readonly at: number | null;
  readonly target: SourceReturnTarget;
}

export interface HomeNextAction {
  readonly kind: "review" | "continue" | "start";
  readonly target: SourceReturnTarget | null;
  readonly askId?: string;
}

export interface HomeReviewRoute {
  readonly waitingCount: number;
  readonly hasWaiting: boolean;
}

export interface HomeChatSurface {
  readonly scope: WorkspaceSurfaceScope;
  readonly counts: WorkCounts;
  readonly kind: "empty" | "returning";
  readonly currentThread: HomeCurrentThread | null;
  readonly signedReply: HomeSignedReply | null;
  readonly nextAction: HomeNextAction;
  readonly reviewRoute: HomeReviewRoute;
  readonly primaryStarter: string | null;
  readonly codeReachable: boolean;
  /** Non-null when showing retained context after an offline or failed refresh. */
  readonly retainedAgeAt: number | null;
}

export interface HomeProjectionInput {
  readonly shopId: string;
  readonly shopName: string;
  readonly shops: readonly ShopRow[];
  readonly role: "owner" | "helper";
  readonly switching: boolean;
  readonly offline: boolean;
  readonly refreshFailed: boolean;
  readonly cachedAt: number | null;
  readonly nowMs: number;
  readonly chats: Readonly<Record<string, Chat>>;
  readonly threads: Readonly<Record<string, readonly ThreadRow[]>>;
  readonly asks: readonly Ask[];
  readonly jobs: readonly JobRow[];
  readonly nameOf: (bot: string) => string;
  readonly primaryStarter: string | null;
  readonly codeReachable: boolean;
  /** When false, keeps projection pure (no module-level cache/counter writes during React render); call `keepHomeSurface` in an effect. Defaults to true. */
  readonly persist?: boolean;
}

interface KeptHomeEntry {
  readonly surface: HomeChatSurface;
  readonly seq: number;
}

const keptByShop = new Map<string, KeptHomeEntry>();
const focusByShop = new Map<string, string>();
let refreshCounter = 0;
let keptGen = draftGen();

/** Drop all retained Home contexts and saved focus targets (called on deliberate sign-out and in tests). */
export function clearKeptHomeSurfaces(): void {
  keptByShop.clear();
  focusByShop.clear();
  keptGen = draftGen();
}

function syncGen(): void {
  const gen = draftGen();
  if (gen !== keptGen) {
    keptByShop.clear();
    focusByShop.clear();
    keptGen = gen;
  }
}

onDraftGen(clearKeptHomeSurfaces);

function setBounded<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/** Remember the last focused control selector/testid for a workspace so view switches return focus inside that workspace. */
export function rememberHomeFocus(shopId: string, focusId: string): void {
  syncGen();
  if (!focusId) return;
  setBounded(focusByShop, shopId, focusId, MAX_KEPT_HOME_SHOPS);
}

/** Read and consume the saved focus target for `shopId`, or null when none was stored. */
export function takeHomeFocus(shopId: string): string | null {
  syncGen();
  const found = focusByShop.get(shopId) ?? null;
  if (found !== null) focusByShop.delete(shopId);
  return found;
}

/** Mask secrets before truncating so private values are never exposed or split across a boundary (CodeRabbit security rule). */
export function safeReplyExcerpt(raw: string, max: number = REPLY_EXCERPT_MAX): string {
  const masked = maskSecrets(raw).replace(/\s+/g, " ").trim();
  if (!masked || masked.length <= max) return masked;
  let cut = Math.max(0, max - 1);
  if (cut > 0) {
    const code = masked.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  }
  return `${masked.slice(0, cut).trimEnd()}…`;
}

/** Human-readable timestamp for a retained offline/failed refresh context. */
export function formatRetainedAge(atMs: number, nowMs: number): string {
  return dayTime(atMs, nowMs);
}

/** Disambiguator for identical workspace names so two shops with the same display name remain clearly distinct. */
export function shopDisambiguator(shopId: string, shopName: string, shops: readonly ShopRow[]): string | null {
  if (!shopId || !shopName.trim()) return null;
  const same = shops.filter((s) => s.name.trim() === shopName.trim());
  if (same.length <= 1) return null;
  const match = same.find((s) => s.id === shopId);
  if (!match) return shopId.slice(-6);
  const sameOwner = same.filter((s) => s.owner === match.owner);
  if (match.owner && sameOwner.length === 1) return match.owner;
  const idx = same.findIndex((s) => s.id === shopId);
  return `#${idx + 1}`;
}

function isAssistantItem(item: MessageItem | { kind: string }): item is MessageItem {
  return item.kind === "assistant" && typeof (item as MessageItem).text === "string" && (item as MessageItem).text.trim().length > 0;
}

function parseThreadChatKey(chatKey: string): { bot: string; threadId?: string } {
  if (chatKey.startsWith("fold:")) {
    const rest = chatKey.slice(5);
    const sep = rest.indexOf(":");
    if (sep > 0) return { bot: rest.slice(0, sep), threadId: rest.slice(sep + 1) || undefined };
  }
  const sep = chatKey.indexOf(":");
  if (sep <= 0) return { bot: chatKey };
  return { bot: chatKey.slice(0, sep), threadId: chatKey.slice(sep + 1) || undefined };
}

function latestSignedReply(
  shopId: string,
  chats: Readonly<Record<string, Chat>>,
  nameOf: (bot: string) => string,
): HomeSignedReply | null {
  let best: HomeSignedReply | null = null;
  let bestTs = -Infinity;
  for (const [chatKey, chat] of Object.entries(chats)) {
    const items = chat?.items ?? [];
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const item = items[i];
      if (!isAssistantItem(item)) continue;
      const excerpt = safeReplyExcerpt(item.text);
      if (!excerpt) continue;
      const ts = Number.isFinite(item.ts) ? item.ts : 0;
      if (ts >= bestTs) {
        bestTs = ts;
        const { bot, threadId } = parseThreadChatKey(chatKey);
        best = {
          memberKey: bot,
          senderName: nameOf(bot),
          excerpt,
          at: ts > 0 ? ts * 1000 : null,
          target: { shopId, chatKey, ...(threadId ? { threadId } : {}), anchorId: item.id },
        };
      }
      break;
    }
  }
  return best;
}

function latestThread(
  shopId: string,
  threads: Readonly<Record<string, readonly ThreadRow[]>>,
  chats: Readonly<Record<string, Chat>>,
  reply: HomeSignedReply | null,
  nameOf: (bot: string) => string,
): HomeCurrentThread | null {
  let bestRow: { bot: string; row: ThreadRow; at: number } | null = null;
  for (const [bot, rows] of Object.entries(threads)) {
    for (const row of rows ?? []) {
      const at = row.last ?? row.started_at;
      if (!bestRow || at > bestRow.at) bestRow = { bot, row, at };
    }
  }
  if (bestRow) {
    const { bot, row, at } = bestRow;
    return {
      title: safeReplyExcerpt(row.title || nameOf(bot), 80),
      target: { shopId, chatKey: `fold:${bot}:${row.thread}`, threadId: row.thread },
      updatedAt: Number.isFinite(at) && at > 0 ? at * 1000 : null,
    };
  }
  if (reply) {
    return {
      title: reply.senderName,
      target: reply.target,
      updatedAt: reply.at,
    };
  }
  for (const [chatKey, chat] of Object.entries(chats)) {
    const items = chat?.items ?? [];
    if (items.length === 0) continue;
    const { bot, threadId } = parseThreadChatKey(chatKey);
    const last = items[items.length - 1];
    return {
      title: nameOf(bot),
      target: { shopId, chatKey, ...(threadId ? { threadId } : {}) },
      updatedAt: last && "ts" in last && typeof last.ts === "number" && last.ts > 0 ? last.ts * 1000 : null,
    };
  }
  return null;
}

const ACTIVE_JOB_STAGES: ReadonlySet<JobStage> = new Set(["proposed", "approved", "working", "paused", "unconfirmed"]);
const RESULT_JOB_STAGES: ReadonlySet<JobStage> = new Set(["sent", "checked", "drafted", "partly"]);

function computeCounts(shopId: string, asks: readonly Ask[], jobs: readonly JobRow[]): WorkCounts {
  const decisionIds = new Set<string>();
  const waitingJobIds = new Set<string>();
  const resultIds: string[] = [];
  const seenResultIds = new Set<string>();
  for (const ask of asks) {
    decisionIds.add(`${ask.bot}:${ask.item.id}`);
  }
  for (const job of jobs) {
    if (ACTIVE_JOB_STAGES.has(job.stage)) waitingJobIds.add(job.id);
    if (RESULT_JOB_STAGES.has(job.stage)) {
      const rid = `job:${job.id}`;
      if (!seenResultIds.has(rid)) {
        seenResultIds.add(rid);
        resultIds.push(rid);
      }
    }
  }
  // If open asks exist without matching job rows (e.g. direct chat asks), count each distinct waiting chat as a waiting job.
  if (waitingJobIds.size === 0 && asks.length > 0) {
    for (const ask of asks) waitingJobIds.add(`ask-chat:${ask.bot}`);
  }
  return {
    waitingJobs: waitingJobIds.size,
    openDecisions: decisionIds.size,
    unreadResults: countUnreadResults(shopId, resultIds),
  };
}

/** Build the workspace-scoped Home chat surface. Returns null while a workspace switch is in flight so unrelated shop
 *  content never flashes across identical or distinct shop names. */
export function buildHomeProjection(input: HomeProjectionInput): HomeChatSurface | null {
  syncGen();
  if (input.switching) return null;
  const shopId = input.shopId;
  const disambiguator = shopDisambiguator(shopId, input.shopName, input.shops);
  const counts = computeCounts(shopId, input.asks, input.jobs);
  const signedReply = latestSignedReply(shopId, input.chats, input.nameOf);
  const currentThread = latestThread(shopId, input.threads, input.chats, signedReply, input.nameOf);
  const hasLiveData = Boolean(currentThread || signedReply || counts.openDecisions > 0 || counts.waitingJobs > 0 || counts.unreadResults > 0);

  const retained = keptByShop.get(shopId) ?? null;
  if ((input.offline || input.refreshFailed) && !hasLiveData && retained) {
    const retainedAt = input.cachedAt ?? retained.surface.scope.refreshedAt ?? input.nowMs;
    return {
      ...retained.surface,
      scope: {
        ...retained.surface.scope,
        shopName: input.shopName || retained.surface.scope.shopName,
        role: input.role,
        disambiguator,
        refreshedAt: retainedAt,
        status: input.refreshFailed && !input.offline ? "failed" : "stale",
      },
      codeReachable: input.codeReachable,
      retainedAgeAt: retainedAt,
    };
  }

  const kind: "empty" | "returning" = hasLiveData ? "returning" : "empty";
  const status: SurfaceFreshness =
    input.refreshFailed && !input.offline
      ? "failed"
      : input.offline
        ? "stale"
        : input.role === "helper" && !hasLiveData
          ? "restricted"
          : hasLiveData
            ? "live"
            : "empty";
  const refreshedAt = input.offline || input.refreshFailed ? (input.cachedAt ?? retained?.surface.scope.refreshedAt ?? input.nowMs) : input.nowMs;
  const shouldPersist = input.persist !== false;
  const seq =
    retained && (input.offline || input.refreshFailed)
      ? retained.seq
      : shouldPersist
        ? (refreshCounter += 1)
        : refreshCounter + 1;

  const firstAsk = input.asks[0];
  const nextAction: HomeNextAction = firstAsk
    ? {
        kind: "review",
        target: { shopId, chatKey: firstAsk.bot, anchorId: firstAsk.item.id },
        askId: firstAsk.item.id,
      }
    : currentThread
      ? { kind: "continue", target: currentThread.target }
      : { kind: "start", target: null };

  const surface: HomeChatSurface = {
    scope: {
      shopId,
      shopName: input.shopName,
      role: input.role,
      refreshSeq: seq,
      refreshedAt,
      status,
      disambiguator,
    },
    counts,
    kind,
    currentThread,
    signedReply,
    nextAction,
    reviewRoute: {
      waitingCount: counts.openDecisions,
      hasWaiting: counts.openDecisions > 0,
    },
    primaryStarter: input.primaryStarter,
    codeReachable: input.codeReachable,
    retainedAgeAt: input.offline || input.refreshFailed ? refreshedAt : null,
  };

  // Persist last known returning context for this exact workspace id (never across shops).
  if (shouldPersist && hasLiveData && !input.offline && !input.refreshFailed) {
    setBounded(keptByShop, shopId, { surface, seq }, MAX_KEPT_HOME_SHOPS);
  }
  return surface;
}

/** Commit a projected returning surface into the bounded per-workspace cache from an effect (keeps render pure). */
export function keepHomeSurface(surface: HomeChatSurface | null): void {
  syncGen();
  if (!surface || surface.kind !== "returning" || surface.retainedAgeAt !== null) return;
  refreshCounter = Math.max(refreshCounter + 1, surface.scope.refreshSeq);
  setBounded(keptByShop, surface.scope.shopId, { surface, seq: refreshCounter }, MAX_KEPT_HOME_SHOPS);
}

/** Helper to read the retained surface for a specific `shopId` (primarily for tests and recovery inspection). */
export function readKeptHomeSurface(shopId: string): HomeChatSurface | null {
  syncGen();
  return keptByShop.get(shopId)?.surface ?? null;
}
