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
