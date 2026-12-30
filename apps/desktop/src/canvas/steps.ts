// The job canvas's rules, kept apart from the canvas so they can be tested without one (item 325): how a job's steps read
// (done, the current one, one that waits on the owner, one that failed, one a stop cut short), what the tag in the header
// says, when the controls that follow a finished job show, and how a long job folds its finished steps.
//
// The steps are the job's trace as the runtime reports it, each in the words the runtime gives (`found`), with nothing
// made up: when the runtime supplies `plannedSteps`, those upcoming steps are drawn hollow after the current step while
// the job runs (item 325b), and struck through if the job was stopped half-way; when absent, no later steps are guessed.
// A job that waits for the owner's yes ends with that wait, since the runtime does say so (its stage is `proposed`).
// Money is integer satang, written by job.ts.
import { maskSecrets } from "@manut/mask-secrets";
import { maskLiveStepText } from "../../../../packages/agent-events/src/liveSteps";
import { t, type Key } from "../i18n";
import type { JobPartState } from "../../../../packages/team-mail/src/multiJob";
import type { Job, JobStage, TraceStep } from "../runtime/mission";
import { satangText, stepTime, tokensText } from "../pages/job";

/** How a step stands. `waiting` is the owner's yes; `stopped` is a step cut short; `skipped` is a failed step the owner chose to
 *  leave undone (item 237o); `planned` is an upcoming step the
 *  runtime reported before it began (drawn hollow). */
export type StepState = "done" | "current" | "waiting" | "failed" | "stopped" | "skipped" | "planned";

export interface CanvasStep {
  /** what the step did, in the runtime's words */
  words: string;
  state: StepState;
  /** how long it took, or null for the wait on the owner or a planned step, which is not work done yet */
  time: string | null;
  /** what it cost, or null when it cost nothing */
  cost: string | null;
  /** the current step has run this long without ending, which the canvas says without alarm */
  slow: boolean;
}

/** One executed trace step shaped for the step-by-step Replay scrubber (item 325b). */
export interface ReplayStep {
  tool: string;
  words: string;
  state: StepState;
  time: string | null;
  cost: string | null;
  tokens: string | null;
  saw: string | null;
}

/** A step under way this long is slow (the flow's "Slow": after 30s on one step it says so). */
export const SLOW_MS = 30_000;
/** Over this many steps, the finished ones fold into a count (the flow's "Long job"). */
export const FOLD_OVER = 12;
/** The most upcoming planned steps shown after the live trace, bounding a hostile or noisy runtime list. */
export const PLANNED_STEPS_MAX = 32;
/** The longest a planned step's text is drawn, in UTF-16 units (what a text box counts); longer ends in an ellipsis (item 325c). */
export const PLANNED_STEP_CHARS_MAX = 200;

/** The stages a job is still going in: it works, waits for the owner, or is held by Pause everyone. */
const GOING: ReadonlySet<JobStage> = new Set<JobStage>(["proposed", "approved", "working", "paused"]);
/** The stages after which a step still marked running did not finish. */
const CUT: ReadonlySet<JobStage> = new Set<JobStage>(["cancelled", "paused", "failed", "unconfirmed", "partly"]);

/** Whether the job has ended, so Stop gives way to Do it again, Something was wrong and Replay. */
export const jobEnded = (stage: JobStage): boolean => !GOING.has(stage);

function isLiveTraceStep(step: Pick<TraceStep, "stepId" | "confirmedDone" | "live">): boolean {
  return step.stepId !== undefined || step.confirmedDone !== undefined || step.live !== undefined;
}

function isConfirmedDoneStep(step: Pick<TraceStep, "result" | "confirmedDone" | "live">): boolean {
  return (
    step.result === "pass" &&
    step.confirmedDone === true &&
    step.live?.status !== "failed" &&
    step.live?.status !== "stopped"
  );
}

function isTerminalTraceStep(step: Pick<TraceStep, "result" | "confirmedDone" | "live">): boolean {
  return isConfirmedDoneStep(step) || step.result === "fail" || step.result === "stopped" || step.result === "skipped";
}

/** Deduplicates live trace steps sharing a `stepId` (item 384b), keeping first-seen order and merging later updates
 *  without regressing a confirmed terminal or waiting step back to running. Legacy steps without a `stepId` pass through untouched. */
export function dedupeTraceSteps(trace: readonly TraceStep[]): TraceStep[] {
  const out: TraceStep[] = [];
  const indexById = new Map<string, number>();
  for (const step of trace) {
    if (!step.stepId) {
      out.push(step);
      continue;
    }
    const existingIdx = indexById.get(step.stepId);
    if (existingIdx === undefined) {
      indexById.set(step.stepId, out.length);
      out.push(step);
      continue;
    }
    const prev = out[existingIdx];
    if (isTerminalTraceStep(prev)) continue;
    const nextTerminal = isTerminalTraceStep(step);
    // Never let a non-terminal running step overwrite an already-waiting step.
    if (prev.live?.status === "waiting" && !nextTerminal && step.live?.status !== "waiting") continue;
    if (nextTerminal || step.live?.status === "waiting" || (step.ms >= 0 && prev.ms < 0)) {
      out[existingIdx] = { ...prev, ...step };
    }
  }
  return out;
}

