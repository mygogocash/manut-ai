// Reviewable five-row menu price verification against original source rows (UX D02, #1159).
//
// Displays item name, previous price, proposed price, delta, source row, and explicit status (`unchanged`,
// `changed`, `unresolved`) formatted strictly from integer satang via `@manut/format`. Opening a source row
// and returning restores keyboard focus and scroll position to the exact originating row. Review alone never
// mutates live prices or publishes a menu.
import { Button, Tag } from "@manut/ui-kit";
import { useEffect, useMemo, useRef, useState } from "react";
import { t, type Key } from "../i18n";
import {
  evaluateMenuPriceChecks,
  formatBahtOrDash,
  formatDeltaOrDash,
  resolveSourceInspection,
  toggleRowVerified,
  type MenuPriceCheckRow,
  type MenuPriceReviewState,
  type MenuPriceStatus,
} from "./menuPriceCheck";
import "./menuPriceReview.css";

export interface MenuPriceReviewProps {
  state: MenuPriceReviewState;
  authorized: boolean;
  onVerifiedChange?: (verifiedIds: Set<string>) => void;
}

function statusTone(status: MenuPriceStatus): "idle" | "wait" | "bad" {
  if (status === "changed") return "wait";
  if (status === "unresolved") return "bad";
  return "idle";
}

