// What is drawn above an open lane's chat and pane (sessions/SessionView.tsx `LaneSplit`): the lane's next step (LaneStep.tsx
// `LaneTop`), for a lane with a folder of its own, and the full main-moved box (LaneMovedBox.tsx), in the developer's view. They
// stand apart: a lane restored with only its branch and base (sessions/resume.ts) has no folder of its own, so no next step, but
// main can still have moved under its branch, and its card said so. The list's row has only a mark for that (item 353), so this is
// the one place the box is drawn for it (CodeRabbit on #829).
import type { SessionRec } from "../sessions/agents";
import { LaneMovedBox } from "./LaneMovedBox";
import { LaneTop } from "./LaneStep";
import type { CodeView } from "./viewChoice";
import { showsCode } from "./viewChoice";

export interface LaneSplitTopProps {
  rec: SessionRec;
  chatKey: string;
  title: string;
  slot: Element | null;
  view: CodeView;
  /** The branch the lane's folder is on now, as last read, which the box reads with the lane's own (as its row does). */
  branchNow: string | undefined;
}

export function LaneSplitTop({ rec, chatKey, title, slot, view, branchNow }: LaneSplitTopProps) {
  const worktree = rec.lane?.worktree;
  return (
    <>
      {/* a new key for each lane, so each walks its own steps and an ask left waiting is taken back when the lane goes */}
      {worktree && rec.lane && <LaneTop key={chatKey} root={rec.cwd} worktree={worktree} branch={rec.lane.name} title={title} slot={slot} view={view} holdKey={chatKey} />}
      {showsCode(view) && <LaneMovedBox key={`moved-${chatKey}`} rec={rec} branchNow={branchNow} />}
    </>
  );
}
