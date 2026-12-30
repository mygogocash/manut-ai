// Report card dialog for sending a private, scrubbed problem report to the Manut team (item 402).
// Layout order: three editable text boxes first, closed-list category pickers folded cleanly underneath,
// then version/model note, honest privacy banner, and the exact read-only wire preview directly above Send.
// Holds Send until known workspace names have finished loading and surfaces any load failure with a Retry action.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  buildReportPayload,
  REPORT_AREAS,
  REPORT_MAX_TEXT_CHARS,
  REPORT_STUCK_AT,
  REPORT_TYPES,
  type ReportArea,
  type ReportStuckAt,
  type ReportType,
} from "@manut/report-rules";
import { draftGen, onDraftGen } from "../app/draftScope";
import { t, type Key } from "../i18n";
import { useCharacters } from "../runtime/characters";
import { useStore } from "../state/store";
import {
  closeTeamReportCard,
  collectKnownScrubContext,
  loadRuntimeKnownNames,
  sendActiveTeamReport,
  updateActiveTeamReportDraft,
  useTeamReports,
  type ReportSendError,
  type ReportTransport,
} from "./teamReportStore";
import "./teamReport.css";

const FOCUSABLE =
  "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex='-1'])";

export type KnownNamesLoadState = "loading" | "ready" | "failed";

function errorKey(code: ReportSendError): Key {
  switch (code) {
    case "not_connected":
      return "trp.err.notConnected";
    case "disabled":
      return "trp.err.disabled";
    case "rate_limited":
      return "trp.err.rateLimited";
    case "unconfirmed":
      return "trp.err.unconfirmed";
    case "never":
      return "trp.err.never";
    default:
      return "trp.err.failed";
  }
}

export function TeamReportCard({ transport }: { transport?: ReportTransport } = {}) {
  const s = useStore();
  const snap = useTeamReports();
  const customChars = useCharacters(s.shops.current ?? "");
  const card = snap.activeCard;

  if (!snap.available || !card) return null;

  return (
    <TeamReportDialog
      card={card}
      customCharNames={customChars.map((c) => c.name)}
      transport={transport}
    />
  );
}

function TeamReportDialog({
  card,
  customCharNames,
  transport,
}: {
  card: NonNullable<ReturnType<typeof useTeamReports>["activeCard"]>;
  customCharNames: readonly string[];
  transport?: ReportTransport;
}) {
  const s = useStore();
  const { peopleList, missionJobs, missionJob } = s;
  const currentShop = s.shops.current;
  const box = useRef<HTMLDivElement>(null);
  const sendingRef = useRef(card.sending);
  sendingRef.current = card.sending;
  const [runtimeNames, setRuntimeNames] = useState<{ people: string[]; customers: string[] }>({
    people: [],
    customers: [],
  });
  const [namesState, setNamesState] = useState<KnownNamesLoadState>("loading");
  const [reloadTick, setReloadTick] = useState(0);

  const retryNames = useCallback(() => {
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    let live = true;
    const startGen = draftGen();
    setRuntimeNames({ people: [], customers: [] });
    setNamesState("loading");
    const offSignOut = onDraftGen(() => {
      live = false;
      setRuntimeNames({ people: [], customers: [] });
      setNamesState("ready");
    });
    void loadRuntimeKnownNames({
      peopleList,
      missionJobs,
      missionJob,
    }).then((loaded) => {
      if (!live || draftGen() !== startGen) return;
      setRuntimeNames({ people: loaded.people, customers: loaded.customers });
      setNamesState(loaded.failed ? "failed" : "ready");
    });
    return () => {
      live = false;
      offSignOut();
    };
    // Re-read when the active workspace changes or the person retries so another workspace's names never leak across switches.
  }, [currentShop, peopleList, missionJobs, missionJob, reloadTick]);

  const scrubContext = useMemo(
    () =>
      collectKnownScrubContext(
        s,
        customCharNames,
        [...runtimeNames.customers, ...(card.extraCustomers ?? [])],
        runtimeNames.people,
      ),
    [s, customCharNames, card.extraCustomers, runtimeNames],
  );
  const payload = useMemo(() => buildReportPayload(card.draft, scrubContext), [card.draft, scrubContext]);

  useEffect(() => {
    const active = document.activeElement;
    const before =
      active instanceof HTMLElement && active !== document.body && active !== document.documentElement ? active : null;
    const onFocus = (e: FocusEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) {
        (box.current.querySelector<HTMLElement>(FOCUSABLE) ?? box.current).focus();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (sendingRef.current) return;
        e.preventDefault();
        e.stopPropagation();
        closeTeamReportCard();
        return;
      }
      if (e.key !== "Tab" || !box.current) return;
      const els = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!els.length) {
        e.preventDefault();
        box.current.focus();
        return;
      }
      const first = els[0];
      const last = els[els.length - 1];
      const at = document.activeElement;
      const inside = !!at && box.current.contains(at);
      if (e.shiftKey && (at === first || !inside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (at === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    const veil = box.current?.parentElement;
    const behind = [...document.body.children].filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el !== veil && !el.inert && el.tagName !== "SCRIPT",
    );
    (box.current?.querySelector<HTMLElement>(FOCUSABLE) ?? box.current)?.focus();
    for (const el of behind) el.inert = true;
    document.addEventListener("focusin", onFocus);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("keydown", onKey, true);
      for (const el of behind) el.inert = false;
      if (before?.isConnected && !before.hasAttribute("disabled")) before.focus();
      else {
        const fallback =
          document.querySelector<HTMLElement>('[data-testid="composer"]:not(:disabled)') ??
          document.querySelector<HTMLElement>("main button:not(:disabled)");
        fallback?.focus();
      }
    };
  }, []);

  // Hold Send until known workspace names have loaded cleanly so nothing leaves without automatic workspace-name checks.
  const canSend = !card.sending && !card.sent && !payload.namesTruncated && namesState === "ready";

  useEffect(() => {
    if (card.sent) {
      box.current?.querySelector<HTMLElement>('[data-testid="team-report-done"]')?.focus();
    }
  }, [card.sent]);

  const dialog = (
    <TeamReportCardView
      boxRef={box}
      card={card}
      payload={payload}
      canSend={canSend}
      namesState={namesState}
      onRetryNames={retryNames}
      onSend={() => void sendActiveTeamReport(payload.wire, payload.report, transport)}
    />
  );

  return typeof document !== "undefined" ? createPortal(dialog, document.body) : null;
}

