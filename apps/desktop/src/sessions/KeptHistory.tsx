import { t } from "../i18n";

/** Only explicit presses may replace an adopted process whose turn cannot be reconstructed. While the shell reconnects to the
 *  terminal helper (item 267) there is nothing to press yet: the replay that follows makes the lane live again by itself, and if it
 *  cannot, the row comes back here with Stop and Resume. */
export function KeptHistory({ stop, resume, reconnecting }: { stop(): void; resume(): void; reconnecting?: boolean }) {
  if (reconnecting) {
    return <div className="ss-ended" role="status" data-testid="session-reconnecting">
      <span className="ss-ended-t">{t("resume.reconnecting")}</span>
    </div>;
  }
  return <div className="ss-ended" role="status" data-testid="session-history-missing">
    <span className="ss-ended-t">{t("resume.historyMissing")}</span>
    <button type="button" className="ss-restart" onClick={stop} data-testid="session-kept-stop">{t("ss.stop")}</button>
    <button type="button" className="ss-restart" onClick={resume} data-testid="session-kept-resume">{t("resume.resume")}</button>
  </div>;
}
