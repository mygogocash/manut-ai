// Pure state derivation for a member's desk (items 384a and 384d; docs/design/team-first, "The desk"):
// - Page in hand: what the member has in front of them right now, or the finished step the person clicked to look back at.
// - What they just found: colleague-style headline from real runtime data only (never fabricated), with true stopped words
//   and no verbatim repetition of the page card or visible step rows.
// - Step deduplication: ensures one known step always renders as one step row, collapsing consecutive identical reports.
// - Defense-in-depth secret masking via `@manut/mask-secrets` on every free-text field rendered by the desk.
// - True words for messages typed while a member works: distinguishes live service ("after this job" / separate chat
//   to `askWho`, never fabricating a read receipt) from Practice ("next", advancing to "read" ONLY on completed stages).
//
// Deliberately kept separate from `steps.ts` so live-steps protocol work (item 384b) stays disjoint.
import { maskSecrets } from "@manut/mask-secrets";
import type { Job, JobRow, JobStage } from "../runtime/mission";
import type { CanvasStep } from "./steps";
import { deskText } from "./deskCopy";

export type DeskPageMode = "live" | "lookback" | "waiting" | "done" | "stopped";
export type DeskPageSourceKind = "saw" | "draft" | "summary" | "goal" | "step";

export interface DeskPageView {
  readonly mode: DeskPageMode;
  /** True only while the member is actively working and we are viewing live state (never when stopped or looking back). */
  readonly busy: boolean;
  /** Heading label above the page card (step lookback, draft status, or member watching). */
  readonly heading: string;
  /** Which field populated `content`, so JobView never repeats the same goal or summary twice below the card. */
  readonly contentKind: DeskPageSourceKind;
  /** The masked text in hand (step snapshot `saw`, draft, summary, or goal). Never fabricated; raw tool IDs stay under the hood. */
  readonly content: string;
  /** 0-based index of the trace step being viewed when looking back, or null when at live/current view. */
  readonly lookbackIndex: number | null;
}

export interface DeskHeadlineView {
  /** Colleague-style finding line shown under the page in hand, or null when all real info is already shown once. */
  readonly text: string | null;
  /** True when the job is stopped and nothing looks busy. */
  readonly stopped: boolean;
  /** True when the headline came directly from `job.summary`, so JobView avoids rendering a second copy below Steps. */
  readonly usesSummary: boolean;
}

export interface DeduplicatedStep {
  readonly step: CanvasStep;
  /** Original index in the raw `canvasSteps(job)` list so expansion/scrubber indices stay aligned with `job.trace`. */
  readonly rawIndex: number;
}

const WORKING_STAGES: ReadonlySet<JobStage> = new Set<JobStage>(["working", "approved"]);
const COMPLETED_STAGES: ReadonlySet<JobStage> = new Set<JobStage>(["sent", "checked", "drafted"]);
const ENDED_STAGES: ReadonlySet<JobStage> = new Set<JobStage>(["sent", "checked", "drafted", "cancelled", "failed", "unconfirmed", "partly"]);

export const isDeskWorking = (stage: JobStage): boolean => WORKING_STAGES.has(stage);
export const isDeskCompleted = (stage: JobStage): boolean => COMPLETED_STAGES.has(stage);
export const isDeskEnded = (stage: JobStage): boolean => ENDED_STAGES.has(stage);

/** Masks secrets and trims untrusted or runtime-supplied text before rendering on the auto-opened desk. */
export function cleanDeskText(raw: string | null | undefined): string {
  if (!raw) return "";
  return maskSecrets(raw).trim();
}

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
 *  When `lookbackIndex` points to a trace step, shows that step's masked page (`saw` or `found`) with `mode: "lookback"`
 *  and uses `lookbackDisplayNumber` (the visible 1-based step number after deduplication) when supplied.
 *  Raw technical `step.tool` / executor identifiers are deliberately excluded (they belong in Under the hood). */
