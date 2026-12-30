/// Live multi-member job orchestration on Cloudflare Workers / Durable Objects (item 385d).
///
/// Coordinates several team members working on parts of one job where one part can wait for another:
/// - Each part runs through `runWorker` (preserving switches, consent, Pause everyone, per-member
///   pauses, caps, live steps, member powers, and owner-only approvals).
/// - Group state (`MultiJobPlan`) and a task->group index live in the shop's `TenantObject` under
///   `/multi-job/*` (guarded by `x-multi-job: 1`, wiped on tenant deletion).
/// - Invariant 1 (fail-closed dependency propagation): when any part fails or is cancelled, every
///   direct and transitive part that waits for it is immediately marked `blocked` naming `blockedBy`,
///   and never starts.
/// - Invariant 2 (cascading Stop): stopping the group — or stopping any part of the group via
///   `POST /v1/jobs/stop` — atomically marks the group stopped, cancels every pending/waiting/running
///   part, and calls `cancelAttempt` on every active task attempt in the group.

import { maskSecrets } from "@manut/mask-secrets";
import { maskLiveStepText } from "../../../packages/agent-events/src/liveSteps";
import {
  awaitOwnerPart,
  completePart,
  createMultiJobPlan,
  failPart,
  nextRunnableParts,
  startPart,
  stopMultiJob,
  summarizeMultiJob,
  type JobPartSpec,
  type MultiJobPlan,
  type MultiJobSummary,
} from "../../../packages/team-mail/src/multiJob";
import type { AuditActor } from "./audit-log";
import { readJsonBody } from "./body";
import { isValidTenant } from "./companies";
import { cancelAttempt, workGate, type JobFlowEnv, type JobOptions, type Refused } from "./job-flow";
import { readRoutines } from "./routine-setup";
import { heldFor } from "./routine-store";
import { isRosterMember } from "./team-roster";
import { tenantCall, type TenantDataEnv } from "./tenant-data";
import { runWorker, taskTitle, type WorkerJob, type WorkerMember, type WorkerRun } from "./workers";

const MAX_BODY_BYTES = 64 * 1024;
const MAX_GROUPS_PER_TENANT = 100;
const enc = encodeURIComponent;

const planKey = (tenant: string, groupId: string) => `multi-job:${enc(tenant)}:${enc(groupId)}`;
const indexKey = (tenant: string) => `multi-job-index:${enc(tenant)}`;
const taskMapKey = (tenant: string, taskId: string) => `multi-job-task:${enc(tenant)}:${enc(taskId)}`;
const tombKey = (tenant: string) => `tomb:${tenant}`;

const maskPartTitle = (title: string): string => maskLiveStepText(title, { mask: maskSecrets, stripPii: true });

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isTerminalGroup(plan: MultiJobPlan | undefined): boolean {
  if (!plan) return true;
  return plan.parts.every(
    (p) => p.status === "done" || p.status === "failed" || p.status === "blocked" || p.status === "cancelled",
  );
}

function specsEqual(a: readonly JobPartSpec[], b: readonly JobPartSpec[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (!left || !right) return false;
    if (left.partId !== right.partId || left.member !== right.member || left.title !== right.title) return false;
    if (left.dependsOn.length !== right.dependsOn.length) return false;
    const leftDeps = [...left.dependsOn].sort();
    const rightDeps = [...right.dependsOn].sort();
    if (leftDeps.some((dep, idx) => dep !== rightDeps[idx])) return false;
  }
  return true;
}

/// Wipes all multi-member job plans and task lookup keys for `tenant` inside `TenantObject`'s
/// existing synchronous wipe transaction.
export function wipeMultiJobTenant(storage: DurableObjectStorage, tenant: string): void {
  const groups = storage.kv.get<string[]>(indexKey(tenant)) ?? [];
  for (const groupId of groups) {
    const plan = storage.kv.get<MultiJobPlan>(planKey(tenant, groupId));
    if (plan) {
      for (const part of plan.parts) {
        if (part.taskId) storage.kv.delete(taskMapKey(tenant, part.taskId));
      }
    }
    storage.kv.delete(planKey(tenant, groupId));
  }
  storage.kv.delete(indexKey(tenant));
}

