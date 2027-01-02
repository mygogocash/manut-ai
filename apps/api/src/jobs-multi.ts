/// Reading a shop's multi-member job plan for the desktop desk (item 385d):
/// `GET /v1/jobs/multi?id=<taskOrGroupId>`.
///
/// Matches the authorization and fail-closed boundaries of `GET /v1/tasks` and `POST /v1/jobs/stop`:
/// - Requires a valid shop session (`callerOf`). Owners and helpers granted `"chats"` access may read;
///   helpers without `"chats"` are refused `403 owner_only`. (Multi-job `part.title` is a masked task-level
///   label such as "the prices" / "Promo post", never an owner-only private chat prompt.)
/// - Enforces strict query validation (`id` alone, bounded, no session-naming parameters).
/// - Fails closed `503 task_unavailable` on TenantObject errors or corrupted stored plans rather than
///   degrading to `{ plan: null }`.
/// - Validates and projects the stored plan through the shared acyclic DAG validator (`createMultiJobPlan`),
///   re-masking part titles (secrets + PII) and accepting only safe lowercase snake_case reason codes that
///   never resemble secret tokens, before responding with `Cache-Control: no-store`.

import { maskSecrets } from "@manut/mask-secrets";
import { maskLiveStepText } from "../../../packages/agent-events/src/liveSteps";
import {
  createMultiJobPlan,
  MULTI_JOB_VERSION,
  summarizeMultiJob,
  type JobPartSpec,
  type JobPartState,
  type MultiJobPlan,
  type PartStatus,
} from "../../../packages/team-mail/src/multiJob";
import { lookupMultiJob } from "./multi-job";
import { callerOf, callerSees, queryNamesSession, readShop, type PeopleEnv } from "./people";
import type { TenantDataEnv } from "./tenant-data";

export type JobsMultiEnv = PeopleEnv & Pick<TenantDataEnv, "TENANT">;

export const JOBS_MULTI_PATH = "/v1/jobs/multi";

const MAX_LOOKUP_ID = 512;
const CONTROL_CHAR = /[\p{Cc}]/u;
/// Matches `liveSteps.ts` reason code grammar strictly (lowercase snake_case) so secret-shaped tokens
/// (`sk-proj-...`, `AKIA...`, `key:secret`) and raw technical messages (`Provider:502`) are never emitted.
const SAFE_REASON_CODE = /^[a-z][a-z0-9_]{0,63}$/;
const SECRET_CODE_PREFIX = /^(?:gh[pousr]_|github_pat_|e2b_|sk_|pk_|rk_|xox[baprs]_)/;
const SAFE_TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const VALID_STATUSES: ReadonlySet<PartStatus> = new Set<PartStatus>([
  "pending",
  "waiting",
  "running",
  "done",
  "failed",
  "blocked",
  "cancelled",
  "awaiting_owner",
]);

