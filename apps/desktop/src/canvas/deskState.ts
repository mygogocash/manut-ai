// Pure state derivation for a member's desk (items 384a and 384d; docs/design/team-first, "The desk"):
// - Page in hand: what the member has in front of them right now, or the finished step the person clicked to look back at.
// - What they just found: colleague-style headline from real runtime data only (never fabricated), with true stopped words.
// - Step deduplication: ensures one known step always renders as one step row, collapsing consecutive identical reports.
// - True words for messages typed while a member works: distinguishes the live service ("after this job") from Practice ("next").
//
// Deliberately kept separate from `steps.ts` so live-steps protocol work (item 384b) stays disjoint.
import type { Job, JobRow, JobStage } from "../runtime/mission";
import type { CanvasStep } from "./steps";
import { deskText } from "./deskCopy";

export type DeskPageMode = "live" | "lookback" | "waiting" | "done" | "stopped";

export interface DeskPageView {
  readonly mode: DeskPageMode;
  /** True only while the member is actively working and we are viewing live state (never when stopped or looking back). */
  readonly busy: boolean;
  /** Heading label above the page card (step name, draft label, or lookback indicator). */
  readonly heading: string;
  /** Optional subtitle naming the active step tool or source when looking at a trace step. */
  readonly source: string | null;
  /** The actual text in hand (step snapshot `saw`, draft being written, summary, or goal). Never fabricated. */
  readonly content: string;
  /** 0-based index of the trace step being viewed when looking back, or null when at live/current view. */
  readonly lookbackIndex: number | null;
}

export interface DeskHeadlineView {
  /** Colleague-style finding line shown under the page in hand. */
  readonly text: string;
  /** True when the job is stopped and nothing looks busy. */
  readonly stopped: boolean;
  /** True when the single known step already carries the exact same text as the headline (so UI avoids duplicating rows). */
  readonly matchesSingleStep: boolean;
}

export interface DeduplicatedStep {
  readonly step: CanvasStep;
  /** Original index in the raw `canvasSteps(job)` list so expansion/scrubber indices stay aligned with `job.trace`. */
  readonly rawIndex: number;
}

const WORKING_STAGES: ReadonlySet<JobStage> = new Set<JobStage>(["working", "approved"]);
const ENDED_STAGES: ReadonlySet<JobStage> = new Set<JobStage>(["sent", "checked", "drafted", "cancelled", "failed", "unconfirmed", "partly"]);

export const isDeskWorking = (stage: JobStage): boolean => WORKING_STAGES.has(stage);
export const isDeskEnded = (stage: JobStage): boolean => ENDED_STAGES.has(stage);

/** Collapses exact duplicate step rows when a runtime reports the same step twice, while preserving original indices
 *  for step expansion and Replay scrubbing. With one known step, returns strictly one entry. */
export function dedupeKnownSteps(steps: readonly CanvasStep[]): DeduplicatedStep[] {
  const out: DeduplicatedStep[] = [];
  for (let i = 0; i < steps.length; i += 1) {
    const cur = steps[i];
    const prev = out.length > 0 ? out[out.length - 1].step : null;
    if (
      prev &&
      prev.words.trim() === cur.words.trim() &&
      prev.state === cur.state &&
      prev.time === cur.time &&
      prev.cost === cur.cost
    ) {
      continue;
    }
    out.push({ step: cur, rawIndex: i });
  }
  return out;
}

/** Derives the "Page in hand" shown first on the member's desk from real runtime data only.
 *  When `lookbackIndex` points to a trace step, shows that step's page (`saw` or `found`) with `mode: "lookback"`
 *  so "Back to now" returns to the live view. */
