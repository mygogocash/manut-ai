// A remote lane's files, read from afar (item 278h; docs/multi-machine.md, part 15). A connection with Work may list the files of
// a lane this app made here and read one of them, as item 149's Files does on this Mac, and nothing else: no folder, worktree or
// absolute path ever comes from the request. The request names a chat, which this machine maps to that lane's own folder from
// its own sessions, exactly as the local Files pane finds it (SessionView's `filesDir`), and a path, which the shell's own
// commands (src-tauri/src/lane_files.rs, through the page's host) check again as they check a local read: lanes this app made,
// a path the lane's own `git ls-files` lists, never git's files or ignored ones, links resolved before the checks, text masked
// before it is cut at 256 KiB.
//
// This module is what the server reads (serve.ts): the requests, the shapes that cross and the list's bound. The reading
// itself is `filesHost.ts`'s, which holds three things as well as the shell's checks: only fixed words cross, a hash only
// with a whole text the masker left as it was, and a picture only as R13 allows one. It is kept apart so that what imports
// the server (the browser page's tests among them) does not take in the page's file reader.
import type { MayWork } from "./work";

/** The requests this serves, at Work (levels.ts): listing a lane's files with no passkey, reading one with the session's. */
export const FILE_REQUESTS = ["files_list", "file_read"] as const;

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

export type Answer<T> = { ok: true; value: T } | { ok: false; why: string };

export interface MachineFiles {
  /** What can be refused without git, before any passkey is asked for: a chat that is no lane of this app here (`no_lane`), a
   *  path no lane could list (`path_refused`, with `path` null for a list), a shell without the commands (`not_offered`). */
  check(chat: string, path: string | null): string | null;
  list(chat: string, may: MayWork): Promise<Answer<WireFiles>>;
  read(chat: string, path: string, may: MayWork): Promise<Answer<WireFile>>;
}

const encoder = new TextEncoder();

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
