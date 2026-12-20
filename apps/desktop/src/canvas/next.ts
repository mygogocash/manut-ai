// What a job offers after it ended badly (item 237o; docs/design/redesign/flows/team.md "Watch a job", Error and Partial), kept
// apart from the canvas so each offer can be tested by the job's state without one:
//
// - Failed: Try this step again, or Skip it.
// - Partly done: Try this step again (the part that did not go).
// - Cancelled (stopped by the owner): Start it again.
//
// The canvas offers only what the runtime says it has a road for (`Job.next`): a button the runtime would only refuse pretends.
// Where it has none (on Connected, a task that is no member's job; item 237o2 gave a member's job the road), the canvas says so in
// a line instead, and the job's Do it again with a note, when it has one, is the real way to run it again. Every offer is the owner's own press: nothing is ever retried by itself
// (flows/approvals.md, Error), and a step that sends asks again through Needs you, with a new request.
import type { Key } from "../i18n";
import type { Job, JobNextAct, JobStage } from "../runtime/mission";

/** What each ended stage may offer, in the order the buttons stand. A stage not listed offers nothing. */
const BY_STAGE: Partial<Record<JobStage, readonly JobNextAct[]>> = {
  failed: ["retry", "skip"],
  partly: ["retry"],
  cancelled: ["restart"],
};

/** The offers the canvas draws for a job: what its stage may offer and its runtime has a road for, both. */
export function jobOffers(job: Pick<Job, "stage" | "next">): JobNextAct[] {
  const may = BY_STAGE[job.stage] ?? [];
  const has = new Set(job.next ?? []);
  return may.filter((act) => has.has(act));
}

/** The line a job that ended badly shows when its runtime has no road for what its stage would offer, so the person is told
 *  rather than left with nothing to press; null when there is an offer, or nothing to offer at this stage. `redo` says whether
 *  Do it again with a note is there, which then is the way to run the job again. An unconfirmed job always explains why no
 *  retry is offered, because the send may already have gone out. */
export function noOfferLine(job: Pick<Job, "stage" | "next" | "redo">): Key | null {
  if (job.stage === "unconfirmed") return "canvas.next.unconfirmed";
  // A runtime that lists `next`, even empty, has the road: an empty list says nothing is left to do for this job (a failed step
  // already skipped), which is not "not here yet".
  if (!BY_STAGE[job.stage] || job.next !== undefined) return null;
  return job.redo ? "job.next.noneRedo" : "job.next.none";
}

/** The button's words for each offer. */
export const OFFER_WORD: Record<JobNextAct, Key> = {
  retry: "job.next.retry",
  skip: "job.next.skip",
  restart: "job.next.restart",
};

/** What the canvas says once the runtime took an offer: the step is being tried again (or asks first), it was skipped and the
 *  job now says Partly done, or a new run started. Said only after the runtime answered. */
export const OFFER_DONE: Record<JobNextAct, Key> = {
  retry: "job.next.retried",
  skip: "job.next.skipped",
  restart: "job.next.restarted",
};

/** A press's own id, made once per press and sent with every delivery of it, so the runtime does a press once however often
 *  it arrives (rule 3). */
export function pressId(): string {
  return crypto.randomUUID();
}
