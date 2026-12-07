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

/** The keys of the chats whose indexed text is the text they have now: a search over these never shows a line of old content. */
export const freshKeys = (index: MessageIndex, heads: readonly Pick<ChatHead, "id" | "updated" | "count" | "sig">[]): string[] =>
  heads.filter((h) => index.fresh(gptKey(h.id), gptStamp(h))).map((h) => gptKey(h.id));

/** What a chat looked like when it was read: a second import that changed it changes the stamp, and it is read again. */
export const gptStamp = (h: Pick<ChatHead, "updated" | "count" | "sig">): string => `${h.updated}:${h.count}:${h.sig ?? ""}`;

/** The messages of `chat` that fit `limit` characters (GPT_CHAT_CHARS unless the index has less room), in order. A message that would
 *  cross the limit is cut at it. `cut` is true when any text was left out. */
export function indexable(chat: ImportedChat, limit: number = GPT_CHAT_CHARS): { msgs: { id: string; text: string }[]; cut: boolean } {
  const cap = Math.min(limit, GPT_CHAT_CHARS);
  const msgs: { id: string; text: string }[] = [];
  let used = 0;
  let cut = false;
  chat.messages.forEach((m, i) => {
    if (!m.text) return;
    if (used >= cap) {
      cut = true;
      return;
    }
    const text = m.text.length > cap - used ? m.text.slice(0, cap - used) : m.text;
    if (text.length < m.text.length) cut = true;
    used += text.length;
    msgs.push({ id: `#${i}`, text });
  });
  return { msgs, cut };
}

/** The chats each index holds only in part, so a later fill (which skips fresh chats) still says some text is not searched. */
const cutKeys = new WeakMap<MessageIndex, Set<string>>();
/** The subset of those cut only because the whole index was full (not because the chat is over its own budget): they are read again
 *  once room is freed, where a chat over its own budget would be cut the same way every time. */
const budgetCutKeys = new WeakMap<MessageIndex, Set<string>>();

/** Brings `index` up to date with `heads` (newest first) and forgets every chat not among them. Resolves with whether a budget
 *  left some text unsearched (a chat unread, or a chat cut short). `onRead` is told after each chat so the page can search what is there; `stop()` true ends it early. A chat
 *  that cannot be read is skipped and tried again the next time. */
export async function fillGptIndex(
  index: MessageIndex,
  heads: readonly ChatHead[],
  get: (id: string) => Promise<ImportedChat | null>,
  onRead: () => void,
  stop: () => boolean = () => false,
): Promise<{ capped: boolean }> {
  index.retain(new Set(heads.map((h) => gptKey(h.id))));
  const cuts = cutKeys.get(index) ?? new Set<string>();
  cutKeys.set(index, cuts);
  for (const k of cuts) if (!index.has(k)) cuts.delete(k);
  const budgetCuts = budgetCutKeys.get(index) ?? new Set<string>();
  budgetCutKeys.set(index, budgetCuts);
  for (const k of budgetCuts) if (!index.has(k)) budgetCuts.delete(k);
  // A chat cut by the full index is read again as soon as the index has room (a removal freed some); complete chats stay fresh.
  const todo = heads.filter((h) => !index.fresh(gptKey(h.id), gptStamp(h)) || (budgetCuts.has(gptKey(h.id)) && index.chars < GPT_INDEX_CHARS));
  // A chat that changed keeps no old text while its new text waits (or never gets read, the index being full).
  // A fresh partial chat keeps its prefix until the replacement read succeeds: a read that fails must not take away words that were searchable.
  for (const h of todo) if (!index.fresh(gptKey(h.id), gptStamp(h))) index.forget(gptKey(h.id));
  for (const k of cuts) if (!index.has(k)) cuts.delete(k);
  for (const k of budgetCuts) if (!index.has(k)) budgetCuts.delete(k);
  let next = 0;
  // Chats left unread because the index was full. Chats cut short are counted from `cuts` at the end, so a partial chat that
  // a later read made whole no longer keeps the coverage notice up.
  let skipped = false;
  const worker = async () => {
    while (next < todo.length && !stop()) {
      if (index.chars >= GPT_INDEX_CHARS) {
        skipped = true;
        return;
      }
      const h = todo[next++];
      try {
        const chat = await get(h.id);
        // a fill replaced while this read ran must not write: the page's words changed, or the chat was removed meanwhile
        if (stop() || !chat) continue;
        // The room is measured now, not before the read: four reads can finish together, and the total must stay within the budget.
        // A chat read again replaces its own held prefix, so that prefix counts as room.
        const { msgs, cut } = indexable(chat, GPT_INDEX_CHARS - (index.chars - index.charsOf(gptKey(h.id))));
        if (cut) {
          cuts.add(gptKey(h.id));
          // Read again once room is freed unless the chat already holds all of its own allowance, where no room would change it.
          const stored = msgs.reduce((n, m) => n + m.text.length, 0);
          if (stored >= GPT_CHAT_CHARS) budgetCuts.delete(gptKey(h.id));
          else budgetCuts.add(gptKey(h.id));
        } else {
          cuts.delete(gptKey(h.id));
          budgetCuts.delete(gptKey(h.id));
        }
        index.set(gptKey(h.id), gptStamp(h), msgs);
        onRead();
      } catch {
        /* a store that could not be read: left out of the search until the next time */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(GPT_READ_AT_ONCE, todo.length) }, worker));
  return { capped: skipped || cuts.size > 0 };
}
