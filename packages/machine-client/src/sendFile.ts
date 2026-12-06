/// One text file sent with a message to a coding chat on a machine (item 343b, `send_file`): `{ name, text }`, held to the
/// same limits as a file sent to the workspace's chat with Manut (the API's `MAX_FILE_CHARS` and `MAX_FILE_NAME_CHARS`,
/// apps/api/src/chat-store.ts `isKeptFile`), so a person meets one rule wherever they attach. The phone checks with this
/// before it asks for a passkey, the machine's page checks again before it challenges, and the desktop's Rust gate checks a
/// third time and masks the file (`remote_gate.rs` `check_file`), which is the check that counts.
///
/// Only text. A binary file would need storage of its own, which is the owner's decision; one with a NUL or a replacement
/// character in it is read as binary here, as the + sheet reads it (mobile-ui `attachRules.ts`).
///
/// Nothing here keeps or logs a file's words.

/// The most characters (code points) a file's words may hold.
export const SEND_FILE_MAX_CHARS = 20_000;
/// The longest name, in characters (code points).
export const SEND_FILE_NAME_MAX_CHARS = 120;

export interface SentFile {
  readonly name: string;
  readonly text: string;
}

/// Why a file is refused: `file_too_long` for words past the limit, `bad_file` for anything else (not an object, a name the
/// API would not take, words with nothing in them, or words that are not text). The machine refuses with the same words.
export type FileRefusal = "bad_file" | "file_too_long";

/// What a name may not hold, as the API's `FROM_REFUSED`: a control character, a line or paragraph separator, a double quote.
const NAME_REFUSED = /[\p{Cc}\p{Zl}\p{Zp}"]/u;

const charsOf = (text: string): number => [...text].length;

/// Whether `text` holds half of a surrogate pair, which JSON can carry and UTF-8 (and so the shell) cannot: no text. A loop
/// rather than a regular expression with a lookbehind, which the desktop's oldest WebKit (macOS 11) cannot compile
/// (`bundleCompatibility.test.ts`).
function loneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
      else return true;
    } else if (c >= 0xdc00 && c <= 0xdfff) return true;
  }
  return false;
}

/// The file as sent, field by field in the order a passkey signs them, or why it is refused. Nothing is trimmed or cut: a
/// name is taken as it is, so what the person was asked to confirm is what the machine keeps.
export function readSentFile(value: unknown): { ok: true; file: SentFile } | { ok: false; why: FileRefusal } {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return { ok: false, why: "bad_file" };
  const o = value as Record<string, unknown>;
  if (Object.keys(o).some((k) => k !== "name" && k !== "text")) return { ok: false, why: "bad_file" };
  const { name, text } = o;
  if (typeof name !== "string" || typeof text !== "string") return { ok: false, why: "bad_file" };
  if (name.trim() === "" || name !== name.trim() || charsOf(name) > SEND_FILE_NAME_MAX_CHARS || NAME_REFUSED.test(name) || loneSurrogate(name)) return { ok: false, why: "bad_file" };
  if (text.trim() === "" || text.includes("\u0000") || text.includes("\uFFFD") || loneSurrogate(text)) return { ok: false, why: "bad_file" };
  if (charsOf(text) > SEND_FILE_MAX_CHARS) return { ok: false, why: "file_too_long" };
  return { ok: true, file: { name, text } };
}
