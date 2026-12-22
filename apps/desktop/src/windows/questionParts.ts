// A question's representation as a card with buttons in a lane's own window (item 265), kept as a leaf module beside
// askDisplay.ts so chat/cards/respond.ts can check whether a secondary window holds a question without pulling in
// windows/laneProjection.ts (which imports respond.ts for approval button labels and ids).
import { t } from "../i18n";
import { revealHidden } from "../lib/secrets";
import type { ClarifyAnswers } from "../lib/protocol";
import type { ClarifyItem } from "../state/types";
import { wellFormed } from "./laneWords";
import { byteLength, carriesId, LIMITS } from "./protocol";
import { OWN_WORDS, type AskQuestion, type ClarificationAnswerEntry, type ClarificationPayload } from "./types";

/** A question's words as its card in the window shows them: what does not show is revealed (`revealHidden`), and a lone surrogate, which
 *  the protocol refuses and an agent's text can carry, becomes the replacement mark, so one cannot refuse the whole view the card is in.
 *  A surrogate pair is one character and stays. These are the window's copy only: an answer is made from the agent's own strings. */
const shown = (text: string): string => wellFormed(revealHidden(text));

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
  readonly multi?: true;
  readonly questions?: readonly AskQuestion[];
}

const choiceId = (i: number): string => `c${i}`;
const questionId = (i: number): string => `q${i}`;
const CHOICE_RE = /^c(0|[1-9]\d*)$/;
const QUESTION_RE = /^q(0|[1-9]\d*)$/;

/** A question's choices as its card lists them: the ones with words, in order (chat/cards/Cards.slot.tsx `Clarify`). */
const questionChoices = (choices?: readonly string[]): string[] => choices?.filter((c) => c.trim()) ?? [];

/** Parses a main-issued positional choice id (`c0`, `c1`, ...) into its index within `choices`, or null when out of range. */
const parseChoiceIndex = (id: string, length: number): number | null => {
  const at = CHOICE_RE.exec(id);
  if (!at) return null;
  const idx = Number(at[1]);
  return idx < length ? idx : null;
};

/** A question as an interactive card in the second window (items 265 and 265b): single-pick questions, multi-pick questions (`multi: true`),
 *  and multi-question interviews (`questions: [...]`), with main-issued positional ids (`c0`, `c1`, ...; `q0`, `q1`, ...) and `other` for
 *  the person's own words. Null when expired or when any question, choice count, or label exceeds the protocol limits, so it stays words
 *  in the window and stays answerable in main without ever cutting a choice label. */
export function questionParts(item: ClarifyItem): AskParts | null {
  if (item.expired) return null;
  const qs = item.questions;
  if (qs && qs.length > 1) {
    if (qs.length > LIMITS.questions) return null;
    const questions: AskQuestion[] = [];
    for (let i = 0; i < qs.length; i++) {
      const q = qs[i]!;
      const prompt = shown(q.question);
      if (byteLength(prompt) > LIMITS.textBytes) return null;
      const choices = questionChoices(q.choices);
      // One option slot is reserved for the person's own words (`other`).
      if (choices.length >= LIMITS.options) return null;
      const labels = choices.map(shown);
      if (labels.some((l) => byteLength(l) > LIMITS.labelBytes)) return null;
      const multi = Boolean(q.multi_select && choices.length > 0);
      const ownLabel = t(choices.length ? (multi ? "card.otherMulti" : "card.otherOne") : "card.answerOpt");
      if (byteLength(ownLabel) > LIMITS.labelBytes) return null;
      const options = [...labels.map((label, j) => ({ id: choiceId(j), label })), { id: OWN_WORDS, label: ownLabel }];
      questions.push({ id: questionId(i), question: prompt, multi, options });
    }
    const title = t("card.questions", { n: qs.length });
    const submitLabel = t("card.submit");
    if (byteLength(title) > LIMITS.labelBytes || byteLength(submitLabel) > LIMITS.labelBytes) return null;
    return { title, exactAction: "", options: [{ id: "submit", label: submitLabel }], questions };
  }
  const choices = questionChoices(item.choices);
  const multi = Boolean(item.multi && choices.length > 0);
  // One option is reserved for the person's own words, so choices must stay strictly below the option cap.
  if (choices.length >= LIMITS.options) return null;
  const labels = choices.map(shown);
  if (labels.some((l) => byteLength(l) > LIMITS.labelBytes)) return null;
  const ownLabel = t(choices.length ? (multi ? "card.otherMulti" : "card.otherOne") : "card.yourAnswer");
  if (byteLength(ownLabel) > LIMITS.labelBytes) return null;
  const options = [...labels.map((label, i) => ({ id: choiceId(i), label })), { id: OWN_WORDS, label: ownLabel }];
  const question = shown(item.question);
  const base = byteLength(question) > LIMITS.labelBytes ? { title: t("card.question"), exactAction: question, options } : { title: question, exactAction: "", options };
  return multi ? { ...base, multi: true } : base;
}

