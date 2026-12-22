// Plan review before starting, monotonic JobTransitionGuard, and interrupted-step recovery rules (UX C02, #1156).
//
// Consumes `ProjectedJob`, `JobTransitionGuard`, `SourceReturnTarget`, `WorkspaceSurfaceScope`, `canTransitionJob`, and
// `guardJobTransition` from `../pages/tasksProjection` (UX C01 #1155 seam).
//
// Safety invariants enforced here:
// 1. A plan approval NEVER grants photo access, publication, spending, or standing permission. Every privileged permission
//    is normalized with `grantedByPlan: false` and `requiresSeparateApproval: true` so external actions always settle once
//    through `@manut/approval-core` in Needs you.
// 2. Editing a plan bumps `planRev` monotonically and invalidates the old Start action until the new revision is confirmed.
// 3. Repeating Start (double-click or retry after a lost reply) shares one deterministic `startKey` bound to
//    `(shopId, planId, planRev)` and creates strictly one logical `jobId` carrying `SourceReturnTarget`.
// 4. `applyMonotonicJobUpdate` rejects late or out-of-order reads that would resurrect a stopped/cancelled job or regress
//    a job's revision/timestamp, honoring confirmed stop fences across canvas unmounts and reopens.
// 5. `evaluateJobRecovery` preserves completed prior step evidence, locks retry/restart whenever an external action is
//    unconfirmed (`reconcile_first` -> zero duplicate external actions), explains unavailable controls honestly, and pins
//    results to their exact version (`rev` + `at`).
// 6. All module-level caches are workspace-scoped, bounded by named constants, and cleared on sign-out (`onDraftGen`).
import { useSyncExternalStore } from "react";
import { maskSecrets } from "@manut/mask-secrets";
import { draftGen, onDraftGen } from "../app/draftScope";
import { changes } from "../lib/changes";
import type { Key } from "../i18n";
import type { Job, JobStage } from "../runtime/mission";
import {
  canTransitionJob,
  guardJobTransition,
  type JobBucket,
  type JobTransitionGuard,
  type ProjectedJob,
  type SourceReturnTarget,
  type WorkspaceSurfaceScope,
} from "../pages/tasksProjection";
import { canvasSteps, isExternalStepTool, jobEnded, preservedStepEvidence, type PreservedStepEvidence } from "./steps";
import type { StoppedJobFence } from "./stopQueue";

export type { JobBucket, JobTransitionGuard, ProjectedJob, SourceReturnTarget, WorkspaceSurfaceScope };

/** Maximum workspaces held in plan review and source-return registries. */
export const MAX_PLAN_WORKSPACES = 20;
/** Maximum plan drafts held per workspace before evicting the oldest entry. */
export const MAX_PLANS_PER_SHOP = 64;
/** Maximum idempotent Start records held per workspace. */
export const MAX_START_RECORDS_PER_SHOP = 128;
/** Maximum steps allowed on a reviewable plan draft. */
export const MAX_PLAN_STEPS = 32;
/** Maximum sources listed on a reviewable plan draft. */
export const MAX_PLAN_SOURCES = 16;
/** Maximum permission disclosures listed on a reviewable plan draft. */
export const MAX_PLAN_PERMISSIONS = 16;
/** Maximum UTF-16 length of any plan text field (title, goal, output, source, step). */
export const MAX_PLAN_TEXT_CHARS = 400;

/** Permission kinds disclosed during plan review. Privileged kinds NEVER become granted by starting a plan. */
export type PlanPermissionKind =
  | "read_context"
  | "draft_only"
  | "external_message"
  | "public_post"
  | "photo_access"
  | "spending"
  | "standing_permission";

/** Privileged permissions that plan approval is strictly forbidden from granting. */
export const FORBIDDEN_PLAN_GRANTS: ReadonlySet<PlanPermissionKind> = new Set([
  "external_message",
  "public_post",
  "photo_access",
  "spending",
  "standing_permission",
]);

export interface PlanPermission {
  readonly id: string;
  readonly kind: PlanPermissionKind;
  readonly label: string;
  /** Always false: starting a plan never grants any permission automatically. */
  readonly grantedByPlan: false;
  /** True for every privileged or external permission, which always asks separately through approval-core. */
  readonly requiresSeparateApproval: boolean;
}

export interface PlanStep {
  readonly id: string;
  readonly title: string;
  readonly externalEffect: boolean;
}

export type PlanDraftStatus = "review" | "starting" | "unconfirmed_start" | "started";

