import { t, type Key } from "../i18n";
import { MenuIcon } from "../ui/MenuIcon";
import { getDisplay, returnLaneToMain } from "./display";
import { useDisplayState, useLaneAway, useLaneNote, type Note } from "./displayState";
import { bringLaneForward } from "./holder";

// The parts of the main window that tell and undo a lane's move to the second window (item 163g, docs/second-window.md "What a person
// gets"): the placeholder where the lane's chat and box were, the note when it came back by itself, and the Return in its More menu.
// Nothing here opens the window: that is the gate of item 163n, and no button, menu entry or key does it yet. What is drawn is text, and
// two buttons: Show its window (item 163l), which brings the window forward and moves nothing, and Return.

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
