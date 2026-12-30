/// Multi-member job DAG orchestration rules (item 385d).
///
/// Pure TypeScript with zero runtime dependencies so the live service (in `TenantObject` and
/// `apps/api/src/multi-job.ts`) and desktop (`apps/desktop/src/canvas/steps.ts`) share the exact
/// same dependency state machine.
///
/// Core safety invariants:
/// 1. Acyclic validated DAG: cycles, self-dependencies, unknown dependency references, duplicate
///    part ids, and oversized plans fail closed at creation time.
/// 2. Failed part stops what waits for it: when any part fails (or is cancelled), every direct and
///    transitive dependent that has not finished is immediately marked `blocked` naming the failed
///    upstream part (`blockedBy`), and is never scheduled.
/// 3. Stop stops every part: stopping the job fences the plan (`stopped: true`) and cancels every
///    `pending`, `waiting`, and `running` part in one atomic transition, returning every active
///    `taskId` so the control plane cancels every running attempt.

export const MULTI_JOB_VERSION = 1 as const;
export const MAX_MULTI_JOB_PARTS = 10;
export const MAX_MULTI_JOB_ID_CHARS = 128;
export const MAX_MULTI_JOB_TITLE_CHARS = 200;

export type PartStatus =
  | "pending"
  | "waiting"
  | "running"
  | "done"
  | "failed"
  | "blocked"
  | "cancelled"
  | "awaiting_owner";

export interface JobPartSpec {
  readonly partId: string;
  readonly member: string;
  readonly title: string;
  readonly dependsOn: readonly string[];
}

export interface JobPartState extends JobPartSpec {
  readonly status: PartStatus;
  readonly taskId?: string;
  readonly reason?: string;
  /// When `status === "blocked"`, names the upstream failed/cancelled partId that stopped this part.
  readonly blockedBy?: string;
  readonly startedAt?: number;
  readonly finishedAt?: number;
}

export interface MultiJobPlan {
  readonly version: typeof MULTI_JOB_VERSION;
  readonly groupId: string;
  readonly parts: readonly JobPartState[];
  readonly stopped: boolean;
  readonly stoppedAt?: number;
  readonly stopReason?: string;
}

export type CreateMultiJobRefusal =
  | "invalid_group_id"
  | "empty_parts"
  | "too_many_parts"
  | "invalid_part_id"
  | "duplicate_part_id"
  | "invalid_member"
  | "empty_title"
  | "self_dependency"
  | "unknown_dependency"
  | "dependency_cycle";

export type CreateMultiJobResult =
  | { readonly ok: true; readonly plan: MultiJobPlan }
  | { readonly ok: false; readonly reason: CreateMultiJobRefusal };

export interface FailurePropagationResult {
  readonly plan: MultiJobPlan;
  readonly blockedPartIds: readonly string[];
  readonly cancelledTaskIds: readonly string[];
}

export interface StopMultiJobResult {
  readonly plan: MultiJobPlan;
  readonly cancelledPartIds: readonly string[];
  readonly cancelledTaskIds: readonly string[];
}

export type MultiJobStage = "working" | "done" | "failed" | "cancelled" | "proposed" | "partly";

