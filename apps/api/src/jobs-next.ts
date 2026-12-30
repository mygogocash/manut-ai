/// The owner's next step for a member's job that ended badly (item 237o2; docs/decisions/237o-job-next-steps.md and
/// 237o2-job-next-connected.md; docs/pilot-api.md, "The owner's next step for a job"): `POST /v1/jobs/next` with exactly
/// `{ taskId, act, pressId, attemptId }`.
///
/// - `retry`, Try this step again, for a job whose newest attempt failed: the member does the job again as a new attempt on the
///   same task, as Do it again does with no note (jobs-redo.ts), claimed only while the attempt pressed on is still the newest.
/// - `skip`, for the same job: the failed attempt is marked skipped, so the job reads Partly done, and nothing runs or is sent.
/// - `restart`, Start it again, for a job the owner stopped (or whose every request was declined or ran out): the job as a new
///   run on a new task, and the stopped one kept as it was.
///
/// The press's id is the press's own, made once on the screen: the task takes it once (`POST /next` in task-object.ts), and a
/// second delivery answers `already` with the job it showed, doing nothing more. `attemptId` is the newest attempt as the screen
/// read it, so a press on a view the job has since moved past is refused `moved` rather than acting on what changed.
///
/// Nothing here sends, posts, pays or deletes, and nothing is retried by itself. A job that sends does so only through the ask
/// its own run raises: Ton's append asks the owner again with a new approval-core request in the new attempt, and a request the
/// failed attempt asked is superseded by the new claim (`runningAttemptSync`), so an earlier answer is never reused.
///
/// What is read before the press is taken (the shop, Pause everyone, the job, the switches and consent) is read again where it
/// counts: the task object takes the press only against the attempt and state it holds then, and the run's own claim checks
/// again, after its last await, that the attempt pressed on is still the newest (`claimAttempt`'s `after`); the run reads the
/// switches, consent and the pause hold again as it starts, and the member's permissions inside its attempt (`decide`).

import { canCustomMemberWork } from "@manut/member-grants";
import { readJsonBody } from "./body";
import { workGate, type JobFlags, type JobFlowEnv } from "./job-flow";
import type { ModelProvider } from "./model-provider";
import { callerOf, hasExactly, ownerActor, readShop, type PeopleEnv } from "./people";
import { readRoutines } from "./routine-setup";
import { heldFor } from "./routine-store";
import type { NextPressJSON } from "./task-object";
import { characterContextForWorker, jobToRedo, runWorker, type JobToRedo } from "./workers";

export type JobsNextEnv = JobFlowEnv & PeopleEnv;

export const JOBS_NEXT_PATH = "/v1/jobs/next";

export type JobsNextOptions = {
  flags: JobFlags;
  /// The model provider, for tests that read what the member was sent. Production leaves it to the gateway.
  provider?: ModelProvider;
};

export type JobNextAct = "retry" | "skip" | "restart";
const ACTS: readonly JobNextAct[] = ["retry", "skip", "restart"];

/// A body of four short fields stays well inside this.
const MAX_BODY_BYTES = 4 * 1024;
/// The longest task id the approval index keeps (approval-index.ts), as the stop and redo routes take.
const MAX_TASK_ID = 512;
/// The longest attempt id: the task object mints UUIDs, and refuses an executor or model name past this.
const MAX_ATTEMPT_ID = 128;
/// A press's id, as the task object takes it (task-object.ts `PRESS_ID`).
const PRESS_ID = /^[A-Za-z0-9_-]{8,64}$/;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// What the job offers now, as the desktop draws it (apps/desktop/src/runtime/http/work.ts `nextOf`): Try again and Skip for a
/// newest attempt that failed (or can no longer act: its lease or deadline lapsed) and was not skipped; Start it again for one
/// the owner stopped, or one that asked and whose every request was declined or ran out, so nothing went or is on its way;
/// nothing for a job still running, done, skipped or waiting. Any unknown action blocks all three choices, even after
/// a failure or a stop, because the send may have gone out.
export function nextOffers(found: Pick<JobToRedo, "newest" | "actions">, nowMs: number): JobNextAct[] {
  const { newest, actions } = found;
  const nowS = nowMs / 1000;
  if (newest.status === "active" && newest.leaseUntil > nowS && newest.deadline > nowS) return [];
  if (newest.skippedAt !== undefined) return [];
  if (actions.includes("unknown")) return [];
  if (newest.outcome === "failed" || newest.status === "active") return ["retry", "skip"];
  // A stop does not stop a send the owner approved that is dispatching, which may still go, so no restart while one is.
  if (newest.outcome === "cancelled") return actions.includes("dispatching") ? [] : ["restart"];
  if (newest.outcome === "awaiting_owner" && actions.length > 0 &&
      actions.every((state) => state === "rejected" || state === "expired")) {
    return ["restart"];
  }
  return [];
}

