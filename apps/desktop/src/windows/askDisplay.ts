// Which surface holds the live buttons of a lane's asks (item 163e, docs/second-window.md "An ask appears once and settles once").
// A lane shown in its own window has its ask cards there and nowhere else: main keeps the summaries (Needs you lists the ask once,
// Home counts it) and loses every button that would settle it, so a second set of buttons never exists for an ask.
//
// This is a display fact and nothing more. It decides nothing: an answer from the surface that holds the buttons goes through
// `settleApproval` like every other (chat/cards/respond.ts), and the runtime with approval-core settles it once. The owner's binding of a
// lane (laneOwner.ts) takes the hold before it publishes the first live ask to the window and gives it back after it has stopped,
// so the old surface loses its buttons before the new one gains them and never the other way round.
//
// It is a leaf on purpose: the settlement entry, Home, the notification code and the cards all read it, and none of them may pull the
// window machinery in with it.

/** Where an ask's live buttons are: in this window ("main"), or in the window the lane was moved to ("elsewhere"). */
export type Display = "main" | "elsewhere";

// By the lane's chat key, one token per binding that holds it. A lane has one window, but a count of holders keeps a binding that
// ends late from giving back a hold that a newer binding of the same lane took.
const held = new Map<string, Set<symbol>>();
const listeners = new Set<() => void>();

let version = 0;
const changed = () => {
  version += 1;
  listeners.forEach((fn) => fn());
};

/** Takes the live buttons of chat `chat`'s asks away from this window. Returns how they are given back, once. */
export function holdAsks(chat: string): () => void {
  const token = Symbol(chat);
  const tokens = held.get(chat) ?? new Set<symbol>();
  tokens.add(token);
  held.set(chat, tokens);
  changed();
  return () => {
    const now = held.get(chat);
    if (!now?.delete(token)) return;
    if (now.size === 0) held.delete(chat);
    changed();
  };
}

/** Where the live buttons of chat `chat`'s asks are now. */
export function askDisplay(chat: string): Display {
  return held.has(chat) ? "elsewhere" : "main";
}

/** A number that moves whenever any lane's asks move to another window or come back, for a page that lists asks of every lane. */
export function askDisplayVersion(): number {
  return version;
}

/** Hears a lane's asks move to another window or come back. Returns how to stop hearing. */
export function onAskDisplay(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Gives every hold back, for a test that began with none. */
export function resetAskDisplay(): void {
  if (held.size === 0) return;
  held.clear();
  changed();
}