export interface PlanDraft {
  readonly planId: string;
  readonly shopId: string;
  readonly planRev: number;
  /** Revision explicitly reviewed by the user; any edit bumps `planRev` past `reviewedRev`, invalidating Start. */
  readonly reviewedRev: number;
  readonly title: string;
  readonly goal: string;
  readonly member: string;
  readonly memberName: string;
  readonly sources: readonly string[];
  readonly expectedOutput: string;
  readonly permissions: readonly PlanPermission[];
  readonly steps: readonly PlanStep[];
  /** Source conversation target carried onto the created job so return navigation stays intact. */
  readonly source: SourceReturnTarget;
  readonly sourceDeleted: boolean;
  readonly status: PlanDraftStatus;
  readonly startedJobId: string | null;
  /** Deterministic idempotency key bound to `(shopId, planId, planRev)`. */
  readonly startKey: string;
  readonly updatedAt: number;
}

export interface CreatePlanInput {
  readonly planId: string;
  readonly shopId: string;
  readonly title: string;
  readonly goal: string;
  readonly member: string;
  readonly memberName: string;
  readonly sources: readonly string[];
  readonly expectedOutput: string;
  readonly permissions: readonly {
    readonly id?: string;
    readonly kind: PlanPermissionKind;
    readonly label: string;
    readonly grantedByPlan?: boolean;
  }[];
  readonly steps: readonly {
    readonly id?: string;
    readonly title: string;
    readonly externalEffect?: boolean;
  }[];
  readonly source: SourceReturnTarget;
  readonly sourceDeleted?: boolean;
  readonly nowSec?: number;
}

export interface PlanRevisionPatch {
  readonly title?: string;
  readonly goal?: string;
  readonly member?: string;
  readonly memberName?: string;
  readonly sources?: readonly string[];
  readonly expectedOutput?: string;
  readonly steps?: readonly { readonly id?: string; readonly title: string; readonly externalEffect?: boolean }[];
}

export interface PlanStartAvailability {
  readonly owner: boolean;
  readonly offline: boolean;
  readonly teamPaused: boolean;
  readonly memberPaused: boolean;
  readonly memberRemoved: boolean;
}

export type PlanStartRefusal =
  | "plan_revised"
  | "invalid_plan"
  | "forbidden_grant"
  | "offline"
  | "owner_only"
  | "team_paused"
  | "member_paused"
  | "member_removed"
  | "start_unconfirmed"
  | "start_failed";

export type PlanStartOutcome =
  | {
      readonly ok: true;
      readonly jobId: string;
      readonly already: boolean;
      readonly startKey: string;
      readonly planRev: number;
      readonly source: SourceReturnTarget;
    }
  | {
      readonly ok: false;
      readonly reason: PlanStartRefusal;
      readonly currentRev: number;
      readonly startKey: string;
      readonly message?: string;
    };

export interface JobSourceRecord {
  readonly jobId: string;
  readonly shopId: string;
  readonly planId: string;
  readonly planRev: number;
  readonly source: SourceReturnTarget;
  readonly sourceDeleted: boolean;
}

/** Deterministic idempotency key for starting one exact plan revision in one workspace. */
export function planStartKey(shopId: string, planId: string, planRev: number): string {
  return `plan-start:${shopId}:${planId}:rev-${planRev}`;
}

/** Masks secrets and clamps plan text fields so untrusted or pasted text stays safe and bounded. */
function cleanPlanText(raw: string): string {
  const masked = maskSecrets(raw).trim();
  return masked.length > MAX_PLAN_TEXT_CHARS ? masked.slice(0, MAX_PLAN_TEXT_CHARS) : masked;
}

/** Normalizes a disclosed permission, unconditionally refusing any plan-level grant of privileged capabilities. */
export function normalizePlanPermission(
  raw: { id?: string; kind: PlanPermissionKind; label: string; grantedByPlan?: boolean },
  index: number,
): PlanPermission {
  const requiresSeparateApproval = FORBIDDEN_PLAN_GRANTS.has(raw.kind);
  return {
    id: raw.id?.trim() || `perm-${index + 1}`,
    kind: raw.kind,
    label: cleanPlanText(raw.label),
    grantedByPlan: false,
    requiresSeparateApproval,
  };
}

/** Runtime safety check proving that a plan grants zero privileged permissions on Start. */
export function planGrantsPrivilegedPermission(plan: Pick<PlanDraft, "permissions">): boolean {
  return plan.permissions.some((p) => {
    const rawGranted = (p as { grantedByPlan?: unknown }).grantedByPlan === true;
    return rawGranted || (FORBIDDEN_PLAN_GRANTS.has(p.kind) && !p.requiresSeparateApproval);
  });
}

function normalizeSteps(
  raw: readonly { id?: string; title: string; externalEffect?: boolean }[],
): PlanStep[] {
  const out: PlanStep[] = [];
  for (let i = 0; i < raw.length && out.length < MAX_PLAN_STEPS; i++) {
    const title = cleanPlanText(raw[i].title);
    if (!title) continue;
    out.push({
      id: raw[i].id?.trim() || `step-${out.length + 1}`,
      title,
      externalEffect: Boolean(raw[i].externalEffect),
    });
  }
  return out;
}

