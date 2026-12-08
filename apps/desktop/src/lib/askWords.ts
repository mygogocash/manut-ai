// The words of a waiting ask that a person may change before it is sent (item 237n, Change on an approval card). The card and every
// runtime that revises an ask read them by this one rule, so the box never takes words the runtime would refuse, and a runtime
// refuses the same words whatever sent them.

/** The most a changed ask's words may be, in UTF-16 units, which is what the card's text box counts. A chat reply is far shorter;
 *  past this the box stops taking characters and the runtime refuses the words. */
export const ASK_WORDS_MAX = 2000;

/** The words as they will be sent (trimmed), or why they cannot be: nothing left once trimmed, or longer than `ASK_WORDS_MAX`. */
export function askWords(raw: unknown): { ok: true; words: string } | { ok: false; why: "empty" | "too_long" } {
  if (typeof raw !== "string") return { ok: false, why: "empty" };
  const words = raw.trim();
  if (!words) return { ok: false, why: "empty" };
  if (words.length > ASK_WORDS_MAX) return { ok: false, why: "too_long" };
  return { ok: true, words };
}
