// The Manut tab's lifelong conversation with Manut and inline approvals, shared by `/app/` and the iPhone app (item 342c,
// lifted from apps/web/src/app/ManutThread.tsx):
//
// - The conversation is the owned workspace's companion (companion.ts): the newest page first, earlier pages read as the
//   person scrolls up, across a segment's start with nothing drawn between, so a rollover is never seen. The view keeps
//   the reader's place when earlier messages arrive above them.
// - A request is the same settle-once card Needs you shows (AskCard.tsx), answered only by its own Approve and Decline,
//   through the host's one road (the option the person chose and the revision they saw, through the workspace's own session
//   and approval-core's rules). Nothing else here answers one: scrolling, a swipe, redrawing or reopening sends nothing.
// - A helper may pass on to the owner a request they may not decide, with a note (`POST /v1/web/approvals/{id}/pass-on`).
//   It decides nothing: the card stays as it was, and says it was passed on.
// - Nothing is kept beyond memory here; a host with a sealed offline copy (the iPhone app) may observe loaded messages
//   through `onMessages` and keep only the drawn fields under its own erasure guard.
import { isUnknown, mayDecide, type OptionEffect } from "@manut/approval-core";
import { ChatMarkdown } from "@manut/chat-markdown";
import "@manut/chat-markdown/markdown.css";
import { highlightCode } from "@manut/code-editor/highlight";
import { dayOffset, formatClock, formatDayMonth, whenText } from "@manut/format";
import { Loading, OWNER_TOUCH as TOUCH, Pulse, Tag } from "@manut/ui-kit";
import { createContext, Fragment, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { AttachedChip, useAttach } from "../chat/Attach";
import { FILE_MAX_CHARS, type Attachment } from "../chat/attachRules";
import { Composer, type PastedText } from "../chat/Composer";
import { CopyReplyButton, dayKeyOf, DEFAULT_MD_WORDS, formatDayDivider, hasRichMarkdown, JumpToBottomButton, ThinkingDots } from "../chat/chatHelpers";
import { FloatingQuoteButton, formatQuotedMessage, QuoteChip, QuoteReplyButton, useSelectionQuote, type QuotedReply } from "../chat/quote";
import { createStreamCoalescer, stabilizeStreamingMarkdown, type StreamCoalescer } from "../chat/streamMarkdown";
import { MemberFace } from "../frame/Face";
import { CloseIcon } from "../frame/icons";
import type { AppStrings } from "../strings/app";
import { composerSafetyWordsFor, type ComposerSafetyWords } from "../strings/composerSafety";
import { fill } from "../strings/frame";
import { liveAnswersWordsFor, stopReasonNoteFor, type LiveAnswersWords } from "../strings/liveAnswers";
import { useEscape } from "../useEscape";
import { useCall, type Call } from "../voiceui/useCall";
import { answeredWords, AskCard, askParts, langOf, NeedsNotices, type Tone } from "./AskCard";
import { askId, outcomeSettles, type Outcome } from "./asks";
import { threadWithBriefs, type Brief } from "./brief";
import { coordinateStreamStop, generateRequestId, REQUEST_ID_RE, STOP_GRACE_MS } from "./chatStream";
import type { CloudAnswer, CloudClient, CloudResult, CloudWorkspace } from "./client";
import { useCloudSession } from "./CloudAccount";
import {
  clearCompanionDrafts,
  COMPANION_DRAFT_MAX_KNOWN_IDS,
  COMPANION_PAGE,
  COMPANION_SIGN_OUT_EVENT,
  finalCompanionRefusal,
  findSavedCompanionAnswer,
  hasSavedUnconfirmedSend,
  isUnconfirmedBoundaryBeyondPage,
  MAX_DATE_MS,
  MAX_RETRY_AFTER_SECONDS,
  openCompanion,
  purgeOtherPersonCompanionDrafts,
  readCanSendWhy,
  readCompanionDraft,
  readOlder,
  reconcileDroppedCompanion,
  sanitizeModelName,
  sendToCompanionStream,
  UNCONFIRMED_MAX_EXTRA_PAGES,
  writeCompanionDraft,
  type CompanionApi,
  type CompanionDraft,
  type CompanionMessage,
  type CompanionPausedDraft,
  type CompanionRefusal,
  type CompanionUnconfirmedSend,
  type Pager,
  type WebAnswer,
} from "./companion";
import { givenMemberName, isGivenMessage } from "./given";
import "./given.css";
import "./manut.css";
import { mayAnswer, readInFull, type Ask, type NeedsRead } from "./needs";
import { companionApi, endsSession } from "./reads";

/** Why a session ended: the account is signed out for certain, or only one workspace's session was refused. A host that
 *  can still tell the two apart clears everything for the first and checks the account for the second. */
export type SessionEndWhy = "signed_out" | "session_ended";

export type Answered = { outcome: Outcome; tone: Tone; text: string };

/** Specialist summary surfaced on a signed reply in the phone Manut thread (UX C03, #1157). */
export interface MobileSpecialistSummary {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly status: "working" | "waiting" | "idle" | "paused" | "removed" | "reassigned";
  readonly currentWork?: string | null;
  readonly lastUpdateAt?: number | null;
  readonly reassignedTo?: string | null;
  readonly leadName?: string;
  readonly openQuestion?: {
    readonly summary: string;
    readonly actorLabel: string;
    readonly canAct: boolean;
  } | null;
  readonly jobId?: string | null;
  readonly jobTitle?: string | null;
  readonly permitted?: boolean;
}

/** Payload emitted when tapping a signed specialist reply in `ManutThread`. */
export interface MobileSpecialistFollow {
  readonly shopId: string;
  readonly messageKey: string;
  readonly specialistId: string;
  readonly specialistName: string;
  readonly specialistRole: string;
  readonly jobId: string | null;
  readonly scrollTop: number;
  readonly draft: string;
}

export interface SpecialistFollowContextValue {
  readonly specialists?: readonly MobileSpecialistSummary[];
  readonly onFollow?: (follow: MobileSpecialistFollow) => void;
  readonly returnTo?: { readonly messageKey: string; readonly seq: number } | null;
}

const SpecialistFollowContext = createContext<SpecialistFollowContextValue | null>(null);

/** Connects `PhoneFrame` to `ManutThread` without modifying intermediate wrappers. */
export function SpecialistFollowProvider({ value, children }: { value: SpecialistFollowContextValue | null; children: ReactNode }) {
  return <SpecialistFollowContext.Provider value={value}>{children}</SpecialistFollowContext.Provider>;
}

/** Disambiguates two mobile specialists with the same or similar display name by appending ` · <role>`. */
export function disambiguateMobileSpecialist(
  member: Pick<MobileSpecialistSummary, "id" | "name" | "role">,
  all: readonly Pick<MobileSpecialistSummary, "id" | "name" | "role">[],
): string {
  const mine = member.name.trim().toLowerCase();
  const myFirst = mine.split(/\s+/)[0] ?? "";
  const collides = all.some((other) => {
    if (other.id === member.id) return false;
    const oName = other.name.trim().toLowerCase();
    const oFirst = oName.split(/\s+/)[0] ?? "";
    return oName === mine || (myFirst.length >= 2 && oFirst === myFirst);
  });
  if (!collides || !member.role.trim()) return member.name;
  return `${member.name} · ${member.role.trim()}`;
}

/** Parses a signed specialist attribution from a Manut reply (`Signed by <Name>` or trailing `- <Name>`).
 *  Matches against `specialists` when available (preserving role disambiguation) and keeps unknown/removed signers readable. */
export function extractSignedSpecialist(
  text: string,
  specialists: readonly MobileSpecialistSummary[] = [],
): { readonly id: string; readonly name: string; readonly role: string; readonly summary: MobileSpecialistSummary | null } | null {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;
  let signedRaw: string | null = null;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    const signedMatch = /^Signed by\s+(.+)$/i.exec(line);
    if (signedMatch?.[1]) {
      signedRaw = signedMatch[1].trim();
      break;
    }
    const dashMatch = /^-\s+([A-Za-z0-9\u0E00-\u0E7F][A-Za-z0-9\u0E00-\u0E7F .·-]{0,40})$/.exec(line);
    if (dashMatch?.[1]) {
      signedRaw = dashMatch[1].trim();
      break;
    }
  }
  if (!signedRaw) return null;
  const norm = signedRaw.toLowerCase();
  const exact =
    specialists.find((sp) => sp.id.toLowerCase() === norm) ??
    specialists.find((sp) => `${sp.name} · ${sp.role}`.toLowerCase() === norm) ??
    specialists.find((sp) => sp.name.toLowerCase() === norm) ??
    null;
  if (exact) {
    return {
      id: exact.id,
      name: disambiguateMobileSpecialist(exact, specialists),
      role: exact.role,
      summary: exact,
    };
  }
  const slug = norm.replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "specialist";
  return { id: slug, name: signedRaw, role: "", summary: null };
}

/** The companion and pass-on calls `ManutThread` makes, implemented by `/app/`'s `PilotApi` and the phone's `CloudClient`. */
export interface ManutThreadApi extends CompanionApi {
  passOn(input: { shop: string; requestId: string; note: string }): Promise<WebAnswer>;
}

/** Adapts the shared cloud client for `ManutThread` on the phone: no `reopen`, so a refused session goes back to the
 *  phone's one account check instead of retrying inside the thread. */
export function manutThreadApi(client: CloudClient): ManutThreadApi {
  const of = async (result: Promise<CloudResult<CloudAnswer>>): Promise<WebAnswer> => {
    const read = await result;
    if (read.ok) return read.value;
    if (read.refusal.kind === "offline") throw new Error("offline");
    return { status: 0, body: {} };
  };
  return {
    ...companionApi(client),
    passOn: (input) => of(client.passOn({ workspace: input.shop, requestId: input.requestId, note: input.note })),
  };
}

export type ManutThreadProps = {
  s: AppStrings;
  api: ManutThreadApi;
  shops: readonly CloudWorkspace[];
  needs: NeedsRead | null;
  /** What the person's answers here came to, keyed by workspace + ask id or (for `/app/`) by ask id. */
  answered: ReadonlyMap<string, Answered & { ask: Ask }>;
  busy: { shop?: string; ask: string; effect: OptionEffect } | null;
  /** Whether anything may be sent now: false offline, when what is shown may have changed. */
  live: boolean;
  onAnswer: (ask: Ask, effect: OptionEffect) => void;
  /** After a request was passed on: read what waits again, so its card shows the note. */
  onPassedOn: () => void;
  /** Whether the tab is showing. The thread stays mounted while hidden (display: none), where a scroller has no height and
   *  cannot be scrolled, so the scroll to the newest message waits for this to turn true. Absent means showing. */
  visible?: boolean;
  now?: number;
  /** Manut's daily summaries (item 350a), from the workspace's update feed: each drawn once at its time, as a message from
   *  Manut marked as the daily summary, with nothing to answer. */
  briefs?: readonly Brief[];
  /** Call's flag (item 346b): the shell's top-right button sets it, and voice mode runs on this conversation. */
  call?: Call;
  /** Tells the shell whether this workspace's conversation may be sent to (null until it is read), so Voice and Call are
   *  offered only where a message would be accepted. */
  onCanSend?: (shop: string, can: boolean | null) => void;
  /** Captures an erasure generation before a companion read or send begins, handed back to `onMessages` so a sign-out while
   *  in flight stops the offline copy write (item 345). */
  beforeRead?: () => number;
  /** Called whenever companion messages are loaded, paged earlier, or committed by a send whose session stayed standing. */
  onMessages?: (shop: string, messages: readonly CompanionMessage[], since?: number, stillWanted?: () => boolean) => void;
  /** Called when a read, send, or pass-on learns the session ended (`signed_out`, `session_ended`, or non-`owner_only` 403). */
  onSessionEnded?: (why?: SessionEndWhy) => void | Promise<boolean>;
  /** Optional retry action shown right inside the thread when the approvals read itself failed (for example offline). */
  onRetryNeeds?: () => void;
  /** Offer no second answer on a card whose last answer came back unclear (the phone, whose hook then re-reads first). */
  holdUnclear?: boolean;
  /** Incremented by the host when this workspace becomes the active offline copy target so it refreshes into storage. */
  refreshTrigger?: number;
  /** Optional specialist summaries for signed-reply attribution on the phone thread (UX C03, #1157). */
  specialists?: readonly MobileSpecialistSummary[];
  /** Optional callback when a signed specialist reply is tapped in the thread. */
  onFollowSpecialist?: (follow: MobileSpecialistFollow) => void;
  /** Return-to-message signal after closing the specialist panel: restores exact scroll and focus while keeping draft intact. */
  returnTo?: { readonly messageKey: string; readonly seq: number } | null;
  /** Desktop fine-pointer web mode: Enter sends, Shift+Enter inserts a newline. */
  enterToSend?: boolean;
  /** Active character ID attached to companion sends, or null for default Manut. */
  characterId?: string | null;
  /** True when the host explicitly signed out, clearing tab-scoped companion drafts immediately. */
  signedOut?: boolean;
};

/** One entry of the timeline. */
type Item =
  | { at: number; key: string; message: CompanionMessage }
  | { at: number; key: string; brief: Brief }
  | { at: number; key: string; ask: Ask; settled: boolean; gone?: boolean };

/** The most characters the companion's API takes in one message. The composer stops the box here, so a longer message is
 *  never cleared from it into a receipt that cannot be sent again. */
export const COMPANION_MESSAGE_MAX = 8000;
/** The most characters a helper's pass-on note may carry, matching the API's limit. */
export const PASS_ON_MAX_CHARS = 500;
/** How often an open conversation reads the chat switch again. */
const CAN_SEND_REFRESH_MS = 30_000;
/** Distance from the top of the scroller that triggers reading earlier messages. */
const OLDER_TRIGGER_PX = 160;
/** Distance from the bottom considered "at the end" so new messages follow the reader. */
const AT_END_SLACK_PX = 80;

/** A message on its way, or one that did not go. */
type Pending = {
  key: number;
  text: string;
  rawTyped?: string;
  quote?: QuotedReply | null;
  file: Attachment | null;
  characterId?: string;
  state: "sending" | "failed";
  why: CompanionRefusal | null;
  resetAt?: number;
  partialText?: string;
  partialModel?: string | null;
};

/** 7-state deterministic turn lifecycle for live streamed answers, Stop/Continue, and dropped-stream reconciliation. */
export type TurnLifecycleState = "idle" | "queued" | "sending" | "thinking" | "streaming" | "stopped" | "failed";

type ActiveTurn = {
  readonly key: number;
  readonly requestId: string;
  readonly text: string;
  readonly rawTyped: string;
  readonly file: Attachment | null;
  readonly quote: QuotedReply | null;
  readonly characterId?: string;
  readonly phase: "sending" | "thinking" | "streaming" | "stopped" | "failed";
  readonly regenerating: boolean;
  readonly stopping: boolean;
  readonly endOutcome?: "stopped" | "stream_timeout" | "cut" | "error";
  readonly seenAt: number | null;
  readonly model: string | null;
  readonly streamText: string;
  readonly committed: boolean;
  readonly why: CompanionRefusal | null;
  readonly resetAt?: number;
  readonly retryable: boolean;
  readonly checkingSaved: boolean;
  readonly beforeKeys: ReadonlySet<string>;
};

/** Single-slot follow-up message queued while a turn is actively streaming; auto-dispatches only on clean `done`. */
type QueuedFollowUp = {
  readonly text: string;
  readonly rawTyped: string;
  readonly file: Attachment | null;
  readonly quote: QuotedReply | null;
  readonly pastedChips?: readonly PastedText[];
};

/** Preserved unsent message kept visible as a paused card (never auto-sent) when merging would clash or exceed max length. */
type PausedDraft = {
  readonly id: number;
  readonly text: string;
  readonly rawTyped: string;
  readonly file: Attachment | null;
  readonly quote: QuotedReply | null;
};

type StreamControl = {
  readonly key: number;
  requestId: string;
  readonly controller: AbortController;
  readonly coalescer: StreamCoalescer;
  userStopped: boolean;
  settled: boolean;
  stopCleanup: (() => void) | null;
};

const DROPPED_RECONCILE_DELAY_MS = 30_000;

type DroppedWatch = {
  readonly key: number;
  readonly shopId: string;
  readonly text: string;
  readonly file: Attachment | null;
  readonly characterId?: string;
  readonly partialText: string;
  readonly partialModel: string | null;
  readonly beforeKeys: ReadonlySet<string>;
  readonly since?: number;
  readonly ending: number;
  readonly clearGen: number;
  readonly unconfirmed: CompanionUnconfirmedSend | null;
  reconciling: boolean;
  retriedOnce: boolean;
  timerFired: boolean;
};

/** True only when `ms` is a valid future timestamp within ECMAScript's Date range and the 7-day retry bound. */
function isValidResetAt(ms: number | undefined, nowMs: number): ms is number {
  if (ms === undefined || !Number.isFinite(ms) || !Number.isFinite(nowMs)) return false;
  if (Math.abs(ms) > MAX_DATE_MS) return false;
  const maxAllowed = Math.min(MAX_DATE_MS, nowMs + MAX_RETRY_AFTER_SECONDS * 1000);
  return ms > nowMs && ms <= maxAllowed;
}

/** Resolves a safe reset timestamp from server `resetAt` first, falling back to `retryAfter` seconds or undefined. */
function resolveResetAt(resetAt: number | undefined, retryAfter: number | undefined, nowMs: number): number | undefined {
  if (isValidResetAt(resetAt, nowMs)) return resetAt;
  if (retryAfter !== undefined && Number.isFinite(retryAfter) && retryAfter > 0) {
    const clamped = Math.min(MAX_RETRY_AFTER_SECONDS, Math.ceil(retryAfter));
    const derived = nowMs + clamped * 1000;
    if (isValidResetAt(derived, nowMs)) return derived;
  }
  return undefined;
}

/** Formats a rate-limit reset timestamp across all five supported languages. */
function formatResetWhen(s: AppStrings, safetyWords: ComposerSafetyWords, resetAtMs: number, nowMs: number): string {
  const isoStr = new Date(resetAtMs).toISOString();
  if (safetyWords.lang === "en" || safetyWords.lang === "th") return whenText(s, isoStr, nowMs);
  const clock = formatClock(isoStr, s.locale);
  const offset = dayOffset(isoStr, nowMs);
  if (offset === 0) return fill(safetyWords.whenToday, { clock });
  if (offset === 1) return fill(safetyWords.whenTomorrow, { clock });
  return fill(safetyWords.whenOn, { clock, date: formatDayMonth(isoStr, s.locale) });
}

/** Formats a refusal reason, including the exact reset time when rate-limited and validly reported by the server. */
function refusalLine(
  s: AppStrings,
  safetyWords: ComposerSafetyWords,
  why: CompanionRefusal,
  resetAt: number | undefined,
  nowMs: number,
): string {
  if (why === "rate_limited" && isValidResetAt(resetAt, nowMs)) {
    const formatted = formatResetWhen(s, safetyWords, resetAt, nowMs);
    if ((safetyWords.lang === "en" || safetyWords.lang === "th") && s.companion.rateLimitedAt) {
      return s.companion.rateLimitedAt(formatted);
    }
    return fill(safetyWords.rateLimitedAt, { when: formatted });
  }
  return s.companion.why[why];
}

/** The messages and requests in time order, oldest first, a message before a request of the same moment. A waiting request
 *  is always shown, even one older than every message read so far; a settled one only within what has been read, so an old
 *  one never sits above messages not yet read. */
