// Explain a sales total from its underlying receipts (UX D03, #1160).
//
// Shows shop, time window (default Asia/Bangkok), source coverage, text summary, and complete accessible HTML
// table BEFORE an optional pure-CSS/SVG channel breakdown chart (zero external chart dependencies, zero writes).
// Uses integer satang formatted exclusively via `@manut/format`. Opening a receipt's source and returning restores
// active filters, table scroll position, and keyboard focus to the exact originating row.
import { Banner, Button, Chip, prefersReducedMotion, Tag } from "@manut/ui-kit";
import { Component, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { t, type Key } from "../i18n";
import {
  buildSalesReportViewModel,
  clearSalesReturnTarget,
  formatSatangAlways,
  readSalesReturnTarget,
  resolveReceiptSource,
  saveSalesReturnTarget,
  type Channel,
  type ExplainedReceipt,
  type SalesChannelFilter,
  type SalesChartBar,
  type SalesReportSnapshot,
} from "./salesExplain";
import "./salesReport.css";

export interface SalesReportViewProps {
  snapshot: SalesReportSnapshot;
  onRefresh?: () => void;
  /** Test/fault-injection hook to verify that chart rendering failures leave the table and total intact. */
  simulateChartError?: boolean;
}

function statusTone(status: "complete" | "zero_sales" | "incomplete" | "failed"): "ok" | "idle" | "wait" | "bad" {
  if (status === "complete") return "ok";
  if (status === "zero_sales") return "idle";
  if (status === "incomplete") return "wait";
  return "bad";
}

const CHANNEL_FILL: Readonly<Record<Channel, string>> = {
  line: "var(--aui-info)",
  shopee: "var(--aui-warning)",
  lazada: "var(--aui-success)",
  shop: "var(--aui-muted)",
};

interface ChartBoundaryProps {
  fallbackText: string;
  children: ReactNode;
}

interface ChartBoundaryState {
  hasError: boolean;
}

/** Isolates optional visualization errors so the text summary and receipt table above stay completely usable. */
class SalesChartBoundary extends Component<ChartBoundaryProps, ChartBoundaryState> {
  override state: ChartBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ChartBoundaryState {
    return { hasError: true };
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <p className="sr-chart-fallback" role="note" data-testid="sr-chart-fallback">
          {this.props.fallbackText}
        </p>
      );
    }
    return this.props.children;
  }
}

function SalesChannelChart({
  bars,
  totalText,
  receiptCount,
  activeChannel,
  reducedMotion,
  simulateError,
}: {
  bars: readonly SalesChartBar[];
  totalText: string;
  receiptCount: number;
  activeChannel: SalesChannelFilter;
  reducedMotion: boolean;
  simulateError?: boolean;
}) {
  const titleId = useId();
  if (simulateError) {
    throw new Error("Simulated chart rendering failure");
  }
  const maxSatang = bars.reduce((max, b) => (b.totalSatang > max ? b.totalSatang : max), 0);
  const barWidthMax = 210;
  const rowHeight = 26;
  const svgHeight = bars.length * rowHeight + 8;

  return (
    <figure className="sr-chart-figure" data-testid="sr-chart" data-reduced-motion={reducedMotion ? "1" : "0"}>
      <svg
        className="sr-chart-svg"
        viewBox={`0 0 320 ${svgHeight}`}
        role="img"
        aria-labelledby={titleId}
        data-testid="sr-chart-svg"
      >
        <title id={titleId}>{t("books.chart.aria", { total: totalText, count: receiptCount })}</title>
        {bars.map((bar, idx) => {
          const y = idx * rowHeight + 6;
          // Integer bar width (0..barWidthMax) so chart geometry never relies on floating-point currency math.
          const width =
            maxSatang > 0 && bar.totalSatang > 0
              ? Math.max(4, Math.floor((bar.totalSatang * barWidthMax) / maxSatang))
              : 0;
          const active = activeChannel === "all" || activeChannel === bar.channel;
          return (
            <g key={bar.channel} opacity={active ? 1 : 0.4}>
              <rect x={0} y={y + 2} width={barWidthMax} height={14} rx={4} fill="var(--aui-subtle)" />
              {width > 0 && (
                <rect
                  x={0}
                  y={y + 2}
                  width={width}
                  height={14}
                  rx={4}
                  fill={CHANNEL_FILL[bar.channel]}
                  data-testid={`sr-chart-bar-${bar.channel}`}
                />
              )}
              <text
                x={barWidthMax + 8}
                y={y + 13}
                fill="var(--ink)"
                fontSize="12"
              >
                {bar.formattedTotal}
              </text>
            </g>
          );
        })}
      </svg>

      <ul className="sr-chart-list" data-testid="sr-chart-list">
        {bars.map((bar) => (
          <li
            key={bar.channel}
            className="sr-chart-row"
            data-testid={`sr-chart-row-${bar.channel}`}
            data-active={activeChannel === bar.channel ? "1" : "0"}
          >
            <span className="sr-chart-label">
              <span className={`sr-swatch sr-swatch-${bar.channel}`} aria-hidden="true" />
              <span>{t(`books.channel.${bar.channel}` as Key)}</span>
            </span>
            <span className="sr-chart-val">
              {t("books.chart.rowMeta", {
                amount: bar.formattedTotal,
                count: bar.count,
                pct: bar.sharePercentText,
              })}
            </span>
          </li>
        ))}
      </ul>

      <p className="sr-chart-total" data-testid="sr-chart-total">
        {t("books.chart.total", { total: totalText, count: receiptCount })}
      </p>
    </figure>
  );
}

