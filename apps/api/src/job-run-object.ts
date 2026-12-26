import { DurableObject } from "cloudflare:workers";
import type { Refused } from "./job-flow";
import { errorCode } from "./log-safe";
import type { ModelProvider } from "./model-provider";
import { runFlags, type RoutineEnv } from "./routines";
import { runWorker, type WorkerRunInput } from "./workers";

/// The switches of the chat's own that a job asked for there needs, besides the team's cloud work, which every run looks at itself
/// (job-flow.ts, `workGate`).
export const CHAT_SWITCHES = ["buddyChat", "chatJobs"] as const;

/// One run of one member's job, in an object of its own named by the job's task (item 383b): what the owner asks for in the chat
/// is started here (chat-jobs.ts), so the answer need not wait for the work, and the app can be closed while it goes on.
///
/// Why an object. A job is a model call and the writes around it, which can take minutes. Cloudflare may cancel a request's work
/// once the person's app has gone, and gives what is handed to `waitUntil` 30 seconds at most, while an object's alarm may run for
/// 15 minutes, and has no caller to lose (their limits, read on 26 Dec 2026). Each job has its own object, so two members work
/// at once and no job waits for another, as they would on the workspace's one clock (schedule-object.ts).
///
/// A run starts once at most. It waits for the alarm in memory alone: the alarm takes it and lets go of it before it begins, so an
/// alarm that comes twice, which Cloudflare allows, finds nothing to do, and an object that restarted in between has nothing to
/// start late. A caller whose answer is lost then knows only that the start is unconfirmed, and the job's own task says whether it
/// started. A run that Cloudflare's own restart cuts off is not begun again either: its attempt ends when its time is up, and the
/// owner is offered Try again (jobs-next.ts). So nothing is stored here, and the owner's words are kept with the job alone, which
/// the workspace's export reads and its deletion removes.
export class JobRunObject extends DurableObject<RoutineEnv> {
  /// The model provider, for tests that say what the member answers. Production takes it from the environment.
  provider?: ModelProvider;
  private waiting: { run: WorkerRunInput; answer: (started: StartAnswer) => void } | null = null;
  private started: Promise<StartAnswer> | null = null;

  /// `POST /start` with the run: answers once the job's first attempt is claimed, or with why nothing was started. A second one
  /// waits for the first one's answer and starts nothing, whatever it carries.
  override async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname !== "/start") return new Response(null, { status: 404 });
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const run = await request.json<WorkerRunInput>();
    this.started ??= new Promise((answer, failed) => {
      this.waiting = { run, answer };
      this.ctx.storage.setAlarm(Date.now()).catch(failed);
    });
    return Response.json(await this.started);
  }

  /// The run. It never throws, so Cloudflare never tries it again: a job that fails says so on its own task.
  override async alarm(): Promise<void> {
    const waiting = this.waiting;
    this.waiting = null;
    if (!waiting) return;
    try {
      // The operator may have turned the chat's jobs off since the route looked, and then nothing is made for this one.
      const flags = await runFlags(this.env);
      const off = CHAT_SWITCHES.find((feature) => !flags[feature]);
      if (off) return waiting.answer({ ok: false, status: 403, error: "feature_disabled", feature: off });
      const run = await runWorker(this.env, waiting.run, { flags: () => runFlags(this.env),
        ...(this.provider ? { provider: this.provider } : {}), started: () => waiting.answer({ ok: true }) });
      if (!run.ok) waiting.answer(run);
    } catch (error) {
      console.error(JSON.stringify({ event: "job_run_failed", error: errorCode(error) }));
      // It may have been thrown after the job started, and then the answer was given already and this one changes nothing.
      waiting.answer(UNCONFIRMED);
    }
  }
}

/// Whether a run started: its first attempt is claimed, or the refusal, with nothing started. `start_unconfirmed` is neither: it
/// could not be learned in time, and the job's task says which it was.
export type StartAnswer = { ok: true } | Refused;
const UNCONFIRMED = { ok: false, status: 503, error: "start_unconfirmed" } as const satisfies Refused;

/// How long a start is waited for. It is about a dozen short calls to the workspace's own objects, so it should take well under a
/// second, but Cloudflare says only that an alarm runs at or after its time, never how soon.
export const START_MS = 10_000;

/// Starts `run` in its own object, and waits at most `withinMs` to learn whether it did. The task it names must be this run's
/// alone, since the object is found by it.
export async function startRun(env: { JOB_RUN: DurableObjectNamespace }, run: WorkerRunInput & { fresh: { taskId: string } },
  withinMs = START_MS): Promise<StartAnswer> {
  const start = async (): Promise<StartAnswer> => {
    const response = await env.JOB_RUN.get(env.JOB_RUN.idFromName(run.fresh.taskId)).fetch(new Request("https://run/start",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(run) }));
    if (response.ok) return response.json<StartAnswer>();
    await response.body?.cancel();
    return UNCONFIRMED;
  };
  return (await within(withinMs, start().catch(() => UNCONFIRMED))) ?? UNCONFIRMED;
}

/// What `work` comes to, or null when it takes longer than `ms`: it goes on then, and its answer is dropped.
export async function within<T>(ms: number, work: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
