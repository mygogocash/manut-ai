import { useRef, useState } from "react";
import { REPORT_AREAS, REPORT_FORMAT_VERSION, REPORT_STUCK_AT, REPORT_TYPES } from "@manut/report-rules";
import { ApiError, useApi, type AdminReportCounts, type AdminReportItem, type AdminReportsPage } from "../api";
import { formatStamp } from "../format";
import { useLoad } from "./useLoad";
import { errorText, isAuthError, reportsWords } from "./words";

const REPORTS_PAGE_SIZE = 50;

type OlderReports = { items: AdminReportItem[]; nextCursor: string | null };

/// Read-only list of anonymous problem reports (`GET /v1/admin/reports`, item 402).
/// Every reported text is rendered strictly as plain React text nodes (never HTML or markdown) and never triggers
/// any model, coding agent, or external issue tracker.
export function ReportsView({ onForget }: { onForget: () => void }) {
  const api = useApi();
  const first = useLoad(() => api.listReports({ limit: REPORTS_PAGE_SIZE }), "reports");
  const [older, setOlder] = useState<OlderReports | null>(null);
  const [olderBusy, setOlderBusy] = useState(false);
  const [olderError, setOlderError] = useState<unknown>(null);
  const reading = useRef(0);

  function startOver() {
    reading.current += 1;
    setOlder(null);
    setOlderBusy(false);
    setOlderError(null);
  }

  const unsupported = first.data ? hasUnsupportedReportVersion(first.data) : false;
  const loadError = first.error ?? (unsupported ? new ApiError(409, "unsupported_version") : null);
  const validFirst = unsupported ? null : first.data;

  const items = [...(validFirst?.items ?? []), ...(older?.items ?? [])];
  const nextCursor = older ? older.nextCursor : (validFirst?.nextCursor ?? null);
  const counts = validFirst?.counts ?? null;

  async function showOlder() {
    if (!nextCursor || olderBusy) return;
    const at = reading.current;
    setOlderBusy(true);
    setOlderError(null);
    try {
      const page = await api.listReports({ before: nextCursor, limit: REPORTS_PAGE_SIZE });
      if (reading.current !== at) return;
      if (hasUnsupportedReportVersion(page)) {
        setOlderError(new ApiError(409, "unsupported_version"));
        return;
      }
      setOlder((current) => ({
        items: [...(current?.items ?? []), ...page.items],
        nextCursor: page.nextCursor,
      }));
    } catch (error) {
      if (reading.current === at) setOlderError(error);
    } finally {
      if (reading.current === at) setOlderBusy(false);
    }
  }

  const now = Date.now();

  return (
    <>
      <div className="top">
        <h1>{reportsWords.title}</h1>
        <div className="acts">
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              startOver();
              first.reload();
            }}
          >
            {reportsWords.refresh}
          </button>
        </div>
      </div>

      {loadError ? (
        <div style={{ padding: "16px 16px 0" }}>
          <div className="banner err" role="alert">
            <span className="grow">{reportsErrorText(loadError)}</span>
            {isAuthError(loadError) ? (
              <button type="button" className="btn" style={{ color: "var(--ink)" }} onClick={onForget}>
                {reportsWords.anotherKey}
              </button>
            ) : (
              <button
                type="button"
                className="btn"
                style={{ color: "var(--ink)" }}
                onClick={() => {
                  startOver();
                  first.reload();
                }}
              >
                {reportsWords.tryAgain}
              </button>
            )}
          </div>
        </div>
      ) : null}

      <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 14, maxWidth: 920 }}>
        <p className="hint" style={{ margin: 0 }}>
          {reportsWords.intro}
        </p>
        <div className="banner warn" role="note">
          <span className="grow">{reportsWords.untrustedNotice}</span>
        </div>

        {!validFirst && !loadError ? (
          <div className="skel" style={{ height: 140 }} aria-label={reportsWords.loading} />
        ) : counts ? (
          <>
            <CountsSummary counts={counts} />
            {items.length === 0 ? (
              <p className="hint" style={{ margin: 0 }}>
                {counts.total === 0 ? reportsWords.empty : reportsWords.emptyTextsOnly}
              </p>
            ) : (
              <ul
                aria-label={reportsWords.listLabel}
                style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 12 }}
              >
                {items.map((item) => (
                  <ReportRow key={item.id} item={item} now={now} />
                ))}
              </ul>
            )}
          </>
        ) : null}

        {olderError ? (
          <div className="banner err" role="alert">
            <span className="grow">{reportsErrorText(olderError)}</span>
          </div>
        ) : null}

        {nextCursor && (
          <div>
            <button
              type="button"
              className="btn"
              disabled={olderBusy}
              aria-busy={olderBusy ? true : undefined}
              onClick={() => void showOlder()}
            >
              {olderBusy ? reportsWords.loadingOlder : reportsWords.older}
            </button>
          </div>
        )}
      </div>
    </>
  );
}

