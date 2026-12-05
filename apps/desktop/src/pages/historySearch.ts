// What fills History's message index (item 302): the threads of the team, newest first, each read into the index once and again
// only when its row's stamp changed. A chat already open in the store is indexed from the store with no request; the rest are read
// with `readThread`, which opens no chat and changes nothing in the store. At most READ_AT_ONCE reads run together, so a few
// thousand chats are read in a steady stream and never a burst; the page searches what is read so far as it grows.
import type { MemberThread } from "../sidebar/menu";
import type { Chat } from "../state/types";
import { threadKey } from "../threads/types";
import { stampOf, type MessageIndex } from "./messageIndex";

/** How many threads are read at the same moment. */
export const READ_AT_ONCE = 4;

/** The key a thread has in the index: the same `bot:thread` History's rows are keyed by. */
export const indexKey = (bot: string, thread: string): string => `${bot}:${thread}`;

export type ReadThread = (bot: string, thread: string) => Promise<{ id?: string; text: string }[]>;

/** Brings `index` up to date with `entries` (newest first) and forgets every thread not among them. Resolves when every thread is
 *  held; `onRead` is told after each one so the page can search what is there. `stop()` true ends it early (the page left, or the
 *  words changed to nothing). A thread that cannot be read is skipped and tried again the next time. */
export async function fillIndex(
  index: MessageIndex,
  entries: readonly MemberThread[],
  chats: Readonly<Record<string, Chat>>,
  read: ReadThread,
  onRead: () => void,
  stop: () => boolean = () => false,
): Promise<void> {
  index.retain(new Set(entries.map((e) => indexKey(e.bot, e.row.thread))));
  const todo: MemberThread[] = [];
  for (const e of entries) {
    const key = indexKey(e.bot, e.row.thread);
    const stamp = stampOf(e.row);
    if (index.fresh(key, stamp)) continue;
    const open = chats[threadKey(e.bot, e.row.thread)];
    // a chat that still has older pages holds only part of the thread: it is read whole instead
    // and one that holds fewer messages than its row counts is behind it (a reconnect re-reads the rows, not the thread chats, so another
    // client's messages sent meanwhile are missing): it is read again, or they would stay unsearchable under the new stamp
    if (open?.loaded && !open.older && open.messages.length >= e.row.message_count) {
      index.set(key, stamp, open.messages);
      continue;
    }
    todo.push(e);
  }
  onRead();
  let next = 0;
  const worker = async () => {
    while (next < todo.length && !stop()) {
      const e = todo[next++];
      try {
        const messages = await read(e.bot, e.row.thread);
        // a fill that was replaced while this read ran must not overwrite what the newer fill stored for the thread
        if (stop()) break;
        index.set(indexKey(e.bot, e.row.thread), stampOf(e.row), messages);
        onRead();
      } catch {
        /* an offline bot or a thread removed meanwhile: left out of the search until the next time */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_AT_ONCE, todo.length) }, worker));
}