export interface MultiJobSummary {
  readonly groupId: string;
  readonly stage: MultiJobStage;
  readonly stopped: boolean;
  readonly total: number;
  readonly done: number;
  readonly running: number;
  readonly waiting: number;
  readonly failed: number;
  readonly blocked: number;
  readonly cancelled: number;
  readonly awaitingOwner: number;
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const CONTROL_AND_BIDI = /[\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069]+/gu;

const isSafeId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_MULTI_JOB_ID_CHARS && SAFE_ID.test(value);

/// Detects cycles across `specs` using DFS three-color marking (0 = unvisited, 1 = visiting, 2 = done).
function hasDependencyCycle(specs: readonly JobPartSpec[]): boolean {
  const depsById = new Map<string, readonly string[]>(specs.map((s) => [s.partId, s.dependsOn]));
  const color = new Map<string, 0 | 1 | 2>();
  const visit = (id: string): boolean => {
    const state = color.get(id) ?? 0;
    if (state === 1) return true;
    if (state === 2) return false;
    color.set(id, 1);
    for (const dep of depsById.get(id) ?? []) {
      if (visit(dep)) return true;
    }
    color.set(id, 2);
    return false;
  };
  for (const spec of specs) {
    if (visit(spec.partId)) return true;
  }
  return false;
}

/// Creates and validates an acyclic multi-member job plan fail-closed.
/// Strips control/bidi characters from every part title and applies optional `mask` before storage.
export function createMultiJobPlan(
  groupId: string,
  specs: readonly JobPartSpec[],
  mask?: (text: string) => string,
): CreateMultiJobResult {
  if (!isSafeId(groupId)) return { ok: false, reason: "invalid_group_id" };
  if (specs.length === 0) return { ok: false, reason: "empty_parts" };
  if (specs.length > MAX_MULTI_JOB_PARTS) return { ok: false, reason: "too_many_parts" };

  const seen = new Set<string>();
  const normalized: JobPartSpec[] = [];
  for (const spec of specs) {
    if (!isSafeId(spec.partId)) return { ok: false, reason: "invalid_part_id" };
    if (seen.has(spec.partId)) return { ok: false, reason: "duplicate_part_id" };
    if (!isSafeId(spec.member)) return { ok: false, reason: "invalid_member" };
    const maskedTitle = mask ? mask(spec.title) : spec.title;
    const title = maskedTitle.replace(CONTROL_AND_BIDI, " ").replace(/\s+/g, " ").trim();
    if (title.length === 0) return { ok: false, reason: "empty_title" };
    const clippedTitle = [...title].length > MAX_MULTI_JOB_TITLE_CHARS
      ? `${[...title].slice(0, MAX_MULTI_JOB_TITLE_CHARS - 1).join("").trimEnd()}…`
      : title;
    seen.add(spec.partId);
    normalized.push({
      partId: spec.partId,
      member: spec.member,
      title: clippedTitle,
      dependsOn: [...new Set(spec.dependsOn)],
    });
  }

  for (const spec of normalized) {
    for (const dep of spec.dependsOn) {
      if (dep === spec.partId) return { ok: false, reason: "self_dependency" };
      if (!seen.has(dep)) return { ok: false, reason: "unknown_dependency" };
    }
  }

  if (hasDependencyCycle(normalized)) return { ok: false, reason: "dependency_cycle" };

  const parts: JobPartState[] = normalized.map((spec) => ({
    ...spec,
    status: spec.dependsOn.length === 0 ? "pending" : "waiting",
  }));

  return {
    ok: true,
    plan: {
      version: MULTI_JOB_VERSION,
      groupId,
      parts,
      stopped: false,
    },
  };
}

/// Returns every part eligible to run now: the plan is NOT stopped, the part is `pending` or `waiting`,
/// and EVERY dependency in `dependsOn` has completed `done`.
export function nextRunnableParts(plan: MultiJobPlan): JobPartState[] {
  if (plan.stopped) return [];
  const byId = new Map<string, JobPartState>(plan.parts.map((p) => [p.partId, p]));
  return plan.parts.filter((part) => {
    if (part.status !== "pending" && part.status !== "waiting") return false;
    return part.dependsOn.every((depId) => byId.get(depId)?.status === "done");
  });
}

/// Marks a ready part as `running` with its bound `taskId`. Refuses if the plan is stopped, the part
/// does not exist, or any dependency is not `done`.
export function startPart(
  plan: MultiJobPlan,
  partId: string,
  taskId: string,
  nowMs: number,
): { readonly ok: true; readonly plan: MultiJobPlan } | { readonly ok: false; readonly reason: "stopped" | "not_found" | "not_ready" } {
  if (plan.stopped) return { ok: false, reason: "stopped" };
  const target = plan.parts.find((p) => p.partId === partId);
  if (!target) return { ok: false, reason: "not_found" };
  const runnable = nextRunnableParts(plan);
  if (!runnable.some((p) => p.partId === partId)) return { ok: false, reason: "not_ready" };

  const parts = plan.parts.map((p): JobPartState =>
    p.partId === partId ? { ...p, status: "running", taskId, startedAt: nowMs } : p,
  );
  return { ok: true, plan: { ...plan, parts } };
}

/// Marks a running part `done` and promotes any waiting downstream parts whose dependencies are all `done`
/// to `pending` (unless the plan has been stopped).
export function completePart(plan: MultiJobPlan, partId: string, nowMs: number): MultiJobPlan {
  const afterDone = plan.parts.map((p): JobPartState =>
    p.partId === partId && p.status === "running" ? { ...p, status: "done", finishedAt: nowMs } : p,
  );
  if (plan.stopped) return { ...plan, parts: afterDone };
  const byId = new Map<string, JobPartState>(afterDone.map((p) => [p.partId, p]));
  const promoted = afterDone.map((p): JobPartState => {
    if (p.status !== "waiting") return p;
    return p.dependsOn.every((depId) => byId.get(depId)?.status === "done") ? { ...p, status: "pending" } : p;
  });
  return { ...plan, parts: promoted };
}

/// Marks a running part `awaiting_owner` (it raised an approval request for the owner).
/// Downstream parts waiting on it stay `waiting` until the owner decides and the part finishes `done`.
export function awaitOwnerPart(plan: MultiJobPlan, partId: string, nowMs: number): MultiJobPlan {
  const parts = plan.parts.map((p): JobPartState =>
    p.partId === partId && p.status === "running" ? { ...p, status: "awaiting_owner", finishedAt: nowMs } : p,
  );
  return { ...plan, parts };
}

/// Computes every direct and transitive downstream dependent of `rootPartId`.
function downstreamDependents(parts: readonly JobPartState[], rootPartId: string): Set<string> {
  const affected = new Set<string>();
  const queue: string[] = [rootPartId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const candidate of parts) {
      if (affected.has(candidate.partId) || candidate.partId === rootPartId) continue;
      if (candidate.dependsOn.includes(current)) {
        affected.add(candidate.partId);
        queue.push(candidate.partId);
      }
    }
  }
  return affected;
}

