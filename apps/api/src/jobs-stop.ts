/// Stopping a member's job from the owner's session (item 238e; docs/connected-writes.md, 4): `POST /v1/jobs/stop` with
/// exactly `{ taskId }`.
///
/// The API finds the task's newest attempt itself, so a client never names an attempt and cannot stop an old one, and ends
/// it through `cancelAttempt` (job-flow.ts) with the owner's account as actor. The worker learns it at its next call to
/// its port, which answers `stale_attempt` with `ended`, so it stops at its next safe point. A model call already on its
/// way finishes and is billed; the draft it would have made is refused.
///
/// No approval is asked: stopping ends work, in the safe direction, and sends, posts, pays and deletes nothing. It can
/// close requests the job left waiting, but only by approval-core's own rule (a request asked in an attempt that no longer
/// runs is superseded, `attempt_ended`, applied by the task object), never by deciding them. A job waiting for the owner
/// (`awaiting_owner`) is not running and is refused `not_running`, so its request stays open for the owner to decide.
///
/// Neither the kill switches nor the shop's consent are read: they hold work back, and stopping must work most of all when
/// they are off. The task, its draft, its log and its state stay as they were.

import { readJsonBody } from "./body";
import { cancelAttempt, type JobFlowEnv } from "./job-flow";
import { lookupMultiJob, stopMultiMemberJob } from "./multi-job";
import { callerOf, hasExactly, ownerActor, readShop, type PeopleEnv } from "./people";
import type { AttemptJSON } from "./task-object";

export type JobsStopEnv = JobFlowEnv & PeopleEnv;

const JOBS_STOP_PATH = "/v1/jobs/stop";

const MAX_BODY_BYTES = 4 * 1024;
/// The longest task id the approval index keeps (approval-index.ts), so a stop never names a task no list could show.
const MAX_TASK_ID = 512;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// Entry point from the Worker, after the ingress gates. Answers null for any other path.
export async function jobsStopRoute(request: Request, url: URL, env: JobsStopEnv): Promise<Response | null> {
  if (url.pathname !== JOBS_STOP_PATH) return null;
  if (request.method !== "POST") return json({ error: "not_found" }, 404);
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  if (caller.role !== "owner") return json({ error: "owner_only" }, 403);
  // The query never names the shop or anything else: the session alone does.
  if (url.search !== "") return json({ error: "invalid_request" }, 400);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  // Exactly `{ taskId }`: a body naming a shop, an attempt or anything else is refused rather than read, so a client's
  // claim never even looks as if it were read.
  if (!isRecord(body) || !hasExactly(body, ["taskId"]) || typeof body.taskId !== "string" || body.taskId.length === 0 ||
      body.taskId.length > MAX_TASK_ID) {
    return json({ error: "invalid_request" }, 400);
  }
  const tenant = caller.shop;
  const taskId = body.taskId;
  // A person's own sign-in is the owner of its own tenant, which is no shop and has no team: 404, as the routines and the
  // chat answer it.
  let shop;
  try {
    shop = await readShop(env, tenant);
  } catch {
    return json({ error: "shop_unavailable" }, 503);
  }
  if (shop === null) return json({ error: "not_found" }, 404);

  // Multi-member job (item 385d): fail closed on DO lookup errors (never degrade to single-task
  // Stop); when the stopped id is a multi-job group or any part of one, Stop stops EVERY pending,
  // waiting, and running part across the whole group atomically and sweeps running sibling tasks.
  const multi = await lookupMultiJob(env, tenant, taskId);
  if (!multi.ok) return json({ error: "task_unavailable" }, 503);
  if (multi.found) {
    const cascaded = await stopMultiMemberJob(env, tenant, multi.found.groupId, ownerActor(caller));
    if (!cascaded.ok) return json({ error: "task_unavailable" }, 503);
    if (cascaded.cancelledParts.length === 0 && cascaded.cancelledTasks.length === 0) {
      return json({ error: "not_running" }, 409);
    }
    return json({
      taskId,
      groupId: multi.found.groupId,
      cancelledParts: cascaded.cancelledParts,
      cancelledTasks: cascaded.cancelledTasks,
      superseded: cascaded.superseded,
    });
  }

  const current = await readCurrent(env, tenant, taskId);
  if (current === "not_found") return json({ error: "not_found" }, 404);
  if (current === "unavailable") return json({ error: "task_unavailable" }, 503);
  if (!current.running || !current.attempt) return json({ error: "not_running" }, 409);

  // Between the read and the stop a new claim can take the task. The stop then ends the attempt it read, which is still
  // the owner's choice; the new one runs on, and the job view shows it running, so the owner can stop it in turn.
  let stopped;
  try {
    stopped = await cancelAttempt(env, tenant, taskId, current.attempt.id, ownerActor(caller));
  } catch {
    return json({ error: "task_unavailable" }, 503);
  }
  if (!stopped.ok) {
    if (stopped.error === "stale_attempt") return json({ error: "not_running" }, 409);
    if (stopped.error === "not_found") return json({ error: "not_found" }, 404);
    return json({ error: "task_unavailable" }, 503);
  }
  // `keep` says what is known of a page or a sheet the job was keeping as it stopped: `fenced` (none landed, and none will),
  // `kept` (it landed first and stays in the Library), or `unknown` (the store did not answer in time; the job stopped anyway).
  return json({ taskId, attemptId: stopped.attempt.id, superseded: stopped.superseded.length, keep: stopped.keep });
}

type Current = { attempt: Omit<AttemptJSON, "fence"> | null; running: boolean };

/// The task's newest attempt as its object reads it for the task's own shop: `not_found` for no task of this shop,
/// `unavailable` when the object cannot be read.
async function readCurrent(env: JobsStopEnv, tenant: string, taskId: string):
  Promise<Current | "not_found" | "unavailable"> {
  try {
    const response = await env.TASK.get(env.TASK.idFromName(taskId)).fetch(new Request("https://task/attempts/current",
      { headers: { "x-tenant": tenant, "x-control": "1" } }));
    if (response.status === 404) {
      await response.body?.cancel();
      return "not_found";
    }
    if (!response.ok) {
      await response.body?.cancel();
      return "unavailable";
    }
    return await response.json<Current>();
  } catch {
    return "unavailable";
  }
}
