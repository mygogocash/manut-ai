// Hook-free advisory panel surfacing shared changed paths, renames, incomplete/unknown data,
// and a suggested inspection order across parallel lanes in one authorized repository (UX E06, #1120).
// Never blocks merges, mutates branches, reorders/removes lanes, or claims a confirmed conflict.
import { Button } from "@manut/ui-kit";
import { t, type Key } from "../i18n";
import type { InspectionOrderReason, LaneOverlapReport, UnknownOverlapReason } from "./laneOverlap";
import "./laneOverlap.css";

const ORDER_REASON_KEY: Record<InspectionOrderReason, Key> = {
  checked_smaller_surface: "lane.overlap.reason.checkedSmaller",
  smaller_overlap: "lane.overlap.reason.smallerOverlap",
  inspect_after_ready: "lane.overlap.reason.inspectAfter",
};

const UNKNOWN_REASON_KEY: Record<UnknownOverlapReason, Key> = {
  missing_paths: "lane.overlap.unknown.missing",
  incomplete_paths: "lane.overlap.unknown.incomplete",
  incomparable_base: "lane.overlap.unknown.incomparable",
};

export interface LaneOverlapPanelProps {
  report: LaneOverlapReport;
  open: boolean;
  onToggle: (open: boolean) => void;
  onOpenLane: (laneId: string) => void;
}

export function LaneOverlapPanelView({ report, open, onToggle, onOpenLane }: LaneOverlapPanelProps) {
  const hasOverlaps = report.overlaps.length > 0;
  const hasUnknown = report.unknownLanes.length > 0;
  if (!hasOverlaps && !hasUnknown) return null;

  const baseList = report.comparedBases.length > 0 ? report.comparedBases.join(", ") : "-";

  return (
    <section
      className="lane-overlap"
      aria-label={t("lane.overlap.title")}
      data-testid="lane-overlap-panel"
      data-advisory="true"
      data-proven-conflict="false"
    >
      <div className="lane-overlap-head">
        <div className="lane-overlap-meta">
          <span className="lane-overlap-title">{t("lane.overlap.title")}</span>
          <span className="lane-overlap-advisory" data-testid="lane-overlap-advisory">
            {t("lane.overlap.advisory")}
          </span>
        </div>
        <Button
          kind="quiet"
          aria-expanded={open}
          onClick={() => onToggle(!open)}
          testId="lane-overlap-toggle"
        >
          {open ? t("lane.overlap.hide") : t("lane.overlap.show")}
        </Button>
      </div>

      <p className="lane-overlap-summary" data-testid="lane-overlap-summary">
        {hasOverlaps
          ? t("lane.overlap.summary", {
              paths: report.overlaps.length,
              lanes: report.participatingLaneIds.length,
              bases: baseList,
            })
          : t("lane.overlap.summaryUnknown", { n: report.unknownLanes.length })}
        {hasOverlaps && hasUnknown ? ` · ${t("lane.overlap.summaryUnknown", { n: report.unknownLanes.length })}` : ""}
      </p>

      {open && (
        <div className="lane-overlap-body" data-testid="lane-overlap-body">
          {report.differentBases.length > 1 && (
            <p className="lane-overlap-summary" data-testid="lane-overlap-different-bases">
              {t("lane.overlap.differentBases", { bases: report.differentBases.join(", ") })}
            </p>
          )}

          {hasOverlaps && (
            <div className="lane-overlap-section" data-testid="lane-overlap-files">
              <h4 className="lane-overlap-heading">{t("lane.overlap.filesTitle")}</h4>
              <ul className="lane-overlap-list">
                {report.overlaps.map((item) => {
                  const renameHit = item.lanes.find((l) => l.renameFrom && l.renameTo);
                  return (
                    <li
                      key={`${item.base}:${item.path}`}
                      className="lane-overlap-file"
                      data-testid="lane-overlap-file"
                      data-path={item.path}
                      data-rename={item.viaRename ? "true" : "false"}
                    >
                      <span className="lane-overlap-path">{item.path}</span>
                      <span className="lane-overlap-tag">{t("lane.overlap.baseTag", { base: item.base })}</span>
                      {renameHit && renameHit.renameFrom && renameHit.renameTo && (
                        <span className="lane-overlap-rename" data-testid="lane-overlap-rename">
                          {t("lane.overlap.renameTag", { from: renameHit.renameFrom, to: renameHit.renameTo })}
                        </span>
                      )}
                      <span className="lane-overlap-lanes">
                        {item.lanes.map((hit) => (
                          <button
                            key={`${item.path}:${hit.laneId}`}
                            type="button"
                            className="lane-overlap-link"
                            aria-label={t("lane.overlap.openLane", { title: hit.title })}
                            onClick={() => onOpenLane(hit.laneId)}
                            data-testid={`lane-overlap-open-${hit.laneId}`}
                          >
                            {hit.title}
                          </button>
                        ))}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {report.suggestedOrder.length > 0 && (
            <div className="lane-overlap-section" data-testid="lane-overlap-order">
              <h4 className="lane-overlap-heading">{t("lane.overlap.orderTitle")}</h4>
              <p className="lane-overlap-summary" data-testid="lane-overlap-order-note">
                {t("lane.overlap.orderNote")}
              </p>
              <ol className="lane-overlap-order">
                {report.suggestedOrder.map((step) => (
                  <li key={step.laneId} className="lane-overlap-order-item" data-testid={`lane-overlap-step-${step.laneId}`}>
                    <button
                      type="button"
                      className="lane-overlap-link"
                      aria-label={t("lane.overlap.openLane", { title: step.title })}
                      onClick={() => onOpenLane(step.laneId)}
                    >
                      {step.title}
                    </button>
                    {step.branch && <span className="mut mono">{step.branch}</span>}
                    <span className="lane-overlap-tag">{t(ORDER_REASON_KEY[step.reason])}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {hasUnknown && (
            <div className="lane-overlap-section" data-testid="lane-overlap-unknown">
              <h4 className="lane-overlap-heading">{t("lane.overlap.unknownTitle")}</h4>
              <ul className="lane-overlap-list">
                {report.unknownLanes.map((u) => (
                  <li key={u.laneId} className="lane-overlap-unknown-row" data-testid={`lane-overlap-unknown-${u.laneId}`}>
                    <button
                      type="button"
                      className="lane-overlap-link"
                      aria-label={t("lane.overlap.openLane", { title: u.title })}
                      onClick={() => onOpenLane(u.laneId)}
                    >
                      {u.title}
                    </button>
                    <span className="lane-overlap-tag">
                      {u.reasons.map((r) => t(UNKNOWN_REASON_KEY[r])).join(" · ")}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
