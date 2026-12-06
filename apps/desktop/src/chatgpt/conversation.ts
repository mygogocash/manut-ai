// One conversation of a ChatGPT export as History keeps it (item 311): only what the person saw on screen. The export writes each
// conversation as a tree, `mapping`, of nodes that name their `parent` and `children`: editing a message or asking for another
// answer starts a branch beside the old one, and `current_node` is the node the conversation was left on. The visible chat is
// the path from the root to that node, so this walks up from it by `parent` and keeps nothing of the other branches.
//
// On that path it keeps the person's messages and ChatGPT's answers. System messages, tools' calls and results (an answer
// addressed to a tool, a tool's own message), hidden context and the model's thoughts are left out, as ChatGPT leaves them
// off the screen. An attachment keeps its name only, never its bytes: the export does not hold most of them, and a name is
// what the person needs to recognise the chat.

export interface ImportedMessage {
  role: "user" | "assistant";
  text: string;
  /** seconds since the epoch, when the export says */
  at: number | null;
  /** the names of the files the message carried, when it carried any */
  files?: string[];
}

export interface ImportedChat {
  /** the export's own conversation id, so a second import of the same file finds the same chats (`chatgpt:` keeps it apart) */
  id: string;
  title: string;
  /** seconds since the epoch */
  created: number;
  updated: number;
  messages: ImportedMessage[];
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const secs = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : null);

/** The longest path walked up a tree: a real conversation is far shorter, and a loop in a damaged file ends here. */
const MAX_PATH = 100_000;

/** The text a message shows: its parts that are text, for the two kinds of content the person sees as words. Anything else (a
 *  tool's code, its output, the model's thoughts, browsing results, the person's saved instructions) is not shown, so it is "". */
function shownText(content: Obj | null): string {
  if (!content) return "";
  const kind = str(content.content_type);
  if (kind !== "text" && kind !== "multimodal_text") return "";
  const parts = Array.isArray(content.parts) ? content.parts : [];
  return parts
    .filter((p): p is string => typeof p === "string")
    .join("\n")
    .trim();
}

/** The names of the files a message carried. */
function fileNames(meta: Obj | null): string[] {
  const list = meta && Array.isArray(meta.attachments) ? meta.attachments : [];
  return list.flatMap((a) => {
    const name = str(obj(a)?.name)?.trim();
    return name ? [name] : [];
  });
}

/** One node's message as History shows it, or null when the screen did not show it. */
function shownMessage(node: Obj | null): ImportedMessage | null {
  const m = obj(node?.message);
  if (!m) return null;
  const role = str(obj(m.author)?.role);
  if (role !== "user" && role !== "assistant") return null;
  // an answer addressed to a tool (a search, the code runner) is the model's call, not words for the person
  const to = str(m.recipient);
  if (to && to !== "all") return null;
  const meta = obj(m.metadata);
  if (meta?.is_visually_hidden_from_conversation === true) return null;
  const text = shownText(obj(m.content));
  const files = fileNames(meta);
  if (!text && !files.length) return null;
  return { role, text, at: secs(m.create_time), ...(files.length ? { files } : {}) };
}

/** Where the visible path ends: the node the conversation was left on, or, in an export that does not say, the newest leaf. */
function endNode(mapping: Obj, current: string | null): string | null {
  if (current && obj(mapping[current])) return current;
  let best: string | null = null;
  let bestAt = -1;
  for (const [id, n] of Object.entries(mapping)) {
    const node = obj(n);
    const kids = node && Array.isArray(node.children) ? node.children : [];
    if (kids.length) continue;
    const at = secs(obj(node?.message)?.create_time) ?? 0;
    if (at >= bestAt) {
      best = id;
      bestAt = at;
    }
  }
  return best;
}

/** A conversation of the export as History keeps it, or null when it is not one: no id, or no tree. A conversation with nothing
 *  the person saw (only a system message) is kept with no messages; the reader leaves it out. */
export function toChat(raw: unknown): ImportedChat | null {
  const c = obj(raw);
  if (!c) return null;
  const id = str(c.conversation_id) || str(c.id);
  const mapping = obj(c.mapping);
  if (!id || !mapping) return null;
  const path: ImportedMessage[] = [];
  const seen = new Set<string>();
  let at = endNode(mapping, str(c.current_node));
  while (at && !seen.has(at) && seen.size < MAX_PATH) {
    seen.add(at);
    const node = obj(mapping[at]);
    const m = shownMessage(node);
    if (m) path.push(m);
    at = str(node?.parent);
  }
  path.reverse();
  const created = secs(c.create_time) ?? path.find((m) => m.at !== null)?.at ?? 0;
  const lastAt = [...path].reverse().find((m) => m.at !== null)?.at ?? null;
  const updated = secs(c.update_time) ?? lastAt ?? created;
  return { id, title: (str(c.title) ?? "").trim(), created, updated, messages: path };
}

/** The line History shows under a chat and searches: its last message, on one line, cut short. */
export function previewOf(chat: Pick<ImportedChat, "messages">, max = 160): string {
  const last = chat.messages[chat.messages.length - 1];
  if (!last) return "";
  const line = (last.text || (last.files ?? []).join(", ")).replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
