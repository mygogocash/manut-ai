// An ask as a lane's window draws it (item 221c): its words, its card's buttons and its row, built by the same functions for main's
// projection (`laneProjection.ts`, from main's store) and for the window's own fold of the core (`coreFeed.ts`), so a card reads the
// same whichever window drew it. Nothing here reads a store, answers an ask or reaches the shell; `windows/secondary.test.ts` holds
// everything it reaches to that.
import { ALLOW_LABEL, ANSWER_BUTTONS, buttonId, type CardButton } from "../chat/cards/answerButtons";
import { computerWords } from "../chat/cards/computerCard";
import { plainAsk } from "../chat/cards/plain";
import { computerAsk } from "../computer/computerAsk";
import { t } from "../i18n";
import { MASK, maskSecrets, revealHidden, showCommand } from "../lib/secrets";
import { askOpen } from "../state/selectors";
import type { ApprovalItem, ChatItem, ClarifyItem } from "../state/types";
import type { Stamp } from "./askReceipts";
import { clip, MARK, wellFormed } from "./laneWords";
import { byteLength, carriesId, LIMITS, type ViewItem } from "./protocol";
import { clarifyWords, windowQuestionParts, type AskParts } from "./questionParts";

// The words of an ask are the ones its card shows (chat/cards/Cards.slot.tsx), from the same functions: the title, the command with its
// keys masked as `showCommand` does (a browser write's sentence is read whole, as the API wrote it, and a computer use ask is drawn
// from what the shell named), the notes that go with the command, the plan and the folder it runs in. Nothing in them is masked a
// second time: what a person approves must be exactly what the card shows, and a second pass could change it. The ask's raw tool data,
// its choices and its shop's details are not part of the words.
function approvalLines(item: ApprovalItem): string[] {
  const comp = computerAsk(item.tool?.computer);
  const said = comp ? computerWords(comp) : null;
  // a coding agent's step is one plain sentence (item 309), and its exact action follows as on the card: every file it
  // names, then the whole command; the agent's own words come last, before the folder, as they sit under the card's Details
  const plain = plainAsk(item);
  // the same text the card shows when the shell sent the command only in its step's line (CodeRabbit, #466)
  const command = item.command || (item.tool?.kind === "command" ? item.tool.line ?? item.tool.shownLine ?? "" : "");
  const lines = [item.plan ? t("card.startPlan") : said ? said.title : revealHidden(plain.title) || t("card.approvalNeeded")];
  lines.push(...plain.files.map(revealHidden));
  if (said) lines.push(said.lines);
  else if (command && item.whole) {
    const whole = revealHidden(command);
    lines.push(whole);
    if (whole !== command) lines.push(t("card.cmdHidden"));
  } else if (command) {
    const shown = showCommand(command);
    lines.push(shown.text);
    if (shown.unmasked) lines.push(t("card.cmdMayHoldKey"));
    if (shown.hidden) lines.push(t("card.cmdHidden"));
  }
  if (item.plan) lines.push(revealHidden(item.plan));
  if (plain.reworded && item.title.trim()) lines.push(t("card.askedAs", { title: revealHidden(item.title) }));
  if (item.cwd) lines.push(t("card.inCwd", { cwd: revealHidden(item.cwd) }));
  return lines;
}

/** An approval's words as one text, for an ask drawn as words only. */
export const approvalWords = (item: ApprovalItem): string => approvalLines(item).join("\n");

// A question's words live beside `windowQuestionParts`, which measures them, in the leaf module main's card can import.
export { clarifyWords };

/** What main's card reads of an approval, besides the approval: its buttons, the lines Kit says under the command, and the rule Always
 *  allow would keep (code/KitCardParts.tsx). A projection that has no card of main's to read gives the plain card's buttons. */
export interface CardReading {
  readonly buttons: readonly CardButton[];
  readonly says: readonly string[];
  readonly rule: string | null;
}
export const plainCard = (item: ApprovalItem): CardReading => ({ buttons: ANSWER_BUTTONS.filter((b) => item.choices.includes(b.choice)), says: [], rule: null });

export function askParts(item: ApprovalItem, card: CardReading = plainCard(item)): AskParts | null {
  if (item.outdated || item.passOn || item.shop) return null;
  const options = card.buttons.map((b) => ({ id: buttonId(b), label: t(b.label) }));
  if (options.length === 0) return null;
  const written = approvalLines(item);
  // Kit's words go under the command as the card draws them, after it and before the plan and the folder
  if (card.says.length) written.splice(Math.min(written.length, 2), 0, ...card.says);
  // A lone surrogate, which the protocol refuses and an agent's command can carry, is the replacement mark, as main's card draws it, so
  // one cannot refuse the whole view (item 265b, as a question's words). A surrogate pair is one character and stays, and the size is
  // the same, since `byteLength` counts a lone surrogate as the three bytes of the mark. The answer is a button, never these words.
  const lines = written.map(wellFormed);
  const rule = card.rule;
  // a title the protocol cannot carry as a title is not cut: the whole of it goes with the rest, under the card's plain one
  if (byteLength(lines[0]) > LIMITS.labelBytes) return { title: t("card.approvalNeeded"), exactAction: lines.join("\n"), options, rule };
  return { title: lines[0], exactAction: lines.slice(1).join("\n"), options, rule };
}

