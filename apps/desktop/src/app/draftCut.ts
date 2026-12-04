// Where a draft is cut (item 324). A leaf of its own, so the resume snapshot (resume.ts) cuts a saved draft exactly as the draft store
// (drafts.ts) does without taking the store along.

/** The most a draft holds: what a second window's box allows too, so it never types what main would cut. */
export const DRAFT_CAP = 20_000;

/** The index just past the first `count` code points of `text` from `from` on, or the end of `text` when fewer are left. A code point
 *  is one for the box and for the API however many UTF-16 units it takes, and no pair of units is ever cut in half. */
export function endOfPoints(text: string, from: number, count: number): number {
  let i = from;
  for (let n = 0; n < count && i < text.length; n++) i += (text.codePointAt(i) ?? 0) > 0xffff ? 2 : 1;
  return i;
}

/** A draft cut where the box stops taking words (chat/parts/length.ts): at DRAFT_CAP code points, not UTF-16 units, so every message
 *  the box accepts is kept whole (an emoji is one for both, and no pair of units is cut in half), and without counting the spaces round
 *  the words, as the box does not. Text of DRAFT_CAP units or fewer is never longer than that in code points and is returned as it is. */
export function cutDraft(text: string): string {
  if (text.length <= DRAFT_CAP) return text;
  // the words are counted after the whole of the leading spaces, which count against nothing, and only DRAFT_CAP of those spaces are
  // kept, so a draft of nothing but spaces is bounded and a message the box takes never loses a word to the spaces before it
  const lead = text.length - text.trimStart().length;
  return text.slice(0, Math.min(lead, DRAFT_CAP)) + text.slice(lead, endOfPoints(text, lead, DRAFT_CAP));
}