function normalizeSources(raw: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < raw.length && out.length < MAX_PLAN_SOURCES; i++) {
    const cleaned = cleanPlanText(raw[i]);
    if (cleaned) out.push(cleaned);
  }
  return out;
}

/** Builds a reviewable plan draft at Rev 1 with masked inputs and normalized non-granting permission disclosures. */
export function createPlanDraft(input: CreatePlanInput): PlanDraft {
  const planRev = 1;
  const permissions: PlanPermission[] = [];
  for (let i = 0; i < input.permissions.length && permissions.length < MAX_PLAN_PERMISSIONS; i++) {
    const norm = normalizePlanPermission(input.permissions[i], i);
    if (norm.label) permissions.push(norm);
  }
  return {
    planId: input.planId.trim(),
    shopId: input.shopId,
    planRev,
    reviewedRev: planRev,
    title: cleanPlanText(input.title),
    goal: cleanPlanText(input.goal),
    member: input.member.trim(),
    memberName: cleanPlanText(input.memberName) || input.member.trim(),
    sources: normalizeSources(input.sources),
    expectedOutput: cleanPlanText(input.expectedOutput),
    permissions,
    steps: normalizeSteps(input.steps),
    source: {
      shopId: input.shopId,
      chatKey: input.source.chatKey,
      ...(input.source.threadId ? { threadId: input.source.threadId } : {}),
    },
    sourceDeleted: Boolean(input.sourceDeleted),
    status: "review",
    startedJobId: null,
    startKey: planStartKey(input.shopId, input.planId.trim(), planRev),
    updatedAt: input.nowSec ?? Math.floor(Date.now() / 1000),
  };
}

/** Applies a user revision before starting: bumps `planRev`, leaves `reviewedRev` behind so the prior Start is invalidated,
 *  and refuses edits once the plan is already starting or started. */
export function revisePlanDraft(plan: PlanDraft, patch: PlanRevisionPatch, nowSec = Math.floor(Date.now() / 1000)): PlanDraft {
  if (plan.status === "started" || plan.status === "starting") return plan;
  const nextTitle = patch.title !== undefined ? cleanPlanText(patch.title) : plan.title;
  const nextGoal = patch.goal !== undefined ? cleanPlanText(patch.goal) : plan.goal;
  const nextMember = patch.member !== undefined ? patch.member.trim() : plan.member;
  const nextMemberName = patch.memberName !== undefined ? cleanPlanText(patch.memberName) : plan.memberName;
  const nextSources = patch.sources !== undefined ? normalizeSources(patch.sources) : plan.sources;
  const nextOutput = patch.expectedOutput !== undefined ? cleanPlanText(patch.expectedOutput) : plan.expectedOutput;
  const nextSteps = patch.steps !== undefined ? normalizeSteps(patch.steps) : plan.steps;

  const changed =
    nextTitle !== plan.title ||
    nextGoal !== plan.goal ||
    nextMember !== plan.member ||
    nextMemberName !== plan.memberName ||
    nextOutput !== plan.expectedOutput ||
    nextSources.length !== plan.sources.length ||
    nextSources.some((s, i) => s !== plan.sources[i]) ||
    nextSteps.length !== plan.steps.length ||
    nextSteps.some((s, i) => s.title !== plan.steps[i]?.title || s.externalEffect !== plan.steps[i]?.externalEffect);

  if (!changed) return plan;

  const nextRev = plan.planRev + 1;
  return {
    ...plan,
    planRev: nextRev,
    // Keep reviewedRev at the older revision so any Start bound to the previous revision is invalidated immediately.
    reviewedRev: plan.reviewedRev,
    title: nextTitle,
    goal: nextGoal,
    member: nextMember,
    memberName: nextMemberName || nextMember,
    sources: nextSources,
    expectedOutput: nextOutput,
    steps: nextSteps,
    status: "review",
    startKey: planStartKey(plan.shopId, plan.planId, nextRev),
    updatedAt: nowSec,
  };
}

/** Marks the current `planRev` as explicitly reviewed so Start becomes active for that exact revision. */
export function confirmPlanRevision(plan: PlanDraft, seenRev: number): PlanDraft {
  if (plan.status === "started" || seenRev !== plan.planRev) return plan;
  return { ...plan, reviewedRev: plan.planRev };
}

/** Whether Start is currently valid for `seenRev` on `plan`. */
export function isPlanStartValid(plan: PlanDraft, seenRev: number = plan.reviewedRev): boolean {
  if (plan.status === "started" || plan.status === "starting") return false;
  if (seenRev !== plan.planRev || plan.reviewedRev !== plan.planRev) return false;
  if (!plan.goal.trim() || plan.steps.length === 0) return false;
  if (planGrantsPrivilegedPermission(plan)) return false;
  return true;
}

