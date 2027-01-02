// The chat's polite word when an answer is in (the flow's "The finished answer is announced", item 324). A screen reader
// hears once per turn that the member answered, not each line as it is written. Answers that were already there are never
// news: the chat's history, history that loads after the chat opened, and the answers of a chat switched to.
import type { TurnUsage } from "../../lib/protocol";
import { usageWords } from "./costWords";

/** What the watch keeps between renders: the chat it watches, the chat's last answer before the turn began, and whether a
 *  turn has run since that answer. */
export interface AnswerWatch {
  chat: string;
  from: string | undefined;
  turn: boolean;
}

/** What the polite region does now: say the member answered, go quiet so the next "answered" is news again, or stay. */
export type AnswerSay = "answered" | "quiet" | null;

type AnswerItemLike = {
  readonly id: string;
  readonly kind: string;
  readonly turn?: { readonly usage?: TurnUsage };
  readonly job?: { readonly id?: string };
};

export interface LastAnswerCostContext {
  /** Newest completed turn in this chat, when any; applied only when it belongs to this answer's turn. */
  readonly lastTurn?: { readonly id: string; readonly usage?: TurnUsage };
  /** True while a newer turn is running in this chat. */
  readonly hasRunningTurn?: boolean;
}

/** The chat's last answer, whose row stays shown, and whether that row says the turn's cost: only when the answer answers
 *  something the person sent, and no activity line, matching turn usage, or given-work line already covers its cost (item 383o). */
export function lastAnswerOf(
  items: readonly AnswerItemLike[],
  context?: LastAnswerCostContext,
): { id: string | undefined; cost: boolean } {
  for (let at = items.length - 1; at >= 0; at--) {
    const answer = items[at];
    if (answer.kind !== "assistant") continue;
    let userAt = -1;
    for (let i = at - 1; i >= 0; i--) {
      if (items[i].kind === "user") {
        userAt = i;
        break;
      }
    }
    if (userAt < 0) return { id: answer.id, cost: false };
    let nextUserAt = items.length;
    for (let i = at + 1; i < items.length; i++) {
      if (items[i].kind === "user") {
        nextUserAt = i;
        break;
      }
    }
    const turnSlice = items.slice(userAt + 1, at);
    const sameTurn = items.slice(userAt + 1, nextUserAt);
    const activityHasCost = turnSlice.some((i) => i.kind === "activity" && usageWords(i.turn?.usage) !== "");
    const hasGiven = sameTurn.some((i) => i.kind === "given");
    const answerJobId = answer.job?.id;
    const sameJobGiven = Boolean(answerJobId) && items.some((i) => i.kind === "given" && i.job?.id === answerJobId);
    const lt = context?.lastTurn;
    const lastTurnCovers =
      lt !== undefined &&
      usageWords(lt.usage) !== "" &&
      nextUserAt === items.length &&
      !context?.hasRunningTurn &&
      (turnSlice.some((i) => i.kind === "activity" && i.id === lt.id) ||
        (!turnSlice.some((i) => i.kind === "activity") && !items.some((i) => i.kind === "activity" && i.id === lt.id)));
    const cost = !(activityHasCost || hasGiven || sameJobGiven || lastTurnCovers);
    return { id: answer.id, cost };
  }
  return { id: undefined, cost: false };
}

/** The watch of a chat as it opens: what is there is history. */
export function startWatch(chat: string, last: string | undefined, running: boolean): AnswerWatch {
  return { chat, from: last, turn: running };
}

/** The next watch, given the chat shown, its last answer's id and whether a turn runs. Another chat starts a new watch and
 *  quiets the region. A turn that starts remembers the answer before it and quiets the region. Once no turn runs and a newer
 *  answer than that one is last, it is said, once. The turn is remembered until an answer comes, since an answer may land
 *  just after its turn ends. */
export function watchAnswers(w: AnswerWatch, chat: string, last: string | undefined, running: boolean): { watch: AnswerWatch; say: AnswerSay } {
  if (w.chat !== chat) return { watch: startWatch(chat, last, running), say: "quiet" };
  if (running) return w.turn ? { watch: w, say: null } : { watch: { chat, from: last, turn: true }, say: "quiet" };
  if (w.turn && last !== undefined && last !== w.from) return { watch: { chat, from: last, turn: false }, say: "answered" };
  // no turn has run: an answer that appears is history coming in, and becomes what the next turn is measured from
  if (!w.turn && last !== w.from) return { watch: { ...w, from: last }, say: null };
  return { watch: w, say: null };
}
