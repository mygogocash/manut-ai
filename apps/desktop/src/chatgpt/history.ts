// The chats brought over from ChatGPT as History's rows (item 311): Chat rows among the rest, each marked "From ChatGPT", found by
// their title, their last message and the word ChatGPT, as the other chats are found by theirs (pages/history.ts `matchWords`).
// Opening one reads it, read-only (ChatgptReader.tsx). An export can hold thousands, so with nothing typed History lists the
// newest of them and says the search finds the rest; with words typed it lists what they find.
import { hhmm } from "../app/time";
import { matchWords, type HistoryLane } from "../pages/history";
import type { HistoryRowView } from "../pages/HistoryPage";
import type { MessageHit } from "../pages/messageIndex";
import { gptKey } from "./searchIndex";
import type { ChatHead } from "./store";

/** How many History lists with nothing typed, and the most a search lists. */
export const GPT_LISTED = 50;
export const GPT_FOUND = 200;

/** The product's name, kept in English in every language, as the coding agents' names are. */
export const CHATGPT = "ChatGPT";

/** The rows for `heads` (newest first) that `query` finds and that are of the kind pressed, each with the time it is sorted by,
 *  and whether there are more than are listed. */
export function chatgptRows(
  heads: readonly ChatHead[],
  query: string,
  lane: HistoryLane | "all",
  untitled: string,
  open: (id: string, found?: { at: string; query: string }) => void,
  /** where a chat was found in one of its messages (searchIndex.ts), by `gptKey` */
  hits: ReadonlyMap<string, MessageHit> = new Map(),
): { rows: { ts: number; row: HistoryRowView }[]; more: boolean } {
  if (lane !== "all" && lane !== "chat") return { rows: [], more: false };
  const typed = query.trim() !== "";
  const found = typed ? heads.filter((h) => hits.has(gptKey(h.id)) || matchWords({ title: h.title, preview: h.preview, who: CHATGPT }, query, untitled)) : heads;
  const cap = typed ? GPT_FOUND : GPT_LISTED;
  const rows = found.slice(0, cap).map((h) => ({
    ts: h.updated,
    row: {
      key: `chatgpt:${h.id}`,
      bot: "",
      title: h.title || untitled,
      preview: h.preview,
      ...(hits.has(gptKey(h.id)) ? { line: hits.get(gptKey(h.id))?.line } : {}),
      who: CHATGPT,
      status: "idle" as const,
      time: hhmm(new Date(h.updated * 1000)),
      // a chat found in one of its messages opens at that message (311c)
      open: () => {
        const hit = hits.get(gptKey(h.id));
        if (hit) open(h.id, { at: hit.id, query });
        else open(h.id);
      },
      lane: "chat" as const,
      kind: "chatgpt" as const,
      // Remove on the row asks first (chatgpt/Chatgpt.tsx); the row only names the chat it would remove
      gptRemove: { id: h.id, title: h.title || untitled },
    } satisfies HistoryRowView,
  }));
  return { rows, more: found.length > cap };
}