/** Explains honestly why Start is unavailable right now, or returns null when Start can proceed. */
export function planStartRefusal(
  plan: PlanDraft,
  seenRev: number,
  availability: PlanStartAvailability,
): PlanStartRefusal | null {
  if (planGrantsPrivilegedPermission(plan)) return "forbidden_grant";
  if (!availability.owner) return "owner_only";
  if (availability.offline) return "offline";
  if (availability.teamPaused) return "team_paused";
  if (availability.memberRemoved) return "member_removed";
  if (availability.memberPaused) return "member_paused";
  if (seenRev !== plan.planRev || plan.reviewedRev !== plan.planRev) return "plan_revised";
  if (!plan.goal.trim() || plan.steps.length === 0) return "invalid_plan";
  return null;
}

// ---- Workspace-scoped bounded plan, start-idempotency, and job-source registries ---------------------------------------

interface StartRecord {
  readonly startKey: string;
  readonly planId: string;
  readonly planRev: number;
  readonly jobId: string;
  readonly source: SourceReturnTarget;
}

const plansByShop = new Map<string, Map<string, PlanDraft>>();
const startsByShop = new Map<string, Map<string, StartRecord>>();
const inFlightStarts = new Map<string, Promise<PlanStartOutcome>>();
const jobSourcesByShop = new Map<string, Map<string, JobSourceRecord>>();
const planStartersByShop = new Map<string, RunPlanStart>();
const updates = changes();
let storeVersion = 0;
let trackedGen = draftGen();

function touch(): void {
  storeVersion += 1;
  updates.emitSnapshot();
}

function syncGen(): void {
  const gen = draftGen();
  if (gen !== trackedGen) {
    plansByShop.clear();
    startsByShop.clear();
    inFlightStarts.clear();
    jobSourcesByShop.clear();
    planStartersByShop.clear();
    trackedGen = gen;
    storeVersion += 1;
  }
}

/** Clears all per-workspace plan drafts, idempotent start records, and job source links (sign-out and test teardown). */
export function clearPlanState(): void {
  plansByShop.clear();
  startsByShop.clear();
  inFlightStarts.clear();
  jobSourcesByShop.clear();
  planStartersByShop.clear();
  trackedGen = draftGen();
  touch();
}

onDraftGen(clearPlanState);

function normShop(shopId: string | null | undefined): string {
  return shopId ?? "";
}

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function shopBucket<V>(outer: Map<string, Map<string, V>>, shopId: string): Map<string, V> {
  const existing = outer.get(shopId);
  if (existing) {
    // Refresh workspace LRU position so active workspaces stay resident within MAX_PLAN_WORKSPACES.
    outer.delete(shopId);
    outer.set(shopId, existing);
    return existing;
  }
  const fresh = new Map<string, V>();
  setBoundedMap(outer, shopId, fresh, MAX_PLAN_WORKSPACES);
  return fresh;
}

/** Registers or updates a workspace-scoped plan draft in the bounded registry so JobCanvas can render PlanReview. */
export function savePlanDraft(draft: PlanDraft): PlanDraft {
  syncGen();
  const key = normShop(draft.shopId);
  const bucket = shopBucket(plansByShop, key);
  setBoundedMap(bucket, draft.planId, draft, MAX_PLANS_PER_SHOP);
  touch();
  return draft;
}

/** Reads a registered plan draft for `(shopId, planId)`, or null when absent. */
export function getPlanDraft(shopId: string | null | undefined, planId: string): PlanDraft | null {
  syncGen();
  return plansByShop.get(normShop(shopId))?.get(planId) ?? null;
}

/** Subscribes a React component to changes on one workspace-scoped plan draft. */
export function usePlanDraft(shopId: string | null | undefined, planId: string | null): PlanDraft | null {
  return useSyncExternalStore(
    updates.subscribe,
    () => (planId ? getPlanDraft(shopId, planId) : null),
    () => (planId ? getPlanDraft(shopId, planId) : null),
  );
}

/** Records the originating chat return target (`SourceReturnTarget`) for a created job within its workspace. */
export function recordJobSourceTarget(record: JobSourceRecord): void {
  syncGen();
  const key = normShop(record.shopId);
  const bucket = shopBucket(jobSourcesByShop, key);
  setBoundedMap(bucket, record.jobId, record, MAX_PLANS_PER_SHOP);
  touch();
}

/** Reads the originating chat return target recorded for `(shopId, jobId)`, or null when absent. */
export function getJobSourceTarget(shopId: string | null | undefined, jobId: string): JobSourceRecord | null {
  syncGen();
  return jobSourcesByShop.get(normShop(shopId))?.get(jobId) ?? null;
}

