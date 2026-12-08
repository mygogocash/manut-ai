// Where an imported chat opens when a search found it by one of its messages (item 311c). The index (searchIndex.ts) names a message
// by its place in the chat ("#3"), and a second import of the same chat can have changed what stands there. So the place is trusted
// only while that message still holds the words that were searched: otherwise the chat opens at the top, with no mark, rather than
// at a message that is not the one the row showed.
import type { ImportedChat } from "./conversation";

/** The position a search hit names, or null when `id` is not one this index writes. */
export function hitPosition(id: string): number | null {
  const m = /^#(\d{1,9})$/.exec(id);
  return m ? Number(m[1]) : null;
}

/** The index in `chat.messages` of the message the hit `id` found for `query`, or null when it is gone or has changed. */
export function findHitMessage(chat: ImportedChat, id: string, query: string): number | null {
  const at = hitPosition(id);
  const q = query.trim().toLowerCase();
  if (at === null || !q) return null;
  const text = chat.messages[at]?.text;
  return text && text.toLowerCase().includes(q) ? at : null;
}
