// A remote lane's files, read from afar (item 278h; docs/multi-machine.md, part 15). A connection with Work may list the files of
// a lane this app made here and read one of them, as item 149's Files does on this Mac, and nothing else: no folder, worktree or
// absolute path ever comes from the request. The request names a chat, which this machine maps to that lane's own folder from
// its own sessions, exactly as the local Files pane finds it (SessionView's `filesDir`), and a path, which the shell's own
// commands (src-tauri/src/lane_files.rs, through the page's host) check again as they check a local read: lanes this app made,
// a path the lane's own `git ls-files` lists, never git's files or ignored ones, links resolved before the checks, text masked
// before it is cut at 256 KiB.
//
// What crosses back is the shell's view as it is, with three things held here as well:
// - Only fixed words: a shell's refusal may name a git setting (`config:core.fsmonitor`) and an error from anywhere else may
//   hold a path, so each becomes one of `no_lane`, `path_refused` or `unread`.
// - The hash, which a save names (item 278i), only for a whole text view the masker left as it was. The page's reader already
//   drops it from a cut view (`readFile`), and the shell gives none to a masked one ("A masked or partial preview must never
//   become the source of a destructive save", lane_files.rs `view_of`); a view holding the masker's mark loses it here as
//   well, since a shell that ever hashed one would hand a save from afar the masked text to write over the key.
// - A picture only as R13 allows one from a machine (PNG, JPEG or WebP): the shell also shows GIFs on this Mac, which go from
//   afar as a file the client cannot show.
//
// A lane's list is bounded by bytes as well as by the shell's 20,000 paths, since its answer is one channel message (4 MiB at
// most, `DEFAULT_MAX_MESSAGE_BYTES`), and a message too large to seal ends the whole session.
import { MASK } from "@manut/mask-secrets";
import { readFile, readFiles, relativeFile, type FilesHost } from "../code/fileRead";
import type { SessionsStore } from "../sessions/sessions";
import type { MayWork } from "./work";

/** The requests this serves, at Work (levels.ts): listing a lane's files with no passkey, reading one with the session's. */
export const FILE_REQUESTS = ["files_list", "file_read"] as const;

/** The most bytes of paths one list answer carries; the rest are left out and the list says it was cut. A lane of 20,000 files
 *  with paths of 50 bytes each still fits whole. */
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

export interface FilesDeps {
  readonly sessions: Pick<SessionsStore, "byKey">;
  readonly host: Pick<FilesHost, "laneFiles" | "laneFile">;
}

const encoder = new TextEncoder();
const R13_PICTURE = /^data:image\/(png|jpeg|webp);base64,/;

/** The shell's refusal as one of the words that may cross. `not_a_lane` is a folder this app did not make, and `path_refused`
 *  a path the lane does not list (or git's own, an ignored one, one outside); anything else, a git setting the shell would not
 *  run with included, is only that the machine could not read it. */
function shellWord(error: unknown): string {
  const word = typeof error === "string" ? error : error instanceof Error ? error.message : "";
  return word === "not_a_lane" ? "no_lane" : word === "path_refused" ? "path_refused" : "unread";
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

/** The view that crosses: the shell's, read again by the page's own reader, held to R13's pictures and to a hash only for a
 *  whole, unmasked text. */
export function wireFile(raw: unknown): WireFile {
  const view = readFile(raw);
  const kind = view.kind === "image" && !R13_PICTURE.test(view.content) ? "binary" : view.kind;
  const content = kind === "binary" ? "" : view.content;
  // `readFile` kept a hash only for a whole text or markdown view with a well-formed one.
  return { path: view.path, kind, content, cut: view.cut, ...(view.hash !== undefined && !content.includes(MASK) ? { hash: view.hash } : {}) };
}

export function machineFiles(d: FilesDeps): MachineFiles {
  /** The folder the local Files pane reads for this chat (SessionView's `filesDir`): a lane's own, for its chat and never for a
   *  terminal's row. Otherwise the word that refuses the request: `no_lane` for a chat that is not one of this app's lanes
   *  here (Kit's and Buddy's, a session that made no folder of its own, or none), `path_refused` for a path no lane could list,
   *  and `not_offered` for a shell without the command. */
  const admit = (chat: string, path: string | null): { dir: string } | { why: string } => {
    const rec = d.sessions.byKey(chat);
    const dir = rec && rec.view !== "terminal" ? rec.lane?.dir : undefined;
    if (!dir) return { why: "no_lane" };
    // The page's own rule before the shell's: a parent, an absolute path, git's own folder, a home path or a name the masker
    // would change is refused here without starting git.
    if (path !== null && !relativeFile(path)) return { why: "path_refused" };
    return (path === null ? d.host.laneFiles : d.host.laneFile) ? { dir } : { why: "not_offered" };
  };
  return {
    check: (chat, path) => {
      const admitted = admit(chat, path);
      return "why" in admitted ? admitted.why : null;
    },
    list: async (chat, may) => {
      const admitted = admit(chat, null);
      if ("why" in admitted) return { ok: false, why: admitted.why };
      const denied = may();
      if (denied) return { ok: false, why: denied };
      let raw: unknown;
      try {
        raw = await d.host.laneFiles!(admitted.dir);
      } catch (error) {
        return { ok: false, why: shellWord(error) };
      }
      // Narrowed, unpaired or switched off while git listed: nothing is sent.
      const after = may();
      if (after) return { ok: false, why: after };
      const files = readFiles(raw);
      return files ? { ok: true, value: boundedList(files.paths, files.cut) } : { ok: false, why: "unread" };
    },
    read: async (chat, path, may) => {
      // Admitted again after the sheet: the lane may have ended while the passkey's answer was checked.
      const admitted = admit(chat, path);
      if ("why" in admitted) return { ok: false, why: admitted.why };
      const denied = may();
      if (denied) return { ok: false, why: denied };
      let raw: unknown;
      try {
        raw = await d.host.laneFile!(admitted.dir, path);
      } catch (error) {
        return { ok: false, why: shellWord(error) };
      }
      const after = may();
      if (after) return { ok: false, why: after };
      try {
        const file = wireFile(raw);
        // The view is of the path asked for, or it is not sent.
        return file.path === path ? { ok: true, value: file } : { ok: false, why: "unread" };
      } catch {
        return { ok: false, why: "unread" };
      }
    },
  };
}
