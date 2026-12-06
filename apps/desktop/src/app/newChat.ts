// A new chat with Manut, asked for from outside Home (⌘N, ⌘⇧O, the palette: item 301). Home is where a new chat starts, so the
// ask is to open Home and put the cursor in its box. Home's box registers here once it is on screen. A press made while Home is
// not on screen leaves a note, and the box that mounts with the page takes it, as the + menu does for ⌘N on the Code page
// (sessions/newMenu.ts).

const openers = new Set<() => void>();
/** A press made while no Home box was on screen. */
let pending = false;

/** Home's box registers here. A press that came before the page was drawn is answered at once. */
export function onNewChat(f: () => void): () => void {
  openers.add(f);
  if (pending) {
    pending = false;
    f();
  }
  return () => {
    openers.delete(f);
  };
}

/** Ask for the box: the one on screen takes the focus, else the next one to mount does. */
export function requestNewChat(): void {
  if (!openers.size) {
    pending = true;
    return;
  }
  for (const f of [...openers]) f();
}

/** Tests: forget a note nobody took. */
export function resetNewChat(): void {
  pending = false;
  openers.clear();
}