function traceStepState(stage: JobStage, step: Pick<TraceStep, "result" | "stepId" | "confirmedDone" | "live">): StepState {
  // Terminal failure/stopped/skipped outcomes always take precedence over waiting.
  if (step.result === "fail") return "failed";
  if (step.result === "stopped") return "stopped";
  if (step.result === "skipped") return "skipped";
  if (step.live?.status === "waiting") return "waiting";
  // Live service steps (item 384b) fail closed: a step NEVER shows done unless the service explicitly confirmed it.
  if (isLiveTraceStep(step)) {
    if (step.result === "pass" && step.confirmedDone === true && (step.live === undefined || step.live.status === "done")) {
      return "done";
    }
    if (stage === "proposed") return "waiting";
    if (CUT.has(stage) || jobEnded(stage)) return "stopped";
    return "current";
  }
  // Legacy / Practice trace steps: a run still marked running on a job that waits for the owner is waiting with it, not
  // working: it wrote the request and holds its place until the answer.
  const running: StepState = CUT.has(stage) ? "stopped" : stage === "proposed" ? "waiting" : jobEnded(stage) ? "done" : "current";
  return step.result === "running" ? running : "done";
}

export function canvasSteps(job: Pick<Job, "stage" | "trace" | "plannedSteps">): CanvasStep[] {
  const steps = dedupeTraceSteps(job.trace).map((s): CanvasStep => {
    const state = traceStepState(job.stage, s);
    return { words: s.found, state, time: stepTime(s.ms), cost: s.costSatang === null ? null : satangText(s.costSatang), slow: state === "current" && s.ms >= SLOW_MS };
  });
  if (job.stage === "proposed") steps.push({ words: t("canvas.askStep"), state: "waiting", time: null, cost: null, slow: false });
  // Upcoming steps supplied by the runtime are drawn hollow while the job is still going. Any job that has ended, a stopped one
  // too, draws none: they never outlive the job's end, and a stopped job did not take them (item 325c).
  if (job.plannedSteps?.length && !jobEnded(job.stage)) {
    const plannedState: StepState = "planned";
    let added = 0;
    for (const raw of job.plannedSteps) {
      const trimmed = typeof raw === "string" ? raw.trim() : "";
      if (!trimmed) continue;
      // A step's text is cut at the limit with a mark, so a runtime that sends a paragraph cannot fill the canvas.
      const words = trimmed.length > PLANNED_STEP_CHARS_MAX ? `${trimmed.slice(0, PLANNED_STEP_CHARS_MAX - 1).trimEnd()}…` : trimmed;
      steps.push({ words, state: plannedState, time: null, cost: null, slow: false });
      added += 1;
      if (added >= PLANNED_STEPS_MAX) break;
    }
  }
  return steps;
}

/** The executed trace steps of a job, in order, for step-by-step Replay scrubbing (item 325b). Planned steps that never
 *  ran are left out so every slider position corresponds to a real step the member took. */
export function replaySteps(job: Pick<Job, "stage" | "trace">): ReplayStep[] {
  return dedupeTraceSteps(job.trace).map((s) => ({
    tool: s.tool,
    words: s.found,
    state: traceStepState(job.stage, s),
    time: stepTime(s.ms),
    cost: s.costSatang === null ? null : satangText(s.costSatang),
    tokens: s.tokens === null ? null : tokensText(s.tokens),
    saw: s.saw?.trim() ? s.saw : null,
  }));
}

/** What a screen reader hears for a step: its state first ("Done: read the last 6 messages"), as the flow asks. */
export function stepSaid(step: Pick<CanvasStep, "state" | "words">): string {
  return t(`canvas.st.${step.state}` as Key, { words: step.words });
}

/** The step the canvas announces politely as it changes: the work under way first, then the newest wait (the owner's yes is
 *  the last row), and only when neither is left the newest step that failed or was cut short. An earlier failed attempt is
 *  history, so a live attempt after it is the one announced, and so is a retry that finished: the newest step decides, and an
 *  old failure before a step that is done is not announced over it (CodeRabbit on #527). Null when that newest step is done,
 *  so a finished job announces nothing more. */
export function liveStep(steps: readonly CanvasStep[]): CanvasStep | null {
  const newest = (...states: StepState[]) => {
    for (let i = steps.length - 1; i >= 0; i--) if (states.includes(steps[i].state)) return steps[i];
    return null;
  };
  const live = newest("current") ?? newest("waiting");
  if (live) return live;
  const last = newest("failed", "stopped", "done");
  return last && last.state !== "done" ? last : null;
}

