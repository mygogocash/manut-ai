// Pure state derivation for a member's desk (items 384a, 384c, 384d, and 385c; docs/design/team-first, "The desk"):
// - Page in hand: what the member has in front of them right now, or the finished step the person clicked to look back at.
// - Page kinds & source attribution (item 384c): binds strictly to worker-reported `TraceStep.live.page` and
//   `TraceStep.live.sources` (never guessed by the screen).
// - Member-to-member asks (item 385c): extracts open peer-ask steps (`live.askedMember` / `ask_member`) with two faces.
// - What they just found: colleague-style headline from real runtime data only (never fabricated), with true stopped words
//   and no verbatim repetition of the page card or visible step rows.
// - Step deduplication: ensures one known step always renders as one step row, collapsing consecutive identical reports.
// - Defense-in-depth secret masking via `@manut/mask-secrets` on every free-text field rendered by the desk.
// - True words for messages typed while a member works: distinguishes live service ("after this job" / separate chat
//   to `askWho`, never fabricating a read receipt) from Practice ("next", advancing to "read" ONLY on completed stages).
//
// Deliberately imports `dedupeTraceSteps` read-only from `steps.ts` so Lane A's live-steps contract stays untouched.
import { maskSecrets } from "@manut/mask-secrets";
import type { Job, JobRow, JobStage, TraceLiveMeta, TraceStep } from "../runtime/mission";
import { dedupeTraceSteps, type CanvasStep } from "./steps";
import { deskText, type DeskKey } from "./deskCopy";

export type LiveStepPageKind = NonNullable<TraceLiveMeta["page"]>;
export type LiveStepSourceRef = NonNullable<TraceLiveMeta["sources"]>[number];

export type DeskPageMode = "live" | "lookback" | "waiting" | "done" | "stopped";
export type DeskPageSourceKind = "saw" | "draft" | "summary" | "goal" | "step";

export interface DeskPageLine {
  readonly index: number;
  readonly text: string;
  /** True ONLY when an explicit worker-reported `LiveStepSourceRef.lineIds` entry matches this line (never guessed). */
  readonly marked: boolean;
  readonly lineId: string | null;
}

export interface DeskReportedPage {
  readonly pageKind: LiveStepPageKind;
  readonly label: string;
  /** Index in `dedupeTraceSteps(job.trace)` of the newest step that reported this page kind. */
  readonly stepIndex: number;
  readonly refId: string | null;
  readonly hasMarkedLines: boolean;
}

export interface DeskSourceChip {
  readonly kind: LiveStepPageKind;
  readonly label: string;
  readonly refId: string | null;
  readonly lineIds: readonly string[];
  /** Index in `dedupeTraceSteps(job.trace)` of a step matching this source page so the owner can jump to check it. */
  readonly targetStepIndex: number | null;
}

export interface DeskPageView {
  readonly mode: DeskPageMode;
  /** True only while the member is actively working and we are viewing live state (never when stopped or looking back). */
  readonly busy: boolean;
  /** Heading label above the page card (step lookback, draft status, or member watching). */
  readonly heading: string;
  /** Which field populated `content`, so JobView never repeats the same goal or summary twice below the card. */
  readonly contentKind: DeskPageSourceKind;
  /** Worker-reported page kind (message, facts, payments, draft, made, approval, member_ask), or null when legacy/unreported. */
  readonly pageKind: LiveStepPageKind | null;
  /** Localized badge label for `pageKind`, or null when unreported. */
  readonly pageKindLabel: string | null;
  /** True when the worker marked this step as customer-masked so privacy stays visible. */
  readonly customerMasked: boolean;
  /** The masked text in hand (step snapshot `saw`, draft, summary, or goal). Never fabricated; raw tool IDs stay under the hood. */
  readonly content: string;
  /** Lines of `content`, with `marked: true` ONLY for lines explicitly named in worker-reported `sources[].lineIds`. */
  readonly lines: readonly DeskPageLine[];
  /** Worker-reported source references used for this view (item 384c). Empty when the worker reported none. */
  readonly sources: readonly DeskSourceChip[];
  /** Distinct pages the worker actually reported across this job's steps (never fabricated). */
  readonly pages: readonly DeskReportedPage[];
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
  /** Original index in the raw `canvasSteps(job)` list so expansion/scrubber indices stay aligned with `dedupeTraceSteps(job.trace)`. */
  readonly rawIndex: number;
}

export type DeskMemberAskStatus = "working" | "waiting" | "done" | "failed" | "stopped";

/** One member-to-member question reported by a worker step (item 385c; rule 7). */
export interface DeskMemberAsk {
  readonly id: string;
  readonly stepIndex: number;
  readonly fromMember: string;
  readonly toMember: string;
  readonly summary: string;
  readonly detail: string;
  readonly status: DeskMemberAskStatus;
  readonly mailMessageId: string | null;
  readonly customerMasked: boolean;
}

