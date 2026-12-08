import { chatOfPreview } from "../code/previewStore";
import { getSessions } from "../sessions/sessions";
import type { PortRow } from "./portTypes";

/** Uses the shell's session id, never a pid, title or guessed folder, to locate the terminal or chat that started it. */
export function portSource(row: PortRow): string | null {
  const sessions = getSessions();
  if (row.kind === "preview") {
    const key = chatOfPreview(row.session);
    if (!key) return null;
    const byChat = sessions.byKey(key)?.id;
    if (byChat) return byChat;
    return key.startsWith("term:") ? sessions.getState().list.find((r) => r.id === key.slice(5))?.id ?? null : null;
  }
  return sessions.getState().list.find(r => (row.kind === "pty" ? sessions.ptyOf(r.id) : sessions.chatIdOf(r.id)) === row.session)?.id ?? null;
}
