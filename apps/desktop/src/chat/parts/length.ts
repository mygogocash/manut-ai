// How long a message may be (item 324, the flow's "Near the length limit" and "Over 20,000 characters"). The flow's limit is
// 20,000 characters, with a counter from 18,000. Connected's API takes at most 8,000 (apps/api chat-store.ts MAX_TEXT_CHARS),
// which its runtime refuses before asking (runtime/http/chat.ts), so a box there counts to that instead, and a message never
// looks sendable that the API would refuse. Characters are counted as the API counts them: by code point, of the words without
// the spaces around them, so Thai counts as any other script and an emoji as one.
import { runtimeKind } from "../../runtime";
import type { RuntimeKind } from "../../runtime/adapter";
import { MAX_CHAT_TEXT } from "../../runtime/http/chat";

/** The flow's limit, for every runtime but Connected. */
export const BOX_MAX_CHARS = 20_000;

/** The most one message may hold on the runtime this app started with. */
export function boxLimit(kind: RuntimeKind = runtimeKind()): number {
  return kind === "http" ? MAX_CHAT_TEXT : BOX_MAX_CHARS;
}

/** Whether a message's words can go as a file instead (Attach as file): not on Connected, whose chat takes no files yet
 *  (runtime/http/host.ts, `chat.attach`). */
export function wordsAsFile(kind: RuntimeKind = runtimeKind()): boolean {
  return kind !== "http";
}

export interface Length {
  /** the characters counted (0 while the counter is not shown: a short message is not counted at all) */
  n: number;
  /** the counter shows: 90% of the limit or more, the flow's 18,000 of 20,000 */
  near: boolean;
  /** at the limit: the box takes no more words, though it keeps every word it has */
  full: boolean;
  /** past the limit: Send waits, and the box offers to attach the words as a file */
  over: boolean;
}

/** Whether the box, full, refuses an input before it lands (item 324, the flow's "the box stops taking text"): typing, a key or a line
 *  break, so no more words are added one by one. Text that comes in whole, a paste or a drop, is kept: it lands past the limit, where
 *  the box keeps every word of it and offers them as a file, while a refused one puts none of its words in and nothing says why, and a
 *  text dragged within the box, whose removal runs first, would be lost with it. Nor is an insertion over a selection refused (`caret`
 *  says there is none), one that cannot be stopped (a composition's own steps), or an input that does not insert. */
export function refusesInsert(full: boolean, input: { inputType: string; cancelable: boolean }, caret: boolean): boolean {
  if (!full || !caret || !input.cancelable || !input.inputType.startsWith("insert")) return false;
  return !(input.inputType.startsWith("insertFromPaste") || input.inputType === "insertFromDrop");
}

/** What the box says about the length of `text` against `max`. */
export function lengthOf(text: string, max: number): Length {
  const from = Math.floor(max * 0.9);
  // a string has at least as many UTF-16 units as code points: one shorter than the counter's start is never near it
  if (text.length < from) return { n: 0, near: false, full: false, over: false };
  let n = 0;
  for (const _ of text.trim()) n += 1;
  return { n, near: n >= from, full: n >= max, over: n > max };
}