/// Marks `partId` failed (or cancelled when `outcome === "cancelled"`) and fail-closed propagates the
/// failure to EVERY direct and transitive part that waits for it:
/// - Every non-terminal dependent (`pending`, `waiting`, `running`) becomes `blocked` with
///   `blockedBy: partId` and `reason: "dependency_failed"` (or `"dependency_cancelled"`).
/// - Returns `blockedPartIds` and any running dependent `cancelledTaskIds` so the service stops them too.
export function failPart(
  plan: MultiJobPlan,
  partId: string,
  reason: string,
  nowMs: number,
  outcome: "failed" | "cancelled" = "failed",
): FailurePropagationResult {
  const target = plan.parts.find((p) => p.partId === partId);
  // Fail-closed: never cascade `blocked` from an already-`done` target and never overwrite an
  // already-`blocked` target (H4 / M5).
  if (!target || target.status === "done" || target.status === "blocked") {
    return { plan, blockedPartIds: [], cancelledTaskIds: [] };
  }

  const downstream = downstreamDependents(plan.parts, partId);
  const blockedPartIds: string[] = [];
  const cancelledTaskIds: string[] = [];
  const depReason = outcome === "cancelled" ? "dependency_cancelled" : "dependency_failed";

  const parts = plan.parts.map((p): JobPartState => {
    if (p.partId === partId) {
      if (p.status === "failed" || p.status === "cancelled") return p;
      return { ...p, status: outcome, reason, finishedAt: nowMs };
    }
    if (!downstream.has(p.partId)) return p;
    if (p.status === "pending" || p.status === "waiting" || p.status === "running") {
      blockedPartIds.push(p.partId);
      if (p.status === "running" && p.taskId) cancelledTaskIds.push(p.taskId);
      return {
        ...p,
        status: "blocked",
        blockedBy: partId,
        reason: depReason,
        finishedAt: nowMs,
      };
    }
    return p;
  });

  return {
    plan: { ...plan, parts },
    blockedPartIds,
    cancelledTaskIds,
  };
}

/// Stops the entire multi-member job, cascading cancellation across EVERY `pending`, `waiting`, and
/// `running` part atomically. Idempotent: calling twice returns no newly cancelled parts.
/// Already `done`, `failed`, `blocked`, or `awaiting_owner` parts keep their recorded outcome (open
/// owner approvals are never silently decided by Stop).
export function stopMultiJob(plan: MultiJobPlan, reason: string, nowMs: number): StopMultiJobResult {
  const cancelledPartIds: string[] = [];
  const cancelledTaskIds: string[] = [];

  const parts = plan.parts.map((p): JobPartState => {
    if (p.status === "pending" || p.status === "waiting" || p.status === "running") {
      cancelledPartIds.push(p.partId);
      if (p.taskId) cancelledTaskIds.push(p.taskId);
      return { ...p, status: "cancelled", reason, finishedAt: nowMs };
    }
    return p;
  });

  return {
    plan: {
      ...plan,
      parts,
      stopped: true,
      stoppedAt: plan.stoppedAt ?? nowMs,
      stopReason: plan.stopReason ?? reason,
    },
    cancelledPartIds,
    cancelledTaskIds,
  };
}

/// Summarizes where a multi-member job stands overall across all of its parts.
export function summarizeMultiJob(plan: MultiJobPlan): MultiJobSummary {
  let done = 0;
  let running = 0;
  let waiting = 0;
  let failed = 0;
  let blocked = 0;
  let cancelled = 0;
  let awaitingOwner = 0;

  for (const p of plan.parts) {
    switch (p.status) {
      case "done":
        done += 1;
        break;
      case "running":
        running += 1;
        break;
      case "pending":
      case "waiting":
        waiting += 1;
        break;
      case "failed":
        failed += 1;
        break;
      case "blocked":
        blocked += 1;
        break;
      case "cancelled":
        cancelled += 1;
        break;
      case "awaiting_owner":
        awaitingOwner += 1;
        break;
    }
  }

  let stage: MultiJobStage;
  if (awaitingOwner > 0) stage = "proposed";
  else if (running > 0 || (waiting > 0 && !plan.stopped)) stage = "working";
  else if (plan.stopped) stage = "cancelled";
  else if (failed > 0 || blocked > 0) stage = done > 0 ? "partly" : "failed";
  else if (cancelled > 0) stage = done > 0 ? "partly" : "cancelled";
  else stage = "done";

  return {
    groupId: plan.groupId,
    stage,
    stopped: plan.stopped,
    total: plan.parts.length,
    done,
    running,
    waiting,
    failed,
    blocked,
    cancelled,
    awaitingOwner,
  };
}
