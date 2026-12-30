// Pure state derivation for a member's desk (items 384a, 384c, 384d, and 385c; docs/design/team-first, "The desk"):
// - Page in hand: what the member has in front of them right now, or the finished step the person clicked to look back at.
// - Page kinds & source attribution (item 384c): binds strictly to worker-reported `TraceStep.live.page` and
//   `TraceStep.live.sources` (never guessed by the screen, failing closed on missing pageKind or mismatched refId).
// - Member-to-member asks (item 385c): extracts open peer-ask steps (`ask_member` / `member_ask`, excluding `handoff`)
//   with two faces and fail-closed completion status.
// - What they just found: colleague-style headline from real runtime data only (never fabricated), with true stopped words
//   and no verbatim repetition of the page card, visible step rows, or open member asks.
// - Step deduplication: ensures one known step always renders as one step row, collapsing consecutive identical reports.
// - Defense-in-depth secret AND PII masking via `@manut/mask-secrets` + email/phone/Thai-ID/Luhn-card stripping on every
//   free-text and metadata field rendered by the desk.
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
  /** Stable React key distinguishing pages with distinct `(pageKind, refId)`. */
  readonly key: string;
  readonly pageKind: LiveStepPageKind;
  readonly label: string;
  /** Index in `dedupeTraceSteps(job.trace)` of the newest step that reported this page. */
  readonly stepIndex: number;
  readonly stepId: string | null;
  readonly refId: string | null;
  readonly hasMarkedLines: boolean;
}

export interface DeskSourceChip {
  /** Non-colliding React key covering kind, refId, sorted lineIds, and slot index. */
  readonly chipKey: string;
  readonly kind: LiveStepPageKind;
  readonly label: string;
  readonly refId: string | null;
  /** Normalized, deduplicated, and target-validated line IDs (zero empty/duplicate/out-of-bounds inflation). */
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
  /** True ONLY when the active page's own step was marked customer-masked (never bleeds across unrelated pages). */
  readonly customerMasked: boolean;
  /** The masked text in hand (step snapshot `saw`, draft, summary, or goal). Never fabricated; raw tool IDs stay under the hood. */
  readonly content: string;
  /** Lines of `content`, with `marked: true` ONLY for lines explicitly named in worker-reported `sources[].lineIds`. */
  readonly lines: readonly DeskPageLine[];
  /** Worker-reported source references used for this view (item 384c). Empty when the worker reported none. */
  readonly sources: readonly DeskSourceChip[];
  /** Distinct pages the worker actually reported across this job's steps (never fabricated). */
  readonly pages: readonly DeskReportedPage[];
  /** Index in `dedupeTraceSteps(job.trace)` of the page currently displayed (either live active step or lookback step). */
  readonly activeStepIndex: number | null;
  /** Index in `dedupeTraceSteps(job.trace)` of the current/live default step, so clicking it returns to live view. */
  readonly liveStepIndex: number | null;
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
  /** Additional conversation detail from `step.saw` when distinct from `summary`, or null when nothing extra was reported. */
  readonly detail: string | null;
  readonly status: DeskMemberAskStatus;
  readonly mailMessageId: string | null;
  readonly customerMasked: boolean;
}

const DESK_MASK = "••••";
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_RE = /(^|[^\d])((?:\+?66[-.\s]?|0)[1-9]\d?(?:[-.\s]?\d{3,4}){2})(?=$|[^\d])/g;
const DIGIT_RUN_RE = /(^|[^\d])(\d(?:[\s.-]?\d){12,18})(?=$|[^\d])/g;
const SECRET_ID_RE = /^(?:sk-|pk_|rk_|ghp_|gho_|github_pat_|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,}|e2b_|xox[baprs]-)/i;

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

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    const n0 = digits.charCodeAt(i) - 48;
    if (n0 < 0 || n0 > 9) return false;
    let n = n0;
    if (double) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    double = !double;
  }
  return sum % 10 === 0;
}

function thaiNationalIdValid(digits: string): boolean {
  if (digits.length !== 13 || digits[0] === "0") return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += (digits.charCodeAt(i) - 48) * (13 - i);
  }
  const check = (11 - (sum % 11)) % 10;
  return check === digits.charCodeAt(12) - 48;
}

