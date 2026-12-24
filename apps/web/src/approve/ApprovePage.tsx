import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import "@manut/ui-kit/controls.css";
import { TwoStepConfirm } from "@manut/ui-kit";
import { ApiError, isSending, useApiSetup, type ApprovalState, type ApprovalView } from "../api";
import { formatClock, langOf } from "../format";
import { Face, type FaceState } from "../ui/Face";
import { ActionButton, ActionLink, LinkActions, LinkCard, LinkPage, LinkSkeleton } from "../ui/link";
import { linkLocale } from "../ui/locale";
import { CheckIcon } from "../ui/marks";
import { useOnline } from "../ui/online";
import { whenText } from "../ui/owner";
import { ownerStrings, type OwnerStrings } from "./strings";

/// The owner's page, opened from a link in LINE. It shows one request and takes one answer. Approving may
/// first need the shop's one-time consent; once a send has begun, the page polls until it settles.
///
/// Every state is one centred card with one heading (item 331, docs/design/redesign/flows/weblinks.md, "Approve from a
/// link"): who asks, the customer's words, the exact reply, Approve first and No beside it, and a page of its own for each
/// ending. The settlement is unchanged: one answer, settled once by the API through `packages/approval-core`. The link is the
/// capability, so the page asks nobody to sign in and has no read-only state: whoever holds the link can answer it, once.

const POLL_MS = 2000;

type Phase = "loading" | "loadError" | "invalid" | "linkExpired" | "ready";
type Busy = null | "approve" | "decline" | "consent";

/// What the answer buttons need: which one is working, what went wrong, the phone's connection, and what a press does.
type Ask = { busy: Busy; error: string | null; offline: boolean };

/// The owner's web app, a page of its own where the request can be found afterwards.
const APP_PATH = "/app/";

