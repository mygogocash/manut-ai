// The system's folder-permission page (item 324b, the flow's "macOS asked for a folder and was refused"): a sentence that names the
// folder and a button that opens Files and Folders in System Settings. Opening the pane grants nothing; only the person can turn the
// folder on there, and the app never asks macOS from here.
import { useRef, useState } from "react";
import { t } from "../i18n";
import { getComputerShell, type ComputerShell } from "./computer";

/** Whether a read of a folder failed because macOS refused this app, from the error's own words (the shell's Rust errors carry the OS
 *  message: "Operation not permitted", "Permission denied", or `PermissionDenied`). Anything else is some other failure and the page does
 *  not claim a permission is missing. */
export function folderRefused(error: unknown): boolean {
  const text = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return /operation not permitted|permission denied|permissiondenied|\beperm\b|\beacces\b/i.test(text);
}

/** Opens Files and Folders, and says whether it opened: false when the shell refused (not the Mac app), so the page can say so. */
export async function openFolders(shell: ComputerShell): Promise<boolean> {
  try {
    await shell.open("folders");
    return true;
  } catch {
    return false;
  }
}

export function FolderPermission({ folder, shell }: { folder: string; shell?: ComputerShell }) {
  // The pane's opening can fail: that is said in one line and the button stays for another try.
  const [failed, setFailed] = useState(false);
  // Presses are not ordered by when they settle, so only the latest press's result is shown.
  const latest = useRef(0);
  const open = () => {
    const attempt = ++latest.current;
    setFailed(false);
    void openFolders(shell ?? getComputerShell()).then((ok) => {
      if (attempt === latest.current) setFailed(!ok);
    });
  };
  return (
    <div className="line sys" role="status" data-testid="folder-permission">
      <span className="line-t">{t("folderPerm.body", { folder })}</span>
      <button type="button" className="st-btn" onClick={open} data-testid="folder-permission-open">
        {t("folderPerm.open")}
      </button>
      {failed && (
        <span className="line-t" data-testid="folder-permission-failed">
          {t("folderPerm.failed")}
        </span>
      )}
    </div>
  );
}
