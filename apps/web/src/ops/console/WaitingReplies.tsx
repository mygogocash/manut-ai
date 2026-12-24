import { useEffect, useId, useRef, useState } from "react";
import { ApiError, useApi, type OwnerCard, type Shop } from "../../api";
import { isOlderCard } from "../../api/ownerLine";
import { formatStamp } from "../../format";
import { canRetryCard, cardRetryErrorText, cardText, isAuthError, ownerLineWords } from "../words";
import { ReadTimedOut, withDeadline } from "./deadline";
import { linkEndsAt } from "./health";
import type { HeldReply } from "./redact";
import { consoleStrings } from "./strings";

const W = consoleStrings;

/// A card a send answered with, and the read of the list that press was made on (`pressedOn`), which is what `answerStands` tells a
/// first send's answer from one that came after the owner link moved on by.
type Answer = { card: OwnerCard; pressedOn: HeldReply };

/// What the presses of a row's send came to, as of the read of the list the row was drawn from when they were kept (`on`): the newest
/// answer the API gave, if one did, and the words of the last press if it did not go through. The words are about that read alone. The
/// answer goes on standing for a newer read only where `answerStands` says so, and a press that fails after one that answered keeps
/// that answer for as long as it does.
type Outcome = { on: HeldReply; answer: Answer | null; error: string | null };

/// The answer of a send, where it still stands for `reply`, the read of the list the row is drawn from now, and null where the read
/// speaks for the card instead. Two cards can claim the row, the answer's and the one the read shows, and the API's own count of a card's
/// attempts says which is the newer (`isOlderCard`): the answer stands unless the read shows a card newer than it. That holds whichever
/// of the two came in last, since Refresh asks the list again while a send is on its way and the two can cross. A read asked before the
/// send answered can come back after it, showing the card as it was before; and a send's answer that was held up can come in after a
/// read asked later, which shows a later attempt than the answer does. Either would take the newer card back for the older one, and
/// offer the send again for a card that went.
///
/// A read that shows no card cannot be told by its attempts. The list shows none both before a first push and for an owner link that has
/// moved on (`cardOf` in `listActions`, apps/api/src/pilot.ts), and the read cannot say which. The API does not stop a push that began
/// for an owner link when the owner links again before the push settles (`settleCard`, apps/api/src/owner-line-store.ts, looks at the
/// claim and not at the link): it records and answers that push as sent, to an owner who is gone, and a read made after the new link
/// shows no card for the owner linked now. So the answer stands over a read with no card only when its press was made on that very
/// read, and no other read came between (a first send's answer, for a reply with no card yet). Any other read with no card speaks for
/// the card, since saying a card was sent to an owner who is gone, and hiding the send from the owner linked now, is the worse mistake.
/// What this leaves is a first send's answer that a slow read from before it replaces, and an owner link that moved on while a press was
/// on its way with no read since, which the console cannot know until the next read; the next read or press says where the card stands.
function answerStands(outcome: Outcome | null, reply: HeldReply): Answer | null {
  const answer = outcome?.answer ?? null;
  if (answer === null) return null;
  const read = reply.ownerCard;
  if (read === undefined) return answer.pressedOn === reply ? answer : null;
  return isOlderCard(answer.card, read) ? null : answer;
}

/// The approvals waiting on One shop, one row each, oldest first, under their count. A row says when the reply began to wait, when its
/// approval link stops working, and where the owner's card about it stands on LINE, and offers to send that card again where it may
/// not have arrived. It is built from `HeldReply` alone, so it holds nothing of what the reply says or who it is to.
///
/// The send is the owner's choice of 5 Dec 2026 (docs/decisions/332-redesign-console.md): it pushes the owner's own card again, to the
/// owner, from Manut AI's LINE account, through the one guarded route there is for it (`retryOwnerCard`, docs/pilot-api.md, "Owner
/// messages on LINE"). It approves nothing and sends nothing to a customer; the owner's yes still comes only from the owner.
export function WaitingReplies({ replies, shop, online, now, onCardAnswered, onRefused }: {
  /// The replies still waiting, oldest first (`waitingRepliesOf`).
  replies: readonly HeldReply[];
  shop: Shop;
  online: boolean;
  /// The page's clock, which stands still while the browser is offline.
  now: number;
  /// A send answered with a card, at `at` in epoch milliseconds, and the row shows it for as long as `on`, the reply of the read it
  /// was kept against, is what the row is drawn from. The page says when it last heard anything, offline, and this is a time it heard.
  onCardAnswered: (on: HeldReply, at: number) => void;
  /// The API refused the key: the console draws nothing more.
  onRefused: () => void;
}) {
  if (replies.length === 0) return null;
  return (
    <ul className="con-waiting" aria-label={W.oneShop.waitingList}>
      {replies.map((reply) => (
        <WaitingRow key={reply.actionId} reply={reply} shop={shop} online={online} now={now} onCardAnswered={onCardAnswered}
          onRefused={onRefused} />
      ))}
    </ul>
  );
}