const WORKING_STAGES: ReadonlySet<JobStage> = new Set<JobStage>(["working", "approved"]);
const COMPLETED_STAGES: ReadonlySet<JobStage> = new Set<JobStage>(["sent", "checked", "drafted"]);
const ENDED_STAGES: ReadonlySet<JobStage> = new Set<JobStage>(["sent", "checked", "drafted", "cancelled", "failed", "unconfirmed", "partly"]);

export const isDeskWorking = (stage: JobStage): boolean => WORKING_STAGES.has(stage);
export const isDeskCompleted = (stage: JobStage): boolean => COMPLETED_STAGES.has(stage);
export const isDeskEnded = (stage: JobStage): boolean => ENDED_STAGES.has(stage);

const PAGE_KIND_KEY: Record<LiveStepPageKind, DeskKey> = {
  message: "desk.pageKind.message",
  facts: "desk.pageKind.facts",
  payments: "desk.pageKind.payments",
  draft: "desk.pageKind.draft",
  made: "desk.pageKind.made",
  approval: "desk.pageKind.approval",
  member_ask: "desk.pageKind.member_ask",
};

export function deskPageKindLabel(kind: LiveStepPageKind): string {
  return deskText(PAGE_KIND_KEY[kind]);
}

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

/** Collects worker-reported source references from the active/lookback step, or across all steps when viewing a finished job
 *  (item 384c). Never invents or infers sources when the worker reported none. */
