// Single keyed projection of jobs, open questions (decisions), and unread results (UX C01, #1155).
//
// Separates distinct job identities, open question identities, and unread result identities within one workspace scope
// (`WorkspaceSurfaceScope`: shopId, role, refreshSeq) so card count is never mistaken for job count, answering one of two
// open questions keeps the job waiting, deferring moves the job to its designated filter, completion removes it from the
// active count, and opening a result changes unread state only.
//
// Exports `ProjectedJob` and `JobTransitionGuard` as the stable contract seam that UX C02 (#1156) stacks on for plan
// review and interrupted-step recovery. Every cache is keyed by `shopId` (CodeRabbit rule 5), bounded by named constants
// (rule 6), and cleared on deliberate sign-out (`draftGen` / `onDraftGen`).
import { useSyncExternalStore } from "react";
import { draftGen, onDraftGen } from "../app/draftScope";
import { changes } from "../lib/changes";
import { isSafeKey } from "../lib/safeKey";
import type { JobRow, JobStage } from "../runtime/mission";
import type { Ask } from "../state/store";
import { countUnreadResults, jobResult } from "./unreadResults";

/** How fresh what a page shows of a workspace is. */
export type SurfaceFreshness = "live" | "partial" | "stale" | "failed" | "restricted" | "empty";

/** Whose view it is and which read it is from, so that counts are compared only within one workspace, one role and one read. */
export interface WorkspaceSurfaceScope {
  readonly shopId: string;
  readonly shopName: string;
  readonly role: "owner" | "helper";
  readonly refreshSeq: number;
  readonly refreshedAt: number | null;
  readonly status: SurfaceFreshness;
  /** what tells two workspaces of one name apart */
  readonly disambiguator: string | null;
}

/** Counts by id, never counts of cards. */
export interface WorkCounts {
  readonly waitingJobs: number;
  readonly openDecisions: number;
  readonly unreadResults: number;
}

/** The conversation something came from, and the place in it. */
export interface SourceReturnTarget {
  readonly shopId: string;
  readonly chatKey: string;
  readonly threadId?: string;
  readonly anchorId?: string;
}

/** The four Tasks status buckets required by UX C01 (#1155). */
export type JobBucket = "waiting" | "in_progress" | "deferred" | "finished";

export const JOB_BUCKETS: readonly JobBucket[] = ["waiting", "in_progress", "deferred", "finished"] as const;

/** Maximum workspaces held in per-shop deferral state (CodeRabbit rule 6). */
export const MAX_TASK_WORKSPACES = 20;

/** Maximum deferred job ids tracked per workspace (CodeRabbit rule 6). */
export const MAX_DEFERRED_PER_SHOP = 200;

/** Stable projected job identity shared with #1156 (UX C02). */
export interface ProjectedJob {
  readonly id: string;
  readonly title: string;
  readonly bot: string;
  readonly stage: JobStage;
  readonly bucket: JobBucket;
  readonly reasonKey:
    | "questions"
    | "proposal"
    | "unconfirmed"
    | "failed"
    | "working"
    | "deferred"
    | "finished"
    | "drafted"
    | "cancelled";
  readonly openQuestionIds: readonly string[];
  readonly openQuestionCount: number;
  readonly at: number;
  readonly rev: number;
  /** Return-to-source conversation target, or null when the source chat was deleted. */
  readonly source: SourceReturnTarget | null;
  readonly sourceDeleted: boolean;
  readonly resultIds: readonly string[];
}

/** Guard verdict exported for #1156 (UX C02) so plan approval, deferral, and safe retry check legal state transitions. */
export interface JobTransitionGuard {
  readonly jobId: string;
  readonly from: JobBucket;
  readonly to: JobBucket;
  readonly allowed: boolean;
  readonly reason: "ok" | "open_questions_pending" | "already_finished" | "scope_mismatch" | "invalid_transition";
}

