// A remote lane's files, read by this machine for a connection with Work (item 278h; docs/multi-machine.md, part 15; the wire
// is files.ts's). The chat is mapped to its lane's own folder from this app's own sessions, and the lane's list and file are
// read through the page's host, with the shell's own commands (src-tauri/src/lane_files.rs) and every check a local read has.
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
// A save from afar (item 278i) is the shell's own `save` (src-tauri/src/lane_file_write.rs), as item 165's editor calls it on
// this Mac, with every check it has: lanes this app made, a path the lane lists that is neither git's nor ignored, whole text
// of at most 256 KiB, a file it would show whole and unmasked, and bytes that still have the hash the save names. Of its
// refusals only fixed words cross, and every one of them wrote nothing.
import { MASK } from "@manut/mask-secrets";
import { readFile, readFiles, readSaved, relativeFile, type FilesHost } from "../code/fileRead";
import { boundedList, type MachineFiles, type WireFile } from "./files";

const R13_PICTURE = /^data:image\/(png|jpeg|webp);base64,/;

/** What this reads of a session (sessions.ts's `SessionRec`): whether its row is a terminal's, and its lane's own folder. */
export interface LaneSession {
  readonly view: "chat" | "terminal";
  readonly lane?: { readonly dir?: string };
}

export interface FilesDeps {
  /** The session whose chat has this key, as the sessions store's `byKey` finds it. */
  readonly sessions: { byKey(key: string): LaneSession | null };
  readonly host: Pick<FilesHost, "laneFiles" | "laneFile" | "laneFileSave">;
}

const wordOf = (error: unknown): string => (typeof error === "string" ? error : error instanceof Error ? error.message : "");

/** The shell's refusal as one of the words that may cross. `not_a_lane` is a folder this app did not make, and `path_refused`
 *  a path the lane does not list (or git's own, an ignored one, one outside); anything else, a git setting the shell would not
 *  run with included, is only that the machine could not read it. */
function shellWord(error: unknown): string {
  const word = wordOf(error);
  return word === "not_a_lane" ? "no_lane" : word === "path_refused" ? "path_refused" : "unread";
}

/** The shell's refusal of a save as one of the words that may cross: as a read's, and `too_large` for text over its bound and
 *  `not_editable` for a file it would show masked, cut or as not text. Anything else (a write that failed, a git setting it
 *  would not run with, the time it allows) is only that the machine could not write it. */
function saveWord(error: unknown): string {
  const word = wordOf(error);
  return word === "not_a_lane" ? "no_lane" : ["path_refused", "too_large", "not_editable", "displaced_kept"].includes(word) ? word : "unwritten";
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

/** The folder the local Files pane reads for this chat (SessionView's `filesDir`): a lane's own, for its chat and never for a
 *  terminal's row. Null for a chat that is not one of this app's lanes here (Kit's and Buddy's, a session that made no folder
 *  of its own, or none). Opening a lane in an editor from afar (item 278k, editorsHost.ts) finds its folder by this same rule. */
export function laneDir(sessions: FilesDeps["sessions"], chat: string): string | null {
  const rec = sessions.byKey(chat);
  return (rec && rec.view !== "terminal" ? rec.lane?.dir : undefined) || null;
}

export function machineFiles(d: FilesDeps): MachineFiles {
  /** `laneDir`'s folder, or the word that refuses the request: `no_lane` for a chat with none, `path_refused` for a path no lane
   *  could list, and `not_offered` for a shell without the command (the save's, with `save`). */
  const admit = (chat: string, path: string | null, save = false): { dir: string } | { why: string } => {
    const dir = laneDir(d.sessions, chat);
    if (!dir) return { why: "no_lane" };
    // The page's own rule before the shell's: a parent, an absolute path, git's own folder, a home path or a name the masker
    // would change is refused here without starting git.
    if (path !== null && !relativeFile(path)) return { why: "path_refused" };
    return (save ? d.host.laneFileSave : path === null ? d.host.laneFiles : d.host.laneFile) ? { dir } : { why: "not_offered" };
  };
  return {
    check: (chat, path, save = false) => {
      const admitted = admit(chat, path, save);
      return "why" in admitted ? admitted.why : null;
    },
    save: async (chat, path, content, hash, may) => {
      // Admitted again after the sheet: the lane may have ended while the passkey's answer was checked.
      const admitted = admit(chat, path, true);
      if ("why" in admitted) return { ok: false, why: admitted.why };
      // Asked last before the shell writes, with nothing awaited between this and the write: a connection narrowed, unpaired or
      // switched off before it is refused, and one narrowed after it was let in learns what its own save came to, since a
      // refusal would say nothing was written when something was.
      const denied = may();
      if (denied) return { ok: false, why: denied };
      try {
        return { ok: true, value: readSaved(await d.host.laneFileSave!(admitted.dir, path, content, hash)) };
      } catch (error) {
        return { ok: false, why: saveWord(error) };
      }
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
