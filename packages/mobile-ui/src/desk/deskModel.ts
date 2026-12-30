// Pure state derivation for the phone live working line and member desk bottom sheet (item 387a Part 2;
// mirrors desktop `384a` + `384d` `deskState.ts` under docs/design/team-first, "The desk" rules 2–6, 9, 10):
// - Never fabricates steps: with one known step, returns strictly one step row.
// - Masks secrets on every displayed step, page snapshot, source, draft, and headline.
// - After Stop, `busy` is strictly false and the headline says "Stopped. Nothing was sent" only when `unsent === true`.
// - Every status dot on the live line is paired with an explicit status word (colour never carries meaning alone).
import type { FaceState } from "@manut/faces";
import type { AskView, ChatState, MessageView } from "@manut/machine-client";
import { maskSecrets } from "@manut/mask-secrets";
import { chatMemberId, faceIdForMember, memberDisplayName, safeLine } from "../screens/home/teamHomeModel";
import { fill } from "../strings/frame";
import type { DeskSheetWords } from "../strings/deskSheet";
import { teamHomeWordsFor } from "../strings/teamHome";

export type PhoneDeskStage = "working" | "waiting" | "done" | "stopped";
export type PhoneDeskPageMode = "live" | "lookback" | "waiting" | "done" | "stopped";
export type PhoneDeskTypedPhase = "idle" | "queued" | "read";

export interface PhoneDeskStep {
  readonly id: string;
  readonly words: string;
  readonly state: "working" | "done" | "stopped";
  readonly source?: string | null;
  readonly snapshot?: string | null;
  readonly time?: string | null;
}

export interface DeduplicatedPhoneStep {
  readonly step: PhoneDeskStep;
  readonly rawIndex: number;
}

export interface PhoneDeskSnapshot {
  /** Valid `@manut/faces` member id (mapped through `faceIdForMember`). */
  readonly member: string;
  /** Display name of the member working on this job. */
  readonly name: string;
  readonly stage: PhoneDeskStage;
  /** Short job or chat title (masked before rendering). */
  readonly title: string;
  /** Current live step text when reported by runtime; null when none is known. */
  readonly stepText: string | null;
  /** Reply or draft text being written, when known. */
  readonly draft?: string | null;
  /** Completed summary or finding text, when known. */
  readonly summary?: string | null;
  /** True only when the runtime confirms Stop stopped the run before anything was sent. */
  readonly unsent?: boolean;
  /** True on the live cloud service (reads new messages after this job); false in Practice/local (reads next). */
  readonly liveService?: boolean;
  readonly steps: readonly PhoneDeskStep[];
}

export interface PhoneDeskPageView {
  readonly mode: PhoneDeskPageMode;
  /** True ONLY while actively working and viewing live state (never when stopped or looking back). */
  readonly busy: boolean;
  readonly heading: string;
  readonly source: string | null;
  readonly content: string;
  readonly lookbackIndex: number | null;
}

export interface PhoneDeskHeadlineView {
  readonly text: string;
  readonly stopped: boolean;
  /** True when the lone step below already carries the exact same text, so the sheet never says it twice. */
  readonly matchesSingleStep: boolean;
}

export interface PhoneLiveLineView {
  readonly statusWord: string;
  readonly text: string;
  readonly dot: "work" | "wait" | null;
  readonly faceState: FaceState;
  readonly busy: boolean;
}

function maskMultiline(raw: string | null | undefined): string {
  if (!raw) return "";
  return maskSecrets(raw).trim();
}

/** Collapses consecutive identical step reports while preserving original indices and distinct sources/snapshots.
 *  With one known step, returns strictly one entry. */
export function dedupePhoneDeskSteps(steps: readonly PhoneDeskStep[]): DeduplicatedPhoneStep[] {
  const out: DeduplicatedPhoneStep[] = [];
  for (let i = 0; i < steps.length; i += 1) {
    const cur = steps[i]!;
    const prev = out.length > 0 ? out[out.length - 1]!.step : null;
    if (
      prev &&
      safeLine(prev.words) === safeLine(cur.words) &&
      prev.state === cur.state &&
      (prev.time ?? null) === (cur.time ?? null) &&
      (prev.source ?? null) === (cur.source ?? null) &&
      (prev.snapshot ?? null) === (cur.snapshot ?? null)
    ) {
      continue;
    }
    out.push({ step: cur, rawIndex: i });
  }
  return out;
}

