import { t, type Key } from "../i18n";
import { Icon } from "../ui/icons";
import { MenuIcon } from "../ui/MenuIcon";
import { getDisplay, returnLaneToMain } from "./display";
import { useDisplayState, useLaneAway, useLaneNote, type Note } from "./displayState";
import { bringForward, bringLaneForward } from "./holder";
import { openLaneInItsWindow } from "./openInWindow";
import { useSecondWindowOn } from "./secondWindowSetting";
import { returnSessionTerminal } from "./termPlacement";

// The parts of the main window that open, tell and undo a lane's move to the second window (item 163g, docs/second-window.md "What a
// person gets"): Open in its own window, in the lane's More menu and its header (item 163n), the placeholder where the lane's chat and box
// were, the note when it came back by itself, and the Return in its More menu. Open is drawn only while the switch in Settings › Under the
// hood › Developer is on (secondWindowSetting.ts), which it is not by default, so nothing a person sees changes until the owner turns it on.
// The placeholder has two buttons: Show its window (item 163l), which brings the window forward and moves nothing, and Return.

const NOTES: Record<Note, Key> = {
  open_failed: "second.noteOpenFailed",
  not_ready: "second.noteNotReady",
  closed: "second.noteClosed",
  scope: "second.noteScope",
};

/** Where the lane's chat and its box were while the lane is in its own window: one placeholder, so the lane has one transcript, one box
 *  and, with the asks' buttons held there (windows/askDisplay.ts), one card. Return brings the lane back, once; while the window is
 *  coming up or the lane is coming back it says so. */
export function MovedLane() {
  const { phase, laneId } = useDisplayState();
  return (
    <div className="pane ss-chat ss-moved" data-testid="session-moved" data-phase={phase}>
      <p className="ss-moved-title">{t("second.movedTitle")}</p>
      <p className="ss-moved-note" role="status">
        {phase === "opening" ? t("second.movedOpening") : phase === "returning" ? t("second.movedReturning") : t("second.movedNote")}
      </p>
      {/* the window comes forward and nothing else moves; a window that cannot come forward is given back, which is what the person sees next */}
      <button type="button" className="ss-restart" disabled={phase !== "secondary" || !laneId} onClick={() => laneId && void bringLaneForward(laneId)} data-testid="session-moved-show">
        {t("second.showWindow")}
      </button>
      <button type="button" className="ss-restart" disabled={phase === "returning"} onClick={() => void returnLaneToMain()} data-testid="session-moved-return">
        {t("second.returnHere")}
      </button>
    </div>
  );
}

/** Where a TERMINALS session's terminal was while it is in the second window (item 266): one placeholder, so the terminal has one screen and one
 *  set of keys, and not a terminal in main whose keys are refused. Show its window brings the window forward and moves nothing; Return brings the
 *  terminal back, once. The terminal and its program are untouched, and the pane that is drawn again attaches to the same screen. */
export function MovedTerminal({ sessionId }: { sessionId: string }) {
  return (
    <div className="pane ss-chat ss-moved" role="status" data-testid="session-terminal-moved">
      <p className="ss-moved-title">{t("second.termAwayTitle")}</p>
      <p className="ss-moved-note">{t("second.termAwayNote")}</p>
      {/* a window that cannot come forward is given back by the holder's own path, which is what the person sees next */}
      <button type="button" className="ss-restart" onClick={() => void bringForward({ kind: "session-terminal", sessionId })} data-testid="session-terminal-moved-show">
        {t("second.showWindow")}
      </button>
      <button type="button" className="ss-restart" onClick={() => returnSessionTerminal()} data-testid="session-terminal-moved-return">
        {t("second.termReturnHere")}
      </button>
    </div>
  );
}

/** Why the lane is in main though nobody asked: its window could not be opened, did not come up, was closed, or the shop changed under it.
 *  Said once, with Dismiss, and gone after a few seconds (windows/display.ts). */
export function LaneDisplayNote({ laneId }: { laneId: string }) {
  const note = useLaneNote(laneId);
  if (!note) return null;
  return (
    <div className="ss-moved-notice" role="status" data-testid="session-moved-note">
      <span>{t(NOTES[note])}</span>
      <button type="button" className="ss-restart" onClick={() => getDisplay().dismissNote()} data-testid="session-moved-dismiss">
        {t("second.dismiss")}
      </button>
    </div>
  );
}

/** Open in its own window (item 163n): the lane's More menu entry (`menu`) or its header's button. Drawn only while the switch is on and
 *  the lane is here (while it is away its placeholder and Return are), so with the switch off the menu and the header are as they were. */
export function OpenLaneAction({ laneId, menu = false, done }: { laneId: string; menu?: boolean; done?: () => void }) {
  const on = useSecondWindowOn();
  const away = useLaneAway(laneId);
  if (!on || away) return null;
  const words = t("second.openHere");
  return (
    <button
      type="button"
      role={menu ? "menuitem" : undefined}
      className={menu ? "row-mi" : "ss-toggle"}
      aria-label={menu ? undefined : words}
      title={menu ? undefined : words}
      onClick={() => {
        done?.();
        void openLaneInItsWindow(laneId);
      }}
      data-testid={menu ? "lane-open-window" : "session-open-window"}
    >
      {menu ? <MenuIcon name="box-arrow-out" /> : <Icon name="box-arrow-out" />}
      {menu && words}
    </button>
  );
}

/** The lane's More menu entry that brings it back from its window: there only while the lane is in it. */
export function ReturnLaneAction({ laneId, done }: { laneId: string; done: () => void }) {
  const away = useLaneAway(laneId);
  if (!away) return null;
  return (
    <button
      type="button"
      role="menuitem"
      className="row-mi"
      onClick={() => {
        done();
        void returnLaneToMain();
      }}
      data-testid="lane-return"
    >
      <MenuIcon name="arrow-left" />
      {t("second.returnHere")}
    </button>
  );
}
