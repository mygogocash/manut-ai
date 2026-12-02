import { t } from "../i18n";
import { dismissWindowNote, useWindowNote } from "./openRefusal";

/** Why a terminal stayed here when the person asked for it in its own window (item 163n, openRefusal.ts): a polite status, so a screen
 *  reader says it without taking the person away from where they are, and Dismiss. It wears the snapshot notice's look (computer/
 *  snapshot.css, which the app loads with that notice), the app's one floating note. Nothing is drawn while there is nothing to say,
 *  which is always while the second window's switch is off. */
export function WindowNote() {
  const words = useWindowNote();
  if (!words) return null;
  return (
    <div className="snap-notice window-note" role="status" data-testid="window-note">
      <span className="snap-notice-t">{words}</span>
      <button type="button" className="st-btn" onClick={dismissWindowNote} data-testid="window-note-dismiss">
        {t("second.dismiss")}
      </button>
    </div>
  );
}
