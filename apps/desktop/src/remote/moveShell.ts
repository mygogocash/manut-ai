// The shell's side of moving a project (src-tauri/src/move_project.rs), as moves.ts uses it. Every call is one of nine commands
// that read or write only what that module's rules allow; each rejects with one short code. The bytes of a chunk are base64url
// text from the first read to the last write: this page never decodes them, so a large move holds one chunk at a time and no more.
import { inTauri } from "../lib/tauri";
import type { MoveShell } from "./moves";

/** The shell's moves, or undefined where there is no shell (the browser, Practice mode, a test). */
export function shellMoves(): MoveShell | undefined {
  if (!inTauri()) return undefined;
  const call = async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args);
  return {
    scan: (cwd, picked) => call("move_scan", { cwd, picked }),
    pack: (cwd, picked, limit) => call("move_pack", { cwd, picked, limit }),
    read: (staging, part, index, offset) => call("move_read", { staging, part, index, offset }),
    folder: (folder) => call("move_folder", { folder }),
    begin: () => call("move_begin"),
    plan: (staging, plan, bundle) => call("move_plan", { staging, plan, bundle }),
    write: (staging, part, index, offset, data) => call("move_write", { staging, part, index, offset, data }),
    finish: (staging, folder) => call("move_finish", { staging, folder }),
    forget: (staging) => call("move_forget", { staging }),
  };
}
