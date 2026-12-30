/// Doing a member's job again with the owner's note (item 238g; docs/connected-writes.md, 5): `POST /v1/jobs/redo` with
/// exactly `{ taskId, note }`.
///
/// A member's job is one model call and a draft, done in seconds, so there is nothing to steer while it runs: the steer is the
/// same job again, with the owner's note. The API rebuilds the job from its own task (`jobToRedo`, workers.ts, read as the
/// console's job list reads it), and runs it as `runWorker` runs any job, as a new attempt of its member on the same task, with
/// the owner named as starting it. The note reaches the model as the owner's words, masked, in the member's system prompt
/// (@manut/agent-prompts, `ownerNote`), while a customer's words stay fenced as a customer's. A job the owner asked for in the chat is
/// given their first words again beside the note (item 383b). Like the owner's ask for a month
/// of the books (`POST /v1/google/books`), it answers the run's result: the draft, or why it failed.
///
/// No approval is asked: it starts work the owner asked for, a run only drafts, and anything that would leave the app still asks
/// through approval-core. Ton's append is refused `not_redoable`: it calls no model, its rows are the shop's own, and the owner
/// asks for the month again instead. A job still running is refused `running` (stop it first), and the switches, the shop's
/// consent, Pause everyone and a member the template left off hold it back as they hold back any job.

import { canCustomMemberWork } from "@manut/member-grants";
import { SHOP_JOBS } from "@manut/shop-jobs";
import { readJsonBody } from "./body";
import type { JobFlags, JobFlowEnv } from "./job-flow";
import type { ModelProvider } from "./model-provider";
import { callerOf, hasExactly, ownerActor, readShop, type PeopleEnv } from "./people";
import { readRoutines } from "./routine-setup";
import { heldFor } from "./routine-store";
import { characterContextForWorker, jobToRedo, runWorker } from "./workers";

export type JobsRedoEnv = JobFlowEnv & PeopleEnv;

export const JOBS_REDO_PATH = "/v1/jobs/redo";

export type JobsRedoOptions = {
  flags: JobFlags;
  /// The model provider, for tests that read what the member was sent. Production leaves it to the gateway.
  provider?: ModelProvider;
};

/// A note and a task id together stay well inside this, Thai at three bytes a character and escaped JSON included.
const MAX_BODY_BYTES = 8 * 1024;
/// The longest task id the approval index keeps (approval-index.ts), as the stop route takes.
const MAX_TASK_ID = 512;
/// The longest note, in characters once trimmed (Thai counted the same as English), as a note passed on is.
export const MAX_NOTE_CHARS = 500;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// Entry point from the Worker, after the ingress gates. Answers null for any other path.
export async function jobsRedoRoute(request: Request, url: URL, env: JobsRedoEnv, options: JobsRedoOptions):
  Promise<Response | null> {
  if (url.pathname !== JOBS_REDO_PATH) return null;
  if (request.method !== "POST") return json({ error: "not_found" }, 404);
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  if (caller.role !== "owner") return json({ error: "owner_only" }, 403);
  // The query never names the shop or anything else: the session alone does.
  if (url.search !== "") return json({ error: "invalid_request" }, 400);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  // Exactly `{ taskId, note }`: a body naming a member, a job, an attempt or a shop is refused rather than read, so the job run
  // again is always the task's own and never one a client describes.
  if (!isRecord(body) || !hasExactly(body, ["taskId", "note"]) || typeof body.taskId !== "string" ||
      body.taskId.length === 0 || body.taskId.length > MAX_TASK_ID || typeof body.note !== "string") {
    return json({ error: "invalid_request" }, 400);
  }
  const note = body.note.trim();
  if (note.length === 0 || [...note].length > MAX_NOTE_CHARS) return json({ error: "invalid_note" }, 400);
  const tenant = caller.shop;
  const taskId = body.taskId;

  // A person's own sign-in is the owner of its own tenant, which is no shop and has no team: 404, as the stop answers it.
  let shop;
  try {
    shop = await readShop(env, tenant);
  } catch {
    return json({ error: "shop_unavailable" }, 503);
  }
  if (shop === null) return json({ error: "not_found" }, 404);

  const found = await jobToRedo(env, tenant, taskId, Date.now());
  if (found === undefined) return json({ error: "task_unavailable" }, 503);
  if (found === null) return json({ error: "not_found" }, 404);
  const { entry, job, day, asked, actions, characterId } = found;
  // An unconfirmed external action may already have gone out, so redo is blocked until reconciled to prevent duplicates (#1156).
  if (actions.includes("unknown")) {
    return json({ error: "unconfirmed" }, 409);
  }
  // A job still at work, waiting on the owner's answer, or with an approved send still dispatching is not done again over itself.
  if (entry.ending.state === "running" || entry.ending.state === "awaiting_owner" || actions.includes("dispatching")) {
    return json({ error: "running" }, 409);
  }
  // A job whose register row sets maxOutputTokens to 0 (Ton's append) calls no model, so a note has nothing to change: the
  // owner asks for the month again. A reply made before its task kept the message id (item 238g2) and that failed before any
  // draft cannot be rebuilt, so it is not done again either.
  if (job === null || SHOP_JOBS[entry.job].maxOutputTokens === 0 || SHOP_JOBS[job.kind].maxOutputTokens === 0) {
    return json({ error: "not_redoable" }, 409);
  }

  // Pause everyone, a member the shop's template left off, and a member paused alone start nothing new (`heldFor`), as
  // the operator's start and the owner's ask for the books keep it. A team that cannot be read starts nothing either.
  // For a custom-member task (`characterId`), verify the custom member still exists and may run this job so redoing
  // NEVER escalates back to a built-in worker (`nam`/`pim`/`ton`).
  const routines = await readRoutines(env, tenant);
  if (!routines) return json({ error: "unavailable" }, 503);
  if (characterId !== undefined) {
    if (routines.team.paused) return json({ error: "team_paused" }, 409);
    const charCtx = characterContextForWorker(routines.team, characterId);
    if (!charCtx.ok) {
      if (charCtx.reason === "not_found") return json({ error: "character_not_found" }, 404);
      return json({ error: charCtx.reason === "powers_unavailable" ? "powers_unavailable" : "invalid_character" }, 503);
    }
    if (!canCustomMemberWork(charCtx.character)) return json({ error: "member_cannot_work" }, 403);
    if (charCtx.character.jobKind !== job.kind) return json({ error: "job_not_allowed" }, 403);
  } else {
    const held = heldFor(routines.team, entry.member);
    if (held) return json({ error: held }, 409);
  }

  const run = await runWorker(env, {
    tenant,
    member: entry.member,
    ...(characterId !== undefined ? { characterId } : {}),
    job,
    startedBy: ownerActor(caller),
    ...(asked ? { asked } : {}),
    again: { taskId, day, note },
  }, { flags: options.flags, ...(options.provider ? { provider: options.provider } : {}) });
  if (!run.ok) return json({ error: run.error, ...(run.feature ? { feature: run.feature } : {}) }, run.status);
  const { ok: _ok, ...answer } = run;
  return json(answer);
}
