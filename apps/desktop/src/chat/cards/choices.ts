// Display-only reading of a clarify choice, digit keys that pick one, answer formatting for single- and
// multi-select questions, and a bounded RAM-only store for unfinished question-card selections/notes across
// chat switches. The answer sent back for a choice keeps the original choice string intact.
import { composing } from "../../lib/ime";
import { endsWithAsciiCI } from "../../lib/linearText";
import { answerOf, EMPTY, type Pick } from "./answers";

export { answerOf, EMPTY, type Pick };

export interface ParsedChoice {
  title: string;
  /** Text after the first " — ", shown dimmer under the title; empty when there is none. */
  desc: string;
  /** The choice ended in "(Recommended)" or "(권장)"; the marker is cut from the text and shown as a badge. */
  recommended: boolean;
}

function stripBadge(text: string): string {
  const suffixLen = endsWithAsciiCI(text, text.length, "(recommended)") ? 13 : text.endsWith("(권장)") ? 4 : 0;
  return suffixLen > 0 ? text.slice(0, text.length - suffixLen).trimEnd() : text;
}

export function parseChoice(raw: string): ParsedChoice {
  let text = raw.trim();
  let recommended = false;
  const stripped = stripBadge(text);
  if (stripped && stripped !== text) {
    text = stripped;
    recommended = true;
  }
  text = text.replace(/ —$/, "");
  const at = text.indexOf(" — ");
  if (at <= 0) return { title: text, desc: "", recommended };
  return { title: text.slice(0, at).trim(), desc: text.slice(at + 3).trim(), recommended };
}

interface DigitKey {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: { isComposing?: boolean };
  target?: EventTarget | { tagName?: string; isContentEditable?: boolean } | null;
}

/** The 0-based row a digit key picks among `count` numbered rows, or -1 when the key is not a pick: a modifier
 *  is down, the key auto-repeats, an input method composes, the focus is in a text field, or the digit has no row. */
export function choiceIndexForKey(e: DigitKey, count: number): number {
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat || composing(e)) return -1;
  const el = e.target as { tagName?: string; isContentEditable?: boolean } | null | undefined;
  const tag = el?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el?.isContentEditable) return -1;
  if (!/^[1-9]$/.test(e.key)) return -1;
  const i = Number(e.key) - 1;
  return i < count ? i : -1;
}

/** Unfinished question-card selections/notes kept in RAM across chat switches until submitted, closed, or cleared. */
export interface QuestionDraft {
  /** Per-question picks for a multi-question interview, keyed by `qid`. */
  picks?: Record<string, Pick>;
  /** Selection/note for a standalone question with choices. */
  pick?: Pick;
  /** Free-text input for a standalone question with no choices. */
  text?: string;
}

/** Maximum unfinished question drafts retained in RAM (oldest-used entries are evicted past this bound). */
export const MAX_QUESTION_DRAFTS = 100;

interface DraftEntry {
  bot: string;
  requestId: string;
  askGen: number | undefined;
  draft: QuestionDraft;
  seenChat: boolean;
  seenItem: boolean;
}

const questionDrafts = new Map<string, DraftEntry>();
const sizeListeners = new Set<(size: number) => void>();

/** Collision-free composite identity for one generation of a question card in one chat so colons inside
 *  `bot` (e.g. `fold:buddy:t1`) or `requestId` never collide. */
export function questionDraftKey(bot: string, requestId: string, askGen?: number): string {
  return JSON.stringify([bot, requestId, askGen ?? null]);
}

function clonePick(p: Pick): Pick {
  return { chosen: [...p.chosen], other: p.other };
}

function isPickEmpty(p: Pick | undefined): boolean {
  return !p || (p.chosen.every((c) => !c.trim()) && !p.other.trim());
}

function isDraftEmpty(d: QuestionDraft): boolean {
  const hasPicks = d.picks !== undefined && Object.values(d.picks).some((p) => !isPickEmpty(p));
  const hasPick = !isPickEmpty(d.pick);
  const hasText = Boolean(d.text && d.text.trim().length > 0);
  return !hasPicks && !hasPick && !hasText;
}

function cloneDraft(d: QuestionDraft): QuestionDraft {
  const out: QuestionDraft = {};
  if (d.picks) {
    const cloned: Record<string, Pick> = {};
    for (const [qid, p] of Object.entries(d.picks)) {
      if (!isPickEmpty(p)) cloned[qid] = clonePick(p);
    }
    if (Object.keys(cloned).length > 0) out.picks = cloned;
  }
  if (d.pick && !isPickEmpty(d.pick)) out.pick = clonePick(d.pick);
  if (d.text && d.text.trim().length > 0) out.text = d.text;
  return out;
}

