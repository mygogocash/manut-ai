// "Open the chat at that message" (item 302): History sets where it wants the next opened chat to land, and the chat's timeline
// takes it once its rows are drawn. A module variable, not the store: it is a one-shot hand-over between two screens that is
// never worth saving, and a chat that never draws the message (it was removed) simply leaves it to be replaced.
let want: { chat: string; id: string } | null = null;

/** Ask for chat `chat` (a bot's name, or a thread's `fold:` key) to be shown at message `id` when it next draws. */
export function jumpTo(chat: string, id: string): void {
  want = { chat, id };
}

/** The message to show in chat `chat`, once: null when none was asked for there. `has` says whether the message is drawn yet; an
 *  ask that cannot be met yet stays, so a chat still loading its messages keeps it. */
export function takeJump(chat: string, has: (id: string) => boolean): string | null {
  if (!want || want.chat !== chat || !has(want.id)) return null;
  const { id } = want;
  want = null;
  return id;
}

/** The message chat `chat` is asked to open at, without taking it: a conversation whose older pages are not read yet reads them
 *  until this one is drawn (threads/ShowOlderMessages.tsx). Null when the ask is for another chat or none. */
export function wantedJump(chat: string): string | null {
  return want && want.chat === chat ? want.id : null;
}

/** Drops a pending ask (a test's, or one the person walked away from). */
export function clearJump(): void {
  want = null;
}