/// Persists `plan` while NEVER evicting active (`running` / `pending` / `waiting` / `awaiting_owner`)
/// groups. Returns `false` if 100 active groups are simultaneously live and none is terminal (H4 / L2).
function saveGroupSync(storage: DurableObjectStorage, tenant: string, plan: MultiJobPlan): boolean {
  const idxKey = indexKey(tenant);
  const existing = storage.kv.get<string[]>(idxKey) ?? [];
  const nextIndex = existing.includes(plan.groupId) ? [...existing] : [...existing, plan.groupId];
  while (nextIndex.length > MAX_GROUPS_PER_TENANT) {
    const evictIdx = nextIndex.findIndex((id) => {
      if (id === plan.groupId) return false;
      const candidate = storage.kv.get<MultiJobPlan>(planKey(tenant, id));
      return isTerminalGroup(candidate);
    });
    if (evictIdx === -1) return false;
    const [evictedId] = nextIndex.splice(evictIdx, 1);
    if (!evictedId) break;
    const oldPlan = storage.kv.get<MultiJobPlan>(planKey(tenant, evictedId));
    if (oldPlan) {
      for (const part of oldPlan.parts) {
        if (part.taskId) storage.kv.delete(taskMapKey(tenant, part.taskId));
      }
    }
    storage.kv.delete(planKey(tenant, evictedId));
  }
  storage.kv.put(idxKey, nextIndex);
  storage.kv.put(planKey(tenant, plan.groupId), plan);
  for (const part of plan.parts) {
    if (part.taskId) storage.kv.put(taskMapKey(tenant, part.taskId), plan.groupId);
  }
  return true;
}

