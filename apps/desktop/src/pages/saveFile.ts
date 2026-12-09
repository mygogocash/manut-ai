// Where a file the person asked for is saved. The activity log's "Download CSV" ends here, and so does Download on something the
// team made (item 237q2, `saveText`).
//
// The desktop shell has one command for it (src-tauri/src/csv_save.rs, item 237b): it opens the system's save dialog and
// writes the text only to the path the person picked there. This page sends a suggested name and the text, never a path, and
// holds no save permission of its own (capabilities/default.json grants `dialog:allow-open` only).
//
// Four answers, each told to the person differently: "saved" closes the export, "cancelled" (they closed the dialog) leaves it
// open and says nothing, "failed" (the shell refused or the write failed) says nothing was saved, and "not_yet" is a host with
// no save command (a plain browser, or a shell older than the item), which says so instead of pretending a file was made.
import { getHost } from "../sessions/host";

export type SaveResult = "saved" | "cancelled" | "failed" | "not_yet";

type SaveHost = {
  kind?: string;
  saveCsv?: (name: string, text: string) => Promise<"saved" | "cancelled">;
  saveText?: (name: string, ext: string, text: string) => Promise<"saved" | "cancelled">;
  saveJson?: (name: string, text: string) => Promise<"saved" | "cancelled">;
};

/** The workspace's export before a deletion (item 237u), saved as `.json` through the shell's own dialog, with the same four
 *  answers and the same rule for the plain browser's stand-in as `saveCsv` below. */
export async function saveJson(name: string, text: string, host?: SaveHost): Promise<SaveResult> {
  const h: SaveHost = host ?? getHost();
  const simulated = !host && h.kind === "mock" && (globalThis as { __manutSaveCsv?: string }).__manutSaveCsv === undefined;
  if (simulated || !h.saveJson) return "not_yet";
  try {
    return await h.saveJson(name, text);
  } catch {
    return "failed";
  }
}

export async function saveCsv(name: string, text: string, host?: SaveHost): Promise<SaveResult> {
  // A plain browser's host is the stand-in, whose save only records the text. Reporting that as a saved file would be false,
  // so the default host counts as having no save command unless a spec set `__manutSaveCsv` to drive the stand-in on purpose.
  // Checking `kind === "mock"` avoids importing `MockHost` into production bundles. A host passed in by a test is used as it is.
  const h: SaveHost = host ?? getHost();
  const simulated = !host && h.kind === "mock" && (globalThis as { __manutSaveCsv?: string }).__manutSaveCsv === undefined;
  if (simulated || !h.saveCsv) return "not_yet";
  try {
    return await h.saveCsv(name, text);
  } catch {
    // The shell's reason is a word for the logs, not for a shop owner; the page says one calm thing for any failure.
    return "failed";
  }
}

/** Download on something the team made (item 237q2): as `saveCsv`, through the shell's second save command, for a file of kind
 *  `ext` holding exactly `text`. The same four answers, and the same stand-in rule in a plain browser. */
export async function saveText(name: string, ext: string, text: string, host?: SaveHost): Promise<SaveResult> {
  const h: SaveHost = host ?? getHost();
  const simulated = !host && h.kind === "mock" && (globalThis as { __manutSaveCsv?: string }).__manutSaveCsv === undefined;
  if (simulated || !h.saveText) return "not_yet";
  try {
    return await h.saveText(name, ext, text);
  } catch {
    return "failed";
  }
}
