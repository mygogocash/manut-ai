// Words handed to the box that is open for a chat (item 324). A send whose box went while it was on its way gives back the words of
// the files that Attach as file made, if it then fails. A box for that chat that opened again meanwhile read its draft before they
// were in it and does not read it again, and what it holds may be longer than a draft is (a paste past the limit is kept whole in
// a box, and cut to 20,000 characters in the draft), so the words are not written to the draft under it: they are handed to the box,
// which puts them in front of what it holds. With no box open the caller keeps them as the draft instead.
type Take = (words: readonly string[]) => void;

const boxes = new Map<string, Set<Take>>();

/** The box of chat `key` takes words handed to it. Returns the way to stop, for an effect's cleanup. */
export function listenForWords(key: string, take: Take): () => void {
  const set = boxes.get(key) ?? new Set<Take>();
  set.add(take);
  boxes.set(key, set);
  return () => {
    set.delete(take);
    // an empty set must not keep the key alive
    if (set.size === 0 && boxes.get(key) === set) boxes.delete(key);
  };
}

/** Hands `words` to the box open for chat `key`. False when there is none, and then nothing was taken. */
export function handWords(key: string, words: readonly string[]): boolean {
  const set = boxes.get(key);
  if (!set?.size) return false;
  set.forEach((take) => take(words));
  return true;
}

// The box shows the handed words and what the person typed whole, but the draft it writes holds 20,000 characters, and what the person
// typed has its room first there, as it has when a box is left with a file unsent (app/drafts.ts `putWordsBack`): the words give way,
// not the person's. So the box remembers which words are in front of its text, and writes its draft from the two apart.

/** What the person typed after the handed `words`, when `all`, the box's text, still begins with them; null when it does not (they were
 *  edited, or the text is another's). The blank line the box put between them is not something the person typed. */
export function typedAfter(words: string, all: string): string | null {
  if (!words || !all.startsWith(words)) return null;
  return all.slice(words.length).replace(/^\s+/, "");
}

/** The words in front of a box's text once `put` goes in front of `held`: words handed before, if `held` still begins with them, are
 *  behind these and still in front of what was typed. */
export function frontAfter(front: string, held: string, put: string): string {
  return typedAfter(front, held) === null ? put : `${put}\n\n${front}`;
}

/** The words behind the files Attach as file made (the box's map of a file's id to its words), once the files `gone` have left the box
 *  for good: a send took them, or Set aside saved them. Their entries go, so a large paste is not held in memory by a box that stays open
 *  after it. Every other entry stays: a file still in the box, or one whose send may yet fail, is given its words back from it. */
export function releaseWords(made: Map<string, string>, gone: Iterable<string>): void {
  for (const id of gone) made.delete(id);
}

/** What a box that is left puts back as its chat's draft: the words in front of its text, if there are any (`front`, while `all` begins
 *  with them), before the words of the files it still holds, all of them before what the person typed. */
export function leaveWords(front: string, all: string, files: readonly string[]): { words: readonly string[]; typed: string } {
  const typed = typedAfter(front, all);
  return typed === null ? { words: files, typed: all } : { words: [front, ...files], typed };
}
