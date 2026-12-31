// The phone's screens drawn from the workspace's reads (item 341e): the Manut tab's lifelong conversation with the requests
// that wait in it, a chat kept in the cloud, and Home's feed card. Each draws what it was handed; a read that failed says so
// in one plain line with Try again, never a blank screen, and nothing is read again until the person presses it.
//
// A request is answered only by its own buttons, once: they go while the answer is on its way, the outcome stays on the
// card, and a person whose role may not decide its kind (approval-core's `mayDecide`, for a helper) sees who it waits for
// instead. The answer goes through the shared client's decision route, which settles it through approval-core.
import { ChatMarkdown } from "@manut/chat-markdown";
import "@manut/chat-markdown/markdown.css";
import { highlightCode } from "@manut/code-editor/highlight";
import { whenText } from "@manut/format";
import { maskSecrets } from "@manut/mask-secrets";
import { Button, Pulse, Skeleton, Tag } from "@manut/ui-kit";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Composer } from "../chat/Composer";
import { CopyReplyButton, DEFAULT_MD_WORDS, hasRichMarkdown, JumpToBottomButton, ThinkingDots } from "../chat/chatHelpers";
import { FloatingQuoteButton, formatQuotedMessage, QuoteChip, QuoteReplyButton, useSelectionQuote, type QuotedReply } from "../chat/quote";
import { createStreamCoalescer, stabilizeStreamingMarkdown, type StreamCoalescer } from "../chat/streamMarkdown";
import "./cloud.css";
import "./given.css";
import { MemberFace } from "../frame/Face";
import { keepRead, offlineErasures, type OfflineStore } from "../offline/model";
import { composerSafetyWordsFor } from "../strings/composerSafety";
import { fill, type MobileStrings } from "../strings/frame";
import type { CloudReadsWords } from "../strings/cloudReads";
import { liveAnswersWordsFor, stopReasonNoteFor, type LiveAnswersWords } from "../strings/liveAnswers";
import { useEscape } from "../useEscape";
import { choicesOf, detailOf, type Outcome, type ShopApproval } from "./asks";
import { coordinateStreamStop, generateRequestId, REQUEST_ID_RE, STOP_GRACE_MS } from "./chatStream";
import type { CloudClient, CloudWorkspace } from "./client";
import {
  clearCompanionDrafts,
  COMPANION_DRAFT_MAX_KNOWN_IDS,
  COMPANION_SIGN_OUT_EVENT,
  hasSavedUnconfirmedSend,
  isUnconfirmedBoundaryBeyondPage,
  purgeOtherPersonCompanionDrafts,
  readCompanionDraft,
  sanitizeModelName,
  UNCONFIRMED_MAX_EXTRA_PAGES,
  writeCompanionDraft,
  type CompanionDraft,
  type CompanionDraftScope,
  type CompanionPausedDraft,
  type CompanionUnconfirmedSend,
} from "./companion";
import { briefsOf, threadWithBriefs, type Brief } from "./brief";
import { givenMemberName, isGivenMessage, type MessageJob } from "./given";
import { destinationOf, feedSentence, readAnswer, replyEndsSession, replyToTask, replyToTaskStream, threadPageOf, type CloudMessage, type FeedPlace, type FeedPost, type FeedWords, type TaskReplyRefusal } from "./reads";
import { askKey, mayAnswerHere, offlineReadOf, passableHere, type KeepWords, type Part, type PassOutcome, type WorkspaceReads } from "./useWorkspaceReads";

/** How many posts the feed card shows at first, and how many more each Show earlier updates adds. */
const FEED_SHOWN = 5;
/** The most a message to a cloud chat may hold: the API refuses text above 8,000 code points (apps/api/src/chat-store.ts `MAX_TEXT_CHARS`). The box counts UTF-16 units, which are never fewer than code points, so what it takes the API takes. */
const CLOUD_MESSAGE_MAX = 8000;
const PLACE_WORD = (w: CloudReadsWords, place: FeedPlace): string => (place === "manut" ? w.opensManut : place === "more" ? w.opensMore : w.opensSettings);

const iso = (ms: number) => new Date(ms).toISOString();

/** A read that failed: the one plain line and Try again. */
export function ReadError({ w, offline, retry, testId }: { w: CloudReadsWords; offline: boolean; retry: () => void; testId?: string }) {
  return (
    <div className="pf-line" role="alert" data-testid={testId ?? "cloud-read-error"}>
      <p>{offline ? w.offline : w.failed}</p>
      <Button kind="secondary" onClick={retry} testId="cloud-read-retry">
        {w.retry}
      </Button>
    </div>
  );
}

/** A message: the person's on the right; Manut's a bubble in the lifelong conversation and, in a task chat, full width under
 *  Manut's face and name (item 338's rule for the two). A buddy message carrying a job and no words draws as a plain
 *  given-work line instead of an empty bubble (item 383c5). */
function Message({
  m,
  w,
  message,
  s,
  now,
  flat = false,
  showActions = false,
  quoteLabel,
  onQuote,
  modelAriaLabel,
  liveWords,
  seen = false,
  seenWord,
}: {
  m: MobileStrings["mac"];
  w: { manut: string; gaveTo: (who: string) => string };
  message: { key: string; from: "owner" | "buddy"; text: string; at: number; model?: string; stopReason?: string; job?: MessageJob };
  s: MobileStrings;
  now: number;
  flat?: boolean;
  showActions?: boolean;
  quoteLabel?: string;
  onQuote?: ((quote: QuotedReply) => void) | undefined;
  modelAriaLabel?: (model: string) => string;
  liveWords?: LiveAnswersWords;
  seen?: boolean;
  seenWord?: string;
}) {
  const when = whenText(s, iso(message.at), now);
  if (message.from === "owner") {
    return (
      <div className="pc-out">
        <article className="pf-you" aria-label={`${m.you}, ${when}${seen && seenWord ? `, ${seenWord}` : ""}`} data-message={message.key}>
          <p className="pf-text">{message.text}</p>
        </article>
        {seen && seenWord && (
          <p className="pc-receipt" data-testid="cloud-chat-seen">
            {seenWord}
          </p>
        )}
      </div>
    );
  }
  if (isGivenMessage(message)) {
    const line = w.gaveTo(givenMemberName(message.job.member));
    return (
      <article className="pf-given" aria-label={`${line}, ${when}`} data-message={message.key} data-testid="cloud-given" data-member={message.job.member}>
        <span className="pf-given-faces" aria-hidden="true">
          <MemberFace member="manut" size={20} />
          <MemberFace member={message.job.member} size={20} />
        </span>
        <p className="pf-given-text">
          {line}
          <span className="pf-when">{`, ${when}`}</span>
        </p>
      </article>
    );
  }
  const hasText = message.text.trim() !== "";
  const stopNote = liveWords ? stopReasonNoteFor(liveWords, message.stopReason) : null;
  const replyContent =
    flat && hasRichMarkdown(message.text) ? (
      <ChatMarkdown text={message.text} words={DEFAULT_MD_WORDS} highlight={highlightCode} className="pf-text" />
    ) : (
      <p className="pf-text">{message.text}</p>
    );
  const actions =
    (showActions && hasText) || message.model ? (
      <div className="pc-msg-acts">
        {showActions && hasText && <CopyReplyButton text={message.text} />}
        {showActions && hasText && onQuote && quoteLabel && (
          <QuoteReplyButton messageKey={message.key} replyText={message.text} label={quoteLabel} onQuote={onQuote} />
        )}
        {message.model && (
          <span className="pc-model">
            {modelAriaLabel && <span className="k-vh">{modelAriaLabel(message.model)}</span>}
            <span aria-hidden="true" data-testid="cloud-chat-model">
              {message.model}
            </span>
          </span>
        )}
      </div>
    ) : null;
  if (flat) {
    return (
      <article className="pf-reply pc-flat" data-message={message.key} data-style="flat">
        <div className="pc-who-row">
          <MemberFace member="manut" size={24} />
          <p className="pf-who">
            {w.manut}
            <span className="pf-when">{`, ${when}`}</span>
          </p>
        </div>
        <div className="pf-reply-body">
          {hasText ? replyContent : null}
          {stopNote && (
            <p className="pc-turn-hint" data-stop-reason={message.stopReason} data-testid="cloud-chat-stop-reason">
              {stopNote}
            </p>
          )}
          {!hasText && !stopNote ? replyContent : null}
        </div>
        {actions}
      </article>
    );
  }
  return (
    <article className="pf-reply pc-bubbled" aria-label={`${w.manut}, ${when}`} data-message={message.key} data-style="bubble">
      <div className="pc-bubble">
        {hasText ? replyContent : null}
        {stopNote && (
          <p className="pc-turn-hint" data-stop-reason={message.stopReason} data-testid="cloud-chat-stop-reason">
            {stopNote}
          </p>
        )}
        {!hasText && !stopNote ? replyContent : null}
      </div>
      {actions}
    </article>
  );
}

/** Manut's daily summary in the lifelong conversation (item 350a): a message from Manut at its time, marked as the daily
 *  summary, with nothing to answer. Its words are the API's, already masked and capped. */
function BriefMessage({ brief, mark, manut, s, now }: { brief: Brief; mark: string; manut: string; s: MobileStrings; now: number }) {
  const when = whenText(s, iso(brief.at), now);
  return (
    <article className="pf-reply pc-bubbled pc-brief" aria-label={`${mark}, ${manut}, ${when}`} data-brief={brief.id} data-style="bubble" data-testid="cloud-brief">
      <div className="pc-bubble">
        <Tag tone="idle">{mark}</Tag>
        <p className="pf-text">{brief.text}</p>
      </div>
    </article>
  );
}

/** What an answered request says, by what the decision route answered. */
function outcomeText(w: CloudReadsWords, outcome: Outcome): string {
  switch (outcome.kind) {
    case "decided":
      return outcome.approved ? w.approved : w.declined;
    case "already":
      return w.already;
    case "changed":
    case "superseded":
    case "expired":
    case "gone":
      return w.over;
    case "not_permitted":
    case "not_offered":
      return w.notAllowed;
    default:
      return w.unclear;
  }
}

