// Remove a lane's folder from the lane's own row, while its session is still listed (item 256). Until now a folder went only when
// its session closed (sessions.ts `letLaneGo`), or from the kept list after that. This is the same Remove: the panel and its
// words are KeptLanes.tsx's `RemovePanel`, the numbers are read from the shell just before it opens, and the press is the person's
// yes to exactly those numbers (`askOf`), so the shell does nothing if what is in the folder changed since.
//
// It is offered only while the agent is not at work: a folder taken from under a running turn, or one that is waiting on the
// person's answer, would break the turn, so those rows say nothing here. The session itself is not closed: its chat stays listed,
// and says the folder is gone.
import { useEffect, useRef, useState } from "react";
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

/** What Remove is, apart from where its button is drawn: the card's link and a row's menu entry both press `press`, and both show `panel`
 *  under the lane. `offered` is false while the shell cannot remove or the agent is at work (`folderRemovable`), and the folder is `gone`
 *  once it is removed. */
export function useFolderRemove(worktree: string, status: LaneStatus) {
  const home = useSessions().home;
  const [shown, setShown] = useState<Shown | null>(null);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const host = getHost();
  const offered = !!host.laneStatus && !!host.laneRemove && folderRemovable(status);
  // The row's own status, read at the moment of each step: a lane that starts working, or comes to wait on the person, while the
  // question is open takes the question away, and a press that was already on its way does nothing (CodeRabbit on #829). The
  // shell checks the folder's numbers but not the agent, so this hook is the one place that keeps a working lane's folder.
  const offeredNow = useRef(offered);
  offeredNow.current = offered;
  // One number for the question's life: it goes up each time the question closes, whether the lane stopped being removable, Cancel
  // was pressed or a press toggled it shut. A read or a refusal that began under an older number is dropped, so a lane that goes
  // "checked, working, checked" while its answer is on the way does not get the question back without a new press (CodeRabbit on #888).
  const life = useRef(0);
  useEffect(() => {
    if (!offered) {
      life.current += 1;
      setShown(null);
    }
  }, [offered]);

  const press = async () => {
    if (!offeredNow.current) return;
    if (shown) {
      life.current += 1;
      setShown(null);
      return;
    }
    setError(null);
    const mine = life.current;
    try {
      const lane = await host.laneStatus!(worktree);
      if (!offeredNow.current || life.current !== mine) return;
      // a folder that is gone already has nothing to ask about
      setShown({ lane, open: { worktree, changed: lane.exists ? (lane.changed ?? 0) : 0, ahead: lane.ahead, branch: false, busy: false, why: null } });
    } catch (e) {
      if (life.current !== mine) return;
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const confirm = async () => {
    if (!shown || shown.open.busy || !offeredNow.current) return;
    const open = shown.open;
    const mine = life.current;
    setShown({ ...shown, open: { ...open, busy: true, why: null } });
    try {
      const got = await host.laneRemove!(worktree, askOf(open));
      const again = afterRemove(open, got);
      if (again) {
        // The question was closed meanwhile (the lane went to work, or Cancel): nothing is shown again, and nothing was removed.
        if (life.current !== mine) return;
        // what is there is not what the person saw: nothing was done, and the panel shows the numbers there are now
        setShown({ ...shown, open: again });
        return;
      }
      setShown(null);
      setGone(true);
      keptLanesChanged();
    } catch (e) {
      if (life.current !== mine) return;
      setShown({ ...shown, open: failedRemove(open, e) });
    }
  };

  const panel = (
    <>
      {gone && (
        <p className="mut lline" role="status" data-testid="lane-folder-gone">
          {t("lane.folder.gone")}
        </p>
      )}
      {error && (
        <p className="mut lline" role="alert" data-testid="lane-folder-error">
          {t("lane.folder.unread", { error })}
        </p>
      )}
      {shown && offered && (
        <RemovePanel
          k={shown.lane}
          open={shown.open}
          home={home}
          onBranch={(on) => setShown({ ...shown, open: { ...shown.open, branch: on, why: null } })}
          onConfirm={() => void confirm()}
          onCancel={() => {
            life.current += 1;
            setShown(null);
          }}
        />
      )}
    </>
  );
  return { offered, gone, expanded: !!shown && offered, press: () => void press(), panel };
}

export function LaneFolderRemove({ worktree, status }: { worktree: string; status: LaneStatus }) {
  const r = useFolderRemove(worktree, status);
  if (!r.offered) return null;
  if (r.gone) return r.panel;
  return (
    <>
      <p className="mut lline" data-testid="lane-folder">
        <button type="button" className="lk" aria-expanded={r.expanded} onClick={r.press} data-testid="lane-folder-remove">
          {t("lane.folder.remove")}
        </button>
      </p>
      {r.panel}
    </>
  );
}
