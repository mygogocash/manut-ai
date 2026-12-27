// Settings › General section for reports to the Manut team (item 402):
// - Preference ("Ask me each time" default, or "Never")
// - Button to compose a report now (disabled when "Never")
// - Every report sent from this computer with per-item Delete copy and Delete all copies
import { serializeReport, type ReportPreference } from "@manut/report-rules";
import { t, type Key } from "../i18n";
import { Row } from "../settings/DevRow";
import { Modes } from "../settings/window/controls";
import { SavedRow } from "../settings/window/SavedRow";
import { useStore } from "../state/store";
import {
  APP_VERSION,
  deleteAllSentReportCopies,
  deleteSentReportCopy,
  openTeamReportCard,
  setTeamReportPreference,
  useTeamReports,
} from "./teamReportStore";
import "./teamReport.css";

function formatSentAt(ms: number): string {
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return String(ms);
  }
}

export function TeamReportsSettings() {
  const s = useStore();
  const snap = useTeamReports();
  const pref = snap.local.preference;
  const sent = snap.local.sent;
  const activeBot = s.bots.find((b) => b.name === s.selectedBot);
  const model = (activeBot && (s.chats[activeBot.name]?.model || activeBot.model)) || null;

  const countText =
    sent.length === 0
      ? t("trp.sentEmpty")
      : sent.length === 1
        ? t("trp.sentCount1")
        : t("trp.sentCount", { n: sent.length });

  return (
    <>
      <div className="st-gh">{t("trp.group")}</div>
      <div className="st-grp" data-testid="set-team-reports">
        <SavedRow title={t("trp.askTitle")} hint={t("trp.askHint")}>
          <Modes
            label={t("trp.askTitle")}
            value={pref}
            disabled={snap.unsupportedVersion}
            options={[
              { value: "ask", label: t("trp.pref.ask") },
              { value: "never", label: t("trp.pref.never") },
            ]}
            onChange={(value) => {
              if (!setTeamReportPreference(value as ReportPreference)) throw new Error("save_failed");
            }}
            testId="team-report-pref"
          />
        </SavedRow>
        <Row title={t("trp.writeRow")} hint={t("trp.writeHint")}>
          <button
            type="button"
            className="st-btn"
            disabled={pref === "never" || snap.unsupportedVersion}
            onClick={() => openTeamReportCard({ appVersion: APP_VERSION, model })}
            data-testid="team-report-write"
          >
            {t("trp.writeBtn")}
          </button>
        </Row>
        <Row title={t("trp.sentTitle")} hint={t("trp.sentHint")}>
          <span className="trp-sent-ctl">
            <span className="st-val" data-testid="team-report-sent-count">
              {countText}
            </span>
            {sent.length > 0 && (
              <button
                type="button"
                className="st-btn"
                onClick={deleteAllSentReportCopies}
                data-testid="team-report-delete-all"
              >
                {t("trp.deleteAll")}
              </button>
            )}
          </span>
        </Row>
      </div>

      {snap.unsupportedVersion && (
        <div className="st-note trp-alert" role="alert" data-testid="team-report-newer-version">
          {t("trp.newerVersion")}
        </div>
      )}

      {sent.length > 0 && (
        <ul className="trp-sent-list" aria-label={t("trp.sentTitle")} data-testid="team-report-sent-list">
          {sent.map((copy) => (
            <li key={copy.id} className="trp-sent-item" data-testid="team-report-sent-item">
              <div className="trp-sent-head">
                <span className="trp-tag">{t(`trp.type.${copy.report.type}` as Key)}</span>
                <span className="trp-tag">{t(`trp.area.${copy.report.area}` as Key)}</span>
                <span className="trp-tag">{t(`trp.stuck.${copy.report.stuckAt}` as Key)}</span>
                <span className="trp-sent-time">{formatSentAt(copy.sentAtMs)}</span>
                <button
                  type="button"
                  className="st-btn"
                  onClick={() => deleteSentReportCopy(copy.id)}
                  data-testid="team-report-delete-one"
                >
                  {t("trp.deleteOne")}
                </button>
              </div>
              <pre className="trp-wire trp-wire-sm">{serializeReport(copy.report)}</pre>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
