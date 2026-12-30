// Settings › General section for reports to the Manut team (item 402):
// - Hidden completely unless Connected AND `/v1/health` reports `reports: "on"` so unread wording stays off while server is off.
// - Preference ("Ask me each time" default, or "Never") with clear hints.
// - Button to compose a report now (disabled when "Never").
// - Every report sent from this computer showing ONLY when it was sent, its categories, and its exact sent words
//   (no fake server statuses since reports carry no account/computer id), with explicit local-only delete controls
//   and inline error reporting if a delete fails to persist.
import { useEffect, useState } from "react";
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
  ensureTeamReportsAvailability,
  openTeamReportCard,
  reportApiOrigin,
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
  const origin = reportApiOrigin();
  const [deleteError, setDeleteError] = useState(false);

  useEffect(() => {
    if (!origin) return;
    void ensureTeamReportsAvailability();
  }, [origin]);

  // Fail closed: hide the entire Settings group unless Connected and the API's /v1/health says reports are on.
  if (!snap.available) return null;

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

  const onDeleteOne = (id: string) => {
    const ok = deleteSentReportCopy(id);
    setDeleteError(!ok);
  };

  const onDeleteAll = () => {
    const ok = deleteAllSentReportCopies();
    setDeleteError(!ok);
  };

  return (
    <>
      <div className="st-gh">{t("trp.group")}</div>
      <div className="st-grp" data-testid="set-team-reports">
        <SavedRow title={t("trp.askTitle")} hint={t("trp.askHint")}>
          <div className="trp-pref-wrap">
            <Modes
              label={t("trp.askTitle")}
              value={pref}
              disabled={snap.unsupportedVersion}
              options={[
                { value: "ask", label: t("trp.pref.ask") },
                { value: "never", label: t("trp.pref.never") },
              ]}
              onChange={(value) => {
                // Empty message delegates to SavedRow's own localized failure copy instead of surfacing a raw code.
                if (!setTeamReportPreference(value as ReportPreference)) throw new Error("");
              }}
              testId="team-report-pref"
            />
            <span className="trp-pref-note" data-testid="team-report-pref-hint">
              {pref === "never" ? t("trp.pref.neverHint") : t("trp.pref.askHint")}
            </span>
          </div>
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
                onClick={onDeleteAll}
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

      {deleteError && (
        <div className="st-note trp-alert" role="alert" data-testid="team-report-delete-error">
          {t("trp.err.deleteFailed")}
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
                  onClick={() => onDeleteOne(copy.id)}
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