export interface TasksCounts extends WorkCounts {
  readonly inProgressJobs: number;
  readonly deferredJobs: number;
  readonly finishedJobs: number;
  readonly activeJobs: number;
}

export interface TasksProjection {
  readonly scope: WorkspaceSurfaceScope;
  readonly counts: TasksCounts;
  readonly jobs: readonly ProjectedJob[];
  readonly byBucket: Readonly<Record<JobBucket, readonly ProjectedJob[]>>;
  readonly openQuestionIds: readonly string[];
  readonly resultIds: readonly string[];
}

export interface TasksProjectionInput {
  readonly shopId: string;
  readonly shopName: string;
  readonly role: "owner" | "helper";
  readonly refreshSeq: number;
  readonly refreshedAt: number | null;
  readonly disambiguator?: string | null;
  readonly restricted?: boolean;
  readonly partial?: boolean;
  readonly failed?: boolean;
  readonly offline?: boolean;
  readonly jobs: readonly JobRow[];
  readonly asks: readonly Ask[];
  /** Optional explicit mapping from ask key (`${bot}:${item.id}`) to canonical job id (when multiple jobs share a member). */
  readonly askJobIds?: Readonly<Record<string, string>>;
  /** Optional mapping from job id to its originating chat key / thread id. */
  readonly jobSources?: Readonly<Record<string, { chatKey: string; threadId?: string }>>;
  /** Optional set of currently existing chat/thread keys; when provided, missing keys mark `sourceDeleted: true`. */
  readonly existingChatKeys?: ReadonlySet<string>;
  /** Distinct result ids (e.g. MadeItem ids + drafted job ids) for the workspace. */
  readonly resultIds?: readonly string[];
  /** Optional explicit mapping from job id to produced result ids. */
  readonly jobResultIds?: Readonly<Record<string, readonly string[]>>;
  /** Optional explicit deferred job ids (merged with workspace-local deferrals). */
  readonly deferredJobIds?: ReadonlySet<string>;
}

const deferredByShop = new Map<string, Set<string>>();
const updates = changes();
let version = 0;
let trackedGen = draftGen();

function touch(): void {
  version += 1;
  updates.emitSnapshot();
}

function syncGen(): void {
  const gen = draftGen();
  if (gen !== trackedGen) {
    deferredByShop.clear();
    trackedGen = gen;
    version += 1;
  }
}

/** Drop all per-workspace deferral state (called on deliberate sign-out and in tests). */
export function clearTasksProjectionState(): void {
  deferredByShop.clear();
  trackedGen = draftGen();
  touch();
}

onDraftGen(clearTasksProjectionState);

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function addBoundedSet(set: Set<string>, id: string, limit: number): void {
  if (set.has(id)) set.delete(id);
  set.add(id);
  while (set.size > limit) {
    const oldest = set.values().next().value;
    if (oldest === undefined) break;
    set.delete(oldest);
  }
}

/** Move a job into the workspace's Deferred filter (leaves active waiting/in-progress counts). */
export function deferJob(shopId: string, jobId: string): boolean {
  syncGen();
  if (!shopId || !jobId) return false;
  const existing = deferredByShop.get(shopId);
  if (existing?.has(jobId)) return false;
  const set = existing ?? new Set<string>();
  addBoundedSet(set, jobId, MAX_DEFERRED_PER_SHOP);
  setBoundedMap(deferredByShop, shopId, set, MAX_TASK_WORKSPACES);
  touch();
  return true;
}

/** Return a deferred job back to its live bucket based on current stage and open questions. */
export function undeferJob(shopId: string, jobId: string): boolean {
  syncGen();
  const set = deferredByShop.get(shopId);
  if (!set || !set.delete(jobId)) return false;
  touch();
  return true;
}

/** Whether `jobId` is explicitly deferred in `shopId`. */
export function isJobDeferred(shopId: string, jobId: string): boolean {
  syncGen();
  return deferredByShop.get(shopId)?.has(jobId) ?? false;
}

