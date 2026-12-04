// A remote lane's files, read from afar (item 278h; docs/multi-machine.md, part 15). A connection with Work may list the files of
// a lane this app made here and read one of them, as item 149's Files does on this Mac, and nothing else: no folder, worktree or
// absolute path ever comes from the request. The request names a chat, which this machine maps to that lane's own folder from
// its own sessions, exactly as the local Files pane finds it (SessionView's `filesDir`), and a path, which the shell's own
// commands (src-tauri/src/lane_files.rs, through the page's host) check again as they check a local read: lanes this app made,
// a path the lane's own `git ls-files` lists, never git's files or ignored ones, links resolved before the checks, text masked
// before it is cut at 256 KiB.
//
// Since item 278i a connection with Work and Terminal may also save one of those files from afar, as item 165's editor saves
// it on this Mac: whole UTF-8 text of at most 256 KiB, naming the hash of the bytes it was opened with, written only by the
// shell's own `save` (src-tauri/src/lane_file_write.rs), which refuses a file whose bytes no longer have that hash and answers
// the hash they have now, a file it would show masked, cut or as not text, and every path item 149's read refuses. Nothing
// is created, renamed, moved or deleted from afar: those requests do not exist here, and stay at the machine.
//
// This module is what the server reads (serve.ts): the requests, the shapes that cross and the bounds. The reading and the
// writing are `filesHost.ts`'s, which holds three things as well as the shell's checks: only fixed words cross, a hash only
// with a whole text the masker left as it was, and a picture only as R13 allows one. It is kept apart so that what imports
// the server (the browser page's tests among them) does not take in the page's file reader.
import type { MayWork } from "./work";

/** The requests this serves (levels.ts): listing a lane's files at Work with no passkey, reading one at Work with the
 *  session's passkey, and saving one at Work and Terminal with the session's passkey. */
export const FILE_REQUESTS = ["files_list", "file_read", "file_save"] as const;

/** The most bytes of UTF-8 text one save carries: the shell's own bound (lane_file_write.rs `MAX_WRITE`) and item 165's
 *  editor's (`MAX_EDIT_BYTES`). Within the channel's 4 MiB message whatever the text, since JSON at most sextuples it. */
export const SAVE_MAX_BYTES = 256 * 1024;

/** A hash a save names, as the shell writes one: SHA-256 of the file's bytes in lower-case hex. */
export const SAVE_HASH = /^[a-f0-9]{64}$/;

/** The most bytes of paths one list answer carries; the rest are left out and the list says it was cut. A lane's answer is
 *  one channel message (4 MiB at most, `DEFAULT_MAX_MESSAGE_BYTES`), and a message too large to seal ends the whole session,
 *  so it is bounded by bytes as well as by the shell's 20,000 paths. A lane of 20,000 files with paths of 50 bytes each still
 *  fits whole. */
export const FILES_LIST_BYTES = 1024 * 1024;

/** A lane's files as they cross: its paths, and whether the list is not all of them. */
export interface WireFiles { readonly paths: string[]; readonly cut: boolean }

/** One file as it crosses, read only: the shell's view without its `tracked`, which only a removal on this Mac reads. */
export interface WireFile {
  readonly path: string;
  readonly kind: "text" | "markdown" | "image" | "binary";
  readonly content: string;
  readonly cut: boolean;
  readonly hash?: string;
}

/** What a save came to, as it crosses: written, with the hash of the text now in the file, or not written because the
 *  file's bytes no longer have the hash the save named, with the hash they have now (item 165's conflict). */
export interface WireSaved { readonly status: "saved" | "conflict"; readonly hash: string }

/** A save as the server admitted it, field by field in the order the client signs them. */
export interface FileSave { readonly chat: string; readonly path: string; readonly content: string; readonly hash: string }

export type Answer<T> = { ok: true; value: T } | { ok: false; why: string };

export interface MachineFiles {
  /** What can be refused without git, before any passkey is asked for: a chat that is no lane of this app here (`no_lane`), a
   *  path no lane could list (`path_refused`, with `path` null for a list), a shell without the commands (`not_offered`).
   *  `save` asks whether the shell can write as well as read. */
  check(chat: string, path: string | null, save?: boolean): string | null;
  list(chat: string, may: MayWork): Promise<Answer<WireFiles>>;
  read(chat: string, path: string, may: MayWork): Promise<Answer<WireFile>>;
  /** Writes `content` over a file the chat's lane lists, if its bytes still have `hash`. A refusal wrote nothing. */
  save(chat: string, path: string, content: string, hash: string, may: MayWork): Promise<Answer<WireSaved>>;
}

const encoder = new TextEncoder();
// `ignoreBOM` keeps a leading byte order mark in what it decodes, as the text has it: a file that begins with one is text too.
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

/** Why `content` is not text a save may carry, or null when it is: a string (`malformed` otherwise) that is UTF-8 as it
 *  stands, with no half of a surrogate pair, which the shell's JSON would refuse and an encoder would quietly turn into
 *  another character (`malformed`), of at most `SAVE_MAX_BYTES` (`too_large`). */
export function saveText(content: unknown): "malformed" | "too_large" | null {
  if (typeof content !== "string") return "malformed";
  // A UTF-16 unit is at least one byte of UTF-8, so a string longer than the bound in units is over it in bytes too, and is
  // not encoded to find that out.
  if (content.length > SAVE_MAX_BYTES) return "too_large";
  const bytes = encoder.encode(content);
  if (decoder.decode(bytes) !== content) return "malformed";
  return bytes.length > SAVE_MAX_BYTES ? "too_large" : null;
}

/** The paths, in the shell's order, while they fit `FILES_LIST_BYTES` as JSON. */
export function boundedList(paths: readonly string[], cut: boolean): WireFiles {
  const kept: string[] = [];
  // The array's two brackets, less the comma its last path does not have: each path counts its own comma below.
  let bytes = 1;
  for (const path of paths) {
    bytes += encoder.encode(JSON.stringify(path)).length + 1;
    if (bytes > FILES_LIST_BYTES) return { paths: kept, cut: true };
    kept.push(path);
  }
  return { paths: kept, cut };
}