function hasUnsupportedReportVersion(page: AdminReportsPage): boolean {
  if (page.version > REPORT_FORMAT_VERSION) return true;
  if (page.counts.version > REPORT_FORMAT_VERSION) return true;
  return page.items.some((item) => item.version > REPORT_FORMAT_VERSION);
}

function reportsErrorText(error: unknown): string {
  if (error instanceof ApiError && error.code === "unsupported_version") return reportsWords.unsupportedVersion;
  return errorText(error);
}

function CountsSummary({ counts }: { counts: AdminReportCounts }) {
  const nonZeroTypes = REPORT_TYPES.filter((id) => (counts.byType[id] ?? 0) > 0);
  const nonZeroAreas = REPORT_AREAS.filter((id) => (counts.byArea[id] ?? 0) > 0);
  const nonZeroStuck = REPORT_STUCK_AT.filter((id) => (counts.byStuckAt[id] ?? 0) > 0);

  return (
    <section className="box" aria-label={reportsWords.countsHeading} style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        <strong>{reportsWords.countsHeading}</strong>
        <span className="tag">
          {reportsWords.totalLabel}: {counts.total}
        </span>
      </div>
      {nonZeroTypes.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          <span className="mut" style={{ fontSize: 12.5 }}>{reportsWords.byTypeHeading}:</span>
          {nonZeroTypes.map((id) => (
            <span key={id} className="tag">
              {reportsWords.typeLabels[id]} ({counts.byType[id]})
            </span>
          ))}
        </div>
      )}
      {nonZeroAreas.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          <span className="mut" style={{ fontSize: 12.5 }}>{reportsWords.byAreaHeading}:</span>
          {nonZeroAreas.map((id) => (
            <span key={id} className="tag">
              {reportsWords.areaLabels[id]} ({counts.byArea[id]})
            </span>
          ))}
        </div>
      )}
      {nonZeroStuck.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          <span className="mut" style={{ fontSize: 12.5 }}>{reportsWords.byStuckAtHeading}:</span>
          {nonZeroStuck.map((id) => (
            <span key={id} className="tag">
              {reportsWords.stuckAtLabels[id]} ({counts.byStuckAt[id]})
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

function ReportRow({ item, now }: { item: AdminReportItem; now: number }) {
  return (
    <li className="box" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
        <span className="tag">{reportsWords.typeLabels[item.type]}</span>
        <span className="tag">{reportsWords.areaLabels[item.area]}</span>
        <span className="tag">{reportsWords.stuckAtLabels[item.stuckAt]}</span>
        <span className="mut" style={{ fontSize: 12.5, marginLeft: "auto" }}>
          {formatStamp(item.receivedAt, now)}
        </span>
      </div>
      <div className="mut" style={{ display: "flex", flexWrap: "wrap", gap: 12, fontSize: 12.5 }}>
        <span>
          {reportsWords.appVersionLabel}: <code>{item.appVersion}</code>
        </span>
        {item.errorCode && (
          <span>
            {reportsWords.errorCodeLabel}: <code>{item.errorCode}</code>
          </span>
        )}
        {item.model && (
          <span>
            {reportsWords.modelLabel}: <code>{item.model}</code>
          </span>
        )}
      </div>
      <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "110px 1fr", gap: "6px 10px", fontSize: 13.5 }}>
        <dt className="mut">{reportsWords.expectedLabel}</dt>
        <dd style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{item.expected || reportsWords.none}</dd>
        <dt className="mut">{reportsWords.happenedLabel}</dt>
        <dd style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{item.happened || reportsWords.none}</dd>
        <dt className="mut">{reportsWords.workaroundLabel}</dt>
        <dd style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{item.workaround || reportsWords.none}</dd>
      </dl>
    </li>
  );
}