/** Read deferred job ids for `shopId`. */
export function getDeferredJobs(shopId: string): ReadonlySet<string> {
  syncGen();
  return deferredByShop.get(shopId) ?? new Set<string>();
}

/** Subscribe to deferral changes so Tasks and Home projections stay in sync. */
export function useTasksProjectionVersion(): number {
  return useSyncExternalStore(
    updates.subscribe,
    () => {
      syncGen();
      return version;
    },
    () => 0,
  );
}

const FINISHED_STAGES: ReadonlySet<JobStage> = new Set(["sent", "checked", "drafted", "partly", "cancelled"]);
const RESULT_PRODUCING_STAGES: ReadonlySet<JobStage> = new Set(["sent", "checked", "drafted", "partly"]);
const IN_PROGRESS_STAGES: ReadonlySet<JobStage> = new Set(["working", "approved"]);
const WAITING_STAGES: ReadonlySet<JobStage> = new Set(["proposed", "unconfirmed", "failed"]);

/** Pure transition check exported for #1156 (UX C02). */
export function canTransitionJob(from: JobBucket, to: JobBucket): boolean {
  if (from === to) return true;
  if (from === "finished") return to === "in_progress";
  if (from === "waiting") return to === "in_progress" || to === "deferred" || to === "finished";
  if (from === "in_progress") return to === "waiting" || to === "deferred" || to === "finished";
  if (from === "deferred") return to === "waiting" || to === "in_progress" || to === "finished";
  return false;
}

/** Validate a proposed job bucket transition against open questions and workspace scope (UX C02 #1156 seam). */
export function guardJobTransition(
  job: ProjectedJob,
  to: JobBucket,
  expectedScope?: Pick<WorkspaceSurfaceScope, "shopId" | "role">,
  currentScope?: Pick<WorkspaceSurfaceScope, "shopId" | "role">,
): JobTransitionGuard {
  if (expectedScope && currentScope && (expectedScope.shopId !== currentScope.shopId || expectedScope.role !== currentScope.role)) {
    return { jobId: job.id, from: job.bucket, to, allowed: false, reason: "scope_mismatch" };
  }
  if (job.bucket === "finished" && to !== "in_progress" && to !== "finished") {
    return { jobId: job.id, from: job.bucket, to, allowed: false, reason: "already_finished" };
  }
  if (job.openQuestionCount > 0 && (to === "in_progress" || to === "finished")) {
    return { jobId: job.id, from: job.bucket, to, allowed: false, reason: "open_questions_pending" };
  }
  if (!canTransitionJob(job.bucket, to)) {
    return { jobId: job.id, from: job.bucket, to, allowed: false, reason: "invalid_transition" };
  }
  return { jobId: job.id, from: job.bucket, to, allowed: true, reason: "ok" };
}

/** Counts may only be compared when both snapshots belong to the exact same shop, role, and refresh boundary (#1155). */
export function canCompareScopes(a: WorkspaceSurfaceScope, b: WorkspaceSurfaceScope): boolean {
  return a.shopId === b.shopId && a.role === b.role && a.refreshSeq === b.refreshSeq;
}

/** Compare two projections' counts only within the same shop, role, and refresh boundary; returns null otherwise. */
export function compareTasksCounts(
  a: Pick<TasksProjection, "scope" | "counts">,
  b: Pick<TasksProjection, "scope" | "counts">,
): {
  readonly waitingJobsDelta: number;
  readonly openDecisionsDelta: number;
  readonly unreadResultsDelta: number;
  readonly activeJobsDelta: number;
} | null {
  if (!canCompareScopes(a.scope, b.scope)) return null;
  return {
    waitingJobsDelta: b.counts.waitingJobs - a.counts.waitingJobs,
    openDecisionsDelta: b.counts.openDecisions - a.counts.openDecisions,
    unreadResultsDelta: b.counts.unreadResults - a.counts.unreadResults,
    activeJobsDelta: b.counts.activeJobs - a.counts.activeJobs,
  };
}

