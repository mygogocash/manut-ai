// One approval request card shared by `/app/` and the iPhone app's Manut tab (item 342c): who asks and where, what approving
// does in one sentence, and the exact words or action it names, then Approve and Decline for someone who may decide it.
// What a request shows is its own: a LINE reply's text exactly as it will be sent, or the control plane's sentence for a
// browser write or Ton's books, never words this app makes up. The view uses no hooks, so a test can call it as a plain
// function.
import { isUnknown, mayDecide, type OptionEffect } from "@manut/approval-core";
import { whenText } from "@manut/format";
import { OWNER_CARD as CARD, OWNER_TOUCH as TOUCH, Pulse, TwoStepConfirm } from "@manut/ui-kit";
import { useState, type ReactNode } from "react";
import type { AppStrings } from "../strings/app";
import { answerable, detailOf, optionFor, outcomeSettles, type Outcome } from "./asks";
import { whoDecided, type Ask, type NeedsRead } from "./needs";

export type Tone = "ok" | "info" | "warn" | "err";

/** Thai text gets `lang="th"` so it is read and shaped as Thai; anything else is left to the page language. */
export function langOf(text: string): "th" | undefined {
  return /[\u0E00-\u0E7F]/.test(text) ? "th" : undefined;
}

function CheckIcon() {
  return (
    <svg className="ic" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

/** Disclosure holding the shared TwoStepConfirm control so `AskCard` itself stays hook-free (item #1152, UX B01). */
function AccessibleConfirmDisclosure({
  s,
  confirmKey,
  disabled,
  busy,
  describedBy,
  onConfirm,
}: {
  s: AppStrings;
  confirmKey: string;
  disabled: boolean;
  busy: boolean;
  describedBy: string;
  onConfirm: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details open={open} data-testid="ask-two-step-disclosure">
      <summary
        className="mut"
        style={{ minHeight: 44, display: "flex", alignItems: "center", cursor: "pointer", fontSize: 13 }}
        data-testid="ask-two-step-summary"
        onClick={(e) => {
          e.preventDefault();
          setOpen((was) => !was);
        }}
      >
        {s.confirm.twoStepConfirm}
      </summary>
      {open && (
        <div style={{ paddingTop: 8 }}>
          <TwoStepConfirm
            confirmKey={confirmKey}
            onConfirm={onConfirm}
            disabled={disabled}
            busy={busy}
            busyLabel={s.approving}
            holdLabel={s.confirm.holdToConfirm}
            holdingLabel={s.confirm.holdingLabel}
            releaseLabel={s.confirm.releaseLabel}
            stepOneLabel={s.confirm.twoStepConfirm}
            stepTwoLabel={s.confirm.confirmSend}
            cancelLabel={s.confirm.cancelConfirm}
            cancelledLabel={s.confirm.confirmCancelled}
            disarmedLabel={s.confirm.confirmDisarmed}
            armedAnnouncement={s.confirm.armedAnnouncement}
            describedBy={describedBy}
            testId="ask-confirm"
            minTouch
          />
        </div>
      )}
    </details>
  );
}

/** The words a request shows: its tag, what approving it does, and its exact words with what they are. */
export function askParts(s: AppStrings, ask: Ask): { tag: string; consequence: string; label: string | null; words: string; recipient: string | null } {
  const request = ask.approval.record.request;
  const kind = isUnknown(request.kind) ? request.kind.raw : request.kind;
  const detail = detailOf(request);
  const operation = detail.operationType;
  const tag = s.kindTag(kind, operation);
  const consequence = s.consequence(kind, operation);
  const to = detail.recipient || detail.targetResourceId || null;
  if (operation === "line.message.push" && detail.text !== undefined) return { tag, consequence, label: s.replyLabel, words: detail.text, recipient: to };
  if (detail.text !== undefined && detail.text.trim() !== "") return { tag, consequence, label: s.sentenceLabel, words: detail.text, recipient: to };
  if (operation && detail.targetResourceId) return { tag, consequence, label: null, words: s.otherAction(operation, detail.targetResourceId), recipient: null };
  return { tag, consequence, label: null, words: operation || kind, recipient: null };
}

/** What an outcome says, and how it looks. In Practice (`practice`) an approved send is never "sent": the practice backend
 *  sends nothing, and the page must not say it did. */
export function outcomeWords(s: AppStrings, outcome: Outcome, ask: Ask, now: number = Date.now(), practice = false): { text: string; tone: Tone } {
  const request = ask.approval.record.request;
  const kind = isUnknown(request.kind) ? request.kind.raw : request.kind;
  const line = detailOf(request).operationType === "line.message.push";
  const when = (ms: number | null) => (ms === null ? null : whenText(s, new Date(ms).toISOString(), now));
  switch (outcome.kind) {
    case "decided":
      if (!outcome.approved) return { text: s.declined, tone: "info" };
      if (outcome.action === "confirmed") return { text: practice ? s.practiceSent : s.sent, tone: "ok" };
      if (outcome.action === "failed") return { text: s.sendFailed(line), tone: "err" };
      if (outcome.action === "unknown") return { text: s.sendUnknown, tone: "warn" };
      return { text: s.sending, tone: "info" };
    case "already": {
      const approved = request.options.some((option) => option.id === outcome.decision.optionId && option.effect === "approve");
      const text = s.already(whoDecided(outcome.decision, ask.shop), approved, when(outcome.decision.decidedAt || null));
      return { text: approved ? `${text} ${s.nothingSentTwice}` : text, tone: "info" };
    }
    case "changed":
      return { text: s.changed, tone: "warn" };
    case "superseded":
      return { text: s.superseded(outcome.reason), tone: "info" };
    case "expired":
      return { text: s.expired(when(outcome.at)), tone: "info" };
    case "not_permitted":
      return { text: `${s.ownerOnly(kind)} ${s.waitsFor(ask.shop.ownerName)}`, tone: "warn" };
    case "not_offered":
      return { text: s.notOffered, tone: "warn" };
    case "consent_required":
      return { text: s.consentRequired(ask.shop.name), tone: "warn" };
    case "switched_off":
      return { text: s.switchedOff, tone: "warn" };
    case "gone":
      return { text: s.gone, tone: "info" };
    case "session_ended":
      return { text: s.shopNotReady, tone: "warn" };
    case "left":
      return { text: s.shopLeft(ask.shop.name, outcome.left.why, when(outcome.left.at)), tone: "err" };
    case "unclear":
      return { text: s.unclear, tone: "warn" };
  }
}

/** How an answered request reads in "Answered lately": who decided and when, or that nobody did in time. */
export function answeredWords(s: AppStrings, ask: Ask, now: number = Date.now()): string {
  const standing = ask.approval.standing;
  const when = (ms: number) => whenText(s, new Date(ms).toISOString(), now);
  if (standing.state === "decided") {
    const approved = ask.approval.record.request.options.some((option) =>
      option.id === standing.decision.optionId && option.effect === "approve");
    return s.answeredBy(whoDecided(standing.decision, ask.shop), approved, standing.decision.decidedAt ? when(standing.decision.decidedAt) : null);
  }
  if (standing.state === "expired") return s.ranOut(standing.expiredAt ? when(standing.expiredAt) : null);
  return s.noLongerAsked;
}

export function AskCard({
  s,
  ask,
  outcome,
  busy,
  live,
  waiting = false,
  holdUnclear = false,
  onAnswer,
  onCheckStatus,
  checkingStatus = false,
  now = Date.now(),
  extra = null,
}: {
  s: AppStrings;
  ask: Ask;
  /** What the person's answer came to, once they answered. */
  outcome: { outcome: Outcome; tone: Tone; text: string } | null;
  busy: OptionEffect | null;
  /** Whether the card may be answered at all now: false offline, when what it shows may have changed. */
  live: boolean;
  /** Another card's answer is on its way: this card's buttons wait for it. */
  waiting?: boolean;
  /** An answer that came back unclear may already be recorded, so no second one is offered until a fresh listing shows the
   *  request still open (the phone's hook clears the outcome then; rule 7). */
  holdUnclear?: boolean;
  onAnswer: (effect: OptionEffect) => void;
  /** Read-only status reconciliation for uncertain or lost-ack operations (#1153, UX B02); never resends. */
  onCheckStatus?: () => void;
  checkingStatus?: boolean;
  now?: number;
  /** What the card's place adds under its words, inside the card: the Manut tab's Pass on for a helper (item 342). It never
   *  answers the request. */
  extra?: ReactNode;
}) {
  const request = ask.approval.record.request;
  const kind = isUnknown(request.kind) ? request.kind.raw : request.kind;
  const parts = askParts(s, ask);
  // approval-core's own rule for the person's role there; a kind this build does not know is decided by nobody here.
  const known = !isUnknown(request.kind);
  const permitted = !isUnknown(request.kind) && mayDecide(ask.shop.role, request.kind);
  const usable = permitted ? answerable(ask.approval) : null;
  const decides = usable !== null;
  const hasApprove = usable !== null && optionFor(usable, "approve") !== null;
  const hasDecline = usable !== null && optionFor(usable, "decline") !== null;
  const settled = outcomeSettles(outcome?.outcome);
  const held = holdUnclear && outcome?.outcome.kind === "unclear";
  const offers = decides && live && !settled && !held && outcome?.outcome.kind !== "not_permitted" && (hasApprove || hasDecline);
  const titleId = `ask-${encodeURIComponent(ask.shop.id)}-${encodeURIComponent(request.id)}`;
  // What tells this card from another that does what it does: where it was asked and when, and who it goes to, all as the
  // card draws them. They name the card, and its two buttons are described by the same words, so a screen reader
  // hearing "Approve" also hears which request it answers (a description, not the name, so "Approve" stays the name a person
  // or a test finds the button by). Nothing here is a string this app adds.
  const askedId = `${titleId}-asked`;
  const toId = `${titleId}-to`;
  const named = `${askedId} ${titleId}${parts.recipient ? ` ${toId}` : ""}`;
  return (
    <article className="box" style={CARD} tabIndex={-1} aria-labelledby={named} data-ask={request.id} data-ask-focus={`${ask.shop.id}/${request.id}`}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span className="tag">{parts.tag}</span>
        <span id={askedId} className="mut" style={{ fontSize: 13, minWidth: 0, overflowWrap: "anywhere" }}>
          {s.askedIn(ask.shop.name, whenText(s, new Date(request.createdAt).toISOString(), now))}
        </span>
      </div>
      <p className="big" id={titleId}>
        {parts.consequence}
      </p>
      <div style={{ padding: "12px 14px", borderRadius: "var(--rad)", background: "var(--soft)" }}>
        {parts.recipient && (
          <>
            <div className="mut" style={{ fontSize: 12, fontWeight: 500 }} data-testid="ask-check-recipient">
              {s.confirm.checkRecipient}
            </div>
            <div id={toId} className="mut" style={{ fontSize: 12.5, fontWeight: 500, overflowWrap: "anywhere" }} data-testid="ask-recipient">
              {s.recipientLine(parts.recipient)}
            </div>
          </>
        )}
        {parts.label && (
          <div className="mut" style={{ fontSize: 12.5, fontWeight: 500 }}>
            {parts.label}
          </div>
        )}
        <p
          className="prose"
          lang={langOf(parts.words)}
          data-testid="ask-words"
          style={{ margin: parts.label ? "4px 0 0" : 0, fontSize: 16, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
        >
          {parts.words}
        </p>
      </div>
      {ask.approval.passedOn && (
        <p className="hint" style={{ margin: 0 }}>
          {s.passedOn(ask.approval.passedOn.name, ask.approval.passedOn.note)}
        </p>
      )}
      {outcome && (
        <div className={`banner ${outcome.tone}`} role="status">
          {outcome.tone === "ok" && <CheckIcon />}
          <span className="grow">{outcome.text}</span>
        </div>
      )}
      {outcome?.outcome.kind === "decided" &&
        outcome.outcome.approved &&
        outcome.outcome.action !== "failed" &&
        outcome.outcome.action !== "unknown" && (
          <p className="hint" style={{ margin: 0 }} data-testid="ask-delivery-stages">
            {outcome.outcome.action === "confirmed" ? s.confirm.stageDelivered : s.confirm.stageAccepted}
          </p>
        )}
      {onCheckStatus &&
        live &&
        (outcome?.outcome.kind === "unclear" ||
          (outcome?.outcome.kind === "decided" && outcome.outcome.approved && outcome.outcome.action === "unknown")) && (
          <div className="chips">
            <button
              type="button"
              className="btn"
              style={TOUCH}
              disabled={checkingStatus}
              aria-busy={checkingStatus || undefined}
              data-testid="ask-check-status"
              onClick={onCheckStatus}
            >
              {checkingStatus ? s.confirm.checkingStatus : s.confirm.checkStatus}
            </button>
          </div>
        )}
      {!settled && known && !permitted && (
        <div className="banner warn" role="note">
          <span className="grow">{`${s.ownerOnly(kind)} ${s.waitsFor(ask.shop.ownerName)}`}</span>
        </div>
      )}
      {!settled && (!known || (permitted && !decides)) && (
        <p className="hint" style={{ margin: 0 }}>
          {s.outdated}
        </p>
      )}
      {offers && (
        <div className="chips">
          {hasApprove && (
            <button
              type="button"
              className="btn dark"
              style={{ ...TOUCH, ...(busy === "approve" ? { opacity: 0.75 } : {}) }}
              disabled={busy !== null || waiting}
              aria-describedby={named}
              aria-busy={busy === "approve" ? true : undefined}
              onClick={(e) => {
                // Move focus to the card before disabling the button so keyboard focus never drops to document.body.
                e.currentTarget.closest("article")?.focus();
                onAnswer("approve");
              }}
            >
              {busy === "approve" ? (
                <>
                  <Pulse />
                  {s.approving}
                </>
              ) : (
                s.approve
              )}
            </button>
          )}
          {hasDecline && (
            <button
              type="button"
              className="btn"
              style={{ ...TOUCH, ...(busy === "decline" ? { opacity: 0.75 } : {}) }}
              disabled={busy !== null || waiting}
              aria-describedby={named}
              aria-busy={busy === "decline" ? true : undefined}
              onClick={(e) => {
                // Move focus to the card before disabling the button so keyboard focus never drops to document.body.
                e.currentTarget.closest("article")?.focus();
                onAnswer("decline");
              }}
            >
              {busy === "decline" ? (
                <>
                  <Pulse />
                  {s.declining}
                </>
              ) : (
                s.decline
              )}
            </button>
          )}
        </div>
      )}
      {offers && hasApprove && (
        <AccessibleConfirmDisclosure
          s={s}
          confirmKey={`${ask.shop.id}/${request.id}@${request.revision}:${parts.words}`}
          disabled={busy !== null || waiting}
          busy={busy === "approve"}
          describedBy={named}
          onConfirm={() => onAnswer("approve")}
        />
      )}
      {!settled && extra}
      {!settled && request.expiresAt !== undefined && (
        <p className="hint" style={{ margin: 0 }}>
          {s.expiresHint(whenText(s, new Date(request.expiresAt).toISOString(), now))}
        </p>
      )}
    </article>
  );
}

/** What a read of the workspaces' requests could not bring, said above them: a workspace that could not be read just now or
 *  that the person has left, and entries nothing could show. Needs you and the Manut tab say it the same way, so a request
 *  that is missing from the list is never mistaken for one that does not exist. */
export function NeedsNotices({ s, needs }: { s: AppStrings; needs: Extract<NeedsRead, { ok: true }> }) {
  return (
    <>
      {needs.problems.map((problem) => (
        <div key={problem.shop.id} className={`banner ${problem.why === "left" ? "err" : "warn"}`} role="status">
          <span className="grow">
            {problem.why === "left"
              ? s.shopLeft(problem.shop.name, problem.left.why, problem.left.at === null ? null : whenText(s, new Date(problem.left.at).toISOString()))
              : s.shopUnreadable(problem.shop.name)}
          </span>
        </div>
      ))}
      {needs.unreadable > 0 && (
        <p className="hint" style={{ margin: 0 }}>
          {s.unreadable(needs.unreadable)}
        </p>
      )}
    </>
  );
}
