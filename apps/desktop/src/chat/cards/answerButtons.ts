// The buttons of an approval's card and the words of its settled line, as data only (item 221c). They lived in respond.ts, which
// answers asks through the store; a lane's own window draws the same card from its own fold of the core (windows/askRows.ts) and
// must not reach the store, so the words and the buttons are here, where both can read them, and respond.ts re-exports them.
import type { Key } from "../../i18n";
import type { ApprovalChoice } from "../../lib/protocol";

/** The words of a settled approval's line, by the choice that settled it. */
export const ALLOW_LABEL: Record<ApprovalChoice, Key> = {
  once: "card.allowedOnce",
  session: "card.allowedSession",
  always: "card.allowedAlways",
  deny: "card.denied",
};

/** One button of an ask's card. `keep` is Always allow in this project (a coding session's card, code/KitCardParts.tsx): it settles the
 *  ask as Allow once, and keeps the project's rule only once the runtime took that. */
export interface CardButton {
  readonly choice: ApprovalChoice;
  readonly label: Key;
  readonly key: string;
  readonly keep?: true;
}

/** Buttons in display order; only those the request offers are shown. Deny comes first so the left-most, first-tabbed
 *  answer is the safe one, and no answer is ever the card's default: Enter on the card does nothing, and a number key
 *  answers only while the card has focus. The design canvas draws Allow once as the card's one black button and the
 *  others quiet (cards.css); that is the look only, the order and the keys are these. `key` is its number while the card
 *  has focus. A lane's own window offers the same buttons as the card (item 265, `cardButtons`). An ask of Manut or a team
 *  member keeps these keys by choice, and its card draws them in an order of its own: the act, Change, Not now (item 380b,
 *  Cards.slot.tsx). */
export const ANSWER_BUTTONS: CardButton[] = [
  { choice: "deny", label: "card.deny", key: "1" },
  { choice: "once", label: "card.allowOnce", key: "2" },
  { choice: "session", label: "card.allowSession", key: "3" },
];

/** The name a button goes by outside the card: in its `data-choice`, and as the choice a lane's window answers with (item 265). */
export const buttonId = (b: Pick<CardButton, "choice" | "keep">): string => (b.keep ? "always" : b.choice);
