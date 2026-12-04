// Where a file the person asked for is saved. The activity log's "Download CSV" ends here.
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

export async function saveCsv(name: string, text: string, host: { saveCsv?: (name: string, text: string) => Promise<"saved" | "cancelled"> } = getHost()): Promise<SaveResult> {
  if (!host.saveCsv) return "not_yet";
  try {
    return await host.saveCsv(name, text);
  } catch {
    // The shell's reason is a word for the logs, not for a shop owner; the page says one calm thing for any failure.
    return "failed";
  }
}