const maskPartTitle = (title: string): string => maskLiveStepText(title, { mask: maskSecrets, stripPii: true });

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function safeCode(value: unknown): string | undefined {
  if (typeof value !== "string" || !SAFE_REASON_CODE.test(value)) return undefined;
  if (SECRET_CODE_PREFIX.test(value)) return undefined;
  if (maskSecrets(value) !== value) return undefined;
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// Validates and projects a stored `MultiJobPlan` onto an explicit allowlist. Returns `null` if the
/// stored record violates the acyclic DAG or version/status invariants so the caller fails closed.
function projectPlan(raw: unknown): MultiJobPlan | null {
  if (!isRecord(raw) || raw.version !== MULTI_JOB_VERSION || typeof raw.groupId !== "string" || typeof raw.stopped !== "boolean") {
    return null;
  }
  if (!Array.isArray(raw.parts) || raw.parts.length === 0) return null;

  const specs: JobPartSpec[] = [];
  const rawParts: Record<string, unknown>[] = [];
  for (const item of raw.parts) {
    if (
      !isRecord(item) ||
      typeof item.partId !== "string" ||
      typeof item.member !== "string" ||
      typeof item.title !== "string" ||
      !Array.isArray(item.dependsOn) ||
      !item.dependsOn.every((dep): dep is string => typeof dep === "string") ||
      typeof item.status !== "string" ||
      !VALID_STATUSES.has(item.status as PartStatus)
    ) {
      return null;
    }
    specs.push({ partId: item.partId, member: item.member, title: item.title, dependsOn: item.dependsOn });
    rawParts.push(item);
  }

  const validated = createMultiJobPlan(raw.groupId, specs, maskPartTitle);
  if (!validated.ok) return null;
  const partIds = new Set(validated.plan.parts.map((p) => p.partId));

  const parts: JobPartState[] = validated.plan.parts.map((clean, idx) => {
    const src = rawParts[idx]!;
    const status = src.status as PartStatus;
    const taskId = typeof src.taskId === "string" && SAFE_TASK_ID.test(src.taskId) ? src.taskId : undefined;
    const reason = safeCode(src.reason);
    const blockedBy =
      typeof src.blockedBy === "string" && partIds.has(src.blockedBy) && src.blockedBy !== clean.partId
        ? src.blockedBy
        : undefined;
    const startedAt = typeof src.startedAt === "number" && Number.isFinite(src.startedAt) ? src.startedAt : undefined;
    const finishedAt = typeof src.finishedAt === "number" && Number.isFinite(src.finishedAt) ? src.finishedAt : undefined;
    return {
      ...clean,
      status,
      ...(taskId !== undefined ? { taskId } : {}),
      ...(reason !== undefined ? { reason } : {}),
      ...(blockedBy !== undefined ? { blockedBy } : {}),
      ...(startedAt !== undefined ? { startedAt } : {}),
      ...(finishedAt !== undefined ? { finishedAt } : {}),
    };
  });

  if (raw.stopped && parts.some((p) => p.status === "running")) return null;

  const stopReason = safeCode(raw.stopReason);
  const stoppedAt = typeof raw.stoppedAt === "number" && Number.isFinite(raw.stoppedAt) ? raw.stoppedAt : undefined;
  return {
    version: MULTI_JOB_VERSION,
    groupId: validated.plan.groupId,
    parts,
    stopped: raw.stopped,
    ...(stoppedAt !== undefined ? { stoppedAt } : {}),
    ...(stopReason !== undefined ? { stopReason } : {}),
  };
}

/// Entry point from the Worker, after the ingress gates. Answers null for any other path.
export async function jobsMultiRoute(request: Request, url: URL, env: JobsMultiEnv): Promise<Response | null> {
  if (url.pathname !== JOBS_MULTI_PATH) return null;
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  if (caller.role !== "owner" && !callerSees(caller, "chats")) {
    return json({ error: "owner_only" }, 403);
  }
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  if (queryNamesSession(url)) return json({ error: "invalid_request" }, 400);

  const keys = [...url.searchParams.keys()];
  const ids = url.searchParams.getAll("id");
  if (keys.length !== 1 || keys[0] !== "id" || ids.length !== 1) {
    return json({ error: "invalid_request" }, 400);
  }
  const id = ids[0] ?? "";
  if (id.length === 0 || id.length > MAX_LOOKUP_ID || CONTROL_CHAR.test(id)) {
    return json({ error: "invalid_request" }, 400);
  }

  let shop;
  try {
    shop = await readShop(env, caller.shop);
  } catch {
    return json({ error: "shop_unavailable" }, 503);
  }
  if (shop === null) return json({ error: "not_found" }, 404);

  const lookup = await lookupMultiJob(env, caller.shop, id);
  if (!lookup.ok) return json({ error: "task_unavailable" }, 503);
  if (!lookup.found) return json({ plan: null, summary: null });

  const plan = projectPlan(lookup.found.plan);
  if (!plan) return json({ error: "task_unavailable" }, 503);
  return json({ plan, summary: summarizeMultiJob(plan) });
}