/** How a projection puts asks in the view as cards with buttons. Without one, every ask is words only (163d). */
export interface AskStamper {
  /** The stamp of an ask that is open to answer, which the projection publishes with its choices. */
  live(item: ApprovalItem | ClarifyItem, parts: AskParts, shop: string | null): Stamp;
  /** The stamp of an ask that was answered here or elsewhere and is published settled. */
  settled(item: ApprovalItem | ClarifyItem): Stamp;
  /** Whether an answer to it is on its way. */
  pending(item: ApprovalItem | ClarifyItem): boolean;
  /** Whether a question is drawn as a card the window answers (item 265); words only when absent. */
  questions?: boolean;
  /** False when approvals stay words only, for a lane whose access answers questions alone. */
  approvals?: boolean;
  /** True when the asks come from the journal, which masks every string as prose (`journal.rs`), not as a command. A command it changed
   *  is not the command the agent asked to run, and an answer settles the original, so such an approval is words only; a question's
   *  choice it changed is left out of the card, since the answer would carry the mask and not the choice. */
  journalMasked?: boolean;
  /** What main's card reads of the approval (its buttons and Kit's words); the plain card's when absent. */
  card?(item: ApprovalItem): CardReading;
}

/** An approval as a card with buttons while it is open and as its settled line once it is, when there is a stamper and the ask can be
 *  answered from a window; null otherwise, and the ask is words. `items` is the chat the ask is in, which says whether it is still open. */
export function askRow(item: ApprovalItem, shop: string | null, items: readonly ChatItem[], asks: AskStamper | undefined): ViewItem | null {
  const parts = asks && asks.approvals !== false ? askParts(item, asks.card?.(item)) : null;
  // a request id the protocol cannot carry (`carriesId`: empty, over its cap, or with a lone surrogate) is words, as a question's is
  if (!asks || !parts || !carriesId(item.request_id)) return null;
  // what the card would show is not what is pending once the journal masked it: no button may stand for the original action
  // (the raw fields are read, since the card's own masking of a key it was given whole also writes the mask)
  if (asks.journalMasked && [item.command, item.plan, item.title, item.cwd, item.tool?.line, item.tool?.shownLine].some((f) => typeof f === "string" && f.includes(MASK))) return null;
  const ref = { kind: "ask", askKind: "approval", itemId: item.id, requestId: item.request_id, title: parts.title, exactAction: parts.exactAction } as const;
  if (askOpen(items as ChatItem[], item)) return { ...ref, ...asks.live(item, parts, shop), options: parts.options, state: asks.pending(item) ? "pending" : "open" };
  // what settled it is its one option, in the card's own words for it: the view shows no buttons and says what was chosen
  if (item.resolved) return { ...ref, ...asks.settled(item), options: [{ id: item.resolved, label: t(ALLOW_LABEL[item.resolved]) }], state: "settled" };
  return null;
}

/** A question as a card with its choices while it is open, and as its answer once it has one (items 265 and 265b); null otherwise, and it is words. */
export function questionRow(item: ClarifyItem, shop: string | null, items: readonly ChatItem[], asks: AskStamper | undefined): ViewItem | null {
  // the one test main's card and main's answer path use too, so a question this draws as words is never refused in main (item 265b)
  const found = asks?.questions ? windowQuestionParts(item) : null;
  if (!asks || !found) return null;
  // A choice the journal masked is not offered: pressing it would answer with the mask. The ones it left whole stay answerable.
  const parts = asks.journalMasked
    ? {
        ...found,
        options: found.options.filter((o) => !o.label.includes(MASK)),
        ...(found.questions ? { questions: found.questions.map((q) => ({ ...q, options: q.options.filter((o) => !o.label.includes(MASK)) })) } : {}),
      }
    : found;
  const ref = { kind: "ask", askKind: "clarification", itemId: item.id, requestId: item.request_id, title: parts.title, exactAction: parts.exactAction } as const;
  if (item.answer === undefined && askOpen(items as ChatItem[], item)) {
    return {
      ...ref,
      ...asks.live(item, parts, shop),
      options: parts.options,
      state: asks.pending(item) ? "pending" : "open",
      ...(parts.multi ? { multi: true as const } : {}),
      ...(parts.questions ? { questions: parts.questions } : {}),
    };
  }
  if (item.answer !== undefined) {
    // the answer is the person's own words, so it is masked as their messages are, and cut to a label as the settled line shows it
    const label = clip(maskSecrets(wellFormed(item.answer)), LIMITS.labelBytes) || MARK;
    return { ...ref, ...asks.settled(item), options: [{ id: "answered", label }], state: "settled" };
  }
  return null;
}
