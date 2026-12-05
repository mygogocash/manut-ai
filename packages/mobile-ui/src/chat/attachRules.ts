// What the composer's + sheet takes (item 343, docs/decisions/343-attach-pins-seen.md), apart from how it is drawn, so each
// rule is tested on its own (test/attachRules.test.ts). A message to the workspace's chat with Manut may carry one text file,
// `{ name, text }`, through the chat's existing `file` field (docs/pilot-api.md, "Chat"; item 238d): its name at most 120
// characters on one line with no double quote, its words 1 to 20,000 characters. The API masks both and checks both again;
// these rules only spare the person a send that would be refused, and say why in their words.
//
// Only text. A picture, a PDF or any other binary file is refused here, by its type and again by its bytes, because keeping one
// would be new storage, which the owner decides. A coding chat on a Mac that lists `send_file` takes the same one text file
// (item 343b; machine-client `readSentFile` holds the same limits, and the Mac's gate checks and masks it again).
//
// Nothing here keeps a file's words anywhere but the page's memory until it is sent, and nothing logs them.

/** The most characters (code points) a file's words may hold: the API's `MAX_FILE_CHARS`. */
export const FILE_MAX_CHARS = 20_000;
/** The longest name a file may have: the API's `MAX_FILE_NAME_CHARS`. */
export const FILE_NAME_MAX_CHARS = 120;
/** A file of more bytes than this cannot be 20,000 characters, since one is at most four bytes in UTF-8, so it is refused
 *  before it is read. */
export const FILE_MAX_BYTES = FILE_MAX_CHARS * 4;

/** A text file ready to go with a message. */
export interface Attachment {
  readonly name: string;
  readonly text: string;
}

/** Why a file was not taken, as the sheet says it. */
export type AttachRefusal = "binary" | "too_long" | "empty" | "bad_name";

export type Attached = { readonly ok: true; readonly file: Attachment } | { readonly ok: false; readonly why: AttachRefusal };

/** What a name may not hold, as the API's `FROM_REFUSED`: a control character, a line or paragraph separator, a double quote. */
const NAME_REFUSED = /[\p{Cc}\p{Zl}\p{Zp}"]/u;

/** The endings of a file this sheet reads as text when the browser gives it no type. */
const TEXT_ENDINGS = /\.(txt|text|md|markdown|csv|tsv|json|log|xml|ya?ml|html?|ini|toml)$/i;

/** The types a file chooser may give that are text. */
const TEXT_TYPES = /^(text\/[\w.+-]+|application\/(json|xml|x-yaml|yaml|csv|x-ndjson))(;.*)?$/i;

/** What the file chooser offers: text files, by type and by ending. */
export const TEXT_ACCEPT = ".txt,.text,.md,.markdown,.csv,.tsv,.json,.log,.xml,.yaml,.yml,.html,.htm,.ini,.toml,text/*,application/json";

const charsOf = (text: string): number => [...text].length;

/** Whether a chosen file is text by what the browser says of it: a text type, or no type and a text ending. Anything else
 *  (a picture, a PDF, a zip, a type the browser names that is not text) is binary, and is not read. */
export function looksLikeText(file: { readonly name: string; readonly type: string }): boolean {
  if (file.type !== "") return TEXT_TYPES.test(file.type);
  return TEXT_ENDINGS.test(file.name);
}

/** Whether words read from a file are really text: none holds a NUL, and a decoder that met bytes it could not read leaves the
 *  replacement character, so a binary file with a text name is caught here. */
export function isBinaryText(text: string): boolean {
  return text.includes("\u0000") || text.includes("�");
}

/** Takes a file's name and words, or says why not. The name is trimmed; a name with nothing in it becomes `fallback` (pasted
 *  text has no name of its own). Words with nothing in them, more than FILE_MAX_CHARS characters, or that are not text are
 *  refused, never cut. */
export function attachText(name: string, text: string, fallback = "pasted.txt"): Attached {
  const trimmed = name.trim() === "" ? fallback : name.trim();
  if (charsOf(trimmed) > FILE_NAME_MAX_CHARS || NAME_REFUSED.test(trimmed)) return { ok: false, why: "bad_name" };
  if (isBinaryText(text)) return { ok: false, why: "binary" };
  if (text.trim() === "") return { ok: false, why: "empty" };
  if (charsOf(text) > FILE_MAX_CHARS) return { ok: false, why: "too_long" };
  return { ok: true, file: { name: trimmed, text } };
}

/** Reads a chosen file as an attachment, or says why not: its type first (a binary file is never read), then its size (one
 *  too big to be 20,000 characters is never read), then its words. */
export async function attachFile(file: { readonly name: string; readonly type: string; readonly size: number; text(): Promise<string> }): Promise<Attached> {
  if (!looksLikeText(file)) return { ok: false, why: "binary" };
  if (file.size > FILE_MAX_BYTES) return { ok: false, why: "too_long" };
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { ok: false, why: "binary" };
  }
  return attachText(file.name, text);
}
