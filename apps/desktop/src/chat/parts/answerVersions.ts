// "1 / 2": the answers a regenerated answer replaced (item 324b, the flow's "Regenerate keeps the earlier answer one flip away"). Regenerate
// sends the person's last message again as a new turn (regenerate.ts), so the store holds the first answer and the second as two whole
// turns, and nothing in it says the second replaced the first. The chat remembers that itself, in memory: each press of Regenerate records
// the answer it replaced and the words sent (`Regen`), and once the new answer is in, the two are one answer in the column, the newest,
// with a flip to the ones before it. Nothing here sends, edits or deletes anything: the store keeps every turn as it was, and a reload
// shows them as the two turns they are, since the flip is kept for this window only.
import type { TimelineItem } from "../../state/store";

/** One press of Regenerate: the answer it replaced, and the words that were sent again. */
export interface Regen {
  from: string;
  text: string;
}

/** The most presses a chat remembers: the oldest are dropped past it, and their turns show as the two turns they are. */
export const MAX_REGENS = 50;

/** The marks after one more press, bounded. The same answer is never marked twice (a double press sends two turns, but the first is the
 *  one the second would replace, and it is marked when that answer lands). */
export function noteRegen(marks: readonly Regen[], mark: Regen): Regen[] {
  if (marks.some((m) => m.from === mark.from)) return [...marks];
  return [...marks, mark].slice(-MAX_REGENS);
}

/** The id prefix of the assistant row that carries a question's context (state/reducer.ts): never an answer. */
const CLARIFY_NOTE = "clarify-note-";

export interface Versions {
  /** the rows the column does not draw: each replaced answer, and the message that was sent again for it */
  hidden: ReadonlySet<string>;
  /** the answers each shown answer stands for, oldest first and itself last: more than one only where a flip is drawn */
  byAnswer: ReadonlyMap<string, readonly string[]>;
  /** each hidden message that was sent again, and the answer drawn in its place (where focus inside it goes) */
  standsIn: ReadonlyMap<string, string>;
}

/** Applies `marks` to the rows. A mark applies once its new answer is there: the first answer after the first message of the same words
 *  that follows the replaced one. Until then nothing is hidden, so the column never loses an answer to one that has not come. A mark
 *  whose answer is gone from the rows, or whose words were changed, applies to nothing. Marks apply in order, so a regenerated answer
 *  that was itself regenerated gathers all its versions under the newest. While `live` (a turn is running), the turn still being
 *  written is not folded yet: its first text may be commentary, and a flip drawn on it would move to the final answer under a focused
 *  button. It folds when the turn ends. */
export function versionsOf(items: readonly TimelineItem[], marks: readonly Regen[], live = false): Versions {
  const hidden = new Set<string>();
  const byAnswer = new Map<string, readonly string[]>();
  const standsIn = new Map<string, string>();
  for (const mark of marks) {
    const at = items.findIndex((i) => i.kind === "assistant" && i.id === mark.from);
    // a clarification note is context, never an answer, so a press recorded against one marks nothing
    if (at < 0 || hidden.has(mark.from) || mark.from.startsWith(CLARIFY_NOTE)) continue;
    const sent = items.findIndex((i, n) => n > at && i.kind === "user" && !i.error && i.text.trim() === mark.text.trim() && !hidden.has(i.id));
    if (sent < 0) continue;
    // A question the regenerated turn asks first leaves its context as an assistant row (`clarify-note-*`, state/reducer.ts): it stays
    // in the column and is not the answer. A turn can also say ordinary commentary before its final answer (agent_chat/claude.rs emits
    // each text block as its own message), so the answer is the last such row before the next message the person sent, never the first.
    let to = -1;
    let ended = false;
    // every message of the same words before the answer: a double press of Regenerate sends two, and none may stay drawn
    const repeats = [items[sent]!.id];
    for (let n = sent + 1; n < items.length; n++) {
      const row = items[n]!;
      // A message of other words ends the turn. So does any message once an answer is found (it starts the next turn, which a later
      // mark owns); the same words again before any answer is a second press of Regenerate, which the answer still serves.
      if (row.kind === "user" && (to >= 0 || row.text.trim() !== mark.text.trim())) {
        ended = true;
        break;
      }
      if (row.kind === "user" && !row.error && !hidden.has(row.id)) repeats.push(row.id);
      // an automation's answer is drawn by its own branch, which has no flip, so it is never the answer a version group lands on
      if (row.kind === "assistant" && !row.id.startsWith(CLARIFY_NOTE) && !row.watch) to = n;
    }
    if (to < 0 || (live && !ended)) continue;
    const chain = byAnswer.get(mark.from) ?? [mark.from];
    byAnswer.delete(mark.from);
    byAnswer.set(items[to]!.id, [...chain, items[to]!.id]);
    hidden.add(mark.from);
    for (const id of repeats) {
      hidden.add(id);
      // a repeated message is in no chain (a chain holds answers), so its focus goes to the answer that replaced it too
      standsIn.set(id, items[to]!.id);
    }
  }
  return { hidden, byAnswer, standsIn };
}

