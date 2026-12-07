// Search inside every message of an imported chat (item 311b). History's message index (pages/messageIndex.ts, item 302) holds the
// runtime's threads; its fill forgets every key that is not a runtime thread, so the imported chats get an index of their own,
// the same class, and the page merges the two sets of hits. The chats are read from the store here, newest first and a few at a
// time, and only once the person types, so an empty search box costs nothing and no message is held before then.
//
// An export can hold hundreds of megabytes (decisions/311-chatgpt-import.md), so the index has a budget: a chat contributes at most
// GPT_CHAT_CHARS of its text, and once the index holds GPT_INDEX_CHARS no further chat is read. Chats left out that way are
// still found by their title and last message, and `capped` tells the page to say so.
import { MessageIndex } from "../pages/messageIndex";
import type { ImportedChat } from "./conversation";
import type { ChatHead } from "./store";

/** How many chats are read at the same moment. */
export const GPT_READ_AT_ONCE = 4;
/** The most text one chat adds to the index; later messages of a longer chat are not searched. */
export const GPT_CHAT_CHARS = 200_000;
/** The most text the whole index holds; chats after it are searched by title and last message only. */
export const GPT_INDEX_CHARS = 30_000_000;

/** The key an imported chat has in its index: History's row key for it. */
export const gptKey = (id: string): string => `chatgpt:${id}`;

/** What a chat looked like when it was read: a second import that changed it changes the stamp, and it is read again. */
export const gptStamp = (h: Pick<ChatHead, "updated" | "count">): string => `${h.updated}:${h.count}`;

/** The messages of `chat` that fit GPT_CHAT_CHARS, in order. A message that would cross the limit is cut at it. */
export function indexable(chat: ImportedChat): { id: string; text: string }[] {
  const out: { id: string; text: string }[] = [];
  let used = 0;
  chat.messages.forEach((m, i) => {
    if (used >= GPT_CHAT_CHARS || !m.text) return;
    const text = m.text.length > GPT_CHAT_CHARS - used ? m.text.slice(0, GPT_CHAT_CHARS - used) : m.text;
    used += text.length;
    out.push({ id: `#${i}`, text });
  });
  return out;
}

/** Brings `index` up to date with `heads` (newest first) and forgets every chat not among them. Resolves with whether the budget
 *  left some chats unread. `onRead` is told after each chat so the page can search what is there; `stop()` true ends it early. A chat
 *  that cannot be read is skipped and tried again the next time. */
export async function fillGptIndex(
  index: MessageIndex,
  heads: readonly ChatHead[],
  get: (id: string) => Promise<ImportedChat | null>,
  onRead: () => void,
  stop: () => boolean = () => false,
): Promise<{ capped: boolean }> {
  index.retain(new Set(heads.map((h) => gptKey(h.id))));
  const todo = heads.filter((h) => !index.fresh(gptKey(h.id), gptStamp(h)));
  let next = 0;
  let capped = false;
  const worker = async () => {
    while (next < todo.length && !stop()) {
      if (index.chars >= GPT_INDEX_CHARS) {
        capped = true;
        return;
      }
      const h = todo[next++];
      try {
        const chat = await get(h.id);
        // a fill replaced while this read ran must not write: the page's words changed, or the chat was removed meanwhile
        if (stop() || !chat) continue;
        index.set(gptKey(h.id), gptStamp(h), indexable(chat));
        onRead();
      } catch {
        /* a store that could not be read: left out of the search until the next time */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(GPT_READ_AT_ONCE, todo.length) }, worker));
  return { capped };
}