export function MenuPriceReview({ state, authorized, onVerifiedChange }: MenuPriceReviewProps) {
  const [localVerified, setLocalVerified] = useState<ReadonlySet<string>>(() => new Set(state.verifiedIds));
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const sourceBtnRefs = useRef(new Map<string, HTMLElement>());
  const returnBtnRef = useRef<HTMLDivElement>(null);

  // Sync local verification state whenever upstream state resets (e.g. source version bump or shop change).
  useEffect(() => {
    setLocalVerified(new Set(state.verifiedIds));
  }, [state.shopId, state.currentSourceVersion, state.verifiedIds]);

  const effectiveVerified = onVerifiedChange ? state.verifiedIds : localVerified;

  const { rows, summary } = useMemo(
    () =>
      evaluateMenuPriceChecks({
        sourceVersion: state.currentSourceVersion,
        sourceRows: state.sourceRows,
        proposedRows: state.proposedRows,
        verifiedIds: effectiveVerified,
        authorized,
        priorSourceVersion: state.priorSourceVersion,
      }),
    [state.currentSourceVersion, state.sourceRows, state.proposedRows, state.priorSourceVersion, effectiveVerified, authorized],
  );

  const inspectingRow: MenuPriceCheckRow | null = inspectingId ? (rows.find((r) => r.id === inspectingId) ?? null) : null;
  const inspection = inspectingRow ? resolveSourceInspection(inspectingRow, state, authorized) : null;

  // Move focus to the source drawer's Return button when opened for keyboard users.
  useEffect(() => {
    if (!inspectingId) return;
    returnBtnRef.current?.querySelector<HTMLButtonElement>('[data-testid="mpr-return-row"]')?.focus();
  }, [inspectingId]);

  const returnToRow = (rowId: string) => {
    setInspectingId(null);
    const target = sourceBtnRefs.current.get(rowId);
    const btn = target?.querySelector<HTMLButtonElement>('[data-testid="mpr-open-source"]') ?? target;
    if (btn) {
      btn.scrollIntoView?.({ block: "nearest" });
      btn.focus();
    }
  };

  const handleToggleVerify = (rowId: string) => {
    const res = toggleRowVerified(rows, effectiveVerified, rowId, authorized);
    if (!res.ok) return;
    if (onVerifiedChange) onVerifiedChange(res.verifiedIds);
    else setLocalVerified(res.verifiedIds);
  };

  return (
    <section
      className="mpr-panel"
      aria-label={t("made.mpr.panel")}
      data-testid="menu-price-review"
      data-source-version={summary.sourceVersion}
    >
      <div className="mpr-head">
        <h4 className="mpr-title">{t("made.mpr.heading")}</h4>
        <Tag tone="idle" testId="mpr-source-ver">
          {t("made.mpr.sourceVer", { v: summary.sourceVersion })}
        </Tag>
      </div>

      <div className="mpr-summary" data-testid="mpr-summary">
        <span data-testid="mpr-counts">
          {t("made.mpr.counts", {
            total: summary.totalRows,
            unchanged: summary.unchangedCount,
            changed: summary.changedCount,
            unresolved: summary.unresolvedCount,
          })}
        </span>
        <span className="mpr-summary-muted" data-testid="mpr-totals">
          {t("made.mpr.totals", {
            prev: formatBahtOrDash(summary.previousTotalSatang),
            prop: formatBahtOrDash(summary.proposedTotalSatang),
            delta: formatDeltaOrDash(summary.netDeltaSatang),
          })}
        </span>
      </div>

      <p className="mpr-boundary" data-testid="mpr-boundary">
        {t("made.mpr.boundary")}
      </p>

      {inspectingRow && inspection && (
        <div
          ref={returnBtnRef}
          className="mpr-drawer"
          role="region"
          aria-label={t("made.mpr.drawerTitle", { item: inspectingRow.itemName })}
          data-testid="mpr-source-drawer"
          data-row-id={inspectingRow.id}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            returnToRow(inspectingRow.id);
          }}
        >
          <div className="mpr-drawer-head">
            <strong className="mpr-title">{t("made.mpr.drawerTitle", { item: inspectingRow.itemName })}</strong>
            <Button kind="secondary" onClick={() => returnToRow(inspectingRow.id)} testId="mpr-return-row">
              {t("made.mpr.returnRow")}
            </Button>
          </div>

          {inspection.invalidated && (
            <p className="mpr-drawer-warn" role="status" data-testid="mpr-evidence-invalidated">
              {t("made.mpr.invalidated", { v: summary.sourceVersion })}
            </p>
          )}

          {inspection.allowed ? (
            <>
              <p className="mpr-drawer-note" data-testid="mpr-source-value">
                {t("made.mpr.drawerValue", {
                  price: formatBahtOrDash(inspection.sourceRow.priceSatang),
                  line: inspection.sourceRow.lineNumber,
                  v: inspection.sourceRow.sourceVersion,
                })}
              </p>
              <p className="mpr-reason" data-testid="mpr-source-raw">
                {inspection.sourceRow.rawLabel}
              </p>
              {inspection.priorRow && state.priorSourceVersion !== null && (
                <div className="mpr-prior" data-testid="mpr-prior-source">
                  {t("made.mpr.priorReadable", {
                    v: state.priorSourceVersion,
                    label: inspection.priorRow.rawLabel,
                  })}
                </div>
              )}
            </>
          ) : inspection.reason === "restricted" ? (
            <p className="mpr-drawer-warn" data-testid="mpr-source-restricted">
              {t("made.mpr.drawerRestricted")}
            </p>
          ) : (
            <p className="mpr-drawer-warn" data-testid="mpr-source-missing">
              {t("made.mpr.drawerMissing")}
            </p>
          )}
        </div>
      )}

      <ol className="mpr-list" data-testid="mpr-list">
        {rows.map((row) => {
          const sourceText = !authorized
            ? t("made.mpr.restrictedSource")
            : row.sourceLineNumber !== null
              ? t("made.mpr.rowNum", { n: row.sourceLineNumber })
              : t("made.mpr.missingSource");
          const unresolvedText = row.unresolvedReason
            ? t(`made.mpr.unresolved.${row.unresolvedReason}` as Key)
            : null;
          return (
            <li
              key={row.id}
              ref={(el) => {
                if (el) sourceBtnRefs.current.set(row.id, el);
                else sourceBtnRefs.current.delete(row.id);
              }}
              className="mpr-row"
              data-testid="mpr-row"
              data-row-id={row.id}
              data-status={row.status}
              data-order={row.orderIndex}
              data-invalidated={row.evidenceInvalidated ? "1" : "0"}
            >
              <div className="mpr-row-top">
                <span className="mpr-name" data-testid="mpr-item-name">
                  {row.itemName}
                </span>
                <Tag tone={statusTone(row.status)} testId="mpr-status-tag">
                  {t(`made.mpr.status.${row.status}` as Key)}
                </Tag>
              </div>

              <div className="mpr-prices">
                <span className="mpr-cell">
                  <span className="mpr-cell-label">{t("made.mpr.col.prev")}</span>
                  <span className="mpr-cell-val" data-testid="mpr-prev-price">
                    {formatBahtOrDash(row.previousSatang)}
                  </span>
                </span>
                <span className="mpr-cell">
                  <span className="mpr-cell-label">{t("made.mpr.col.prop")}</span>
                  <span className="mpr-cell-val" data-testid="mpr-prop-price">
                    {formatBahtOrDash(row.proposedSatang)}
                  </span>
                </span>
                <span className="mpr-cell">
                  <span className="mpr-cell-label">{t("made.mpr.col.delta")}</span>
                  <span className="mpr-cell-val" data-testid="mpr-delta-price">
                    {formatDeltaOrDash(row.deltaSatang)}
                  </span>
                </span>
                <span className="mpr-cell">
                  <span className="mpr-cell-label">{t("made.mpr.col.source")}</span>
                  <span className="mpr-cell-val" data-testid="mpr-source-cell">
                    {sourceText}
                  </span>
                </span>
              </div>

              <p className="mpr-reason" data-testid="mpr-reason">
                {unresolvedText ? `${row.reason} ${unresolvedText}` : row.reason}
              </p>

              <div className="mpr-acts">
                <Button kind="quiet" onClick={() => setInspectingId(row.id)} testId="mpr-open-source">
                  {t("made.mpr.openSource")}
                </Button>
                <Button
                  kind={row.verifiedByOwner ? "primary" : "secondary"}
                  disabled={!row.canMarkVerified}
                  aria-pressed={row.verifiedByOwner}
                  onClick={() => handleToggleVerify(row.id)}
                  testId="mpr-verify-btn"
                >
                  {row.verifiedByOwner ? t("made.mpr.checked") : t("made.mpr.markChecked")}
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
