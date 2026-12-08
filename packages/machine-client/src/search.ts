/// Finding words in a machine's chats (item 348b, docs/remote-access.md, "Search"): the one rule both sides use. The Mac's
/// page answers a paired phone's `search` with it (apps/desktop/src/remote/search.ts), Practice mode's pretend Mac answers
/// with it too (packages/mobile-ui/src/mac/practice.ts), and a client reads the answer with `readFound`. Only words travel in the
/// request and only short masked snippets in the answer; neither side writes either down.
///
/// The matching rule is the API's (item 348a, apps/api/src/search-match.ts on its branch), lifted here so a chat on the Mac
/// and a thread in the shop's API are matched alike. Both the words asked for and the text are folded the same way: the text
/// is composed (NFC), then each character on its own is given its compatibility form (NFKC) and lower case, so "Sales",
/// "SALES" and "sales" match, a full-width letter matches its plain one, and Thai's SARA AM typed as one character matches
/// the two a phone keyboard may type instead. The folded words are found anywhere in the folded text, with no word
/// boundaries: Thai is written without spaces. Folding character by character keeps a map back to the original, so the
/// snippet shows the text's own characters.
///
/// Masking. This package has no masker of its own: the caller passes the app's one masker (`@manut/mask-secrets`), so the
/// Mac's answer is masked by the very function its `open` uses. A text is masked whole before the match is looked for, and
/// the snippet, cut from the masked text, is masked once more: a search can never confirm that a key is written somewhere,
/// and a snippet can never end half way through a key, where a cut piece might no longer look like one to the masker.

import type { Message } from "./session";

/// The longest query, in characters (code points) once trimmed, as the API's `MAX_QUERY_CHARS`.
export const SEARCH_QUERY_CHARS = 100;
/// The most white space, in UTF-16 units, a request's words may have around them before they are trimmed.
const SEARCH_QUERY_SPACE = 1_000;
/// How many hits one answer carries when the request names no `limit`, and the most it may name, as the API's.
export const SEARCH_LIMIT = 20;
export const SEARCH_MAX_LIMIT = 50;
/// What one search reads at most (the arithmetic is in docs/decisions/348b-mac-search.md): this many texts, this many
/// characters of them, and this long by the machine's clock. A text longer than `SEARCH_TEXT_CHARS` (or than the room the
/// character bound has left) is searched in its first characters, after it was masked whole. The clock is read between texts,
/// so one text's masking is not cut short by it (docs/decisions/348b-mac-search.md).
export const SEARCH_MAX_TEXTS = 2_000;
export const SEARCH_MAX_CHARS = 400_000;
export const SEARCH_MAX_MS = 150;
export const SEARCH_TEXT_CHARS = 20_000;
/// How long a client waits for the answer: a search is bounded to 150 ms on the machine, so this is the road's time.
export const SEARCH_MS = 15_000;
/// The longest snippet a client keeps: 40 characters each side of a match of at most 100, two ellipses, and room for a
/// masker's mark being longer than what it hid.
export const SNIPPET_CHARS = 400;

/// The most a snippet's own text may hold before it is masked again: `SNIPPET_CHARS` less 100 for the masker's marks.
const SNIPPET_BUDGET = SNIPPET_CHARS - 100;

/// How many characters of context a snippet shows on each side of the match.
const CONTEXT_CHARS = 40;
const ELLIPSIS = "…";

/// One character folded for matching.
function foldChar(char: string): string {
  return char.normalize("NFKC").toLowerCase();
}

/// The words asked for, folded as a text is.
export function foldQuery(query: string): string {
  return [...query.normalize("NFC")].map(foldChar).join("");
}

/// The words of a request as the machine takes them: a string of 1 to `SEARCH_QUERY_CHARS` characters once trimmed, or
/// null. Counted in code points, so a Thai or an emoji query is held to the same 100 as an English one.
export function readQuery(value: unknown): string | null {
  // The length rule is for the trimmed words (100 emoji and a space is 201 UTF-16 units and a valid query), so this only bounds the
  // work of trimming a string no phone's keyboard made, with room for white space around the longest query (CodeRabbit on #524).
  if (typeof value !== "string" || value.length > SEARCH_QUERY_CHARS * 2 + SEARCH_QUERY_SPACE) return null;
  const q = value.trim();
  const chars = [...q].length;
  return chars >= 1 && chars <= SEARCH_QUERY_CHARS ? q : null;
}