/** A question's words as one text, for a question drawn as words only, and for the size of what the window must read whole. */
export function clarifyWords(item: ClarifyItem): string {
  const lines = [item.question, ...(item.choices ?? [])];
  for (const q of item.questions ?? []) lines.push(q.question, ...(q.choices ?? []));
  return lines.filter(Boolean).map(revealHidden).join("\n");
}

/** A question as a lane's own window draws it with controls, or null when the window shows it as words only, or not at all (item 265b).
 *  This is the one test of it: the window's row (`questionRow` in askRows.ts) draws a card only when this gives parts, and main's card
 *  (`Clarify` in Cards.slot.tsx) and main's answer path (`judgeQuestion` in respond.ts) give up their controls only for a question it
 *  gives parts for. If the two disagreed, a question the window shows as words would be refused in main as well, and nobody could answer it.
 *
 *  Besides the card's parts it checks what the lane's projection checks before it draws a card (`build` in laneProjection.ts): an item id
 *  and a request id the protocol carries (`carriesId`: not empty, within `idBytes`, and with no lone surrogate, so an empty request id
 *  is words too), and words that are there and fit one row whole (`textBytes`). Main refuses a whole view whose ask is over that size, so
 *  such a question stays answerable in main. `byteLength` counts a lone surrogate as the three bytes of the U+FFFD that `wellFormed` would
 *  put in its place, so the size here is the size the projection measures. */
export function windowQuestionParts(item: ClarifyItem): AskParts | null {
  if (!carriesId(item.id) || !carriesId(item.request_id)) return null;
  const words = clarifyWords(item);
  if (!words || byteLength(words) > LIMITS.textBytes) return null;
  return questionParts(item);
}

/** Resolves a multi-select pick against `choices`: returns a JSON array of the agent's exact choice strings plus optional trimmed `other`
 *  text (matching `chat/cards/answers.ts` `answerOf`), or null on any duplicate/unknown id, empty selection, or smuggled text. */
function resolveMulti(choices: readonly string[], choiceIds: readonly string[], text: string): string | null {
  if (choiceIds.length === 0 || choiceIds.length > LIMITS.options) return null;
  const seen = new Set<string>();
  const picked: string[] = [];
  let hasOther = false;
  for (const id of choiceIds) {
    if (seen.has(id)) return null;
    seen.add(id);
    if (id === OWN_WORDS) {
      hasOther = true;
      continue;
    }
    const idx = parseChoiceIndex(id, choices.length);
    if (idx === null) return null;
    picked.push(choices[idx]!);
  }
  // Free text is accepted only when "other" is explicitly selected; words sent alongside choices without "other" are refused.
  if (!hasOther && text !== "") return null;
  if (hasOther) {
    const trimmed = text.trim();
    if (!trimmed) return null;
    picked.push(trimmed);
  }
  return picked.length > 0 ? JSON.stringify(picked) : null;
}

