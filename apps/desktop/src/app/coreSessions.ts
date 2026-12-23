// The SESSIONS list the app's process holds (item 218, `src-tauri/src/session_core/table.rs`): read once at boot, before anything is
// drawn, and saved with every snapshot. The snapshot in this page's storage then keeps only the view (`resume.ts`, `viewOnly`).
// In a page with no shell (a dev server, the browser specs on the mock host) there is no core, and the snapshot keeps the list as
// it always did.
import { inTauri } from "../lib/tauri";
import type { CoreSessions, SessionCommand } from "../sessions/sessionTable.gen";
import type { SavedSession } from "./resume";

export interface CoreSessionsPort {
  read(): Promise<CoreSessions>;
  save(at: number, list: readonly SavedSession[]): Promise<void>;
  /** Apply one targeted session mutation immediately (`core_session_command`, item 218b), closing the 400 ms snapshot loss window. */
  mutate?(at: number, command: SessionCommand): Promise<void>;
}

/** How long the boot waits for the core's list before it restores from the snapshot alone, so a shell that does not answer never
 *  keeps the window blank. The core answers from memory, in about a millisecond. */
const CORE_READ_MS = 2_000;

/** The core's list in the desktop app, or null in a page with no shell. */
export function shellCoreSessions(): CoreSessionsPort | null {
  if (!inTauri()) return null;
  const invoke = async () => (await import("@tauri-apps/api/core")).invoke;
  return {
    read: async () => (await invoke())<CoreSessions>("core_sessions"),
    save: async (at, list) => {
      await (await invoke())("core_sessions_save", { at, list });
    },
    mutate: async (at, command) => {
      await (await invoke())("core_session_command", { at, command });
    },
  };
}

/** The core's list, or null when the core is not there, refuses, answers something else, or takes longer than `ms`: the boot then
 *  restores from the snapshot and keeps the list there for the rest of this page's life. */
export async function readCoreSessions(port: CoreSessionsPort, ms = CORE_READ_MS): Promise<CoreSessions | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    const got = await Promise.race([port.read().catch(() => null), late]);
    return got && typeof got.saved === "boolean" && typeof got.at === "number" && Array.isArray(got.list) ? got : null;
  } finally {
    clearTimeout(timer);
  }
}