/** One request in the conversation: its words, and its answers where this person may give them. */
export function CloudAsk({ w, approval, role, outcome, busy, decide, refresh, owner = "", passOn, pass, passing }: {
  w: CloudReadsWords;
  approval: ShopApproval;
  role: CloudWorkspace["role"];
  outcome: Outcome | undefined;
  /** An answer is on its way: this one's (`"this"`) or another's (`"other"`). */
  busy: "this" | "other" | null;
  decide: (effect: "approve" | "decline") => void;
  /** Reads the requests again: an answer that may not have arrived is shown for what it is only after a fresh read. */
  refresh?: () => void;
  /** The workspace owner's name, for the pass-on words. */
  owner?: string;
  /** Hands the request on to the owner with a note (a helper's, for a kind they may not decide); absent, no control shows. */
  passOn?: (note: string) => void;
  /** What the last pass-on of this request came to, and whether one is on its way. */
  pass?: PassOutcome | undefined;
  passing?: boolean;
}) {
  const request = approval.record.request;
  const [note, setNote] = useState("");
  // Focus: when the pass-on form held it at the press and the form is then replaced by its status line (or the card goes), focus
  // moves to the status line (or the card's container) instead of falling to the page (CodeRabbit on #878; coderabbit-ui).
  const card = useRef<HTMLElement>(null);
  const passedLine = useRef<HTMLParagraphElement>(null);
  const formHadFocus = useRef(false);
  const passedShown = Boolean(approval.passedOn) || pass === "done" || pass === "already";
  useLayoutEffect(() => {
    if (!passedShown || !formHadFocus.current) return;
    formHadFocus.current = false;
    passedLine.current?.focus();
  }, [passedShown]);
  useLayoutEffect(() => {
    const host = card.current;
    return () => {
      // The card leaves while the form held focus (a reread removed the ask), or while focus is anywhere inside the card now, the
      // status line a pass-on had just moved it to included: hand focus to its container, which is made focusable for the purpose,
      // before the card is taken out. Focus that is somewhere else is left there.
      const inside = !!host && host.contains(document.activeElement);
      if (!(formHadFocus.current || inside) || !host?.parentElement) return;
      const parent = host.parentElement;
      if (!parent.hasAttribute("tabindex")) parent.setAttribute("tabindex", "-1");
      parent.focus({ preventScroll: true });
    };
  }, []);
  // What the buttons would authorize is always on the card: the sentence when there is one, else the operation and where it
  // goes, as `/app/`'s card says it. A request with neither shows only its tag, and may not be answered blind.
  const detail = detailOf(request);
  const text = detail.text ?? (detail.operationType && detail.targetResourceId ? w.otherAction(detail.operationType, detail.targetResourceId) : "");
  const choices = choicesOf(approval);
  const may = mayAnswerHere(role, approval);
  return (
    <article ref={card} className="box pf-ask" aria-label={w.waiting} data-ask={request.id} data-testid="cloud-ask">
      <Tag tone="wait">{w.waiting}</Tag>
      {text && <p className="pf-ask-text">{text}</p>}
      {/* The sentence alone does not say what Approve does or to whom: two replies with the same words to two people must not
          look alike (CodeRabbit on #571). A request without a sentence already shows its operation and target above. */}
      {detail.text && detail.operationType && (
        <p className="hint" data-testid="cloud-ask-action">
          {w.actionTo(detail.operationType, detail.recipient || detail.targetResourceId)}
        </p>
      )}
      {outcome ? (
        <>
          <p role="status" data-testid="cloud-ask-outcome">
            {outcomeText(w, outcome)}
          </p>
          {(outcome.kind === "unclear" || outcome.kind === "changed") && refresh && (
            <Button kind="secondary" onClick={refresh} testId="cloud-ask-refresh">
              {w.checkAgain}
            </Button>
          )}
        </>
      ) : busy === "this" ? (
        <p role="status">
          <Pulse />
          {w.answering}
        </p>
      ) : may && text ? (
        <div className="chips">
          {choices.map((effect) => (
            <Button key={effect} kind={effect === "approve" ? "primary" : "secondary"} disabled={busy !== null} onClick={() => decide(effect)} testId={`cloud-ask-${effect}`}>
              {effect === "approve" ? w.approve : w.decline}
            </Button>
          ))}
        </div>
      ) : (
        <p className="hint">{(choices.length === 0 || !text) && role === "owner" ? w.update : w.waitsForOwner}</p>
      )}
      {passedShown ? (
        <p ref={passedLine} tabIndex={-1} className="hint" role="status" data-testid="cloud-ask-passed">
          {approval.passedOn && pass !== "done" ? w.passedOnBefore(approval.passedOn.name, approval.passedOn.note) : w.passedOn(owner)}
        </p>
      ) : passOn && passableHere(role, approval) && !outcome ? (
        <form
          style={{ display: "flex", flexDirection: "column", gap: 8 }}
          data-testid="cloud-ask-pass-on"
          // The form owns focus from the moment it takes it until the person moves it to something outside the form. A blur with no
          // new target (the control was removed, or the window lost focus) leaves the claim as it was, so the handoff to the status
          // line still happens; a blur to another control ends it, and a late answer then moves nothing (CodeRabbit on #922).
          onFocus={() => {
            formHadFocus.current = true;
          }}
          onBlur={(e) => {
            const to = e.relatedTarget;
            if (to instanceof Node && !e.currentTarget.contains(to)) formHadFocus.current = false;
          }}
          onSubmit={(e) => {
            e.preventDefault();
            formHadFocus.current = e.currentTarget.contains(document.activeElement);
            if (!passing) passOn(note);
          }}
        >
          <label htmlFor={`pass-${request.id}`} className="mut" style={{ fontSize: 13 }}>
            {w.passOnNote(owner)}
          </label>
          {/* No native cap: it counts UTF-16 units and the service counts code points, so the hook enforces the limit. */}
          <textarea id={`pass-${request.id}`} className="input pc-pass-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          {(pass === "bad_note" || pass === "failed" || pass === "unclear") && (
            <p className="hint" role="status" data-testid="cloud-ask-pass-error">
              {pass === "bad_note" ? w.passOnBadNote : pass === "unclear" ? w.passOnUnclear : w.passOnFailed}
            </p>
          )}
          <div>
            <Button kind="secondary" type="submit" busy={passing} busyLabel={w.passingOn} testId="cloud-ask-pass-on-send">
              {w.passOn(owner)}
            </Button>
          </div>
        </form>
      ) : null}
    </article>
  );
}

/** The Manut tab on a signed-in phone: the lifelong conversation, newest at the foot, with Show earlier messages at the
 *  top, the requests that wait after it, and the composer for the owner. A helper reads the requests and writes nothing
 *  here: the conversation is the owner's on the API. */
