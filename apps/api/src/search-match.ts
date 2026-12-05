/// How the shop's search (search.ts, and the chat's own scan in chat-store.ts) decides that a text holds the words asked for,
/// and what short piece of it an answer shows (docs/pilot-api.md, "Search"). Both sides import this one file, so a message,
/// a thread's title, an approval, a routine and a fact are matched by exactly the same rule.
///
/// The rule. Both the words asked for and the text are folded the same way: the text is first composed (NFC), so an accent
/// typed as two characters and one typed as one read alike; then each character on its own is given its compatibility form
/// (NFKC) and lower case. So "Sales", "SALES" and "sales" match, a full-width "Ａ" matches "a", and Thai's SARA AM written as
/// one character matches the NIKHAHIT and SARA AA a phone keyboard may type instead. The folded words are then found
/// anywhere inside the folded text, with no word boundaries at all: Thai is written without spaces between words, so a
/// search for "ส่งของ" must find it in the middle of "พรุ่งนี้ส่งของให้ลูกค้า". Folding character by character keeps a map from
/// the folded text back to the original, so the snippet shows the owner's own characters, case and all.
///
/// Masking. A match is only a match on the text as the app's one masker leaves it (`@manut/mask-secrets`): the text is masked
/// whole before the match is looked for again, and the snippet is cut from the masked text and masked once more, as the
/// item asked. So a search can never be used to confirm that a key is written somewhere (asking for the key finds nothing,
/// because the key is not in the masked text), and a snippet can never end half way through a key, where a cut piece might
/// no longer look like a key to the masker.

import { maskSecrets } from "@manut/mask-secrets";

/// The longest query, in characters (code points) once trimmed. A search box takes a few words; this bounds the work of each
/// comparison and the size of what travels to the shop's object.
export const MAX_QUERY_CHARS = 100;
/// How many characters of context a snippet shows on each side of the match.
const CONTEXT_CHARS = 40;
const ELLIPSIS = "…";

/// One character folded for matching.
function foldChar(char: string): string {
  return char.normalize("NFKC").toLowerCase();
}

/// The words asked for, folded as a text is: what both sides compare.
export function foldQuery(query: string): string {
  return [...query.normalize("NFC")].map(foldChar).join("");
}

/// Where `needle` (already folded) first appears in `text`, as character indices of the composed text, or null.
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

/// Whether `text` holds `needle` (already folded), without building a snippet: the quick test a scan makes before it masks.
export function holds(text: string, needle: string): boolean {
  return needle !== "" && locate([...text.normalize("NFC")], needle) !== null;
}

/// The snippet around the first match of `needle` (already folded) in `text`, or null when the masked text does not hold it.
/// The text is masked whole first (see the file's comment); the snippet keeps CONTEXT_CHARS characters each side, every run
/// of white space made one space, with an ellipsis where it was cut, and is masked again.
export function snippetOf(text: string, needle: string): string | null {
  if (needle === "" || !holds(text, needle)) return null;
  const chars = [...maskSecrets(text).normalize("NFC")];
  const found = locate(chars, needle);
  if (!found) return null;
  const from = Math.max(0, found.start - CONTEXT_CHARS);
  const to = Math.min(chars.length, found.end + CONTEXT_CHARS);
  const middle = chars.slice(from, to).join("").replace(/\s+/g, " ").trim();
  return maskSecrets(`${from > 0 ? ELLIPSIS : ""}${middle}${to < chars.length ? ELLIPSIS : ""}`);
}
