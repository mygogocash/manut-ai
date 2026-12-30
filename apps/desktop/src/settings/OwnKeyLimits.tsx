// Per-key usage and spending limit controls drawn inside Settings › Manut's AI (item 395).
// Separate ledger from Manut AI's free allowance (never summed). Always shows "Counts only what Manut used."
import { useEffect, useState } from "react";
import type { ProviderSpec } from "@manut/model-catalog";
import { t } from "../i18n";
import { Modes } from "../ui/Modes";
import { satangText } from "../pages/job";
import {
  DEFAULT_PAID_DAILY_CAP_SATANG,
  isExplicitFreeTier,
  MAX_CAP_SATANG,
  MAX_DAILY_MESSAGES,
  type ConnectionLimit,
  type ConnectionUsageView,
  type ProviderLimitState,
} from "../runtime/ownKey";

export interface OwnKeyLimitsProps {
  spec: ProviderSpec;
  usage: ConnectionUsageView | null;
  usageError?: boolean;
  busy: boolean;
  onSaveLimit: (limit: ConnectionLimit) => void;
  onOpenLimitPage?: () => void;
}

type LimitMode = ConnectionLimit["mode"];

function parseOptionalWholeNumber(raw: string): number | undefined | null {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n < 0) return null;
  return n;
}

function providerLimitSummary(
  spec: ProviderSpec,
  state: ProviderLimitState,
  explicitFree: boolean,
  defaultCapSatang: number,
): string {
  if (state.kind === "unread") return t("bai.lim.providerUnread", { provider: spec.name });
  if (explicitFree) {
    if (state.kind === "known" && state.freeDailyLimit !== null && state.freeDailyRemaining !== null) {
      return t("bai.lim.providerFreeRemaining", {
        provider: spec.name,
        remaining: String(state.freeDailyRemaining),
        limit: String(state.freeDailyLimit),
      });
    }
    return t("bai.lim.providerFreeNone", { provider: spec.name });
  }
  if (state.kind === "unsupported") {
    return t("bai.lim.providerNone", { provider: spec.name, cap: satangText(defaultCapSatang) });
  }
  if (!state.hasProviderCap) {
    return t("bai.lim.providerNoCap", { provider: spec.name, cap: satangText(defaultCapSatang) });
  }
  if (state.remainingSatang !== null && state.limitSatang !== null) {
    return t("bai.lim.providerRemainingOf", {
      provider: spec.name,
      remaining: satangText(state.remainingSatang),
      limit: satangText(state.limitSatang),
    });
  }
  if (state.remainingSatang !== null) {
    return t("bai.lim.providerBalance", { provider: spec.name, remaining: satangText(state.remainingSatang) });
  }
  return t("bai.lim.providerUnread", { provider: spec.name });
}

