// What reading a folder the person just chose came to (item 324c), as the shell's `folder_probe` says it
// (src-tauri/src/folder_read.rs). A refusal by macOS is its own outcome, `folderRefused`: it is not "empty" and not "not found",
// and it is the only one that shows the folder-permission page. A probe that could not be asked is `unknown`, never a refusal.
import { inTauri } from "../lib/tauri";

export type FolderRead = "read" | "empty" | "folderRefused" | "missing" | "failed" | "unknown";

/** The shell's words, mapped one to one. A word this page does not know is `unknown`, so a newer shell never reads as a refusal. */
export function folderReadOf(word: unknown): FolderRead {
  switch (word) {
    case "read":
    case "empty":
    case "missing":
    case "failed":
      return word;
    case "refused":
      return "folderRefused";
    default:
      return "unknown";
  }
}

/** The folder's own name for the sentence on the page: the last part of the path, never the whole path. */
export function folderLabel(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

/** Reads one entry of `path` in the shell. Outside the Mac app there is nothing to ask, so the answer is `unknown` and the
 *  folder is taken as before. A probe that throws is `unknown` too: not being able to ask is not a refusal. */
export async function probeFolder(path: string): Promise<FolderRead> {
  if (!inTauri()) return "unknown";
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return folderReadOf(await invoke<string>("folder_probe", { path }));
  } catch {
    return "unknown";
  }
}
