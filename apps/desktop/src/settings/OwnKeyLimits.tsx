// Per-key usage and spending limit controls drawn inside Settings › Manut's AI (items 395, U11).
// Separate ledger from Manut AI's service spend (never summed). Always shows "Counts only what Manut used."
// Custom caps are entered in baht with up to two decimals and converted to whole integer satang via BigInt
// string arithmetic — never through floating point.
import { useEffect, useState } from "react";
import type { ProviderSpec } from "@manut/model-catalog";
import { Tag } from "@manut/ui-kit";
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
import "./keysU11.css";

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

/** Parses a baht string with up to two decimals (e.g. "50", "50.00", "15.5", "1,000.25", "฿50.00")
 *  into exact whole integer satang using BigInt digit arithmetic — never floating-point multiplication.
 *  Returns `undefined` for an empty field, or `null` for any invalid or out-of-range value. */
export function parseBahtToSatang(raw: string): number | undefined | null {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const stripped = trimmed.startsWith("฿") ? trimmed.slice(1).trim() : trimmed;
  if (!stripped) return null;
  const plainMatch = /^(\d+)(?:\.(\d{1,2}))?$/.exec(stripped);
  const groupedMatch = /^(\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/.exec(stripped);
  const match = plainMatch ?? groupedMatch;
  if (!match) return null;
  const wholeDigits = match[1].replaceAll(",", "");
  const fracDigits = (match[2] ?? "").padEnd(2, "0");
  const total = BigInt(wholeDigits) * 100n + BigInt(fracDigits);
  if (total < 0n || total > BigInt(MAX_CAP_SATANG)) return null;
  return Number(total);
}

/** Formats exact whole satang as a baht input string with two decimals using integer division (zero floats). */
export function formatSatangAsBahtInput(satang: number): string {
  if (!Number.isSafeInteger(satang) || satang < 0) return "";
  const whole = BigInt(satang) / 100n;
  const frac = BigInt(satang) % 100n;
  return `${whole.toString()}.${frac.toString().padStart(2, "0")}`;
}

/** Static percentage width (0..100 integer) for a usage progress bar using integer math. */
export function usageBarPercent(spentSatang: number, capSatang: number): number {
  if (!Number.isSafeInteger(spentSatang) || spentSatang <= 0) return 0;
  if (!Number.isSafeInteger(capSatang) || capSatang <= 0) return 100;
  const pct = Number((BigInt(spentSatang) * 100n) / BigInt(capSatang));
  return Math.max(0, Math.min(100, pct));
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
  const [dailyBaht, setDailyBaht] = useState<string>(
    currentLimit.dailySatang !== undefined ? formatSatangAsBahtInput(currentLimit.dailySatang) : "",
  );
  const [monthlyBaht, setMonthlyBaht] = useState<string>(
    currentLimit.monthlySatang !== undefined ? formatSatangAsBahtInput(currentLimit.monthlySatang) : "",
  );
  const [dailyMessages, setDailyMessages] = useState<string>(
    currentLimit.dailyMessages !== undefined ? String(currentLimit.dailyMessages) : "",
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMode(currentLimit.mode);
    setDailyBaht(currentLimit.dailySatang !== undefined ? formatSatangAsBahtInput(currentLimit.dailySatang) : "");
    setMonthlyBaht(currentLimit.monthlySatang !== undefined ? formatSatangAsBahtInput(currentLimit.monthlySatang) : "");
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
    const day = parseBahtToSatang(dailyBaht);
    const month = parseBahtToSatang(monthlyBaht);
    if (day === null || month === null || (day === undefined && month === undefined)) {
      setError(t("bai.lim.invalidBaht"));
      return;
    }
    onSaveLimit({
      mode: "custom",
      ...(day !== undefined ? { dailySatang: day } : {}),
      ...(month !== undefined ? { monthlySatang: month } : {}),
    });
  };

  const defaultCapSatang = usage?.defaultDailyCapSatang ?? DEFAULT_PAID_DAILY_CAP_SATANG;
  const dailyCapSatang = !freeTier ? (usage?.effectiveDailyCapSatang ?? null) : null;
  const barTone = usage?.atLimit ? "bad" : usage?.nearLimit ? "wait" : "ok";
  const safeDaySpentSatang =
    usage && Number.isSafeInteger(usage.daySpentSatang) && usage.daySpentSatang >= 0
      ? usage.daySpentSatang
      : 0;
  const safeMonthSpentSatang =
    usage && Number.isSafeInteger(usage.monthSpentSatang) && usage.monthSpentSatang >= 0
      ? usage.monthSpentSatang
      : 0;
  const safeDayMessages =
    usage && Number.isSafeInteger(usage.dayMessages) && usage.dayMessages >= 0
      ? usage.dayMessages
      : 0;
  const activeDailyCapSatang =
    !usageError && usage !== null && dailyCapSatang !== null && dailyCapSatang > 0
      ? dailyCapSatang
      : null;
  const clampedNowSatang =
    activeDailyCapSatang !== null ? Math.min(safeDaySpentSatang, activeDailyCapSatang) : 0;
  const capProgressText =
    activeDailyCapSatang !== null
      ? t("bai.lim.capProgress", {
          spent: satangText(safeDaySpentSatang),
          cap: satangText(activeDailyCapSatang),
        })
      : "";

  return (
    <div className="st-note u11-limits" data-testid={`bai-limits-${x}`}>
      <div className="u11-split">
        <span className="u11-num" data-testid={`bai-usage-${x}`}>
          {usageError
            ? t("bai.lim.providerUnread", { provider: spec.name })
            : usage
              ? freeTier
                ? t("bai.lim.usageMessages", { count: String(safeDayMessages) })
                : t("bai.lim.usageSpend", {
                    today: satangText(safeDaySpentSatang),
                    month: satangText(safeMonthSpentSatang),
                  })
              : t("bai.lim.usageNone")}
        </span>
        {!usageError && usage?.atLimit && (
          <Tag tone="bad" testId={`bai-limit-at-${x}`}>
            {t("bai.lim.atCap")}
          </Tag>
        )}
        {!usageError && !usage?.atLimit && usage?.nearLimit && (
          <Tag tone="wait" testId={`bai-limit-warn-${x}`}>
            {t("bai.lim.nearCap")}
          </Tag>
        )}
      </div>

      {activeDailyCapSatang !== null && (
        <div className="u11-bar-wrap" data-testid={`bai-limit-bar-wrap-${x}`}>
          <div className="u11-bar-meta">
            <span id={`bai-limit-bar-label-${x}`}>{capProgressText}</span>
          </div>
          <div
            className="u11-bar"
            data-tone={barTone}
            data-testid={`bai-limit-bar-${x}`}
            role="progressbar"
            aria-labelledby={`bai-limit-bar-label-${x}`}
            aria-valuemin={0}
            aria-valuemax={activeDailyCapSatang}
            aria-valuenow={clampedNowSatang}
            aria-valuetext={capProgressText}
          >
            <i style={{ width: `${usageBarPercent(safeDaySpentSatang, activeDailyCapSatang)}%` }} />
          </div>
        </div>
      )}

      <div data-testid={`bai-limit-honest-${x}`}>
        {t("bai.lim.honest")}
      </div>

      {!usageError && usage && (
        <div data-testid={`bai-provider-limit-${x}`}>
          {providerLimitSummary(spec, usage.providerLimit, freeTier, defaultCapSatang)}
        </div>
      )}

      <div className="u11-actions">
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
        <div className="u11-cap-fields">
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
                inputMode="decimal"
                className="dev-in"
                value={dailyBaht}
                placeholder={t("bai.lim.dailyBaht")}
                aria-label={t("bai.lim.dailyBaht")}
                onChange={(e) => setDailyBaht(e.target.value)}
                data-testid={`bai-limit-day-${x}`}
              />
              <input
                type="text"
                inputMode="decimal"
                className="dev-in"
                value={monthlyBaht}
                placeholder={t("bai.lim.monthlyBaht")}
                aria-label={t("bai.lim.monthlyBaht")}
                onChange={(e) => setMonthlyBaht(e.target.value)}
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
            <span className="u11-cap-err" role="alert" data-testid={`bai-limit-err-${x}`}>
              {error}
            </span>
          )}
        </div>
      )}

      <div>{t("bai.lim.brakeNote")}</div>
    </div>
  );
}