function stripPii(text: string): string {
  return text
    .replace(EMAIL_RE, DESK_MASK)
    .replace(PHONE_RE, `$1${DESK_MASK}`)
    .replace(DIGIT_RUN_RE, (match, prefix: string, body: string) => {
      const digits = body.replace(/\D/g, "");
      if (digits.length === 13 && thaiNationalIdValid(digits)) return `${prefix}${DESK_MASK}`;
      if (digits.length >= 13 && digits.length <= 19 && luhnValid(digits)) return `${prefix}${DESK_MASK}`;
      return match;
    });
}

/** Masks secrets and personal identifiers (email, phone, Thai national ID, Luhn card) while preserving line breaks. */
export function cleanDeskText(raw: string | null | undefined): string {
  if (!raw) return "";
  return stripPii(maskSecrets(raw)).trim();
}

/** Defense-in-depth scrub for opaque metadata identifiers (`refId`, `mailMessageId`, `lineId`) placed in DOM data attributes:
 *  rejects empty strings and anything that secret/PII masking alters or that resembles a credential token. */
export function cleanDeskId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (SECRET_ID_RE.test(trimmed)) return null;
  if (maskSecrets(trimmed) !== trimmed) return null;
  if (stripPii(trimmed) !== trimmed) return null;
  return trimmed;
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