/** Subscribes a React component to the source-return target of `(shopId, jobId)`. */
export function useJobSourceTarget(shopId: string | null | undefined, jobId: string | null): JobSourceRecord | null {
  return useSyncExternalStore(
    updates.subscribe,
    () => (jobId ? getJobSourceTarget(shopId, jobId) : null),
    () => (jobId ? getJobSourceTarget(shopId, jobId) : null),
  );
}

export type RunPlanStart = (req: {
  readonly plan: PlanDraft;
  readonly startKey: string;
}) => Promise<{ readonly jobId: string; readonly already?: boolean }>;

/** Registers a workspace-scoped starter callback invoked when a PlanReview inside JobCanvas starts a plan (#1156). */
export function registerPlanStarter(shopId: string | null | undefined, starter: RunPlanStart | null): void {
  syncGen();
  const key = normShop(shopId);
  if (starter) setBoundedMap(planStartersByShop, key, starter, MAX_PLAN_WORKSPACES);
  else planStartersByShop.delete(key);
}

/** Reads the workspace-scoped plan starter callback, or null when none is registered. */
export function getPlanStarter(shopId: string | null | undefined): RunPlanStart | null {
  syncGen();
  return planStartersByShop.get(normShop(shopId)) ?? null;
}

/** Starts a plan idempotently for `(shopId, planId, seenRev)`:
 *  - Rejects stale revisions (edit invalidated old Start) and unavailable states honestly.
 *  - Deduplicates concurrent duplicate clicks AND retries after lost replies onto strictly one logical `jobId`.
 *  - Preserves and records `SourceReturnTarget` on the created job. */
export async function startPlanIdempotent(
  plan: PlanDraft,
  seenRev: number,
  availability: PlanStartAvailability,
  runStart: RunPlanStart,
): Promise<PlanStartOutcome> {
  syncGen();
  const shop = normShop(plan.shopId);
  const startGen = trackedGen;

  // Read the freshest stored draft when registered so a concurrent edit always invalidates an older Start press.
  const latest = plansByShop.get(shop)?.get(plan.planId) ?? plan;
  const starts = shopBucket(startsByShop, shop);

  // If this exact plan already created its logical job, return that exact jobId without starting a second one.
  if (latest.startedJobId) {
    return {
      ok: true,
      jobId: latest.startedJobId,
      already: true,
      startKey: latest.startKey,
      planRev: latest.planRev,
      source: latest.source,
    };
  }
  const existingByKey = starts.get(latest.startKey);
  if (existingByKey) {
    return {
      ok: true,
      jobId: existingByKey.jobId,
      already: true,
      startKey: existingByKey.startKey,
      planRev: existingByKey.planRev,
      source: existingByKey.source,
    };
  }

  const refused = planStartRefusal(latest, seenRev, availability);
  if (refused) {
    return { ok: false, reason: refused, currentRev: latest.planRev, startKey: latest.startKey };
  }

  const flightKey = `${shop}\0${latest.startKey}`;
  const inFlight = inFlightStarts.get(flightKey);
  if (inFlight) return inFlight;

  const startingDraft: PlanDraft = { ...latest, status: "starting" };
  if (plansByShop.get(shop)?.has(latest.planId)) savePlanDraft(startingDraft);

  const run = (async (): Promise<PlanStartOutcome> => {
    try {
      const created = await runStart({ plan: startingDraft, startKey: latest.startKey });
      // Drop late responses if sign-out reset draftGen while the request was in flight.
      if (draftGen() !== startGen) {
        return { ok: false, reason: "start_failed", currentRev: latest.planRev, startKey: latest.startKey };
      }
      const record: StartRecord = {
        startKey: latest.startKey,
        planId: latest.planId,
        planRev: latest.planRev,
        jobId: created.jobId,
        source: latest.source,
      };
      setBoundedMap(shopBucket(startsByShop, shop), latest.startKey, record, MAX_START_RECORDS_PER_SHOP);
      recordJobSourceTarget({
        jobId: created.jobId,
        shopId: latest.shopId,
        planId: latest.planId,
        planRev: latest.planRev,
        source: latest.source,
        sourceDeleted: latest.sourceDeleted,
      });
      if (plansByShop.get(shop)?.has(latest.planId)) {
        savePlanDraft({ ...startingDraft, status: "started", startedJobId: created.jobId });
      }
      return {
        ok: true,
        jobId: created.jobId,
        already: Boolean(created.already),
        startKey: latest.startKey,
        planRev: latest.planRev,
        source: latest.source,
      };
    } catch (e) {
      const code = typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : "";
      const lost = code === "disconnected" || code === "timeout" || code === "unknown" || code === "unavailable";
      if (draftGen() === startGen && plansByShop.get(shop)?.has(latest.planId)) {
        savePlanDraft({ ...startingDraft, status: lost ? "unconfirmed_start" : "review" });
      }
      const message =
        e instanceof Error
          ? e.message
          : typeof e === "object" && e !== null && "message" in e
            ? String((e as { message: unknown }).message)
            : undefined;
      return {
        ok: false,
        reason: lost ? "start_unconfirmed" : "start_failed",
        currentRev: latest.planRev,
        startKey: latest.startKey,
        ...(message ? { message } : {}),
      };
    } finally {
      inFlightStarts.delete(flightKey);
    }
  })();

  inFlightStarts.set(flightKey, run);
  return run;
}

