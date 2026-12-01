import { t } from "../i18n";

/** Only explicit presses may replace an adopted process whose turn cannot be reconstructed. */
export function KeptHistory({ stop, resume }: { stop(): void; resume(): void }) {
  return <div className="ss-ended" role="status" data-testid="session-history-missing">
    <span className="ss-ended-t">{t("resume.historyMissing")}</span>
    <button type="button" className="ss-restart" onClick={stop} data-testid="session-kept-stop">{t("ss.stop")}</button>
    <button type="button" className="ss-restart" onClick={resume} data-testid="session-kept-resume">{t("resume.resume")}</button>
  </div>;
}
