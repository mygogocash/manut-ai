// What an answer says in its own chat's box (item 324). The flow's "Copy" says "Copied" twice: on the button for 2 seconds, and in
// a toast for 4. The toast shelf sits above the box and belongs to the Composer, while the Copy button sits in an answer high up
// the thread, and neither renders the other. So the answer posts its words here under its chat's key, and the box open for that
// chat says them in its shelf. A chat with no box open (a view that only reads) has no listener, and the words are dropped: the
// button's own "Copied" still shows, so nothing is lost but the toast.
type Say = (text: string) => void;

const boxes = new Map<string, Set<Say>>();

/** The box of chat `key` listens for what its answers say. Returns the way to stop, for an effect's cleanup. */
export function listenInBox(key: string, say: Say): () => void {
  const set = boxes.get(key) ?? new Set<Say>();
  set.add(say);
  boxes.set(key, set);
  return () => {
    set.delete(say);
    // an empty set must not keep the key alive: a chat opened and closed a thousand times leaves nothing behind
    if (set.size === 0 && boxes.get(key) === set) boxes.delete(key);
  };
}

/** Says `text` in the box open for chat `key`, if there is one. */
export function sayInBox(key: string, text: string): void {
  boxes.get(key)?.forEach((say) => say(text));
}

/** Whether a box is open for chat `key` now: the same list says it. A send that fails after its own box has gone asks, to hand the
 *  words it gives back to a box that has opened again since, which read its draft before they were in it (item 324). */
export function boxIsOpen(key: string): boolean {
  return boxes.has(key);
}