export function timelineOf(
  messages: readonly CompanionMessage[],
  needs: NeedsRead | null,
  answered: ReadonlyMap<string, Answered & { ask: Ask }>,
  done: boolean,
  briefs: readonly Brief[] = [],
): Item[] {
  const items: Item[] = messages.map((message) => ({ at: message.at, key: `m:${message.key}`, message }));
  // A daily summary (item 350a) sits at its time, each once; one older than every message read so far waits until the
  // person reads back to it, so it never sits above messages not read yet (`threadWithBriefs`).
  for (const entry of threadWithBriefs(messages, briefs, done)) {
    if (entry.kind === "brief") items.push({ at: entry.brief.at, key: `b:${entry.brief.id}`, brief: entry.brief });
  }
  const seen = new Set<string>();
  const add = (ask: Ask, settled: boolean, gone = false) => {
    const id = `${ask.shop.id}/${ask.approval.record.request.id}`;
    if (seen.has(id)) return;
    seen.add(id);
    items.push({ at: ask.approval.record.request.createdAt, key: `a:${id}`, ask, settled, ...(gone ? { gone: true } : {}) });
  };
  if (needs?.ok) {
    // A request in both lists was settled between the two reads, so the recent list's record is the true one: the open
    // record is never drawn for a request found there, even when the settled one is too old to be drawn at all. The match is
    // on the request, not its revision: the reads are made one after the other, so a request revised and then settled between
    // them has an open record of one revision and a settled one of the next, and a settled request is never revised again.
    const settled = new Set([...needs.settledIds, ...needs.recent.map((ask) => `${ask.shop.id}/${ask.approval.record.request.id}`)]);
    for (const ask of needs.asks) if (!settled.has(`${ask.shop.id}/${ask.approval.record.request.id}`)) add(ask, false);
    // The workspace's own record of a settled request is authoritative: when an answer kept here (one that came back unclear)
    // is now in the recent list, the record is drawn and the old open card is not, so Approve and Decline never come back.
    // An answer is kept under its revision, and the settled record carries the revision it was settled at, so the two are
    // matched on the request, as the lists above are.
    const answeredRequests = new Set(Array.from(answered.values(), (one) => `${one.ask.shop.id}/${one.ask.approval.record.request.id}`));
    const from = done || messages.length === 0 ? Number.NEGATIVE_INFINITY : messages[0]!.at;
    for (const ask of needs.recent) {
      if (ask.approval.record.request.createdAt >= from || answeredRequests.has(`${ask.shop.id}/${ask.approval.record.request.id}`)) add(ask, true);
    }
    // A kept answer that is no longer in the open listing or recent list stays visible with its outcome banner (e.g.
    // delivering or unclear warning), marked `gone` so Approve/Decline and Pass on never show and Call is never paused.
    // A workspace the person has left shows nothing, a kept answer's ask included: its words are no longer theirs to read.
    const left = new Set(needs.problems.filter((problem) => problem.why === "left").map((problem) => problem.shop.id));
    for (const one of answered.values()) if (!left.has(one.ask.shop.id)) add(one.ask, false, true);
  }
  // At the same moment: a summary first (it was there before anything said then), then a message, then a request.
  const rank = (item: Item) => ("brief" in item ? -1 : "ask" in item ? 1 : 0);
  return items.toSorted((a, b) => a.at - b.at || rank(a) - rank(b));
}

/** What was kept of the person's own answer to this exact ask revision, keyed by workspace first so two workspaces with the
 *  same request id never collide, while still accepting `/app/`'s legacy `askId`-only map key when its workspace matches. */
function answeredFor(answered: ReadonlyMap<string, Answered & { ask: Ask }>, ask: Ask): (Answered & { ask: Ask }) | null {
  const id = askId(ask.approval);
  const scoped = answered.get(`${ask.shop.id}/${id}`);
  if (scoped) return scoped;
  const plain = answered.get(id);
  return plain && plain.ask.shop.id === ask.shop.id ? plain : null;
}

/** What was kept of the person's own answer to this request, found by the request and not its revision (a settled record is
 *  of the revision it settled at, an answer of the one the person saw). */
function keptFor(answered: ReadonlyMap<string, Answered & { ask: Ask }>, ask: Ask): (Answered & { ask: Ask }) | null {
  const id = `${ask.shop.id}/${ask.approval.record.request.id}`;
  // The answers are kept in the order they were made and one request may hold several (one per revision), so the last match
  // is the latest outcome: the first would show an earlier revision's warning on the card that settled at a later one.
  let kept: (Answered & { ask: Ask }) | null = null;
  for (const one of answered.values()) if (`${one.ask.shop.id}/${one.ask.approval.record.request.id}` === id) kept = one;
  return kept;
}

/** The owned workspace whose companion this is: the first one the person owns that is open now. */
export const companionShopOf = (shops: readonly CloudWorkspace[]): CloudWorkspace | null =>
  shops.find((shop) => shop.role === "owner" && shop.ready) ?? null;

/** The conversation of the owned workspace. It is mounted afresh for each person and workspace, so a message waiting to be
 *  sent again, a read still on its way, the paging, and any tab-scoped draft of one person or workspace can never reach
 *  another. Deliberate sign-out clears all tab-scoped drafts immediately; session expiry keeps the active person's draft
 *  under their own scope so signing back in restores it. */
export function ManutThread(props: ManutThreadProps) {
  const shop = companionShopOf(props.shops);
  const cloudSession = useCloudSession();
  const apiExpiryRef = useRef(false);
  const hadSignedInRef = useRef(shop !== null);
  const wasSigningOutRef = useRef(false);
  const clearEpochRef = useRef(0);
  const [clearEpoch, setClearEpoch] = useState(0);

  const clearAllTabDrafts = useCallback(() => {
    clearEpochRef.current += 1;
    clearCompanionDrafts();
    setClearEpoch(clearEpochRef.current);
  }, []);

  // Purge any leftover tab drafts belonging to another person as soon as any workspace identifies the active account,
  // even when this person is only a helper and owns no companion workspace.
  const activePerson = shop?.you ?? props.shops.find((w) => w.you)?.you ?? null;
  useEffect(() => {
    if (activePerson) purgeOtherPersonCompanionDrafts(activePerson);
  }, [activePerson]);

  // Track active signed-in presence and clear drafts immediately on deliberate sign-out.
  const hasCloudSession = cloudSession !== null;
  useEffect(() => {
    if (props.signedOut) {
      hadSignedInRef.current = false;
      apiExpiryRef.current = false;
      clearAllTabDrafts();
      return;
    }
    if (shop !== null) {
      hadSignedInRef.current = true;
      apiExpiryRef.current = false;
    } else if (!hasCloudSession && props.shops.length === 0 && hadSignedInRef.current && !apiExpiryRef.current) {
      hadSignedInRef.current = false;
      clearAllTabDrafts();
    }
  }, [hasCloudSession, props.signedOut, props.shops.length, shop, clearAllTabDrafts]);

  // Phone host: track sign-out transitions without eagerly wiping drafts while sign-out is merely in flight
  // (an offline sign-out attempt can fail while keeping the person signed in). Confirmed sign-out and account
  // deletion clear drafts synchronously in CloudAccount and dispatch COMPANION_SIGN_OUT_EVENT.
  const cloudPhaseName = cloudSession?.account.phase.name ?? null;
  const cloudBusy = cloudSession?.account.busy ?? null;
  useEffect(() => {
    if (cloudBusy === "signOut") {
      wasSigningOutRef.current = true;
      return;
    }
    if (cloudPhaseName === "in") {
      hadSignedInRef.current = true;
      wasSigningOutRef.current = false;
      apiExpiryRef.current = false;
    } else if (cloudPhaseName === "out" && wasSigningOutRef.current) {
      hadSignedInRef.current = false;
      wasSigningOutRef.current = false;
      clearAllTabDrafts();
    }
  }, [cloudBusy, cloudPhaseName, clearAllTabDrafts]);

  // Cross-tab and host-dispatched deliberate sign-out signals clear tab drafts immediately.
  // Recoverable expiry broadcasts ("ended") leave this tab's draft intact so the same person can recover it.
  useEffect(() => {
    const onSignOut = () => clearAllTabDrafts();
    window.addEventListener(COMPANION_SIGN_OUT_EVENT, onSignOut);
    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel === "function") {
      try {
        bc = new BroadcastChannel("manut-web-session");
        bc.onmessage = (event: MessageEvent) => {
          if (event.data === "signed_out") clearAllTabDrafts();
        };
      } catch {
        bc = null;
      }
    }
    return () => {
      window.removeEventListener(COMPANION_SIGN_OUT_EVENT, onSignOut);
      try {
        bc?.close();
      } catch {
        // Ignore close errors.
      }
    };
  }, [clearAllTabDrafts]);

  const scopeKey = `${shop?.you ?? ""}\u0000${shop?.id ?? ""}`;
  return (
    <Thread
      key={scopeKey}
      {...props}
      clearEpoch={clearEpoch}
      clearEpochRef={clearEpochRef}
      onApiExpiry={() => {
        apiExpiryRef.current = true;
      }}
      onSessionRecovered={() => {
        apiExpiryRef.current = false;
      }}
    />
  );
}

type InnerThreadProps = ManutThreadProps & {
  clearEpoch: number;
  clearEpochRef: RefObject<number>;
  onApiExpiry: () => void;
  onSessionRecovered: () => void;
};

