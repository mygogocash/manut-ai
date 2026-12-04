// Remove a lane's folder from the lane's own row, while its session is still listed (item 256). Until now a folder went only when
// its session closed (sessions.ts `letLaneGo`), or from the kept list after that. This is the same Remove: the panel and its
// words are KeptLanes.tsx's `RemovePanel`, the numbers are read from the shell just before it opens, and the press is the person's
// yes to exactly those numbers (`askOf`), so the shell does nothing if what is in the folder changed since.
//
// It is offered only while the agent is not at work: a folder taken from under a running turn, or one that is waiting on the
// person's answer, would break the turn, so those rows say nothing here. The session itself is not closed: its chat stays listed,
// and says the folder is gone.
import { useState } from "react";
import { t } from "../i18n";
import { getHost } from "../sessions/host";
import { useSessions } from "../sessions/sessions";
import { RemovePanel, afterRemove, askOf, failedRemove, type KeptOpen } from "./KeptLanes";
import type { KeptLane } from "./laneBranch";
import { keptLanesChanged } from "./laneStore";
import type { LaneStatus } from "./lane";

/** Whether a lane in `status` may have its folder removed from its row: the agent is not working and not waiting on an answer. */
export const folderRemovable = (status: LaneStatus): boolean => status !== "working" && status !== "needs_you";

interface Shown {
  lane: KeptLane;
  open: KeptOpen;
}

export function LaneFolderRemove({ worktree, status }: { worktree: string; status: LaneStatus }) {
  const home = useSessions().home;
  const [shown, setShown] = useState<Shown | null>(null);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const host = getHost();
  if (!host.laneStatus || !host.laneRemove || !folderRemovable(status)) return null;
  if (gone) {
    return (
      <p className="mut lline" role="status" data-testid="lane-folder-gone">
        {t("lane.folder.gone")}
      </p>
    );
  }

  const ask = async () => {
    if (shown) {
      setShown(null);
      return;
    }
    setError(null);
    try {
      const lane = await host.laneStatus!(worktree);
      // a folder that is gone already has nothing to ask about
      setShown({ lane, open: { worktree, changed: lane.exists ? (lane.changed ?? 0) : 0, ahead: lane.ahead, branch: false, busy: false, why: null } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const confirm = async () => {
    if (!shown || shown.open.busy) return;
    const open = shown.open;
    setShown({ ...shown, open: { ...open, busy: true, why: null } });
    try {
      const got = await host.laneRemove!(worktree, askOf(open));
      const again = afterRemove(open, got);
      if (again) {
        // what is there is not what the person saw: nothing was done, and the panel shows the numbers there are now
        setShown({ ...shown, open: again });
        return;
      }
      setShown(null);
      setGone(true);
      keptLanesChanged();
    } catch (e) {
      setShown({ ...shown, open: failedRemove(open, e) });
    }
  };

  return (
    <>
      <p className="mut lline" data-testid="lane-folder">
        <button type="button" className="lk" aria-expanded={!!shown} onClick={() => void ask()} data-testid="lane-folder-remove">
          {t("lane.folder.remove")}
        </button>
      </p>
      {error && (
        <p className="mut lline" role="alert" data-testid="lane-folder-error">
          {t("lane.folder.unread", { error })}
        </p>
      )}
      {shown && (
        <RemovePanel
          k={shown.lane}
          open={shown.open}
          home={home}
          onBranch={(on) => setShown({ ...shown, open: { ...shown.open, branch: on, why: null } })}
          onConfirm={() => void confirm()}
          onCancel={() => setShown(null)}
        />
      )}
    </>
  );
}
