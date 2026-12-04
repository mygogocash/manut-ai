// A remote lane's files, read only (item 278h; docs/multi-machine.md, part 15). A connection with Work may ask the machine for
// the paths its lane's own `git ls-files` names (`files_list`, no passkey) and for one of them (`file_read`, the session's
// passkey), naming the chat and never a folder. The machine masks and cuts a file before it leaves (its shell's `lane_files.rs`),
// so what arrives is shown as it is. It is read here as `unknown` and kept only if it has its shape, and it is shown, never
// run (R13): text and markdown as plain text, a picture only as PNG, JPEG or WebP, and nothing of any other file.
//
// Nothing of a file is kept: the list and the one file open live in the client's memory with the open chat
// (`OpenChat.files`), never in storage, the address or a log, and they go with the chat, with the greyed view after
// 15 minutes, with a level below Work, and with Forget.
import type { Message } from "./session";

// Since item 278i a connection with Work and Terminal may also save one of those files (`file_save`, the session's passkey):
// whole UTF-8 text of at most 256 KiB, naming the hash of the bytes it was opened with, which the machine's shell writes only
// while the file's bytes still have it. The person's unsaved edits are theirs, so they are kept apart from what was read
// (remote.ts `RemoteDraft`): they outlive the greyed view's clear and go only on Save, Discard, Forget, Revoke or the window
// closing, never into storage. A save the link cut is never sent again by itself.
export const FILE_REQUESTS = ["files_list", "file_read", "file_save"] as const;

/** The most bytes of UTF-8 text one save carries: the machine's shell's bound (`MAX_WRITE`). */
export const SAVE_MAX_BYTES = 256 * 1024;

/** What a save came to: written, with the hash of the text now in the file, or not written because the file changed on the
 *  machine since it was opened, with the hash its bytes have now. */
export interface RemoteSaved {
  readonly status: "saved" | "conflict";
  readonly hash: string;
}

/** A save's answer, or null for anything without its shape. */
export function readSaved(raw: unknown): RemoteSaved | null {
  const o = object(raw);
  return o && (o.status === "saved" || o.status === "conflict") && typeof o.hash === "string" && HASH.test(o.hash) ? { status: o.status, hash: o.hash } : null;
}

const utf8 = new TextEncoder();

/** Whether `text` is text a save may carry: UTF-8 as it stands (no half of a surrogate pair, which the machine refuses) and
 *  within the bound. Checked before the passkey is asked for, so a save that cannot be taken never costs a touch. */
export function saveFits(text: string): "too_large" | "malformed" | null {
  if (text.length > SAVE_MAX_BYTES) return "too_large";
  // Walked unit by unit rather than with a lookbehind, which the macOS 11 webview cannot parse (bundleCompatibility.test.ts).
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xdc00 && unit <= 0xdfff) return "malformed";
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const low = text.charCodeAt(i + 1);
      if (!(low >= 0xdc00 && low <= 0xdfff)) return "malformed";
      i++;
    }
  }
  return utf8.encode(text).length > SAVE_MAX_BYTES ? "too_large" : null;
}

/** The hash the machine's shell gives a file: SHA-256 of its bytes, in lower-case hex. Look again compares a read's hash with
 *  this of the person's edits, to say whether the machine holds them. */
export async function textHash(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(text)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** How long a list or a read may take, both of its legs: the machine's git may take its shell's 15 seconds, and a picture of
 *  up to about 2.8 MB crosses the relay in frames of 64 KiB. */
export const FILES_MS = 60_000;

/** The most paths one list keeps, the machine's own bound. */
export const FILES_MAX = 20_000;

/** The most characters of a text view (the machine's 256 KiB) and of a picture's data address. */
const TEXT_MAX = 256 * 1024;
const PICTURE_MAX = 2_800_000;
const PICTURE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const HASH = /^[a-f0-9]{64}$/;

/** A lane's files as the machine listed them, and whether the list is not all of them. */
export interface RemoteFiles {
  readonly paths: readonly string[];
  readonly cut: boolean;
}

/** One file, read only: its text (masked on the machine) or a picture, `cut` when it is not all of it, and the hash a save
 *  would name, only for a whole text the masker left as it was. */
export interface RemoteFile {
  readonly path: string;
  readonly kind: "text" | "markdown" | "image" | "binary";
  readonly content: string;
  readonly cut: boolean;
  readonly hash?: string;
}

/** A path as a lane lists one: relative, by `/`, with no parent or `.` part, no git folder, no home or drive, and no
 *  backslash. The machine also refuses a name its masker would change, which this client has no masker to tell. */
export function lanePath(path: unknown): path is string {
  return typeof path === "string" && path.length > 0 && path.length <= 4096 && !/[\\\0]/.test(path) && !/^[a-z]:/i.test(path) && !path.startsWith("~")
    && path.split("/").every((part) => !!part && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
}

const object = (v: unknown): Message | null => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Message) : null);

/** A list's answer, or null for anything without its shape. A path that is not a lane's is left out, as the machine's own
 *  reader leaves it out, and a list longer than the bound is cut. */
export function readFileList(raw: unknown): RemoteFiles | null {
  const o = object(raw);
  if (!o || !Array.isArray(o.paths) || typeof o.cut !== "boolean") return null;
  const paths = [...new Set(o.paths.slice(0, FILES_MAX).filter(lanePath))];
  return { paths, cut: o.cut || o.paths.length > FILES_MAX };
}

/** A read's answer for `path`, or null for anything without its shape or of another path. A text longer than the machine's
 *  bound is cut here too and loses its hash; a picture must be one R13 lets a machine send. */
export function readFileView(raw: unknown, path: string): RemoteFile | null {
  const o = object(raw);
  if (!o || o.path !== path || !lanePath(o.path) || typeof o.content !== "string" || typeof o.cut !== "boolean") return null;
  const kind = o.kind;
  if (kind === "binary") return { path, kind, content: "", cut: o.cut };
  if (kind === "image") return PICTURE.test(o.content) && o.content.length <= PICTURE_MAX ? { path, kind, content: o.content, cut: o.cut } : null;
  if (kind !== "text" && kind !== "markdown") return null;
  const cut = o.cut || o.content.length > TEXT_MAX;
  const hash = !cut && typeof o.hash === "string" && HASH.test(o.hash) ? { hash: o.hash } : {};
  return { path, kind, content: o.content.slice(0, TEXT_MAX), cut, ...hash };
}