export function deskPageInHand(
  job: Job,
  who: string,
  lookbackIndex: number | null,
  lookbackDisplayNumber?: number,
): DeskPageView {
  const name = cleanDeskText(who) || cleanDeskText(job.bot);
  if (lookbackIndex !== null && lookbackIndex >= 0 && lookbackIndex < job.trace.length) {
    const step = job.trace[lookbackIndex];
    const snapshot = cleanDeskText(step.saw);
    const displayNum = lookbackDisplayNumber ?? lookbackIndex + 1;
    return {
      mode: "lookback",
      busy: false,
      heading: deskText("desk.page.lookback", { n: displayNum }),
      contentKind: snapshot ? "saw" : "step",
      content: snapshot || cleanDeskText(step.found),
      lookbackIndex,
    };
  }

  let latestWithSaw: Job["trace"][number] | null = null;
  for (let i = job.trace.length - 1; i >= 0; i -= 1) {
    if (job.trace[i].saw?.trim()) {
      latestWithSaw = job.trace[i];
      break;
    }
  }

  const sawText = cleanDeskText(latestWithSaw?.saw);
  const draftText = cleanDeskText(job.draft);
  const summaryText = cleanDeskText(job.summary);
  const goalText = cleanDeskText(job.goal);

  if (job.stage === "cancelled") {
    const contentKind: DeskPageSourceKind = sawText ? "saw" : draftText ? "draft" : goalText ? "goal" : "summary";
    const content = sawText || draftText || goalText || summaryText;
    return {
      mode: "stopped",
      busy: false,
      heading: deskText("desk.page.stopped"),
      contentKind,
      content,
      lookbackIndex: null,
    };
  }

  if (isDeskWorking(job.stage)) {
    // Prefer a real step snapshot or draft in hand; otherwise show the request in hand so `job.summary` can serve as
    // the distinct colleague-style finding headline directly beneath without repeating any paragraph twice.
    const contentKind: DeskPageSourceKind = sawText ? "saw" : draftText ? "draft" : goalText ? "goal" : "summary";
    const content = sawText || draftText || goalText || summaryText;
    const heading =
      contentKind === "draft"
        ? deskText("desk.page.draftWriting")
        : deskText("desk.page.inHand", { who: name });
    return {
      mode: "live",
      busy: true,
      heading,
      contentKind,
      content,
      lookbackIndex: null,
    };
  }

  if (job.stage === "proposed") {
    const contentKind: DeskPageSourceKind = draftText ? "draft" : sawText ? "saw" : goalText ? "goal" : "summary";
    const content = draftText || sawText || goalText || summaryText;
    return {
      mode: "waiting",
      busy: false,
      heading: draftText ? deskText("desk.page.draftReady") : deskText("desk.finding.waiting", { who: name }),
      contentKind,
      content,
      lookbackIndex: null,
    };
  }

  // Ended or paused: lead with the draft if written, else the latest step snapshot, else the request in hand.
  const contentKind: DeskPageSourceKind = draftText ? "draft" : sawText ? "saw" : goalText ? "goal" : "summary";
  const content = draftText || sawText || goalText || summaryText;
  const heading =
    contentKind === "draft"
      ? deskText("desk.page.draftReady")
      : contentKind === "summary"
        ? deskText("desk.page.summary")
        : deskText("desk.page.goal");
  return {
    mode: "done",
    busy: false,
    heading,
    contentKind,
    content,
    lookbackIndex: null,
  };
}

/** Derives "what the member just found" directly from the job's real runtime state.
 *  Never invents findings, never repeats `page.content` or `page.heading`, and never duplicates a visible step row.
 *  For a cancelled job, says "Stopped. Nothing was sent" ONLY when `job.unsent === true`. */