/// A request's `limit`: absent is `SEARCH_LIMIT`; otherwise an integer from 1 to `SEARCH_MAX_LIMIT`, or null.
export function readLimit(value: unknown): number | null {
  if (value === undefined) return SEARCH_LIMIT;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= SEARCH_MAX_LIMIT ? value : null;
}

/// Which texts of a machine's chats a search reads: everything (`all`), only waiting asks (`waiting`), or only non-waiting
/// chat content (`chats`, titles, messages and settled asks). Filtering before counting hits toward `limit` prevents waiting
/// asks from starving chat history when the caller asked for Chats alone.
export type MacSearchScope = "all" | "waiting" | "chats";

/// A request's `scope`: absent is `"all"`; otherwise `"all"`, `"waiting"`, or `"chats"`, or null.
export function readScope(value: unknown): MacSearchScope | null {
  if (value === undefined) return "all";
  return value === "all" || value === "waiting" || value === "chats" ? value : null;
}

/// Where `needle` (already folded) first appears among `chars`, as character indices, or null.
function locate(chars: readonly string[], needle: string): { start: number; end: number } | null {
  let folded = "";
  const starts: number[] = [];
  for (const char of chars) {
    starts.push(folded.length);
    folded += foldChar(char);
  }
  const at = folded.indexOf(needle);
  if (at < 0) return null;
  // The first character whose folded form reaches past the match's end ends it; one character can fold to several.
  let start = 0;
  while (start + 1 < starts.length && starts[start + 1]! <= at) start++;
  let end = start;
  while (end < starts.length && starts[end]! < at + needle.length) end++;
  return { start, end };
}

/// The snippet around the first match of `needle` (already folded) in `text`, or null when the masked text does not hold
/// it. `text` is masked whole first; the snippet keeps 40 characters each side, every run of white space made one space,
/// with an ellipsis where it was cut, and is masked again.
export function snippetOf(text: string, needle: string, mask: (text: string) => string): string | null {
  return snippetIn(mask(text), needle, mask);
}

/// `snippetOf` for a text already masked whole.
function snippetIn(masked: string, needle: string, mask: (text: string) => string): string | null {
  if (needle === "") return null;
  const chars = [...masked.normalize("NFC")];
  const found = locate(chars, needle);
  if (!found) return null;
  const from = Math.max(0, found.start - CONTEXT_CHARS);
  const to = Math.min(chars.length, found.end + CONTEXT_CHARS);
  let middle = chars.slice(from, to).join("").replace(/\s+/g, " ").trim();
  let cut = to < chars.length;
  // A short query can fold to a long match (one character may fold to eighteen), and a match is shown whole, so the shown
  // text is held to `SNIPPET_BUDGET` here, the one size `readHit` accepts less room for the masker's longer marks.
  if (middle.length > SNIPPET_BUDGET) {
    middle = [...middle.slice(0, SNIPPET_BUDGET)].join("");
    cut = true;
  }
  return mask(`${from > 0 ? ELLIPSIS : ""}${middle}${cut ? ELLIPSIS : ""}`);
}

/// Where in a chat a hit is: its title, one of its messages, or one of its asks.
export type SearchKind = "title" | "message" | "ask";

/// One hit: the chat, where in it (`ref` is the message's or ask's id, null for the title), when (seconds, as the chat's
/// own times), the snippet, and whether it is an ask still waiting on the person.
export interface SearchHit {
  readonly chat: string;
  readonly kind: SearchKind;
  readonly ref: string | null;
  readonly ts: number;
  readonly snippet: string;
  readonly waiting?: true;
}

/// The machine's answer: its hits, waiting asks first and then newest first, and `partial` when it stopped at one of its
/// bounds with some of what this connection may read not yet read.
export interface SearchFound {
  readonly hits: readonly SearchHit[];
  readonly partial: boolean;
}

/// One text a search may read. `text` is called only when the search reaches it, so a bound stops the masking too.
export interface SearchText {
  readonly kind: SearchKind;
  readonly ref: string | null;
  readonly ts: number;
  readonly waiting: boolean;
  readonly text: () => string;
}

/// One chat as a search reads it: its texts, oldest first (as a chat holds them).
export interface SearchChat {
  readonly chat: string;
  readonly texts: readonly SearchText[];
}

