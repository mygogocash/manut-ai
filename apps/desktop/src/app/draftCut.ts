// Where a draft is cut (item 324). A leaf of its own, so the resume snapshot (resume.ts) cuts a saved draft exactly as the draft store
// (drafts.ts) does without taking the store along.

/** The most a draft holds: what a second window's box allows too, so it never types what main would cut. */
export const DRAFT_CAP = 20_000;

/** A draft cut where the box stops taking words (chat/parts/length.ts): at DRAFT_CAP code points, not UTF-16 units, so every message
 *  the box accepts is kept whole (an emoji is one for both, and no pair of units is cut in half), and without counting the spaces round
 *  the words, as the box does not. Text of DRAFT_CAP units or fewer is never longer than that in code points and is returned as it is. */
export function cutDraft(text: string): string {
  if (text.length <= DRAFT_CAP) return text;
  // the leading spaces are bounded too, so a draft of nothing but spaces is not kept whole
  let i = Math.min(text.length - text.trimStart().length, DRAFT_CAP);
  for (let n = 0; n < DRAFT_CAP && i < text.length; n++) i += (text.codePointAt(i) ?? 0) > 0xffff ? 2 : 1;
  return text.slice(0, i);
}