export function CloudManutPage({ reads, workspace, w, s, manut, now, briefMark }: {
  reads: WorkspaceReads;
  workspace: CloudWorkspace;
  w: CloudReadsWords;
  s: MobileStrings;
  manut: string;
  now: number;
  /** The mark on a daily summary drawn in the conversation (item 350a); with none, no summary is drawn. */
  briefMark?: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const { companion, asks } = reads;
  // The daily summaries (item 350a) are the feed's `summary` posts, drawn among the messages at their times, each once. The
  // conversation is the owner's alone, and so is a summary; a helper's page draws none of either.
  const briefs = reads.owner && briefMark && reads.feed.state === "ok" ? briefsOf(reads.feed.value) : [];
  const count = companion.state === "ok" ? companion.value.messages.length : 0;
  // A new message at the foot is scrolled to; earlier ones arriving at the top keep the reader where they were.
  // The foot is the last entry drawn, a summary too: one arriving after the last message (the feed answering after the
  // conversation) is the new foot, while earlier history arriving at the top leaves it as it was.
  const entries = companion.state === "ok" ? threadWithBriefs(companion.value.messages, briefs, companion.value.done) : [];
  const lastEntry = entries.at(-1);
  const last = lastEntry ? (lastEntry.kind === "brief" ? `brief/${lastEntry.brief.id}` : lastEntry.message.key) : undefined;
  useEffect(() => {
    const el = scroller.current;
    if (el && typeof el.scrollTo === "function") el.scrollTo({ top: el.scrollHeight });
  }, [last]);
  let body: ReactNode;
  if (companion.state === "loading" || (companion.state === "none" && asks.state === "loading")) {
    body = <Skeleton label={w.loading} lines={["100%", "72%", "48%"]} />;
  } else if (companion.state === "failed") {
    body = <ReadError w={w} offline={companion.offline} retry={() => void reads.retry()} />;
  } else {
    const pager = companion.state === "ok" ? companion.value : null;
    body = (
      <>
        {pager && !pager.done && (
          <div className="pc-earlier">
            {reads.older === "failed" && <p role="alert">{w.earlierFailed}</p>}
            <Button kind="quiet" busy={reads.older === "busy"} busyLabel={w.readingEarlier} onClick={() => void reads.readEarlier()} testId="cloud-earlier">
              {w.showEarlier}
            </Button>
          </div>
        )}
        {pager && count === 0 && <p className="hint pf-flat">{w.empty}</p>}
        {!reads.owner && <p className="hint pf-flat">{w.helperNote}</p>}
        {pager &&
          entries.map((entry) =>
            entry.kind === "brief" ? (
              <BriefMessage key={`brief/${entry.brief.id}`} brief={entry.brief} mark={briefMark ?? ""} manut={manut} s={s} now={now} />
            ) : (
              <Message key={entry.message.key} m={s.mac} w={{ manut, gaveTo: w.gaveTo }} message={entry.message} s={s} now={now} />
            ),
          )}
      </>
    );
  }
  const asksBody =
    asks.state === "failed" ? (
      <ReadError w={w} offline={asks.offline} retry={() => void reads.retryAsks()} testId="cloud-asks-error" />
    ) : asks.state === "ok" ? (
      asks.value.map((approval) => {
        const id = approval.record.request.id;
        const outcome = reads.outcomes.get(askKey(workspace.id, approval));
        return (
          <CloudAsk
            key={`${id}@${approval.record.request.revision}`}
            w={w}
            approval={approval}
            role={workspace.role}
            outcome={outcome}
            busy={reads.deciding === null ? null : reads.deciding === id ? "this" : "other"}
            decide={(effect) => void reads.decide(approval, effect)}
            refresh={() => void reads.retryAsks()}
            owner={workspace.ownerName}
            passOn={(note) => void reads.passOn(approval, note)}
            pass={reads.passes.get(askKey(workspace.id, approval))}
            passing={reads.passing === id}
          />
        );
      })
    ) : null;
  return (
    <>
      <div ref={scroller} className="pf-scroll pc-scroll">
        <div className="pf-thread" data-style="bubble" data-testid="cloud-manut">
          {body}
          {asksBody}
        </div>
      </div>
      {reads.owner && companion.state === "ok" && (
        <footer className="pf-foot">
          {reads.sendError && (
            <p className="pc-receipt" role="alert" data-testid="cloud-send-error">
              {w.sendFailed(reads.sendError)}
            </p>
          )}
          <div className="pf-box">
            <div className="pf-send">
              <Composer label={w.messageLabel} sendLabel={w.send} locked={reads.sending} send={(text) => reads.send(text)} />
            </div>
          </div>
        </footer>
      )}
    </>
  );
}

type CloudTurnPhase = "sending" | "thinking" | "streaming" | "stopped" | "failed";

type CloudActiveTurn = {
  readonly key: number;
  readonly requestId: string;
  readonly text: string;
  readonly rawTyped: string;
  readonly quote: QuotedReply | null;
  readonly phase: CloudTurnPhase;
  readonly endOutcome?: "stopped" | "stream_timeout" | "cut" | "error";
  readonly regenerating: boolean;
  readonly stopping: boolean;
  readonly seenAt: number | null;
  readonly model: string | null;
  readonly streamText: string;
  readonly committed: boolean;
  readonly checkingSaved: boolean;
  readonly beforeIds: ReadonlySet<string>;
};

type CloudQueuedFollowUp = {
  readonly text: string;
  readonly rawTyped: string;
  readonly quote: QuotedReply | null;
};

type CloudPausedDraft = {
  readonly id: number;
  readonly text: string;
  readonly rawTyped: string;
  readonly quote: QuotedReply | null;
};

type CloudStreamControl = {
  readonly key: number;
  requestId: string;
  readonly controller: AbortController;
  readonly coalescer: StreamCoalescer;
  userStopped: boolean;
  settled: boolean;
  stopCleanup: (() => void) | null;
};

const CLOUD_DROPPED_RECONCILE_DELAY_MS = 30_000;

type CloudDroppedWatch = {
  readonly key: number;
  readonly mine: number;
  readonly erased: number;
  readonly text: string;
  readonly beforeIds: ReadonlySet<string>;
  readonly unconfirmed: CompanionUnconfirmedSend | null;
  reconciling: boolean;
  retriedOnce: boolean;
  timerFired: boolean;
};

function cloudThreadDraftScope(person: string | null | undefined, workspaceId: string, threadId: string): CompanionDraftScope | null {
  if (!person || !workspaceId || !threadId) return null;
  return { person, workspace: `${workspaceId}:thread:${threadId}` };
}

/** Finds the buddy reply for a cloud chat exchange added strictly after `beforeIds` whose immediately preceding
 *  owner message matches `expectedOwnerText` (raw trimmed or secret-masked trimmed). Zero fallback guessing. */
function findSavedCloudAnswer(
  messages: readonly CloudMessage[],
  expectedOwnerText: string,
  beforeIds: ReadonlySet<string>,
): CloudMessage | null {
  const added = messages.filter((m) => !beforeIds.has(m.id));
  const trimmedExpected = expectedOwnerText.trim();
  const maskedExpected = maskSecrets(trimmedExpected).trim();
  for (let i = added.length - 1; i >= 0; i -= 1) {
    const msg = added[i]!;
    if (msg.from === "buddy") {
      const prev = i > 0 ? added[i - 1] : undefined;
      const prevTrimmed = prev?.text.trim();
      if (prev && prev.from === "owner" && (prevTrimmed === trimmedExpected || prevTrimmed === maskedExpected)) {
        return msg;
      }
    }
  }
  return null;
}

/** A chat kept in the cloud, read a page at a time (newest first, Show earlier messages for the pages before), and kept in
 *  the offline copy as each page is read. Supports live NDJSON streaming when the client offers it (with automatic single-
 *  round-trip JSON fallback), real Stop/Continue/Try again, unlocked drafting with 1-slot queue, layered Escape, and Quote. */
export function CloudChatPage({ client, workspace, thread, title, w, s, manut, now, offline, keepWords, reason, ended, clock = Date.now, visible = true }: {
  client: CloudClient;
  workspace: CloudWorkspace;
  thread: string;
  title: string;
  w: CloudReadsWords;
  s: MobileStrings;
  manut: string;
  now: number;
  offline: OfflineStore | null | undefined;
  keepWords: KeepWords;
  reason: string;
  ended: () => void;
  clock?: () => number;
  visible?: boolean;
}) {
  const canStream = client.canStream === true;
  const liveWords = liveAnswersWordsFor(s.locale);
  const liveWordsRef = useRef(liveWords);
  liveWordsRef.current = liveWords;
  const safetyWords = composerSafetyWordsFor(s.locale);

  const [part, setPart] = useState<Part<{ messages: CloudMessage[]; next: string | null }>>({ state: "loading" });
  const partRef = useRef(part);
  partRef.current = part;
  const historyGenRef = useRef(0);
  const applyPart = useCallback((next: Part<{ messages: CloudMessage[]; next: string | null }>) => {
    historyGenRef.current += 1;
    partRef.current = next;
    setPart(next);
  }, []);
  const [older, setOlder] = useState<"idle" | "busy" | "failed">("idle");
  const [sending, setSending] = useState(false);
  // Why the last reply was not taken, or "unknown" when no answer came; the box keeps the words either way.
  const [replyError, setReplyError] = useState<TaskReplyRefusal | "unknown" | null>(null);
  const currentScope = cloudThreadDraftScope(workspace.you, workspace.id, thread);
  const activeScopeRef = useRef<CompanionDraftScope | null>(currentScope);
  const [initialDraft] = useState(() => {
    if (workspace.you) purgeOtherPersonCompanionDrafts(workspace.you);
    return readCompanionDraft(currentScope);
  });
  const [quote, setQuote] = useState<QuotedReply | null>(() =>
    initialDraft?.quote ? { messageKey: "restored", text: initialDraft.quote } : null,
  );
  const quoteRef = useRef<QuotedReply | null>(quote);
  quoteRef.current = quote;
  const [quoteNotice, setQuoteNotice] = useState<string | null>(null);
  const [activeTurn, setActiveTurn] = useState<CloudActiveTurn | null>(null);
  const activeTurnRef = useRef<CloudActiveTurn | null>(null);
  activeTurnRef.current = activeTurn;
  const [elapsedSec, setElapsedSec] = useState(0);
  const [queuedFollowUp, setQueuedFollowUp] = useState<CloudQueuedFollowUp | null>(null);
  const queuedFollowUpRef = useRef<CloudQueuedFollowUp | null>(null);
  queuedFollowUpRef.current = queuedFollowUp;
  const [pausedDrafts, setPausedDrafts] = useState<readonly CloudPausedDraft[]>(() =>
    (initialDraft?.paused ?? []).map((p, idx) => ({
      id: idx + 1,
      text: p.quote ? formatQuotedMessage(p.quote, p.text) : p.text,
      rawTyped: p.text,
      quote: p.quote ? { messageKey: "restored", text: p.quote } : null,
    })),
  );
  const pausedDraftsRef = useRef<readonly CloudPausedDraft[]>(pausedDrafts);
  pausedDraftsRef.current = pausedDrafts;
  const nextPausedId = useRef(pausedDrafts.length);
  const [droppedWatch, setDroppedWatch] = useState<CloudDroppedWatch | null>(null);
  const droppedWatchRef = useRef<CloudDroppedWatch | null>(null);
  droppedWatchRef.current = droppedWatch;
  const droppedRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [announce, setAnnounce] = useState("");
  const [restoreDraft, setRestoreDraft] = useState<{ readonly seq: number; readonly text: string; readonly force?: boolean } | null>(null);
  const restoreSeq = useRef(0);
  const draftTextRef = useRef(initialDraft?.text ?? "");
  const signedOutRef = useRef(false);
  const [continuing, setContinuing] = useState(false);
  const [continueNotice, setContinueNotice] = useState<string | null>(null);
  const continuingRef = useRef<symbol | null>(null);
  const [showJump, setShowJump] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const anchor = useRef<{ height: number; top: number } | null>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const streamControlRef = useRef<CloudStreamControl | null>(null);
  const inFlightToken = useRef<symbol | null>(null);
  const bufferedSentRef = useRef<{ key: number; text: string; quote: string | null } | null>(null);
  const bufferedUnknownDraftRef = useRef<string | null>(null);
  const unknownReplyErrorEntryRef = useRef<CompanionUnconfirmedSend | null>(null);
  const inFlightUnconfirmedRef = useRef<{ key: number; entry: CompanionUnconfirmedSend } | null>(null);
  const reloadUnconfirmedRef = useRef<CompanionUnconfirmedSend | null>(initialDraft?.unconfirmed ?? null);
  const reloadUnconfirmedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reloadUnconfirmedInFlightRef = useRef(false);
  const [reloadUnconfirmedOfflineRetry, setReloadUnconfirmedOfflineRetry] = useState(false);
  const nextTurnKey = useRef(0);
  const live = useRef(true);
  // Which workspace and chat a read was made for: each load starts a new one, so an answer to the previous workspace's or
  // chat's request that finishes last is dropped and never shown or kept under the current ones.
  const reading = useRef(0);

  const serializePausedForStorage = useCallback((items: readonly CloudPausedDraft[]): CompanionPausedDraft[] => {
    const out: CompanionPausedDraft[] = [];
    for (const item of items) {
      const base = item.quote !== null ? item.rawTyped : item.rawTyped || item.text;
      if (base === "" && !item.quote) continue;
      out.push({
        text: base,
        ...(item.quote ? { quote: item.quote.text } : {}),
      });
    }
    return out;
  }, []);

  const activeUnconfirmed = useCallback(
    (): CompanionUnconfirmedSend | null => inFlightUnconfirmedRef.current?.entry ?? reloadUnconfirmedRef.current,
    [],
  );

  const syncThreadDraft = useCallback(
    (text: string) => {
      const scope = activeScopeRef.current;
      if (!scope || signedOutRef.current) return;
      const serializedPaused = serializePausedForStorage(pausedDraftsRef.current);
      const buffered = bufferedSentRef.current;
      const matchesBufferedText =
        (buffered !== null && text === buffered.text) ||
        (bufferedUnknownDraftRef.current !== null && text === bufferedUnknownDraftRef.current);
      const effectiveText = matchesBufferedText ? "" : text;
      const rawQuote = quoteRef.current?.text;
      const activeQuote =
        buffered !== null && text === buffered.text && rawQuote !== undefined && rawQuote === buffered.quote
          ? undefined
          : rawQuote;
      const unconfirmed = activeUnconfirmed();
      const payload: CompanionDraft = {
        text: effectiveText,
        ...(activeQuote ? { quote: activeQuote } : {}),
        ...(serializedPaused.length > 0 ? { paused: serializedPaused } : {}),
        ...(unconfirmed ? { unconfirmed } : {}),
      };
      writeCompanionDraft(scope, payload);
    },
    [activeUnconfirmed, serializePausedForStorage],
  );

  const clearOrSyncSettledDraft = useCallback(() => {
    if (signedOutRef.current || draftTextRef.current !== "" || queuedFollowUpRef.current !== null) return;
    const scope = activeScopeRef.current;
    if (!scope) return;
    const unconfirmed = activeUnconfirmed();
    if (pausedDraftsRef.current.length === 0 && quoteRef.current === null && !unconfirmed) {
      clearCompanionDrafts(scope);
    } else {
      syncThreadDraft("");
    }
  }, [activeUnconfirmed, syncThreadDraft]);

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
      if (reloadUnconfirmedRef.current === null) return;
      reloadUnconfirmedRef.current = null;
      if (syncStorage && !signedOutRef.current) {
        syncThreadDraft(draftTextRef.current);
      }
    },
    [clearReloadUnconfirmedTimer, syncThreadDraft],
  );

  const clearDroppedWatch = useCallback(() => {
    if (droppedRetryTimerRef.current !== null) {
      clearTimeout(droppedRetryTimerRef.current);
      droppedRetryTimerRef.current = null;
    }
    droppedWatchRef.current = null;
    setDroppedWatch(null);
  }, []);

  const notifyEnded = useCallback(() => {
    // Neither HTTP 401 answer (`session_ended` nor `signed_out`) is a deliberate sign-out: stop timers & listeners only
    // and preserve `unconfirmed` under the person's scoped key (deliberate sign-out, cross-tab broadcast, or another
    // person signing in wipes it immediately).
    clearReloadUnconfirmedTimer();
    setReloadUnconfirmedOfflineRetry(false);
    const activeWatchKey = droppedWatchRef.current?.key ?? null;
    clearDroppedWatch();
    if (activeWatchKey !== null) setActiveTurn((cur) => (cur?.key === activeWatchKey ? null : cur));
    setContinueNotice(null);
    ended();
  }, [clearDroppedWatch, clearReloadUnconfirmedTimer, ended]);

  const notifyOwnerOnly = useCallback(() => {
    // Terminal 403 `owner_only` refusal: stop retries/timers, clear in-flight and reload unconfirmed state from storage,
    // clear any dropped watch, and trigger an account/role check.
    clearReloadUnconfirmedTimer();
    setReloadUnconfirmedOfflineRetry(false);
    const activeWatchKey = droppedWatchRef.current?.key ?? null;
    clearDroppedWatch();
    if (activeWatchKey !== null) setActiveTurn((cur) => (cur?.key === activeWatchKey ? null : cur));
    const hadUnconfirmed = reloadUnconfirmedRef.current !== null || inFlightUnconfirmedRef.current !== null;
    reloadUnconfirmedRef.current = null;
    inFlightUnconfirmedRef.current = null;
    unknownReplyErrorEntryRef.current = null;
    if (hadUnconfirmed && !signedOutRef.current) {
      syncThreadDraft(draftTextRef.current);
    }
    bufferedUnknownDraftRef.current = null;
    setContinueNotice(null);
    ended();
  }, [clearDroppedWatch, clearReloadUnconfirmedTimer, ended, syncThreadDraft]);

  const persistUnsentDrafts = useCallback(
    (scope: CompanionDraftScope | null) => {
      if (!scope || signedOutRef.current) return;
      const queued = queuedFollowUpRef.current;
      const paused = pausedDraftsRef.current;
      const unconfirmed = activeUnconfirmed();
      const buffered = bufferedSentRef.current;
      const matchesBuffered =
        (buffered !== null && draftTextRef.current === buffered.text) ||
        (bufferedUnknownDraftRef.current !== null && draftTextRef.current === bufferedUnknownDraftRef.current);
      if (matchesBuffered) {
        // A legacy buffered send is already on the wire or awaiting reconciliation (outcome unknown) and the person has
        // not edited the box since: never persist the dispatched text or quote as unsent draft on reload.
        const serializedPaused = serializePausedForStorage(paused);
        const rawQuote = quoteRef.current?.text;
        const nextQuote =
          buffered !== null && rawQuote !== undefined && rawQuote === buffered.quote ? undefined : rawQuote;
        if (serializedPaused.length > 0 || nextQuote || unconfirmed) {
          writeCompanionDraft(scope, {
            text: "",
            ...(nextQuote ? { quote: nextQuote } : {}),
            ...(serializedPaused.length > 0 ? { paused: serializedPaused } : {}),
            ...(unconfirmed ? { unconfirmed } : {}),
          });
        } else {
          clearCompanionDrafts(scope);
        }
        return;
      }
      const currentText = draftTextRef.current;
      const currentQuote = quoteRef.current;
      if (!queued && paused.length === 0 && currentText === "" && !currentQuote && !unconfirmed) return;

      // When only a single queued message exists (no paused cards), join into `text` ONLY if quotes do not clash
      // and the combined message fits cleanly inside `CLOUD_MESSAGE_MAX`; otherwise persist structured `paused[]` so
      // nothing is ever truncated and the composer stays `<= 8,000` chars on remount.
      if (queued && paused.length === 0) {
        const queuedText = queued.quote !== null ? queued.rawTyped : queued.rawTyped || queued.text;
        const quoteClash = queued.quote !== null && currentQuote !== null;
        const joinedText =
          queuedText.trim() !== "" && currentText.trim() !== ""
            ? `${queuedText}\n\n${currentText}`
            : queuedText.trim() !== ""
              ? queuedText
              : currentText;
        const mergedQuote = queued.quote ?? currentQuote;
        const effectiveWire = mergedQuote ? formatQuotedMessage(mergedQuote.text, joinedText) : joinedText;
        if (!quoteClash && [...effectiveWire].length <= CLOUD_MESSAGE_MAX) {
          writeCompanionDraft(scope, {
            text: joinedText,
            ...(mergedQuote ? { quote: mergedQuote.text } : {}),
            ...(unconfirmed ? { unconfirmed } : {}),
          });
          return;
        }
      }

      const structuredPaused: CompanionPausedDraft[] = serializePausedForStorage(paused);
      if (queued) {
        const queuedText = queued.quote !== null ? queued.rawTyped : queued.rawTyped || queued.text;
        if (queuedText !== "" || queued.quote) {
          structuredPaused.push({
            text: queuedText,
            ...(queued.quote ? { quote: queued.quote.text } : {}),
          });
        }
      }
      writeCompanionDraft(scope, {
        text: currentText,
        ...(currentQuote ? { quote: currentQuote.text } : {}),
        ...(structuredPaused.length > 0 ? { paused: structuredPaused } : {}),
        ...(unconfirmed ? { unconfirmed } : {}),
      });
    },
    [activeUnconfirmed, serializePausedForStorage],
  );

  useEffect(() => {
    if (workspace.you) purgeOtherPersonCompanionDrafts(workspace.you);
  }, [workspace.you]);

  // Deliberate sign-out or cross-tab `"signed_out"`: invalidate in-flight reading token, abort active stream (0 /stop calls),
  // and wipe in-memory + tab drafts so no post-sign-out reconcile, 30s timer, or late commit can ever run.
  useEffect(() => {
    const clearOnSignOut = () => {
      signedOutRef.current = true;
      reading.current += 1;
      clearCompanionDrafts();
      clearDroppedWatch();
      clearReloadUnconfirmedTimer();
      setReloadUnconfirmedOfflineRetry(false);
      reloadUnconfirmedRef.current = null;
      inFlightUnconfirmedRef.current = null;
      const ctrl = streamControlRef.current;
      if (ctrl) {
        ctrl.settled = true;
        ctrl.coalescer.cancel();
        ctrl.stopCleanup?.();
        ctrl.stopCleanup = null;
        ctrl.controller.abort();
        streamControlRef.current = null;
      }
      inFlightToken.current = null;
      bufferedSentRef.current = null;
      bufferedUnknownDraftRef.current = null;
      unknownReplyErrorEntryRef.current = null;
      continuingRef.current = null;
      setContinuing(false);
      setContinueNotice(null);
      setActiveTurn(null);
      queuedFollowUpRef.current = null;
      setQueuedFollowUp(null);
      pausedDraftsRef.current = [];
      setPausedDrafts([]);
      quoteRef.current = null;
      setQuote(null);
      setQuoteNotice(null);
      draftTextRef.current = "";
      setRestoreDraft({ seq: ++restoreSeq.current, text: "", force: true });
    };
    const onSignOut = () => clearOnSignOut();
    window.addEventListener(COMPANION_SIGN_OUT_EVENT, onSignOut);
    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        bc = new BroadcastChannel("manut-web-session");
        bc.onmessage = (event: MessageEvent) => {
          if (event.data === "signed_out") clearOnSignOut();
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
  }, [clearDroppedWatch, clearReloadUnconfirmedTimer]);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      inFlightToken.current = null;
      continuingRef.current = null;
      if (droppedRetryTimerRef.current !== null) {
        clearTimeout(droppedRetryTimerRef.current);
        droppedRetryTimerRef.current = null;
      }
      clearReloadUnconfirmedTimer();
      persistUnsentDrafts(activeScopeRef.current);
      bufferedSentRef.current = null;
      bufferedUnknownDraftRef.current = null;
      unknownReplyErrorEntryRef.current = null;
      inFlightUnconfirmedRef.current = null;
      reloadUnconfirmedRef.current = null;
      // Leaving/unmounting MUST NOT call `/v1/web/chat/stop`: abort the client reader and clean up local timers only.
      const ctrl = streamControlRef.current;
      if (ctrl) {
        ctrl.settled = true;
        ctrl.coalescer.cancel();
        ctrl.stopCleanup?.();
        ctrl.stopCleanup = null;
        ctrl.controller.abort();
        streamControlRef.current = null;
      }
    };
  }, [clearReloadUnconfirmedTimer, persistUnsentDrafts]);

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

  const keep = useCallback(
    // `since` is the erasure count taken before the request began: sign-out raises the count before it awaits the store's
    // clear, so a count read only here would already include that erase and let a late reply write after it.
    (messages: readonly CloudMessage[], since: number) => {
      const scope = workspace.you ? { person: workspace.you, workspace: workspace.id } : null;
      void keepRead(offline, scope, offlineReadOf(keepWords, { thread: { id: thread, title, messages } }), clock(), reason, since).catch(() => false);
    },
    [offline, workspace.id, workspace.you, keepWords, thread, title, reason, clock],
  );
  const erasedNow = useCallback(() => (offline ? offlineErasures(offline) : 0), [offline]);

  const tryPrependToComposer = useCallback(
    (item: { readonly text: string; readonly rawTyped: string; readonly quote: QuotedReply | null }): boolean => {
      if (signedOutRef.current) return true;
      const incomingText = item.quote !== null ? item.rawTyped : item.rawTyped || item.text;
      const currentText = draftTextRef.current;
      if (item.quote !== null && quoteRef.current !== null) return false;
      const joinedText =
        incomingText.trim() !== "" && currentText.trim() !== ""
          ? `${incomingText}\n\n${currentText}`
          : incomingText.trim() !== ""
            ? incomingText
            : currentText;
      const nextQuote = item.quote ?? quoteRef.current;
      const effectiveWire = nextQuote ? formatQuotedMessage(nextQuote.text, joinedText) : joinedText;
      if ([...effectiveWire].length > CLOUD_MESSAGE_MAX) return false;

      if (joinedText !== currentText) {
        draftTextRef.current = joinedText;
        setRestoreDraft({ seq: ++restoreSeq.current, text: joinedText, force: true });
      }
      if (item.quote !== null) {
        quoteRef.current = item.quote;
        setQuote(item.quote);
      }
      syncThreadDraft(joinedText);
      return true;
    },
    [syncThreadDraft],
  );

  const preserveDraftOrPause = useCallback(
    (item: { readonly text: string; readonly rawTyped: string; readonly quote: QuotedReply | null }, position: "prepend" | "append") => {
      if (signedOutRef.current) return;
      if (item.rawTyped.trim() === "" && item.text.trim() === "" && item.quote === null) return;
      if (tryPrependToComposer(item)) return;
      const next: CloudPausedDraft = {
        id: ++nextPausedId.current,
        text: item.text,
        rawTyped: item.rawTyped,
        quote: item.quote,
      };
      const updated = position === "prepend" ? [next, ...pausedDraftsRef.current] : [...pausedDraftsRef.current, next];
      pausedDraftsRef.current = updated;
      setPausedDrafts(updated);
      syncThreadDraft(draftTextRef.current);
    },
    [syncThreadDraft, tryPrependToComposer],
  );

  const restoreQueuedToComposer = useCallback(() => {
    const queued = queuedFollowUpRef.current;
    if (!queued) return;
    queuedFollowUpRef.current = null;
    setQueuedFollowUp(null);
    preserveDraftOrPause(queued, "append");
  }, [preserveDraftOrPause]);

  const restoreUnconfirmedEntry = useCallback(
    (entry: CompanionUnconfirmedSend) => {
      if (signedOutRef.current || !live.current) return;
      clearReloadUnconfirmedTimer();
      setReloadUnconfirmedOfflineRetry(false);
      reloadUnconfirmedRef.current = null;
      bufferedUnknownDraftRef.current = null;
      if (unknownReplyErrorEntryRef.current === entry) {
        unknownReplyErrorEntryRef.current = null;
      }
      const composerEmpty = draftTextRef.current === "" && quoteRef.current === null;
      const sameComposerText =
        draftTextRef.current === entry.text &&
        (quoteRef.current === null || quoteRef.current.text === (entry.quote ?? null));
      if (composerEmpty || sameComposerText) {
        if (entry.text !== "" && draftTextRef.current !== entry.text) {
          draftTextRef.current = entry.text;
          setRestoreDraft({ seq: ++restoreSeq.current, text: entry.text, force: true });
        }
        if (entry.quote && quoteRef.current === null) {
          const restoredQuote = { messageKey: "restored", text: entry.quote };
          quoteRef.current = restoredQuote;
          setQuote(restoredQuote);
        }
        syncThreadDraft(draftTextRef.current);
        return;
      }
      if (entry.text !== "" || entry.quote) {
        const restoredQuote = entry.quote ? { messageKey: "restored", text: entry.quote } : null;
        const nextCard: CloudPausedDraft = {
          id: ++nextPausedId.current,
          text: restoredQuote ? formatQuotedMessage(restoredQuote.text, entry.text) : entry.text,
          rawTyped: entry.text,
          quote: restoredQuote,
        };
        const updated = [nextCard, ...pausedDraftsRef.current];
        pausedDraftsRef.current = updated;
        setPausedDrafts(updated);
      }
      syncThreadDraft(draftTextRef.current);
    },
    [clearReloadUnconfirmedTimer, syncThreadDraft],
  );

  const promoteReloadUnconfirmed = useCallback(
    (next: CompanionUnconfirmedSend) => {
      const prev = reloadUnconfirmedRef.current;
      if (prev !== null && prev !== next && !(partRef.current.state === "ok" && hasSavedUnconfirmedSend(partRef.current.value.messages, prev))) {
        restoreUnconfirmedEntry(prev);
      }
      clearReloadUnconfirmedTimer();
      setReloadUnconfirmedOfflineRetry(false);
      reloadUnconfirmedRef.current = next;
    },
    [clearReloadUnconfirmedTimer, restoreUnconfirmedEntry],
  );

  const runReloadUnconfirmedSecondRead = useCallback(
    async (mine: number, erased: number, entry: CompanionUnconfirmedSend) => {
      if (
        reloadUnconfirmedInFlightRef.current ||
        signedOutRef.current ||
        !live.current ||
        mine !== reading.current ||
        reloadUnconfirmedRef.current !== entry
      ) {
        return;
      }
      reloadUnconfirmedInFlightRef.current = true;
      const startHistoryGen = historyGenRef.current;
      try {
        const read = readAnswer(await client.thread(workspace.id, thread, { limit: 50 }), threadPageOf);
        if (signedOutRef.current || !live.current || mine !== reading.current || reloadUnconfirmedRef.current !== entry) {
          return;
        }
        if (!read.ok) {
          if (read.why === "ended") {
            notifyEnded();
          } else if (read.why === "owner_only") {
            notifyOwnerOnly();
          } else {
            setReloadUnconfirmedOfflineRetry(true);
          }
          return;
        }
        setReloadUnconfirmedOfflineRetry(false);
        const applyConfirmed = () => {
          const matchedBuffered =
            bufferedUnknownDraftRef.current !== null && draftTextRef.current === bufferedUnknownDraftRef.current;
          bufferedUnknownDraftRef.current = null;
          if (matchedBuffered) {
            draftTextRef.current = "";
            setRestoreDraft({ seq: ++restoreSeq.current, text: "", force: true });
          }
          if (unknownReplyErrorEntryRef.current === entry) {
            unknownReplyErrorEntryRef.current = null;
            setReplyError(null);
          }
          dropReloadUnconfirmed(true);
          if (
            inFlightToken.current === null &&
            bufferedSentRef.current === null &&
            historyGenRef.current === startHistoryGen
          ) {
            applyPart({ state: "ok", value: { messages: [...read.value.messages], next: read.value.next } });
            keep(read.value.messages, erased);
          }
        };
        if (hasSavedUnconfirmedSend(read.value.messages, entry)) {
          applyConfirmed();
          return;
        }
        let cursor = read.value.next;
        let beyondBoundary = isUnconfirmedBoundaryBeyondPage(read.value.messages, entry, cursor !== null);
        for (let extra = 0; beyondBoundary && extra < UNCONFIRMED_MAX_EXTRA_PAGES && cursor !== null; extra += 1) {
          const olderRead = readAnswer(
            await client.thread(workspace.id, thread, { before: cursor, limit: 50 }),
            threadPageOf,
          );
          if (signedOutRef.current || !live.current || mine !== reading.current || reloadUnconfirmedRef.current !== entry) {
            return;
          }
          if (!olderRead.ok) {
            if (olderRead.why === "ended") {
              notifyEnded();
            } else if (olderRead.why === "owner_only") {
              notifyOwnerOnly();
            } else {
              setReloadUnconfirmedOfflineRetry(true);
            }
            return;
          }
          if (hasSavedUnconfirmedSend(olderRead.value.messages, entry)) {
            applyConfirmed();
            return;
          }
          const nextCursor = olderRead.value.next !== cursor ? olderRead.value.next : null;
          beyondBoundary = isUnconfirmedBoundaryBeyondPage(olderRead.value.messages, entry, nextCursor !== null);
          cursor = nextCursor;
        }
        if (beyondBoundary) {
          // Pre-send boundary scrolled past all bounded pages: cannot prove absence and cannot assume loss, so retain
          // unknown state in storage with timers stopped instead of falsely restoring or silently dropping it.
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
      applyPart,
      clearReloadUnconfirmedTimer,
      client,
      dropReloadUnconfirmed,
      keep,
      notifyEnded,
      notifyOwnerOnly,
      restoreUnconfirmedEntry,
      thread,
      workspace.id,
    ],
  );

  useEffect(() => {
    if (!reloadUnconfirmedOfflineRetry) return;
    const retry = () => {
      const entry = reloadUnconfirmedRef.current;
      if (!entry) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void runReloadUnconfirmedSecondRead(reading.current, erasedNow(), entry);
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
  }, [erasedNow, reloadUnconfirmedOfflineRetry, runReloadUnconfirmedSecondRead]);

  const load = useCallback(async () => {
    if (signedOutRef.current) return;
    const mine = ++reading.current;
    const erased = erasedNow();
    const prevScope = activeScopeRef.current;
    const nextScope = cloudThreadDraftScope(workspace.you, workspace.id, thread);
    const switchingThread =
      prevScope !== null &&
      nextScope !== null &&
      (prevScope.person !== nextScope.person || prevScope.workspace !== nextScope.workspace);
    clearReloadUnconfirmedTimer();
    setReloadUnconfirmedOfflineRetry(false);
    if (switchingThread) {
      persistUnsentDrafts(prevScope);
    }
    activeScopeRef.current = nextScope;
    inFlightToken.current = null;
    bufferedSentRef.current = null;
    bufferedUnknownDraftRef.current = null;
    unknownReplyErrorEntryRef.current = null;
    inFlightUnconfirmedRef.current = null;
    continuingRef.current = null;
    setContinuing(false);
    setContinueNotice(null);
    atEnd.current = true;
    anchor.current = null;
    setShowJump(false);
    clearDroppedWatch();
    const ctrl = streamControlRef.current;
    if (ctrl) {
      ctrl.settled = true;
      ctrl.coalescer.cancel();
      ctrl.stopCleanup?.();
      ctrl.stopCleanup = null;
      ctrl.controller.abort();
      streamControlRef.current = null;
    }
    applyPart({ state: "loading" });
    setOlder("idle");
    setSending(false);
    setReplyError(null);
    setActiveTurn(null);
    setQueuedFollowUp(null);
    queuedFollowUpRef.current = null;
    setQuoteNotice(null);
    if (switchingThread) {
      const restored = signedOutRef.current ? null : readCompanionDraft(nextScope);
      const nextText = restored?.text ?? "";
      const nextQuote = restored?.quote ? { messageKey: "restored", text: restored.quote } : null;
      const nextPaused: CloudPausedDraft[] = (restored?.paused ?? []).map((p) => ({
        id: ++nextPausedId.current,
        text: p.quote ? formatQuotedMessage(p.quote, p.text) : p.text,
        rawTyped: p.text,
        quote: p.quote ? { messageKey: "restored", text: p.quote } : null,
      }));
      reloadUnconfirmedRef.current = restored?.unconfirmed ?? null;
      draftTextRef.current = nextText;
      setRestoreDraft({ seq: ++restoreSeq.current, text: nextText, force: true });
      quoteRef.current = nextQuote;
      setQuote(nextQuote);
      pausedDraftsRef.current = nextPaused;
      setPausedDrafts(nextPaused);
    }
    const read = readAnswer(await client.thread(workspace.id, thread, { limit: 50 }), threadPageOf);
    if (signedOutRef.current || !live.current || mine !== reading.current) return;
    if (!read.ok) {
      if (read.why === "ended") notifyEnded();
      else if (read.why === "owner_only") notifyOwnerOnly();
      applyPart({ state: "failed", offline: read.why === "offline" });
      return;
    }
    applyPart({ state: "ok", value: { messages: [...read.value.messages], next: read.value.next } });
    keep(read.value.messages, erased);
    const pendingReload = reloadUnconfirmedRef.current;
    if (pendingReload !== null && !signedOutRef.current) {
      if (hasSavedUnconfirmedSend(read.value.messages, pendingReload)) {
        dropReloadUnconfirmed(true);
      } else {
        clearReloadUnconfirmedTimer();
        reloadUnconfirmedTimerRef.current = setTimeout(() => {
          reloadUnconfirmedTimerRef.current = null;
          void runReloadUnconfirmedSecondRead(mine, erased, pendingReload);
        }, CLOUD_DROPPED_RECONCILE_DELAY_MS);
      }
    }
  }, [
    applyPart,
    clearDroppedWatch,
    clearReloadUnconfirmedTimer,
    client,
    dropReloadUnconfirmed,
    erasedNow,
    keep,
    notifyEnded,
    notifyOwnerOnly,
    persistUnsentDrafts,
    runReloadUnconfirmedSecondRead,
    thread,
    workspace.id,
    workspace.you,
  ]);
  // oxlint-disable-next-line react/exhaustive-deps
  useEffect(() => void load(), [client, workspace.id, thread]);

  const isTurnActive =
    activeTurn !== null &&
    (activeTurn.phase === "sending" || activeTurn.phase === "thinking" || activeTurn.phase === "streaming");

  const earlier = async () => {
    // Not while a reply is on its way: each ends by replacing the messages held, so one would erase the other's result.
    if (signedOutRef.current || part.state !== "ok" || part.value.next === null || older === "busy" || sending || isTurnActive) return;
    const mine = reading.current;
    const erased = erasedNow();
    setOlder("busy");
    const read = readAnswer(await client.thread(workspace.id, thread, { before: part.value.next, limit: 50 }), threadPageOf);
    if (signedOutRef.current || !live.current || mine !== reading.current) return;
    if (!read.ok) {
      if (read.why === "ended") notifyEnded();
      else if (read.why === "owner_only") notifyOwnerOnly();
      setOlder("failed");
      return;
    }
    const held = new Set(part.value.messages.map((m) => m.id));
    const added = read.value.messages.filter((m) => !held.has(m.id));
    const messages = [...added, ...part.value.messages];
    if (added.length > 0 && scroller.current) {
      anchor.current = { height: scroller.current.scrollHeight, top: scroller.current.scrollTop };
    }
    setOlder("idle");
    applyPart({ state: "ok", value: { messages, next: read.value.next } });
    keep(messages, erased);
    if (reloadUnconfirmedRef.current !== null && hasSavedUnconfirmedSend(messages, reloadUnconfirmedRef.current)) {
      const matchedEntry = reloadUnconfirmedRef.current;
      const matchedBuffered =
        bufferedUnknownDraftRef.current !== null && draftTextRef.current === bufferedUnknownDraftRef.current;
      bufferedUnknownDraftRef.current = null;
      if (matchedBuffered) {
        draftTextRef.current = "";
        setRestoreDraft({ seq: ++restoreSeq.current, text: "", force: true });
      }
      if (unknownReplyErrorEntryRef.current === matchedEntry) {
        unknownReplyErrorEntryRef.current = null;
        setReplyError(null);
      }
      dropReloadUnconfirmed(true);
    }
  };

  /** Reads the chat again after a reply whose outcome is not known or not readable, without leaving the ok state: the box and
   *  the notice stay where they are, and a failed read changes nothing shown. */
  const reconcile = useCallback(
    async (
      mine: number,
      erased: number,
      stillCurrent?: () => boolean,
      onError?: (why: "ended" | "owner_only" | "offline" | "failed") => void,
    ): Promise<readonly CloudMessage[] | null> => {
      if (signedOutRef.current || !live.current || mine !== reading.current) return null;
      const read = readAnswer(await client.thread(workspace.id, thread, { limit: 50 }), threadPageOf);
      if (signedOutRef.current || !live.current || mine !== reading.current) return null;
      if (!read.ok) {
        if (read.why === "ended") notifyEnded();
        else if (read.why === "owner_only") notifyOwnerOnly();
        onError?.(read.why);
        return null;
      }
      if (stillCurrent && !stillCurrent()) return null;
      applyPart({ state: "ok", value: { messages: [...read.value.messages], next: read.value.next } });
      keep(read.value.messages, erased);
      return read.value.messages;
    },
    [applyPart, client, workspace.id, thread, notifyEnded, notifyOwnerOnly, keep],
  );

  // Reload thread after an unexpected dropped stream (immediately, once more after 30s if not yet saved,
  // and on online / focus / visibilitychange) and clear any failed/unconfirmed UI if the saved answer landed.
  const checkDroppedTurn = useCallback(
    async (watch: CloudDroppedWatch) => {
      if (signedOutRef.current || watch.reconciling || !live.current || watch.mine !== reading.current) return;
      watch.reconciling = true;
      try {
        let reconcileWhy: "ended" | "owner_only" | "offline" | "failed" | null = null;
        const refreshed = await reconcile(
          watch.mine,
          watch.erased,
          () => droppedWatchRef.current?.key === watch.key,
          (why) => {
            reconcileWhy = why;
          },
        );
        if (signedOutRef.current || !live.current || watch.mine !== reading.current || droppedWatchRef.current?.key !== watch.key) return;
        if (!refreshed) {
          if (reconcileWhy === "ended" || reconcileWhy === "owner_only") {
            clearDroppedWatch();
            setActiveTurn((cur) => (cur?.key === watch.key ? null : cur));
            return;
          }
          setActiveTurn((cur) => (cur?.key === watch.key ? { ...cur, checkingSaved: false } : cur));
          return;
        }
        // Count the dropped turn as saved ONLY when our own user message's words appear followed by a buddy answer.
        const answer = findSavedCloudAnswer(refreshed, watch.text, watch.beforeIds);
        if (answer) {
          clearDroppedWatch();
          setActiveTurn((cur) => (cur?.key === watch.key ? null : cur));
          setReplyError(null);
          if (watch.unconfirmed && reloadUnconfirmedRef.current === watch.unconfirmed) {
            dropReloadUnconfirmed(true);
          }
          clearOrSyncSettledDraft();
          setAnnounce(liveWordsRef.current.announceDone);
          return;
        }
        if (watch.unconfirmed && hasSavedUnconfirmedSend(refreshed, watch.unconfirmed)) {
          if (reloadUnconfirmedRef.current === watch.unconfirmed) dropReloadUnconfirmed(true);
        } else if (watch.timerFired && watch.unconfirmed && reloadUnconfirmedRef.current === watch.unconfirmed) {
          const hasMore = partRef.current.state === "ok" && partRef.current.value.next !== null;
          clearDroppedWatch();
          setActiveTurn((cur) => (cur?.key === watch.key ? null : cur));
          if (isUnconfirmedBoundaryBeyondPage(refreshed, watch.unconfirmed, hasMore)) {
            void runReloadUnconfirmedSecondRead(watch.mine, watch.erased, watch.unconfirmed);
            return;
          }
          setReplyError(null);
          restoreUnconfirmedEntry(watch.unconfirmed);
          return;
        }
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
          }, CLOUD_DROPPED_RECONCILE_DELAY_MS);
        }
      } finally {
        watch.reconciling = false;
      }
    },
    [clearDroppedWatch, clearOrSyncSettledDraft, dropReloadUnconfirmed, reconcile, restoreUnconfirmedEntry, runReloadUnconfirmedSecondRead],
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

  const stopActiveTurn = useCallback(() => {
    const ctrl = streamControlRef.current;
    const turn = activeTurnRef.current;
    if (!canStream || !ctrl || !turn || ctrl.settled || ctrl.userStopped) return;
    ctrl.userStopped = true;
    setActiveTurn((cur) => (cur && cur.key === turn.key ? { ...cur, stopping: true } : cur));
    restoreQueuedToComposer();
    ctrl.stopCleanup = coordinateStreamStop({
      stopRequest: () => client.stopChatTurn(workspace.id, ctrl.requestId),
      controller: ctrl.controller,
      isSettled: () => ctrl.settled,
      graceMs: STOP_GRACE_MS,
    });
  }, [canStream, client, workspace.id, restoreQueuedToComposer]);

  const sendStreamReplyRef = useRef<
    (text: string, options?: { regenerating?: boolean; explicitQuote?: QuotedReply | null; fromComposer?: boolean; rawTypedOverride?: string; fromQueue?: boolean }) => boolean
  >(() => false);

  const sendStreamReply = (
    text: string,
    options: { regenerating?: boolean; explicitQuote?: QuotedReply | null; fromComposer?: boolean; rawTypedOverride?: string; fromQueue?: boolean } = {},
  ): boolean => {
    const currentPart = partRef.current;
    if (signedOutRef.current || currentPart.state !== "ok" || older === "busy") return false;
    setQuoteNotice(null);
    setContinueNotice(null);
    const fromComposer = options.fromComposer !== false;
    const activeQuote = options.explicitQuote !== undefined ? options.explicitQuote : fromComposer ? quoteRef.current : null;
    const rawTyped = options.rawTypedOverride ?? text;
    let sendText = text;
    if (activeQuote) {
      sendText = formatQuotedMessage(activeQuote.text, text);
      if ([...sendText].length > CLOUD_MESSAGE_MAX) {
        setQuoteNotice(fill(liveWordsRef.current.quoteTooLong, { max: CLOUD_MESSAGE_MAX.toLocaleString(s.locale) }));
        return false;
      }
    }

    // 1-slot follow-up queue while a turn is already active (never starts a 2nd concurrent POST).
    if (inFlightToken.current !== null) {
      if (!fromComposer || queuedFollowUpRef.current !== null) return false;
      const queued: CloudQueuedFollowUp = { text: sendText, rawTyped, quote: activeQuote };
      queuedFollowUpRef.current = queued;
      setQueuedFollowUp(queued);
      draftTextRef.current = "";
      quoteRef.current = null;
      setQuote(null);
      syncThreadDraft("");
      return true;
    }

    const token = Symbol("cloud-send");
    inFlightToken.current = token;
    const mine = reading.current;
    const erased = erasedNow();
    const key = ++nextTurnKey.current;
    const requestId = generateRequestId();
    const regenerating = options.regenerating === true;
    const turnQuote = activeQuote;
    const beforeIds = new Set(currentPart.value.messages.map((m) => m.id));

    clearDroppedWatch();
    unknownReplyErrorEntryRef.current = null;
    setReplyError(null);
    const trackUnconfirmed = fromComposer || options.fromQueue === true;
    if (trackUnconfirmed && (rawTyped !== "" || turnQuote !== null)) {
      const knownIds = currentPart.value.messages.slice(-COMPANION_DRAFT_MAX_KNOWN_IDS).map((m) => m.id);
      inFlightUnconfirmedRef.current = {
        key,
        entry: {
          text: rawTyped,
          ...(turnQuote ? { quote: turnQuote.text } : {}),
          requestId,
          knownIds,
        },
      };
    }
    if (fromComposer) {
      draftTextRef.current = "";
      quoteRef.current = null;
      setQuote(null);
      clearOrSyncSettledDraft();
    } else if (trackUnconfirmed) {
      syncThreadDraft(draftTextRef.current);
    }

    // Strict 2-event ARIA live region: Event 1 (start).
    atEnd.current = true;
    setAnnounce(regenerating ? liveWordsRef.current.announceRetrying : liveWordsRef.current.announceStart);

    const controller = new AbortController();
    let streamedRaw = "";
    const coalescer = createStreamCoalescer((buffered) => {
      if (!live.current || mine !== reading.current || streamControlRef.current?.key !== key) return;
      setActiveTurn((cur) =>
        cur && cur.key === key
          ? { ...cur, phase: buffered.length > 0 ? "streaming" : cur.phase, streamText: buffered }
          : cur,
      );
    });
    const ctrl: CloudStreamControl = {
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
      rawTyped,
      quote: turnQuote,
      phase: "sending",
      regenerating,
      stopping: false,
      seenAt: null,
      model: null,
      streamText: "",
      committed: false,
      checkingSaved: false,
      beforeIds,
    });

    const mergeWritten = (written: readonly CloudMessage[]) => {
      const latest = partRef.current;
      if (latest.state !== "ok") return;
      const held = new Set(latest.value.messages.map((m) => m.id));
      const messages = [...latest.value.messages, ...written.filter((m) => !held.has(m.id))];
      // Update partRef synchronously so a same-tick auto-dispatched follow-up sees this exchange's committed IDs.
      applyPart({ state: "ok", value: { messages, next: latest.value.next } });
      keep(messages, erased);
    };

    const dispatchQueuedIfClean = () => {
      const queued = queuedFollowUpRef.current;
      if (!queued) return;
      if (signedOutRef.current) {
        queuedFollowUpRef.current = null;
        setQueuedFollowUp(null);
        return;
      }
      if (!live.current || mine !== reading.current) {
        restoreQueuedToComposer();
        return;
      }
      queuedFollowUpRef.current = null;
      setQueuedFollowUp(null);
      queueMicrotask(() => {
        if (signedOutRef.current) return;
        if (!live.current || mine !== reading.current) {
          queuedFollowUpRef.current = queued;
          setQueuedFollowUp(queued);
          restoreQueuedToComposer();
          return;
        }
        sendStreamReplyRef.current(queued.rawTyped, {
          fromComposer: false,
          explicitQuote: queued.quote,
          rawTypedOverride: queued.rawTyped,
          fromQueue: true,
        });
      });
    };

    void replyToTaskStream(client, workspace.id, thread, sendText, {
      requestId,
      signal: controller.signal,
      onStart: (frame) => {
        if (signedOutRef.current || !live.current || mine !== reading.current || streamControlRef.current?.key !== key) return;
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
      onDelta: (delta) => {
        if (signedOutRef.current || !live.current || mine !== reading.current || streamControlRef.current?.key !== key || !delta) return;
        streamedRaw += delta;
        coalescer.push(streamedRaw);
      },
    })
      .then(async (result) => {
        ctrl.settled = true;
        ctrl.stopCleanup?.();
        ctrl.stopCleanup = null;
        coalescer.flushNow();
        if (streamControlRef.current?.key === key) streamControlRef.current = null;
        if (signedOutRef.current || !live.current || mine !== reading.current) return;
        const ownUnconfirmed = inFlightUnconfirmedRef.current?.key === key ? inFlightUnconfirmedRef.current.entry : null;
        let clearedInFlightUnconfirmed = false;
        if (inFlightUnconfirmedRef.current?.key === key) {
          inFlightUnconfirmedRef.current = null;
          clearedInFlightUnconfirmed = true;
        }
        const syncSettledStorage = () => {
          if (draftTextRef.current === "" && queuedFollowUpRef.current === null) {
            clearOrSyncSettledDraft();
          } else if (clearedInFlightUnconfirmed && !signedOutRef.current) {
            syncThreadDraft(draftTextRef.current);
          }
        };

        const enterUnknownReconcile = () => {
          const promotedUnconfirmed = ownUnconfirmed !== null && !signedOutRef.current ? ownUnconfirmed : null;
          if (promotedUnconfirmed) promoteReloadUnconfirmed(promotedUnconfirmed);
          restoreQueuedToComposer();
          syncSettledStorage();
          const watch: CloudDroppedWatch = {
            key,
            mine,
            erased,
            text: sendText,
            beforeIds,
            unconfirmed: promotedUnconfirmed,
            reconciling: false,
            retriedOnce: false,
            timerFired: false,
          };
          droppedWatchRef.current = watch;
          setDroppedWatch(watch);
          setActiveTurn((cur) =>
            cur && cur.key === key
              ? { ...cur, phase: "failed", stopping: false, streamText: streamedRaw, checkingSaved: true }
              : cur,
          );
          void checkDroppedTurn(watch);
        };

        // Case 1: Server-side unknown/dropped outcome (including post-Stop commit failure `chat_unavailable`) ->
        // reconcile with server instead of restoring to composer or offering blind retry.
        if (!result.ok && result.kind === "unknown" && result.dropped) {
          enterUnknownReconcile();
          return;
        }

        // Case 2: User-initiated Stop aborted before server `done`.
        if (!result.ok && ctrl.userStopped && result.kind === "unknown") {
          setAnnounce(liveWordsRef.current.announceStopped);
          if (streamedRaw.trim() === "") {
            // Aborted Stop with 0 received deltas does NOT prove nothing was written (masker buffering or cross-isolate
            // Stop): keep outgoing words visible and reconcile with the server instead of restoring to composer.
            enterUnknownReconcile();
            return;
          }
          restoreQueuedToComposer();
          syncSettledStorage();
          setActiveTurn((cur) =>
            cur && cur.key === key
              ? { ...cur, phase: "stopped", stopping: false, streamText: streamedRaw, committed: false }
              : cur,
          );
          return;
        }

        // Case 3: Refusal (server definitely did not commit) — ALWAYS preserve the refused words (even auto-sent follow-ups).
        if (!result.ok && result.kind === "refused") {
          restoreQueuedToComposer();
          setAnnounce(liveWordsRef.current.announceFailed);
          setActiveTurn((cur) => (cur?.key === key ? null : cur));
          if (replyEndsSession(result.why)) notifyEnded();
          else if (result.why === "owner_only") notifyOwnerOnly();
          unknownReplyErrorEntryRef.current = null;
          setReplyError(result.why);
          preserveDraftOrPause({ text: sendText, rawTyped, quote: turnQuote }, "prepend");
          return;
        }

        // Case 4: Other unknown outcome -> reload reconciliation (no "failed" banner over saved answer).
        if (!result.ok) {
          enterUnknownReconcile();
          return;
        }

        // Case 5: Server explicitly confirmed Stop at 0 streamed chars (`committed: false`, `outcome: "stopped"`, no error).
        if (!result.committed && result.outcome === "stopped") {
          restoreQueuedToComposer();
          setActiveTurn((cur) => (cur?.key === key ? null : cur));
          setAnnounce(liveWordsRef.current.announceStopped);
          preserveDraftOrPause({ text: sendText, rawTyped, quote: turnQuote }, "prepend");
          return;
        }

        // Always replace streamed words with exact saved server messages.
        const trusted = result.thread === thread && result.written.length > 0;
        if (trusted) {
          if (reloadUnconfirmedRef.current !== null && hasSavedUnconfirmedSend(result.written, reloadUnconfirmedRef.current)) {
            dropReloadUnconfirmed(false);
            clearedInFlightUnconfirmed = true;
          }
          syncSettledStorage();
          mergeWritten(result.written);
        } else {
          // Keep `unconfirmed` persisted across `!trusted` reconcile until server receipt is confirmed or 30s re-check runs.
          const promotedUnconfirmed = ownUnconfirmed !== null && !signedOutRef.current ? ownUnconfirmed : null;
          if (promotedUnconfirmed) promoteReloadUnconfirmed(promotedUnconfirmed);
          syncSettledStorage();
          let reconcileErr: "ended" | "owner_only" | "offline" | "failed" | null = null;
          const refreshed = await reconcile(
            mine,
            erased,
            () => inFlightToken.current === token,
            (why) => {
              reconcileErr = why;
            },
          );
          if (signedOutRef.current || !live.current || mine !== reading.current) return;
          if (promotedUnconfirmed && reloadUnconfirmedRef.current === promotedUnconfirmed) {
            if (refreshed !== null && hasSavedUnconfirmedSend(refreshed, promotedUnconfirmed)) {
              dropReloadUnconfirmed(true);
            } else if (refreshed === null) {
              if (reconcileErr !== "ended" && reconcileErr !== "owner_only") setReloadUnconfirmedOfflineRetry(true);
            } else {
              reloadUnconfirmedTimerRef.current = setTimeout(() => {
                reloadUnconfirmedTimerRef.current = null;
                void runReloadUnconfirmedSecondRead(mine, erased, promotedUnconfirmed);
              }, CLOUD_DROPPED_RECONCILE_DELAY_MS);
            }
          } else if (refreshed && reloadUnconfirmedRef.current !== null && hasSavedUnconfirmedSend(refreshed, reloadUnconfirmedRef.current)) {
            dropReloadUnconfirmed(true);
          }
        }

        if (result.outcome === "stopped" || result.outcome === "stream_timeout" || result.outcome === "cut" || result.outcome === "error") {
          const endOutcome = result.outcome;
          restoreQueuedToComposer();
          setAnnounce(endOutcome === "stopped" ? liveWordsRef.current.announceStopped : liveWordsRef.current.announceFailed);
          const savedAnswer = result.written.find((m) => m.from === "buddy");
          setActiveTurn((cur) =>
            cur && cur.key === key
              ? {
                  ...cur,
                  phase: "stopped",
                  endOutcome,
                  stopping: false,
                  committed: true,
                  streamText: savedAnswer?.text ?? streamedRaw,
                }
              : cur,
          );
          return;
        }

        setActiveTurn((cur) => (cur?.key === key ? null : cur));
        setAnnounce(liveWordsRef.current.announceDone);
        if (result.outcome === "done") {
          if (inFlightToken.current === token) inFlightToken.current = null;
          dispatchQueuedIfClean();
        } else {
          restoreQueuedToComposer();
        }
      })
      .finally(() => {
        if (inFlightToken.current === token) inFlightToken.current = null;
      });

    return true;
  };
  sendStreamReplyRef.current = sendStreamReply;

  /** One legacy buffered reply (used when `client.canStream` is false). Never sent again by itself: a refusal keeps the
   *  words in the box with its reason, and an answer that never came says unknown and reads the chat again. */
  const replyBuffered = async (text: string): Promise<boolean> => {
    if (signedOutRef.current || part.state !== "ok" || sending || older === "busy") return false;
    setQuoteNotice(null);
    setContinueNotice(null);
    const activeQuote = quoteRef.current;
    let sendText = text;
    if (activeQuote) {
      sendText = formatQuotedMessage(activeQuote.text, text);
      if ([...sendText].length > CLOUD_MESSAGE_MAX) {
        setQuoteNotice(fill(liveWordsRef.current.quoteTooLong, { max: CLOUD_MESSAGE_MAX.toLocaleString(s.locale) }));
        return false;
      }
    }
    atEnd.current = true;
    const mine = reading.current;
    const erased = erasedNow();
    setSending(true);
    unknownReplyErrorEntryRef.current = null;
    setReplyError(null);
    const bufferedKey = ++nextTurnKey.current;
    const rawDraftAtSend = draftTextRef.current;
    bufferedUnknownDraftRef.current = null;
    bufferedSentRef.current = { key: bufferedKey, text: rawDraftAtSend, quote: activeQuote?.text ?? null };
    // If the person explicitly re-sent the exact buffered text left in the box after a prior unknown outcome,
    // supersede that prior pending unconfirmed entry with this fresh attempt.
    if (reloadUnconfirmedRef.current !== null && reloadUnconfirmedRef.current.text === text) {
      dropReloadUnconfirmed(false);
    }
    const bufferedUnconfirmed: CompanionUnconfirmedSend | null =
      text !== "" || activeQuote !== null
        ? {
            text,
            ...(activeQuote ? { quote: activeQuote.text } : {}),
            knownIds: part.value.messages.slice(-COMPANION_DRAFT_MAX_KNOWN_IDS).map((m) => m.id),
          }
        : null;
    if (bufferedUnconfirmed) {
      inFlightUnconfirmedRef.current = {
        key: bufferedKey,
        entry: bufferedUnconfirmed,
      };
    }
    if (activeScopeRef.current && !signedOutRef.current) {
      // Remove the dispatched message and quote from active unsent text while keeping the unconfirmed entry and paused[].
      const serializedPaused = serializePausedForStorage(pausedDraftsRef.current);
      const unconfirmed = activeUnconfirmed();
      if (serializedPaused.length > 0 || unconfirmed) {
        writeCompanionDraft(activeScopeRef.current, {
          text: "",
          ...(serializedPaused.length > 0 ? { paused: serializedPaused } : {}),
          ...(unconfirmed ? { unconfirmed } : {}),
        });
      } else {
        clearCompanionDrafts(activeScopeRef.current);
      }
    }
    let result: Awaited<ReturnType<typeof replyToTask>>;
    try {
      result = await replyToTask(client, workspace.id, thread, sendText);
    } finally {
      if (bufferedSentRef.current?.key === bufferedKey) {
        bufferedSentRef.current = null;
      }
      if (inFlightUnconfirmedRef.current?.key === bufferedKey) {
        inFlightUnconfirmedRef.current = null;
      }
    }
    if (signedOutRef.current || !live.current || mine !== reading.current) return false;
    if (!result.ok && result.kind === "refused") {
      setSending(false);
      if (replyEndsSession(result.why)) notifyEnded();
      else if (result.why === "owner_only") notifyOwnerOnly();
      unknownReplyErrorEntryRef.current = null;
      setReplyError(result.why);
      syncThreadDraft(draftTextRef.current);
      return false;
    }
    quoteRef.current = null;
    setQuote(null);
    // Never write the dispatched rawDraftAtSend back into unsent sessionStorage.text after commit, !trusted, or unknown.
    const nextText = draftTextRef.current === rawDraftAtSend ? "" : draftTextRef.current;
    // Sending stays locked through the read below, so the person cannot send the same words again before seeing whether
    // they were written, and the box stays mounted so a newer draft is never lost (CodeRabbit on #705).
    const trusted = result.ok && result.thread === thread && result.written.length > 0;
    if (result.ok && trusted) {
      const held = new Set(part.value.messages.map((m) => m.id));
      const messages = [...part.value.messages, ...result.written.filter((m) => !held.has(m.id))];
      if (reloadUnconfirmedRef.current !== null && hasSavedUnconfirmedSend(messages, reloadUnconfirmedRef.current)) {
        dropReloadUnconfirmed(false);
      }
      setSending(false);
      applyPart({ state: "ok", value: { messages, next: part.value.next } });
      keep(messages, erased);
      if (activeScopeRef.current && !signedOutRef.current) {
        // Clear `unconfirmed` immediately on commit; Composer clears matching text asynchronously after returning true.
        syncThreadDraft(nextText);
      }
      return true;
    }
    if (!result.ok) {
      unknownReplyErrorEntryRef.current = bufferedUnconfirmed;
      setReplyError("unknown");
    }
    const boxStillDispatched = rawDraftAtSend !== "" && draftTextRef.current === rawDraftAtSend;
    if (bufferedUnconfirmed && !signedOutRef.current) promoteReloadUnconfirmed(bufferedUnconfirmed);
    if (boxStillDispatched && draftTextRef.current === rawDraftAtSend) bufferedUnknownDraftRef.current = rawDraftAtSend;
    syncThreadDraft(boxStillDispatched && draftTextRef.current === rawDraftAtSend ? "" : draftTextRef.current);
    let reconcileErr: "ended" | "owner_only" | "offline" | "failed" | null = null;
    const refreshed = await reconcile(mine, erased, undefined, (why) => {
      reconcileErr = why;
    });
    if (signedOutRef.current || !live.current || mine !== reading.current) return result.ok;
    if (bufferedUnconfirmed && reloadUnconfirmedRef.current === bufferedUnconfirmed) {
      if (refreshed !== null && hasSavedUnconfirmedSend(refreshed, bufferedUnconfirmed)) {
        const clearMatchedBox =
          bufferedUnknownDraftRef.current !== null && draftTextRef.current === bufferedUnknownDraftRef.current;
        bufferedUnknownDraftRef.current = null;
        if (clearMatchedBox) {
          draftTextRef.current = "";
          setRestoreDraft({ seq: ++restoreSeq.current, text: "", force: true });
        }
        if (unknownReplyErrorEntryRef.current === bufferedUnconfirmed) {
          unknownReplyErrorEntryRef.current = null;
          setReplyError(null);
        }
        dropReloadUnconfirmed(false);
        syncThreadDraft(draftTextRef.current === rawDraftAtSend ? "" : draftTextRef.current);
      } else if (refreshed === null) {
        if (reconcileErr !== "ended" && reconcileErr !== "owner_only") setReloadUnconfirmedOfflineRetry(true);
      } else {
        reloadUnconfirmedTimerRef.current = setTimeout(() => {
          reloadUnconfirmedTimerRef.current = null;
          void runReloadUnconfirmedSecondRead(mine, erased, bufferedUnconfirmed);
        }, CLOUD_DROPPED_RECONCILE_DELAY_MS);
      }
    }
    if (live.current && mine === reading.current) setSending(false);
    return result.ok;
  };

  useEscape(visible && continueNotice !== null, () => setContinueNotice(null), "composer");
  useEscape(visible && canStream && isTurnActive && !activeTurn.stopping, stopActiveTurn, "stream");

  const attachQuote = useCallback(
    (next: QuotedReply) => {
      quoteRef.current = next;
      setQuote(next);
      setQuoteNotice(null);
      syncThreadDraft(draftTextRef.current);
      composerInput.current?.focus();
    },
    [syncThreadDraft],
  );

  const { floating: floatingQuote, applyFloating: applyFloatingQuote, clearFloating: clearFloatingQuote } = useSelectionQuote(
    scroller,
    workspace.role === "owner" && part.state === "ok",
    attachQuote,
  );

  const continueAfterStop = useCallback(async () => {
    const turn = activeTurnRef.current;
    if (continuingRef.current !== null || !turn || turn.phase !== "stopped" || inFlightToken.current !== null) return;
    const turnKey = turn.key;
    const mine = reading.current;
    const token = Symbol("cloud-continue");
    setContinueNotice(null);
    composerInput.current?.focus();
    continuingRef.current = token;
    setContinuing(true);
    try {
      if (!turn.committed) {
        const failure: { why: "ended" | "owner_only" | "offline" | "failed" | null } = { why: null };
        const refreshed = await reconcile(
          mine,
          erasedNow(),
          () => continuingRef.current === token && activeTurnRef.current?.key === turnKey && inFlightToken.current === null,
          (why) => {
            failure.why = why;
          },
        );
        if (
          signedOutRef.current ||
          !live.current ||
          mine !== reading.current ||
          continuingRef.current !== token ||
          activeTurnRef.current?.key !== turnKey ||
          inFlightToken.current !== null
        ) {
          return;
        }
        if (refreshed === null) {
          if (failure.why !== "ended" && failure.why !== "owner_only") {
            const note =
              failure.why === "offline"
                ? liveWordsRef.current.continueOffline
                : liveWordsRef.current.continueStillSaving;
            setContinueNotice(note);
            setAnnounce(note);
          }
          return;
        }
        // Only clear the local partial and send `continuePrompt` once the refreshed history actually contains
        // the stopped exchange after `turn.beforeIds`; otherwise surface a concise notice and keep actions intact.
        if (findSavedCloudAnswer(refreshed, turn.text, turn.beforeIds) === null) {
          setContinueNotice(liveWordsRef.current.continueStillSaving);
          setAnnounce(liveWordsRef.current.continueStillSaving);
          return;
        }
      }
      setActiveTurn(null);
      sendStreamReplyRef.current(liveWordsRef.current.continuePrompt, { fromComposer: false, explicitQuote: null });
    } finally {
      if (continuingRef.current === token) {
        continuingRef.current = null;
        if (live.current) setContinuing(false);
      }
    }
  }, [reconcile, erasedNow]);

  const tryAgainAfterStop = useCallback(() => {
    const turn = activeTurnRef.current;
    if (continuingRef.current !== null || !turn || turn.phase !== "stopped" || inFlightToken.current !== null) return;
    setContinueNotice(null);
    composerInput.current?.focus();
    setActiveTurn(null);
    sendStreamReplyRef.current(turn.quote !== null ? turn.rawTyped : turn.rawTyped || turn.text, {
      regenerating: true,
      fromComposer: false,
      explicitQuote: turn.quote,
      rawTypedOverride: turn.rawTyped,
    });
  }, []);

  const syncScrollState = useCallback((el: HTMLDivElement) => {
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    atEnd.current = dist <= 80;
    setShowJump(dist > 160);
  }, []);

  const lastScrollKey = `${part.state === "ok" ? (part.value.messages.at(-1)?.id ?? "") : part.state}/${activeTurn ? `${activeTurn.key}:${activeTurn.phase}:${activeTurn.streamText.length}:${activeTurn.committed}` : ""}`;
  const messageCount = part.state === "ok" ? part.value.messages.length : 0;

  // Follow new replies when the reader is at the bottom; preserve reading position when scrolled up or loading earlier pages.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || part.state !== "ok") return;
    if (anchor.current) {
      el.scrollTop = anchor.current.top + (el.scrollHeight - anchor.current.height);
      anchor.current = null;
      return;
    }
    if (atEnd.current) {
      el.scrollTop = el.scrollHeight;
      if (typeof el.scrollTo === "function") el.scrollTo({ top: el.scrollHeight });
    }
  }, [part.state, messageCount, lastScrollKey]);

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
  }, [workspace.id, thread, syncScrollState]);

  const jumpToBottom = () => {
    const el = scroller.current;
    if (!el) return;
    atEnd.current = true;
    setShowJump(false);
    el.scrollTop = el.scrollHeight;
    if (typeof el.scrollTo === "function") el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  const editQueuedFollowUp = useCallback(() => {
    const queued = queuedFollowUpRef.current;
    if (!queued) return;
    setContinueNotice(null);
    queuedFollowUpRef.current = null;
    setQueuedFollowUp(null);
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
        syncThreadDraft(draftTextRef.current);
        composerInput.current?.focus();
        return;
      }
      // Clean swap: move the current composer draft (text, quote) into the paused slot and load `target` into composer.
      const curText = draftTextRef.current;
      const curQuote = quoteRef.current;
      const curHasContent = curText.trim() !== "" || curQuote !== null;
      const next = [...pausedDraftsRef.current];
      if (curHasContent) {
        next.splice(idx, 1, {
          id: ++nextPausedId.current,
          text: curQuote ? formatQuotedMessage(curQuote.text, curText) : curText,
          rawTyped: curText,
          quote: curQuote,
        });
      } else {
        next.splice(idx, 1);
      }
      pausedDraftsRef.current = next;
      setPausedDrafts(next);
      const targetText = target.quote !== null ? target.rawTyped : target.rawTyped || target.text;
      draftTextRef.current = targetText;
      setRestoreDraft({ seq: ++restoreSeq.current, text: targetText, force: true });
      quoteRef.current = target.quote;
      setQuote(target.quote);
      setQuoteNotice(null);
      syncThreadDraft(targetText);
      composerInput.current?.focus();
    },
    [syncThreadDraft, tryPrependToComposer],
  );

  const removePausedDraft = useCallback(
    (id: number) => {
      setContinueNotice(null);
      const next = pausedDraftsRef.current.filter((p) => p.id !== id);
      pausedDraftsRef.current = next;
      setPausedDrafts(next);
      syncThreadDraft(draftTextRef.current);
      composerInput.current?.focus();
    },
    [syncThreadDraft],
  );

  const newestMine = part.state === "ok" ? (part.value.messages.findLast((m) => m.from === "owner") ?? null) : null;
  const seenId = newestMine?.seenAt !== undefined ? newestMine.id : null;
  const canOwnerQuote = workspace.role === "owner" && part.state === "ok";
  const modelAriaLabel = (model: string) => fill(safetyWords.answeredByModel, { model });

  let body: ReactNode;
  if (part.state === "ok") {
    body = (
      <>
        {part.value.next !== null && (
          <div className="pc-earlier">
            {older === "failed" && <p role="alert">{w.earlierFailed}</p>}
            <Button kind="quiet" busy={older === "busy"} busyLabel={w.readingEarlier} disabled={sending || isTurnActive} onClick={() => void earlier()} testId="cloud-earlier">
              {w.showEarlier}
            </Button>
          </div>
        )}
        {part.value.messages.length === 0 && !activeTurn && <p className="hint pf-flat">{w.noChat}</p>}
        {part.value.messages.map((message) => (
          <Message
            key={message.id}
            m={s.mac}
            w={{ manut, gaveTo: w.gaveTo }}
            message={{ ...message, key: message.id }}
            s={s}
            now={now}
            flat
            showActions={canOwnerQuote}
            quoteLabel={liveWords.quoteReply}
            onQuote={canOwnerQuote ? attachQuote : undefined}
            modelAriaLabel={modelAriaLabel}
            liveWords={liveWords}
            seen={message.id === seenId && !(activeTurn !== null && activeTurn.seenAt !== null && !activeTurn.committed)}
            seenWord={liveWords.seen}
          />
        ))}
        {activeTurn && !activeTurn.committed && (
          <div className="pc-out" data-receipt={activeTurn.phase === "failed" ? "failed" : "sending"} data-turn-phase={activeTurn.phase} data-testid="cloud-chat-outgoing">
            <article className="pf-you" aria-label={`${s.mac.you}, ${activeTurn.seenAt !== null ? liveWords.seen : liveWords.connecting}`}>
              <p className="pf-text">{activeTurn.text}</p>
            </article>
            {activeTurn.seenAt !== null ? (
              <p className="pc-receipt" data-testid="cloud-chat-seen">
                {liveWords.seen}
              </p>
            ) : (
              <p className="pc-receipt" role="status" data-testid="cloud-chat-receipt">
                {activeTurn.phase === "failed"
                  ? activeTurn.checkingSaved
                    ? liveWords.checkingSaved
                    : w.replyUnknown
                  : liveWords.connecting}
              </p>
            )}
          </div>
        )}
        {activeTurn && (activeTurn.phase === "sending" || activeTurn.phase === "thinking") && (
          <div className="pc-turn-status" aria-hidden="true" data-testid="cloud-chat-turn-status">
            <div className="pc-turn-phase" data-testid="cloud-chat-turn-phase">
              <ThinkingDots label={liveWords.thinking} silent />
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
              <p className="pc-turn-hint" data-testid="cloud-chat-slow-hint">{liveWords.verySlowHint}</p>
            ) : elapsedSec >= 10 ? (
              <p className="pc-turn-hint" data-testid="cloud-chat-slow-hint">{liveWords.slowHint}</p>
            ) : null}
          </div>
        )}
        {activeTurn && activeTurn.phase === "streaming" && (
          <article className="pf-reply pc-flat pc-streaming" data-style="flat" data-testid="cloud-chat-streaming">
            <div className="pc-who-row">
              <MemberFace member="manut" size={24} />
              <p className="pf-who">{manut}</p>
            </div>
            <div className="pf-reply-body">
              {(() => {
                const stable = stabilizeStreamingMarkdown(activeTurn.streamText, false);
                return hasRichMarkdown(stable) ? (
                  <ChatMarkdown text={stable} words={DEFAULT_MD_WORDS} highlight={highlightCode} className="pf-text" />
                ) : (
                  <p className="pf-text">{stable}</p>
                );
              })()}
            </div>
            {activeTurn.model && (
              <div className="pc-msg-acts">
                <span className="pc-model">
                  <span className="k-vh">{modelAriaLabel(activeTurn.model)}</span>
                  <span aria-hidden="true" data-testid="cloud-chat-model">{activeTurn.model}</span>
                </span>
              </div>
            )}
          </article>
        )}
        {activeTurn && activeTurn.phase === "stopped" && (
          <>
            {!activeTurn.committed && activeTurn.streamText.trim() !== "" && (
              <article className="pf-reply pc-flat" data-style="flat" data-testid="cloud-chat-partial">
                <div className="pc-who-row">
                  <MemberFace member="manut" size={24} />
                  <p className="pf-who">{manut}</p>
                </div>
                <div className="pf-reply-body">
                  {(() => {
                    const flushed = stabilizeStreamingMarkdown(activeTurn.streamText, true);
                    return hasRichMarkdown(flushed) ? (
                      <ChatMarkdown text={flushed} words={DEFAULT_MD_WORDS} highlight={highlightCode} className="pf-text" />
                    ) : (
                      <p className="pf-text">{flushed}</p>
                    );
                  })()}
                </div>
                {activeTurn.model && (
                  <div className="pc-msg-acts">
                    <span className="pc-model">
                      <span className="k-vh">{modelAriaLabel(activeTurn.model)}</span>
                      <span aria-hidden="true" data-testid="cloud-chat-model">{activeTurn.model}</span>
                    </span>
                  </div>
                )}
              </article>
            )}
            <div className="pc-turn-status" data-testid="cloud-chat-stopped-bar">
              <p className="pc-turn-hint" data-testid="cloud-chat-stopped-label">
                {stopReasonNoteFor(liveWords, activeTurn.endOutcome) ?? liveWords.stopped}
              </p>
              {continueNotice && (
                <p className="pc-turn-hint" data-testid="cloud-chat-continue-note">
                  {continueNotice}
                </p>
              )}
              <div className="pc-turn-actions">
                <button
                  type="button"
                  className="pc-turn-act"
                  disabled={continuing || isTurnActive}
                  onClick={() => void continueAfterStop()}
                  data-testid="cloud-chat-continue"
                >
                  {liveWords.continueBtn}
                </button>
                <button
                  type="button"
                  className="pc-turn-act"
                  disabled={continuing || isTurnActive}
                  onClick={tryAgainAfterStop}
                  data-testid="cloud-chat-try-again"
                >
                  {liveWords.tryAgain}
                </button>
              </div>
            </div>
          </>
        )}
        {activeTurn && activeTurn.phase === "failed" && !activeTurn.committed && activeTurn.streamText.trim() !== "" && (
          <article className="pf-reply pc-flat" data-style="flat" data-testid="cloud-chat-partial">
            <div className="pc-who-row">
              <MemberFace member="manut" size={24} />
              <p className="pf-who">{manut}</p>
            </div>
            <div className="pf-reply-body">
              {(() => {
                const flushed = stabilizeStreamingMarkdown(activeTurn.streamText, true);
                return hasRichMarkdown(flushed) ? (
                  <ChatMarkdown text={flushed} words={DEFAULT_MD_WORDS} highlight={highlightCode} className="pf-text" />
                ) : (
                  <p className="pf-text">{flushed}</p>
                );
              })()}
            </div>
          </article>
        )}
        {activeTurn && activeTurn.phase === "failed" && activeTurn.seenAt !== null && (
          <p
            className="pc-turn-hint"
            role="status"
            data-testid={activeTurn.checkingSaved ? "cloud-chat-checking-saved" : "cloud-chat-unconfirmed-drop"}
          >
            {activeTurn.checkingSaved ? liveWords.checkingSaved : w.replyUnknown}
          </p>
        )}
        {pausedDrafts.map((paused) => {
          const baseLabel = paused.quote !== null ? paused.rawTyped : paused.rawTyped || paused.text;
          const quoteCue = paused.quote ? `${liveWords.quotedPrefix} ${[...paused.quote.text].slice(0, 60).join("")}` : "";
          return (
            <div key={paused.id} className="pc-queued-card" data-testid="cloud-chat-paused">
              <span className="pc-queued-badge">{liveWords.pausedLabel}</span>
              <span className="pc-queued-text">
                {quoteCue && baseLabel ? `${quoteCue} · ${baseLabel}` : quoteCue || baseLabel}
              </span>
              <div className="pc-queued-acts">
                <button type="button" className="pc-queued-btn" onClick={() => editPausedDraft(paused.id)} data-testid="cloud-chat-paused-edit">
                  {liveWords.editQueued}
                </button>
                <button type="button" className="pc-queued-btn" onClick={() => removePausedDraft(paused.id)} data-testid="cloud-chat-paused-remove">
                  {liveWords.removeQueued}
                </button>
              </div>
            </div>
          );
        })}
        {queuedFollowUp && (() => {
          const baseLabel = queuedFollowUp.quote !== null ? queuedFollowUp.rawTyped : queuedFollowUp.rawTyped || queuedFollowUp.text;
          const quoteCue = queuedFollowUp.quote ? `${liveWords.quotedPrefix} ${[...queuedFollowUp.quote.text].slice(0, 60).join("")}` : "";
          return (
            <div className="pc-queued-card" data-testid="cloud-chat-queued">
              <span className="pc-queued-badge">{liveWords.queuedLabel}</span>
              <span className="pc-queued-text">
                {quoteCue && baseLabel ? `${quoteCue} · ${baseLabel}` : quoteCue || baseLabel}
              </span>
              <div className="pc-queued-acts">
                <button type="button" className="pc-queued-btn" onClick={editQueuedFollowUp} data-testid="cloud-chat-queued-edit">
                  {liveWords.editQueued}
                </button>
                <button type="button" className="pc-queued-btn" onClick={removeQueuedFollowUp} data-testid="cloud-chat-queued-remove">
                  {liveWords.removeQueued}
                </button>
              </div>
            </div>
          );
        })()}
      </>
    );
  } else if (part.state === "failed") {
    body = <ReadError w={w} offline={part.offline} retry={() => void load()} />;
  } else {
    body = <Skeleton label={w.loading} lines={["100%", "72%", "48%"]} />;
  }
  return (
    <>
      <div
        ref={scroller}
        className="pf-scroll pc-scroll"
        onScroll={(e) => {
          clearFloatingQuote();
          syncScrollState(e.currentTarget);
        }}
        data-testid="cloud-chat-scroll"
      >
        {floatingQuote && (
          <FloatingQuoteButton floating={floatingQuote} label={liveWords.quote} onQuote={applyFloatingQuote} />
        )}
        <div className="pf-thread" data-style="flat" data-testid="cloud-chat">
          {body}
        </div>
      </div>
      <p role="status" aria-live="polite" className="k-vh" data-testid="cloud-chat-announce">
        {announce}
      </p>
      {workspace.role === "owner" && part.state === "ok" ? (
        <footer className="pf-foot">
          {showJump && <JumpToBottomButton onClick={jumpToBottom} />}
          {replyError && (
            <p className="pc-receipt" role="status" data-testid="cloud-reply-error">
              {replyError === "unknown" ? w.replyUnknown : w.sendFailed(replyError)}
            </p>
          )}
          {quoteNotice && (
            <p className="pc-paste-note" role="alert" data-testid="cloud-quote-notice">
              {quoteNotice}
            </p>
          )}
          {canStream && isTurnActive && queuedFollowUp !== null && (
            <p className="pc-turn-hint" data-testid="cloud-queue-full-hint">
              {liveWords.queuedFullHint}
            </p>
          )}
          <div className="pf-box">
            <div className="pf-send">
              <Composer
                label={w.replyLabel}
                sendLabel={w.send}
                locked={canStream ? older === "busy" || queuedFollowUp !== null : sending}
                working={canStream && isTurnActive}
                onStop={canStream ? stopActiveTurn : undefined}
                stopLabel={activeTurn?.stopping ? liveWords.stopping : liveWords.stop}
                stopBusy={Boolean(activeTurn?.stopping)}
                canQueue={canStream && queuedFollowUp === null}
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
                        syncThreadDraft(draftTextRef.current);
                      }}
                    />
                  ) : null
                }
                inputRef={composerInput}
                initialText={initialDraft?.text ?? ""}
                restoreDraft={restoreDraft}
                onDraftChange={(nextText) => {
                  draftTextRef.current = nextText;
                  if (bufferedUnknownDraftRef.current !== null && nextText !== bufferedUnknownDraftRef.current) {
                    bufferedUnknownDraftRef.current = null;
                  }
                  setQuoteNotice(null);
                  syncThreadDraft(nextText);
                }}
                locale={s.locale}
                send={canStream ? (text) => sendStreamReply(text) : replyBuffered}
                max={CLOUD_MESSAGE_MAX}
              />
            </div>
          </div>
        </footer>
      ) : showJump && part.state === "ok" ? (
        <footer className="pf-foot">
          <JumpToBottomButton onClick={jumpToBottom} />
        </footer>
      ) : null}
    </>
  );
}