/// Internal `TenantObject` routes under `/multi-job/*` (requires `x-multi-job: 1`).
export async function multiJobTenantRoute(
  storage: DurableObjectStorage,
  request: Request,
  url: URL,
): Promise<Response> {
  if (request.headers.get("x-multi-job") !== "1") {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }

  if (request.method === "GET" && url.pathname === "/multi-job/get") {
    const tenant = url.searchParams.get("tenant") ?? "";
    const groupId = url.searchParams.get("groupId") ?? "";
    if (!isValidTenant(tenant) || !groupId) return Response.json({ error: "invalid_request" }, { status: 400 });
    const plan = storage.kv.get<MultiJobPlan>(planKey(tenant, groupId)) ?? null;
    return Response.json({ plan });
  }

  if (request.method === "GET" && url.pathname === "/multi-job/lookup") {
    const tenant = url.searchParams.get("tenant") ?? "";
    const id = url.searchParams.get("id") ?? "";
    if (!isValidTenant(tenant) || !id) return Response.json({ error: "invalid_request" }, { status: 400 });
    const direct = storage.kv.get<MultiJobPlan>(planKey(tenant, id));
    if (direct) return Response.json({ groupId: direct.groupId, plan: direct });
    const mappedGroupId = storage.kv.get<string>(taskMapKey(tenant, id));
    if (!mappedGroupId) return Response.json({ groupId: null, plan: null });
    const plan = storage.kv.get<MultiJobPlan>(planKey(tenant, mappedGroupId)) ?? null;
    return Response.json({ groupId: plan ? mappedGroupId : null, plan });
  }

  if (request.method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405 });
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
  const body = parsed.value;
  if (!isRecord(body) || !isValidTenant(body.tenant) || typeof body.groupId !== "string" || !body.groupId) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
  const { tenant, groupId } = body;

  if (url.pathname === "/multi-job/create") {
    if (!Array.isArray(body.parts)) return Response.json({ error: "invalid_request" }, { status: 400 });
    const specs: JobPartSpec[] = [];
    for (const item of body.parts) {
      if (
        !isRecord(item) ||
        typeof item.partId !== "string" ||
        typeof item.member !== "string" ||
        !isRosterMember(item.member) ||
        typeof item.title !== "string" ||
        !Array.isArray(item.dependsOn) ||
        !item.dependsOn.every((dep): dep is string => typeof dep === "string")
      ) {
        return Response.json({ error: "invalid_request" }, { status: 400 });
      }
      specs.push({ partId: item.partId, member: item.member, title: item.title, dependsOn: item.dependsOn });
    }
    const created = createMultiJobPlan(groupId, specs, maskPartTitle);
    if (!created.ok) return Response.json({ ok: false, error: created.reason }, { status: 400 });
    const result = storage.transactionSync(() => {
      if (storage.kv.get(tombKey(tenant)) !== undefined) {
        return { ok: false as const, status: 404, error: "not_found" as const };
      }
      const existing = storage.kv.get<MultiJobPlan>(planKey(tenant, groupId));
      if (existing) {
        if (!specsEqual(existing.parts, created.plan.parts)) {
          return { ok: false as const, status: 409, error: "group_conflict" as const };
        }
        return { ok: true as const, status: 200, created: false, plan: existing };
      }
      if (!saveGroupSync(storage, tenant, created.plan)) {
        return { ok: false as const, status: 409, error: "too_many_active_groups" as const };
      }
      return { ok: true as const, status: 200, created: true, plan: created.plan };
    });
    if (!result.ok) return Response.json({ ok: false, error: result.error }, { status: result.status });
    return Response.json({ ok: true, created: result.created, plan: result.plan });
  }

  if (url.pathname === "/multi-job/start") {
    const { partId, taskId, nowMs } = body;
    if (typeof partId !== "string" || typeof taskId !== "string" || typeof nowMs !== "number" || !Number.isFinite(nowMs)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const updated = storage.transactionSync(() => {
      if (storage.kv.get(tombKey(tenant)) !== undefined) return { ok: false as const, error: "not_found" as const };
      const existing = storage.kv.get<MultiJobPlan>(planKey(tenant, groupId));
      if (!existing) return { ok: false as const, error: "not_found" as const };
      const started = startPart(existing, partId, taskId, nowMs);
      if (!started.ok) return { ok: false as const, error: started.reason, plan: existing };
      saveGroupSync(storage, tenant, started.plan);
      return { ok: true as const, plan: started.plan };
    });
    return Response.json(updated, { status: updated.ok ? 200 : updated.error === "not_found" ? 404 : 409 });
  }

  if (url.pathname === "/multi-job/complete") {
    const { partId, nowMs } = body;
    if (typeof partId !== "string" || typeof nowMs !== "number" || !Number.isFinite(nowMs)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const updated = storage.transactionSync(() => {
      if (storage.kv.get(tombKey(tenant)) !== undefined) return null;
      const existing = storage.kv.get<MultiJobPlan>(planKey(tenant, groupId));
      if (!existing) return null;
      const next = completePart(existing, partId, nowMs);
      saveGroupSync(storage, tenant, next);
      return next;
    });
    return updated ? Response.json({ ok: true, plan: updated }) : Response.json({ error: "not_found" }, { status: 404 });
  }

  if (url.pathname === "/multi-job/await-owner") {
    const { partId, nowMs } = body;
    if (typeof partId !== "string" || typeof nowMs !== "number" || !Number.isFinite(nowMs)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const updated = storage.transactionSync(() => {
      if (storage.kv.get(tombKey(tenant)) !== undefined) return null;
      const existing = storage.kv.get<MultiJobPlan>(planKey(tenant, groupId));
      if (!existing) return null;
      const next = awaitOwnerPart(existing, partId, nowMs);
      saveGroupSync(storage, tenant, next);
      return next;
    });
    return updated ? Response.json({ ok: true, plan: updated }) : Response.json({ error: "not_found" }, { status: 404 });
  }

  if (url.pathname === "/multi-job/fail") {
    const { partId, reason, nowMs, outcome } = body;
    if (typeof partId !== "string" || typeof reason !== "string" || typeof nowMs !== "number" || !Number.isFinite(nowMs)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const kind = outcome === "cancelled" ? "cancelled" : "failed";
    const updated = storage.transactionSync(() => {
      if (storage.kv.get(tombKey(tenant)) !== undefined) return null;
      const existing = storage.kv.get<MultiJobPlan>(planKey(tenant, groupId));
      if (!existing) return null;
      const propagated = failPart(existing, partId, reason, nowMs, kind);
      saveGroupSync(storage, tenant, propagated.plan);
      return propagated;
    });
    return updated ? Response.json({ ok: true, ...updated }) : Response.json({ error: "not_found" }, { status: 404 });
  }

  if (url.pathname === "/multi-job/stop") {
    const { reason, nowMs } = body;
    if (typeof reason !== "string" || typeof nowMs !== "number" || !Number.isFinite(nowMs)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const updated = storage.transactionSync(() => {
      if (storage.kv.get(tombKey(tenant)) !== undefined) return null;
      const existing = storage.kv.get<MultiJobPlan>(planKey(tenant, groupId));
      if (!existing) return null;
      const stopped = stopMultiJob(existing, reason, nowMs);
      saveGroupSync(storage, tenant, stopped.plan);
      return stopped;
    });
    return updated ? Response.json({ ok: true, ...updated }) : Response.json({ error: "not_found" }, { status: 404 });
  }

  return Response.json({ error: "not_found" }, { status: 404 });
}

export interface MultiMemberPartInput {
  readonly partId: string;
  readonly member: WorkerMember;
  readonly job: WorkerJob;
  readonly dependsOn?: readonly string[];
  readonly title?: string;
}

export interface MultiMemberJobInput {
  readonly tenant: string;
  readonly groupId?: string;
  readonly startedBy: AuditActor;
  readonly parts: readonly MultiMemberPartInput[];
}

export type MultiMemberJobResult =
  | {
      readonly ok: true;
      readonly groupId: string;
      readonly plan: MultiJobPlan;
      readonly summary: MultiJobSummary;
      readonly runs: Readonly<Record<string, WorkerRun>>;
    }
  | Refused;

export interface MultiMemberStopResult {
  readonly ok: boolean;
  readonly groupId: string;
  readonly plan: MultiJobPlan | null;
  readonly cancelledParts: readonly string[];
  readonly cancelledTasks: readonly string[];
  readonly failedTasks: readonly string[];
  readonly superseded: number;
}

export type MultiJobLookupResult =
  | { readonly ok: true; readonly found: { readonly groupId: string; readonly plan: MultiJobPlan } | null }
  | { readonly ok: false; readonly error: "multi_job_unavailable" };

async function multiCall<T>(
  env: Pick<TenantDataEnv, "TENANT">,
  tenant: string,
  path: string,
  body?: unknown,
): Promise<{ ok: true; status: number; data: T } | null> {
  try {
    const response = await tenantCall(env, tenant, path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "x-multi-job": "1",
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const data = (await response.json()) as T;
    return { ok: true, status: response.status, data };
  } catch {
    return null;
  }
}

/// Fail-closed lookup of whether `taskOrGroupId` belongs to a multi-member job in `tenant` (B2 / H4).
/// Distinguishes "not a multi-member job" (`found: null`) from DO/transport errors (`ok: false`) so
/// `POST /v1/jobs/stop` NEVER degrades silently to single-task Stop on a transient TenantObject fault.
export async function lookupMultiJob(
  env: Pick<TenantDataEnv, "TENANT">,
  tenant: string,
  taskOrGroupId: string,
): Promise<MultiJobLookupResult> {
  const res = await multiCall<{ groupId: string | null; plan: MultiJobPlan | null }>(
    env,
    tenant,
    `/multi-job/lookup?tenant=${enc(tenant)}&id=${enc(taskOrGroupId)}`,
  );
  if (!res || res.status !== 200) return { ok: false, error: "multi_job_unavailable" };
  if (!res.data.groupId || !res.data.plan) return { ok: true, found: null };
  return { ok: true, found: { groupId: res.data.groupId, plan: res.data.plan } };
}

/// Reads the persisted `MultiJobPlan` for `groupId`.
export async function readMultiMemberJob(
  env: Pick<TenantDataEnv, "TENANT">,
  tenant: string,
  groupId: string,
): Promise<MultiJobPlan | null> {
  const res = await multiCall<{ plan: MultiJobPlan | null }>(
    env,
    tenant,
    `/multi-job/get?tenant=${enc(tenant)}&groupId=${enc(groupId)}`,
  );
  return res && res.status === 200 ? res.data.plan : null;
}

type CancelTaskOutcome =
  | { readonly state: "cancelled"; readonly attemptId: string; readonly superseded: number; readonly keep?: "fenced" | "kept" | "unknown" }
  | { readonly state: "not_running"; readonly superseded: 0 }
  | { readonly state: "failed"; readonly error: string; readonly superseded: 0 };

/// Cancels any active attempt on `taskId`, propagating real DO/cancellation failures fail-closed (B2).
async function cancelTaskIfRunning(
  env: JobFlowEnv,
  tenant: string,
  taskId: string,
  actor: AuditActor,
): Promise<CancelTaskOutcome> {
  try {
    const currentRes = await env.TASK.get(env.TASK.idFromName(taskId)).fetch(
      new Request("https://task/attempts/current", { headers: { "x-tenant": tenant, "x-control": "1" } }),
    );
    if (currentRes.status === 404) {
      await currentRes.body?.cancel();
      return { state: "not_running", superseded: 0 };
    }
    if (!currentRes.ok) {
      await currentRes.body?.cancel();
      return { state: "failed", error: `task_http_${currentRes.status}`, superseded: 0 };
    }
    const current = await currentRes.json<{ attempt: { id: string } | null; running: boolean }>();
    if (!current.running || !current.attempt) return { state: "not_running", superseded: 0 };
    const stopped = await cancelAttempt(env, tenant, taskId, current.attempt.id, actor);
    if (!stopped.ok) {
      if (stopped.error === "stale_attempt" || stopped.error === "not_found") {
        return { state: "not_running", superseded: 0 };
      }
      return { state: "failed", error: stopped.error, superseded: 0 };
    }
    return {
      state: "cancelled",
      attemptId: stopped.attempt.id,
      superseded: stopped.superseded.length,
      keep: stopped.keep,
    };
  } catch {
    return { state: "failed", error: "task_unavailable", superseded: 0 };
  }
}

/// Stops an entire multi-member job (by `groupId` or by any child part's `taskId`):
/// 1. Atomically marks the group `stopped: true` in `TenantObject` and cancels every pending,
///    waiting, and running part so no new wave can ever start.
/// 2. Sweeps EVERY `cancelled` or `blocked` part's `taskId` (even on retry after `plan.stopped` is
///    already true) and calls `cancelAttempt` on any running attempt, failing closed (`ok: false`)
///    if any sibling cancellation fails while keeping `plan.stopped: true` durable for retry (B2).
export async function stopMultiMemberJob(
  env: JobFlowEnv,
  tenant: string,
  groupIdOrTaskId: string,
  actor: AuditActor,
  reason = "owner_stopped",
): Promise<MultiMemberStopResult> {
  const lookup = await lookupMultiJob(env, tenant, groupIdOrTaskId);
  if (!lookup.ok || !lookup.found) {
    return {
      ok: false,
      groupId: groupIdOrTaskId,
      plan: null,
      cancelledParts: [],
      cancelledTasks: [],
      failedTasks: [],
      superseded: 0,
    };
  }
  const found = lookup.found;
  const stoppedRes = await multiCall<{
    ok: true;
    plan: MultiJobPlan;
    cancelledPartIds: string[];
    cancelledTaskIds: string[];
  }>(env, tenant, "/multi-job/stop", {
    tenant,
    groupId: found.groupId,
    reason,
    nowMs: Date.now(),
  });
  if (!stoppedRes || stoppedRes.status !== 200 || !stoppedRes.data.ok) {
    return {
      ok: false,
      groupId: found.groupId,
      plan: found.plan,
      cancelledParts: [],
      cancelledTasks: [],
      failedTasks: [],
      superseded: 0,
    };
  }

  // Sweep every task belonging to a cancelled or blocked part (including retries after plan.stopped
  // is already true, so an orphan attempt can always be cancelled on retry).
  const taskIdsToCancel = new Set<string>(stoppedRes.data.cancelledTaskIds);
  for (const part of stoppedRes.data.plan.parts) {
    if ((part.status === "cancelled" || part.status === "blocked") && part.taskId) {
      taskIdsToCancel.add(part.taskId);
    }
  }

  let superseded = 0;
  const cancelledTasks: string[] = [];
  const failedTasks: string[] = [];
  await Promise.all(
    [...taskIdsToCancel].map(async (taskId) => {
      const res = await cancelTaskIfRunning(env, tenant, taskId, actor);
      if (res.state === "cancelled") {
        cancelledTasks.push(taskId);
        superseded += res.superseded;
      } else if (res.state === "failed") {
        failedTasks.push(taskId);
      }
    }),
  );

  return {
    ok: failedTasks.length === 0,
    groupId: found.groupId,
    plan: stoppedRes.data.plan,
    cancelledParts: stoppedRes.data.cancelledPartIds,
    cancelledTasks,
    failedTasks,
    superseded,
  };
}

/// Runs a multi-member job in topological waves on the live service:
/// - Validates switches, consent, roster membership, team/member pauses, and DAG acyclicity BEFORE creating any tasks.
/// - Runs ready parts in parallel through `runWorker` with `partId` and Dekker `stopCheck` fencing.
/// - Propagates any part failure/cancellation fail-closed to all waiting dependents (`blocked`), and
///   fails closed (`503 multi_job_unavailable`) if any state-transition DO call fails (B2 / H4).
export async function runMultiMemberJob(
  env: JobFlowEnv,
  input: MultiMemberJobInput,
  options: JobOptions,
): Promise<MultiMemberJobResult> {
  const { tenant } = input;
  const refused = await workGate(env, tenant, options.flags, false);
  if (refused) return refused;

  const routines = await readRoutines(env, tenant);
  if (!routines) return { ok: false, status: 503, error: "team_unavailable" };

  // Pre-validate every participating member against roster and team/member pauses before starting any part.
  for (const part of input.parts) {
    if (!isRosterMember(part.member)) return { ok: false, status: 400, error: "invalid_member" };
    const hold = heldFor(routines.team, part.member);
    if (hold) return { ok: false, status: 409, error: hold };
  }

  const groupId = input.groupId ?? `group-${crypto.randomUUID()}`;
  const today = new Date().toISOString().slice(0, 10);
  const specs: JobPartSpec[] = input.parts.map((part) => ({
    partId: part.partId,
    member: part.member,
    title: part.title?.trim() || taskTitle(part.job, today),
    dependsOn: part.dependsOn ?? [],
  }));

  const validated = createMultiJobPlan(groupId, specs, maskPartTitle);
  if (!validated.ok) return { ok: false, status: 400, error: validated.reason };

  const created = await multiCall<{ ok: true; plan: MultiJobPlan } | { ok: false; error: string }>(
    env,
    tenant,
    "/multi-job/create",
    { tenant, groupId, parts: specs },
  );
  if (!created || created.status !== 200 || !created.data.ok) {
    return {
      ok: false,
      status: created?.status ?? 503,
      error: created && !created.data.ok ? created.data.error : "multi_job_unavailable",
    };
  }

  const partInputById = new Map<string, MultiMemberPartInput>(input.parts.map((p) => [p.partId, p]));
  const runs: Record<string, WorkerRun> = {};
  let plan: MultiJobPlan = created.data.plan;

  const failClosedGroup = async (): Promise<Refused> => {
    await stopMultiMemberJob(env, tenant, groupId, { kind: "system" }, "multi_job_unavailable").catch(() => undefined);
    return { ok: false, status: 503, error: "multi_job_unavailable" };
  };

  for (;;) {
    // Re-read authoritative plan from TenantObject so an external Stop immediately halts new waves.
    const latest = await readMultiMemberJob(env, tenant, groupId);
    if (!latest) return failClosedGroup();
    plan = latest;
    if (plan.stopped) break;

    const runnable = nextRunnableParts(plan);
    if (runnable.length === 0) break;

    // Reserve each ready part in TenantObject before running so Stop can find and cancel its taskId.
    const startedParts: { partId: string; taskId: string; spec: MultiMemberPartInput }[] = [];
    for (const part of runnable) {
      const spec = partInputById.get(part.partId);
      if (!spec) continue;
      const taskId = `worker-task-${crypto.randomUUID()}`;
      const started = await multiCall<{ ok: true; plan: MultiJobPlan } | { ok: false; error: string; plan?: MultiJobPlan }>(
        env,
        tenant,
        "/multi-job/start",
        { tenant, groupId, partId: part.partId, taskId, nowMs: Date.now() },
      );
      if (!started || started.status >= 500 || (started.status !== 200 && started.status !== 409)) {
        return failClosedGroup();
      }
      if (!started.data.ok) {
        if (started.data.plan) plan = started.data.plan;
        if (started.data.error === "stopped") break;
        continue;
      }
      plan = started.data.plan;
      startedParts.push({ partId: part.partId, taskId, spec });
    }

    if (startedParts.length === 0) break;

    let transitionFailed = false;
    await Promise.allSettled(
      startedParts.map(async ({ partId, taskId, spec }) => {
        const stopCheck = async (): Promise<boolean> => {
          const currentPlan = await readMultiMemberJob(env, tenant, groupId);
          // Fail closed: if TenantObject cannot be read, do NOT launch or call the model.
          if (!currentPlan || currentPlan.stopped) return true;
          const currentPart = currentPlan.parts.find((p) => p.partId === partId);
          return !currentPart || currentPart.status !== "running";
        };

        let run: WorkerRun;
        try {
          run = await runWorker(
            env,
            {
              tenant,
              member: spec.member,
              job: spec.job,
              startedBy: input.startedBy,
              fresh: { taskId },
              partId,
              stopCheck,
            },
            options,
          );
        } catch {
          const propagated = await multiCall<{ ok: true; plan: MultiJobPlan; cancelledTaskIds: string[] }>(
            env,
            tenant,
            "/multi-job/fail",
            { tenant, groupId, partId, reason: "worker_exception", nowMs: Date.now(), outcome: "failed" },
          );
          if (!propagated || propagated.status !== 200 || !propagated.data.ok) {
            transitionFailed = true;
            return;
          }
          for (const cancelId of propagated.data.cancelledTaskIds) {
            const res = await cancelTaskIfRunning(env, tenant, cancelId, { kind: "system" });
            if (res.state === "failed") transitionFailed = true;
          }
          return;
        }
        runs[partId] = run;

        if (!run.ok) {
          const propagated = await multiCall<{ ok: true; plan: MultiJobPlan; cancelledTaskIds: string[] }>(
            env,
            tenant,
            "/multi-job/fail",
            { tenant, groupId, partId, reason: run.error, nowMs: Date.now(), outcome: "failed" },
          );
          if (!propagated || propagated.status !== 200 || !propagated.data.ok) {
            transitionFailed = true;
            return;
          }
          for (const cancelId of propagated.data.cancelledTaskIds) {
            const res = await cancelTaskIfRunning(env, tenant, cancelId, { kind: "system" });
            if (res.state === "failed") transitionFailed = true;
          }
          return;
        }

        if (run.outcome === "done") {
          const doneRes = await multiCall<{ ok: true; plan: MultiJobPlan }>(env, tenant, "/multi-job/complete", {
            tenant,
            groupId,
            partId,
            nowMs: Date.now(),
          });
          if (!doneRes || doneRes.status !== 200 || !doneRes.data.ok) {
            transitionFailed = true;
          }
          return;
        }

        if (run.outcome === "asked") {
          const askRes = await multiCall<{ ok: true; plan: MultiJobPlan }>(env, tenant, "/multi-job/await-owner", {
            tenant,
            groupId,
            partId,
            nowMs: Date.now(),
          });
          if (!askRes || askRes.status !== 200 || !askRes.data.ok) {
            transitionFailed = true;
          }
          return;
        }

        // Failed or cancelled part: fail-closed propagate to every waiting dependent!
        const outcome = run.outcome === "cancelled" ? "cancelled" : "failed";
        const propagated = await multiCall<{ ok: true; plan: MultiJobPlan; cancelledTaskIds: string[] }>(
          env,
          tenant,
          "/multi-job/fail",
          { tenant, groupId, partId, reason: run.reason, nowMs: Date.now(), outcome },
        );
        if (!propagated || propagated.status !== 200 || !propagated.data.ok) {
          transitionFailed = true;
          return;
        }
        for (const cancelId of propagated.data.cancelledTaskIds) {
          const res = await cancelTaskIfRunning(env, tenant, cancelId, { kind: "system" });
          if (res.state === "failed") transitionFailed = true;
        }
      }),
    );

    if (transitionFailed) return failClosedGroup();
  }

  const finalPlan = await readMultiMemberJob(env, tenant, groupId);
  if (!finalPlan) return failClosedGroup();
  return {
    ok: true,
    groupId,
    plan: finalPlan,
    summary: summarizeMultiJob(finalPlan),
    runs,
  };
}