export function deskPageInHand(job: Job, who: string, lookbackIndex: number | null): DeskPageView {
  const name = who || job.bot;
  if (lookbackIndex !== null && lookbackIndex >= 0 && lookbackIndex < job.trace.length) {
    const step = job.trace[lookbackIndex];
    const snapshot = step.saw?.trim();
    return {
      mode: "lookback",
      busy: false,
      heading: deskText("desk.page.lookback", { n: lookbackIndex + 1 }),
      source: step.tool || null,
      content: snapshot || step.found,
      lookbackIndex,
    };
  }

  // Find the newest trace step that has a real page snapshot (`saw`) or active finding.
  const latestTrace = job.trace.length > 0 ? job.trace[job.trace.length - 1] : null;
  let latestWithSaw: Job["trace"][number] | null = null;
  for (let i = job.trace.length - 1; i >= 0; i -= 1) {
    if (job.trace[i].saw?.trim()) {
      latestWithSaw = job.trace[i];
      break;
    }
  }

  if (job.stage === "cancelled") {
    return {
      mode: "stopped",
      busy: false,
      heading: job.unsent ? deskText("desk.finding.stoppedUnsent") : deskText("desk.finding.stopped"),
      source: latestWithSaw?.tool ?? latestTrace?.tool ?? null,
      content: latestWithSaw?.saw?.trim() || job.draft?.trim() || job.summary?.trim() || job.goal,
      lookbackIndex: null,
    };
  }

  if (isDeskWorking(job.stage)) {
    const content = latestWithSaw?.saw?.trim() || job.draft?.trim() || job.summary?.trim() || job.goal;
    const heading = latestWithSaw
      ? deskText("desk.page.inHand", { who: name })
      : job.draft?.trim()
        ? deskText("desk.page.draft")
        : deskText("desk.page.inHand", { who: name });
    return {
      mode: "live",
      busy: true,
      heading,
      source: latestWithSaw?.tool ?? latestTrace?.tool ?? null,
      content,
      lookbackIndex: null,
    };
  }

  if (job.stage === "proposed") {
    return {
      mode: "waiting",
      busy: false,
      heading: job.draft?.trim() ? deskText("desk.page.draft") : deskText("desk.finding.waiting", { who: name }),
      source: latestWithSaw?.tool ?? null,
      content: job.draft?.trim() || latestWithSaw?.saw?.trim() || job.summary?.trim() || job.goal,
      lookbackIndex: null,
    };
  }

  // Ended or paused: lead with the draft if written, else the latest step snapshot, else the summary or goal.
  const hasDraft = Boolean(job.draft?.trim());
  return {
    mode: "done",
    busy: false,
    heading: hasDraft ? deskText("desk.page.draft") : deskText("desk.page.goal"),
    source: hasDraft ? null : (latestWithSaw?.tool ?? null),
    content: job.draft?.trim() || latestWithSaw?.saw?.trim() || job.summary?.trim() || job.goal,
    lookbackIndex: null,
  };
}

/** Derives "what the member just found" directly from the job's real runtime state.
 *  Never invents findings. For a cancelled job, says "Stopped. Nothing was sent" only when `job.unsent === true`. */
export function deskHeadline(job: Job, steps: readonly DeduplicatedStep[], who: string): DeskHeadlineView {
  const name = who || job.bot;
  const singleStepWords = steps.length === 1 ? steps[0].step.words.trim() : null;

  if (job.stage === "cancelled") {
    const text = job.unsent ? deskText("desk.finding.stoppedUnsent") : deskText("desk.finding.stopped");
    return { text, stopped: true, matchesSingleStep: singleStepWords !== null && singleStepWords === text };
  }

  if (job.stage === "proposed") {
    const latestTrace = job.trace.length > 0 ? job.trace[job.trace.length - 1].found.trim() : "";
    const text = latestTrace || deskText("desk.finding.waiting", { who: name });
    return { text, stopped: false, matchesSingleStep: singleStepWords !== null && singleStepWords === text };
  }

  if (isDeskWorking(job.stage)) {
    const latestTrace = job.trace.length > 0 ? job.trace[job.trace.length - 1].found.trim() : "";
    const text = latestTrace || job.summary?.trim() || deskText("desk.finding.starting", { who: name });
    return { text, stopped: false, matchesSingleStep: singleStepWords !== null && singleStepWords === text };
  }

  const summary = job.summary?.trim();
  const latestTrace = job.trace.length > 0 ? job.trace[job.trace.length - 1].found.trim() : "";
  const text = summary || latestTrace || job.goal;
  return { text, stopped: false, matchesSingleStep: singleStepWords !== null && singleStepWords === text };
}

export type DeskTypedPhase = "idle" | "queued" | "read";

/** True words for messages typed while a member works (rule 6 and item 384d):
 *  On the live service (`liveService === true`), a job reads what it was given when it starts, so new words are read
 *  after this job. In Practice (`liveService === false`), the member reads them next, then confirms once read. */
export function deskTypedNotice(opts: {
  working: boolean;
  liveService: boolean;
  who: string;
  phase: DeskTypedPhase;
}): string | null {
  const { working, liveService, who, phase } = opts;
  if (!who) return null;
  if (phase === "read") return deskText("desk.typed.read", { who });
  if (phase === "queued") {
    return deskText(liveService ? "desk.typed.liveQueued" : "desk.typed.nextQueued", { who });
  }
  if (!working) return null;
  return deskText(liveService ? "desk.typed.liveHint" : "desk.typed.nextHint", { who });
}

/** True words shown above a chat's composer while a member is actively working on a job in this chat (item 384d). */
export function chatWorkingNotice(opts: { who: string; liveService: boolean }): string {
  return deskText(opts.liveService ? "desk.chatWorking.live" : "desk.chatWorking.next", { who: opts.who });
}

/** One-line summary detail for a completed desk run in chat (rule 9): what was read/worked on, when distinct and ended. */
export function deskDoneTitle(row: Pick<JobRow, "title" | "stage"> | undefined): string | null {
  if (!row || !isDeskEnded(row.stage)) return null;
  const trimmed = row.title.trim();
  return trimmed || null;
}
