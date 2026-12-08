// "main changed while Kit worked", with its files, Let Kit merge and Show me both, in the open lane (item 353): the list's rows show only a
// mark for it, so the full box is drawn once, at the top of the lane's chat column, read in the lane's own folder for the branch it was
// made from, exactly as the row read it. It is the same `MainMoved` the card drew, so Let Kit merge and Show me both are the same handlers.
import "./kit.css";
import type { SessionRec } from "../sessions/agents";
import { branchTagOf, laneNoteBase } from "./Lanes";
import { MainMoved } from "./MainMoved";

export function LaneMovedBox({ rec, branchNow }: { rec: Pick<SessionRec, "id" | "cwd" | "lane" | "helperOf">; branchNow?: string }) {
  const own = rec.lane;
  // a helper lane's work goes back to its lead by landing (item 102i), so it offers no merge of its lead's branch into it
  if (!own || rec.helperOf) return null;
  const note = laneNoteBase({ branch: branchTagOf(own, branchNow ?? "") });
  if (!note) return null;
  return (
    <div className="kitp lane-moved-box" data-testid="lane-moved-box">
      <MainMoved compact root={rec.cwd} {...(own.dir ? { dir: own.dir } : {})} base={note.base} branch={note.branch} lane={rec.id} />
    </div>
  );
}