function Thread({
  s,
  api,
  shops,
  needs,
  answered,
  busy,
  live,
  onAnswer,
  onPassedOn,
  visible = true,
  now = Date.now(),
  briefs = [],
  call,
  onCanSend,
  beforeRead,
  onMessages,
  onSessionEnded,
  onRetryNeeds,
  holdUnclear = false,
  refreshTrigger = 0,
  specialists: specialistsProp,
  onFollowSpecialist: onFollowProp,
  returnTo: returnToProp,
  enterToSend = false,
  characterId = null,
  clearEpoch,
  clearEpochRef,
  onApiExpiry,
  onSessionRecovered,
}: InnerThreadProps) {
  const [showJump, setShowJump] = useState(false);
  const followCtx = useContext(SpecialistFollowContext);
  const specialists = specialistsProp ?? followCtx?.specialists ?? [];
  const onFollowSpecialist = onFollowProp ?? followCtx?.onFollow;
  const returnTo = returnToProp ?? followCtx?.returnTo ?? null;
  const savedReturn = useRef<{ messageKey: string; scrollTop: number } | null>(null);
  const lastReturnSeq = useRef(0);
  const w = s.companion;
  const safetyWords = composerSafetyWordsFor(s.locale);
  const liveWords = liveAnswersWordsFor(s.locale);
  const liveWordsRef = useRef(liveWords);
  liveWordsRef.current = liveWords;
  const liveRef = useRef(live);
  liveRef.current = live;
  // A send whose answer never came (the connection failed) may have gone, so it is "Not confirmed"; "Didn't send" is for a
  // send the server refused, which is a definite no.
  const receiptOf = (one: Pending) => (one.state === "sending" ? w.sending : one.why === "offline" ? w.notConfirmed : w.notSent);
  const shop = companionShopOf(shops);
  const draftScope = shop && shop.you ? { person: shop.you, workspace: shop.id } : null;
  const draftScopeRef = useRef(draftScope);
  draftScopeRef.current = draftScope;
  // Purge any leftover drafts from another person before reading this person's scoped draft.
  const [initialDraft] = useState(() => {
    if (draftScope) purgeOtherPersonCompanionDrafts(draftScope.person);
    return readCompanionDraft(draftScope);
  });
  const [reattachNote, setReattachNote] = useState(
    () => initialDraft?.hadFile === true || Boolean(initialDraft?.paused?.some((p) => p.hadFile === true)),
  );
  const reattachNoteRef = useRef(reattachNote);
  reattachNoteRef.current = reattachNote;
  const [restoreDraft, setRestoreDraft] = useState<{
    readonly seq: number;
    readonly text: string;
    readonly force?: boolean;
    readonly clearPasted?: boolean;
  } | null>(null);
  const restoreSeq = useRef(0);
  const draftTextRef = useRef(initialDraft?.text ?? "");
  const [pastedCount, setPastedCount] = useState(0);
  const pastedCountRef = useRef(0);
  const [attachConflict, setAttachConflict] = useState<string | null>(null);
  const [quote, setQuote] = useState<QuotedReply | null>(() =>
    initialDraft?.quote ? { messageKey: "restored", text: initialDraft.quote } : null,
  );
  const quoteRef = useRef<QuotedReply | null>(quote);
  quoteRef.current = quote;
  const [quoteNotice, setQuoteNotice] = useState<string | null>(null);
  const [activeTurn, setActiveTurn] = useState<ActiveTurn | null>(null);
  const activeTurnRef = useRef<ActiveTurn | null>(null);
  activeTurnRef.current = activeTurn;
  const [elapsedSec, setElapsedSec] = useState(0);
  const [queuedFollowUp, setQueuedFollowUp] = useState<QueuedFollowUp | null>(null);
  const queuedFollowUpRef = useRef<QueuedFollowUp | null>(null);
  queuedFollowUpRef.current = queuedFollowUp;
  const [pausedDrafts, setPausedDrafts] = useState<readonly PausedDraft[]>(() =>
    (initialDraft?.paused ?? [])
      .filter((p) => p.text !== "" || Boolean(p.quote))
      .map((p, idx) => ({
        id: idx + 1,
        text: p.quote ? formatQuotedMessage(p.quote, p.text) : p.text,
        rawTyped: p.text,
        file: null,
        quote: p.quote ? { messageKey: "restored", text: p.quote } : null,
      })),
  );
  const pausedDraftsRef = useRef<readonly PausedDraft[]>(pausedDrafts);
  pausedDraftsRef.current = pausedDrafts;
  const nextPausedId = useRef(pausedDrafts.length);
  const [droppedWatch, setDroppedWatch] = useState<DroppedWatch | null>(null);
  const droppedWatchRef = useRef<DroppedWatch | null>(null);
  droppedWatchRef.current = droppedWatch;
  const droppedRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [continuing, setContinuing] = useState(false);
  const [continueNotice, setContinueNotice] = useState<string | null>(null);
  const continuingRef = useRef<symbol | null>(null);
  const streamControlRef = useRef<StreamControl | null>(null);
  // Per-attempt token so two rapid taps cannot start concurrent sends and a superseded send cannot release a newer one.
  const sendingNow = useRef<symbol | null>(null);
  const restoredFromRef = useRef<{ key: number; text: string; quoteText: string | null; hadFile: boolean } | null>(null);
  const inFlightUnconfirmedRef = useRef<{ key: number; entry: CompanionUnconfirmedSend } | null>(null);
  const reloadUnconfirmedRef = useRef<CompanionUnconfirmedSend | null>(initialDraft?.unconfirmed ?? null);
  const reloadUnconfirmedPendingKeyRef = useRef<number | null>(null);
  const reloadUnconfirmedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reloadUnconfirmedInFlightRef = useRef(false);
  const [reloadUnconfirmedOfflineRetry, setReloadUnconfirmedOfflineRetry] = useState(false);
  const lastClearEpochRef = useRef(clearEpoch);
  const [mountClearEpoch] = useState(clearEpoch);
  const restoreQueuedRef = useRef<() => void>(() => undefined);
  const resumeReloadUnconfirmedRef = useRef<
    ((targetShop: string, seq: number, clearGen: number, entry: CompanionUnconfirmedSend) => Promise<void>) | null
  >(null);

  const [pager, setPager] = useState<Pager | null>(null);
  const [problem, setProblem] = useState<CompanionRefusal | null>(null);
  const [problemResetAt, setProblemResetAt] = useState<number | undefined>(undefined);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // Why the last read of earlier messages failed. The messages already read stay; the button reads again, and scrolling
  // alone does not, so a failing read is not repeated on every scroll event.
  const [olderWhy, setOlderWhy] = useState<CompanionRefusal | null>(null);
  const [olderResetAt, setOlderResetAt] = useState<number | undefined>(undefined);
  const [pending, setPending] = useState<readonly Pending[]>([]);
  // The text file going with the next message (item 343), in memory only until it is sent.
  const [file, setFile] = useState<Attachment | null>(null);
  const fileRef = useRef<Attachment | null>(file);
  fileRef.current = file;
  const nowRef = useRef(now);
  nowRef.current = now;
  const onApiExpiryRef = useRef(onApiExpiry);
  onApiExpiryRef.current = onApiExpiry;
  const onSessionRecoveredRef = useRef(onSessionRecovered);
  onSessionRecoveredRef.current = onSessionRecovered;

  const serializePausedForStorage = useCallback((items: readonly PausedDraft[]): CompanionPausedDraft[] => {
    const out: CompanionPausedDraft[] = [];
    for (const item of items) {
      // Preserve zero-filename/zero-file-bytes privacy in sessionStorage: persist typed words + quote + boolean hadFile only.
      // Never fall back to `item.text` when a quote or file is attached (quote-only items carry formatted `"> <quote>"` in `text`).
      const base = item.rawTyped !== "" ? item.rawTyped : item.quote !== null || item.file !== null ? "" : item.text;
      const hasFile = item.file !== null;
      if (base === "" && !item.quote && !hasFile) continue;
      out.push({
        text: base,
        ...(item.quote ? { quote: item.quote.text } : {}),
        ...(hasFile ? { hadFile: true as const } : {}),
      });
    }
    return out;
  }, []);

  const activeUnconfirmed = useCallback(
    (): CompanionUnconfirmedSend | null => inFlightUnconfirmedRef.current?.entry ?? reloadUnconfirmedRef.current,
    [],
  );

  const syncDraft = useCallback(
    (text: string, hasAttached: boolean, keepReattach: boolean) => {
      if (clearEpochRef.current !== mountClearEpoch) return;
      const scope = draftScopeRef.current;
      if (!scope) return;
      const activeQuote = quoteRef.current?.text;
      const serializedPaused = serializePausedForStorage(pausedDraftsRef.current);
      const unconfirmed = activeUnconfirmed();
      // Preserve a definite refusal's `hadFile: true` flag when Composer's restoreDraft effect echoes back
      // `onDraftChange(restoredText)` after attached files or paste chips were cleared on the original submit.
      const restored = restoredFromRef.current;
      const restoredHadFile =
        restored !== null &&
        restored.hadFile &&
        text === restored.text &&
        (activeQuote ?? null) === restored.quoteText;
      const payload: CompanionDraft = {
        text,
        ...(activeQuote ? { quote: activeQuote } : {}),
        ...(hasAttached || keepReattach || restoredHadFile ? { hadFile: true as const } : {}),
        ...(serializedPaused.length > 0 ? { paused: serializedPaused } : {}),
        ...(unconfirmed ? { unconfirmed } : {}),
      };
      writeCompanionDraft(scope, payload);
    },
    [activeUnconfirmed, clearEpochRef, mountClearEpoch, serializePausedForStorage],
  );

  /** Clears persisted sessionStorage when the composer is idle with nothing unsent, or re-syncs surviving `paused[]`,
   *  quote, or an active unconfirmed entry with `text: ""` so sent words never linger in the unsent composer field. */
  const clearOrSyncSettledDraft = useCallback(
    (keepReattach: boolean) => {
      if (clearEpochRef.current !== mountClearEpoch) return;
      if (
        draftTextRef.current !== "" ||
        fileRef.current !== null ||
        pastedCountRef.current !== 0 ||
        queuedFollowUpRef.current !== null
      ) {
        return;
      }
      const scope = draftScopeRef.current;
      const unconfirmed = activeUnconfirmed();
      if (pausedDraftsRef.current.length === 0 && quoteRef.current === null) {
        setReattachNote(false);
        reattachNoteRef.current = false;
        if (scope) {
          if (unconfirmed) writeCompanionDraft(scope, { text: "", unconfirmed });
          else clearCompanionDrafts(scope);
        }
        return;
      }
      if (!keepReattach) {
        setReattachNote(false);
        reattachNoteRef.current = false;
      }
      if (scope) syncDraft("", false, keepReattach);
    },
    [activeUnconfirmed, clearEpochRef, mountClearEpoch, syncDraft],
  );

  const clearReloadUnconfirmedTimer = useCallback(() => {
    if (reloadUnconfirmedTimerRef.current !== null) {
      clearTimeout(reloadUnconfirmedTimerRef.current);
      reloadUnconfirmedTimerRef.current = null;
    }
  }, []);

  const dropReloadUnconfirmed = useCallback(
    (syncStorage: boolean) => {
      clearReloadUnconfirmedTimer();
      setReloadUnconfirmedOfflineRetry(false);
      reloadUnconfirmedPendingKeyRef.current = null;
      if (reloadUnconfirmedRef.current === null) return;
      reloadUnconfirmedRef.current = null;
      if (syncStorage && clearEpochRef.current === mountClearEpoch) {
        syncDraft(draftTextRef.current, fileRef.current !== null || pastedCountRef.current > 0, reattachNoteRef.current);
      }
    },
    [clearEpochRef, clearReloadUnconfirmedTimer, mountClearEpoch, syncDraft],
  );

  const clearAllUnconfirmed = useCallback(
    (syncStorage: boolean) => {
      clearReloadUnconfirmedTimer();
      setReloadUnconfirmedOfflineRetry(false);
      reloadUnconfirmedPendingKeyRef.current = null;
      const hadAny = reloadUnconfirmedRef.current !== null || inFlightUnconfirmedRef.current !== null;
      reloadUnconfirmedRef.current = null;
      inFlightUnconfirmedRef.current = null;
      if (hadAny && syncStorage && clearEpochRef.current === mountClearEpoch) {
        syncDraft(draftTextRef.current, fileRef.current !== null || pastedCountRef.current > 0, reattachNoteRef.current);
      }
    },
    [clearEpochRef, clearReloadUnconfirmedTimer, mountClearEpoch, syncDraft],
  );

  // Clear in-memory draft state, active streams, staged files, quote chip, queued follow-up, and collapsed paste chips
  // immediately whenever a deliberate sign-out clear epoch fires (aborting client reader without calling /v1/web/chat/stop).
  useEffect(() => {
    if (clearEpoch === lastClearEpochRef.current) return;
    lastClearEpochRef.current = clearEpoch;
    const ctrl = streamControlRef.current;
    if (ctrl) {
      ctrl.settled = true;
      ctrl.coalescer.cancel();
      ctrl.stopCleanup?.();
      ctrl.stopCleanup = null;
      ctrl.controller.abort();
      streamControlRef.current = null;
    }
    sendingNow.current = null;
    continuingRef.current = null;
    setContinuing(false);
    setContinueNotice(null);
    setActiveTurn(null);
    setPending([]);
    draftTextRef.current = "";
    fileRef.current = null;
    pastedCountRef.current = 0;
    quoteRef.current = null;
    queuedFollowUpRef.current = null;
    pausedDraftsRef.current = [];
    droppedWatchRef.current = null;
    if (droppedRetryTimerRef.current !== null) {
      clearTimeout(droppedRetryTimerRef.current);
      droppedRetryTimerRef.current = null;
    }
    clearReloadUnconfirmedTimer();
    reloadUnconfirmedRef.current = null;
    reloadUnconfirmedPendingKeyRef.current = null;
    inFlightUnconfirmedRef.current = null;
    unconfirmedRecoveredRef.current = false;
    setReloadUnconfirmedOfflineRetry(false);
    setPastedCount(0);
    setAttachConflict(null);
    setQuote(null);
    setQuoteNotice(null);
    setQueuedFollowUp(null);
    setPausedDrafts([]);
    setDroppedWatch(null);
    restoredFromRef.current = null;
    setFile(null);
    setReattachNote(false);
    reattachNoteRef.current = false;
    setRestoreDraft({ seq: ++restoreSeq.current, text: "", force: true, clearPasted: true });
  }, [clearEpoch, clearReloadUnconfirmedTimer]);
  const pagerNow = useRef<Pager | null>(null);
  pagerNow.current = pager;
  const historyGenRef = useRef(0);
  const commitPager = useCallback((next: Pager | null | ((cur: Pager | null) => Pager | null)) => {
    historyGenRef.current += 1;
    if (typeof next === "function") {
      pagerNow.current = next(pagerNow.current);
      setPager(next);
    } else {
      pagerNow.current = next;
      setPager(next);
    }
  }, []);
  const visibleNow = useRef(visible);
  visibleNow.current = visible;
  const mounted = useRef(true);
  // Counts each opening attempt so an older-page read or send from an earlier attempt never lands after a retry.
  const openSeq = useRef(0);
  const beforeReadRef = useRef(beforeRead);
  beforeReadRef.current = beforeRead;
  const onMessagesRef = useRef(onMessages);
  onMessagesRef.current = onMessages;
  const onSessionEndedRef = useRef(onSessionEnded);
  onSessionEndedRef.current = onSessionEnded;
  // Once any call on this mount sees session end, stop persisting offline copies so an in-flight earlier-page read
  // cannot save session-refused messages while the account check is still running.
  const sessionEndedNow = useRef(false);
  // The same latch as state, so the composer and Try again lock while an account check is pending.
  const [sessionOver, setSessionOver] = useState(false);
  // Tracks the erasure generation AND session ending generation at which each message key was freshly read or confirmed,
  // plus the highest erasure generation seen on this mount, so pre-Clear or pre-ending rows cannot be saved later.
  const erasureFloor = useRef(0);
  const msgErasure = useRef<Map<string, { erasure: number; ending: number }>>(new Map());
  // Tracks whether the initial opening read failed with `session_ended` (so a confirmed recovery retries opening once).
  const openingRefused = useRef(false);
  const openingRecovered = useRef(false);
  // Bounds same-mount unconfirmed recovery to once until a subsequent chat read succeeds (`ok`), preventing an infinite
  // loop if chat reads keep returning 401 while the account check keeps answering `signedIn: true`.
  const unconfirmedRecoveredRef = useRef(false);
  const prevShop = useRef<string | null>(null);
  // Defers a host offline-target refresh if an account-check latch is pending until recovery confirms.
  const deferredRefresh = useRef(false);
  const runOfflineRefreshRef = useRef<() => void>(() => undefined);
  // Records which loaded or sent messages should be handed to the host's offline copy once React commits `pager`, keeping
  // every `setPager` updater pure (StrictMode runs updaters twice). Null skips the write (e.g. when a send's reread ended).
  const pendingSave = useRef<{ shop: string; since?: number } | null>(null);
  const queueSave = useCallback((shop: string, since?: number) => {
    if (sessionEndedNow.current) return;
    if (since !== undefined) {
      if (since > erasureFloor.current) erasureFloor.current = since;
      if (beforeReadRef.current && beforeReadRef.current() !== since) return;
    }
    const prev = pendingSave.current;
    if (prev && prev.shop === shop && prev.since !== undefined && since !== undefined) {
      pendingSave.current = { shop, since: Math.max(prev.since, since) };
    } else {
      pendingSave.current = since === undefined ? { shop } : { shop, since };
    }
  }, []);
  // Counts the session's endings seen on this mount, so a check that answers late cannot lift the latch a newer ending set.
  const endings = useRef(0);
  // One road for every refusal that ends the session: stop saving at once, then ask the account to check. Only a check that
  // confirms the person is still signed in lifts the latch (a fresh persistence generation): messages refused before it stay
  // out of `msgErasure`, so only what is read or sent afterwards is kept (CodeRabbit on #759).
  // The account check is unconfirmed (it failed or answered "not sure"): sending stays locked and Try again offers the check once
  // more on this same mount (CodeRabbit on #759: recovery after an unsuccessful check).
  const [checkFailed, setCheckFailed] = useState(false);
  const checkAgain = useRef<(() => void) | null>(null);
  const clearDroppedWatch = useCallback(() => {
    if (droppedRetryTimerRef.current !== null) {
      clearTimeout(droppedRetryTimerRef.current);
      droppedRetryTimerRef.current = null;
    }
    droppedWatchRef.current = null;
    setDroppedWatch(null);
  }, []);
  const endSession = useCallback((why: SessionEndWhy = "session_ended") => {
    onApiExpiryRef.current();
    sessionEndedNow.current = true;
    // Neither HTTP 401 answer (`session_ended` nor `signed_out`) is a deliberate sign-out: stop timers & listeners only
    // and preserve `unconfirmed` under the person's scoped key (deliberate sign-out, cross-tab broadcast, another person
    // signing in, and `ownerOnly` wipe it immediately).
    clearReloadUnconfirmedTimer();
    setReloadUnconfirmedOfflineRetry(false);
    const activeWatchKey = droppedWatchRef.current?.key ?? null;
    clearDroppedWatch();
    if (activeWatchKey !== null) setActiveTurn((cur) => (cur?.key === activeWatchKey ? null : cur));
    restoreQueuedRef.current();
    // Focus moves to the composer box before the lock disables Send or a receipt's Try again, so a keyboard user whose focus was
    // on one of them is not left on a disabled control (the screens rule: move focus first, then change the state).
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== composerInput.current && active.closest(".pf-box, .pc-out, .pc-again")) {
      composerInput.current?.focus();
    }
    setSessionOver(true);
    setContinueNotice(null);
    setCheckFailed(false);
    pendingSave.current = null;
    // Sending stops being offered at once, on every road that ends the session (a poll, a send, an earlier page): the
    // capability is restored only by a later successful switch read, and a read begun before this refusal is dropped
    // (CodeRabbit on #759, rule 4).
    refusals.current += 1;
    setSwitch(false);
    const ending = ++endings.current;
    const seq = openSeq.current;
    const run = () => {
      const check = onSessionEndedRef.current?.(why);
      if (!check || typeof check.then !== "function") return;
      const current = () => mounted.current && seq === openSeq.current && ending === endings.current;
      void check.then(
        (signedIn) => {
          if (!current()) return;
          if (signedIn) {
            onSessionRecoveredRef.current();
            sessionEndedNow.current = false;
            setSessionOver(false);
            setCheckFailed(false);
            checkAgain.current = null;
            if (openingRefused.current && !openingRecovered.current) {
              openingRefused.current = false;
              openingRecovered.current = true;
              deferredRefresh.current = false;
              setAttempt((n) => n + 1);
            } else {
              if (deferredRefresh.current) {
                deferredRefresh.current = false;
                runOfflineRefreshRef.current();
              }
              const pendingEntry = reloadUnconfirmedRef.current;
              const activeShop = shopIdRef.current;
              if (
                pendingEntry &&
                activeShop &&
                reloadUnconfirmedTimerRef.current === null &&
                !unconfirmedRecoveredRef.current
              ) {
                unconfirmedRecoveredRef.current = true;
                void resumeReloadUnconfirmedRef.current?.(activeShop, seq, clearEpochRef.current, pendingEntry);
              }
            }
          } else {
            setCheckFailed(true);
          }
        },
        () => {
          if (current()) setCheckFailed(true);
        },
      );
    };
    checkAgain.current = run;
    run();
  }, [clearDroppedWatch, clearEpochRef, clearReloadUnconfirmedTimer]);
  // A refusal for a helper on an owner-only route says nothing about the session, so it latches nothing; but the role may have
  // changed, so the account is checked, and sending is offered no more until a later read says otherwise (CodeRabbit on
  // #759, the sign-out rule).
  const ownerOnly = useCallback(() => {
    clearAllUnconfirmed(true);
    const activeWatchKey = droppedWatchRef.current?.key ?? null;
    clearDroppedWatch();
    if (activeWatchKey !== null) setActiveTurn((cur) => (cur?.key === activeWatchKey ? null : cur));
    setContinueNotice(null);
    refusals.current += 1;
    setSwitch(false);
    void onSessionEndedRef.current?.("session_ended");
  }, [clearAllUnconfirmed, clearDroppedWatch]);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  // Where the reader was before earlier messages arrived above them: the scroller's height and position then.
  const anchor = useRef<{ height: number; top: number } | null>(null);
  // A page of earlier messages that arrived while the thread was hidden, held until it shows.
  const parked = useRef<{ page: Pager; from: Pager; ending: number; since?: number } | null>(null);
  const nextKey = useRef(0);
  const shopId = shop?.id ?? null;
  const shopIdRef = useRef(shopId);
  shopIdRef.current = shopId;
  // Counts the person's tries to open the conversation again after it failed, so a try runs the opening effect once more.
  const [attempt, setAttempt] = useState(0);
  // What Manut last answered, said aloud once. Earlier pages read as the person scrolls up are never announced as new.
  const [announce, setAnnounce] = useState("");

  // What the latest separate read of the chat switch said, or null before one (the opening read's value then stands).
  const [switchNow, setSwitch] = useState<boolean | null>(null);
  // Counts the server's `switched_off` refusals. A switch read that began before a refusal is older than it, so its answer
  // is dropped; a read that began after one may still turn the switch back on.
  const refusals = useRef(0);
  // Orders the separate switch reads: `polled` numbers each read as it begins, `applied` is the newest one whose answer was
  // kept. A slow read that began earlier but answers after a newer one must not put back what the newer one replaced.
  const polled = useRef(0);
  const applied = useRef(0);

  const persistQueuedOnUnmount = useCallback(() => {
    const queued = queuedFollowUpRef.current;
    const paused = pausedDraftsRef.current;
    const unconfirmed = activeUnconfirmed();
    if (clearEpochRef.current !== mountClearEpoch || !draftScopeRef.current) return;
    if (!queued && paused.length === 0 && !quoteRef.current) return;

    const currentText = draftTextRef.current;
    const currentQuote = quoteRef.current;
    const currentHasFile = fileRef.current !== null || pastedCountRef.current > 0 || reattachNoteRef.current;

    // When only a single queued message exists (no paused cards), join into `text` ONLY if files/quotes do not clash
    // and the combined message fits cleanly inside `COMPANION_MESSAGE_MAX`; otherwise persist structured `paused[]` so
    // nothing is ever truncated and the composer stays `<= 8,000` chars on remount.
    if (queued && paused.length === 0) {
      const queuedText = queued.rawTyped !== "" ? queued.rawTyped : queued.quote !== null || queued.file !== null ? "" : queued.text;
      const fileClash = queued.file !== null && (fileRef.current !== null || pastedCountRef.current > 0);
      const quoteClash = queued.quote !== null && currentQuote !== null;
      const joinedText =
        queuedText.trim() !== "" && currentText.trim() !== ""
          ? `${queuedText}\n\n${currentText}`
          : queuedText.trim() !== ""
            ? queuedText
            : currentText;
      const mergedQuote = queued.quote ?? currentQuote;
      const effectiveWire = mergedQuote ? formatQuotedMessage(mergedQuote.text, joinedText) : joinedText;
      if (!fileClash && !quoteClash && [...effectiveWire].length <= COMPANION_MESSAGE_MAX) {
        const hadFile = queued.file !== null || currentHasFile;
        writeCompanionDraft(draftScopeRef.current, {
          text: joinedText,
          ...(mergedQuote ? { quote: mergedQuote.text } : {}),
          ...(hadFile ? { hadFile: true as const } : {}),
          ...(unconfirmed ? { unconfirmed } : {}),
        });
        return;
      }
    }

    const structuredPaused: CompanionPausedDraft[] = serializePausedForStorage(paused);
    if (queued) {
      const queuedText = queued.rawTyped !== "" ? queued.rawTyped : queued.quote !== null || queued.file !== null ? "" : queued.text;
      const queuedHasFile = queued.file !== null;
      if (queuedText !== "" || queued.quote || queuedHasFile) {
        structuredPaused.push({
          text: queuedText,
          ...(queued.quote ? { quote: queued.quote.text } : {}),
          ...(queuedHasFile ? { hadFile: true as const } : {}),
        });
      }
    }
    writeCompanionDraft(draftScopeRef.current, {
      text: currentText,
      ...(currentQuote ? { quote: currentQuote.text } : {}),
      ...(currentHasFile ? { hadFile: true as const } : {}),
      ...(structuredPaused.length > 0 ? { paused: structuredPaused } : {}),
      ...(unconfirmed ? { unconfirmed } : {}),
    });
  }, [activeUnconfirmed, clearEpochRef, mountClearEpoch, serializePausedForStorage]);

  /** Restores a reload-reconciled send that the server still did not hold after 30s: back into the composer when idle,
   *  or as a paused card when the composer already holds text, a quote, or a file. Never sends automatically. */
  const restoreUnconfirmedEntry = useCallback(
    (entry: CompanionUnconfirmedSend) => {
      if (!mounted.current || clearEpochRef.current !== mountClearEpoch || sessionEndedNow.current) return;
      clearReloadUnconfirmedTimer();
      setReloadUnconfirmedOfflineRetry(false);
      reloadUnconfirmedRef.current = null;
      const pendingKey = reloadUnconfirmedPendingKeyRef.current;
      reloadUnconfirmedPendingKeyRef.current = null;
      if (pendingKey !== null) {
        setPending((list) => list.filter((one) => one.key !== pendingKey));
      }
      const composerEmpty =
        draftTextRef.current === "" &&
        quoteRef.current === null &&
        fileRef.current === null &&
        pastedCountRef.current === 0;
      if (composerEmpty) {
        if (entry.text !== "") {
          draftTextRef.current = entry.text;
          setRestoreDraft({ seq: ++restoreSeq.current, text: entry.text, force: true });
        }
        if (entry.quote) {
          const restoredQuote = { messageKey: "restored", text: entry.quote };
          quoteRef.current = restoredQuote;
          setQuote(restoredQuote);
        }
        if (entry.hadFile) {
          setReattachNote(true);
          reattachNoteRef.current = true;
        }
        syncDraft(draftTextRef.current, false, reattachNoteRef.current);
        return;
      }
      if (entry.hadFile) {
        setReattachNote(true);
        reattachNoteRef.current = true;
      }
      if (entry.text !== "" || entry.quote) {
        const restoredQuote = entry.quote ? { messageKey: "restored", text: entry.quote } : null;
        const nextCard: PausedDraft = {
          id: ++nextPausedId.current,
          text: restoredQuote ? formatQuotedMessage(restoredQuote.text, entry.text) : entry.text,
          rawTyped: entry.text,
          file: null,
          quote: restoredQuote,
        };
        const updated = [nextCard, ...pausedDraftsRef.current];
        pausedDraftsRef.current = updated;
        setPausedDrafts(updated);
      }
      syncDraft(draftTextRef.current, fileRef.current !== null || pastedCountRef.current > 0, reattachNoteRef.current);
    },
    [clearEpochRef, clearReloadUnconfirmedTimer, mountClearEpoch, syncDraft],
  );

  /** Second read after 30s for an unconfirmed send loaded from sessionStorage on reload: drops silently if the server
   *  now holds it, restores cleanly if still absent, wipes on 401/sign-out, and preserves on transient offline errors. */
  const runReloadUnconfirmedSecondRead = useCallback(
    async (targetShop: string, seq: number, clearGen: number, entry: CompanionUnconfirmedSend) => {
      if (
        reloadUnconfirmedInFlightRef.current ||
        !mounted.current ||
        shopIdRef.current !== targetShop ||
        seq !== openSeq.current ||
        clearGen !== clearEpochRef.current ||
        clearEpochRef.current !== mountClearEpoch ||
        sessionEndedNow.current ||
        reloadUnconfirmedRef.current !== entry
      ) {
        return;
      }
      reloadUnconfirmedInFlightRef.current = true;
      const startHistoryGen = historyGenRef.current;
      const since = beforeReadRef.current?.();
      if (since !== undefined && since > erasureFloor.current) erasureFloor.current = since;
      const ending = endings.current;
      try {
        const read = await openCompanion(api, targetShop, COMPANION_PAGE);
        if (
          !mounted.current ||
          shopIdRef.current !== targetShop ||
          seq !== openSeq.current ||
          clearGen !== clearEpochRef.current ||
          clearEpochRef.current !== mountClearEpoch ||
          sessionEndedNow.current ||
          reloadUnconfirmedRef.current !== entry
        ) {
          return;
        }
        if (!read.ok) {
          if (read.why === "signed_out" || read.why === "session_ended") {
            endSession(read.why);
          } else if (read.why === "owner_only") {
            ownerOnly();
          } else {
            // Transient offline or server failure: keep `unconfirmed` intact and retry when the connection/tab returns.
            setReloadUnconfirmedOfflineRetry(true);
          }
          return;
        }
        setReloadUnconfirmedOfflineRetry(false);
        unconfirmedRecoveredRef.current = false;
        const applyConfirmed = () => {
          const pendingKey = reloadUnconfirmedPendingKeyRef.current;
          dropReloadUnconfirmed(true);
          if (pendingKey !== null) {
            setPending((list) => list.filter((one) => one.key !== pendingKey));
          }
          if (
            sendingNow.current === null &&
            ending === endings.current &&
            !sessionEndedNow.current &&
            historyGenRef.current === startHistoryGen
          ) {
            const gen = since ?? 0;
            const map = new Map<string, { erasure: number; ending: number }>();
            for (const m of read.value.messages) map.set(m.key, { erasure: gen, ending });
            msgErasure.current = map;
            queueSave(targetShop, since);
            commitPager(read.value);
          }
        };
        if (hasSavedUnconfirmedSend(read.value.messages, entry)) {
          applyConfirmed();
          return;
        }
        let scanPager = read.value;
        let beyondBoundary = isUnconfirmedBoundaryBeyondPage(scanPager.messages, entry, !scanPager.done);
        for (let extra = 0; beyondBoundary && extra < UNCONFIRMED_MAX_EXTRA_PAGES; extra += 1) {
          const olderRead = await readOlder(api, targetShop, scanPager);
          if (
            !mounted.current ||
            shopIdRef.current !== targetShop ||
            seq !== openSeq.current ||
            clearGen !== clearEpochRef.current ||
            clearEpochRef.current !== mountClearEpoch ||
            sessionEndedNow.current ||
            reloadUnconfirmedRef.current !== entry
          ) {
            return;
          }
          if (!olderRead.ok) {
            if (olderRead.why === "signed_out" || olderRead.why === "session_ended") {
              endSession(olderRead.why);
            } else if (olderRead.why === "owner_only") {
              ownerOnly();
            } else {
              setReloadUnconfirmedOfflineRetry(true);
            }
            return;
          }
          scanPager = olderRead.value;
          if (hasSavedUnconfirmedSend(scanPager.messages, entry)) {
            applyConfirmed();
            return;
          }
          beyondBoundary = isUnconfirmedBoundaryBeyondPage(scanPager.messages, entry, !scanPager.done);
        }
        if (beyondBoundary) {
          // Pre-send boundary scrolled past all bounded pages: cannot prove absence and cannot assume loss, so retain
          // unknown state in storage (and any pending unknown card) with timers stopped instead of restoring or dropping.
          clearReloadUnconfirmedTimer();
          setReloadUnconfirmedOfflineRetry(false);
          return;
        }
        restoreUnconfirmedEntry(entry);
      } finally {
        reloadUnconfirmedInFlightRef.current = false;
      }
    },
    [
      api,
      clearEpochRef,
      clearReloadUnconfirmedTimer,
      commitPager,
      dropReloadUnconfirmed,
      endSession,
      mountClearEpoch,
      ownerOnly,
      queueSave,
      restoreUnconfirmedEntry,
    ],
  );

  /** Resumes reconciliation on same-mount session recovery so an unconfirmed entry preserved across `session_ended`
   *  never stalls with a stopped timer: drops silently if now on the server, or arms the 30s follow-up check. */
  const resumeReloadUnconfirmed = useCallback(
    async (targetShop: string, seq: number, clearGen: number, entry: CompanionUnconfirmedSend) => {
      if (
        reloadUnconfirmedInFlightRef.current ||
        !mounted.current ||
        shopIdRef.current !== targetShop ||
        seq !== openSeq.current ||
        clearGen !== clearEpochRef.current ||
        clearEpochRef.current !== mountClearEpoch ||
        sessionEndedNow.current ||
        reloadUnconfirmedRef.current !== entry
      ) {
        return;
      }
      reloadUnconfirmedInFlightRef.current = true;
      const startHistoryGen = historyGenRef.current;
      const since = beforeReadRef.current?.();
      if (since !== undefined && since > erasureFloor.current) erasureFloor.current = since;
      const ending = endings.current;
      try {
        const read = await openCompanion(api, targetShop, COMPANION_PAGE);
        if (
          !mounted.current ||
          shopIdRef.current !== targetShop ||
          seq !== openSeq.current ||
          clearGen !== clearEpochRef.current ||
          clearEpochRef.current !== mountClearEpoch ||
          sessionEndedNow.current ||
          reloadUnconfirmedRef.current !== entry
        ) {
          return;
        }
        if (!read.ok) {
          if (read.why === "signed_out" || read.why === "session_ended") {
            endSession(read.why);
          } else if (read.why === "owner_only") {
            ownerOnly();
          } else {
            setReloadUnconfirmedOfflineRetry(true);
          }
          return;
        }
        setReloadUnconfirmedOfflineRetry(false);
        unconfirmedRecoveredRef.current = false;
        if (hasSavedUnconfirmedSend(read.value.messages, entry)) {
          const pendingKey = reloadUnconfirmedPendingKeyRef.current;
          dropReloadUnconfirmed(true);
          if (pendingKey !== null) {
            setPending((list) => list.filter((one) => one.key !== pendingKey));
          }
          if (
            sendingNow.current === null &&
            ending === endings.current &&
            !sessionEndedNow.current &&
            historyGenRef.current === startHistoryGen
          ) {
            const gen = since ?? 0;
            const map = new Map<string, { erasure: number; ending: number }>();
            for (const m of read.value.messages) map.set(m.key, { erasure: gen, ending });
            msgErasure.current = map;
            queueSave(targetShop, since);
            commitPager(read.value);
          }
          return;
        }
        clearReloadUnconfirmedTimer();
        reloadUnconfirmedTimerRef.current = setTimeout(() => {
          reloadUnconfirmedTimerRef.current = null;
          void runReloadUnconfirmedSecondRead(targetShop, seq, clearGen, entry);
        }, DROPPED_RECONCILE_DELAY_MS);
      } finally {
        reloadUnconfirmedInFlightRef.current = false;
      }
    },
    [
      api,
      clearEpochRef,
      clearReloadUnconfirmedTimer,
      commitPager,
      dropReloadUnconfirmed,
      endSession,
      mountClearEpoch,
      ownerOnly,
      queueSave,
      runReloadUnconfirmedSecondRead,
    ],
  );
  resumeReloadUnconfirmedRef.current = resumeReloadUnconfirmed;

  useEffect(() => {
    if (!reloadUnconfirmedOfflineRetry || !shopId) return;
    const retry = () => {
      const entry = reloadUnconfirmedRef.current;
      if (!entry) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void runReloadUnconfirmedSecondRead(shopId, openSeq.current, clearEpochRef.current, entry);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") retry();
    };
    window.addEventListener("online", retry);
    window.addEventListener("focus", retry);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("online", retry);
      window.removeEventListener("focus", retry);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [clearEpochRef, reloadUnconfirmedOfflineRetry, runReloadUnconfirmedSecondRead, shopId]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      sendingNow.current = null;
      if (droppedRetryTimerRef.current !== null) {
        clearTimeout(droppedRetryTimerRef.current);
        droppedRetryTimerRef.current = null;
      }
      clearReloadUnconfirmedTimer();
      // If unmounting on workspace switch or navigation (NOT deliberate sign-out), persist paused/queued/draft words in
      // chronological order into this workspace's tab-only sessionStorage draft so nothing vanishes and nothing auto-sends.
      persistQueuedOnUnmount();
      // Leaving/unmounting MUST NOT call `/v1/web/chat/stop`: abort the client reader and clean up local timers/coalescer
      // so the server may continue up to 25s in waitUntil and save while the browser releases the socket/webTail cleanly.
      const ctrl = streamControlRef.current;
      if (ctrl) {
        ctrl.settled = true;
        ctrl.coalescer.cancel();
        ctrl.stopCleanup?.();
        ctrl.stopCleanup = null;
        ctrl.controller.abort();
        streamControlRef.current = null;
      }
      continuingRef.current = null;
    };
  }, [clearReloadUnconfirmedTimer, persistQueuedOnUnmount]);

  // Honest 1-second elapsed timer active ONLY while waiting in `sending` or `thinking` (stops on first delta, settle, or unmount).
  const turnWaiting = activeTurn !== null && (activeTurn.phase === "sending" || activeTurn.phase === "thinking");
  const activeTurnKey = activeTurn?.key ?? null;
  useEffect(() => {
    if (!turnWaiting) {
      setElapsedSec(0);
      return;
    }
    setElapsedSec(0);
    const id = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [turnWaiting, activeTurnKey]);

  // Opening the tab reads the conversation once; a workspace changing reads it again.
  useEffect(() => {
    if (prevShop.current !== shopId) {
      prevShop.current = shopId;
      openingRecovered.current = false;
      unconfirmedRecoveredRef.current = false;
      clearDroppedWatch();
      setContinueNotice(null);
    }
    if (!shopId) {
      openingRefused.current = false;
      return;
    }
    let gone = false;
    const seq = ++openSeq.current;
    const clearGen = clearEpochRef.current;
    clearReloadUnconfirmedTimer();
    pendingSave.current = null;
    deferredRefresh.current = false;
    openingRefused.current = false;
    sessionEndedNow.current = false;
    setSessionOver(false);
    setCheckFailed(false);
    checkAgain.current = null;
    msgErasure.current = new Map();
    parked.current = null;
    anchor.current = null;
    atEnd.current = true;
    const since = beforeReadRef.current?.();
    if (since !== undefined && since > erasureFloor.current) erasureFloor.current = since;
    const ending = endings.current;
    commitPager(null);
    setProblem(null);
    setProblemResetAt(undefined);
    setSwitch(null);
    setLoadingOlder(false);
    setOlderWhy(null);
    setOlderResetAt(undefined);
    void openCompanion(api, shopId).then((read) => {
      if (gone || !mounted.current) return;
      if (read.ok) {
        openingRefused.current = false;
        unconfirmedRecoveredRef.current = false;
        const gen = since ?? 0;
        if (!sessionEndedNow.current && ending === endings.current) {
          const map = new Map<string, { erasure: number; ending: number }>();
          for (const m of read.value.messages) map.set(m.key, { erasure: gen, ending });
          msgErasure.current = map;
          queueSave(shopId, since);
        }
        commitPager(read.value);
        // Reconcile any unconfirmed in-flight send carried across reload: drop silently if the server already holds it;
        // otherwise check once more after 30s before restoring so nothing accepted by the server comes back into the box.
        const pendingReload = reloadUnconfirmedRef.current;
        if (pendingReload !== null && clearGen === clearEpochRef.current && clearEpochRef.current === mountClearEpoch && !sessionEndedNow.current) {
          if (hasSavedUnconfirmedSend(read.value.messages, pendingReload)) {
            dropReloadUnconfirmed(true);
          } else {
            clearReloadUnconfirmedTimer();
            reloadUnconfirmedTimerRef.current = setTimeout(() => {
              reloadUnconfirmedTimerRef.current = null;
              void runReloadUnconfirmedSecondRead(shopId, seq, clearGen, pendingReload);
            }, DROPPED_RECONCILE_DELAY_MS);
          }
        }
      } else {
        setProblem(read.why);
        setProblemResetAt(resolveResetAt(read.resetAt, read.retryAfter, nowRef.current));
        if (read.why === "signed_out" || read.why === "session_ended") {
          openingRefused.current = read.why === "session_ended";
          endSession(read.why);
        } else if (read.why === "owner_only") ownerOnly();
      }
    });
    return () => {
      gone = true;
      pendingSave.current = null;
      clearReloadUnconfirmedTimer();
    };
  }, [
    api,
    shopId,
    attempt,
    clearDroppedWatch,
    clearEpochRef,
    clearReloadUnconfirmedTimer,
    commitPager,
    dropReloadUnconfirmed,
    endSession,
    mountClearEpoch,
    ownerOnly,
    queueSave,
    runReloadUnconfirmedSecondRead,
  ]);

  const runOfflineRefresh = useCallback(() => {
    if (!shopId || sessionEndedNow.current) return;
    const seq = openSeq.current;
    const since = beforeReadRef.current?.();
    const ending = endings.current;
    void openCompanion(api, shopId).then((read) => {
      if (!mounted.current || seq !== openSeq.current || shopIdRef.current !== shopId) return;
      if (!read.ok) {
        if (read.why === "signed_out" || read.why === "session_ended") endSession(read.why);
        else if (read.why === "owner_only") ownerOnly();
        return;
      }
      if (sessionEndedNow.current || ending !== endings.current) return;
      // Preserve loaded visible pager, cursor, and scroll anchor; only populate if opening hadn't loaded yet,
      // and hand only freshly read rows directly to the offline copy.
      if (pagerNow.current === null) {
        const gen = since ?? 0;
        const map = new Map<string, { erasure: number; ending: number }>();
        for (const m of read.value.messages) map.set(m.key, { erasure: gen, ending });
        msgErasure.current = map;
        setProblem(null);
        commitPager(read.value);
      }
      onMessagesRef.current?.(
        shopId,
        read.value.messages,
        since,
        () => mounted.current && seq === openSeq.current && !sessionEndedNow.current && endings.current === ending,
      );
    });
  }, [api, commitPager, shopId, endSession, ownerOnly]);
  runOfflineRefreshRef.current = runOfflineRefresh;

  const lastRefresh = useRef(refreshTrigger);
  useEffect(() => {
    if (refreshTrigger !== lastRefresh.current) {
      lastRefresh.current = refreshTrigger;
      if (!shopId) return;
      if (sessionEndedNow.current || !live) {
        deferredRefresh.current = true;
        return;
      }
      deferredRefresh.current = false;
      runOfflineRefresh();
    }
  }, [refreshTrigger, shopId, live, runOfflineRefresh]);

  // Hands committed companion messages to the host's offline copy once per update, outside any React state updater.
  useEffect(() => {
    if (!pager || !pendingSave.current) return;
    const { shop: target, since } = pendingSave.current;
    pendingSave.current = null;
    if (sessionEndedNow.current) return;
    const ending = endings.current;
    const opening = openSeq.current;
    const floor = since === undefined ? erasureFloor.current : Math.max(since, erasureFloor.current);
    // Persist only messages confirmed at or after the active erasure floor and in the active session generation;
    // never include pre-Clear or session-refused rows.
    const eligible = pager.messages.filter((m) => {
      const mark = msgErasure.current.get(m.key);
      return mark !== undefined && mark.erasure >= floor && mark.ending === ending;
    });
    if (pager.messages.length > 0 && eligible.length === 0) return;
    // A refusal that lands while the host's save waits on its store ends this save for good, even when the account
    // check then confirms the session: what was read before the refusal is never kept.
    onMessagesRef.current?.(target, eligible, since, () => mounted.current && opening === openSeq.current && !sessionEndedNow.current && endings.current === ending);
  }, [pager]);

  // The chat switch is read again on its own, apart from the messages: the operator may turn it off (or back on) while the
  // conversation is open, and Voice, Call and dictation follow it. The opening read's value stands until a later read says
  // otherwise, and a failed read keeps what was known.
  const opened = pager !== null;
  useEffect(() => {
    if (!shopId || !opened || !visible) return;
    let gone = false;
    const refresh = () => {
      const began = refusals.current;
      polled.current += 1;
      const order = polled.current;
      void readCanSendWhy(api, shopId).then((read) => {
        if (gone || !mounted.current || began !== refusals.current) return;
        if (order < applied.current) return;
        if (!read.ok) {
          // A session that ended is acted on as every other read does (the latch, then the account check), so Call and
          // Voice do not stay on after it; an ordinary failure keeps what was known (CodeRabbit on #759, rule 7).
          if (read.why === "signed_out" || read.why === "session_ended") endSession(read.why);
          else if (read.why === "owner_only") ownerOnly();
          return;
        }
        applied.current = order;
        setSwitch(read.value);
      });
    };
    const timer = setInterval(refresh, CAN_SEND_REFRESH_MS);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [api, shopId, opened, visible, endSession, ownerOnly]);

  const canSend = pager === null ? null : sessionOver ? false : (switchNow ?? pager.canSend);
  useEffect(() => {
    if (shopId) onCanSend?.(shopId, canSend);
  }, [onCanSend, shopId, canSend]);

  // An opening that failed for want of a connection is tried again when the connection returns, without the person leaving
  // the tab and coming back; any other failure waits for the Try again button beside it.
  useEffect(() => {
    if (problem !== "offline") return;
    const back = () => setAttempt((n) => n + 1);
    window.addEventListener("online", back);
    return () => window.removeEventListener("online", back);
  }, [problem]);

  /** Puts a page of earlier messages above what is held. The reader's place is taken now, as the page goes in, not when it
   *  was asked for: they may have scrolled while it came. */
  const putOlder = useCallback((page: Pager, from: Pager, ending: number, since?: number) => {
    // A read that began on a pager since replaced (a send found a gap and took the newest page again) carries pagination
    // that belongs to the old one: its cursor could end the history early and hide the messages between. It is dropped, and
    // Earlier reads again from the pager held.
    const currentNow = pagerNow.current;
    if (currentNow && (currentNow.done !== from.done || JSON.stringify(currentNow.cursor) !== JSON.stringify(from.cursor))) return;
    const at = scroller.current;
    // A place is kept only when the page adds messages above the held ones. An empty page (every segment left was removed)
    // changes no dependency of the layout effect, so a place kept for it would be used by the next send and move the
    // reader up the thread instead of leaving them at the newest message.
    const held = new Set((pagerNow.current?.messages ?? []).map((one) => one.key));
    const adds = page.messages.some((one) => !held.has(one.key));
    anchor.current = at && adds ? { height: at.scrollHeight, top: at.scrollTop } : null;
    // Earlier messages go above whatever is held now, a message sent meanwhile included. Record their erasure generation
    // outside the state updater so pre-Clear reads can never ride along into a later post-Clear offline save.
    const gen = since ?? 0;
    // A page whose read began before a session refusal never gets provenance, even when the account check has since lifted
    // the latch: it may hold rows read under the ended session, so only the offline copy leaves it out (it still shows).
    if (!sessionEndedNow.current && ending === endings.current) {
      for (const one of page.messages) {
        // Only rows this earlier-page read fetched get provenance: a held send receipt that the pager returned again was
        // deliberately left out of `msgErasure` and stays out.
        if (!held.has(one.key) && !msgErasure.current.has(one.key)) msgErasure.current.set(one.key, { erasure: gen, ending });
      }
      if (shopId) queueSave(shopId, since);
    }
    const mergeOlder = (current: Pager | null): Pager => {
      if (!current) return page;
      const existing = new Set(current.messages.map((one) => one.key));
      const added = page.messages.filter((one) => !existing.has(one.key));
      const merged = [...added, ...current.messages];
      return { ...page, messages: merged, live: current.live };
    };
    commitPager(mergeOlder);
    const loaded = pagerNow.current?.messages ?? page.messages;
    if (reloadUnconfirmedRef.current !== null && hasSavedUnconfirmedSend(loaded, reloadUnconfirmedRef.current)) {
      const pendingKey = reloadUnconfirmedPendingKeyRef.current;
      dropReloadUnconfirmed(true);
      if (pendingKey !== null) {
        setPending((list) => list.filter((one) => one.key !== pendingKey));
      }
    }
  }, [commitPager, dropReloadUnconfirmed, shopId, queueSave]);

  const older = useCallback((fromButton = false) => {
    const was = pagerNow.current;
    if (!shopId || !was || was.done || loadingOlder) return;
    const seq = openSeq.current;
    const since = beforeReadRef.current?.();
    const ending = endings.current;
    // Move focus to the scroller before disabling or removing the Show earlier messages button, leaving scroll loads alone.
    if (
      fromButton &&
      scroller.current &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement.closest('[data-testid="companion-earlier"]')
    ) {
      scroller.current.focus({ preventScroll: true });
    }
    setLoadingOlder(true);
    setOlderWhy(null);
    setOlderResetAt(undefined);
    void readOlder(api, shopId, was).then((read) => {
      if (!mounted.current || seq !== openSeq.current) return;
      if (!read.ok) {
        setLoadingOlder(false);
        setOlderWhy(read.why);
        setOlderResetAt(resolveResetAt(read.resetAt, read.retryAfter, nowRef.current));
        if (read.why === "signed_out" || read.why === "session_ended") {
          endSession(read.why);
        } else if (read.why === "owner_only") ownerOnly();
        return;
      }
      unconfirmedRecoveredRef.current = false;
      // Hidden, the scroller reports zero height, so no place can be taken from it, and the browser keeps its old scrollTop
      // across the toggle while the page would push the content down. The page waits and goes in when the thread shows.
      if (!visibleNow.current) {
        parked.current = { page: read.value, from: was, ending, ...(since === undefined ? {} : { since }) };
        return;
      }
      setLoadingOlder(false);
      putOlder(read.value, was, ending, since);
    });
  }, [api, shopId, loadingOlder, putOlder, endSession, ownerOnly]);

  // A page that arrived while the thread was hidden goes in now, with the reader's place taken just before it does.
  useEffect(() => {
    if (!visible || !parked.current) return;
    const { page, from, ending, since } = parked.current;
    parked.current = null;
    setLoadingOlder(false);
    putOlder(page, from, ending, since);
  }, [visible, putOlder]);

  /** Attempts to prepend an earlier unsent message before the composer's current draft in chronological order
   *  (`earlier + "\\n\\n" + draft`). Returns false without mutating composer state if files/quotes/paste-chips clash
   *  or if the joined message would exceed `COMPANION_MESSAGE_MAX`. */
  const tryPrependToComposer = useCallback(
    (
      item: { readonly text: string; readonly rawTyped: string; readonly file: Attachment | null; readonly quote: QuotedReply | null },
      clearGen?: number,
    ): boolean => {
      if (clearEpochRef.current !== mountClearEpoch) return true;
      if (clearGen !== undefined && clearGen !== clearEpochRef.current) return true;
      const incomingText = item.rawTyped !== "" ? item.rawTyped : item.quote !== null || item.file !== null ? "" : item.text;
      const currentText = draftTextRef.current;
      // Never overwrite an existing file, collapsed paste chips, or quote in the composer.
      if (item.file !== null && (fileRef.current !== null || pastedCountRef.current > 0)) return false;
      if (item.quote !== null && quoteRef.current !== null) return false;
      const joinedText =
        incomingText.trim() !== "" && currentText.trim() !== ""
          ? `${incomingText}\n\n${currentText}`
          : incomingText.trim() !== ""
            ? incomingText
            : currentText;
      const nextQuote = item.quote ?? quoteRef.current;
      const effectiveWire = nextQuote ? formatQuotedMessage(nextQuote.text, joinedText) : joinedText;
      if ([...effectiveWire].length > COMPANION_MESSAGE_MAX) return false;

      if (joinedText !== currentText) {
        draftTextRef.current = joinedText;
        setRestoreDraft({ seq: ++restoreSeq.current, text: joinedText, force: true });
      }
      if (item.file !== null) {
        fileRef.current = item.file;
        setFile(item.file);
      }
      if (item.quote !== null) {
        quoteRef.current = item.quote;
        setQuote(item.quote);
      }
      const hasAnyFile = item.file !== null || fileRef.current !== null || pastedCountRef.current > 0 || reattachNoteRef.current;
      const serializedPaused = serializePausedForStorage(pausedDraftsRef.current);
      const unconfirmed = activeUnconfirmed();
      if (
        clearEpochRef.current === mountClearEpoch &&
        draftScopeRef.current &&
        (joinedText !== "" || nextQuote || hasAnyFile || serializedPaused.length > 0 || unconfirmed !== null)
      ) {
        writeCompanionDraft(draftScopeRef.current, {
          text: joinedText,
          ...(nextQuote ? { quote: nextQuote.text } : {}),
          ...(hasAnyFile ? { hadFile: true as const } : {}),
          ...(serializedPaused.length > 0 ? { paused: serializedPaused } : {}),
          ...(unconfirmed ? { unconfirmed } : {}),
        });
      }
      return true;
    },
    [activeUnconfirmed, clearEpochRef, mountClearEpoch, serializePausedForStorage],
  );

  /** Preserves an unsent message by merging chronologically into the composer, or keeping it as a paused card
   *  (never auto-sent, with Edit and Remove) whenever merging would clash or exceed max length. */
  const preserveDraftOrPause = useCallback(
    (
      item: { readonly text: string; readonly rawTyped: string; readonly file: Attachment | null; readonly quote: QuotedReply | null },
      position: "prepend" | "append",
      clearGen?: number,
    ) => {
      if (clearGen !== undefined && clearGen !== clearEpochRef.current) return;
      const hasContent = item.rawTyped.trim() !== "" || item.text.trim() !== "" || item.file !== null || item.quote !== null;
      if (!hasContent) return;
      if (tryPrependToComposer(item, clearGen)) return;
      const next: PausedDraft = {
        id: ++nextPausedId.current,
        text: item.text,
        rawTyped: item.rawTyped,
        file: item.file,
        quote: item.quote,
      };
      const updated = position === "prepend" ? [next, ...pausedDraftsRef.current] : [...pausedDraftsRef.current, next];
      pausedDraftsRef.current = updated;
      setPausedDrafts(updated);
      syncDraft(draftTextRef.current, fileRef.current !== null || pastedCountRef.current > 0, reattachNoteRef.current);
    },
    [clearEpochRef, syncDraft, tryPrependToComposer],
  );

  /** Restores a queued follow-up back into the composer (or a paused card on clash/overflow) without ever auto-sending it. */
  const restoreQueuedToComposer = useCallback(
    (clearGen?: number) => {
      const queued = queuedFollowUpRef.current;
      if (!queued) return;
      queuedFollowUpRef.current = null;
      setQueuedFollowUp(null);
      preserveDraftOrPause(queued, "append", clearGen);
    },
    [preserveDraftOrPause],
  );
  restoreQueuedRef.current = restoreQueuedToComposer;

  // When a streaming turn drops unexpectedly (NOT user-initiated Stop), re-read the chat from the server
  // immediately, once more after 30s if still not saved, and on `online`/`visibilitychange`/`focus` —
  // ZERO "failed" banner over an answer that is actually saved on the server, and ZERO automatic second send.
  const checkDroppedTurn = useCallback(
    async (watch: DroppedWatch) => {
      if (
        watch.reconciling ||
        !mounted.current ||
        sessionEndedNow.current ||
        shopIdRef.current !== watch.shopId ||
        watch.clearGen !== clearEpochRef.current
      ) {
        return;
      }
      watch.reconciling = true;
      try {
        const res = await reconcileDroppedCompanion(api, watch.shopId, watch.text, watch.beforeKeys);
        if (
          !mounted.current ||
          sessionEndedNow.current ||
          shopIdRef.current !== watch.shopId ||
          watch.clearGen !== clearEpochRef.current ||
          droppedWatchRef.current?.key !== watch.key
        ) {
          return;
        }
        if (res.status === "ended") {
          clearDroppedWatch();
          setActiveTurn((cur) => (cur?.key === watch.key ? null : cur));
          endSession(res.why);
          return;
        }
        if (res.status === "landed") {
          unconfirmedRecoveredRef.current = false;
          clearDroppedWatch();
          setActiveTurn((cur) => (cur?.key === watch.key ? null : cur));
          setPending((list) => list.filter((one) => one.key !== watch.key));
          const ans = res.answer;
          setAnnounce(isGivenMessage(ans) ? s.companion.gaveTo(givenMemberName(ans.job.member)) : liveWordsRef.current.announceDone);
          if (watch.unconfirmed && reloadUnconfirmedRef.current === watch.unconfirmed) {
            dropReloadUnconfirmed(true);
          }
          clearOrSyncSettledDraft(pausedDraftsRef.current.length > 0 && reattachNoteRef.current);
          if (!sessionEndedNow.current && watch.ending === endings.current) {
            const gen = watch.since ?? 0;
            const map = new Map<string, { erasure: number; ending: number }>();
            for (const one of res.pager.messages) map.set(one.key, { erasure: gen, ending: watch.ending });
            msgErasure.current = map;
            queueSave(watch.shopId, watch.since);
          }
          commitPager(res.pager);
          return;
        }
        if (res.status === "not_yet") {
          unconfirmedRecoveredRef.current = false;
          // If the owner question itself already reached the server (even without a buddy reply), drop `unconfirmed` silently.
          if (watch.unconfirmed && hasSavedUnconfirmedSend(res.pager.messages, watch.unconfirmed)) {
            if (reloadUnconfirmedRef.current === watch.unconfirmed) dropReloadUnconfirmed(true);
          } else if (watch.timerFired && watch.unconfirmed && reloadUnconfirmedRef.current === watch.unconfirmed) {
            clearDroppedWatch();
            setActiveTurn((cur) => (cur?.key === watch.key ? null : cur));
            if (isUnconfirmedBoundaryBeyondPage(res.pager.messages, watch.unconfirmed, !res.pager.done)) {
              void runReloadUnconfirmedSecondRead(watch.shopId, openSeq.current, watch.clearGen, watch.unconfirmed);
              return;
            }
            // The 30s second read completed cleanly and the server still does not hold the question: restore safely (never auto-send).
            restoreUnconfirmedEntry(watch.unconfirmed);
            return;
          }
          // Server answered cleanly and the message is not saved yet: schedule ONE follow-up reconcile after 30s
          // (covering the server's 25s waitUntil save window) and keep listening for visibility/focus/online events.
          setActiveTurn((cur) => (cur?.key === watch.key ? { ...cur, checkingSaved: false } : cur));
          if (!watch.retriedOnce) {
            watch.retriedOnce = true;
            if (droppedRetryTimerRef.current !== null) clearTimeout(droppedRetryTimerRef.current);
            droppedRetryTimerRef.current = setTimeout(() => {
              droppedRetryTimerRef.current = null;
              const current = droppedWatchRef.current;
              if (current && current.key === watch.key) {
                current.timerFired = true;
                void checkDroppedTurn(current);
              }
            }, DROPPED_RECONCILE_DELAY_MS);
          }
        }
      } finally {
        watch.reconciling = false;
      }
    },
    [api, clearDroppedWatch, clearEpochRef, clearOrSyncSettledDraft, commitPager, dropReloadUnconfirmed, endSession, queueSave, restoreUnconfirmedEntry, runReloadUnconfirmedSecondRead, s.companion],
  );

  useEffect(() => {
    if (!droppedWatch) return;
    const trigger = () => {
      const current = droppedWatchRef.current;
      if (!current) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void checkDroppedTurn(current);
    };
    const onOnline = () => trigger();
    const onFocus = () => trigger();
    const onVisibility = () => {
      if (document.visibilityState === "visible") trigger();
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [droppedWatch, checkDroppedTurn]);

  /** User-initiated Stop (button or Escape at `"stream"` tier): calls `POST /v1/web/chat/stop` FIRST, then aborts the
   *  stream if `{ delivered: false }`, on error, or if no terminal `done` frame lands within ~400ms. */
  const stopActiveTurn = useCallback(() => {
    const ctrl = streamControlRef.current;
    const turn = activeTurnRef.current;
    if (!api.sendStream || !ctrl || !turn || ctrl.settled || ctrl.userStopped) return;
    ctrl.userStopped = true;
    setActiveTurn((cur) => (cur && cur.key === turn.key ? { ...cur, stopping: true } : cur));
    restoreQueuedToComposer();
    if (api.stopChatTurn && shopIdRef.current) {
      const stopShop = shopIdRef.current;
      ctrl.stopCleanup = coordinateStreamStop({
        stopRequest: () => api.stopChatTurn!(stopShop, ctrl.requestId),
        controller: ctrl.controller,
        isSettled: () => ctrl.settled,
        graceMs: STOP_GRACE_MS,
      });
    } else {
      ctrl.controller.abort();
    }
  }, [api, restoreQueuedToComposer]);

  const sendRef = useRef<
    (
      text: string,
      again?: Pending,
      useComposerFile?: boolean,
      pastedChips?: readonly PastedText[],
      options?: { regenerating?: boolean; explicitFile?: Attachment | null; explicitQuote?: QuotedReply | null; rawTypedOverride?: string; fromQueue?: boolean },
    ) => boolean
  >(() => false);

  const send = (
    text: string,
    again?: Pending,
    useComposerFile = true,
    pastedChips?: readonly PastedText[],
    options: { regenerating?: boolean; explicitFile?: Attachment | null; explicitQuote?: QuotedReply | null; rawTypedOverride?: string; fromQueue?: boolean } = {},
  ): boolean => {
    const was = pagerNow.current;
    // A retry waits for the connection as the composer does, so Try again cannot send while the box is locked
    // or after a deliberate sign-out has already invalidated this mount's clear epoch.
    if (!shopId || !was || !live || sessionEndedNow.current || clearEpochRef.current !== mountClearEpoch) return false;
    setQuoteNotice(null);
    setContinueNotice(null);

    const activeQuote = again ? null : options.explicitQuote !== undefined ? options.explicitQuote : useComposerFile ? quoteRef.current : null;
    const rawTyped = options.rawTypedOverride ?? text;

    // Resolve attached file / collapsed paste chips before validating length or queueing.
    let withFile: Attachment | null = again
      ? again.file
      : options.explicitFile !== undefined
        ? options.explicitFile
        : useComposerFile
          ? fileRef.current
          : null;
    let sendText = text;
    if (!again && useComposerFile && !withFile && pastedChips && pastedChips.length > 0) {
      if (pastedChips.length === 1) {
        withFile = { name: pastedChips[0]!.label, text: pastedChips[0]!.text };
        if (sendText.trim() === "") sendText = pastedChips[0]!.label;
      } else {
        const combined = pastedChips.map((chip) => `--- ${chip.label} ---\n${chip.text}`).join("\n\n");
        withFile = { name: pastedChips[0]!.label, text: combined };
        if (sendText.trim() === "") sendText = pastedChips.map((chip) => chip.label).join(", ");
      }
    }
    if (activeQuote) {
      sendText = formatQuotedMessage(activeQuote.text, sendText);
      if ([...sendText].length > COMPANION_MESSAGE_MAX) {
        setQuoteNotice(fill(liveWordsRef.current.quoteTooLong, { max: COMPANION_MESSAGE_MAX.toLocaleString(s.locale) }));
        return false;
      }
    }

    // Unlocked mid-turn drafting & safe 1-slot follow-up queue: if a turn is already active, enqueue at most 1 follow-up
    // instead of firing a 2nd concurrent POST.
    if (sendingNow.current !== null) {
      if (!useComposerFile || again || queuedFollowUpRef.current !== null) return false;
      const queued: QueuedFollowUp = {
        text: sendText,
        rawTyped,
        file: withFile,
        quote: activeQuote,
        ...(pastedChips && pastedChips.length > 0 ? { pastedChips } : {}),
      };
      queuedFollowUpRef.current = queued;
      setQueuedFollowUp(queued);
      draftTextRef.current = "";
      fileRef.current = null;
      pastedCountRef.current = 0;
      quoteRef.current = null;
      setFile(null);
      setPastedCount(0);
      setQuote(null);
      setAttachConflict(null);
      syncDraft("", false, pausedDraftsRef.current.length > 0 && reattachNoteRef.current);
      return true;
    }

    const token = Symbol("send");
    sendingNow.current = token;
    const seq = openSeq.current;
    const clearGen = clearEpochRef.current;
    const ending = endings.current;
    const since = beforeReadRef.current?.();
    if (since !== undefined && since > erasureFloor.current) erasureFloor.current = since;
    const key = again?.key ?? nextKey.current++;
    const requestId = generateRequestId();
    const regenerating = options.regenerating === true || Boolean(again);
    const sendCharId = again ? again.characterId : (characterId || undefined);
    const fromComposer = useComposerFile && !again;
    const turnQuote = again ? (again.quote ?? null) : activeQuote;
    const typedText = again
      ? (again.rawTyped ?? again.text)
      : options.rawTypedOverride !== undefined
        ? options.rawTypedOverride
        : fromComposer
          ? rawTyped
          : activeQuote
            ? text
            : sendText;
    const beforeKeys = new Set(was.messages.map((m) => m.key));

    // Clear any stale dropped-turn watch (and its pending 30s timer) when the person starts a fresh turn.
    clearDroppedWatch();

    const restored = restoredFromRef.current;
    const retryMatchesComposer =
      Boolean(again) &&
      restored !== null &&
      restored.key === again!.key &&
      draftTextRef.current === restored.text &&
      (quoteRef.current?.text ?? null) === restored.quoteText &&
      fileRef.current === null &&
      pastedCountRef.current === 0;
    if (fromComposer || (again && restored?.key === again.key)) {
      restoredFromRef.current = null;
    }

    // Track whether the composer's own reload reattach reminder was active (when no paused cards exist) so a definite
    // refusal or confirmed uncommitted Stop can restore it while mid-answer reload never leaves it dangling.
    const hadReattachBeforeSend =
      (fromComposer || retryMatchesComposer) && pausedDraftsRef.current.length === 0 && reattachNoteRef.current;

    // Record one "sent, not confirmed" entry in sessionStorage for user-authored sends (composer, Try again, queued)
    // so a mid-answer reload never puts an accepted question back in the box yet recovers words that never reached the server.
    const trackUnconfirmed = fromComposer || Boolean(again) || options.fromQueue === true;
    const unconfirmedHasFile = withFile !== null || hadReattachBeforeSend;
    if (trackUnconfirmed && (typedText !== "" || turnQuote !== null || unconfirmedHasFile)) {
      const knownIds = was.messages.slice(-COMPANION_DRAFT_MAX_KNOWN_IDS).map((m) => m.key);
      inFlightUnconfirmedRef.current = {
        key,
        entry: {
          text: typedText,
          ...(turnQuote ? { quote: turnQuote.text } : {}),
          ...(unconfirmedHasFile ? { hadFile: true as const } : {}),
          requestId,
          knownIds,
        },
      };
    }

    if (fromComposer) {
      // Clear staged composer state and active unsent text in sessionStorage before the network call
      // (preserving surviving paused[] drafts and the separate unconfirmed send entry).
      draftTextRef.current = "";
      fileRef.current = null;
      pastedCountRef.current = 0;
      quoteRef.current = null;
      setFile(null);
      setPastedCount(0);
      setQuote(null);
      setAttachConflict(null);
      if (hadReattachBeforeSend) {
        setReattachNote(false);
        reattachNoteRef.current = false;
      }
      clearOrSyncSettledDraft(pausedDraftsRef.current.length > 0 && reattachNoteRef.current);
    } else if (again && retryMatchesComposer) {
      // Empty unchanged restored composer & quote chip AT ONCE when Try again starts and move the retried question into
      // the separate unconfirmed entry so it cannot be queued or double-sent on reload.
      draftTextRef.current = "";
      quoteRef.current = null;
      setQuote(null);
      setRestoreDraft({ seq: ++restoreSeq.current, text: "", force: true });
      if (hadReattachBeforeSend) {
        setReattachNote(false);
        reattachNoteRef.current = false;
      }
      clearOrSyncSettledDraft(pausedDraftsRef.current.length > 0 && reattachNoteRef.current);
    } else if (trackUnconfirmed) {
      syncDraft(draftTextRef.current, fileRef.current !== null || pastedCountRef.current > 0, reattachNoteRef.current);
    }

    atEnd.current = true;
    // Strict 2-event ARIA live region: Event 1 (start of turn).
    setAnnounce(regenerating ? liveWordsRef.current.announceRetrying : liveWordsRef.current.announceStart);

    // If retrying a failed item, remove it from failed pending while this active turn runs so there are no duplicate bubbles.
    if (again) {
      setPending((list) => list.filter((one) => one.key !== key));
    }

    const controller = new AbortController();
    let streamedRaw = "";
    const coalescer = createStreamCoalescer((buffered) => {
      if (!mounted.current || streamControlRef.current?.key !== key) return;
      setActiveTurn((cur) =>
        cur && cur.key === key
          ? {
              ...cur,
              phase: buffered.length > 0 ? "streaming" : cur.phase,
              streamText: buffered,
            }
          : cur,
      );
    });
    const ctrl: StreamControl = {
      key,
      requestId,
      controller,
      coalescer,
      userStopped: false,
      settled: false,
      stopCleanup: null,
    };
    streamControlRef.current = ctrl;

    setActiveTurn({
      key,
      requestId,
      text: sendText,
      rawTyped: typedText,
      file: withFile,
      quote: turnQuote,
      ...(sendCharId ? { characterId: sendCharId } : {}),
      phase: "sending",
      regenerating,
      stopping: false,
      seenAt: null,
      model: null,
      streamText: "",
      committed: false,
      why: null,
      retryable: false,
      checkingSaved: false,
      beforeKeys,
    });

    const mergeIntoPager = (
      fresh: Pager,
      ended: CompanionRefusal | undefined,
      stale: boolean,
    ) => {
      const erasureValid = !beforeReadRef.current || since === undefined || beforeReadRef.current() === since;
      if (ended || ending !== endings.current || (stale && !erasureValid)) {
        if (ended) sessionEndedNow.current = true;
      } else {
        const gen = since ?? 0;
        const currentNow = pagerNow.current;
        const newest = currentNow?.messages.at(-1);
        const replacing = !currentNow || !newest || !fresh.messages.some((one) => one.key === newest.key);
        if (replacing) {
          const map = new Map<string, { erasure: number; ending: number }>();
          for (const one of fresh.messages) map.set(one.key, { erasure: gen, ending });
          msgErasure.current = map;
        } else {
          const held = new Set(currentNow.messages.map((one) => one.key));
          for (const one of fresh.messages) {
            if (!held.has(one.key)) msgErasure.current.set(one.key, { erasure: gen, ending });
          }
        }
        queueSave(shopId, since);
      }
      const mergePager = (current: Pager | null): Pager => {
        if (!current) return fresh;
        const newest = current.messages.at(-1);
        if (!newest || !fresh.messages.some((one) => one.key === newest.key)) return fresh;
        const held = new Set(current.messages.map((one) => one.key));
        const added = fresh.messages.filter((one) => !held.has(one.key));
        const merged = [...current.messages, ...added];
        return { ...current, messages: merged, live: fresh.live };
      };
      // Update pagerNow synchronously so a same-tick auto-dispatched follow-up sees this exchange's committed keys.
      commitPager(mergePager);
    };

    const dispatchQueuedIfClean = () => {
      const queued = queuedFollowUpRef.current;
      if (!queued) return;
      if (!mounted.current || shopIdRef.current !== shopId || !liveRef.current || sessionEndedNow.current) {
        restoreQueuedToComposer(clearGen);
        return;
      }
      queuedFollowUpRef.current = null;
      setQueuedFollowUp(null);
      // Dispatch on the next microtask after `sendingNow.current` has been cleared.
      queueMicrotask(() => {
        if (
          !mounted.current ||
          shopIdRef.current !== shopId ||
          !liveRef.current ||
          sessionEndedNow.current ||
          clearGen !== clearEpochRef.current
        ) {
          queuedFollowUpRef.current = queued;
          setQueuedFollowUp(queued);
          restoreQueuedToComposer(clearGen);
          return;
        }
        const dispatchText =
          queued.rawTyped !== ""
            ? queued.rawTyped
            : queued.quote !== null
              ? ""
              : queued.file
                ? queued.file.name
                : queued.text;
        sendRef.current(dispatchText, undefined, false, queued.pastedChips, {
          explicitFile: queued.file,
          explicitQuote: queued.quote,
          rawTypedOverride: queued.rawTyped,
          fromQueue: true,
        });
      });
    };

    void sendToCompanionStream(api, shopId, sendText, was, {
      ...(withFile ? { file: withFile } : {}),
      ...(sendCharId ? { characterId: sendCharId } : {}),
      requestId,
      signal: controller.signal,
      onStart: (frame) => {
        if (!mounted.current || clearGen !== clearEpochRef.current || streamControlRef.current?.key !== key) return;
        if (REQUEST_ID_RE.test(frame.requestId)) {
          ctrl.requestId = frame.requestId;
        }
        const parsedSeen = Date.parse(frame.seenAt);
        const seenAt = Number.isNaN(parsedSeen) ? null : parsedSeen;
        const safeModel = sanitizeModelName(frame.model);
        setActiveTurn((cur) =>
          cur && cur.key === key
            ? {
                ...cur,
                requestId: ctrl.requestId,
                phase: cur.phase === "streaming" ? "streaming" : "thinking",
                seenAt,
                model: safeModel ?? cur.model,
              }
            : cur,
        );
      },
      onDelta: (deltaText) => {
        if (!mounted.current || clearGen !== clearEpochRef.current || streamControlRef.current?.key !== key || !deltaText) return;
        streamedRaw += deltaText;
        coalescer.push(streamedRaw);
      },
    })
      .then((read) => {
        ctrl.settled = true;
        ctrl.stopCleanup?.();
        ctrl.stopCleanup = null;
        coalescer.flushNow();
        if (streamControlRef.current?.key === key) streamControlRef.current = null;
        if (!mounted.current || clearGen !== clearEpochRef.current) return;
        const stale = seq !== openSeq.current;
        const ownUnconfirmed = inFlightUnconfirmedRef.current?.key === key ? inFlightUnconfirmedRef.current.entry : null;
        let clearedInFlightUnconfirmed = false;
        if (inFlightUnconfirmedRef.current?.key === key) {
          inFlightUnconfirmedRef.current = null;
          clearedInFlightUnconfirmed = true;
        }
        const syncSettledStorage = (keepReattachIfIdle: boolean) => {
          const idle =
            draftTextRef.current === "" &&
            fileRef.current === null &&
            pastedCountRef.current === 0 &&
            queuedFollowUpRef.current === null;
          if (idle) {
            clearOrSyncSettledDraft(keepReattachIfIdle);
          } else if (clearedInFlightUnconfirmed && clearEpochRef.current === mountClearEpoch) {
            syncDraft(draftTextRef.current, fileRef.current !== null || pastedCountRef.current > 0, reattachNoteRef.current);
          }
        };

        const enterUnknownReconcile = () => {
          // Keep `unconfirmed` in sessionStorage across unknown/dropped/aborted-0-delta outcomes until server
          // reconciliation confirms receipt, explicit sign-out/ownerOnly wipes it, or the 30s absence re-check restores it.
          const promotedUnconfirmed =
            ownUnconfirmed !== null &&
            clearGen === clearEpochRef.current &&
            clearEpochRef.current === mountClearEpoch
              ? ownUnconfirmed
              : null;
          if (promotedUnconfirmed) {
            clearReloadUnconfirmedTimer();
            setReloadUnconfirmedOfflineRetry(false);
            reloadUnconfirmedPendingKeyRef.current = null;
            reloadUnconfirmedRef.current = promotedUnconfirmed;
          }
          restoreQueuedToComposer(clearGen);
          syncSettledStorage(pausedDraftsRef.current.length > 0 && reattachNoteRef.current);
          if (sessionEndedNow.current) {
            setActiveTurn((cur) => (cur?.key === key ? null : cur));
            return;
          }
          const watch: DroppedWatch = {
            key,
            shopId,
            text: sendText,
            file: withFile,
            ...(sendCharId ? { characterId: sendCharId } : {}),
            partialText: streamedRaw,
            partialModel: activeTurnRef.current?.model ?? null,
            beforeKeys,
            ...(since === undefined ? {} : { since }),
            ending,
            clearGen,
            unconfirmed: promotedUnconfirmed,
            reconciling: false,
            retriedOnce: false,
            timerFired: false,
          };
          droppedWatchRef.current = watch;
          setDroppedWatch(watch);
          setActiveTurn((cur) =>
            cur && cur.key === key
              ? {
                  ...cur,
                  phase: "failed",
                  stopping: false,
                  streamText: streamedRaw,
                  why: "offline",
                  retryable: false,
                  checkingSaved: true,
                }
              : cur,
          );
          void checkDroppedTurn(watch);
        };

        // Case 1: Server-side unknown/dropped stream (including post-Stop commit failure `chat_unavailable`) -> reload
        // chat from server, never show a "failed" banner over a saved answer, never auto-restore or auto-send twice.
        if (!read.ok && read.dropped) {
          enterUnknownReconcile();
          return;
        }

        // Case 2: User-initiated Stop aborted stream before a `done` frame arrived (cross-isolate fallback).
        if (!read.ok && ctrl.userStopped && (read.aborted || read.why === "offline")) {
          setAnnounce(liveWordsRef.current.announceStopped);
          const hasPartial = streamedRaw.trim() !== "";
          if (!hasPartial) {
            // Aborted Stop with 0 received deltas does NOT prove nothing was written (masker buffering or cross-isolate
            // Stop): never auto-restore to composer; keep outgoing words visible and reconcile with the server.
            enterUnknownReconcile();
            return;
          }
          restoreQueuedToComposer(clearGen);
          syncSettledStorage(pausedDraftsRef.current.length > 0 && reattachNoteRef.current);
          setActiveTurn((cur) =>
            cur && cur.key === key
              ? {
                  ...cur,
                  phase: "stopped",
                  stopping: false,
                  streamText: streamedRaw,
                  committed: false,
                  retryable: true,
                }
              : cur,
          );
          return;
        }

        // Case 3: Refusal or error without commit.
        if (!read.ok) {
          restoreQueuedToComposer(clearGen);
          setAnnounce(liveWordsRef.current.announceFailed);
          const resetAt = resolveResetAt(read.resetAt, read.retryAfter, nowRef.current);
          const partialModel = activeTurnRef.current?.model ?? null;
          setActiveTurn((cur) => (cur?.key === key ? null : cur));
          setPending((list) => [
            ...list.filter((one) => one.key !== key),
            {
              key,
              text: sendText,
              rawTyped: typedText,
              quote: turnQuote,
              file: withFile,
              ...(sendCharId ? { characterId: sendCharId } : {}),
              state: "failed",
              why: read.why,
              ...(resetAt !== undefined ? { resetAt } : {}),
              ...(streamedRaw.trim() !== "" ? { partialText: streamedRaw, partialModel } : {}),
            },
          ]);
          if (read.why === "offline") {
            // Unconfirmed sends may already have committed on the server: never refill the send box prematurely,
            // yet keep `unconfirmed` in sessionStorage and reconcile after 30s so a send that never arrived is never lost.
            if (
              ownUnconfirmed !== null &&
              !stale &&
              clearGen === clearEpochRef.current &&
              clearEpochRef.current === mountClearEpoch
            ) {
              clearReloadUnconfirmedTimer();
              setReloadUnconfirmedOfflineRetry(false);
              reloadUnconfirmedRef.current = ownUnconfirmed;
              reloadUnconfirmedPendingKeyRef.current = key;
              if (!sessionEndedNow.current) {
                reloadUnconfirmedTimerRef.current = setTimeout(() => {
                  reloadUnconfirmedTimerRef.current = null;
                  void runReloadUnconfirmedSecondRead(shopId, seq, clearGen, ownUnconfirmed);
                }, DROPPED_RECONCILE_DELAY_MS);
              }
            }
            syncSettledStorage(pausedDraftsRef.current.length > 0 && reattachNoteRef.current);
          } else if (clearGen === clearEpochRef.current && clearEpochRef.current === mountClearEpoch) {
            // Definite refusal: restore typed draft text and quote into the composer when the person has not started typing or staging
            // something else, and keep the draft (plus any paused items and quote) in tab-scoped sessionStorage (never file bytes).
            // Skip if a deliberate sign-out clear epoch fired while this send was in flight so wiped drafts never resurrect.
            const hasAnyFile =
              withFile !== null ||
              hadReattachBeforeSend ||
              fileRef.current !== null ||
              pastedCountRef.current > 0 ||
              reattachNoteRef.current;
            const serializedPaused = serializePausedForStorage(pausedDraftsRef.current);
            const remainingUnconfirmed = activeUnconfirmed();
            const composerIdle =
              draftTextRef.current === "" &&
              quoteRef.current === null &&
              fileRef.current === null &&
              pastedCountRef.current === 0;
            if ((fromComposer || Boolean(again)) && composerIdle) {
              if (typedText !== "") {
                draftTextRef.current = typedText;
                setRestoreDraft({ seq: ++restoreSeq.current, text: typedText });
              }
              if (turnQuote) {
                quoteRef.current = turnQuote;
                setQuote(turnQuote);
              }
              if (hadReattachBeforeSend && withFile === null) {
                setReattachNote(true);
                reattachNoteRef.current = true;
              }
              if (typedText !== "" || turnQuote !== null) {
                restoredFromRef.current = { key, text: typedText, quoteText: turnQuote?.text ?? null, hadFile: hasAnyFile };
              }
              if (draftScopeRef.current) {
                writeCompanionDraft(draftScopeRef.current, {
                  text: typedText,
                  ...(turnQuote ? { quote: turnQuote.text } : {}),
                  ...(hasAnyFile ? { hadFile: true as const } : {}),
                  ...(serializedPaused.length > 0 ? { paused: serializedPaused } : {}),
                  ...(remainingUnconfirmed ? { unconfirmed: remainingUnconfirmed } : {}),
                });
              }
            } else if (draftScopeRef.current && composerIdle) {
              writeCompanionDraft(draftScopeRef.current, {
                text: typedText,
                ...(turnQuote ? { quote: turnQuote.text } : {}),
                ...(hasAnyFile ? { hadFile: true as const } : {}),
                ...(serializedPaused.length > 0 ? { paused: serializedPaused } : {}),
                ...(remainingUnconfirmed ? { unconfirmed: remainingUnconfirmed } : {}),
              });
            } else if (clearedInFlightUnconfirmed) {
              syncDraft(draftTextRef.current, fileRef.current !== null || pastedCountRef.current > 0, reattachNoteRef.current);
            }
          }
          if (stale) return;
          if (read.why === "switched_off") {
            refusals.current += 1;
            setSwitch(false);
          }
          if (read.why === "signed_out" || read.why === "session_ended") {
            endSession(read.why);
          } else if (read.why === "owner_only") {
            ownerOnly();
          }
          return;
        }

        // Case 4: Server answered cleanly (`done`, `stopped`, `cut`, `stream_timeout`, or committed `error`).
        const { answer, outcome, committed, ended, ...fresh } = read.value;
        setPending((list) => list.filter((one) => one.key !== key));

        // Stopped at 0 streamed chars (`committed: false`, `outcome: "stopped"`): nothing stored on server, preserve draft chronologically.
        if (!committed && outcome === "stopped") {
          restoreQueuedToComposer(clearGen);
          setActiveTurn((cur) => (cur?.key === key ? null : cur));
          setAnnounce(liveWordsRef.current.announceStopped);
          if (hadReattachBeforeSend && withFile === null && clearGen === clearEpochRef.current && clearEpochRef.current === mountClearEpoch) {
            setReattachNote(true);
            reattachNoteRef.current = true;
          }
          preserveDraftOrPause(
            { text: sendText, rawTyped: typedText, file: withFile, quote: turnQuote },
            "prepend",
            clearGen,
          );
          return;
        }

        // Clear persisted draft once confirmed committed, unless the person has already begun composing a new message
        // or still has paused drafts/mid-turn quote (in which case re-sync remaining paused[]/quote without unconfirmed).
        if (reloadUnconfirmedRef.current !== null && hasSavedUnconfirmedSend(fresh.messages, reloadUnconfirmedRef.current)) {
          const pendingKey = reloadUnconfirmedPendingKeyRef.current;
          dropReloadUnconfirmed(false);
          if (pendingKey !== null) {
            setPending((list) => list.filter((one) => one.key !== pendingKey));
          }
          clearedInFlightUnconfirmed = true;
        }
        syncSettledStorage(pausedDraftsRef.current.length > 0 && reattachNoteRef.current);

        // Drop only if a different workspace is now active.
        if (shopIdRef.current !== shopId) return;

        // Always replace streamed words with the exact saved `answer` from the server via `mergeIntoPager`.
        mergeIntoPager(fresh, ended, stale);

        if (outcome === "stopped" || outcome === "stream_timeout" || outcome === "cut" || outcome === "error") {
          const endOutcome = outcome;
          restoreQueuedToComposer(clearGen);
          setAnnounce(endOutcome === "stopped" ? liveWordsRef.current.announceStopped : liveWordsRef.current.announceFailed);
          setActiveTurn((cur) =>
            cur && cur.key === key
              ? {
                  ...cur,
                  phase: "stopped",
                  endOutcome,
                  stopping: false,
                  committed: true,
                  streamText: answer?.text ?? streamedRaw,
                  retryable: true,
                }
              : cur,
          );
          if (ended) endSession(ended === "signed_out" ? "signed_out" : "session_ended");
          return;
        }

        // Clean completion (`outcome === "done"`): clear activeTurn, emit Event 2 ARIA end announcement, and dispatch queued follow-up if any.
        setActiveTurn((cur) => (cur?.key === key ? null : cur));
        if (answer) {
          setAnnounce(isGivenMessage(answer) ? s.companion.gaveTo(givenMemberName(answer.job.member)) : liveWordsRef.current.announceDone);
        } else {
          setAnnounce(liveWordsRef.current.announceDone);
        }
        if (ended) {
          restoreQueuedToComposer(clearGen);
          endSession(ended === "signed_out" ? "signed_out" : "session_ended");
        } else if (outcome === "done") {
          if (sendingNow.current === token) sendingNow.current = null;
          dispatchQueuedIfClean();
        } else {
          restoreQueuedToComposer(clearGen);
        }
      })
      .finally(() => {
        if (sendingNow.current === token) sendingNow.current = null;
      });

    return true;
  };
  sendRef.current = send;

  const isTurnActive = activeTurn !== null && (activeTurn.phase === "sending" || activeTurn.phase === "thinking" || activeTurn.phase === "streaming");
  const canStopTurn = Boolean(api.sendStream);
  const sending = isTurnActive;

  // Layered Escape ("stream" tier, lowest priority: only stops an active reply when this thread is visible on screen
  // and after overlays & composer layers unwind; never closes, approves, or declines an open AskCard).
  useEscape(visible && continueNotice !== null, () => setContinueNotice(null), "composer");
  useEscape(visible && canStopTurn && isTurnActive && !activeTurn.stopping, stopActiveTurn, "stream");

  const attachQuote = useCallback(
    (next: QuotedReply) => {
      quoteRef.current = next;
      setQuote(next);
      setQuoteNotice(null);
      syncDraft(draftTextRef.current, fileRef.current !== null || pastedCountRef.current > 0, reattachNoteRef.current);
      composerInput.current?.focus();
    },
    [syncDraft],
  );

  const { floating: floatingQuote, applyFloating: applyFloatingQuote, clearFloating: clearFloatingQuote } = useSelectionQuote(
    scroller,
    Boolean(shop && pager && !sessionOver),
    attachQuote,
  );

  // Explicit user-initiated Continue after Stop: reconciles once if the stopped partial was aborted before a `done` receipt,
  // guarded against concurrent clicks or a fresh composer send while reconciling, then sends the localized continuation prompt.
  const continueAfterStop = useCallback(async () => {
    const turn = activeTurnRef.current;
    if (
      continuingRef.current !== null ||
      !turn ||
      turn.phase !== "stopped" ||
      !shopId ||
      !live ||
      sessionEndedNow.current ||
      sendingNow.current !== null
    ) {
      return;
    }
    const turnKey = turn.key;
    const seq = openSeq.current;
    const clearGen = clearEpochRef.current;
    const token = Symbol("companion-continue");
    const since = beforeReadRef.current?.();
    if (since !== undefined && since > erasureFloor.current) erasureFloor.current = since;
    const ending = endings.current;
    setContinueNotice(null);
    composerInput.current?.focus();
    continuingRef.current = token;
    setContinuing(true);
    try {
      if (!turn.committed) {
        const refreshed = await openCompanion(api, shopId, COMPANION_PAGE);
        if (
          !mounted.current ||
          shopIdRef.current !== shopId ||
          seq !== openSeq.current ||
          clearGen !== clearEpochRef.current ||
          continuingRef.current !== token ||
          activeTurnRef.current?.key !== turnKey ||
          sendingNow.current !== null ||
          sessionEndedNow.current ||
          !liveRef.current
        ) {
          return;
        }
        if (!refreshed.ok) {
          if (refreshed.why === "signed_out" || refreshed.why === "session_ended") {
            endSession(refreshed.why);
          } else if (refreshed.why === "owner_only") {
            ownerOnly();
          } else {
            const note =
              refreshed.why === "offline"
                ? liveWordsRef.current.continueOffline
                : liveWordsRef.current.continueStillSaving;
            setContinueNotice(note);
            setAnnounce(note);
          }
          return;
        }
        if (!sessionEndedNow.current && ending === endings.current) {
          const gen = since ?? 0;
          const map = new Map<string, { erasure: number; ending: number }>();
          for (const one of refreshed.value.messages) map.set(one.key, { erasure: gen, ending });
          msgErasure.current = map;
          queueSave(shopId, since);
        }
        commitPager(refreshed.value);
        // Only clear the local partial and send `continuePrompt` once the refreshed history actually contains
        // the stopped exchange after `turn.beforeKeys`; otherwise surface a concise notice and keep actions intact.
        if (findSavedCompanionAnswer(refreshed.value.messages, turn.text, turn.beforeKeys) === null) {
          setContinueNotice(liveWordsRef.current.continueStillSaving);
          setAnnounce(liveWordsRef.current.continueStillSaving);
          return;
        }
      }
      if (
        !mounted.current ||
        shopIdRef.current !== shopId ||
        clearGen !== clearEpochRef.current ||
        continuingRef.current !== token ||
        activeTurnRef.current?.key !== turnKey ||
        sendingNow.current !== null ||
        sessionEndedNow.current ||
        !liveRef.current
      ) {
        return;
      }
      setActiveTurn(null);
      sendRef.current(liveWordsRef.current.continuePrompt, undefined, false);
    } finally {
      if (continuingRef.current === token) {
        continuingRef.current = null;
        if (mounted.current) setContinuing(false);
      }
    }
  }, [api, commitPager, live, shopId, clearEpochRef, endSession, ownerOnly, queueSave]);

  // Explicit Try again after Stop (shows honestly what the server stores on reload, with `regenerating: true`).
  const tryAgainAfterStop = useCallback(() => {
    const turn = activeTurnRef.current;
    if (continuingRef.current !== null || !turn || turn.phase !== "stopped" || !shopId || !live || sessionEndedNow.current || sendingNow.current !== null) return;
    setContinueNotice(null);
    composerInput.current?.focus();
    setActiveTurn(null);
    const retryText =
      turn.rawTyped !== ""
        ? turn.rawTyped
        : turn.quote !== null
          ? ""
          : turn.file
            ? turn.file.name
            : turn.text;
    sendRef.current(retryText, undefined, false, undefined, {
      regenerating: true,
      explicitFile: turn.file,
      explicitQuote: turn.quote,
      rawTypedOverride: turn.rawTyped,
    });
  }, [live, shopId]);

  const editQueuedFollowUp = useCallback(() => {
    const queued = queuedFollowUpRef.current;
    if (!queued) return;
    setContinueNotice(null);
    queuedFollowUpRef.current = null;
    setQueuedFollowUp(null);
    // Merge chronologically before current composer draft, or move to a paused card if files/quotes/paste-chips clash or overflow.
    preserveDraftOrPause(queued, "append");
    composerInput.current?.focus();
  }, [preserveDraftOrPause]);

  const removeQueuedFollowUp = useCallback(() => {
    setContinueNotice(null);
    queuedFollowUpRef.current = null;
    setQueuedFollowUp(null);
    composerInput.current?.focus();
  }, []);

  const editPausedDraft = useCallback(
    (id: number) => {
      const idx = pausedDraftsRef.current.findIndex((p) => p.id === id);
      if (idx < 0) return;
      setContinueNotice(null);
      const target = pausedDraftsRef.current[idx]!;
      if (tryPrependToComposer(target)) {
        const next = pausedDraftsRef.current.filter((p) => p.id !== id);
        pausedDraftsRef.current = next;
        setPausedDrafts(next);
        setQuoteNotice(null);
        syncDraft(draftTextRef.current, fileRef.current !== null || pastedCountRef.current > 0, reattachNoteRef.current);
        composerInput.current?.focus();
        return;
      }
      // If the composer holds collapsed pasted chips that cannot be moved into a paused card without losing chip state,
      // keep the paused card intact and surface a clear status hint instead of doing nothing silently.
      if (pastedCountRef.current > 0) {
        setQuoteNotice(liveWordsRef.current.pausedSwapHint);
        composerInput.current?.focus();
        return;
      }
      // Clean swap: move the current composer draft (text, file, quote) into the paused slot and load `target` into composer.
      const curText = draftTextRef.current;
      const curFile = fileRef.current;
      const curQuote = quoteRef.current;
      const curHasContent = curText.trim() !== "" || curFile !== null || curQuote !== null;
      const next = [...pausedDraftsRef.current];
      if (curHasContent) {
        next.splice(idx, 1, {
          id: ++nextPausedId.current,
          text: curQuote ? formatQuotedMessage(curQuote.text, curText) : curText,
          rawTyped: curText,
          file: curFile,
          quote: curQuote,
        });
      } else {
        next.splice(idx, 1);
      }
      pausedDraftsRef.current = next;
      setPausedDrafts(next);
      const targetText = target.rawTyped !== "" ? target.rawTyped : target.quote !== null || target.file !== null ? "" : target.text;
      draftTextRef.current = targetText;
      setRestoreDraft({ seq: ++restoreSeq.current, text: targetText, force: true });
      fileRef.current = target.file;
      setFile(target.file);
      quoteRef.current = target.quote;
      setQuote(target.quote);
      setQuoteNotice(null);
      syncDraft(targetText, target.file !== null, reattachNoteRef.current);
      composerInput.current?.focus();
    },
    [syncDraft, tryPrependToComposer],
  );

  const removePausedDraft = useCallback(
    (id: number) => {
      setContinueNotice(null);
      const next = pausedDraftsRef.current.filter((p) => p.id !== id);
      pausedDraftsRef.current = next;
      setPausedDrafts(next);
      syncDraft(draftTextRef.current, fileRef.current !== null || pastedCountRef.current > 0, reattachNoteRef.current);
      composerInput.current?.focus();
    },
    [syncDraft],
  );

  // A summary is the owned workspace's, and drawn only within its conversation once that has been read.
  const items = timelineOf(pager?.messages ?? [], needs, answered, pager?.done ?? false, shop && pager ? briefs : []);
  const lastKey = `${items.at(-1)?.key ?? ""}/${pending.map((one) => `${one.key}${one.state}`).join(",")}/${activeTurn ? `${activeTurn.key}:${activeTurn.phase}:${activeTurn.streamText.length}:${activeTurn.committed}` : ""}`;

  // Earlier messages keep the reader where they were; anything new at the end follows them if they were at the end.
  useLayoutEffect(() => {
    const el = scroller.current;
    // Hidden, the scroller has no box and a scrollTop set now would be lost; the effect runs again when it shows.
    if (!el || !visible) return;
    if (returnTo && returnTo.seq !== lastReturnSeq.current) {
      lastReturnSeq.current = returnTo.seq;
      const saved = savedReturn.current;
      savedReturn.current = null;
      if (saved && saved.messageKey === returnTo.messageKey) {
        el.scrollTop = saved.scrollTop;
        atEnd.current = el.scrollTop + el.clientHeight >= el.scrollHeight - AT_END_SLACK_PX;
      }
      const targetBtn = [...el.querySelectorAll<HTMLElement>('[data-testid="mobile-signed-reply-link"]')].find(
        (node) => node.getAttribute("data-message-key") === returnTo.messageKey,
      );
      if (targetBtn) {
        targetBtn.focus();
      } else {
        const msgEl = [...el.querySelectorAll<HTMLElement>("[data-message]")].find(
          (node) => node.getAttribute("data-message") === returnTo.messageKey,
        );
        msgEl?.scrollIntoView?.({ block: "center" });
      }
      return;
    }
    if (anchor.current) {
      el.scrollTop = anchor.current.top + (el.scrollHeight - anchor.current.height);
      anchor.current = null;
      return;
    }
    if (atEnd.current) {
      el.scrollTop = el.scrollHeight;
      if (typeof el.scrollTo === "function") el.scrollTo({ top: el.scrollHeight });
    }
  }, [pager?.messages.length, lastKey, items.length, visible, returnTo]);

  const syncScrollState = useCallback((el: HTMLDivElement) => {
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    atEnd.current = dist <= AT_END_SLACK_PX;
    setShowJump(dist > 160);
  }, []);

  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (atEnd.current) {
        el.scrollTop = el.scrollHeight;
        setShowJump(false);
      } else {
        syncScrollState(el);
      }
    });
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [shopId, visible, syncScrollState]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    clearFloatingQuote();
    syncScrollState(el);
    if (el.scrollTop < OLDER_TRIGGER_PX && olderWhy === null) older();
  };

  const jumpToBottom = () => {
    const el = scroller.current;
    if (!el) return;
    atEnd.current = true;
    setShowJump(false);
    el.scrollTop = el.scrollHeight;
    if (typeof el.scrollTo === "function") el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  // Voice mode on this conversation (Call, item 346b). It reads only what is shown: a request that waits for this person's
  // own decision (a card with buttons here, not yet answered) stops it listening and reading at once, and what it says goes
  // through `send`, the one road, with its receipts. A request only someone else may decide (a helper's, waiting for the
  // owner) has no buttons for this person, so it is not theirs to be told "there is something to approve" about.
  // Whether Call may run, kept in a ref as well so the send boundary reads the latest value: voice mode stops in a passive
  // effect, so a final result can arrive after readiness was lost and before that stop.
  const ready = !!shop && !!pager && !!canSend && live && readInFull(needs);
  const readyNow = useRef(ready);
  readyNow.current = ready;
  const callOnNow = useRef(call?.on ?? false);
  callOnNow.current = call?.on ?? false;
  const asking = items.some((item) => "ask" in item && !item.settled && !item.gone && !outcomeSettles(answeredFor(answered, item.ask)?.outcome) && mayAnswer(item.ask));
  const voice = useCall(
    call,
    {
      // Live turn state for voice mode: an active stream or send keeps Call waiting until Manut finishes.
      running: activeTurn?.phase === "streaming",
      sending: isTurnActive || pending.some((one) => one.state === "sending"),
      asking,
      answers: (pager?.messages ?? [])
        .filter((one) => one.from !== "owner")
        .map((one) => ({ id: one.key, text: isGivenMessage(one) ? s.companion.gaveTo(givenMemberName(one.job.member)) : one.text })),
      // Policy: what is heard after Chat hides is dropped. Hiding turns Call off in the same render but voice mode stops only
      // in a passive effect, so a final result can arrive between the two; it must not post from a view nobody is looking at.
      // Spoken Call turns never silently pick up a file staged in the text composer.
      send: (text) => {
        if (visibleNow.current && callOnNow.current && readyNow.current) send(text, undefined, false);
      },
      max: COMPANION_MESSAGE_MAX,
    },
    // Only after a complete read of the approvals: until it answers, or while a workspace's listing failed, an ask that
    // already waits would not show, and Call would send what was heard as an ordinary message.
    ready,
  );

  const when = (ms: number) => whenText(s, new Date(ms).toISOString(), now);
  const { plus, sheet } = useAttach({
    words: w.attach,
    disabled: !live || sessionOver || queuedFollowUp !== null,
    held: file !== null || pastedCount > 0,
    onAttach: (next) => {
      if (pastedCountRef.current > 0) {
        setAttachConflict(safetyWords.pasteWithFile);
        return;
      }
      setAttachConflict(null);
      fileRef.current = next;
      setFile(next);
      setReattachNote(false);
      reattachNoteRef.current = false;
      if (restoredFromRef.current?.hadFile) {
        restoredFromRef.current = { ...restoredFromRef.current, hadFile: false };
      }
      // Record only that a file was attached (boolean flag), never its bytes, text, or filename.
      syncDraft(draftTextRef.current, true, false);
    },
    onAfterAttach: () => composerInput.current?.focus(),
    onCloseFocus: () => composerInput.current?.focus(),
  });
  // Seen is shown once, under the person's newest message, and only when the server says it let that message through to the
  // model (`seenAt`, item 343). A message without one shows nothing: Seen is never assumed, and never on a timer.
  const newestMine = (pager?.messages ?? []).findLast((one) => one.from === "owner") ?? null;
  const seenKey = newestMine?.seenAt !== undefined ? newestMine.key : null;

  let lead: ReactNode = null;
  if (!shop) lead = <p className="hint pf-flat" data-testid="companion-no-owned">{w.noOwned}</p>;
  else if (problem) lead = (
    <div className="banner warn" role="status" data-testid="companion-problem">
      <span className="grow">{refusalLine(s, safetyWords, problem, problemResetAt, now)}</span>
      {!finalCompanionRefusal(problem) && (
        <button
          type="button"
          className="btn"
          style={TOUCH}
          onClick={() => {
            openingRecovered.current = false;
            setAttempt((n) => n + 1);
          }}
          data-testid="companion-retry"
        >
          {w.tryAgain}
        </button>
      )}
    </div>
  );
  else if (!pager) lead = <Loading label={w.loading} />;

  return (
    <>
      <div ref={scroller} className="pf-scroll pc-scroll" tabIndex={-1} onScroll={onScroll} data-testid="companion-scroll">
        {floatingQuote && (
          <FloatingQuoteButton floating={floatingQuote} label={liveWords.quote} onQuote={applyFloatingQuote} />
        )}
        <div className="pf-thread" data-style="bubble" data-testid="companion-thread" style={{ overflowWrap: "anywhere" }}>
          {pager && !pager.done && (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
              <button type="button" className="btn" style={TOUCH} onClick={() => older(true)} disabled={loadingOlder} aria-busy={loadingOlder || undefined} data-testid="companion-earlier">
                {loadingOlder ? <Pulse /> : null}
                {w.earlier}
              </button>
              {olderWhy && (
                <p className="hint pf-flat" role="status" data-testid="companion-earlier-why">
                  {olderWhy === "offline" ? w.olderOffline : refusalLine(s, safetyWords, olderWhy, olderResetAt, now)}
                </p>
              )}
            </div>
          )}
          {lead}
          {needs?.ok && <NeedsNotices s={s} needs={needs} />}
          {needs?.ok && onRetryNeeds && (needs.problems.some((one) => one.why === "unavailable") || needs.unreadable > 0) && (
            // A listing that failed with the rest read is a failure the person can try again from here, kept beside the
            // approvals that did load; a workspace that was left is not retried, its notice above says so.
            <div className="banner warn" role="status" data-testid="companion-needs-partial">
              <button type="button" className="btn" style={TOUCH} onClick={onRetryNeeds} data-testid="companion-needs-partial-retry">
                {w.tryAgain}
              </button>
            </div>
          )}
          {needs !== null && !needs.ok && onRetryNeeds && (
            <div className="banner warn" role="status" data-testid="companion-needs-failed">
              <span className="grow">{needs.why === "offline" ? s.offlineBody : w.why.unavailable}</span>
              <button type="button" className="btn" style={TOUCH} onClick={onRetryNeeds} data-testid="companion-needs-retry">
                {w.tryAgain}
              </button>
            </div>
          )}
          {pager && pager.messages.length === 0 && pending.length === 0 && !activeTurn && <p className="hint pf-flat">{w.empty}</p>}
          {items.map((item, idx) => {
            const prev = idx > 0 ? items[idx - 1] : null;
            const showDay = !prev || dayKeyOf(prev.at) !== dayKeyOf(item.at);
            const divider = showDay ? (
              <div className="pc-day-sep" data-day-sep="true">
                <time className="pc-day-pill" dateTime={new Date(item.at).toISOString()}>
                  {formatDayDivider(item.at, now, { today: "Today", yesterday: "Yesterday" })}
                </time>
              </div>
            ) : null;
            return (
              <Fragment key={item.key}>
                {divider}
                {"brief" in item ? (
                  <BriefBubble s={s} brief={item.brief} when={when(item.at)} />
                ) : "message" in item ? (
                  <Bubble
                    s={s}
                    safetyWords={safetyWords}
                    liveWords={liveWords}
                    quoteLabel={liveWords.quoteReply}
                    onQuote={shop && pager && !sessionOver ? attachQuote : undefined}
                    message={item.message}
                    when={when(item.at)}
                    seen={item.message.key === seenKey && !(activeTurn !== null && activeTurn.seenAt !== null && !activeTurn.committed)}
                    signed={
                      item.message.from === "buddy" && !isGivenMessage(item.message) && onFollowSpecialist && shop
                        ? (() => {
                            const match = extractSignedSpecialist(item.message.text, specialists);
                            if (!match) return null;
                            return {
                              id: match.id,
                              name: match.name,
                              onOpen: () => {
                                const scrollTop = scroller.current?.scrollTop ?? 0;
                                savedReturn.current = { messageKey: item.message.key, scrollTop };
                                onFollowSpecialist({
                                  shopId: shop.id,
                                  messageKey: item.message.key,
                                  specialistId: match.id,
                                  specialistName: match.name,
                                  specialistRole: match.role,
                                  jobId: match.summary?.jobId ?? null,
                                  scrollTop,
                                  draft: composerInput.current?.value ?? "",
                                });
                              },
                            };
                          })()
                        : null
                    }
                  />
                ) : item.settled ? (
                  <Settled key={item.key} s={s} ask={item.ask} outcome={keptFor(answered, item.ask)} now={now} />
                ) : (
                  <div className="pf-ask pc-ask-wrap" data-testid="companion-ask">
                    <AskCard
                      s={s}
                      ask={item.ask}
                      outcome={answeredFor(answered, item.ask)}
                      busy={busy && (busy.shop === undefined || busy.shop === item.ask.shop.id) && busy.ask === askId(item.ask.approval) ? busy.effect : null}
                      live={live && !item.gone}
                      holdUnclear={holdUnclear}
                      waiting={busy !== null && !((busy.shop === undefined || busy.shop === item.ask.shop.id) && busy.ask === askId(item.ask.approval))}
                      onAnswer={(effect) => onAnswer(item.ask, effect)}
                      now={now}
                      extra={
                        !item.gone && passable(item.ask) ? (
                          <PassOn
                            key={`${item.ask.shop.id}/${item.ask.approval.record.request.id}`}
                            s={s}
                            api={api}
                            ask={item.ask}
                            live={live}
                            onPassedOn={onPassedOn}
                            onSessionEnded={endSession}
                          />
                        ) : null
                      }
                    />
                  </div>
                )}
              </Fragment>
            );
          })}
          {pending.map((one) => (
            <Fragment key={`p${one.key}`}>
              <div className="pc-out" data-receipt={one.state} data-testid="companion-outgoing">
                <article className="pf-you" aria-label={`${w.you}, ${receiptOf(one)}`}>
                  <p className="pf-text" lang={langOf(one.text)}>{one.text}</p>
                  {one.file && <FileLine s={s} name={one.file.name} chars={[...one.file.text].length} />}
                </article>
                <p className="pc-receipt" role="status" data-testid="companion-receipt">
                  {receiptOf(one)}
                  {one.why ? <span className="pc-why">{`. ${refusalLine(s, safetyWords, one.why, one.resetAt, now)}`}</span> : null}
                </p>
                {one.state === "failed" && one.why !== null && one.why !== "offline" && !finalCompanionRefusal(one.why) && (
                  <button
                    type="button"
                    className="btn pc-again"
                    style={TOUCH}
                    disabled={sending || !live || sessionOver}
                    onClick={() => {
                      // Retrying moves this row back to sending and removes Try again, so return focus to the composer first.
                      composerInput.current?.focus();
                      send(one.text, one);
                    }}
                    data-testid="companion-again"
                  >
                    {w.tryAgain}
                  </button>
                )}
              </div>
              {one.partialText && (
                <article className="pf-reply pc-bubbled" data-style="bubble" data-testid="companion-partial">
                  <div className="pc-bubble">
                    {hasRichMarkdown(one.partialText) ? (
                      <ChatMarkdown text={stabilizeStreamingMarkdown(one.partialText, true)} words={DEFAULT_MD_WORDS} highlight={highlightCode} className="pf-text" />
                    ) : (
                      <p className="pf-text" lang={langOf(one.partialText)}>{one.partialText}</p>
                    )}
                  </div>
                  {one.partialModel && (
                    <div className="pc-msg-acts">
                      <span className="pc-model">
                        <span className="k-vh">{fill(safetyWords.answeredByModel, { model: one.partialModel })}</span>
                        <span aria-hidden="true" data-testid="companion-model">{one.partialModel}</span>
                      </span>
                    </div>
                  )}
                </article>
              )}
            </Fragment>
          ))}
          {activeTurn && !activeTurn.committed && (
            <div className="pc-out" data-receipt={activeTurn.phase === "failed" ? "failed" : "sending"} data-turn-phase={activeTurn.phase} data-testid="companion-outgoing">
              <article className="pf-you" aria-label={`${w.you}, ${activeTurn.seenAt !== null ? w.seen : w.sending}`}>
                <p className="pf-text" lang={langOf(activeTurn.text)}>{activeTurn.text}</p>
                {activeTurn.file && <FileLine s={s} name={activeTurn.file.name} chars={[...activeTurn.file.text].length} />}
              </article>
              {activeTurn.seenAt !== null ? (
                <p className="pc-receipt" data-testid="companion-seen">
                  {w.seen}
                </p>
              ) : (
                <p className="pc-receipt" role="status" data-testid="companion-receipt">
                  {activeTurn.phase === "failed"
                    ? activeTurn.checkingSaved
                      ? w.notConfirmed
                      : `${w.notConfirmed}. ${w.why.offline}`
                    : w.sending}
                </p>
              )}
            </div>
          )}
          {activeTurn && (activeTurn.phase === "sending" || activeTurn.phase === "thinking") && (
            <div className="pc-turn-status" aria-hidden="true" data-testid="companion-turn-status">
              <div className="pc-turn-phase" data-testid="companion-turn-phase">
                <ThinkingDots label={w.sending} silent />
                <span>
                  {activeTurn.stopping
                    ? liveWords.stopping
                    : activeTurn.regenerating
                      ? elapsedSec > 0
                        ? fill(liveWords.tryingAgainSeconds, { s: elapsedSec })
                        : liveWords.tryingAgain
                      : activeTurn.phase === "sending"
                        ? elapsedSec > 0
                          ? fill(liveWords.connectingSeconds, { s: elapsedSec })
                          : liveWords.connecting
                        : elapsedSec > 0
                          ? fill(liveWords.thinkingSeconds, { s: elapsedSec })
                          : liveWords.thinking}
                </span>
              </div>
              {elapsedSec >= 60 ? (
                <p className="pc-turn-hint" data-testid="companion-slow-hint">{liveWords.verySlowHint}</p>
              ) : elapsedSec >= 10 ? (
                <p className="pc-turn-hint" data-testid="companion-slow-hint">{liveWords.slowHint}</p>
              ) : null}
            </div>
          )}
          {activeTurn && activeTurn.phase === "streaming" && (
            <article className="pf-reply pc-bubbled pc-streaming" data-style="bubble" data-testid="companion-streaming">
              <div className="pc-bubble">
                {(() => {
                  const stable = stabilizeStreamingMarkdown(activeTurn.streamText, false);
                  return hasRichMarkdown(stable) ? (
                    <ChatMarkdown text={stable} words={DEFAULT_MD_WORDS} highlight={highlightCode} className="pf-text" />
                  ) : (
                    <p className="pf-text" lang={langOf(stable)}>{stable}</p>
                  );
                })()}
              </div>
              {activeTurn.model && (
                <div className="pc-msg-acts">
                  <span className="pc-model">
                    <span className="k-vh">{fill(safetyWords.answeredByModel, { model: activeTurn.model })}</span>
                    <span aria-hidden="true" data-testid="companion-model">{activeTurn.model}</span>
                  </span>
                </div>
              )}
            </article>
          )}
          {activeTurn && activeTurn.phase === "stopped" && (
            <>
              {!activeTurn.committed && activeTurn.streamText.trim() !== "" && (
                <article className="pf-reply pc-bubbled" data-style="bubble" data-testid="companion-partial">
                  <div className="pc-bubble">
                    {(() => {
                      const flushed = stabilizeStreamingMarkdown(activeTurn.streamText, true);
                      return hasRichMarkdown(flushed) ? (
                        <ChatMarkdown text={flushed} words={DEFAULT_MD_WORDS} highlight={highlightCode} className="pf-text" />
                      ) : (
                        <p className="pf-text" lang={langOf(flushed)}>{flushed}</p>
                      );
                    })()}
                  </div>
                  {activeTurn.model && (
                    <div className="pc-msg-acts">
                      <span className="pc-model">
                        <span className="k-vh">{fill(safetyWords.answeredByModel, { model: activeTurn.model })}</span>
                        <span aria-hidden="true" data-testid="companion-model">{activeTurn.model}</span>
                      </span>
                    </div>
                  )}
                </article>
              )}
              <div className="pc-turn-status" data-testid="companion-stopped-bar">
                <p className="pc-turn-hint" data-testid="companion-stopped-label">
                  {stopReasonNoteFor(liveWords, activeTurn.endOutcome) ?? liveWords.stopped}
                </p>
                {continueNotice && (
                  <p className="pc-turn-hint" data-testid="companion-continue-note">
                    {continueNotice}
                  </p>
                )}
                <div className="pc-turn-actions">
                  <button
                    type="button"
                    className="pc-turn-act"
                    disabled={continuing || isTurnActive || !live || sessionOver}
                    onClick={() => void continueAfterStop()}
                    data-testid="companion-continue"
                  >
                    {liveWords.continueBtn}
                  </button>
                  <button
                    type="button"
                    className="pc-turn-act"
                    disabled={continuing || isTurnActive || !live || sessionOver}
                    onClick={tryAgainAfterStop}
                    data-testid="companion-try-again"
                  >
                    {liveWords.tryAgain}
                  </button>
                </div>
              </div>
            </>
          )}
          {activeTurn && activeTurn.phase === "failed" && (
            <>
              {!activeTurn.committed && activeTurn.streamText.trim() !== "" && (
                <article className="pf-reply pc-bubbled" data-style="bubble" data-testid="companion-partial">
                  <div className="pc-bubble">
                    {(() => {
                      const flushed = stabilizeStreamingMarkdown(activeTurn.streamText, true);
                      return hasRichMarkdown(flushed) ? (
                        <ChatMarkdown text={flushed} words={DEFAULT_MD_WORDS} highlight={highlightCode} className="pf-text" />
                      ) : (
                        <p className="pf-text" lang={langOf(flushed)}>{flushed}</p>
                      );
                    })()}
                  </div>
                </article>
              )}
              {activeTurn.checkingSaved ? (
                <p className="pc-turn-hint" role="status" data-testid="companion-checking-saved">
                  {liveWords.checkingSaved}
                </p>
              ) : (
                <p className="pc-turn-hint" role="status" data-testid="companion-unconfirmed-drop">
                  {w.why.offline}
                </p>
              )}
            </>
          )}
          {pausedDrafts.map((paused) => {
            const baseLabel = paused.rawTyped !== "" ? paused.rawTyped : paused.quote !== null || paused.file !== null ? "" : paused.text;
            const displayBase = baseLabel || paused.file?.name || "";
            const fileCue = paused.file && displayBase !== paused.file.name ? ` · ${paused.file.name}` : "";
            const quoteCue = paused.quote ? `${liveWords.quotedPrefix} ${[...paused.quote.text].slice(0, 60).join("")}` : "";
            return (
              <div key={paused.id} className="pc-queued-card" data-testid="companion-paused">
                <span className="pc-queued-badge">{liveWords.pausedLabel}</span>
                <span className="pc-queued-text">
                  {quoteCue && displayBase ? `${quoteCue} · ${displayBase}${fileCue}` : `${quoteCue || displayBase}${fileCue}`}
                </span>
                <div className="pc-queued-acts">
                  <button type="button" className="pc-queued-btn" onClick={() => editPausedDraft(paused.id)} data-testid="companion-paused-edit">
                    {liveWords.editQueued}
                  </button>
                  <button type="button" className="pc-queued-btn" onClick={() => removePausedDraft(paused.id)} data-testid="companion-paused-remove">
                    {liveWords.removeQueued}
                  </button>
                </div>
              </div>
            );
          })}
          {queuedFollowUp && (() => {
            const baseLabel =
              queuedFollowUp.rawTyped !== ""
                ? queuedFollowUp.rawTyped
                : queuedFollowUp.quote !== null || queuedFollowUp.file !== null
                  ? ""
                  : queuedFollowUp.text;
            const displayBase = baseLabel || queuedFollowUp.file?.name || "";
            const fileCue = queuedFollowUp.file && displayBase !== queuedFollowUp.file.name ? ` · ${queuedFollowUp.file.name}` : "";
            const quoteCue = queuedFollowUp.quote ? `${liveWords.quotedPrefix} ${[...queuedFollowUp.quote.text].slice(0, 60).join("")}` : "";
            return (
              <div className="pc-queued-card" data-testid="companion-queued">
                <span className="pc-queued-badge">{liveWords.queuedLabel}</span>
                <span className="pc-queued-text">
                  {quoteCue && displayBase ? `${quoteCue} · ${displayBase}${fileCue}` : `${quoteCue || displayBase}${fileCue}`}
                </span>
                <div className="pc-queued-acts">
                  <button type="button" className="pc-queued-btn" onClick={editQueuedFollowUp} data-testid="companion-queued-edit">
                    {liveWords.editQueued}
                  </button>
                  <button type="button" className="pc-queued-btn" onClick={removeQueuedFollowUp} data-testid="companion-queued-remove">
                    {liveWords.removeQueued}
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      </div>
      {/* Said once after each answer, apart from the thread, so a screen reader hears Manut's reply without the whole page
          again. The kit's `k-vh` hides it, which the layout check also knows is not drawn and so does not measure. */}
      <p role="status" aria-live="polite" className="k-vh" data-testid="companion-announce">
        {announce}
      </p>
      {shop && pager && (
        <footer className="pf-foot">
          {showJump && <JumpToBottomButton onClick={jumpToBottom} />}
          {voice.card}
          {voice.line}
          {/* The sheet and the attached file are rows of the foot's column, above the box: inside `.pf-box`, a row, the
              sheet squeezed the composer into a sliver beside it (seen in the browser spec's screenshot). */}
          {sheet}
          {attachConflict && (
            <p className="pc-paste-note" role="alert" data-testid="companion-attach-conflict">
              {attachConflict}
            </p>
          )}
          {reattachNote && (
            <div className="pc-reattach" role="status" data-testid="companion-reattach-note">
              <span className="pc-reattach-text">
                {(safetyWords.lang === "en" || safetyWords.lang === "th") && w.reattachNote
                  ? w.reattachNote
                  : safetyWords.reattachNote}
              </span>
              <button
                type="button"
                className="pc-reattach-x"
                aria-label={
                  (safetyWords.lang === "en" || safetyWords.lang === "th") && w.dismissNote
                    ? w.dismissNote
                    : safetyWords.dismissNote
                }
                onClick={() => {
                  composerInput.current?.focus();
                  setReattachNote(false);
                  reattachNoteRef.current = false;
                  if (restoredFromRef.current?.hadFile) {
                    restoredFromRef.current = { ...restoredFromRef.current, hadFile: false };
                  }
                  syncDraft(draftTextRef.current, fileRef.current !== null || pastedCountRef.current > 0, false);
                }}
                data-testid="companion-reattach-dismiss"
              >
                <CloseIcon />
              </button>
            </div>
          )}
          {file && (
            <AttachedChip
              words={w.attach}
              file={file}
              onRemove={() => {
                composerInput.current?.focus();
                fileRef.current = null;
                setFile(null);
                if (restoredFromRef.current?.hadFile) {
                  restoredFromRef.current = { ...restoredFromRef.current, hadFile: false };
                }
                syncDraft(draftTextRef.current, pastedCountRef.current > 0, reattachNoteRef.current);
              }}
            />
          )}
          {sessionOver && checkFailed && (
            <button
              type="button"
              className="btn pc-again"
              style={TOUCH}
              data-testid="companion-recheck"
              onClick={() => {
                // This button is about to leave the page, so focus goes to the box first.
                composerInput.current?.focus();
                setCheckFailed(false);
                checkAgain.current?.();
              }}
            >
              {w.tryAgain}
            </button>
          )}
          {quoteNotice && (
            <p className="pc-paste-note" role="alert" data-testid="companion-quote-notice">
              {quoteNotice}
            </p>
          )}
          {isTurnActive && queuedFollowUp !== null && (
            <p className="pc-turn-hint" data-testid="companion-queue-full-hint">
              {liveWords.queuedFullHint}
            </p>
          )}
          <div className="pf-box">
            <div className="pf-send">
              <Composer
                label={w.messageLabel}
                sendLabel={w.send}
                max={COMPANION_MESSAGE_MAX}
                locked={!live || sessionOver || queuedFollowUp !== null}
                working={isTurnActive}
                onStop={canStopTurn ? stopActiveTurn : undefined}
                stopLabel={activeTurn?.stopping ? liveWords.stopping : liveWords.stop}
                stopBusy={Boolean(activeTurn?.stopping)}
                canQueue={queuedFollowUp === null}
                queueLabel={liveWords.queueSend}
                topChrome={
                  quote ? (
                    <QuoteChip
                      quote={quote}
                      words={liveWords}
                      onRemove={() => {
                        composerInput.current?.focus();
                        quoteRef.current = null;
                        setQuote(null);
                        setQuoteNotice(null);
                        syncDraft(draftTextRef.current, fileRef.current !== null || pastedCountRef.current > 0, reattachNoteRef.current);
                      }}
                    />
                  ) : null
                }
                attach={plus}
                inputRef={composerInput}
                enterToSend={enterToSend}
                locale={s.locale}
                pasteLimit={FILE_MAX_CHARS}
                pasteBlockedByFile={file !== null}
                initialText={initialDraft?.text ?? ""}
                restoreDraft={restoreDraft}
                onDraftChange={(nextText) => {
                  draftTextRef.current = nextText;
                  setQuoteNotice(null);
                  syncDraft(nextText, fileRef.current !== null || pastedCountRef.current > 0, reattachNoteRef.current);
                }}
                onPastedChange={(chips) => {
                  const hadPasted = pastedCountRef.current > 0;
                  pastedCountRef.current = chips.length;
                  setPastedCount(chips.length);
                  if (chips.length === 0) setAttachConflict(null);
                  if (chips.length > 0) {
                    setReattachNote(false);
                    reattachNoteRef.current = false;
                  }
                  if ((chips.length > 0 || hadPasted) && restoredFromRef.current?.hadFile) {
                    restoredFromRef.current = { ...restoredFromRef.current, hadFile: false };
                  }
                  syncDraft(draftTextRef.current, fileRef.current !== null || chips.length > 0, chips.length > 0 ? false : reattachNoteRef.current);
                }}
                send={(text) => send(text)}
                sendWithPasted={(text, pasted) => send(text, undefined, true, pasted)}
                mic={{ asking, off: voice.on || (call?.on ?? false), unsure: !readInFull(needs) || canSend === false }}
              />
            </div>
          </div>
        </footer>
      )}
    </>
  );
}

/** Whether the person may pass `ask` on: a helper, on a request approval-core keeps for the owner, still waiting and not
 *  passed on already. */
export function passable(ask: Ask): boolean {
  const kind = ask.approval.record.request.kind;
  // Only a kind the route accepts from a helper: one a helper may decide (a message or a reply) is refused there with
  // `decide_yourself`, whatever its options, so offering Pass on would be a button that can never work.
  return ask.shop.role === "helper" && !mayAnswer(ask) && !isUnknown(kind) && !mayDecide("helper", kind) && ask.approval.passedOn === null && ask.approval.standing.state === "open";
}

/** The file that went with a message, by name and length: its words are the server's, and are not drawn here. */
function FileLine({ s, name, chars }: { s: AppStrings; name: string; chars: number }) {
  return (
    <p className="pc-receipt" data-testid="companion-file">
      {`${name}, ${s.companion.attach.chars(chars)}`}
    </p>
  );
}

function Bubble({
  s,
  safetyWords,
  liveWords,
  quoteLabel,
  onQuote,
  message,
  when,
  seen,
  signed = null,
}: {
  s: AppStrings;
  safetyWords: ComposerSafetyWords;
  liveWords: LiveAnswersWords;
  quoteLabel: string;
  onQuote?: ((quote: QuotedReply) => void) | undefined;
  message: CompanionMessage;
  when: string;
  seen: boolean;
  signed?: { readonly id: string; readonly name: string; readonly onOpen: () => void } | null;
}) {
  const isOwner = message.from === "owner";
  if (isGivenMessage(message)) {
    const line = s.companion.gaveTo(givenMemberName(message.job.member));
    return (
      <article className="pf-given" aria-label={`${line}, ${when}`} data-message={message.key} data-testid="companion-given" data-member={message.job.member}>
        <span className="pf-given-faces" aria-hidden="true">
          <MemberFace member="manut" size={20} />
          <MemberFace member={message.job.member} size={20} />
        </span>
        <p className="pf-given-text" lang={langOf(line)}>{line}</p>
      </article>
    );
  }
  const hasText = message.text.trim() !== "";
  const stopNote = !isOwner ? stopReasonNoteFor(liveWords, message.stopReason) : null;
  const text =
    !isOwner && hasRichMarkdown(message.text) ? (
      <ChatMarkdown text={message.text} words={DEFAULT_MD_WORDS} highlight={highlightCode} className="pf-text" />
    ) : (
      <p className="pf-text" lang={langOf(message.text)}>{message.text}</p>
    );
  if (isOwner) {
    return (
      <div className="pc-out" data-testid="companion-mine">
        <article className="pf-you" aria-label={`${s.companion.you}, ${when}${seen ? `, ${s.companion.seen}` : ""}`} data-message={message.key}>
          {text}
          {message.file && <FileLine s={s} name={message.file.name} chars={message.file.chars} />}
        </article>
        {seen && (
          <p className="pc-receipt" data-testid="companion-seen">
            {s.companion.seen}
          </p>
        )}
      </div>
    );
  }
  return (
    <article className="pf-reply pc-bubbled" aria-label={`${s.shell.manut}, ${when}`} data-message={message.key} data-style="bubble">
      <div className="pc-bubble">
        {hasText ? text : null}
        {stopNote && (
          <p className="pc-turn-hint" data-stop-reason={message.stopReason} data-testid="companion-stop-reason">
            {stopNote}
          </p>
        )}
        {!hasText && !stopNote ? text : null}
        {signed && (
          <button
            type="button"
            className="btn"
            style={{ ...TOUCH, marginTop: 6 }}
            onClick={signed.onOpen}
            data-testid="mobile-signed-reply-link"
            data-message-key={message.key}
            data-specialist={signed.id}
          >
            {`Signed by ${signed.name}`}
          </button>
        )}
      </div>
      {(hasText || message.model) && (
        <div className="pc-msg-acts">
          {hasText && <CopyReplyButton text={message.text} />}
          {hasText && onQuote && (
            <QuoteReplyButton messageKey={message.key} replyText={message.text} label={quoteLabel} onQuote={onQuote} />
          )}
          {message.model && (
            <span className="pc-model">
              <span className="k-vh">{fill(safetyWords.answeredByModel, { model: message.model })}</span>
              <span aria-hidden="true" data-testid="companion-model">
                {message.model}
              </span>
            </span>
          )}
        </div>
      )}
    </article>
  );
}

/** Manut's daily summary in the conversation (item 350a): Manut's bubble, marked, read-only. Its words are the API's,
 *  already masked and capped. */
function BriefBubble({ s, brief, when }: { s: AppStrings; brief: Brief; when: string }) {
  return (
    <article className="pf-reply pc-bubbled pc-brief" aria-label={`${s.shell.briefMark}, ${s.shell.manut}, ${when}`} data-brief={brief.id} data-style="bubble" data-testid="companion-brief">
      <div className="pc-bubble">
        <Tag tone="idle">{s.shell.briefMark}</Tag>
        <p className="pf-text" lang={langOf(brief.text)}>{brief.text}</p>
      </div>
    </article>
  );
}

/** A request settled elsewhere, at the time it was asked: what it was, and how it was settled, from the workspace's record.
 *  What the person's own answer came to is kept beside the record when it was a warning (a send that failed, an action this
 *  build does not know), since the record says only that it was approved. An answer that came back unclear is not kept: the
 *  record being drawn here is the proof that it settled, so "we could not tell" would no longer be true. */
function Settled({ s, ask, outcome, now }: { s: AppStrings; ask: Ask; outcome: Answered | null; now: number }) {
  // What the card said, with its fallbacks for a request that carries no text, so a settled entry still names the action.
  const words = askParts(s, ask).words;
  return (
    <div className="box" tabIndex={-1} style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: 4 }} data-testid="companion-settled" data-ask={ask.approval.record.request.id} data-ask-focus={`${ask.shop.id}/${ask.approval.record.request.id}`}>
      <span className="mut" style={{ fontSize: 12.5 }}>
        {ask.shop.name}
      </span>
      {words && <span lang={langOf(words)} style={{ whiteSpace: "pre-wrap" }}>{words}</span>}
      <span className="hint" style={{ margin: 0 }}>
        {answeredWords(s, ask, now)}
      </span>
      {outcome && outcome.outcome.kind !== "unclear" && (outcome.tone === "warn" || outcome.tone === "err") && (
        <div className={`banner ${outcome.tone}`} role="status" data-testid="companion-settled-outcome">
          <span className="grow">{outcome.text}</span>
        </div>
      )}
    </div>
  );
}

/** A helper's note to the owner with a request they may not decide. Sending it decides nothing. */
function PassOn({
  s,
  api,
  ask,
  live,
  onPassedOn,
  onSessionEnded,
}: {
  s: AppStrings;
  api: ManutThreadApi;
  ask: Ask;
  live: boolean;
  onPassedOn: () => void;
  onSessionEnded?: (why: SessionEndWhy) => void;
}) {
  const w = s.companion;
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done" | "bad_note" | "failed">("idle");
  const mounted = useRef(true);
  const inFlight = useRef(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      inFlight.current = false;
    };
  }, []);
  const owner = ask.shop.ownerName;
  const id = `pass-${encodeURIComponent(ask.shop.id)}-${encodeURIComponent(ask.approval.record.request.id)}`;
  const submit = async () => {
    if (inFlight.current || state === "busy" || !live) return;
    const trimmed = note.trim();
    if (trimmed === "" || [...trimmed].length > PASS_ON_MAX_CHARS) {
      setState("bad_note");
      return;
    }
    inFlight.current = true;
    // Move focus to the container before disabling the submit button or replacing the form so focus never drops to body.
    if (wrapRef.current?.contains(document.activeElement)) wrapRef.current.focus();
    setState("busy");
    try {
      const post = () => api.passOn({ shop: ask.shop.id, requestId: ask.approval.record.request.id, note: trimmed });
      let answer = await post();
      if (!mounted.current) return;
      // An ended workspace session is opened again once when the host supports reopening (`/app/`), and the note is posted
      // again. A 401 means the note was not accepted, so posting it again cannot send it twice.
      if (answer.status === 401 && (answer.body as { error?: unknown } | null)?.error !== "signed_out" && api.reopen) {
        await api.reopen();
        if (!mounted.current) return;
        answer = await post();
        if (!mounted.current) return;
      }
      if (answer.status === 200) {
        if (wrapRef.current?.contains(document.activeElement)) wrapRef.current.closest("article")?.focus();
        setState("done");
        onPassedOn();
        return;
      }
      if (endsSession(answer)) {
        onSessionEnded?.((answer.body as { error?: unknown } | null)?.error === "signed_out" ? "signed_out" : "session_ended");
      }
      const err = (answer.body as { error?: unknown } | null)?.error;
      // Another device already passed this request on: refresh the approval list so the card shows the server's recorded note.
      if (answer.status === 409 && err === "already_passed") {
        if (wrapRef.current?.contains(document.activeElement)) wrapRef.current.closest("article")?.focus();
        onPassedOn();
        setState("failed");
        return;
      }
      setState(err === "bad_note" ? "bad_note" : "failed");
    } catch {
      if (mounted.current) setState("failed");
    } finally {
      inFlight.current = false;
    }
  };
  return (
    <div ref={wrapRef} tabIndex={-1}>
      {state === "done" ? (
        <p className="hint" role="status" style={{ margin: 0 }} data-testid="companion-passed">
          {w.passedOn(owner)}
        </p>
      ) : (
        <form
          style={{ display: "flex", flexDirection: "column", gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          data-testid="companion-pass-on"
        >
          <label htmlFor={id} className="mut" style={{ fontSize: 13 }}>
            {w.passOnNote(owner)}
          </label>
          <textarea
            id={id}
            className="input pc-pass-note"
            rows={2}
            // No native cap: it counts UTF-16 units while the service counts code points, so submit enforces the limit.
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          {(state === "bad_note" || state === "failed") && (
            <p className="hint" role="status" style={{ margin: 0 }}>
              {state === "bad_note" ? w.passOnBadNote : w.passOnFailed}
            </p>
          )}
          <div>
            <button type="submit" className="btn" style={TOUCH} disabled={state === "busy" || !live} aria-busy={state === "busy" || undefined}>
              {state === "busy" ? (
                <>
                  <Pulse />
                  {w.passingOn}
                </>
              ) : (
                w.passOn(owner)
              )}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