// ---- Monotonic JobTransitionGuard consuming #1246's tasksProjection seam ----------------------------------------------

const ACTIVE_STAGES: ReadonlySet<JobStage> = new Set(["proposed", "approved", "working", "paused"]);
const TERMINAL_STAGES: ReadonlySet<JobStage> = new Set(["sent", "checked", "drafted", "cancelled"]);

/** Maps a canvas `JobStage` into `#1155`'s four Tasks buckets so `guardJobTransition` applies consistently. */
export function jobStageToBucket(stage: JobStage): JobBucket {
  if (stage === "working" || stage === "approved") return "in_progress";
  if (stage === "paused") return "deferred";
  if (stage === "proposed" || stage === "unconfirmed" || stage === "failed") return "waiting";
  return "finished";
}

/** Projects a loaded `Job` into `#1155`'s `ProjectedJob` contract for `guardJobTransition`. */
export function jobToProjectedJob(
  job: Job,
  shopId: string,
  openQuestionCount = 0,
  source: SourceReturnTarget | null = null,
): ProjectedJob {
  const bucket = jobStageToBucket(job.stage);
  const reasonKey: ProjectedJob["reasonKey"] =
    openQuestionCount > 0
      ? "questions"
      : job.stage === "paused"
        ? "deferred"
        : job.stage === "failed"
          ? "failed"
          : job.stage === "unconfirmed"
            ? "unconfirmed"
            : job.stage === "proposed"
              ? "proposal"
              : job.stage === "working" || job.stage === "approved"
                ? "working"
                : job.stage === "drafted"
                  ? "drafted"
                  : job.stage === "cancelled"
                    ? "cancelled"
                    : "finished";
  return {
    id: job.id,
    title: job.title,
    bot: job.bot,
    stage: job.stage,
    bucket,
    reasonKey,
    openQuestionIds: [],
    openQuestionCount,
    at: job.at,
    rev: job.rev ?? 0,
    source: source ?? (shopId ? { shopId, chatKey: job.bot } : null),
    sourceDeleted: false,
    resultIds: job.draft || job.stage === "sent" || job.stage === "checked" || job.stage === "drafted" ? [`job:${job.id}`] : [],
  };
}

export interface MonotonicJobUpdateOptions {
  readonly shopId?: string | null;
  readonly stoppedFence?: StoppedJobFence | null;
  readonly expectedScope?: Pick<WorkspaceSurfaceScope, "shopId" | "role">;
  readonly currentScope?: Pick<WorkspaceSurfaceScope, "shopId" | "role">;
  readonly openQuestionCount?: number;
}

export interface MonotonicJobUpdateResult {
  readonly job: Job;
  readonly accepted: boolean;
  readonly reason: "ok" | "stopped_fence" | "stale_rev" | "stale_time" | "guard_blocked" | "scope_mismatch";
  readonly guard: JobTransitionGuard | null;
}

/** Monotonic transition guard for JobCanvas loads, refreshes, and polls (#1156):
 *  - Prevents late `working`/`approved`/`proposed` events or out-of-order reads from resurrecting a stopped job.
 *  - Drops lower-revision or older-timestamp payloads for the same job id.
 *  - Validates bucket transitions through `#1155`'s `guardJobTransition` and `canTransitionJob`. */
