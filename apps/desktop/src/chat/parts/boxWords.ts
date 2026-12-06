// Words handed to the box that is open for a chat (item 324). A send whose box went while it was on its way gives back the words of
// the files that Attach as file made, if it then fails. A box for that chat that opened again meanwhile read its draft before they
// were in it and does not read it again, and what it holds may be longer than a draft is (a paste past the limit is kept whole in
// a box, and cut to 20,000 characters in the draft), so the words are not written to the draft under it: they are handed to the box,
// which puts them in front of what it holds. With no box open the caller keeps them as the draft instead.
type Take = (words: readonly string[]) => void;

/** The boxes open for each chat, each with what it does when something is handed to it. */
function channel<F extends (arg: never) => void>() {
  const boxes = new Map<string, Set<F>>();
  return {
    listen(key: string, fn: F): () => void {
      const set = boxes.get(key) ?? new Set<F>();
      set.add(fn);
      boxes.set(key, set);
      return () => {
        set.delete(fn);
        // an empty set must not keep the key alive
        if (set.size === 0 && boxes.get(key) === set) boxes.delete(key);
      };
    },
    hand(key: string, arg: Parameters<F>[0]): boolean {
      const set = boxes.get(key);
      if (!set?.size) return false;
      set.forEach((fn) => fn(arg as never));
      return true;
    },
  };
}

const words = channel<Take>();

/** The box of chat `key` takes words handed to it. Returns the way to stop, for an effect's cleanup. */
export function listenForWords(key: string, take: Take): () => void {
  return words.listen(key, take);
}

/** Hands `words` to the box open for chat `key`. False when there is none, and then nothing was taken. */
export function handWords(key: string, put: readonly string[]): boolean {
  return words.hand(key, put);
}

// A send that went after the box that began it had gone (Home opens the chat it starts, and the person may come back to Home before
// the send ends). A box for that chat that opened again meanwhile read its draft while the words were still in it, and does not read it
// again, so it would show the sent words, write them back as the draft at its next edit, and send them again at the next Enter. The
// send tells that box what it took, and the box takes those words out as the box that began the send would have (Composer `spend`):
// words typed after them stay.
type Spent = (taken: string) => void;
const spent = channel<Spent>();

/** The box of chat `key` takes out of what it holds the words a send took, when that send ends after the box that began it has gone. */
export function listenForSpent(key: string, take: Spent): () => void {
  return spent.listen(key, take);
}

/** Tells the box open for chat `key` that a send took `taken`. False when no box is open, and then there is nothing to take them from. */
export function handSpent(key: string, taken: string): boolean {
  return spent.hand(key, taken);
}

// The box shows the handed words and what the person typed whole, but the draft it writes holds 20,000 characters, and what the person
// typed has its room first there, as it has when a box is left with a file unsent (app/drafts.ts `putWordsBack`): the words give way,
// not the person's. So the box remembers which words are in front of its text, and writes its draft from the two apart.

/** What the person typed after the handed `words`, when `all`, the box's text, still begins with them; null when it does not (they were
 *  edited, or the text is another's). The blank line the box put between them (`takeWords`: two line breaks) is not something the
 *  person typed, so it goes, or what is left of it if they took one out. Every other space and line break is theirs and stays: a
 *  list they indented keeps its indents. */
export function typedAfter(words: string, all: string): string | null {
  if (!words || !all.startsWith(words)) return null;
  return all.slice(words.length).replace(/^\n{1,2}/, "");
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
