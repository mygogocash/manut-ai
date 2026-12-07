// The words of every kept message, found by History's search (item 302). A thread's messages are read once, kept lowercased in
// this index with a stamp of how the thread looked then, and read again only when its row says it changed (a new last-activity
// time or message count). So the first search of a session reads each chat once, at a bounded number at a time, and every later
// keystroke scans memory only. Measured in messageIndex.test.ts: 3,000 chats of 20 messages are searched in a few tens of
// milliseconds, which is why a plain scan of the index is enough and no inverted index is built.

/** One kept message as the index holds it. */
export interface IndexedMessage {
  id: string;
  text: string;
  /** `text` lowercased once, so a keystroke does not lowercase every message again */
  lower: string;
}

/** Where a search found a chat: the first message that holds the words, and the line of it that does. */
export interface MessageHit {
  /** the message's id, which the chat is opened at */
  id: string;
  /** the matching line, cut around the words when it is long */
  line: string;
}

/** How many characters of a long line are shown, with the words about a third of the way in. */
const LINE_MAX = 120;

/** The line of `text` that holds the lowercased `q` at `at`, cut to a readable length around it. */
export function lineAround(text: string, at: number, qLen: number): string {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const nl = text.indexOf("\n", at);
  const line = text.slice(start, nl === -1 ? text.length : nl);
  if (line.length <= LINE_MAX) return line.trim();
  const from = Math.max(0, at - start - Math.floor(LINE_MAX / 3));
  const to = Math.min(line.length, from + LINE_MAX);
  // a cut that ends inside the words would hide them; the window always holds them, as qLen is under the window
  const keep = Math.max(to, Math.min(line.length, at - start + qLen));
  return `${from > 0 ? "…" : ""}${line.slice(from, keep).trim()}${keep < line.length ? "…" : ""}`;
}

/** The offset in `text` of the character whose lower case holds offset `lowerAt` of `text.toLowerCase()`. Lower-casing can change
 *  a text's length (`İ` becomes `i` and a combining dot, two units), so an offset found in the lowered copy is not an offset in the
 *  text, and cutting the line by it would show the wrong one. Walks by code point, only for a hit, so a keystroke's scan of the
 *  index stays a plain `indexOf`. */
export function originalOffset(text: string, lowerAt: number): number {
  let lower = 0;
  let orig = 0;
  for (const ch of text) {
    const next = lower + ch.toLowerCase().length;
    if (lowerAt < next) return orig;
    lower = next;
    orig += ch.length;
  }
  return text.length;
}

/** What a thread looked like when it was read: a change in either means its messages are read again. */
export const stampOf = (row: { last?: number; started_at: number; message_count: number }): string => `${row.last ?? row.started_at}:${row.message_count}`;

export class MessageIndex {
  private docs = new Map<string, { stamp: string; msgs: IndexedMessage[]; chars: number }>();
  private total = 0;

  /** Keeps `messages` of chat `key` as they were at `stamp`. Messages with no words (a file only) are not kept. */
  set(key: string, stamp: string, messages: readonly { id?: string; text: string }[]): void {
    const msgs: IndexedMessage[] = [];
    messages.forEach((m, i) => {
      if (m.text.trim()) msgs.push({ id: m.id ?? `#${i}`, text: m.text, lower: m.text.toLowerCase() });
    });
    const chars = msgs.reduce((n, m) => n + m.text.length, 0);
    this.total += chars - (this.docs.get(key)?.chars ?? 0);
    this.docs.set(key, { stamp, msgs, chars });
  }

  /** How many characters of message text are held (before lowercasing), so a caller can keep the index under a budget. */
  get chars(): number {
    return this.total;
  }

  /** Whether chat `key` is held as it stands at `stamp`. */
  fresh(key: string, stamp: string): boolean {
    return this.docs.get(key)?.stamp === stamp;
  }

  /** How many characters chat `key` holds (0 when it is not held), so a caller can measure the room a replacement has. */
  charsOf(key: string): number {
    return this.docs.get(key)?.chars ?? 0;
  }

  /** Whether chat `key` is held at any stamp. */
  has(key: string): boolean {
    return this.docs.has(key);
  }

  /** Forgets chat `key` alone (its stamp changed and the new text is not read yet, so the old text must not be found). */
  forget(key: string): void {
    const d = this.docs.get(key);
    if (!d) return;
    this.total -= d.chars;
    this.docs.delete(key);
  }

  /** Forgets every chat not in `keep` (a removed chat's words must not be found). */
  retain(keep: ReadonlySet<string>): void {
    for (const [k, d] of this.docs) {
      if (keep.has(k)) continue;
      this.total -= d.chars;
      this.docs.delete(k);
    }
  }

  get size(): number {
    return this.docs.size;
  }

  /** The chats among `keys` with a message that holds `query` (any case, the spaces around it ignored), each with its first match.
   *  An empty query finds nothing: the page lists everything then, without a line under any row. */
  search(query: string, keys: Iterable<string>): Map<string, MessageHit> {
    const q = query.trim().toLowerCase();
    const out = new Map<string, MessageHit>();
    if (!q) return out;
    for (const key of keys) {
      const doc = this.docs.get(key);
      if (!doc) continue;
      for (const m of doc.msgs) {
        const at = m.lower.indexOf(q);
        if (at === -1) continue;
        // `at` indexes the lowered copy; the line is cut from the original, so both ends are mapped back to it
        const from = originalOffset(m.text, at);
        const to = originalOffset(m.text, at + q.length - 1);
        out.set(key, { id: m.id, line: lineAround(m.text, from, Math.max(1, to - from + 1)) });
        break;
      }
    }
    return out;
  }
}
