// Read-only provider & capacity comparison strip (UX X05, #1129).
//
// Shows known availability, active & queued counts, observation source & age, and distinct states
// (`ready`, `busy`, `near_limit`, `limited`, `stale`, `signed_out`, `changed_account`, `unsupported`, `unknown`)
// using `@manut/ui-kit` controls. Inspecting readiness never starts runs, polls paid endpoints, spends quota,
// or switches providers.
import { Button, Tag, TextLink } from "@manut/ui-kit";
import { useState } from "react";
import { t, type Key } from "../i18n";
import {
  formatObservationAge,
  type CapacityComparisonReport,
  type CapacitySettingsTarget,
  type CapacityState,
} from "./capacitySignals";
import "./capacity.css";

export interface CapacityStripProps {
  report: CapacityComparisonReport;
  compact?: boolean;
  defaultOpen?: boolean;
  onOpenSettings?: (target: CapacitySettingsTarget) => void;
}

function stateTone(state: CapacityState): "ok" | "work" | "wait" | "bad" | "idle" {
  switch (state) {
    case "ready":
      return "ok";
    case "busy":
      return "work";
    case "near_limit":
    case "stale":
    case "changed_account":
      return "wait";
    case "limited":
    case "signed_out":
      return "bad";
    default:
      return "idle";
  }
}

function ageLabel(ageSeconds: number | null): string {
  const parts = formatObservationAge(ageSeconds);
  if (parts.kind === "none") return t("lane.cap.age.none");
  if (parts.kind === "just_now") return t("lane.cap.age.just_now");
  return t(`lane.cap.age.${parts.kind}` as Key, { n: parts.n });
}

export function CapacityStrip({ report, compact = false, defaultOpen = false, onOpenSettings }: CapacityStripProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className={`cap-wrap${compact ? " compact" : ""}`} data-testid="capacity-wrap">
      <div className="cap-bar" data-testid="capacity-bar">
        <div className="cap-bar-summary">
          <span data-testid="capacity-summary">
            {t("lane.cap.summary", {
              active: report.totalActive,
              queued: report.totalQueued,
              limited: report.limitedCount,
              unknown: report.unavailableOrUnknownCount,
            })}
          </span>
        </div>
        <Button
          kind="quiet"
          aria-expanded={open}
          onClick={() => setOpen((cur) => !cur)}
          testId="cap-toggle"
        >
          {open ? t("lane.cap.hide") : t("lane.cap.toggle")}
        </Button>
      </div>

      {open && (
        <section className="cap-panel" aria-label={t("lane.cap.panel")} data-testid="capacity-strip">
          <p className="cap-boundary" data-testid="cap-boundary">
            {t("lane.cap.boundary")}
          </p>

          {report.options.length === 0 ? (
            <div className="cap-row-foot" data-testid="cap-empty">
              <p className="cap-note">{t("lane.cap.empty")}</p>
              {onOpenSettings && (
                <TextLink onClick={() => onOpenSettings("providers")} testId="cap-empty-settings">
                  {t("lane.cap.link.providers")}
                </TextLink>
              )}
            </div>
          ) : (
            <ul className="cap-list" data-testid="cap-list">
              {report.options.map((opt) => (
                <li
                  key={opt.agentId}
                  className="cap-row"
                  data-testid="cap-row"
                  data-agent={opt.agentId}
                  data-state={opt.state}
                  data-limit-known={opt.limitKnown ? "1" : "0"}
                >
                  <div className="cap-row-head">
                    <span className="cap-row-name">
                      <span>{opt.label}</span>
                      {opt.accountLabel && (
                        <span className="cap-account" data-testid="cap-account">
                          {opt.accountLabel}
                        </span>
                      )}
                    </span>
                    <Tag tone={stateTone(opt.state)} testId="cap-state-tag">
                      {t(`lane.cap.state.${opt.state}` as Key)}
                    </Tag>
                  </div>

                  <div className="cap-metrics">
                    <span data-testid="cap-counts">
                      {t("lane.cap.counts", { active: opt.activeCount, queued: opt.queuedCount })}
                    </span>
                    <span data-testid="cap-usage-val">
                      {opt.limitKnown && opt.usedPercent !== null
                        ? t("lane.cap.usedPct", { pct: Math.round(opt.usedPercent) })
                        : t("lane.cap.limitUnknown")}
                    </span>
                  </div>

                  <div className="cap-source" data-testid="cap-source">
                    {`${t(`lane.cap.src.${opt.sourceKind}` as Key)} · ${ageLabel(opt.ageSeconds)}`}
                  </div>

                  <div className="cap-row-foot">
                    <p className="cap-note" data-testid="cap-note">
                      {t(`lane.cap.note.${opt.state}` as Key)}
                    </p>
                    {onOpenSettings && (
                      <TextLink
                        onClick={() => onOpenSettings(opt.settingsTarget)}
                        testId={`cap-settings-${opt.agentId}`}
                      >
                        {t(`lane.cap.link.${opt.settingsTarget}` as Key)}
                      </TextLink>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