/** Guard against out-of-order snapshots for the same workspace: drops any snapshot with a lower `refreshSeq`. */
export function applyTasksSnapshot(prev: TasksProjection | null, next: TasksProjection): TasksProjection {
  if (!prev) return next;
  if (prev.scope.shopId !== next.scope.shopId || prev.scope.role !== next.scope.role) return next;
  if (next.scope.refreshSeq < prev.scope.refreshSeq) return prev;
  return next;
}

function dedupeJobs(jobs: readonly JobRow[]): JobRow[] {
  const byId = new Map<string, JobRow>();
  for (const job of jobs) {
    if (!job.id) continue;
    const prev = byId.get(job.id);
    if (!prev) {
      byId.set(job.id, job);
      continue;
    }
    const prevRev = prev.rev ?? 0;
    const nextRev = job.rev ?? 0;
    if (nextRev > prevRev || (nextRev === prevRev && job.at >= prev.at)) {
      byId.set(job.id, job);
    }
  }
  return [...byId.values()];
}

function dedupeAsks(asks: readonly Ask[]): Array<{ key: string; ask: Ask }> {
  const byKey = new Map<string, Ask>();
  for (const ask of asks) {
    const key = `${ask.bot}:${ask.item.id}`;
    const prev = byKey.get(key);
    if (!prev || ask.ts >= prev.ts) byKey.set(key, ask);
  }
  return [...byKey.entries()].map(([key, ask]) => ({ key, ask }));
}

function resolveBucketAndReason(
  stage: JobStage,
  openQuestionCount: number,
  deferred: boolean,
): { bucket: JobBucket; reasonKey: ProjectedJob["reasonKey"] } {
  if (deferred) {
    return { bucket: "deferred", reasonKey: "deferred" };
  }
  if (openQuestionCount > 0) {
    return { bucket: "waiting", reasonKey: "questions" };
  }
  if (stage === "paused") {
    return { bucket: "deferred", reasonKey: "deferred" };
  }
  if (WAITING_STAGES.has(stage)) {
    const reasonKey = stage === "failed" ? "failed" : stage === "unconfirmed" ? "unconfirmed" : "proposal";
    return { bucket: "waiting", reasonKey };
  }
  if (IN_PROGRESS_STAGES.has(stage)) {
    return { bucket: "in_progress", reasonKey: "working" };
  }
  if (stage === "drafted") {
    return { bucket: "finished", reasonKey: "drafted" };
  }
  if (stage === "cancelled") {
    return { bucket: "finished", reasonKey: "cancelled" };
  }
  return { bucket: "finished", reasonKey: "finished" };
}

export interface JobChatSource {
  readonly chatKey: string;
  readonly threadId?: string;
}

/** Populates `{ [jobId]: { chatKey, threadId? } }` from chats' given-work (`kind === "given"`) items (item 383i).
 *  Prefers an own thread (`fold:<bot>:<thread>`) over a main chat when both hold the same job id. */
export function jobSourcesFromChats(
  chats: Readonly<Record<string, { readonly items: readonly { readonly kind: string; readonly job?: { readonly id?: string } }[] }>>,
): Record<string, JobChatSource> {
  const out = Object.create(null) as Record<string, JobChatSource>;
  for (const [chatKey, chat] of Object.entries(chats)) {
    if (!isSafeKey(chatKey) || !chat || !Array.isArray(chat.items)) continue;
    let threadId: string | undefined;
    if (chatKey.startsWith("fold:")) {
      const colon = chatKey.indexOf(":", 5);
      if (colon > 5 && colon < chatKey.length - 1) {
        threadId = chatKey.slice(colon + 1);
      }
    }
    for (const item of chat.items) {
      if (item.kind !== "given") continue;
      const jobId = item.job?.id;
      if (typeof jobId !== "string" || !jobId || !isSafeKey(jobId)) continue;
      const existing = Object.hasOwn(out, jobId) ? out[jobId] : undefined;
      if (!existing || (!existing.threadId && threadId)) {
        out[jobId] = threadId ? { chatKey, threadId } : { chatKey };
      }
    }
  }
  return out;
}