/// What a send that did not go through says. A refusal (a 4xx) is an answer, and nothing went, but for 409 `card_sending`: the API
/// answers it while another push holds the claim, and also when this push lost its claim to a newer one after LINE had been asked
/// (`settle`, apps/api/src/owner-line.ts), so LINE may already have the card. Anything else may have come after the push too (an
/// answer lost on its way back, the API failing once LINE had it, or no answer within the deadline, which is not told from either). For
/// those the words say it may have gone and that another press is safe, since every push of one card to one owner carries one retry key
/// and LINE shows it once.
function notSentText(error: unknown, owner: string): string {
  if (error instanceof ReadTimedOut) return W.oneShop.cardUnsure(W.oneShop.cardTimedOut);
  const why = cardRetryErrorText(error, owner);
  const refused = error instanceof ApiError && error.status >= 400 && error.status < 500 && error.code !== "card_sending";
  return refused ? W.oneShop.cardNotSent(why) : W.oneShop.cardUnsure(why);
}

function WaitingRow({ reply, shop, online, now, onCardAnswered, onRefused }: {
  reply: HeldReply;
  shop: Shop;
  online: boolean;
  now: number;
  onCardAnswered: (on: HeldReply, at: number) => void;
  onRefused: () => void;
}) {
  const api = useApi();
  const lineId = useId();
  const offlineId = useId();
  const cardLine = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const errorLine = useRef<HTMLSpanElement>(null);
  /// The row as it is drawn now. An answer is about the newest read there is when it arrives, so it is kept against that read, and
  /// not the one the press was made on: a read that came in meanwhile may show the card as it was being pushed by this very press.
  const latest = useRef(reply);
  latest.current = reply;
  /// A press on its way. Kept in a ref as well as in state, so a second press in the same moment, before the row is drawn again,
  /// sends nothing.
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  /// Where focus goes once an answer is drawn, when the keyboard was on this row's button (or the browser dropped it there when the
  /// button was switched off): to what the card now is, so a screen reader reads it, or back to the button after a failure, or to the
  /// words of the failure where the button is still off (the browser went offline meanwhile) and cannot take it.
  const focusTo = useRef<"card" | "button" | null>(null);
  /// False once the row is gone, with the page or the key. An answer that comes after is not drawn, and a refusal of the old key is not
  /// passed on to a console that may by now hold another.
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  useEffect(() => {
    const target = focusTo.current;
    if (target === null) return;
    focusTo.current = null;
    // The operator may have moved on between the answer being queued and this row being drawn (a Tab, a click on Refresh): focus is
    // only taken from where it was left, on the button or nowhere, and never from a control they chose. The target is cleared either way.
    if (!focusWasHere()) return;
    if (target === "card") cardLine.current?.focus();
    else if (button.current && !button.current.disabled) button.current.focus();
    else errorLine.current?.focus();
  });

  // What a press came to was kept against one read. The words of a failed send are about the trouble that read showed, so a newer read
  // of the list, another object, takes them away. The card a send answered with goes on standing against a newer read only while that
  // read shows an older card (`answerStands`); a read that does not says where the card stands from then on.
  const current = outcome !== null && outcome.on === reply ? outcome : null;
  const card = answerStands(outcome, reply)?.card ?? reply.ownerCard;
  const error = current?.error ?? null;
  // A row speaks of a card when one was tried, or when the owner is linked and one can be sent; a reply to an owner who is not linked
  // and was never sent a card has none to speak of. The send is offered where the card may not have arrived (`canRetryCard`, the
  // API's own rule), and the API checks it all again.
  const speaksOfCard = card !== undefined || shop.ownerLinkedAt !== undefined;
  const offersSend = speaksOfCard && canRetryCard(card, reply.state, now);

  /// Whether the keyboard is on this row's button, or nowhere, as when a browser drops focus from a button that is switched off.
  function focusWasHere(): boolean {
    const active = document.activeElement;
    return active === null || active === document.body || active === button.current;
  }

  async function send() {
    if (inFlight.current || !online) return;
    inFlight.current = true;
    setSending(true);
    // The read this press is made on, which an answer keeps beside its card (`Answer`).
    const pressedOn = reply;
    // The words of a send that failed are about that press, so they go when it is tried again; a card a send answered with stays, so
    // the row does not fall back to an older read while it waits.
    setOutcome((before) => (before === null || before.error === null ? before : { ...before, error: null }));
    try {
      // Given up on after the same time as a read is (`withDeadline`). Without it a send the API never answers would keep the row on
      // "Sending", with its button off and `inFlight` refusing every press, until the page was loaded afresh. The request is taken
      // back, but the API is not told to stop, so a timed-out send says it is not sure the card went (`notSentText`).
      const answered = await withDeadline((options) => api.retryOwnerCard(shop.tenant, reply.actionId, options));
      if (!live.current) return;
      if (focusWasHere()) focusTo.current = "card";
      const on = latest.current;
      const next: Outcome = { on, answer: { card: answered, pressedOn }, error: null };
      setOutcome(next);
      // The page counts the time of a card it shows (the offline note says when the screen was read), so only an answer that stands
      // for the read the row is drawn from is told to it: a held-up answer for an older attempt is not on screen, and its arrival is not
      // the time of anything that is.
      if (answerStands(next, on) !== null) onCardAnswered(on, Date.now());
    } catch (failure) {
      if (!live.current) return;
      if (isAuthError(failure)) {
        onRefused();
      } else {
        if (focusWasHere()) focusTo.current = "button";
        // The card an earlier press answered with is kept while it still stands for the read the row is drawn from (`answerStands`): a
        // press that failed changed nothing that is known about the card.
        const on = latest.current;
        const words = notSentText(failure, shop.ownerName);
        setOutcome((before) => ({ on, answer: answerStands(before, on), error: words }));
      }
    } finally {
      inFlight.current = false;
      if (live.current) setSending(false);
    }
  }

  const since = formatStamp(reply.proposedAt, now);
  // Prefer the API's authoritative expiry timestamp when valid, falling back to proposedAt + 24 hours when absent or malformed.
  const validExpiry = reply.expiresAt && !Number.isNaN(Date.parse(reply.expiresAt)) ? reply.expiresAt : null;
  const until = formatStamp(validExpiry ?? linkEndsAt(reply.proposedAt), now);
  return (
    <li>
      <span id={lineId}>{W.oneShop.waitingRow(since, until)}</span>
      {speaksOfCard ? (
        <span ref={cardLine} className="con-wait-card" tabIndex={-1}>
          {card ? cardText(card, shop.ownerName, now) : ownerLineWords.noCard(shop.ownerName)}
        </span>
      ) : null}
      {offersSend ? (
        <button
          ref={button}
          type="button"
          className="btn"
          disabled={sending || !online}
          aria-busy={sending ? true : undefined}
          aria-describedby={online ? lineId : `${lineId} ${offlineId}`}
          onClick={() => void send()}
        >
          {sending ? ownerLineWords.retrying : card ? ownerLineWords.retry : ownerLineWords.send}
        </button>
      ) : null}
      {offersSend && !online ? (
        <span id={offlineId} className="mut">
          {W.offline.actionsOff}
        </span>
      ) : null}
      {error !== null ? (
        <span ref={errorLine} className="help err" role="alert" tabIndex={-1}>
          {error}
        </span>
      ) : null}
    </li>
  );
}