/// Searches `chats` for `q`: under `"all"` (the default), every waiting ask first, newest first, then everything else newest
/// first across every chat, merged by time so no chat is read ahead of a newer text in another. Under `"waiting"` only waiting
/// asks are read; under `"chats"` waiting asks are skipped before counting hits toward `limit` so matching chat history is
/// never crowded out by waiting asks. Stops when `limit` hits are found (not partial), or at a bound with texts unread
/// (partial). `now` is the machine's clock in milliseconds; `mask` is the app's masker.
export function searchChats(
  chats: readonly SearchChat[],
  q: string,
  options: { limit: number; scope?: MacSearchScope; now: () => number; mask: (text: string) => string },
): SearchFound {
  const scope = options.scope ?? "all";
  const wantWaiting = scope !== "chats";
  const wantRest = scope !== "waiting";
  const needle = foldQuery(q);
  const began = options.now();
  const waiting: { chat: string; at: SearchText }[] = [];
  // Each chat's other texts, newest last, so the merge takes from each one's end.
  const rest: { chat: string; texts: SearchText[] }[] = [];
  for (const c of chats) {
    const others: SearchText[] = [];
    for (const t of c.texts) {
      if (t.kind === "ask" && t.waiting) {
        if (wantWaiting) waiting.push({ chat: c.chat, at: t });
      } else if (wantRest) {
        others.push(t);
      }
    }
    others.sort((a, b) => a.ts - b.ts);
    if (others.length) rest.push({ chat: c.chat, texts: others });
  }
  waiting.sort((a, b) => b.at.ts - a.at.ts);
  const hits: SearchHit[] = [];
  let texts = 0;
  let chars = 0;
  /// Reads one text; false once a bound stops the search.
  const read = (chat: string, t: SearchText): boolean => {
    if (texts >= SEARCH_MAX_TEXTS || chars >= SEARCH_MAX_CHARS || options.now() - began >= SEARCH_MAX_MS) return false;
    texts += 1;
    // The whole text is masked first (a cut text may hide the start of a key), then cut to the room the character bound has left, so
    // the characters read never pass `SEARCH_MAX_CHARS` (CodeRabbit on #524).
    const whole = options.mask(t.text());
    const room = Math.min(SEARCH_TEXT_CHARS, SEARCH_MAX_CHARS - chars);
    const text = whole.length > room ? whole.slice(0, room) : whole;
    chars += text.length;
    const snippet = snippetIn(text, needle, options.mask);
    if (snippet !== null) hits.push({ chat, kind: t.kind, ref: t.ref, ts: t.ts, snippet, ...(t.waiting ? { waiting: true as const } : {}) });
    return true;
  };
  for (const w of waiting) {
    if (hits.length >= options.limit) return { hits, partial: false };
    if (!read(w.chat, w.at)) return { hits, partial: true };
  }
  for (;;) {
    if (hits.length >= options.limit) return { hits, partial: false };
    let newest = -1;
    for (const [i, c] of rest.entries()) if (c.texts.length && (newest < 0 || c.texts.at(-1)!.ts > rest[newest]!.texts.at(-1)!.ts)) newest = i;
    if (newest < 0) return { hits, partial: false };
    const from = rest[newest]!;
    if (!read(from.chat, from.texts.at(-1)!)) return { hits, partial: true };
    from.texts.pop();
  }
}

const KINDS: readonly string[] = ["title", "message", "ask"];

/// One hit as a machine sent it, or null when any part is not of its shape.
export function readHit(value: unknown): SearchHit | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const o = value as Message;
  const { chat, kind, ref, ts, snippet } = o;
  if (typeof chat !== "string" || !chat || chat.length > 1_024 || typeof kind !== "string" || !KINDS.includes(kind)) return null;
  // A title's hit names no ref; a message's or an ask's names its id.
  const where = ref === null && kind === "title" ? null : typeof ref === "string" && ref.length > 0 && ref.length <= 1_024 && kind !== "title" ? ref : undefined;
  if (where === undefined) return null;
  if (typeof ts !== "number" || !Number.isFinite(ts) || typeof snippet !== "string" || snippet.length > SNIPPET_CHARS) return null;
  return { chat, kind: kind as SearchKind, ref: where, ts, snippet, ...(o.waiting === true && kind === "ask" ? { waiting: true as const } : {}) };
}

/// A `found` answer, or null when it is not one. A hit not of its shape is dropped and the rest kept, at most
/// `SEARCH_MAX_LIMIT`.
export function readFound(value: unknown): SearchFound | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const o = value as Message;
  if (o.t !== "found" || !Array.isArray(o.hits) || typeof o.partial !== "boolean") return null;
  return { hits: o.hits.slice(0, SEARCH_MAX_LIMIT).map(readHit).filter((h): h is SearchHit => h !== null), partial: o.partial };
}