export function applyMonotonicJobUpdate(
  prev: Job | null,
  next: Job,
  opts: MonotonicJobUpdateOptions = {},
): MonotonicJobUpdateResult {
  const shopId = opts.shopId ?? opts.currentScope?.shopId ?? "";

  if (
    opts.expectedScope &&
    opts.currentScope &&
    (opts.expectedScope.shopId !== opts.currentScope.shopId || opts.expectedScope.role !== opts.currentScope.role)
  ) {
    const projected = prev ? jobToProjectedJob(prev, shopId, opts.openQuestionCount ?? 0) : jobToProjectedJob(next, shopId);
    const guard = guardJobTransition(projected, jobStageToBucket(next.stage), opts.expectedScope, opts.currentScope);
    return { job: prev ?? next, accepted: false, reason: "scope_mismatch", guard };
  }

  // Confirmed Stop fence: a job confirmed stopped/cancelled NEVER resurrects to an active stage on the same job id
  // from a stale poll or reopened read (restarting a stopped job creates a new job id). Across a fresh mount (`prev === null`),
  // an incoming active payload is proven stale when it carries a non-advancing version (`rev <= fence.rev`) or an older
  // timestamp (`at < fence.at`); within an active mount (`prev !== null`), any active payload at or before the fence is dropped.
  if (opts.stoppedFence && ACTIVE_STAGES.has(next.stage)) {
    const versionedStale =
      opts.stoppedFence.rev !== null && next.rev !== undefined && next.rev <= opts.stoppedFence.rev;
    const strictlyOlderTime = next.at < opts.stoppedFence.at;
    const sameMountStale =
      prev !== null &&
      prev.id === next.id &&
      (next.rev === undefined || opts.stoppedFence.rev === null || next.rev <= opts.stoppedFence.rev) &&
      next.at <= opts.stoppedFence.at;
    if (versionedStale || strictlyOlderTime || sameMountStale) {
      const fenced: Job =
        prev && prev.id === next.id && prev.stage === "cancelled"
          ? prev
          : {
              ...next,
              stage: "cancelled",
              at: Math.max(next.at, opts.stoppedFence.at),
              ...(opts.stoppedFence.rev !== null ? { rev: Math.max(next.rev ?? 0, opts.stoppedFence.rev) } : {}),
              plannedSteps: undefined,
            };
      return { job: fenced, accepted: false, reason: "stopped_fence", guard: null };
    }
  }

  if (!prev || prev.id !== next.id) {
    return { job: next, accepted: true, reason: "ok", guard: null };
  }

  // Same job already confirmed cancelled: never allow an active payload to resurrect it on the same job id.
  if (prev.stage === "cancelled" && ACTIVE_STAGES.has(next.stage)) {
    return { job: prev, accepted: false, reason: "stopped_fence", guard: null };
  }

  // Revision monotonicity when revisions are provided by the runtime.
  if (prev.rev !== undefined && next.rev !== undefined && next.rev < prev.rev) {
    return { job: prev, accepted: false, reason: "stale_rev", guard: null };
  }

  // Timestamp monotonicity when revisions are equal or absent.
  const sameOrNoRev = prev.rev === undefined || next.rev === undefined || prev.rev === next.rev;
  if (sameOrNoRev && next.at < prev.at) {
    return { job: prev, accepted: false, reason: "stale_time", guard: null };
  }

  // Terminal-to-active regression at identical revision and non-advancing timestamp is stale.
  if (TERMINAL_STAGES.has(prev.stage) && ACTIVE_STAGES.has(next.stage) && sameOrNoRev && next.at <= prev.at) {
    return { job: prev, accepted: false, reason: "guard_blocked", guard: null };
  }

  const prevProjected = jobToProjectedJob(prev, shopId, opts.openQuestionCount ?? 0);
  const nextBucket = jobStageToBucket(next.stage);
  const guard = guardJobTransition(prevProjected, nextBucket, opts.expectedScope, opts.currentScope);
  if (!guard.allowed || !canTransitionJob(prevProjected.bucket, nextBucket)) {
    return { job: prev, accepted: false, reason: "guard_blocked", guard };
  }

  return { job: next, accepted: true, reason: "ok", guard };
}

// ---- Middle-Step Failure Recovery, Honest Control Availability & Versioned Results ------------------------------------

export interface JobRecoveryContext {
  readonly owner: boolean;
  readonly offline: boolean;
  readonly teamPaused: boolean;
  readonly memberPaused: boolean;
  readonly memberRemoved: boolean;
}

export interface ExactResultVersion {
  /** Short version label (e.g., "3" from `rev`, or "s3" when rev is absent). */
  readonly revLabel: string;
  readonly rev: number | null;
  readonly at: number;
  readonly traceCount: number;
  /** Exact composite key pinning one opened result snapshot so a newer revision is detectable. */
  readonly exactKey: string;
  readonly openKind: "draft" | "job";
}

export interface ControlAvailability {
  readonly supported: boolean;
  readonly available: boolean;
  readonly reasonKey: Key | null;
}

export interface JobRecoveryView {
  readonly mode: "none" | "paused" | "safe_retry" | "reconcile_first" | "member_unavailable" | "partial_done";
  readonly reconcileRequired: boolean;
  readonly preservedSteps: readonly PreservedStepEvidence[];
  readonly interruptedStep: {
    readonly index: number;
    readonly tool: string;
    readonly words: string;
    readonly isExternalEffect: boolean;
  } | null;
  readonly unavailableReasonKey: Key | null;
  readonly controls: {
    readonly stop: ControlAvailability;
    readonly pause: ControlAvailability;
    readonly resume: ControlAvailability;
    readonly retry: ControlAvailability;
    readonly skip: ControlAvailability;
    readonly restart: ControlAvailability;
  };
  readonly resultVersion: ExactResultVersion;
}