function notifySize(): void {
  const size = questionDrafts.size;
  for (const fn of [...sizeListeners]) fn(size);
}

/** Subscribes to changes in the number of RAM-cached question drafts (used to attach/detach store pruning). */
export function onQuestionDraftSize(fn: (size: number) => void): () => void {
  sizeListeners.add(fn);
  return () => sizeListeners.delete(fn);
}

/** Distinct chat/bot keys that currently have at least one RAM-cached question draft. */
export function questionDraftBots(): string[] {
  const bots = new Set<string>();
  for (const entry of questionDrafts.values()) bots.add(entry.bot);
  return [...bots];
}

/** Reads an unfinished question draft from RAM (refreshing its LRU recency), or `null` when none exists. */
export function readQuestionDraft(bot: string, requestId: string, askGen?: number): QuestionDraft | null {
  const k = questionDraftKey(bot, requestId, askGen);
  const entry = questionDrafts.get(k);
  if (!entry) return null;
  questionDrafts.delete(k);
  questionDrafts.set(k, entry);
  return cloneDraft(entry.draft);
}

/** Saves an unfinished question draft in RAM only (never web storage or disk). Empty or whitespace-only drafts
 *  remove the entry and return `false`; returns `true` when an active entry is stored. */
export function saveQuestionDraft(
  bot: string,
  requestId: string,
  askGen: number | undefined,
  draft: QuestionDraft,
  seen?: { chat: boolean; item: boolean },
): boolean {
  const k = questionDraftKey(bot, requestId, askGen);
  if (isDraftEmpty(draft)) {
    if (questionDrafts.delete(k)) notifySize();
    return false;
  }
  const prev = questionDrafts.get(k);
  const wasEmpty = questionDrafts.size === 0;
  questionDrafts.delete(k);
  questionDrafts.set(k, {
    bot,
    requestId,
    askGen,
    draft: cloneDraft(draft),
    seenChat: Boolean(prev?.seenChat || seen?.chat),
    seenItem: Boolean(prev?.seenItem || seen?.item),
  });
  while (questionDrafts.size > MAX_QUESTION_DRAFTS) {
    const oldest = questionDrafts.keys().next();
    if (oldest.done) break;
    questionDrafts.delete(oldest.value);
  }
  if (wasEmpty && questionDrafts.size > 0) notifySize();
  return true;
}

/** Removes one question draft from RAM (called on successful submit or once the ask closes). */
export function clearQuestionDraft(bot: string, requestId: string, askGen?: number): void {
  if (questionDrafts.delete(questionDraftKey(bot, requestId, askGen)) && questionDrafts.size === 0) {
    notifySize();
  }
}

/** Removes every unfinished question draft belonging to `bot` (for chat deletion or reset). */
export function clearQuestionDraftsForBot(bot: string): void {
  let changed = false;
  for (const [k, entry] of [...questionDrafts]) {
    if (entry.bot === bot) {
      questionDrafts.delete(k);
      changed = true;
    }
  }
  if (changed && questionDrafts.size === 0) notifySize();
}

/** Clears every unfinished question draft in RAM (for deliberate sign-out or test teardown). */
export function clearAllQuestionDrafts(): void {
  if (questionDrafts.size === 0) return;
  questionDrafts.clear();
  notifySize();
}

/** Prunes RAM drafts whose chat was deleted/reset or whose ask is no longer open. Entries that were never
 *  observed in the store stay untouched so isolated component renders without store seeding are unaffected.
 *  When `onlyBots` is provided, only entries belonging to those bots are inspected. */
export function pruneQuestionDrafts(
  inspect: (bot: string, requestId: string, askGen: number | undefined) => "open" | "closed" | "missing_item" | "missing_chat",
  onlyBots?: ReadonlySet<string>,
): void {
  if (questionDrafts.size === 0) return;
  let removed = false;
  for (const [k, entry] of [...questionDrafts]) {
    if (onlyBots && !onlyBots.has(entry.bot)) continue;
    const status = inspect(entry.bot, entry.requestId, entry.askGen);
    if (status === "open") {
      entry.seenChat = true;
      entry.seenItem = true;
    } else if (status === "closed") {
      questionDrafts.delete(k);
      removed = true;
    } else if (status === "missing_item") {
      entry.seenChat = true;
      if (entry.seenItem) {
        questionDrafts.delete(k);
        removed = true;
      }
    } else if (entry.seenChat) {
      questionDrafts.delete(k);
      removed = true;
    }
  }
  if (removed && questionDrafts.size === 0) notifySize();
}
