// Why a member needs a look, on its own page (the redesign's team flow: "A member with a failed job shows Needs a look in red words, with
// the reason on its page"; item 359), the rules apart from the drawing. The tile already says why the member's last turn stopped
// (teamLine.ts); the page adds what the member's newest job says, read from that job's steps, which is the one place a job's failure is
// written down. Only what a step says is shown: no step, no reason, and a job that could not be read says nothing more than the tile does
// (CodeRabbit rule 7: say only what is known).
import { plainStepReason } from "../runtime/http/stepReason";
import type { Job, JobRow, TraceStep } from "../runtime/mission";
import { load, type Load } from "./load";
import { reasonOf } from "./teamLine";

/** The job whose failure may say why the member needs a look: its newest job, when it failed or is unconfirmed. An older failure that a newer job
 *  has followed is not why the member needs a look now, and nor is one that Show older read, which is told as it stood then. `jobs` are the
 *  member's own, in any order. */
export function failedJobOf<T extends Pick<JobRow, "stage" | "at" | "older">>(jobs: readonly T[]): T | null {
  const newest = jobs.filter((j) => !j.older).sort((a, b) => b.at - a.at)[0];
  return newest?.stage === "failed" || newest?.stage === "unconfirmed" ? newest : null;
}

/** What the newest step of a job's trace that failed says, translated from raw API codes into plain words (item 359b)
 *  and cut as a tile cuts a reason (`reasonOf`), or null when no step failed or the step says nothing. The newest, as
 *  the one Try this step again is about (runtime/mock/host.ts `failedStep`); the trace is oldest first. */
export function stepReason(trace: readonly Pick<TraceStep, "found" | "result">[]): string | null {
  const failed = [...trace].reverse().find((s) => s.result === "fail");
  return (failed ? reasonOf(plainStepReason(failed.found)) : "") || null;
}

/** The reason a failed job of `shop` gives, or null when the answer is no longer wanted. An answer is dropped when a later read was started
 *  (`latest`), when another workspace is shown by the time it lands (`shown`), or while a switch of workspace is unresolved (`switching`),
 *  so a slow read of one member's job never draws on another's page (rules 1 and 5). A refusal is returned as the refusal, never as "no
 *  reason": "the read failed" and "no step failed" are two states (rule 2). */
export async function readMemberWhy(o: {
  shop: string | null;
  ask: () => Promise<Pick<Job, "trace">>;
  shown: () => string | null;
  latest: () => boolean;
  switching?: () => boolean;
}): Promise<Load<string | null> | null> {
  if (o.switching?.()) return null;
  const r = await load(o.ask);
  if (!o.latest() || o.shown() !== o.shop || o.switching?.()) return null;
  return r.kind === "ready" ? { kind: "ready", value: stepReason(r.value.trace) } : r;
}
