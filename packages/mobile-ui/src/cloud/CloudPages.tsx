// The phone's screens drawn from the workspace's reads (item 341e): the Manut tab's lifelong conversation with the requests
// that wait in it, a chat kept in the cloud, and Home's feed card. Each draws what it was handed; a read that failed says so
// in one plain line with Try again, never a blank screen, and nothing is read again until the person presses it.
//
// A request is answered only by its own buttons, once: they go while the answer is on its way, the outcome stays on the
// card, and a person whose role may not decide its kind (approval-core's `mayDecide`, for a helper) sees who it waits for
// instead. The answer goes through the shared client's decision route, which settles it through approval-core.
import { whenText } from "@manut/format";
import { Button, Pulse, Skeleton, Tag } from "@manut/ui-kit";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Composer } from "../chat/Composer";
import "./cloud.css";
import "./given.css";
import { MemberFace } from "../frame/Face";
import { keepRead, offlineErasures, type OfflineStore } from "../offline/model";
import type { MobileStrings } from "../strings/frame";
import type { CloudReadsWords } from "../strings/cloudReads";
import { choicesOf, detailOf, type Outcome, type ShopApproval } from "./asks";
import type { CloudClient, CloudWorkspace } from "./client";
import { briefsOf, threadWithBriefs, type Brief } from "./brief";
import { givenMemberName, isGivenMessage, type MessageJob } from "./given";
import { destinationOf, feedSentence, readAnswer, replyEndsSession, replyToTask, threadPageOf, type CloudMessage, type FeedPlace, type FeedPost, type FeedWords, type TaskReplyRefusal } from "./reads";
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
function Message({ m, w, message, s, now, flat = false }: { m: MobileStrings["mac"]; w: { manut: string; gaveTo: (who: string) => string }; message: { key: string; from: "owner" | "buddy"; text: string; at: number; job?: MessageJob }; s: MobileStrings; now: number; flat?: boolean }) {
  const when = whenText(s, iso(message.at), now);
  if (message.from === "owner") {
    return (
      <article className="pf-you" aria-label={`${m.you}, ${when}`} data-message={message.key}>
        <p className="pf-text">{message.text}</p>
      </article>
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
          <p className="pf-text">{message.text}</p>
        </div>
      </article>
    );
  }
  return (
    <article className="pf-reply pc-bubbled" aria-label={`${w.manut}, ${when}`} data-message={message.key} data-style="bubble">
      <div className="pc-bubble">
        <p className="pf-text">{message.text}</p>
      </div>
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

/** A chat kept in the cloud, read a page at a time (newest first, Show earlier messages for the pages before), and kept in
 *  the offline copy as each page is read. It is read here and written from where it was started. */
export function CloudChatPage({ client, workspace, thread, title, w, s, manut, now, offline, keepWords, reason, ended, clock = Date.now }: {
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
}) {
  const [part, setPart] = useState<Part<{ messages: CloudMessage[]; next: string | null }>>({ state: "loading" });
  const [older, setOlder] = useState<"idle" | "busy" | "failed">("idle");
  const [sending, setSending] = useState(false);
  // Why the last reply was not taken, or "unknown" when no answer came; the box keeps the words either way.
  const [replyError, setReplyError] = useState<TaskReplyRefusal | "unknown" | null>(null);
  const live = useRef(true);
  // Which workspace and chat a read was made for: each load starts a new one, so an answer to the previous workspace's or
  // chat's request that finishes last is dropped and never shown or kept under the current ones.
  const reading = useRef(0);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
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
  const load = useCallback(async () => {
    const mine = ++reading.current;
    const erased = erasedNow();
    setPart({ state: "loading" });
    setOlder("idle");
    setSending(false);
    setReplyError(null);
    const read = readAnswer(await client.thread(workspace.id, thread, { limit: 50 }), threadPageOf);
    if (!live.current || mine !== reading.current) return;
    if (!read.ok) {
      if (read.why === "ended") ended();
      setPart({ state: "failed", offline: read.why === "offline" });
      return;
    }
    setPart({ state: "ok", value: { messages: [...read.value.messages], next: read.value.next } });
    keep(read.value.messages, erased);
  }, [client, workspace.id, thread, ended, keep, erasedNow]);
  // oxlint-disable-next-line react/exhaustive-deps
  useEffect(() => void load(), [client, workspace.id, thread]);
  const earlier = async () => {
    // Not while a reply is on its way: each ends by replacing the messages held, so one would erase the other's result.
    if (part.state !== "ok" || part.value.next === null || older === "busy" || sending) return;
    const mine = reading.current;
    const erased = erasedNow();
    setOlder("busy");
    const read = readAnswer(await client.thread(workspace.id, thread, { before: part.value.next, limit: 50 }), threadPageOf);
    if (!live.current || mine !== reading.current) return;
    if (!read.ok) {
      if (read.why === "ended") ended();
      setOlder("failed");
      return;
    }
    const held = new Set(part.value.messages.map((m) => m.id));
    const messages = [...read.value.messages.filter((m) => !held.has(m.id)), ...part.value.messages];
    setOlder("idle");
    setPart({ state: "ok", value: { messages, next: read.value.next } });
    keep(messages, erased);
  };
  /** One reply, once. It is never sent again by itself: a refusal keeps the words in the box with its reason, and an answer
   *  that never came is said as unknown and the chat is read again, so the person sees whether it was written. */
  const reply = async (text: string): Promise<boolean> => {
    if (part.state !== "ok" || sending || older === "busy") return false;
    const mine = reading.current;
    const erased = erasedNow();
    setSending(true);
    setReplyError(null);
    const result = await replyToTask(client, workspace.id, thread, text);
    if (!live.current || mine !== reading.current) return false;
    if (!result.ok && result.kind === "refused") {
      setSending(false);
      if (replyEndsSession(result.why)) ended();
      setReplyError(result.why);
      return false;
    }
    // Sending stays locked through the read below, so the person cannot send the same words again before seeing whether
    // they were written, and the box stays mounted so a newer draft is never lost (CodeRabbit on #705).
    const trusted = result.ok && result.thread === thread && result.written.length > 0;
    if (result.ok && trusted) {
      // The words are written. What the server wrote is added by id.
      const held = new Set(part.value.messages.map((m) => m.id));
      const messages = [...part.value.messages, ...result.written.filter((m) => !held.has(m.id))];
      setSending(false);
      setPart({ state: "ok", value: { messages, next: part.value.next } });
      keep(messages, erased);
      return true;
    }
    if (!result.ok) setReplyError("unknown");
    await reconcile(mine, erased);
    if (live.current && mine === reading.current) setSending(false);
    return result.ok;
  };
  /** Reads the chat again after a reply whose outcome is not known or not readable, without leaving the ok state: the box and
   *  the notice stay where they are, and a failed read changes nothing shown. */
  const reconcile = async (mine: number, erased: number) => {
    const read = readAnswer(await client.thread(workspace.id, thread, { limit: 50 }), threadPageOf);
    if (!live.current || mine !== reading.current) return;
    if (!read.ok) {
      if (read.why === "ended") ended();
      return;
    }
    setPart({ state: "ok", value: { messages: [...read.value.messages], next: read.value.next } });
    keep(read.value.messages, erased);
  };
  let body: ReactNode;
  if (part.state === "ok") {
    body = (
      <>
        {part.value.next !== null && (
          <div className="pc-earlier">
            {older === "failed" && <p role="alert">{w.earlierFailed}</p>}
            <Button kind="quiet" busy={older === "busy"} busyLabel={w.readingEarlier} disabled={sending} onClick={() => void earlier()} testId="cloud-earlier">
              {w.showEarlier}
            </Button>
          </div>
        )}
        {part.value.messages.length === 0 && <p className="hint pf-flat">{w.noChat}</p>}
        {part.value.messages.map((message) => (
          <Message key={message.id} m={s.mac} w={{ manut, gaveTo: w.gaveTo }} message={{ ...message, key: message.id }} s={s} now={now} flat />
        ))}
      </>
    );
  } else if (part.state === "failed") {
    body = <ReadError w={w} offline={part.offline} retry={() => void load()} />;
  } else {
    body = <Skeleton label={w.loading} lines={["100%", "72%", "48%"]} />;
  }
  return (
    <>
      <div className="pf-scroll pc-scroll">
        <div className="pf-thread" data-style="flat" data-testid="cloud-chat">
          {body}
        </div>
      </div>
      {workspace.role === "owner" && part.state === "ok" && (
        <footer className="pf-foot">
          {replyError && (
            <p className="pc-receipt" role="status" data-testid="cloud-reply-error">
              {replyError === "unknown" ? w.replyUnknown : w.sendFailed(replyError)}
            </p>
          )}
          <div className="pf-box">
            <div className="pf-send">
              <Composer label={w.replyLabel} sendLabel={w.send} locked={sending} send={reply} max={CLOUD_MESSAGE_MAX} />
            </div>
          </div>
        </footer>
      )}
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