/** Finds the originating chat source for a single `jobId` without building a full map across all jobs (item 383i). */
export function findJobSourceInChats(
  chats: Readonly<Record<string, { readonly items: readonly { readonly kind: string; readonly job?: { readonly id?: string } }[] }>>,
  jobId: string,
): JobChatSource | null {
  if (!jobId || !isSafeKey(jobId)) return null;
  let found: JobChatSource | null = null;
  for (const [chatKey, chat] of Object.entries(chats)) {
    if (!isSafeKey(chatKey) || !chat || !Array.isArray(chat.items)) continue;
    if (!chat.items.some((item) => item.kind === "given" && item.job?.id === jobId)) continue;
    let threadId: string | undefined;
    if (chatKey.startsWith("fold:")) {
      const colon = chatKey.indexOf(":", 5);
      if (colon > 5 && colon < chatKey.length - 1) threadId = chatKey.slice(colon + 1);
    }
    if (threadId) return { chatKey, threadId };
    found ??= { chatKey };
  }
  return found;
}

/** Build the single keyed Tasks projection for one workspace, role, and refresh boundary. */
export function projectTasks(input: TasksProjectionInput): TasksProjection {
  syncGen();
  const shopId = input.shopId;
  const uniqueJobs = dedupeJobs(input.jobs);
  const uniqueAsks = dedupeAsks(input.asks);

  // Attach distinct open question keys to their canonical job id without ever turning 2 questions into 2 jobs.
  const questionsByJob = new Map<string, Set<string>>();
  const nonFinishedByBot = new Map<string, JobRow[]>();
  for (const job of uniqueJobs) {
    if (!FINISHED_STAGES.has(job.stage)) {
      const list = nonFinishedByBot.get(job.bot) ?? [];
      list.push(job);
      nonFinishedByBot.set(job.bot, list);
    }
  }
  for (const list of nonFinishedByBot.values()) {
    list.sort((a, b) => b.at - a.at);
  }

  const jobIds = new Set(uniqueJobs.map((j) => j.id));
  const unmatchedAsks: Array<{ key: string; ask: Ask }> = [];
  for (const entry of uniqueAsks) {
    const explicitJobId = input.askJobIds?.[entry.key];
    let targetJobId: string | null = explicitJobId && jobIds.has(explicitJobId) ? explicitJobId : null;
    if (!targetJobId) {
      const candidates = nonFinishedByBot.get(entry.ask.bot);
      const proposed = candidates?.find((j) => j.stage === "proposed" || j.stage === "unconfirmed");
      targetJobId = proposed?.id ?? candidates?.[0]?.id ?? null;
    }
    if (targetJobId) {
      const set = questionsByJob.get(targetJobId) ?? new Set<string>();
      set.add(entry.key);
      questionsByJob.set(targetJobId, set);
    } else {
      unmatchedAsks.push(entry);
    }
  }

  const storedDeferred = deferredByShop.get(shopId);
  const allResultIds = new Set<string>(input.resultIds ?? []);
  const projected: ProjectedJob[] = [];

  for (const job of uniqueJobs) {
    const openQuestionIds = [...(questionsByJob.get(job.id) ?? [])];
    const deferred = Boolean(storedDeferred?.has(job.id) || input.deferredJobIds?.has(job.id));
    const { bucket, reasonKey } = resolveBucketAndReason(job.stage, openQuestionIds.length, deferred);

    const explicitSource = input.jobSources?.[job.id];
    const chatKey = explicitSource?.chatKey ?? job.bot;
    const threadId = explicitSource?.threadId;
    const sourceDeleted = Boolean(input.existingChatKeys && !input.existingChatKeys.has(chatKey));
    const source: SourceReturnTarget | null = sourceDeleted
      ? null
      : { shopId, chatKey, ...(threadId ? { threadId } : {}) };

    const explicitResults = input.jobResultIds?.[job.id] ?? [];
    const jobResults = new Set<string>(explicitResults);
    if (RESULT_PRODUCING_STAGES.has(job.stage) && jobResults.size === 0) {
      jobResults.add(jobResult(job.id));
    }
    for (const rid of jobResults) allResultIds.add(rid);

    projected.push({
      id: job.id,
      title: job.title,
      bot: job.bot,
      stage: job.stage,
      bucket,
      reasonKey,
      openQuestionIds,
      openQuestionCount: openQuestionIds.length,
      at: job.at,
      rev: job.rev ?? 0,
      source,
      sourceDeleted,
      resultIds: [...jobResults],
    });
  }

  // Direct chat asks that belong to no explicit JobRow group by originating bot/chat into one waiting job per chat.
  if (unmatchedAsks.length > 0) {
    const byBot = new Map<string, Array<{ key: string; ask: Ask }>>();
    for (const entry of unmatchedAsks) {
      const list = byBot.get(entry.ask.bot) ?? [];
      list.push(entry);
      byBot.set(entry.ask.bot, list);
    }
    for (const [bot, list] of byBot) {
      const id = `ask-chat:${bot}`;
      const deferred = Boolean(storedDeferred?.has(id) || input.deferredJobIds?.has(id));
      const openQuestionIds = list.map((e) => e.key);
      const newestTs = list.reduce((m, e) => Math.max(m, e.ask.ts), 0);
      const firstTitle = list[0]?.ask.item.kind === "approval" ? list[0].ask.item.title : list[0]?.ask.item.question ?? bot;
      const sourceDeleted = Boolean(input.existingChatKeys && !input.existingChatKeys.has(bot));
      projected.push({
        id,
        title: firstTitle,
        bot,
        stage: "proposed",
        bucket: deferred ? "deferred" : "waiting",
        reasonKey: deferred ? "deferred" : "questions",
        openQuestionIds,
        openQuestionCount: openQuestionIds.length,
        at: newestTs,
        rev: 0,
        source: sourceDeleted ? null : { shopId, chatKey: bot },
        sourceDeleted,
        resultIds: [],
      });
    }
  }

  projected.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));

  const byBucket: Record<JobBucket, ProjectedJob[]> = {
    waiting: [],
    in_progress: [],
    deferred: [],
    finished: [],
  };
  for (const job of projected) {
    byBucket[job.bucket].push(job);
  }

  const openQuestionIds = uniqueAsks.map((e) => e.key);
  const resultIds = [...allResultIds];
  const unreadResults = countUnreadResults(shopId, resultIds);

  const hasContent = projected.length > 0 || openQuestionIds.length > 0 || resultIds.length > 0;
  const status: SurfaceFreshness = input.failed
    ? "failed"
    : input.partial
      ? "partial"
      : input.restricted
        ? "restricted"
        : input.offline
          ? "stale"
          : hasContent
            ? "live"
            : "empty";

  const scope: WorkspaceSurfaceScope = {
    shopId,
    shopName: input.shopName,
    role: input.role,
    refreshSeq: input.refreshSeq,
    refreshedAt: input.refreshedAt,
    status,
    disambiguator: input.disambiguator ?? null,
  };

  const counts: TasksCounts = {
    waitingJobs: byBucket.waiting.length,
    inProgressJobs: byBucket.in_progress.length,
    deferredJobs: byBucket.deferred.length,
    finishedJobs: byBucket.finished.length,
    activeJobs: byBucket.waiting.length + byBucket.in_progress.length,
    openDecisions: openQuestionIds.length,
    unreadResults,
  };

  return {
    scope,
    counts,
    jobs: projected,
    byBucket,
    openQuestionIds,
    resultIds,
  };
}