type TaskAnswer<T> = { ok: true; value: T } | { ok: false; status: number; error: string };

/// One control-plane call to the task's object for the caller's shop. A 404 is no such task of this shop; anything else that is
/// not a success is the object's own refusal, or `task_unavailable` when it cannot be read.
async function taskNext<T>(env: JobsNextEnv, tenant: string, taskId: string, path: string, body?: unknown):
  Promise<TaskAnswer<T>> {
  try {
    const response = await env.TASK.get(env.TASK.idFromName(taskId)).fetch(new Request(`https://task${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "x-tenant": tenant, "x-control": "1", ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
    const read = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (response.ok && read) return { ok: true, value: read as T };
    if (response.status === 404) return { ok: false, status: 404, error: "not_found" };
    if (response.status === 409 && typeof read?.error === "string") return { ok: false, status: 409, error: read.error };
    return { ok: false, status: 503, error: "task_unavailable" };
  } catch {
    return { ok: false, status: 503, error: "task_unavailable" };
  }
}

/// Entry point from the Worker, after the ingress gates. Answers null for any other path.
export async function jobsNextRoute(request: Request, url: URL, env: JobsNextEnv, options: JobsNextOptions):
  Promise<Response | null> {
  if (url.pathname !== JOBS_NEXT_PATH) return null;
  if (request.method !== "POST") return json({ error: "not_found" }, 404);
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  if (caller.role !== "owner") return json({ error: "owner_only" }, 403);
  // The query never names the shop or anything else: the session alone does.
  if (url.search !== "") return json({ error: "invalid_request" }, 400);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  // Exactly `{ taskId, act, pressId, attemptId }`: a body naming a member, a step, a shop or a new task is refused rather than
  // read, so what runs is always the task's own job, and a restart's new task is the API's to name.
  if (!isRecord(body) || !hasExactly(body, ["taskId", "act", "pressId", "attemptId"]) || typeof body.taskId !== "string" ||
      body.taskId.length === 0 || body.taskId.length > MAX_TASK_ID || !ACTS.includes(body.act as JobNextAct) ||
      typeof body.pressId !== "string" || !PRESS_ID.test(body.pressId) || typeof body.attemptId !== "string" ||
      body.attemptId.length === 0 || body.attemptId.length > MAX_ATTEMPT_ID) {
    return json({ error: "invalid_request" }, 400);
  }
  const tenant = caller.shop;
  const { taskId, pressId, attemptId } = body as { taskId: string; pressId: string; attemptId: string };
  const act = body.act as JobNextAct;

  // A person's own sign-in is the owner of its own tenant, which is no shop and has no team: 404, as the stop answers it.
  let shop;
  try {
    shop = await readShop(env, tenant);
  } catch {
    return json({ error: "shop_unavailable" }, 503);
  }
  if (shop === null) return json({ error: "not_found" }, 404);

  // The press first: one the task already took answers what it answered, whatever moved since, so a second delivery of it does
  // nothing more (rule 3). Another shop's task, or a task that is no member's job, is not found.
  const found = await jobToRedo(env, tenant, taskId, Date.now());
  if (found === undefined) return json({ error: "task_unavailable" }, 503);
  if (found === null) return json({ error: "not_found" }, 404);
  const prior = await taskNext<{ press: NextPressJSON | null }>(env, tenant, taskId, `/next/${pressId}`);
  if (!prior.ok) return json({ error: prior.error }, prior.status);
  if (prior.value.press) return json({ taskId: prior.value.press.job, already: true });

  // Pause everyone, a member the template left off and a member paused alone hold every press, as Practice holds them; a team that
  // cannot be read holds them too. For a custom-member task (`found.characterId`), re-verify custom member existence and
  // declared job before retrying/restarting so `next` NEVER escalates back to a built-in worker.
  const routines = await readRoutines(env, tenant);
  if (!routines) return json({ error: "unavailable" }, 503);
  if (found.characterId !== undefined) {
    if (routines.team.paused) return json({ error: "team_paused" }, 409);
    if (act !== "skip") {
      const charCtx = characterContextForWorker(routines.team, found.characterId);
      if (!charCtx.ok) {
        if (charCtx.reason === "not_found") return json({ error: "character_not_found" }, 404);
        return json({ error: charCtx.reason === "powers_unavailable" ? "powers_unavailable" : "invalid_character" }, 503);
      }
      if (!canCustomMemberWork(charCtx.character)) return json({ error: "member_cannot_work" }, 403);
      if (found.job !== null && charCtx.character.jobKind !== found.job.kind) {
        return json({ error: "job_not_allowed" }, 403);
      }
    }
  } else {
    const held = heldFor(routines.team, found.entry.member);
    if (held) return json({ error: held }, 409);
  }
  // A Skip since the screen read the job moved it too: its view still showed the failed step to try.
  if (found.newest.id !== attemptId || found.newest.skippedAt !== undefined) return json({ error: "moved" }, 409);
  if (!nextOffers(found, Date.now()).includes(act)) return json({ error: "not_offered" }, 409);
  // A job the task no longer holds enough of to run again (a reply whose message id was never kept) can only be skipped.
  if (act !== "skip" && found.job === null) return json({ error: "not_redoable" }, 409);
  if (act !== "skip") {
    const refused = await workGate(env, tenant, options.flags, false);
    if (refused) return json({ error: refused.error, ...(refused.feature ? { feature: refused.feature } : {}) }, refused.status);
  }

  // The task takes the press against what it holds now, once. A restart names its new task here, so a second delivery shows it.
  const fresh = act === "restart" ? `worker-task-${crypto.randomUUID()}` : null;
  const taken = await taskNext<{ already: boolean; press: NextPressJSON }>(env, tenant, taskId, "/next",
    { pressId, act, attemptId, ...(fresh ? { job: fresh } : {}) });
  if (!taken.ok) return json({ error: taken.error }, taken.status);
  if (taken.value.already) return json({ taskId: taken.value.press.job, already: true });
  if (act === "skip") return json({ taskId, already: false });

  const job = found.job;
  if (job === null) return json({ error: "not_redoable" }, 409);
  let run;
  try {
    run = await runWorker(env, {
      tenant,
      member: found.entry.member,
      ...(found.characterId !== undefined ? { characterId: found.characterId } : {}),
      job,
      startedBy: ownerActor(caller),
      // A job the owner asked for in the chat (item 383b) keeps their words, in this run and on a new task.
      ...(found.asked ? { asked: found.asked } : {}),
      ...(fresh ? { fresh: { taskId: fresh, day: found.day } }
        : { again: { taskId, day: found.day, after: { attemptId, press: pressId } } }),
    }, { flags: options.flags, ...(options.provider ? { provider: options.provider } : {}) });
  } catch {
    // The run may have started before it threw: the press stays taken, and the owner reads the job to see.
    return json({ error: "next_unconfirmed" }, 503);
  }
  if (!run.ok) {
    // Refused before any attempt was claimed, so nothing ran: the press is let go, and the next press is a new try. Should
    // the task say a newer claim holds it, the run did start (a second delivery's claim lost to the first): that is `already`.
    const forgot = await taskNext<{ forgot: boolean }>(env, tenant, taskId, "/next/forget", { pressId });
    if (!forgot.ok && forgot.error === "started") return json({ taskId: fresh ?? taskId, already: true });
    return json({ error: run.error, ...(run.feature ? { feature: run.feature } : {}) }, run.status);
  }
  const { ok: _ok, ...answer } = run;
  return json({ ...answer, already: false });
}