/** The answer a single-pick question's card sends for `id`: the choice exactly as the agent gave it, never the window's copy of its words,
 *  or the person's own words for the text option. Null for an option the question does not offer, for own words that are empty, or for
 *  a multi-pick or interview question (which use `questionMultiAnswer` / `questionInterviewAnswers`). */
export function questionAnswer(item: ClarifyItem, id: string, text: string): string | null {
  if ((item.questions?.length ?? 0) > 1) return null;
  const choices = questionChoices(item.choices);
  if (item.multi && choices.length > 0) return null;
  if (id === OWN_WORDS) return text.trim() || null;
  if (text !== "") return null;
  const idx = parseChoiceIndex(id, choices.length);
  return idx !== null ? choices[idx]! : null;
}

/** The answer a multi-pick question's card sends for `choiceIds` and optional `text` (item 265b): exact agent strings for every `c*` id
 *  plus trimmed `text` only when `"other"` is included, formatted as a JSON array matching `chat/cards/answers.ts`. */
export function questionMultiAnswer(item: ClarifyItem, choiceIds: readonly string[], text: string): string | null {
  if ((item.questions?.length ?? 0) > 1) return null;
  const choices = questionChoices(item.choices);
  if (!item.multi || choices.length === 0) return null;
  return resolveMulti(choices, choiceIds, text);
}

/** The per-question answers map (`ClarifyAnswers`, keyed by each question's `qid`) for a multi-question interview (item 265b). Every
 *  `questionId` (`q0`, `q1`, ...) and `choiceId` (`c0`, `c1`, ... or `other`) is validated against main's `item.questions`; omitted or
 *  empty-`choiceIds` questions resolve to `null` (skipped). Refuses unknown/duplicate ids, multi-picks on single-select sub-questions,
 *  and any text sent without `"other"`. */
export function questionInterviewAnswers(item: ClarifyItem, entries: readonly ClarificationAnswerEntry[]): ClarifyAnswers | null {
  const qs = item.questions;
  if (!qs || qs.length <= 1 || qs.length > LIMITS.questions) return null;
  if (entries.length === 0 || entries.length > qs.length) return null;
  const result: Record<string, string | null> = Object.fromEntries(qs.map((q) => [q.qid, null]));
  const seenQ = new Set<number>();
  for (const entry of entries) {
    const at = QUESTION_RE.exec(entry.questionId);
    if (!at) return null;
    const qi = Number(at[1]);
    if (qi >= qs.length || seenQ.has(qi)) return null;
    seenQ.add(qi);
    const q = qs[qi]!;
    const choices = questionChoices(q.choices);
    const multi = Boolean(q.multi_select && choices.length > 0);
    if (entry.choiceIds.length === 0) {
      if (entry.text !== "") return null;
      result[q.qid] = null;
      continue;
    }
    if (multi) {
      const resolved = resolveMulti(choices, entry.choiceIds, entry.text);
      if (resolved === null) return null;
      result[q.qid] = resolved;
    } else {
      if (entry.choiceIds.length !== 1) return null;
      const cid = entry.choiceIds[0]!;
      if (cid === OWN_WORDS) {
        const trimmed = entry.text.trim();
        if (!trimmed) return null;
        result[q.qid] = trimmed;
      } else {
        if (entry.text !== "") return null;
        const idx = parseChoiceIndex(cid, choices.length);
        if (idx === null) return null;
        result[q.qid] = choices[idx]!;
      }
    }
  }
  return result;
}

/** Resolves any `clarification-response` wire payload against main's canonical `ClarifyItem`, enforcing an exact match between the item's
 *  kind (single-pick, multi-pick, or interview) and the payload variant. Returns null on any mismatch or invalid id/text. */
export function clarificationAnswer(item: ClarifyItem, payload: ClarificationPayload): string | ClarifyAnswers | null {
  if ("answers" in payload) return questionInterviewAnswers(item, payload.answers);
  if ("choiceIds" in payload) return questionMultiAnswer(item, payload.choiceIds, payload.text);
  return questionAnswer(item, payload.choiceId, payload.text);
}