export function OwnKeyLimits({ spec, usage, usageError = false, busy, onSaveLimit, onOpenLimitPage }: OwnKeyLimitsProps) {
  const currentLimit: ConnectionLimit = usage?.limit ?? { mode: "follow_key" };
  const [mode, setMode] = useState<LimitMode>(currentLimit.mode);
  const [dailySatang, setDailySatang] = useState<string>(
    currentLimit.dailySatang !== undefined ? String(currentLimit.dailySatang) : "",
  );
  const [monthlySatang, setMonthlySatang] = useState<string>(
    currentLimit.monthlySatang !== undefined ? String(currentLimit.monthlySatang) : "",
  );
  const [dailyMessages, setDailyMessages] = useState<string>(
    currentLimit.dailyMessages !== undefined ? String(currentLimit.dailyMessages) : "",
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMode(currentLimit.mode);
    setDailySatang(currentLimit.dailySatang !== undefined ? String(currentLimit.dailySatang) : "");
    setMonthlySatang(currentLimit.monthlySatang !== undefined ? String(currentLimit.monthlySatang) : "");
    setDailyMessages(currentLimit.dailyMessages !== undefined ? String(currentLimit.dailyMessages) : "");
    setError(null);
  }, [
    currentLimit.mode,
    currentLimit.dailySatang,
    currentLimit.monthlySatang,
    currentLimit.dailyMessages,
  ]);

  const x = spec.id;
  const freeTier = isExplicitFreeTier(usage);
  const modeOptions: { value: LimitMode; label: string }[] = [
    { value: "follow_key", label: t("bai.lim.followKey") },
    { value: "custom", label: t("bai.lim.custom") },
    { value: "unlimited", label: t("bai.lim.unlimited") },
  ];

  const handleModeChange = (next: string) => {
    const nextMode = next as LimitMode;
    setMode(nextMode);
    setError(null);
    if (nextMode !== "custom") {
      onSaveLimit({ mode: nextMode });
    }
  };

  const handleSaveCustom = () => {
    setError(null);
    if (freeTier) {
      const msgs = parseOptionalWholeNumber(dailyMessages);
      if (msgs === null || msgs === undefined || msgs <= 0 || msgs > MAX_DAILY_MESSAGES) {
        setError(t("bai.lim.invalid"));
        return;
      }
      onSaveLimit({ mode: "custom", dailyMessages: msgs });
      return;
    }
    const day = parseOptionalWholeNumber(dailySatang);
    const month = parseOptionalWholeNumber(monthlySatang);
    if (
      day === null ||
      month === null ||
      (day === undefined && month === undefined) ||
      (day !== undefined && day > MAX_CAP_SATANG) ||
      (month !== undefined && month > MAX_CAP_SATANG)
    ) {
      setError(t("bai.lim.invalid"));
      return;
    }
    onSaveLimit({
      mode: "custom",
      ...(day !== undefined ? { dailySatang: day } : {}),
      ...(month !== undefined ? { monthlySatang: month } : {}),
    });
  };

  const defaultCapSatang = usage?.defaultDailyCapSatang ?? DEFAULT_PAID_DAILY_CAP_SATANG;

  return (
    <div className="st-note" data-testid={`bai-limits-${x}`} style={{ marginTop: 6 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <span data-testid={`bai-usage-${x}`}>
          {usage
            ? freeTier
              ? t("bai.lim.usageMessages", { count: String(usage.dayMessages) })
              : t("bai.lim.usageSpend", {
                  today: satangText(usage.daySpentSatang),
                  month: satangText(usage.monthSpentSatang),
                })
            : usageError
              ? t("bai.lim.providerUnread", { provider: spec.name })
              : t("bai.lim.usageNone")}
        </span>
        {usage?.atLimit && (
          <span className="st-tag" data-testid={`bai-limit-at-${x}`}>
            {t("bai.lim.atCap")}
          </span>
        )}
        {!usage?.atLimit && usage?.nearLimit && (
          <span className="st-tag" data-testid={`bai-limit-warn-${x}`}>
            {t("bai.lim.nearCap")}
          </span>
        )}
      </div>
      <div data-testid={`bai-limit-honest-${x}`} style={{ marginTop: 2 }}>
        {t("bai.lim.honest")}
      </div>
      {usage && (
        <div data-testid={`bai-provider-limit-${x}`} style={{ marginTop: 2 }}>
          {providerLimitSummary(spec, usage.providerLimit, freeTier, defaultCapSatang)}
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
        <Modes
          label={t("bai.lim.modeLabel", { provider: spec.name })}
          value={mode}
          onChange={handleModeChange}
          options={modeOptions}
          testId={`bai-limit-mode-${x}`}
        />
        {spec.limitPage && onOpenLimitPage && (
          <button
            type="button"
            className="st-btn"
            onClick={onOpenLimitPage}
            data-testid={`bai-limit-page-${x}`}
          >
            {t("bai.lim.setAtProvider", { provider: spec.name })}
          </button>
        )}
      </div>
      {mode === "custom" && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
          {freeTier ? (
            <input
              type="text"
              inputMode="numeric"
              className="dev-in"
              value={dailyMessages}
              placeholder={t("bai.lim.dailyMessages")}
              aria-label={t("bai.lim.dailyMessages")}
              onChange={(e) => setDailyMessages(e.target.value)}
              data-testid={`bai-limit-msgs-${x}`}
            />
          ) : (
            <>
              <input
                type="text"
                inputMode="numeric"
                className="dev-in"
                value={dailySatang}
                placeholder={t("bai.lim.dailySatang")}
                aria-label={t("bai.lim.dailySatang")}
                onChange={(e) => setDailySatang(e.target.value)}
                data-testid={`bai-limit-day-${x}`}
              />
              <input
                type="text"
                inputMode="numeric"
                className="dev-in"
                value={monthlySatang}
                placeholder={t("bai.lim.monthlySatang")}
                aria-label={t("bai.lim.monthlySatang")}
                onChange={(e) => setMonthlySatang(e.target.value)}
                data-testid={`bai-limit-month-${x}`}
              />
            </>
          )}
          <button
            type="button"
            className="st-btn"
            disabled={busy}
            onClick={handleSaveCustom}
            data-testid={`bai-limit-save-${x}`}
          >
            {t("bai.lim.saveCap")}
          </button>
          {error && (
            <span role="status" data-testid={`bai-limit-err-${x}`}>
              {error}
            </span>
          )}
        </div>
      )}
      <div style={{ marginTop: 4 }}>{t("bai.lim.brakeNote")}</div>
    </div>
  );
}