/** Builds the exact version pin for a job or draft result so opening it stays bound to that exact version (#1156). */
export function resultVersionOf(job: Pick<Job, "id" | "rev" | "at" | "trace" | "draft">): ExactResultVersion {
  const rev = typeof job.rev === "number" && Number.isFinite(job.rev) ? job.rev : null;
  const traceCount = job.trace.length;
  const revLabel = rev !== null ? String(rev) : String(Math.max(1, traceCount));
  return {
    revLabel,
    rev,
    at: job.at,
    traceCount,
    exactKey: `${job.id}:v${revLabel}@${Math.floor(job.at)}`,
    openKind: job.draft ? "draft" : "job",
  };
}

/** Computes recovery state, preserved prior step evidence, reconciliation lock, and honest control availability (#1156). */
export function evaluateJobRecovery(job: Job, ctx: JobRecoveryContext): JobRecoveryView {
  const preservedSteps = preservedStepEvidence(job);
  const steps = canvasSteps(job);
  const resultVersion = resultVersionOf(job);

  let interruptedIndex = -1;
  for (let i = job.trace.length - 1; i >= 0; i--) {
    const state = steps[i]?.state;
    if (state === "failed" || state === "stopped") {
      interruptedIndex = i;
      break;
    }
  }
  const interruptedTrace = interruptedIndex >= 0 ? job.trace[interruptedIndex] : null;
  const interruptedStep = interruptedTrace
    ? {
        index: interruptedIndex,
        tool: interruptedTrace.tool,
        words: interruptedTrace.found,
        isExternalEffect: isExternalStepTool(interruptedTrace.tool) || job.stage === "unconfirmed",
      }
    : null;

  const reconcileRequired = job.stage === "unconfirmed";
  const endedBadly = job.stage === "failed" || job.stage === "partly" || job.stage === "cancelled";

  let unavailableReasonKey: Key | null = null;
  if (!ctx.owner) unavailableReasonKey = "job.recovery.unavailableHelper";
  else if (ctx.memberRemoved) unavailableReasonKey = "job.recovery.unavailableMemberRemoved";
  else if (ctx.teamPaused) unavailableReasonKey = "job.recovery.unavailableTeamPaused";
  else if (ctx.memberPaused) unavailableReasonKey = "job.recovery.unavailableMemberPaused";
  else if (ctx.offline) unavailableReasonKey = "job.recovery.unavailableOffline";

  const canRunNext = !reconcileRequired && unavailableReasonKey === null;
  const offers = new Set(job.next ?? []);

  const mode: JobRecoveryView["mode"] = reconcileRequired
    ? "reconcile_first"
    : job.stage === "paused"
      ? "paused"
      : endedBadly && unavailableReasonKey !== null && (offers.size > 0 || job.stage === "failed" || job.stage === "cancelled")
        ? "member_unavailable"
        : job.stage === "failed" || job.stage === "cancelled"
          ? "safe_retry"
          : job.stage === "partly"
            ? "partial_done"
            : "none";

  return {
    mode,
    reconcileRequired,
    preservedSteps,
    interruptedStep,
    unavailableReasonKey,
    controls: {
      stop: {
        supported: job.stage === "working",
        available: job.stage === "working" && ctx.owner,
        reasonKey: job.stage === "working" && !ctx.owner ? "job.recovery.unavailableHelper" : null,
      },
      pause: {
        supported: !jobEnded(job.stage) && job.stage !== "paused",
        available: !jobEnded(job.stage) && job.stage !== "paused" && ctx.owner && !ctx.offline,
        reasonKey: !ctx.owner ? "job.recovery.unavailableHelper" : ctx.offline ? "job.recovery.unavailableOffline" : null,
      },
      resume: {
        supported: job.stage === "paused",
        available: job.stage === "paused" && ctx.owner && !ctx.offline,
        reasonKey:
          job.stage === "paused"
            ? !ctx.owner
              ? "job.recovery.unavailableHelper"
              : ctx.offline
                ? "job.recovery.unavailableOffline"
                : "job.recovery.pausedControl"
            : null,
      },
      retry: {
        supported: offers.has("retry"),
        available: offers.has("retry") && canRunNext,
        reasonKey: reconcileRequired ? "job.recovery.reconcileBody" : unavailableReasonKey,
      },
      skip: {
        supported: offers.has("skip"),
        available: offers.has("skip") && canRunNext,
        reasonKey: reconcileRequired ? "job.recovery.reconcileBody" : unavailableReasonKey,
      },
      restart: {
        supported: offers.has("restart"),
        available: offers.has("restart") && canRunNext,
        reasonKey: reconcileRequired ? "job.recovery.reconcileBody" : unavailableReasonKey,
      },
    },
    resultVersion,
  };
}