function collectRawSources(trace: readonly TraceStep[], focusIndex: number | null, includeAll: boolean): readonly LiveStepSourceRef[] {
  const seen = new Set<string>();
  const out: LiveStepSourceRef[] = [];
  const pushFrom = (step: TraceStep | undefined) => {
    const refs = step?.live?.sources;
    if (!refs?.length) return;
    for (const ref of refs) {
      const key = `${ref.kind}\0${ref.refId ?? ""}\0${(ref.lineIds ?? []).join(",")}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(ref);
    }
  };
  if (focusIndex !== null) pushFrom(trace[focusIndex]);
  if (includeAll) {
    for (const step of trace) pushFrom(step);
  }
  return out;
}

/** Maps a worker-reported `lineId` onto a 0-based line index of `content` strictly by explicit syntax (never by guessing
 *  content overlap): accepts `L<n>`, `line-<n>`, `line_<n>`, `<n>` (1-based line numbers) or an exact `[id]` / `id:` prefix. */
function matchReportedLineId(lineText: string, index: number, lineIds: readonly string[]): string | null {
  const oneBased = String(index + 1);
  const trimmed = lineText.trimStart();
  for (const rawId of lineIds) {
    const id = rawId.trim();
    if (!id) continue;
    if (id === oneBased || id === `L${oneBased}` || id === `l${oneBased}` || id === `line-${oneBased}` || id === `line_${oneBased}`) {
      return id;
    }
    if (trimmed.startsWith(`[${id}]`) || trimmed.startsWith(`${id}:`)) {
      return id;
    }
  }
  return null;
}

/** Splits `content` into lines and marks ONLY lines explicitly named in worker-reported `sources[].lineIds` for `pageKind`.
 *  When no sources or no `lineIds` match, every line has `marked: false` (zero guesswork). */
export function deskPageLines(
  content: string,
  sources: readonly LiveStepSourceRef[],
  pageKind: LiveStepPageKind | null,
): DeskPageLine[] {
  const relevantLineIds: string[] = [];
  for (const src of sources) {
    if (pageKind !== null && src.kind !== pageKind) continue;
    if (src.lineIds?.length) {
      for (const id of src.lineIds) relevantLineIds.push(id);
    }
  }
  const rawLines = content.split("\n");
  return rawLines.map((text, index) => {
    const lineId = relevantLineIds.length > 0 ? matchReportedLineId(text, index, relevantLineIds) : null;
    return { index, text, marked: lineId !== null, lineId };
  });
}

/** Lists the distinct pages a worker actually reported in `job.trace`, preserving first-seen order while pointing each page
 *  at its newest trace step index so the owner can inspect the message, confirmed facts, and draft directly (item 384c). */
export function deskJobPages(job: Pick<Job, "trace">): DeskReportedPage[] {
  const trace = dedupeTraceSteps(job.trace);
  const byKind = new Map<LiveStepPageKind, { stepIndex: number; refId: string | null; hasMarkedLines: boolean }>();
  const markedKinds = new Set<LiveStepPageKind>();
  for (const step of trace) {
    for (const src of step.live?.sources ?? []) {
      if (src.lineIds && src.lineIds.length > 0) markedKinds.add(src.kind);
    }
  }
  for (let i = 0; i < trace.length; i += 1) {
    const pageKind = trace[i].live?.page;
    if (!pageKind) continue;
    const prev = byKind.get(pageKind);
    byKind.set(pageKind, {
      stepIndex: i,
      refId: trace[i].live?.refId ?? prev?.refId ?? null,
      hasMarkedLines: markedKinds.has(pageKind),
    });
  }
  const out: DeskReportedPage[] = [];
  for (const [pageKind, info] of byKind) {
    out.push({
      pageKind,
      label: deskPageKindLabel(pageKind),
      stepIndex: info.stepIndex,
      refId: info.refId,
      hasMarkedLines: info.hasMarkedLines,
    });
  }
  return out;
}

function toSourceChips(sources: readonly LiveStepSourceRef[], pages: readonly DeskReportedPage[]): DeskSourceChip[] {
  const pageByKind = new Map(pages.map((p) => [p.pageKind, p]));
  return sources.map((src) => ({
    kind: src.kind,
    label: deskPageKindLabel(src.kind),
    refId: src.refId ?? null,
    lineIds: src.lineIds ?? [],
    targetStepIndex: pageByKind.get(src.kind)?.stepIndex ?? null,
  }));
}

/** Derives the "Page in hand" shown first on the member's desk from real runtime data only.
 *  When `lookbackIndex` points to a trace step, shows that step's masked page (`saw` or `found`) with `mode: "lookback"`,
 *  uses `lookbackDisplayNumber` (visible 1-based step number after deduplication) when supplied, and marks source lines
 *  strictly from worker-reported `live.sources`. Raw technical `step.tool` IDs stay strictly inside Under the hood. */
export function deskPageInHand(
  job: Job,
  who: string,
  lookbackIndex: number | null,
  lookbackDisplayNumber?: number,
): DeskPageView {
  const name = cleanDeskText(who) || cleanDeskText(job.bot);
  const trace = dedupeTraceSteps(job.trace);
  const pages = deskJobPages({ trace });

  if (lookbackIndex !== null && lookbackIndex >= 0 && lookbackIndex < trace.length) {
    const step = trace[lookbackIndex];
    const snapshot = cleanDeskText(step.saw);
    const pageKind = step.live?.page ?? null;
    // Include job-wide source refs that reference this step's pageKind so looking back at "message" or "facts"
    // after the draft step finishes shows the exact lines the draft step reported using (item 384c, rule 5).
    const rawSources = collectRawSources(trace, lookbackIndex, true);
    const matchingSources = pageKind ? rawSources.filter((s) => s.kind === pageKind) : collectRawSources(trace, lookbackIndex, false);
    const content = snapshot || cleanDeskText(step.found);
    const displayNum = lookbackDisplayNumber ?? lookbackIndex + 1;
    return {
      mode: "lookback",
      busy: false,
      heading: deskText("desk.page.lookback", { n: displayNum }),
      contentKind: snapshot ? "saw" : "step",
      pageKind,
      pageKindLabel: pageKind ? deskPageKindLabel(pageKind) : null,
      customerMasked: step.live?.customerMasked === true,
      content,
      lines: deskPageLines(content, matchingSources, pageKind),
      sources: toSourceChips(matchingSources, pages),
      pages,
      lookbackIndex,
    };
  }

  const latestTrace = trace.length > 0 ? trace[trace.length - 1] : null;
  let latestWithSawIdx = -1;
  for (let i = trace.length - 1; i >= 0; i -= 1) {
    if (trace[i].saw?.trim()) {
      latestWithSawIdx = i;
      break;
    }
  }
  const latestWithSaw = latestWithSawIdx >= 0 ? trace[latestWithSawIdx] : null;
  const activeStep = latestWithSaw ?? latestTrace;
  const activeStepIdx = latestWithSawIdx >= 0 ? latestWithSawIdx : trace.length - 1;
  const allSources = collectRawSources(trace, activeStepIdx >= 0 ? activeStepIdx : null, true);
  const activeMasked = activeStep?.live?.customerMasked === true || trace.some((s) => s.live?.customerMasked === true);

  const sawText = cleanDeskText(latestWithSaw?.saw);
  const draftText = cleanDeskText(job.draft);
  const summaryText = cleanDeskText(job.summary);
  const goalText = cleanDeskText(job.goal);

  if (job.stage === "cancelled") {
    const contentKind: DeskPageSourceKind = sawText ? "saw" : draftText ? "draft" : goalText ? "goal" : "summary";
    const content = sawText || draftText || goalText || summaryText;
    const pageKind = activeStep?.live?.page ?? (contentKind === "draft" ? "draft" : null);
    return {
      mode: "stopped",
      busy: false,
      heading: deskText("desk.page.stopped"),
      contentKind,
      pageKind,
      pageKindLabel: pageKind ? deskPageKindLabel(pageKind) : null,
      customerMasked: activeMasked,
      content,
      lines: deskPageLines(content, allSources, pageKind),
      sources: toSourceChips(allSources, pages),
      pages,
      lookbackIndex: null,
    };
  }

  if (isDeskWorking(job.stage)) {
    // Prefer a real step snapshot or draft in hand; otherwise show the request in hand so `job.summary` can serve as
    // the distinct colleague-style finding headline directly beneath without repeating any paragraph twice.
    const contentKind: DeskPageSourceKind = sawText ? "saw" : draftText ? "draft" : goalText ? "goal" : "summary";
    const content = sawText || draftText || goalText || summaryText;
    const pageKind = activeStep?.live?.page ?? (contentKind === "draft" ? "draft" : null);
    const heading =
      contentKind === "draft"
        ? deskText("desk.page.draftWriting")
        : deskText("desk.page.inHand", { who: name });
    return {
      mode: "live",
      busy: true,
      heading,
      contentKind,
      pageKind,
      pageKindLabel: pageKind ? deskPageKindLabel(pageKind) : null,
      customerMasked: activeMasked,
      content,
      lines: deskPageLines(content, allSources, pageKind),
      sources: toSourceChips(allSources, pages),
      pages,
      lookbackIndex: null,
    };
  }

  if (job.stage === "proposed") {
    const contentKind: DeskPageSourceKind = draftText ? "draft" : sawText ? "saw" : goalText ? "goal" : "summary";
    const content = draftText || sawText || goalText || summaryText;
    const pageKind: LiveStepPageKind | null = contentKind === "draft" ? "draft" : (activeStep?.live?.page ?? null);
    return {
      mode: "waiting",
      busy: false,
      heading: draftText ? deskText("desk.page.draftReady") : deskText("desk.finding.waiting", { who: name }),
      contentKind,
      pageKind,
      pageKindLabel: pageKind ? deskPageKindLabel(pageKind) : null,
      customerMasked: activeMasked,
      content,
      lines: deskPageLines(content, allSources, pageKind),
      sources: toSourceChips(allSources, pages),
      pages,
      lookbackIndex: null,
    };
  }

  // Ended or paused: lead with the draft if written, else the latest step snapshot, else the request in hand.
  const contentKind: DeskPageSourceKind = draftText ? "draft" : sawText ? "saw" : goalText ? "goal" : "summary";
  const content = draftText || sawText || goalText || summaryText;
  const pageKind: LiveStepPageKind | null = contentKind === "draft" ? "draft" : (activeStep?.live?.page ?? null);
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
    pageKind,
    pageKindLabel: pageKind ? deskPageKindLabel(pageKind) : null,
    customerMasked: activeMasked,
    content,
    lines: deskPageLines(content, allSources, pageKind),
    sources: toSourceChips(allSources, pages),
    pages,
    lookbackIndex: null,
  };
}

/** Extracts member-to-member asks from a job's deduplicated trace (item 385c; rule 7).
 *  Fail-closed: never marks an ask done unless the service explicitly confirmed `confirmedDone === true`. */
export function deskMemberAsks(job: Pick<Job, "bot" | "stage" | "trace">): DeskMemberAsk[] {
  const trace = dedupeTraceSteps(job.trace);
  const out: DeskMemberAsk[] = [];
  for (let i = 0; i < trace.length; i += 1) {
    const step = trace[i];
    const live = step.live;
    if (!live) continue;
    const isMemberAsk = live.kind === "ask_member" || live.page === "member_ask" || Boolean(live.askedMember);
    if (!isMemberAsk || !live.askedMember) continue;

    let status: DeskMemberAskStatus;
    if (step.result === "fail" || live.status === "failed") status = "failed";
    else if (step.result === "stopped" || live.status === "stopped" || job.stage === "cancelled") status = "stopped";
    else if (step.result === "pass" && step.confirmedDone === true) status = "done";
    else if (live.status === "waiting") status = "waiting";
    else status = "working";

    const foundText = cleanDeskText(step.found);
    const sawText = cleanDeskText(step.saw);
    out.push({
      id: step.stepId ?? `member-ask-${i}`,
      stepIndex: i,
      fromMember: live.member || job.bot,
      toMember: live.askedMember,
      summary: foundText,
      detail: sawText || foundText,
      status,
      mailMessageId: live.mailMessageId ?? null,
      customerMasked: live.customerMasked === true,
    });
  }
  return out;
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
  const trace = dedupeTraceSteps(job.trace);
  const stepTexts = new Set(steps.map((s) => cleanDeskText(s.step.words)));
  const summaryText = cleanDeskText(job.summary);
  const latestTrace = trace.length > 0 ? cleanDeskText(trace[trace.length - 1].found) : "";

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