/** Derives the "Page in hand" shown FIRST on the member's desk sheet from real data only. */
export function phoneDeskPageInHand(
  desk: PhoneDeskSnapshot,
  lookbackIndex: number | null,
  words: DeskSheetWords,
  displayNumber?: number,
): PhoneDeskPageView {
  const who = safeLine(desk.name) || "Manut";
  if (lookbackIndex !== null && lookbackIndex >= 0 && lookbackIndex < desk.steps.length) {
    const step = desk.steps[lookbackIndex]!;
    const snapshot = maskMultiline(step.snapshot);
    const fallbackWords = safeLine(step.words);
    return {
      mode: "lookback",
      busy: false,
      heading: fill(words.pageLookback, { n: displayNumber ?? lookbackIndex + 1 }),
      source: step.source ? safeLine(step.source) : null,
      content: snapshot || fallbackWords || safeLine(desk.title),
      lookbackIndex,
    };
  }

  let latestWithSnapshot: PhoneDeskStep | null = null;
  for (let i = desk.steps.length - 1; i >= 0; i -= 1) {
    if (desk.steps[i]!.snapshot?.trim()) {
      latestWithSnapshot = desk.steps[i]!;
      break;
    }
  }
  const latestStep = desk.steps.length > 0 ? desk.steps[desk.steps.length - 1]! : null;
  const draft = maskMultiline(desk.draft);
  const summary = maskMultiline(desk.summary);
  const goal = safeLine(desk.title);

  if (desk.stage === "stopped") {
    return {
      mode: "stopped",
      busy: false,
      heading: words.pageGoal,
      source: latestWithSnapshot?.source ? safeLine(latestWithSnapshot.source) : latestStep?.source ? safeLine(latestStep.source) : null,
      content: maskMultiline(latestWithSnapshot?.snapshot) || draft || summary || goal,
      lookbackIndex: null,
    };
  }

  if (desk.stage === "working") {
    const content = maskMultiline(latestWithSnapshot?.snapshot) || draft || summary || safeLine(desk.stepText ?? "") || goal;
    const heading = latestWithSnapshot
      ? fill(words.pageInHand, { who })
      : draft
        ? words.pageDraft
        : fill(words.pageInHand, { who });
    return {
      mode: "live",
      busy: true,
      heading,
      source: latestWithSnapshot?.source ? safeLine(latestWithSnapshot.source) : latestStep?.source ? safeLine(latestStep.source) : null,
      content,
      lookbackIndex: null,
    };
  }

  if (desk.stage === "waiting") {
    return {
      mode: "waiting",
      busy: false,
      heading: draft ? words.pageDraft : fill(words.findingWaiting, { who }),
      source: latestWithSnapshot?.source ? safeLine(latestWithSnapshot.source) : null,
      content: draft || maskMultiline(latestWithSnapshot?.snapshot) || summary || goal,
      lookbackIndex: null,
    };
  }

  const hasDraft = Boolean(draft);
  return {
    mode: "done",
    busy: false,
    heading: hasDraft ? words.pageDraft : words.pageGoal,
    source: hasDraft ? null : latestWithSnapshot?.source ? safeLine(latestWithSnapshot.source) : null,
    content: draft || maskMultiline(latestWithSnapshot?.snapshot) || summary || goal,
    lookbackIndex: null,
  };
}

/** Derives the colleague-style finding headline under the page in hand (never invents findings). */
export function phoneDeskHeadline(
  desk: PhoneDeskSnapshot,
  steps: readonly DeduplicatedPhoneStep[],
  words: DeskSheetWords,
): PhoneDeskHeadlineView {
  const who = safeLine(desk.name) || "Manut";
  const singleStepWords = steps.length === 1 ? safeLine(steps[0]!.step.words) : null;

  if (desk.stage === "stopped") {
    const text = desk.unsent === true ? words.findingStoppedUnsent : words.findingStopped;
    return { text, stopped: true, matchesSingleStep: singleStepWords !== null && singleStepWords === text };
  }

  if (desk.stage === "waiting") {
    const latest = steps.length > 0 ? safeLine(steps[steps.length - 1]!.step.words) : "";
    const text = latest || fill(words.findingWaiting, { who });
    return { text, stopped: false, matchesSingleStep: singleStepWords !== null && singleStepWords === text };
  }

  if (desk.stage === "working") {
    const stepText = safeLine(desk.stepText ?? "");
    const latest = steps.length > 0 ? safeLine(steps[steps.length - 1]!.step.words) : "";
    const text = stepText || latest || safeLine(desk.summary ?? "") || fill(words.findingStarting, { who });
    return { text, stopped: false, matchesSingleStep: singleStepWords !== null && singleStepWords === text };
  }

  const summary = safeLine(desk.summary ?? "");
  const latest = steps.length > 0 ? safeLine(steps[steps.length - 1]!.step.words) : "";
  const text = summary || latest || safeLine(desk.title);
  return { text, stopped: false, matchesSingleStep: singleStepWords !== null && singleStepWords === text };
}

