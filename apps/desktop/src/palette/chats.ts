// The chats ⌘K searches and opens on (item 323): History's rows as the palette's candidates.
import { historyDays } from "../pages/historyDays";
import type { JobRow } from "../runtime/mission";
import type { RowMarks } from "../sidebar/rows";
import type { Actions, AppState } from "../state/store";
import type { Row } from "./registry";

/** History's chats as ⌘K's candidates, newest first, each with who it is with and its last words among the words it is found by:
 *  before anything is typed the newest are Recent, and typed, the shared scorer matches and limits them. The team's jobs are among
 *  them, for a typed word to find. They are marked (`work`), since Recent is the chats alone, as the side menu's is (item 383c4c).
 *
 *  A chat the person archived is not one. The sidebar leaves it out and History's Archive is where it is found, so Recent must not
 *  offer what they put away, and a typed word must not bring it back. `historyDays` can only tell an archived chat by its marks,
 *  and with none given every chat is listed, so the caller reads them (`useRowMarks`) and hands them in here, where the one shared
 *  call is made. A pinned, snoozed or settled chat is still a chat in the list: only archiving puts one away. */
export function chatRows(s: AppState & Actions, jobs: readonly JobRow[], marks: RowMarks, nowMs: number): Row[] {
  const now = new Date(nowMs);
  const todayKey = String(new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime());
  return historyDays(s, "", nowMs, jobs, "all", marks).flatMap((d) =>
    d.rows.map((r) => ({
      id: `chat:${r.key}`,
      label: r.title,
      hint: r.who,
      ...(r.time ? { when: d.key === todayKey ? r.time : d.label } : {}),
      keywords: [r.who, r.preview ?? ""],
      ...(r.work ? { work: true as const } : {}),
      icon: "message" as const,
      run: r.open,
    })),
  );
}
