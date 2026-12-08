// A question's representation as a card with buttons in a lane's own window (item 265), kept as a leaf module beside
// askDisplay.ts so chat/cards/respond.ts can check whether a secondary window holds a question without pulling in
// windows/laneProjection.ts (which imports respond.ts for approval button labels and ids).
import { t } from "../i18n";
import { revealHidden } from "../lib/secrets";
import type { ClarifyItem } from "../state/types";
import { byteLength, LIMITS } from "./protocol";
import { OWN_WORDS } from "./types";

/** The option of a question that is the person's own words: the card's "Other..." row, or its text field for a question with no choices. */
export { OWN_WORDS };

/** What the window needs to draw an ask as a card with buttons: the card's title, the whole of what it asks for, and the choices it
 *  may offer, with the card's own words for each. Null for an ask that stays words only: one this build cannot answer, one that
 *  needs a helper to pass it on to its owner, one of a shop whose role limits what may be decided, and one with no choice to offer
 *  the window. The window offers every button main's card shows for it (item 265): Deny, Approve, Allow for the rest of this chat, and a coding
 *  session's Always allow in this project. `rule` is the rule Always allow would keep, which is part of what is answered. */
export interface AskParts {
  readonly title: string;
  readonly exactAction: string;
  readonly options: readonly { readonly id: string; readonly label: string }[];
  readonly rule?: string | null;
}

const choiceId = (i: number): string => `c${i}`;

/** A question's choices as its card lists them: the ones with words, in order (chat/cards/Cards.slot.tsx `Clarify`). */
const questionChoices = (item: ClarifyItem): string[] => item.choices?.filter((c) => c.trim()) ?? [];

/** A question as a card with buttons in the window (item 265): its words as the title, a button for each choice, and the person's own
 *  words, as main's card offers them. Null for a question the protocol's one choice and one text cannot carry, so it stays words: several
 *  questions at once (an interview) and one that takes several picks. A choice whose words do not fit a label is no button either, since
 *  a label is never cut. */
export function questionParts(item: ClarifyItem): AskParts | null {
  if ((item.questions?.length ?? 0) > 1 || item.expired) return null;
  const choices = questionChoices(item);
  if (item.multi && choices.length > 0) return null;
  // One option is reserved for the person's own words, so choices must stay strictly below the option cap.
  if (choices.length >= LIMITS.options) return null;
  const labels = choices.map((c) => revealHidden(c));
  if (labels.some((l) => byteLength(l) > LIMITS.labelBytes)) return null;
  const options = [...labels.map((label, i) => ({ id: choiceId(i), label })), { id: OWN_WORDS, label: t(choices.length ? "card.otherOne" : "card.yourAnswer") }];
  const question = revealHidden(item.question);
  if (byteLength(question) > LIMITS.labelBytes) return { title: t("card.question"), exactAction: question, options };
  return { title: question, exactAction: "", options };
}

/** The answer a question's card sends for `id`: the choice exactly as the agent gave it, never the window's copy of its words, or the
 *  person's own words for the text option. Null for an option the question does not offer, and for own words that are empty. */
export function questionAnswer(item: ClarifyItem, id: string, text: string): string | null {
  if (id === OWN_WORDS) return text.trim() || null;
  const at = /^c(0|[1-9]\d*)$/.exec(id);
  const choices = questionChoices(item);
  return at && Number(at[1]) < choices.length ? choices[Number(at[1])] : null;
}