export function ApprovePage({ token, pollMs = POLL_MS }: { token: string; pollMs?: number }) {
  const { api, mode } = useApiSetup();
  const locale = linkLocale();
  const s = ownerStrings(locale);
  const online = useOnline();
  const [phase, setPhase] = useState<Phase>("loading");
  const [view, setView] = useState<ApprovalView | null>(null);
  const [step, setStep] = useState<"card" | "consent">("card");
  const [busy, setBusy] = useState<Busy>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [alreadyAnswered, setAlreadyAnswered] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [pollAttempt, setPollAttempt] = useState(0);
  // The first press wins. State updates land after a render, so a second tap in the same moment would still
  // see enabled buttons; this ref closes that gap synchronously.
  const inFlight = useRef(false);
  // Invalidates in-flight read-only status checks when a decision begins, the link token changes, or the page unmounts,
  // so a late read can never replace a completed decision or a different request.
  const statusGen = useRef(0);

  useEffect(() => {
    let cancelled = false;
    statusGen.current += 1;
    setCheckingStatus(false);
    setPhase("loading");
    api.getApproval(token).then(
      (next) => {
        if (cancelled) return;
        setView(next);
        setPhase("ready");
      },
      (err: unknown) => {
        if (!cancelled) setPhase(phaseOf(err));
      },
    );
    return () => {
      cancelled = true;
      statusGen.current += 1;
    };
  }, [api, token, loadAttempt]);

  // While the send is under way, read the request again every two seconds until it settles. A failed read
  // just tries again; a link that stops answering leaves us unsure, and the page says so.
  useEffect(() => {
    if (phase !== "ready" || !view || !isSending(view.state)) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      api.getApproval(token).then(
        (next) => {
          if (!cancelled) setView(next);
        },
        (err: unknown) => {
          if (cancelled) return;
          if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
            setView((current) => (current ? { ...current, state: "unknown" } : current));
          } else {
            setPollAttempt((n) => n + 1);
          }
        },
      );
    }, pollMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api, token, phase, view, pollAttempt, pollMs]);

  async function sendDecision(approve: boolean): Promise<void> {
    try {
      const next = await api.decide(token, approve);
      setView(next);
      setStep("card");
    } catch (err) {
      await recoverFromDecisionError(err);
    }
  }

  async function recoverFromDecisionError(err: unknown): Promise<void> {
    if (err instanceof ApiError) {
      if (err.status === 409) {
        const decided = err.view ?? (await api.getApproval(token).catch(() => null));
        if (decided) {
          setView(decided);
          setAlreadyAnswered(true);
          setStep("card");
          return;
        }
      }
      if (err.status === 403 && err.code === "consent_required") {
        setView((current) => (current ? { ...current, needsConsent: true } : current));
        setStep("consent");
        setError(s.consentNeeded);
        return;
      }
      if (err.status === 410) return setPhase("linkExpired");
      if (err.status === 404) return setPhase("invalid");
    }
    // The answer may or may not have landed. Ask before letting the owner press again; a second press is safe
    // anyway, because the backend settles a decision once.
    try {
      const current = await api.getApproval(token);
      setView(current);
      // A withdrawn request was decided by nobody, so this press was not used either, as a 409 would have said. The
      // press's button is gone, so the ended card's heading takes the focus, with the line that says the press changed
      // nothing.
      if (current.state === "withdrawn") setAlreadyAnswered(true);
      setStep("card");
      // Still waiting, but an answer may still be on its way: the call failed, not necessarily the request. The words say
      // only that the answer could not be confirmed, for an Approve and for a No alike, and never what was or was not sent,
      // not even "not yet" or, after a No, "nothing was sent": the line stays on screen, the reply could go out a moment
      // after this read and cannot be taken back, and an earlier lost Approve can settle after a later No fails too, since
      // the first valid decision wins and an earlier call is not cancelled.
      if (current.state === "proposed") setError(s.decisionFailed);
    } catch {
      setError(s.decisionUnclear);
    }
  }

  async function checkStatus(): Promise<void> {
    if (checkingStatus || !online) return;
    const gen = ++statusGen.current;
    setCheckingStatus(true);
    try {
      const next = await api.getApproval(token);
      if (statusGen.current !== gen) return;
      setView(next);
      if (next.state !== "proposed") setError(null);
    } catch (err) {
      if (statusGen.current !== gen) return;
      if (err instanceof ApiError && err.status === 410) setPhase("linkExpired");
      else if (err instanceof ApiError && err.status === 404) setPhase("invalid");
      else setError(s.decisionUnclear);
    } finally {
      if (statusGen.current === gen) setCheckingStatus(false);
    }
  }

  async function answer(approve: boolean): Promise<void> {
    if (inFlight.current || !view) return;
    statusGen.current += 1;
    setCheckingStatus(false);
    if (approve && view.needsConsent) {
      setError(null);
      setStep("consent");
      return;
    }
    inFlight.current = true;
    setBusy(approve ? "approve" : "decline");
    setError(null);
    try {
      await sendDecision(approve);
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  async function allowAndSend(): Promise<void> {
    if (inFlight.current || !view) return;
    statusGen.current += 1;
    setCheckingStatus(false);
    inFlight.current = true;
    setBusy("consent");
    setError(null);
    try {
      let consented: ApprovalView;
      try {
        consented = await api.giveConsent(token);
      } catch (err) {
        if (err instanceof ApiError && err.status === 410) setPhase("linkExpired");
        else if (err instanceof ApiError && err.status === 404) setPhase("invalid");
        else setError(s.consentFailed);
        return;
      }
      setView(consented);
      setStep("card");
      setBusy("approve");
      await sendDecision(true);
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  // The card, and the title of the tab it is in: the page's own while the ask is open, and one for each ending.
  let title: string = s.documentTitle;
  let card: ReactNode;
  if (phase === "loading") card = <LinkSkeleton key="loading" label={s.loading} />;
  else if (phase === "loadError") {
    title = s.loadErrorTitle;
    card = (
      <LinkCard key="load-error" title={s.loadErrorTitle}>
        <p>{s.loadErrorBody}</p>
        <LinkActions>
          <ActionButton kind="primary" autoFocus onClick={() => setLoadAttempt((n) => n + 1)}>
            {s.tryAgain}
          </ActionButton>
        </LinkActions>
      </LinkCard>
    );
  } else if (phase === "invalid") {
    title = s.linkInvalidTitle;
    card = (
      <LinkCard key="invalid" title={s.linkInvalidTitle}>
        <p>{s.linkInvalidBody}</p>
      </LinkCard>
    );
  } else if (phase === "linkExpired") {
    title = s.linkExpiredTitle;
    card = (
      <LinkCard key="link-expired" title={s.linkExpiredTitle}>
        <p>{s.linkExpiredBody}</p>
      </LinkCard>
    );
  } else if (view) {
    const ask: Ask = { busy, error, offline: !online };
    const shown =
      view.state === "proposed" && step === "consent"
        ? {
            title: s.tabConsent,
            card: (
              <ConsentCard
                key="consent"
                s={s}
                view={view}
                ask={ask}
                onAllow={() => void allowAndSend()}
                onNotNow={() => {
                  setError(null);
                  setStep("card");
                }}
              />
            ),
          }
        : viewCard(s, view, ask, (approve) => void answer(approve), alreadyAnswered, () => void checkStatus(), checkingStatus);
    title = shown.title;
    card = (
      <>
        {/* A request that ended because its member was removed was answered by nobody: the line says only that the press
            changed nothing, and the card, whose heading takes the focus, says why it ended. */}
        {alreadyAnswered && view.state !== "proposed" && (
          <div className="banner info" role="status">
            <span className="grow">
              {view.state === "withdrawn" ? s.endedBeforeAnswer : alreadyAnsweredText(s, view)}
              {approvedStates.has(view.state) ? ` ${s.nothingSentTwice}` : ""}
            </span>
          </div>
        )}
        {shown.card}
      </>
    );
  }

  return (
    <LinkPage title={title} locale={locale} practice={mode === "fake" ? s.practiceMode : null}>
      {card}
    </LinkPage>
  );
}

const approvedStates = new Set<ApprovalState>(["approved", "dispatching", "confirmed", "failed", "unknown"]);

/// The helper who decided, when one did. Anything but a name (an empty string, a stray value) reads as the owner's own
/// decision, which is what the page said before helpers could decide.
function helperOf(view: ApprovalView): string | null {
  return typeof view.decidedByHelper === "string" && view.decidedByHelper.trim() ? view.decidedByHelper : null;
}

function clockOf(s: OwnerStrings, view: ApprovalView): string | null {
  return view.decidedAt ? formatClock(view.decidedAt, s.locale) : null;
}

/// The banner over an outcome the owner's own press did not decide: who did, when known, and when.
function alreadyAnsweredText(s: OwnerStrings, view: ApprovalView): string {
  const helper = helperOf(view);
  return helper
    ? s.alreadyAnsweredBy(helper, approvedStates.has(view.state), clockOf(s, view))
    : s.alreadyAnswered(clockOf(s, view));
}

function phaseOf(err: unknown): Phase {
  if (err instanceof ApiError && err.status === 404) return "invalid";
  if (err instanceof ApiError && err.status === 410) return "linkExpired";
  return "loadError";
}

/// Who is asking: the member's face and their line, "Nam, sales chat".
function Asker({ s, view, face }: { s: OwnerStrings; view: ApprovalView; face: FaceState }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <Face name={view.memberName} state={face} />
      <span className="mut" style={{ fontSize: 13 }}>
        {s.memberLine(view.memberName, view.memberRole)}
      </span>
    </div>
  );
}

function CustomerQuote({ s, view }: { s: OwnerStrings; view: ApprovalView }) {
  return (
    <figure style={{ margin: 0, paddingLeft: 12, borderLeft: "3px solid var(--line)" }}>
      <figcaption className="mut" style={{ fontSize: 12.5, fontWeight: 500 }}>
        {s.customerWrote(view.customerName)}
      </figcaption>
      <blockquote
        lang={langOf(view.customerMessage)}
        style={{ margin: "2px 0 0", fontSize: 15, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
      >
        {view.customerMessage}
      </blockquote>
    </figure>
  );
}

function ReplyQuote({ label, text }: { label: string; text: string }) {
  return (
    <div style={{ padding: "12px 14px", borderRadius: "var(--rad)", background: "var(--soft)" }}>
      <div className="mut" style={{ fontSize: 12.5, fontWeight: 500 }}>
        {label}
      </div>
      <p
        className="prose"
        lang={langOf(text)}
        data-testid="reply-text"
        style={{ margin: "4px 0 0", fontSize: 16, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
      >
        {text}
      </p>
    </div>
  );
}

/// The way into the owner's web app that every ending offers, as a quiet link: the request is there afterwards.
function OpenApp({ s }: { s: OwnerStrings }) {
  return (
    <LinkActions>
      <ActionLink kind="quiet" href={APP_PATH}>
        {s.openApp}
      </ActionLink>
    </LinkActions>
  );
}

/// A request's state as a card: its heading, which is also its tab's title (and which names no customer in the tab), and the
/// card that says it. `pressed` is true when the card replaces the buttons the owner just pressed, because the press found
/// the request answered or ended already.
function viewCard(
  s: OwnerStrings,
  view: ApprovalView,
  ask: Ask,
  onAnswer: (approve: boolean) => void,
  pressed = false,
  onCheckStatus?: () => void,
  checkingStatus = false,
): { title: string; card: ReactNode } {
  const customer = view.customerName;
  const reply = <ReplyQuote label={s.replyLabel(view.memberName)} text={view.replyText} />;
  const helper = helperOf(view);
  const clock = clockOf(s, view);
  // Who answered and when. A helper's decision always says so, on every outcome, since the owner did not make it; the
  // owner's own answer keeps the plain time it showed before, on the outcomes that showed one.
  const byHelper = helper ? (
    <p className="hint">{approvedStates.has(view.state) ? s.approvedBy(helper, clock) : s.declinedBy(helper, clock)}</p>
  ) : null;
  const answeredAt = byHelper ?? (clock ? <p className="hint">{s.answeredAt(clock)}</p> : null);

  switch (view.state) {
    case "proposed":
      return {
        title: s.documentTitle,
        card: (
          <AskCard
            key="ask"
            s={s}
            view={view}
            ask={ask}
            onAnswer={onAnswer}
            {...(onCheckStatus ? { onCheckStatus } : {})}
            checkingStatus={checkingStatus}
          />
        ),
      };
    case "approved":
    case "dispatching":
      return {
        title: s.tabSending,
        card: (
          <LinkCard key="sending" title={s.sendingTitle(customer)} shop={view.shopName} ring tag={<span className="tag run">{s.sendingTag}</span>}>
            <Asker s={s} view={view} face="do" />
            {reply}
            {byHelper}
            <p className="hint" data-testid="approve-delivery-stages">
              {s.stageAccepted}
            </p>
            <p className="hint">{s.sendingHint}</p>
          </LinkCard>
        ),
      };
    case "confirmed":
      return {
        title: s.tabSent,
        card: (
          <LinkCard
            key="sent"
            title={s.sentTitle(view.memberName, customer)}
            shop={view.shopName}
            tag={
              <span className="tag ok">
                <CheckIcon />
                {s.sentTag}
              </span>
            }
          >
            <Asker s={s} view={view} face="done" />
            <ReplyQuote label={s.sentLabel} text={view.replyText} />
            <p className="hint" data-testid="approve-delivery-stages">
              {s.stageDelivered}
            </p>
            {answeredAt}
            <OpenApp s={s} />
          </LinkCard>
        ),
      };
    case "rejected":
      return {
        title: s.tabDeclined,
        card: (
          <LinkCard
            key="declined"
            title={helper ? s.helperDeclinedTitle(helper, customer) : s.declinedTitle(customer)}
            shop={view.shopName}
            tag={<span className="tag">{s.declinedTag}</span>}
          >
            <Asker s={s} view={view} face="idle" />
            {!helper && <p className="hint">{s.declinedHint(view.memberName)}</p>}
            {answeredAt}
            <OpenApp s={s} />
          </LinkCard>
        ),
      };
    case "expired":
      return {
        title: s.tabExpired,
        card: (
          <LinkCard
            key="expired"
            title={s.expiredTitle(view.memberName, customer)}
            shop={view.shopName}
            tag={<span className="tag">{s.expiredTag}</span>}
          >
            <Asker s={s} view={view} face="idle" />
            <OpenApp s={s} />
          </LinkCard>
        ),
      };
    case "withdrawn":
      return {
        title: s.tabWithdrawn,
        card: (
          <LinkCard
            key="withdrawn"
            title={s.withdrawnTitle(view.memberName, customer)}
            shop={view.shopName}
            tag={<span className="tag">{s.withdrawnTag}</span>}
            focusTitle={pressed}
          >
            <Asker s={s} view={view} face="idle" />
            <OpenApp s={s} />
          </LinkCard>
        ),
      };
    case "failed":
      return {
        title: s.tabFailed,
        card: (
          <LinkCard
            key="failed"
            title={helper ? s.helperFailedTitle(helper, customer) : s.failedTitle(customer)}
            shop={view.shopName}
            tag={<span className="tag err">{s.failedTag}</span>}
          >
            <Asker s={s} view={view} face="stuck" />
            {reply}
            <p className="hint">{s.failedHint(view.memberName)}</p>
            <OpenApp s={s} />
          </LinkCard>
        ),
      };
    case "unknown":
      return {
        title: s.tabUnknown,
        card: (
          <LinkCard key="unknown" title={s.unknownTitle} shop={view.shopName} tag={<span className="tag warn">{s.unknownTag}</span>}>
            <Asker s={s} view={view} face="stuck" />
            {reply}
            {byHelper}
            {ask.error && (
              <div className="banner err" role="alert">
                <span className="grow">{ask.error}</span>
              </div>
            )}
            {onCheckStatus && (
              <LinkActions>
                <a
                  href="#check-status"
                  className="btn dark"
                  style={{ minHeight: 44 }}
                  aria-disabled={ask.offline || checkingStatus || undefined}
                  aria-busy={checkingStatus || undefined}
                  data-testid="approve-check-status"
                  onClick={(e) => {
                    e.preventDefault();
                    if (!ask.offline && !checkingStatus) onCheckStatus();
                  }}
                >
                  {checkingStatus ? s.checkingStatus : s.checkStatus}
                </a>
              </LinkActions>
            )}
            <OpenApp s={s} />
          </LinkCard>
        ),
      };
  }
}

/// The ask: who asks, the customer's words, the exact reply, and the two answers, Approve first. Both are off while an answer
/// is on its way, so the first press is the only one, and while the phone is offline, with the reason beside them. There is
/// no focus on Approve as the card opens: a send cannot be unsent, so a key pressed by accident must not be able to make it.
function AskCard({
  s,
  view,
  ask,
  onAnswer,
  onCheckStatus,
  checkingStatus = false,
}: {
  s: OwnerStrings;
  view: ApprovalView;
  ask: Ask;
  onAnswer: (approve: boolean) => void;
  onCheckStatus?: () => void;
  checkingStatus?: boolean;
}) {
  const id = useId();
  const offlineId = `${id}-offline`;
  const checkId = `${id}-check`;
  const working = ask.busy !== null;
  const [twoStepOpen, setTwoStepOpen] = useState(false);
  const confirmKey = `${view.shopName}:${view.customerName}:${view.replyText}:${view.state}`;
  return (
    <LinkCard title={s.consequence(view.customerName)} shop={view.shopName} tag={<span className="tag">{s.kindLineReply}</span>}>
      <Asker s={s} view={view} face="ask" />
      <p id={checkId} className="hint" style={{ margin: 0 }} data-testid="approve-check-recipient">
        {s.checkRecipient(view.customerName, s.kindLineReply)}
      </p>
      <CustomerQuote s={s} view={view} />
      <ReplyQuote label={s.replyLabel(view.memberName)} text={view.replyText} />
      {ask.error && (
        <div className="banner err" role="alert">
          <span className="grow">{ask.error}</span>
        </div>
      )}
      {ask.error === s.decisionUnclear && onCheckStatus && (
        <LinkActions>
          <ActionButton
            busy={checkingStatus}
            busyLabel={s.checkingStatus}
            disabled={working || ask.offline || checkingStatus}
            onClick={onCheckStatus}
            data-testid="approve-check-status"
          >
            {s.checkStatus}
          </ActionButton>
        </LinkActions>
      )}
      {ask.offline && (
        <div className="banner warn" role="status" id={offlineId}>
          <span className="grow">{s.offline}</span>
        </div>
      )}
      <LinkActions>
        <ActionButton
          kind="primary"
          busy={ask.busy === "approve"}
          busyLabel={s.approving}
          disabled={working || ask.offline}
          aria-describedby={ask.offline ? offlineId : undefined}
          onClick={() => onAnswer(true)}
        >
          {s.approve}
        </ActionButton>
        <ActionButton
          busy={ask.busy === "decline"}
          busyLabel={s.declining}
          disabled={working || ask.offline}
          aria-describedby={ask.offline ? offlineId : undefined}
          onClick={() => onAnswer(false)}
        >
          {s.no}
        </ActionButton>
      </LinkActions>
      <details open={twoStepOpen} style={{ marginTop: 4 }} data-testid="approve-two-step-disclosure">
        <summary
          className="mut"
          style={{ minHeight: 44, display: "flex", alignItems: "center", cursor: "pointer", fontSize: 13 }}
          data-testid="approve-two-step-summary"
          onClick={(e) => {
            e.preventDefault();
            setTwoStepOpen((open) => !open);
          }}
        >
          {s.twoStepConfirm}
        </summary>
        {twoStepOpen && (
          <div style={{ paddingTop: 8 }}>
            <TwoStepConfirm
              confirmKey={confirmKey}
              onConfirm={() => onAnswer(true)}
              disabled={working || ask.offline}
              busy={ask.busy === "approve"}
              busyLabel={s.approving}
              holdLabel={s.holdToConfirm}
              holdingLabel={s.holdingLabel}
              releaseLabel={s.releaseLabel}
              stepOneLabel={s.twoStepConfirm}
              stepTwoLabel={s.confirmSend}
              cancelLabel={s.cancelConfirm}
              cancelledLabel={s.confirmCancelled}
              disarmedLabel={s.confirmDisarmed}
              armedAnnouncement={s.armedAnnouncement}
              describedBy={ask.offline ? offlineId : checkId}
              testId="approve-confirm"
              minTouch
            />
          </div>
        )}
      </details>
      <p className="hint">{s.expiresHint(whenText(s, view.expiresAt))}</p>
    </LinkCard>
  );
}

/// The shop's one-time permission to send from its LINE account, asked before its first approved reply. Allowing gives it
/// and sends this reply in one press; Not now goes back to the ask with nothing sent.
function ConsentCard({
  s,
  view,
  ask,
  onAllow,
  onNotNow,
}: {
  s: OwnerStrings;
  view: ApprovalView;
  ask: Ask;
  onAllow: () => void;
  onNotNow: () => void;
}) {
  const id = useId();
  const offlineId = `${id}-offline`;
  const working = ask.busy !== null;
  return (
    <LinkCard title={s.consentTitle(view.shopName)}>
      <p>{s.consentIntro(view.memberName, view.shopName)}</p>
      <ul>
        {s.consentPoints(view.shopName).map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
      <ReplyQuote label={s.replyLabel(view.memberName)} text={view.replyText} />
      {ask.error && (
        <div className="banner warn" role="alert">
          <span className="grow">{ask.error}</span>
        </div>
      )}
      {ask.offline && (
        <div className="banner warn" role="status" id={offlineId}>
          <span className="grow">{s.offline}</span>
        </div>
      )}
      <LinkActions>
        <ActionButton
          kind="primary"
          busy={ask.busy === "consent"}
          busyLabel={s.consentAllowing}
          disabled={working || ask.offline}
          aria-describedby={ask.offline ? offlineId : undefined}
          onClick={onAllow}
        >
          {s.consentAllow}
        </ActionButton>
        <ActionButton disabled={working} onClick={onNotNow}>
          {s.consentNotNow}
        </ActionButton>
      </LinkActions>
    </LinkCard>
  );
}
