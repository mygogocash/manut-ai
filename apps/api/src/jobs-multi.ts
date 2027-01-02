/// Reading a shop's multi-member job plan for the desktop desk (item 385d):
/// `GET /v1/jobs/multi?id=<taskOrGroupId>`.
///
/// Matches the authorization and fail-closed boundaries of `GET /v1/tasks` and `POST /v1/jobs/stop`:
/// - Requires a valid shop session (`callerOf`). Owners and helpers granted `"chats"` access may read;
///   helpers without `"chats"` are refused `403 owner_only`.
/// - Enforces strict query validation (`id` alone, bounded, no session-naming parameters).
/// - Fails closed `503 task_unavailable` on TenantObject errors rather than degrading to `{ plan: null }`.
/// - Projects the returned plan onto an explicit allowlist, re-masking part titles (secrets + PII) and
///   stripping any non-code reason strings before responding with `Cache-Control: no-store`.

import { maskSecrets } from "@manut/mask-secrets";
import { maskLiveStepText } from "../../../packages/agent-events/src/liveSteps";
import {
  summarizeMultiJob,
  type JobPartState,
  type MultiJobPlan,
} from "../../../packages/team-mail/src/multiJob";
import { lookupMultiJob } from "./multi-job";
import { callerOf, callerSees, queryNamesSession, readShop, type PeopleEnv } from "./people";
import type { TenantDataEnv } from "./tenant-data";

export type JobsMultiEnv = PeopleEnv & Pick<TenantDataEnv, "TENANT">;

export const JOBS_MULTI_PATH = "/v1/jobs/multi";

const MAX_LOOKUP_ID = 512;
const CONTROL_CHAR = /[\p{Cc}]/u;
const SAFE_REASON_CODE = /^[A-Za-z][A-Za-z0-9_:-]{0,63}$/;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function safeCode(value: unknown): string | undefined {
  return typeof value === "string" && SAFE_REASON_CODE.test(value) ? value : undefined;
}

function projectPart(part: JobPartState): JobPartState {
  const reason = safeCode(part.reason);
  return {
    partId: part.partId,
    member: part.member,
    title: maskLiveStepText(part.title, { mask: maskSecrets, stripPii: true }),
    dependsOn: [...part.dependsOn],
    status: part.status,
    ...(part.taskId !== undefined ? { taskId: part.taskId } : {}),
    ...(reason !== undefined ? { reason } : {}),
    ...(part.blockedBy !== undefined ? { blockedBy: part.blockedBy } : {}),
    ...(part.startedAt !== undefined ? { startedAt: part.startedAt } : {}),
    ...(part.finishedAt !== undefined ? { finishedAt: part.finishedAt } : {}),
  };
}

function projectPlan(plan: MultiJobPlan): MultiJobPlan {
  const stopReason = safeCode(plan.stopReason);
  return {
    version: plan.version,
    groupId: plan.groupId,
    parts: plan.parts.map(projectPart),
    stopped: plan.stopped === true,
    ...(plan.stoppedAt !== undefined ? { stoppedAt: plan.stoppedAt } : {}),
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
  return json({ plan, summary: summarizeMultiJob(plan) });
}
