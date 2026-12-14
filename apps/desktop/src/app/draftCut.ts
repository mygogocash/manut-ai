// Where a draft is cut (item 324), and the limits the restart snapshot keeps drafts to. A leaf of its own, so the resume snapshot
// (resume.ts) cuts a saved draft and bounds the other workspaces' exactly as the draft store (drafts.ts) does without taking the store along.

/** The most a draft holds: what a second window's box allows too, so it never types what main would cut. */
export const DRAFT_CAP = 20_000;

/** The most drafts of the workspaces that are not open that the restart snapshot keeps, and the most of their files' words (item 361). A
 *  person has a handful, and the snapshot is one write shared by every session, which the browser refuses when it is too large: past the
 *  limit the ones written longest ago are left out of the snapshot (drafts.ts `otherDrafts`), and stay in the app until it quits. A
 *  snapshot read back is held to the same limit, so one that was changed by hand cannot bring back more. */
export const MAX_OTHER_DRAFTS = 50;

/** The longest id a workspace has: the bound the runtime puts on an id it reads (runtime/http/session.ts `MAX_SHOP_ID`). An id past it
 *  names no workspace, so it never becomes part of a key or of the snapshot. */
export const MAX_SHOP_ID = 256;

/** Between a workspace's id and a chat's key in a kept item's slot (draftScope.ts `slotOf`). No id or key holds it: an id that does is
 *  taken for none. */
export const SHOP_SEP = "\u0000";

/** Whether `id` can name a workspace: an id from outside that is empty, longer than the runtime lets an id be, or holds the separator, names
 *  none. The draft store and the restart snapshot (resume.ts) both ask it, so a snapshot never counts a box the store would refuse. */
export const isShopId = (id: string): boolean => id !== "" && id.length <= MAX_SHOP_ID && !id.includes(SHOP_SEP);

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

/** Words kept only to be put back in front of a draft later (drafts.ts `setUnsentWords`, the restart snapshot): the first DRAFT_CAP code
 *  points, since no more of them can come back, and one sign past them when words were left out after that point, so `wordsBack` still
 *  knows some did not fit. The sign is a word character and not the next character itself, which may be a space: a prefix ending in a
 *  space with the dropped words after it would read as whole. Only spaces left out add nothing, as they are no words lost. */
export function boundWords(words: string): string {
  const end = endOfPoints(words, 0, DRAFT_CAP);
  return words.slice(end).trim() ? `${words.slice(0, end)}.` : words.slice(0, end);
}