export function deskHeadline(
  job: Job,
  steps: readonly DeduplicatedStep[],
  who: string,
  page?: Pick<DeskPageView, "content" | "heading">,
): DeskHeadlineView {
  const name = cleanDeskText(who) || cleanDeskText(job.bot);
  const stepTexts = new Set(steps.map((s) => cleanDeskText(s.step.words)));
  const summaryText = cleanDeskText(job.summary);
  const latestTrace = job.trace.length > 0 ? cleanDeskText(job.trace[job.trace.length - 1].found) : "";

  if (job.stage === "cancelled") {
    const text = job.unsent ? deskText("desk.finding.stoppedUnsent") : deskText("desk.finding.stopped");
    return { text, stopped: true, usesSummary: false };
  }

  // Prefer the colleague-style summary when present and distinct from the page card and step rows.
  if (summaryText && summaryText !== page?.content && !stepTexts.has(summaryText)) {
    return { text: summaryText, stopped: false, usesSummary: true };
  }

  if (job.stage === "proposed") {
    const text = latestTrace && !stepTexts.has(latestTrace) ? latestTrace : deskText("desk.finding.waiting", { who: name });
    if (text === page?.heading || text === page?.content) return { text: null, stopped: false, usesSummary: false };
    return { text, stopped: false, usesSummary: false };
  }

  if (isDeskWorking(job.stage)) {
    if (latestTrace && !stepTexts.has(latestTrace) && latestTrace !== page?.content) {
      return { text: latestTrace, stopped: false, usesSummary: false };
    }
    if (steps.length === 0) {
      return { text: deskText("desk.finding.starting", { who: name }), stopped: false, usesSummary: false };
    }
    // Every known step is already displayed verbatim in the steps list below, so avoid printing a duplicate row.
    return { text: null, stopped: false, usesSummary: false };
  }

  if (latestTrace && !stepTexts.has(latestTrace) && latestTrace !== page?.content) {
    return { text: latestTrace, stopped: false, usesSummary: false };
  }
  return { text: null, stopped: false, usesSummary: false };
}

export type DeskTypedPhase = "idle" | "queued" | "read";

/** True words for messages typed while a member works (rule 6 and item 384d):
 *  - On the live service (`liveService === true`), a job reads what it was given when it starts and desk follow-ups go
 *    to `askWho` (Manut on Connected) in a new chat; the UI NEVER fabricates `"{who} has read this."` without backend
 *    read confirmation.
 *  - In Practice (`liveService === false`), idle says `"{who} reads new messages next."`, after sending says
 *    `"{who} will read this next."`, and ONLY advances to `"{who} has read this."` when the job completes (`sent`/`checked`/`drafted`). */
export function deskTypedNotice(opts: {
  working: boolean;
  liveService: boolean;
  who: string;
  /** Actual recipient of the desk ask box (`job.askTo ?? job.bot`), when different from the working member `who`. */
  askWho?: string;
  phase: DeskTypedPhase;
}): string | null {
  const { working, liveService, who, phase } = opts;
  const member = cleanDeskText(who);
  if (!member) return null;
  const recipient = cleanDeskText(opts.askWho) || member;
  const differentRecipient = recipient !== member;

  if (liveService) {
    // Live service provides no read receipt for separate follow-up chats, so never claim `"{who} has read this."`.
    if (phase === "queued") {
      return differentRecipient
        ? deskText("desk.typed.liveAskToQueued", { askWho: recipient, who: member })
        : deskText("desk.typed.liveQueued", { who: member });
    }
    if (!working) return null;
    return differentRecipient
      ? deskText("desk.typed.liveAskToHint", { askWho: recipient, who: member })
      : deskText("desk.typed.liveHint", { who: member });
  }

  if (phase === "read") return deskText("desk.typed.read", { who: member });
  if (phase === "queued") return deskText("desk.typed.nextQueued", { who: member });
  if (!working) return null;
  return deskText("desk.typed.nextHint", { who: member });
}

/** True words shown above a chat's composer while a member is actively working on a job in this chat (item 384d). */
export function chatWorkingNotice(opts: { who: string; liveService: boolean }): string {
  const member = cleanDeskText(opts.who);
  return deskText(opts.liveService ? "desk.chatWorking.live" : "desk.chatWorking.next", { who: member });
}

/** One-line summary detail for a completed desk run in chat (rule 9): masked title of what was worked on, when ended. */
export function deskDoneTitle(row: Pick<JobRow, "title" | "stage"> | undefined): string | null {
  if (!row || !isDeskEnded(row.stage)) return null;
  const cleaned = cleanDeskText(row.title);
  return cleaned || null;
}