/** The newest posts that are shown, and the pinned one after them when it is older than those. */
function shownPosts(posts: readonly FeedPost[], pinned: string | undefined, count: number): FeedPost[] {
  const top = posts.slice(0, count);
  const extra = pinned && !top.some((p) => p.id === pinned) ? posts.find((p) => p.id === pinned) : undefined;
  return extra ? [...top, extra] : top;
}

/** Home's feed card: Manut's updates for the workspace, newest first, each its one sentence and when. */
export function FeedCard({ feed, words, w, s, now, retry, pinned, partial = false, open }: {
  feed: Part<FeedPost[]>;
  /** A later page of the feed failed: the posts read are drawn, with Try again beneath them. */
  partial?: boolean;
  /** The post the brief card opens to: shown even when newer posts push it past the lines shown, so opening the card lands on it. */
  pinned?: string | undefined;
  /** Where a post goes, by what it opens; a post whose place the host has not is read only. */
  open?: { has: { settings: boolean }; go: (place: FeedPlace) => void };
  words: FeedWords;
  w: CloudReadsWords;
  s: MobileStrings;
  now: number;
  retry: () => void;
}) {
  const [shown, setShown] = useState(FEED_SHOWN);
  const heading = useRef<HTMLHeadingElement>(null);
  if (feed.state === "none") return null;
  let body: ReactNode;
  if (feed.state === "loading") body = <Skeleton label={words["mfeed.loading"]} lines={["100%", "72%"]} />;
  else if (feed.state === "failed") body = <ReadError w={w} offline={feed.offline} retry={retry} testId="feed-error" />;
  else if (feed.value.length === 0) body = <p className="hint">{words["mfeed.empty"]}</p>;
  else {
    const held = feed.value.length;
    body = (
      <>
        <ul className="pf-feed" data-testid="feed-list">
          {shownPosts(feed.value, pinned, shown).map((post) => {
            const place = open ? destinationOf(post.opens, open.has) : null;
            const inner = (
              <>
                <MemberFace member={post.member} size={24} />
                <span className="pf-feed-text">
                  <span>{feedSentence(words, post)}</span>
                  <span className="pf-card-when">{whenText(s, iso(post.at), now)}</span>
                </span>
              </>
            );
            return (
              <li key={post.id} className="pf-feed-post" data-kind={post.kind}>
                {place && open ? (
                  <button type="button" className="pf-feed-open" data-testid="feed-open" data-place={place} onClick={() => open.go(place)}>
                    {inner}
                    <span className="sr-only">{PLACE_WORD(w, place)}</span>
                  </button>
                ) : (
                  inner
                )}
              </li>
            );
          })}
        </ul>
        {held > shown && (
          <Button
            kind="quiet"
            onClick={() => {
              // The last reveal removes this button, so focus goes to the feed's heading first; while more is held it stays.
              if (held <= shown + FEED_SHOWN) heading.current?.focus();
              setShown(shown + FEED_SHOWN);
            }}
            testId="feed-more"
          >
            {w.showEarlierUpdates}
          </Button>
        )}
      </>
    );
  }
  return (
    <section className="pf-card-box pf-feed-box" aria-labelledby="pf-feed-title" data-testid="home-feed">
      {/* Focusable by script only, so the morning brief's card can bring the person here (item 350a). */}
      <h3 ref={heading} id="pf-feed-title" className="pf-day" tabIndex={-1}>
        {words["mfeed.title"]}
      </h3>
      {body}
      {partial && feed.state === "ok" ? <ReadError w={w} offline={false} retry={retry} testId="feed-partial" /> : null}
    </section>
  );
}