/** The answer that now stands for the hidden row `id`, which focus is handed to when it was inside that row; null when `id` is drawn. */
export function handoverTo(v: Versions, id: string): string | null {
  if (!v.hidden.has(id)) return null;
  const shownFor = (answer: string): string | null => {
    for (const [shown, chain] of v.byAnswer) if (chain.includes(answer)) return shown;
    return null;
  };
  const direct = shownFor(id);
  if (direct) return direct;
  // The answer a repeated message stood in for may itself have been regenerated since, so it is resolved through the chains to the
  // answer that is drawn now, never left on a hidden intermediate.
  const stood = v.standsIn.get(id);
  return stood === undefined ? null : (shownFor(stood) ?? stood);
}

/** The version a flip shows: `pick` (0-based, from the person's flips) kept inside what there is, the newest when none was picked. */
export function shownVersion(count: number, pick: number | undefined): number {
  if (count <= 0) return 0;
  return pick === undefined ? count - 1 : Math.min(Math.max(pick, 0), count - 1);
}

/** The flip's next place: a step in `dir`, stopping at either end (the flow's flip does not wrap). */
export const flipTo = (count: number, at: number, dir: -1 | 1): number => Math.min(Math.max(at + dir, 0), count - 1);

/** The row before row `at` that the column draws: a divider (a new day, a quiet gap) is measured from it, so hiding a replaced
 *  message does not leave the answer that replaced it under the earlier day's label. */
export function previousShown(items: readonly TimelineItem[], at: number, hidden: ReadonlySet<string>): TimelineItem | undefined {
  for (let i = at - 1; i >= 0; i--) if (!hidden.has(items[i]!.id)) return items[i];
  return undefined;
}

/** The rows the column draws: what the pinned prompt and the "Jump to latest" count are read from, since a hidden row has no element to
 *  measure. The underlying items stay whole for the request history. */
export const drawnItems = (items: readonly TimelineItem[], hidden: ReadonlySet<string>): TimelineItem[] => items.filter((i) => !hidden.has(i.id));

/** The person's last message the column draws. A message sent again for a regeneration is hidden (`Versions.hidden`), so the one that
 *  carries Edit is the last one still drawn: the earlier of the two with the same words. */
export function lastUserShown(items: readonly TimelineItem[], hidden: ReadonlySet<string>): TimelineItem | undefined {
  return [...items].reverse().find((i) => i.kind === "user" && !hidden.has(i.id));
}

/** The message that carries the "Read" mark: the id of the last drawn message that went out, and the read time of the very last one
 *  that went out, hidden or not, since the hidden resent message is the one the member actually read. */
export function sentMark(items: readonly TimelineItem[], hidden: ReadonlySet<string>): { id: string | undefined; readAt: number | undefined } {
  const sent = (i: TimelineItem) => i.kind === "user" && (!i.held || i.autoSteer) && !i.error && !i.steerUnknown;
  const all = [...items].reverse();
  const last = all.find(sent);
  const shown = all.find((i) => sent(i) && !hidden.has(i.id));
  const readAt = last && last.kind === "user" ? last.readAt : undefined;
  return { id: shown?.id, readAt };
}

/** The row as the column draws it: the one carrying the Read mark takes the resent message's read time even when that is undefined, so
 *  a resend not read yet clears the Read the drawn original earned before it. Any other row is returned as it is. */
export function withSentMark<T extends { id: string; readAt?: number }>(it: T, mark: { id: string | undefined; readAt: number | undefined }): T {
  return it.id === mark.id ? { ...it, readAt: mark.readAt } : it;
}

/** Where a History jump to message `id` lands: the row the column draws for it, and, when `id` is a replaced answer, the index of its
 *  version in that row's flip, so the flip is opened on the answer the search matched. An id that is drawn is returned unchanged. */
export function jumpTarget(v: Versions, id: string): { row: string; version?: number } {
  const row = handoverTo(v, id);
  if (row === null) {
    // The drawn answer owns its flip: an older pick the person left on it must not hide the answer the search matched.
    const own = v.byAnswer.get(id)?.indexOf(id) ?? -1;
    return own >= 0 ? { row: id, version: own } : { row: id };
  }
  const at = v.byAnswer.get(row)?.indexOf(id) ?? -1;
  return at >= 0 ? { row, version: at } : { row };
}

/** What a chat's column remembers of its regenerations for this window: the marks and the flips, per chat, kept outside any one
 *  component so that leaving a chat and coming back keeps them. Bounded: past `MAX_CHATS_REMEMBERED` the chat least recently written is
 *  forgotten, and its turns show as the two turns they are. A reload clears all of it. */
export const MAX_CHATS_REMEMBERED = 100;
export interface ChatMemory {
  marks: Regen[];
  picks: Record<string, number>;
}
const memory = new Map<string, ChatMemory>();
export const NO_MEMORY: ChatMemory = { marks: [], picks: {} };
export const recallChat = (chat: string): ChatMemory => memory.get(chat) ?? NO_MEMORY;
export function rememberChat(chat: string, next: ChatMemory): void {
  memory.delete(chat);
  memory.set(chat, next);
  while (memory.size > MAX_CHATS_REMEMBERED) memory.delete(memory.keys().next().value as string);
}
export const forgetAllChats = (): void => memory.clear();