export function TeamReportCardView({
  boxRef,
  card,
  payload,
  canSend,
  namesState = "ready",
  onRetryNames,
  onSend,
}: {
  boxRef?: React.RefObject<HTMLDivElement | null>;
  card: NonNullable<ReturnType<typeof useTeamReports>["activeCard"]>;
  payload: ReturnType<typeof buildReportPayload>;
  canSend: boolean;
  namesState?: KnownNamesLoadState;
  onRetryNames?: () => void;
  onSend: () => void;
}) {
  const metaText = payload.report.model
    ? t("trp.card.metaWithModel", { version: payload.report.appVersion, model: payload.report.model })
    : t("trp.card.metaLine", { version: payload.report.appVersion });

  return (
    <div
      className="trp-veil"
      data-testid="team-report-veil"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !card.sending) closeTeamReportCard();
      }}
    >
      <div
        ref={boxRef}
        tabIndex={-1}
        className="trp-dlg"
        role="dialog"
        aria-modal="true"
        aria-labelledby="team-report-title"
        data-testid="team-report-card"
        data-step={card.sent ? "sent" : "edit"}
      >
        <h2 id="team-report-title" className="trp-title">
          {card.sent ? t("trp.card.sentTitle") : t("trp.card.title")}
        </h2>

        {card.sent ? (
          <>
            <p className="trp-lead">{t("trp.card.sentBody")}</p>
            <div className="trp-foot">
              <button
                type="button"
                className="st-btn dark"
                onClick={closeTeamReportCard}
                data-testid="team-report-done"
              >
                {t("trp.card.done")}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="trp-lead">{t("trp.card.lead")}</p>

            {/* Plain-language boxes stand first, with closed-list category pickers folded below. */}
            <label className="trp-field">
              <span className="trp-field-head">
                <span>{t("trp.card.expected")}</span>
                <span className="trp-count">
                  {t("trp.card.chars", { n: [...(card.draft.expected ?? "")].length, max: REPORT_MAX_TEXT_CHARS })}
                </span>
              </span>
              <textarea
                className="trp-area"
                rows={2}
                maxLength={REPORT_MAX_TEXT_CHARS}
                disabled={card.sending}
                placeholder={t("trp.card.expectedPh")}
                value={card.draft.expected ?? ""}
                onChange={(e) => updateActiveTeamReportDraft({ expected: e.currentTarget.value })}
                data-testid="team-report-expected"
              />
            </label>

            <label className="trp-field">
              <span className="trp-field-head">
                <span>{t("trp.card.happened")}</span>
                <span className="trp-count">
                  {t("trp.card.chars", { n: [...(card.draft.happened ?? "")].length, max: REPORT_MAX_TEXT_CHARS })}
                </span>
              </span>
              <textarea
                className="trp-area"
                rows={2}
                maxLength={REPORT_MAX_TEXT_CHARS}
                disabled={card.sending}
                placeholder={t("trp.card.happenedPh")}
                value={card.draft.happened ?? ""}
                onChange={(e) => updateActiveTeamReportDraft({ happened: e.currentTarget.value })}
                data-testid="team-report-happened"
              />
            </label>

            <label className="trp-field">
              <span className="trp-field-head">
                <span>{t("trp.card.workaround")}</span>
                <span className="trp-count">
                  {t("trp.card.chars", { n: [...(card.draft.workaround ?? "")].length, max: REPORT_MAX_TEXT_CHARS })}
                </span>
              </span>
              <textarea
                className="trp-area"
                rows={2}
                maxLength={REPORT_MAX_TEXT_CHARS}
                disabled={card.sending}
                placeholder={t("trp.card.workaroundPh")}
                value={card.draft.workaround ?? ""}
                onChange={(e) => updateActiveTeamReportDraft({ workaround: e.currentTarget.value })}
                data-testid="team-report-workaround"
              />
            </label>

            <details className="trp-details" data-testid="team-report-details">
              <summary className="trp-details-sum" data-testid="team-report-details-toggle">
                <span className="trp-details-title">{t("trp.card.detailsSummary")}</span>
                <span className="trp-details-tags">
                  <span className="trp-tag">{t(`trp.type.${card.draft.type}` as Key)}</span>
                  <span className="trp-tag">{t(`trp.area.${card.draft.area}` as Key)}</span>
                  <span className="trp-tag">{t(`trp.stuck.${card.draft.stuckAt}` as Key)}</span>
                </span>
              </summary>
              <div className="trp-grid">
                <label className="trp-field">
                  <span>{t("trp.card.type")}</span>
                  <select
                    className="dev-in"
                    value={card.draft.type}
                    disabled={card.sending}
                    onChange={(e) => updateActiveTeamReportDraft({ type: e.currentTarget.value as ReportType })}
                    data-testid="team-report-type"
                  >
                    {REPORT_TYPES.map((id) => (
                      <option key={id} value={id}>
                        {t(`trp.type.${id}` as Key)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="trp-field">
                  <span>{t("trp.card.area")}</span>
                  <select
                    className="dev-in"
                    value={card.draft.area}
                    disabled={card.sending}
                    onChange={(e) => updateActiveTeamReportDraft({ area: e.currentTarget.value as ReportArea })}
                    data-testid="team-report-area"
                  >
                    {REPORT_AREAS.map((id) => (
                      <option key={id} value={id}>
                        {t(`trp.area.${id}` as Key)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="trp-field">
                  <span>{t("trp.card.stuckAt")}</span>
                  <select
                    className="dev-in"
                    value={card.draft.stuckAt}
                    disabled={card.sending}
                    onChange={(e) => updateActiveTeamReportDraft({ stuckAt: e.currentTarget.value as ReportStuckAt })}
                    data-testid="team-report-stuck"
                  >
                    {REPORT_STUCK_AT.map((id) => (
                      <option key={id} value={id}>
                        {t(`trp.stuck.${id}` as Key)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </details>

            <p className="trp-meta" data-testid="team-report-meta">
              {metaText}
            </p>

            <div className="trp-privacy" data-testid="team-report-privacy">
              {t("trp.card.privacyBanner")}
            </div>

            {namesState === "loading" && (
              <div className="trp-status" role="status" data-testid="team-report-names-loading">
                {t("trp.card.loadingNames")}
              </div>
            )}

            {namesState === "failed" && (
              <div className="trp-warn" role="alert" data-testid="team-report-names-failed">
                <span>{t("trp.card.namesFailed")}</span>
                {onRetryNames && (
                  <button
                    type="button"
                    className="st-btn"
                    disabled={card.sending}
                    onClick={onRetryNames}
                    data-testid="team-report-names-retry"
                  >
                    {t("trp.card.namesRetry")}
                  </button>
                )}
              </div>
            )}

            <div className="trp-preview-box">
              <div className="trp-field-head">
                <strong>{t("trp.card.preview")}</strong>
                {payload.redacted && (
                  <span className="trp-badge" data-testid="team-report-redacted">
                    {t("trp.card.redacted")}
                  </span>
                )}
              </div>
              <pre
                className="trp-wire"
                tabIndex={0}
                aria-label={t("trp.card.preview")}
                data-testid="team-report-wire"
              >
                {payload.wire}
              </pre>
              <div className="trp-note">{t("trp.card.previewNote")}</div>
            </div>

            {payload.namesTruncated && (
              <div className="trp-alert" role="alert" data-testid="team-report-truncated">
                {t("trp.card.truncated")}
              </div>
            )}

            {card.error && (
              <div className="trp-alert" role="alert" data-testid="team-report-error">
                {t(errorKey(card.error))}
              </div>
            )}

            <div className="trp-foot">
              <button
                type="button"
                className="st-btn"
                disabled={card.sending}
                onClick={closeTeamReportCard}
                data-testid="team-report-cancel"
              >
                {t("trp.card.cancel")}
              </button>
              <button
                type="button"
                className="st-btn dark"
                disabled={!canSend}
                aria-busy={card.sending || namesState === "loading" ? true : undefined}
                onClick={onSend}
                data-testid="team-report-send"
              >
                {card.sending ? t("trp.card.sending") : t("trp.card.send")}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
