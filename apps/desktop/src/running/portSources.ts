import { chatOfPreview } from "../code/previewStore";
import { getSessions } from "../sessions/sessions";
import type { PortRow } from "./portTypes";

/** Uses the shell's session id, never a pid, title or guessed folder, to locate the terminal or chat that started it. */
export function portSource(row: PortRow): string | null {
  const sessions = getSessions();
  if (row.kind === "preview") {
    const key = chatOfPreview(row.session);
    return key ? sessions.byKey(key)?.id ?? null : null;
  }
  return sessions.getState().list.find(r => (row.kind === "pty" ? sessions.ptyOf(r.id) : sessions.chatIdOf(r.id)) === row.session)?.id ?? null;
}