/** The tag in the canvas's header, in the kit's tones: blue works, amber waits on the owner, green is done, red needs a look. */
const TAG: Record<JobStage, { word: Key; tone: "work" | "wait" | "ok" | "bad" | "idle" }> = {
  proposed: { word: "canvas.tag.waiting", tone: "wait" },
  approved: { word: "canvas.tag.working", tone: "work" },
  working: { word: "canvas.tag.working", tone: "work" },
  paused: { word: "canvas.tag.paused", tone: "idle" },
  sent: { word: "canvas.tag.done", tone: "ok" },
  checked: { word: "canvas.tag.done", tone: "ok" },
  drafted: { word: "canvas.tag.done", tone: "ok" },
  cancelled: { word: "canvas.tag.stopped", tone: "idle" },
  failed: { word: "canvas.tag.look", tone: "bad" },
  unconfirmed: { word: "canvas.tag.unconfirmed", tone: "wait" },
  partly: { word: "canvas.tag.look", tone: "wait" },
};

export const canvasTag = (stage: JobStage): { word: Key; tone: "work" | "wait" | "ok" | "bad" | "idle" } => TAG[stage];

/** Whether a trace step tool represents an external write (send, post, pay, submit, append, delete) whose side effects must
 *  never be blindly repeated without confirmation or reconciliation (#1156). */
export const isExternalStepTool = (tool: string): boolean => /(^|[._-])(send|post|pay|submit|publish|append|delete)\b/i.test(tool);

/** Completed prior steps before the first interrupted (failed, stopped, or waiting) step, preserving earlier step evidence
 *  during recovery so the canvas proves finished work is kept (#1156). */
export interface PreservedStepEvidence {
  readonly index: number;
  readonly tool: string;
  readonly words: string;
  readonly saw: string | null;
  readonly time: string | null;
  readonly cost: string | null;
}

export function preservedStepEvidence(job: Pick<Job, "stage" | "trace">): PreservedStepEvidence[] {
  const out: PreservedStepEvidence[] = [];
  const trace = dedupeTraceSteps(job.trace);
  for (let i = 0; i < trace.length; i++) {
    const s = trace[i];
    const state = traceStepState(job.stage, s);
    if (state === "failed" || state === "stopped" || state === "current") break;
    if (state !== "done") continue;
    out.push({
      index: i,
      tool: s.tool,
      words: s.found,
      saw: s.saw?.trim() ? s.saw.trim() : null,
      time: stepTime(s.ms),
      cost: s.costSatang === null ? null : satangText(s.costSatang),
    });
  }
  return out;
}

/** A long job's list: the finished steps before the first that is not finished fold into a count, unless shown. Only a job of
 *  more than FOLD_OVER steps folds, and never its last step, so there is always a step to read. */
export function foldSteps(steps: readonly CanvasStep[], shown: boolean): { folded: number; rest: readonly CanvasStep[] } {
  if (shown || steps.length <= FOLD_OVER) return { folded: 0, rest: steps };
  const first = steps.findIndex((s) => s.state !== "done");
  const folded = first === -1 ? steps.length - 1 : first;
  return folded > 0 ? { folded, rest: steps.slice(folded) } : { folded: 0, rest: steps };
}

/** One row for a multi-member job part on the desk (item 385d): names the member, the part, its state, and plain localized
 *  words explaining what it waits for or why a failed dependency or Stop halted it. */
export interface MultiJobPartRow {
  readonly partId: string;
  readonly member: string;
  readonly title: string;
  readonly state: StepState;
  readonly note: string | null;
  readonly blockedBy?: string;
}

function safePartTitle(raw: string): string {
  return maskLiveStepText(raw, { mask: maskSecrets, stripPii: true });
}

export function multiJobPartSteps(
  parts: readonly JobPartState[],
  memberLabel: (memberId: string) => string = (id) => id,
): MultiJobPartRow[] {
  const byId = new Map<string, JobPartState>(parts.map((p) => [p.partId, p]));
  return parts.map((part): MultiJobPartRow => {
    const cleanTitle = safePartTitle(part.title);
    let state: StepState;
    let note: string | null = null;
    switch (part.status) {
      case "done":
        state = "done";
        break;
      case "running":
        state = "current";
        break;
      case "awaiting_owner":
        state = "waiting";
        note = t("canvas.askStep");
        break;
      case "failed":
        state = "failed";
        break;
      case "blocked": {
        state = "stopped";
        const blocker = part.blockedBy ? byId.get(part.blockedBy) : undefined;
        note = t("livestep.part.blocked", { what: blocker ? safePartTitle(blocker.title) : safePartTitle(part.blockedBy ?? cleanTitle) });
        break;
      }
      case "cancelled":
        state = "stopped";
        note = t("livestep.part.stopped");
        break;
      case "pending":
      case "waiting": {
        state = "planned";
        const firstUnfinishedDep = part.dependsOn
          .map((depId) => byId.get(depId))
          .find((dep) => dep && dep.status !== "done");
        if (firstUnfinishedDep) {
          note = t("livestep.part.waiting", {
            who: memberLabel(firstUnfinishedDep.member),
            what: safePartTitle(firstUnfinishedDep.title),
          });
        }
        break;
      }
    }
    return {
      partId: part.partId,
      member: part.member,
      title: cleanTitle,
      state,
      note,
      ...(part.blockedBy ? { blockedBy: part.blockedBy } : {}),
    };
  });
}