function normalizeLineIds(lineIds: readonly string[] | undefined): string[] {
  if (!lineIds?.length) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of lineIds) {
    const cleaned = cleanDeskId(raw);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

function refMatches(sourceRefId: string | undefined, pageRefId: string | null | undefined): boolean {
  const src = sourceRefId?.trim();
  if (!src) return true;
  const page = pageRefId?.trim();
  if (!page) return false;
  return src === page;
}

/** Collects worker-reported source references from a specific step (or across all steps except `excludeIndex`) with
 *  order-independent deduplication. Never invents or infers sources when the worker reported none. */
function collectRawSources(
  trace: readonly TraceStep[],
  focusIndex: number | null,
  includeAll: boolean,
  excludeIndex: number | null = null,
): readonly LiveStepSourceRef[] {
  const seen = new Set<string>();
  const out: LiveStepSourceRef[] = [];
  const pushFrom = (step: TraceStep | undefined) => {
    const refs = step?.live?.sources;
    if (!refs?.length) return;
    for (const ref of refs) {
      const normalizedIds = normalizeLineIds(ref.lineIds);
      const sortedKey = [...normalizedIds].sort().join(",");
      const key = `${ref.kind}\0${ref.refId?.trim() ?? ""}\0${sortedKey}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        ...ref,
        ...(normalizedIds.length > 0 ? { lineIds: normalizedIds } : { lineIds: undefined }),
      });
    }
  };
  if (focusIndex !== null && focusIndex !== excludeIndex) pushFrom(trace[focusIndex]);
  if (includeAll) {
    for (let i = 0; i < trace.length; i += 1) {
      if (i === excludeIndex) continue;
      pushFrom(trace[i]);
    }
  }
  return out;
}

/** Maps a worker-reported `lineId` onto a 0-based line index of `content` strictly by explicit syntax (never by guessing
 *  content overlap): accepts 1-based line IDs (`<n>`, `L<n>`, `l<n>`, `line-<n>`, `line_<n>`), worker `fact.id` (`f<n>`,
 *  `F<n>`), or an exact `[id]` / `id:` prefix. */
function matchReportedLineId(lineText: string, index: number, lineIds: readonly string[]): string | null {
  const oneBased = String(index + 1);
  const trimmed = lineText.trimStart();
  for (const id of lineIds) {
    if (trimmed.startsWith(`[${id}]`) || trimmed.startsWith(`${id}:`)) {
      return id;
    }
  }
  for (const id of lineIds) {
    if (
      id === oneBased ||
      id === `L${oneBased}` ||
      id === `l${oneBased}` ||
      id === `f${oneBased}` ||
      id === `F${oneBased}` ||
      id === `line-${oneBased}` ||
      id === `line_${oneBased}`
    ) {
      return id;
    }
  }
  return null;
}

/** Splits `content` into lines and marks ONLY lines explicitly named in worker-reported `sources[].lineIds` for
 *  `(pageKind, pageRefId)`. Fails closed when `pageKind === null`, when `refId` mismatches, or when no `lineIds` match. */
export function deskPageLines(
  content: string,
  sources: readonly LiveStepSourceRef[],
  pageKind: LiveStepPageKind | null,
  pageRefId?: string | null,
): DeskPageLine[] {
  const rawLines = content.split("\n");
  if (pageKind === null) {
    return rawLines.map((text, index) => ({ index, text, marked: false, lineId: null }));
  }
  const relevantLineIds: string[] = [];
  const seen = new Set<string>();
  for (const src of sources) {
    if (src.kind !== pageKind) continue;
    if (!refMatches(src.refId, pageRefId)) continue;
    for (const id of normalizeLineIds(src.lineIds)) {
      if (seen.has(id)) continue;
      seen.add(id);
      relevantLineIds.push(id);
    }
  }
  return rawLines.map((text, index) => {
    const lineId = relevantLineIds.length > 0 ? matchReportedLineId(text, index, relevantLineIds) : null;
    return { index, text, marked: lineId !== null, lineId };
  });
}

function stepContentText(step: TraceStep, jobDraft: string, isNewestDraftStep: boolean): string {
  const saw = cleanDeskText(step.saw);
  if (saw) return saw;
  if (step.live?.page === "draft" && isNewestDraftStep && jobDraft) return jobDraft;
  return cleanDeskText(step.found);
}

/** Lists the distinct pages a worker actually reported in `job.trace`, preserving first-seen order. Pages of the same kind
 *  with distinct `refId`s stay separate so cross-document references never collide, and `hasMarkedLines` is true ONLY when
 *  at least one line of that page actually matches an external step's reported `sources[].lineIds` (zero false dots). */
export function deskJobPages(job: Pick<Job, "trace"> & { draft?: string | null }): DeskReportedPage[] {
  const trace = dedupeTraceSteps(job.trace);
  const jobDraft = cleanDeskText(job.draft);
  let newestDraftIdx = -1;
  for (let i = trace.length - 1; i >= 0; i -= 1) {
    if (trace[i].live?.page === "draft") {
      newestDraftIdx = i;
      break;
    }
  }

  // Distinguish multiple documents of the same kind only when distinct refIds are reported; otherwise fold by pageKind.
  const refIdsByKind = new Map<LiveStepPageKind, Set<string>>();
  for (const step of trace) {
    const kind = step.live?.page;
    const refId = step.live?.refId?.trim();
    if (!kind || !refId) continue;
    let set = refIdsByKind.get(kind);
    if (!set) {
      set = new Set();
      refIdsByKind.set(kind, set);
    }
    set.add(refId);
  }

  const byKey = new Map<string, { pageKind: LiveStepPageKind; stepIndex: number; stepId: string | null; refId: string | null }>();
  for (let i = 0; i < trace.length; i += 1) {
    const step = trace[i];
    const pageKind = step.live?.page;
    if (!pageKind) continue;
    const rawRefId = step.live?.refId?.trim() || null;
    const multiRef = (refIdsByKind.get(pageKind)?.size ?? 0) > 1;
    const key = multiRef && rawRefId ? `${pageKind}:${rawRefId}` : pageKind;
    const prev = byKey.get(key);
    byKey.set(key, {
      pageKind,
      stepIndex: i,
      stepId: step.stepId ?? prev?.stepId ?? null,
      refId: rawRefId ?? prev?.refId ?? null,
    });
  }

  const out: DeskReportedPage[] = [];
  for (const info of byKey.values()) {
    const step = trace[info.stepIndex];
    const externalSources = collectRawSources(trace, null, true, info.stepIndex);
    const content = stepContentText(step, jobDraft, info.stepIndex === newestDraftIdx);
    const hasMarkedLines = deskPageLines(content, externalSources, info.pageKind, info.refId).some((l) => l.marked);
    const safeRefId = cleanDeskId(info.refId);
    const multiRef = (refIdsByKind.get(info.pageKind)?.size ?? 0) > 1;
    const safeKey = multiRef && info.refId ? `${info.pageKind}:${safeRefId ?? info.stepIndex}` : info.pageKind;
    out.push({
      key: safeKey,
      pageKind: info.pageKind,
      label: deskPageKindLabel(info.pageKind),
      stepIndex: info.stepIndex,
      stepId: info.stepId,
      refId: safeRefId,
      hasMarkedLines,
    });
  }
  return out;
}

function findTargetPage(
  pages: readonly DeskReportedPage[],
  trace: readonly TraceStep[],
  src: LiveStepSourceRef,
): DeskReportedPage | null {
  const srcRef = src.refId?.trim();
  if (srcRef) {
    return pages.find((p) => p.pageKind === src.kind && trace[p.stepIndex]?.live?.refId?.trim() === srcRef) ?? null;
  }
  return pages.find((p) => p.pageKind === src.kind) ?? null;
}

function toSourceChips(
  sources: readonly LiveStepSourceRef[],
  pages: readonly DeskReportedPage[],
  trace: readonly TraceStep[],
  jobDraft: string,
  newestDraftIdx: number,
  currentStepIndex: number | null,
  currentPageKind: LiveStepPageKind | null,
  currentRefId: string | null,
): DeskSourceChip[] {
  const out: DeskSourceChip[] = [];
  for (let idx = 0; idx < sources.length; idx += 1) {
    const src = sources[idx];
    const target = findTargetPage(pages, trace, src);
    // Omit self-referential chips pointing at the page already in hand.
    if (currentStepIndex !== null && target?.stepIndex === currentStepIndex) continue;
    if (currentPageKind !== null && src.kind === currentPageKind && refMatches(src.refId, currentRefId)) continue;

    const normalizedIds = normalizeLineIds(src.lineIds);
    let effectiveIds = normalizedIds;
    if (target !== null && normalizedIds.length > 0) {
      const targetStep = trace[target.stepIndex];
      const targetContent = stepContentText(targetStep, jobDraft, target.stepIndex === newestDraftIdx);
      const matchedLines = deskPageLines(targetContent, [src], target.pageKind, targetStep.live?.refId ?? null)
        .filter((l) => l.marked && l.lineId !== null)
        .map((l) => l.lineId!);
      effectiveIds = [...new Set(matchedLines)];
    }

    const safeRef = cleanDeskId(src.refId);
    const chipKey = `${src.kind}:${safeRef ?? ""}:${[...effectiveIds].sort().join(",")}:${idx}`;
    out.push({
      chipKey,
      kind: src.kind,
      label: deskPageKindLabel(src.kind),
      refId: safeRef,
      lineIds: effectiveIds,
      targetStepIndex: target?.stepIndex ?? null,
    });
  }
  return out;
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
  const draftText = cleanDeskText(job.draft);
  const summaryText = cleanDeskText(job.summary);
  const goalText = cleanDeskText(job.goal);
  const pages = deskJobPages({ trace, draft: job.draft });

  let newestDraftIdx = -1;
  let latestWithSawIdx = -1;
  for (let i = trace.length - 1; i >= 0; i -= 1) {
    if (newestDraftIdx === -1 && trace[i].live?.page === "draft") newestDraftIdx = i;
    if (latestWithSawIdx === -1 && trace[i].saw?.trim()) latestWithSawIdx = i;
  }

  const latestTraceIdx = trace.length > 0 ? trace.length - 1 : -1;
  const defaultStepIdx = latestWithSawIdx >= 0 ? latestWithSawIdx : latestTraceIdx;
  const latestWithSaw = latestWithSawIdx >= 0 ? trace[latestWithSawIdx] : null;
  const sawText = cleanDeskText(latestWithSaw?.saw);
  const draftStepSaw = newestDraftIdx >= 0 ? cleanDeskText(trace[newestDraftIdx].saw) : "";
  const resolvedDraft = draftStepSaw || draftText;

  const resolveViewStepIndex = (contentKind: DeskPageSourceKind): number | null =>
    contentKind === "draft"
      ? (newestDraftIdx >= 0 ? newestDraftIdx : null)
      : contentKind === "saw" && latestWithSawIdx >= 0
        ? latestWithSawIdx
        : defaultStepIdx >= 0
          ? defaultStepIdx
          : null;

  const liveContentKind: DeskPageSourceKind =
    job.stage === "cancelled" || isDeskWorking(job.stage)
      ? (sawText ? "saw" : draftText ? "draft" : goalText ? "goal" : "summary")
      : (resolvedDraft ? "draft" : sawText ? "saw" : goalText ? "goal" : "summary");
  const defaultLiveStepIndex = resolveViewStepIndex(liveContentKind);

  if (lookbackIndex !== null && lookbackIndex >= 0 && lookbackIndex < trace.length) {
    const step = trace[lookbackIndex];
    const pageKind = step.live?.page ?? null;
    const stepRefId = step.live?.refId?.trim() || null;
    const snapshot = cleanDeskText(step.saw);
    const isDraftStep = pageKind === "draft" && lookbackIndex === newestDraftIdx;
    const content = snapshot || (isDraftStep && draftText ? draftText : cleanDeskText(step.found));
    const contentKind: DeskPageSourceKind = isDraftStep && !snapshot && draftText ? "draft" : snapshot ? "saw" : "step";
    // Line marks come from OTHER steps referencing THIS page (e.g. draft citing facts/message).
    const externalSources = collectRawSources(trace, null, true, lookbackIndex);
    // "Built from" chips come strictly from THIS step's own reported sources (never self-referential).
    const ownSources = collectRawSources(trace, lookbackIndex, false);
    const displayNum = lookbackDisplayNumber ?? lookbackIndex + 1;
    return {
      mode: "lookback",
      busy: false,
      heading: deskText("desk.page.lookback", { n: displayNum }),
      contentKind,
      pageKind,
      pageKindLabel: pageKind ? deskPageKindLabel(pageKind) : null,
      customerMasked: step.live?.customerMasked === true,
      content,
      lines: deskPageLines(content, externalSources, pageKind, stepRefId),
      sources: toSourceChips(ownSources, pages, trace, draftText, newestDraftIdx, lookbackIndex, pageKind, stepRefId),
      pages,
      activeStepIndex: lookbackIndex,
      liveStepIndex: defaultLiveStepIndex,
      lookbackIndex,
    };
  }

  const buildLiveView = (
    mode: Exclude<DeskPageMode, "lookback">,
    busy: boolean,
    heading: string,
    contentKind: DeskPageSourceKind,
    content: string,
  ): DeskPageView => {
    const viewStepIdx = resolveViewStepIndex(contentKind);
    const viewStep = viewStepIdx !== null ? trace[viewStepIdx] : null;
    // Only report a pageKind when backed by a worker-reported step; never light up a non-existent draft tab or inherit another page's kind.
    const pageKind: LiveStepPageKind | null = viewStep?.live?.page ?? null;
    const viewRefId = viewStep?.live?.refId?.trim() || null;
    // Scope customerMasked strictly to the active page's own step (never bleed across unrelated pages).
    const customerMasked = viewStep?.live?.customerMasked === true;
    const ownSources = viewStepIdx !== null ? collectRawSources(trace, viewStepIdx, false) : [];
    const externalSources = viewStepIdx !== null ? collectRawSources(trace, null, true, viewStepIdx) : [];
    return {
      mode,
      busy,
      heading,
      contentKind,
      pageKind,
      pageKindLabel: pageKind ? deskPageKindLabel(pageKind) : null,
      customerMasked,
      content,
      // Line marks come strictly from OTHER steps referencing this page (never self-marking a live read_facts step).
      lines: deskPageLines(content, externalSources, pageKind, viewRefId),
      sources: toSourceChips(ownSources, pages, trace, draftText, newestDraftIdx, viewStepIdx, pageKind, viewRefId),
      pages,
      activeStepIndex: viewStepIdx,
      liveStepIndex: viewStepIdx,
      lookbackIndex: null,
    };
  };

  if (job.stage === "cancelled") {
    const contentKind: DeskPageSourceKind = sawText ? "saw" : draftText ? "draft" : goalText ? "goal" : "summary";
    const content = sawText || draftText || goalText || summaryText;
    return buildLiveView("stopped", false, deskText("desk.page.stopped"), contentKind, content);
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
    return buildLiveView("live", true, heading, contentKind, content);
  }

  if (job.stage === "proposed") {
    const contentKind: DeskPageSourceKind = resolvedDraft ? "draft" : sawText ? "saw" : goalText ? "goal" : "summary";
    const content = resolvedDraft || sawText || goalText || summaryText;
    const heading = resolvedDraft ? deskText("desk.page.draftReady") : deskText("desk.finding.waiting", { who: name });
    return buildLiveView("waiting", false, heading, contentKind, content);
  }

  // Ended or paused: lead with the draft if written (reconciled with newest draft step's snapshot), else latest step snapshot.
  const contentKind: DeskPageSourceKind = resolvedDraft ? "draft" : sawText ? "saw" : goalText ? "goal" : "summary";
  const content = resolvedDraft || sawText || goalText || summaryText;
  const heading =
    contentKind === "draft"
      ? deskText("desk.page.draftReady")
      : contentKind === "summary"
        ? deskText("desk.page.summary")
        : deskText("desk.page.goal");
  return buildLiveView("done", false, heading, contentKind, content);
}

/** Extracts member-to-member asks from a job's deduplicated trace (item 385c; rule 7).
 *  Excludes worker `handoff` steps and fails closed on completion: never marks an ask done unless
 *  `step.result === "pass" && step.confirmedDone === true && live.status === "done"`, preserves confirmed answers
 *  even if a later step cancels the job, and closes unconfirmed asks on any terminal/paused job stage. */
export function deskMemberAsks(job: Pick<Job, "bot" | "stage" | "trace">): DeskMemberAsk[] {
  const trace = dedupeTraceSteps(job.trace);
  const out: DeskMemberAsk[] = [];
  for (let i = 0; i < trace.length; i += 1) {
    const step = trace[i];
    const live = step.live;
    if (!live) continue;
    const isMemberAsk = (live.kind === "ask_member" || live.page === "member_ask") && live.kind !== "handoff";
    if (!isMemberAsk || !live.askedMember) continue;

    let status: DeskMemberAskStatus;
    if (step.result === "fail" || live.status === "failed") {
      status = "failed";
    } else if (step.result === "stopped" || step.result === "skipped" || live.status === "stopped") {
      status = "stopped";
    } else if (step.result === "pass" && step.confirmedDone === true && live.status === "done") {
      status = "done";
    } else if (job.stage === "cancelled" || job.stage === "paused" || isDeskEnded(job.stage)) {
      status = "stopped";
    } else if (live.status === "waiting") {
      status = "waiting";
    } else {
      status = "working";
    }

    const foundText = cleanDeskText(step.found);
    const sawText = cleanDeskText(step.saw);
    const detail = sawText && sawText !== foundText ? sawText : null;
    out.push({
      id: step.stepId ?? `member-ask-${i}`,
      stepIndex: i,
      fromMember: cleanDeskText(live.member || job.bot),
      toMember: cleanDeskText(live.askedMember),
      summary: foundText,
      detail,
      status,
      mailMessageId: cleanDeskId(live.mailMessageId),
      customerMasked: live.customerMasked === true,
    });
  }
  return out;
}

/** Derives "what the member just found" directly from the job's real runtime state.
 *  Never invents findings, never repeats `page.content` or `page.heading`, and never duplicates visible step or ask rows.
 *  For a cancelled job, says "Stopped. Nothing was sent" ONLY when `job.unsent === true`. */
export function deskHeadline(
  job: Job,
  steps: readonly DeduplicatedStep[],
  who: string,
  page?: Pick<DeskPageView, "content" | "heading">,
): DeskHeadlineView {
  const name = cleanDeskText(who) || cleanDeskText(job.bot);
  const trace = dedupeTraceSteps(job.trace);
  const shownTexts = new Set<string>();
  for (const s of steps) shownTexts.add(cleanDeskText(s.step.words));
  for (const ask of deskMemberAsks(job)) {
    if (ask.summary) shownTexts.add(ask.summary);
  }
  const summaryText = cleanDeskText(job.summary);
  const latestTrace = trace.length > 0 ? cleanDeskText(trace[trace.length - 1].found) : "";

  if (job.stage === "cancelled") {
    const text = job.unsent ? deskText("desk.finding.stoppedUnsent") : deskText("desk.finding.stopped");
    return { text, stopped: true, usesSummary: false };
  }

  // Prefer the colleague-style summary when present and distinct from the page card and visible rows.
  if (summaryText && summaryText !== page?.content && !shownTexts.has(summaryText)) {
    return { text: summaryText, stopped: false, usesSummary: true };
  }

  if (job.stage === "proposed") {
    const text = latestTrace && !shownTexts.has(latestTrace) ? latestTrace : deskText("desk.finding.waiting", { who: name });
    if (text === page?.heading || text === page?.content) return { text: null, stopped: false, usesSummary: false };
    return { text, stopped: false, usesSummary: false };
  }

  if (isDeskWorking(job.stage)) {
    if (latestTrace && !shownTexts.has(latestTrace) && latestTrace !== page?.content) {
      return { text: latestTrace, stopped: false, usesSummary: false };
    }
    if (steps.length === 0) {
      return { text: deskText("desk.finding.starting", { who: name }), stopped: false, usesSummary: false };
    }
    // Every known step is already displayed verbatim in the steps list below, so avoid printing a duplicate row.
    return { text: null, stopped: false, usesSummary: false };
  }

  if (latestTrace && !shownTexts.has(latestTrace) && latestTrace !== page?.content) {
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