export function SalesReportView({ snapshot, onRefresh, simulateChartError }: SalesReportViewProps) {
  const [channelFilter, setChannelFilter] = useState<SalesChannelFilter>("all");
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const [chartOpen, setChartOpen] = useState(true);
  const reducedMotion = prefersReducedMotion();

  const tableWrapRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const rowButtonRefs = useRef(new Map<string, HTMLElement>());
  const pendingRestoreRef = useRef<{ readonly receiptId: string; readonly scrollTop: number } | null>(null);

  // Reset transient filter and drawer state whenever the workspace or artifact item changes.
  useEffect(() => {
    pendingRestoreRef.current = null;
    setChannelFilter("all");
    setInspectingId(null);
    setChartOpen(true);
  }, [snapshot.shopId, snapshot.itemId]);

  const model = useMemo(
    () => buildSalesReportViewModel(snapshot, channelFilter),
    [snapshot, channelFilter],
  );
  const exp = model.explanation;

  const windowLabel =
    exp.fromDate === exp.toDate
      ? exp.fromDate
      : t("books.windowRange", { from: exp.fromDate, to: exp.toDate });

  const inspectingReceipt: ExplainedReceipt | null = inspectingId
    ? (exp.receipts.find((r) => r.id === inspectingId) ?? null)
    : null;
  const inspection = inspectingReceipt ? resolveReceiptSource(inspectingReceipt, snapshot) : null;

  // Move focus to the source drawer's Return button for keyboard and screen-reader users when opened.
  useEffect(() => {
    if (!inspectingId) return;
    drawerRef.current?.querySelector<HTMLButtonElement>('[data-testid="sr-return-receipt"]')?.focus();
  }, [inspectingId]);

  // Restore scroll position and focus onto the exact originating receipt row after returning from source view.
  useEffect(() => {
    if (inspectingId !== null || !pendingRestoreRef.current) return;
    const target = pendingRestoreRef.current;
    pendingRestoreRef.current = null;
    if (tableWrapRef.current) {
      tableWrapRef.current.scrollTop = target.scrollTop;
    }
    const hostEl = rowButtonRefs.current.get(target.receiptId);
    const btn = hostEl?.querySelector<HTMLButtonElement>('[data-testid="sr-inspect-source"]') ?? hostEl;
    if (btn) {
      btn.scrollIntoView?.({ block: "nearest" });
      btn.focus();
    }
  }, [inspectingId, channelFilter]);

  const openReceiptSource = (receipt: ExplainedReceipt) => {
    saveSalesReturnTarget({
      shopId: snapshot.shopId,
      itemId: snapshot.itemId,
      channelFilter,
      scrollTop: tableWrapRef.current?.scrollTop ?? 0,
      receiptId: receipt.id,
      chartVisible: chartOpen,
    });
    setInspectingId(receipt.id);
  };

  const returnToReceipt = (fallbackId: string) => {
    const saved = readSalesReturnTarget(snapshot.shopId, snapshot.itemId);
    const targetId = saved?.receiptId ?? fallbackId;
    const targetScroll = saved?.scrollTop ?? tableWrapRef.current?.scrollTop ?? 0;
    if (saved) {
      setChannelFilter(saved.channelFilter);
      setChartOpen(saved.chartVisible);
      clearSalesReturnTarget(snapshot.shopId, snapshot.itemId);
    }
    pendingRestoreRef.current = { receiptId: targetId, scrollTop: targetScroll };
    setInspectingId(null);
  };

  const incompleteParts: string[] = [];
  if (exp.totalSourceCount === 0) {
    incompleteParts.push(t("books.banner.noSources"));
  }
  if (exp.missingSources.length > 0) {
    incompleteParts.push(
      t("books.banner.missingSources", { names: exp.missingSources.map((s) => s.name).join(", ") }),
    );
  }
  if (exp.restrictedSources.length > 0) {
    incompleteParts.push(
      t("books.banner.restrictedSources", { names: exp.restrictedSources.map((s) => s.name).join(", ") }),
    );
  }
  if (exp.failedSources.length > 0) {
    incompleteParts.push(
      t("books.banner.failedSources", { names: exp.failedSources.map((s) => s.name).join(", ") }),
    );
  }
  if (exp.invalidRowsExcluded > 0) {
    incompleteParts.push(t("books.banner.invalidRows", { n: exp.invalidRowsExcluded }));
  }

  const summarySentence =
    exp.status === "complete" && model.formattedTotal !== null
      ? t("books.summaryComplete", {
          shop: exp.shopName,
          total: model.formattedTotal,
          count: exp.receiptCount,
          included: exp.includedSourceCount,
          sources: exp.totalSourceCount,
          window: windowLabel,
          tz: exp.timeZone,
        })
      : exp.status === "zero_sales" && model.formattedTotal !== null
        ? t("books.summaryZero", {
            shop: exp.shopName,
            total: model.formattedTotal,
            included: exp.includedSourceCount,
            sources: exp.totalSourceCount,
            window: windowLabel,
            tz: exp.timeZone,
          })
        : exp.status === "incomplete" && model.formattedTotal !== null
          ? t("books.summaryIncomplete", {
              shop: exp.shopName,
              total: model.formattedTotal,
              count: exp.receiptCount,
              included: exp.includedSourceCount,
              sources: exp.totalSourceCount,
              window: windowLabel,
              tz: exp.timeZone,
            })
          : null;

  return (
    <section
      className="sr-panel"
      aria-label={t("books.panel")}
      data-testid="sales-report"
      data-status={exp.status}
      data-shop={snapshot.shopId}
      data-timezone={exp.timeZone}
      data-reduced-motion={reducedMotion ? "1" : "0"}
    >
      <div className="sr-head">
        <div className="sr-head-left">
          <p className="sr-title">{t("books.heading")}</p>
          <Tag tone={statusTone(exp.status)} testId="sr-status-tag">
            {t(`books.status.${exp.status}` as Key)}
          </Tag>
          {snapshot.offline && exp.status !== "failed" && (
            <Tag tone="wait" testId="sr-offline-tag">
              {t("books.offlineTag")}
            </Tag>
          )}
        </div>
        {onRefresh && (
          <Button kind="quiet" onClick={onRefresh} testId="sr-refresh">
            {t("books.refresh")}
          </Button>
        )}
      </div>

      <p className="sr-meta" data-testid="sr-meta">
        {t("books.meta", {
          shop: exp.shopName,
          window: windowLabel,
          tz: exp.timeZone,
          included: exp.includedSourceCount,
          total: exp.totalSourceCount,
        })}
      </p>

      {/* Distinct state banners: retrieval failure NEVER displays ฿0.00. */}
      {exp.status === "failed" && (
        <Banner
          tone="bad"
          testId="sr-failed-banner"
          action={
            onRefresh ? (
              <Button kind="secondary" onClick={onRefresh} testId="sr-retry">
                {t("books.retry")}
              </Button>
            ) : undefined
          }
        >
          {t("books.banner.failed")}
        </Banner>
      )}

      {snapshot.refreshFailed && exp.status !== "failed" && (
        <Banner
          tone="warn"
          testId="sr-refresh-failed-banner"
          action={
            onRefresh ? (
              <Button kind="quiet" onClick={onRefresh} testId="sr-retry">
                {t("books.retry")}
              </Button>
            ) : undefined
          }
        >
          {t("books.banner.refreshFailed")}
        </Banner>
      )}

      {!snapshot.authorized && exp.status !== "failed" && (
        <Banner tone="warn" testId="sr-restricted-banner">
          {t("books.banner.restricted")}
        </Banner>
      )}

      {exp.status === "incomplete" && incompleteParts.length > 0 && (
        <Banner tone="warn" testId="sr-incomplete-banner">
          {t("books.banner.incomplete", { details: incompleteParts.join("; ") })}
        </Banner>
      )}

      {exp.duplicates.length > 0 && exp.status !== "failed" && (
        <Banner tone="info" testId="sr-duplicates-banner">
          {t("books.banner.duplicates", {
            n: exp.duplicateOccurrencesIgnored,
            ids: exp.duplicates.map((d) => d.id).join(", "),
          })}
        </Banner>
      )}

      {exp.status === "zero_sales" && (
        <Banner tone="info" testId="sr-zero-banner">
          {t("books.banner.zero", { sources: exp.totalSourceCount })}
        </Banner>
      )}

      {/* 1. Text summary BEFORE table and optional chart (omitted on retrieval failure so ฿0.00 never appears). */}
      {exp.status !== "failed" && model.formattedTotal !== null && (
        <div className="sr-summary" data-testid="sr-summary">
          <p className="sr-total" data-testid="sr-total">
            {model.formattedTotal}
          </p>
          {summarySentence && (
            <p className="sr-summary-text" data-testid="sr-summary-text">
              {summarySentence}
            </p>
          )}
          <p className="sr-boundary" data-testid="sr-boundary">
            {t("books.boundary")}
          </p>
        </div>
      )}

      {/* Source inspection drawer for one receipt; Escape or Return restores filter, scroll, and exact row focus. */}
      {inspectingReceipt && inspection && (
        <div
          ref={drawerRef}
          className="sr-drawer"
          role="region"
          aria-label={t("books.drawer.title", { id: inspectingReceipt.id })}
          data-testid="sr-source-drawer"
          data-receipt-id={inspectingReceipt.id}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            returnToReceipt(inspectingReceipt.id);
          }}
        >
          <div className="sr-drawer-head">
            <strong className="sr-title">{t("books.drawer.title", { id: inspectingReceipt.id })}</strong>
            <Button
              kind="secondary"
              onClick={() => returnToReceipt(inspectingReceipt.id)}
              testId="sr-return-receipt"
            >
              {t("books.drawer.return")}
            </Button>
          </div>
          {inspection.allowed ? (
            <>
              <p className="sr-drawer-line" data-testid="sr-drawer-amount">
                {t("books.drawer.amount", {
                  amount: formatSatangAlways(inspection.receipt.amountSatang) ?? "",
                  channel: t(`books.channel.${inspection.receipt.channel}` as Key),
                  source: inspection.source.name,
                })}
              </p>
              <p className="sr-drawer-muted" data-testid="sr-drawer-time">
                {t("books.drawer.time", {
                  local: `${inspection.receipt.day} ${inspection.receipt.clock}`,
                  tz: exp.timeZone,
                  utc: inspection.utcIso,
                })}
              </p>
              {inspection.duplicateCount > 1 && (
                <p className="sr-drawer-warn" data-testid="sr-drawer-duplicate">
                  {t("books.drawer.duplicate", { n: inspection.duplicateCount })}
                </p>
              )}
              <p className="sr-drawer-line" data-testid="sr-drawer-excerpt">
                {t("books.drawer.excerpt", { text: inspection.maskedExcerpt })}
              </p>
            </>
          ) : inspection.reason === "restricted" ? (
            <p className="sr-drawer-warn" data-testid="sr-drawer-restricted">
              {t("books.drawer.restricted")}
            </p>
          ) : (
            <p className="sr-drawer-warn" data-testid="sr-drawer-missing">
              {t("books.drawer.missing")}
            </p>
          )}
        </div>
      )}

      {/* 2. Channel filters and accessible HTML table BEFORE optional visualization. */}
      {exp.status !== "failed" && exp.receiptCount > 0 && (
        <>
          <div className="sr-filters" role="group" aria-label={t("books.filterLabel")} data-testid="sr-filters">
            <Chip
              on={channelFilter === "all"}
              onClick={() => setChannelFilter("all")}
              testId="sr-filter-all"
              data-channel="all"
            >
              {t("books.filter.all", { n: exp.receiptCount })}
            </Chip>
            {exp.byChannel.map((ch) => (
              <Chip
                key={ch.channel}
                on={channelFilter === ch.channel}
                onClick={() => setChannelFilter(ch.channel)}
                testId={`sr-filter-${ch.channel}`}
                data-channel={ch.channel}
              >
                {t("books.filter.channel", {
                  channel: t(`books.channel.${ch.channel}` as Key),
                  n: ch.count,
                })}
              </Chip>
            ))}
          </div>

          {model.filteredReceipts.length === 0 ? (
            <div className="sr-empty-filter" data-testid="sr-empty-filter">
              <span>{t("books.table.emptyFilter")}</span>
              <Button kind="quiet" onClick={() => setChannelFilter("all")} testId="sr-filter-reset">
                {t("books.table.showAll")}
              </Button>
            </div>
          ) : (
            <div ref={tableWrapRef} className="sr-table-wrap" data-testid="sr-table-wrap">
              <table className="sr-table" data-testid="sr-table">
                <caption className="sr-caption">
                  {t("books.table.caption", {
                    shop: exp.shopName,
                    window: windowLabel,
                    tz: exp.timeZone,
                    total: model.formattedTotal ?? "",
                  })}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{t("books.table.col.receipt")}</th>
                    <th scope="col" className="sr-num">
                      {t("books.table.col.amount")}
                    </th>
                    <th scope="col">{t("books.table.col.time", { tz: exp.timeZone })}</th>
                    <th scope="col">{t("books.table.col.channel")}</th>
                    <th scope="col">{t("books.table.col.source")}</th>
                    <th scope="col">{t("books.table.col.action")}</th>
                  </tr>
                </thead>
                <tbody>
                  {model.filteredReceipts.map((row) => (
                    <tr
                      key={row.id}
                      data-testid="sr-row"
                      data-receipt-id={row.id}
                      data-channel={row.channel}
                      data-satang={row.amountSatang}
                    >
                      <td className="sr-id">
                        <span>{row.id}</span>
                        {row.occurrences > 1 && (
                          <span className="sr-dup-note" data-testid="sr-row-dup">
                            {t("books.table.dupBadge", { n: row.occurrences })}
                          </span>
                        )}
                      </td>
                      <td className="sr-num" data-testid="sr-row-amount">
                        {formatSatangAlways(row.amountSatang) ?? ""}
                      </td>
                      <td>{`${row.day} ${row.clock}`}</td>
                      <td>{t(`books.channel.${row.channel}` as Key)}</td>
                      <td>{row.sourceName}</td>
                      <td
                        ref={(el) => {
                          if (el) rowButtonRefs.current.set(row.id, el);
                          else rowButtonRefs.current.delete(row.id);
                        }}
                      >
                        <Button
                          kind="quiet"
                          onClick={() => openReceiptSource(row)}
                          aria-label={t("books.table.inspectNamed", { id: row.id })}
                          testId="sr-inspect-source"
                        >
                          {t("books.table.inspect")}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">
                      {channelFilter === "all"
                        ? t("books.table.totalLabel", { count: exp.receiptCount })
                        : t("books.table.filteredTotalLabel", {
                            shown: model.filteredReceipts.length,
                            count: exp.receiptCount,
                            windowTotal: model.formattedTotal ?? "",
                          })}
                    </th>
                    <td className="sr-num" data-testid="sr-table-total">
                      {model.formattedFilteredTotal ?? ""}
                    </td>
                    <td colSpan={4} />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {/* 3. Optional pure-CSS/SVG visualization AFTER the complete table, isolated by an error boundary. */}
          {model.formattedChartTotal !== null && (
            <div className="sr-chart-section" data-testid="sr-chart-section">
              <div className="sr-chart-head">
                <p className="sr-title">{t("books.chart.heading")}</p>
                <Button
                  kind="quiet"
                  aria-expanded={chartOpen}
                  onClick={() => setChartOpen((open) => !open)}
                  testId="sr-chart-toggle"
                >
                  {chartOpen ? t("books.chart.hide") : t("books.chart.show")}
                </Button>
              </div>
              {chartOpen && (
                <SalesChartBoundary
                  key={`${snapshot.shopId}:${snapshot.itemId}:${simulateChartError ? "err" : "ok"}`}
                  fallbackText={t("books.chart.fallback")}
                >
                  <SalesChannelChart
                    bars={model.chartBars}
                    totalText={model.formattedChartTotal}
                    receiptCount={exp.receiptCount}
                    activeChannel={channelFilter}
                    reducedMotion={reducedMotion}
                    simulateError={simulateChartError}
                  />
                </SalesChartBoundary>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