/** Derives the compact one-line live bar shown above the composer box (rule 10). Always pairs dots with explicit words. */
export function phoneDeskLiveLine(desk: PhoneDeskSnapshot, words: DeskSheetWords): PhoneLiveLineView {
  const who = safeLine(desk.name) || "Manut";
  if (desk.stage === "stopped") {
    return {
      statusWord: words.stoppedStatus,
      text: desk.unsent === true ? words.findingStoppedUnsent : words.findingStopped,
      dot: null,
      faceState: "idle",
      busy: false,
    };
  }
  if (desk.stage === "waiting") {
    const detail = safeLine(desk.stepText ?? "") || fill(words.findingWaiting, { who });
    return {
      statusWord: words.waitingStatus,
      text: detail,
      dot: "wait",
      faceState: "ask",
      busy: false,
    };
  }
  if (desk.stage === "working") {
    const detail = safeLine(desk.stepText ?? "") || fill(words.findingStarting, { who });
    return {
      statusWord: words.workingStatus,
      text: detail,
      dot: "work",
      faceState: "work",
      busy: true,
    };
  }
  const summary = safeLine(desk.summary ?? "") || safeLine(desk.title);
  return {
    statusWord: words.doneStatus,
    text: summary,
    dot: null,
    faceState: "idle",
    busy: false,
  };
}

/** Truthful words for messages typed while a member works (rule 6 and item 384d). */
export function phoneDeskTypedNotice(
  opts: {
    readonly working: boolean;
    readonly liveService: boolean;
    readonly who: string;
    readonly phase: PhoneDeskTypedPhase;
  },
  words: DeskSheetWords,
): string | null {
  const who = safeLine(opts.who);
  if (!who) return null;
  if (opts.phase === "read") return fill(words.typedRead, { who });
  if (opts.phase === "queued") {
    return fill(opts.liveService ? words.typedLiveQueued : words.typedNextQueued, { who });
  }
  if (!opts.working) return null;
  return fill(opts.liveService ? words.typedLiveHint : words.typedNextHint, { who });
}

/** Formats the one-line step count summary when a desk run has finished (rule 9). */
export function phoneDeskDoneSummary(stepCount: number, words: DeskSheetWords): string | null {
  if (stepCount <= 0) return null;
  if (stepCount === 1) return words.doneSummaryOne;
  return fill(words.doneSummaryMany, { count: stepCount });
}

/** Builds a truthful `PhoneDeskSnapshot` from a paired-Mac chat view without fabricating steps or unconfirmed claims. */
export function deskSnapshotFromChat(input: {
  readonly chat: string;
  readonly title: string;
  readonly state: ChatState;
  readonly step: string | null;
  readonly messages: readonly MessageView[];
  readonly asks: readonly AskView[];
  readonly stopped?: boolean;
  /** Pass true ONLY when the runtime explicitly confirms Stop landed before anything was sent. */
  readonly unsent?: boolean;
  readonly locale?: string | null;
}): PhoneDeskSnapshot {
  const memberId = chatMemberId(input.chat);
  const face = faceIdForMember(memberId);
  const homeWords = teamHomeWordsFor(input.locale);
  const name = memberId ? memberDisplayName(memberId, homeWords) : homeWords.team.manutName;
  const stage: PhoneDeskStage = input.stopped
    ? "stopped"
    : input.state === "working"
      ? "working"
      : input.state === "needs_you"
        ? "waiting"
        : "done";

  let lastUserIdx = -1;
  let lastAssistantIdx = -1;
  for (let i = 0; i < input.messages.length; i += 1) {
    if (input.messages[i]!.role === "user") lastUserIdx = i;
    else lastAssistantIdx = i;
  }
  const lastUser = lastUserIdx >= 0 ? input.messages[lastUserIdx]! : undefined;
  const lastAssistant = lastAssistantIdx >= 0 ? input.messages[lastAssistantIdx]! : undefined;
  // Never label a previous turn's completed reply as the current turn's active draft or page in hand.
  const hasCurrentTurnReply = lastAssistant !== undefined && (lastUserIdx < 0 || lastAssistantIdx > lastUserIdx);
  const activeAssistant = stage === "done" ? lastAssistant : hasCurrentTurnReply ? lastAssistant : undefined;
  const openAsk = input.asks.find((a) => a.open);
  const stepClean = input.step ? safeLine(input.step) : null;

  const steps: PhoneDeskStep[] = [];
  if (stepClean) {
    steps.push({
      id: "step-current",
      words: stepClean,
      state: stage === "working" ? "working" : stage === "stopped" ? "stopped" : "done",
      snapshot: activeAssistant?.text ?? lastUser?.text ?? null,
    });
  } else if (stage === "done" && lastAssistant?.text.trim()) {
    steps.push({
      id: `msg-${lastAssistant.id}`,
      words: safeLine(input.title) || name,
      state: "done",
      snapshot: lastAssistant.text,
    });
  }

  const safeAskPlan =
    openAsk?.kind === "approval" && !openAsk.keyed && !openAsk.hidden ? (openAsk.plan ?? null) : null;

  return {
    member: face,
    name,
    stage,
    title: safeLine(input.title) || name,
    stepText: stepClean,
    draft: safeAskPlan ?? activeAssistant?.text ?? null,
    summary: stage === "done" && lastAssistant ? safeLine(lastAssistant.text) : null,
    unsent: input.unsent === true,
    liveService: false,
    steps,
  };
}
