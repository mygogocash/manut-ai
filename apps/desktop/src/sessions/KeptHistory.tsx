import { Tag } from "@manut/ui-kit";
import { t } from "../i18n";

/** Only explicit presses may replace an adopted process whose turn cannot be reconstructed. While the shell reconnects to the
 *  terminal helper (item 267) there is nothing to press yet: the replay that follows makes the lane live again by itself, and if it
 *  cannot, the row comes back here with Stop and Resume. */
export function KeptHistory({ stop, resume, reconnecting }: { stop(): void; resume(): void; reconnecting?: boolean }) {
  if (reconnecting) {
    return (
      <div className="ss-ended" role="status" data-testid="session-reconnecting">
        <Tag tone="work" extra={{ "data-recovery": "reconnecting" }}>
          {t("resume.state.reconnecting")}
        </Tag>
        <span className="ss-ended-t">{t("resume.reconnecting")}</span>
      </div>
    );
  }
  return (
    <div className="ss-ended" role="status" data-testid="session-history-missing">
      <Tag tone="bad" extra={{ "data-history": "missing" }}>
        {t("resume.history.missing")}
      </Tag>
      <span className="ss-ended-t">{t("resume.historyMissing")}</span>
      <button type="button" className="ss-restart" onClick={stop} data-testid="session-kept-stop">
        {t("ss.stop")}
      </button>
      <button type="button" className="ss-restart" onClick={resume} data-testid="session-kept-resume">
        {t("resume.resume")}
      </button>
    </div>
  );
}

/** Whether the chat box shows a Stop for the turn the row holds. While the shell reconnects (item 267) the lane takes no input, a
 *  Stop included, so a Stop the box drew would press into nothing; it comes back with the replay, or with the row's own Stop. */
export const boxStops = (turning: boolean, reconnecting?: boolean): boolean => turning && !reconnecting;
