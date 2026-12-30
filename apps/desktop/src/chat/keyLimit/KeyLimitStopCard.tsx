// Own-key usage warning and stop card above the chat composer (items 395, U11).
// Offers raising today's cap by an explicit integer satang sum, choosing another saved connection (never automatic),
// or waiting (which only closes the notice — never claiming an automatic resume), plus the provider's limit page (S10).
// Kept in its own folder with a one-line hook in Chat.tsx.
import { useEffect, useState } from "react";
import { CATALOG, type Catalog } from "@manut/model-catalog";
import { t } from "../../i18n";
import { openExternal } from "../../lib/openExternal";
import { getHost } from "../../sessions/host";
import {
  aiChoice,
  DEFAULT_PAID_DAILY_CAP_SATANG,
  keysChanged,
  limitPageOf,
  MAX_CAP_SATANG,
  providerName,
  setAiChoice,
  type ConnectionView,
  type OwnKeyHost,
} from "../../runtime/ownKey";
import { satangText } from "../../pages/job";
import { clearKeyLimitNotice, useKeyLimitNotice } from "./keyLimitState";
import "../cards/cards.css";
import "../../settings/keysU11.css";

/** Default extra cap granted for today only when no turn estimate is available (50 baht / 5,000 satang). */
export const BUMP_TODAY_SATANG = DEFAULT_PAID_DAILY_CAP_SATANG;
export const BUMP_TODAY_MESSAGES = 20;

export interface KeyLimitStopCardProps {
  chatKey: string;
  host?: OwnKeyHost;
  catalog?: Catalog;
}

export function KeyLimitStopCard({ chatKey, host = getHost(), catalog = CATALOG }: KeyLimitStopCardProps) {
  const notice = useKeyLimitNotice(chatKey);
  const [others, setOthers] = useState<ConnectionView[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    setStatus(null);
    if (!notice || notice.kind !== "stop") {
      setOthers([]);
      return;
    }
    let live = true;
    const load = async () => {
      try {
        if (host.ownKeyConnections) {
          const all = await host.ownKeyConnections();
          const currentChoice = aiChoice(catalog);
          const currentId = currentChoice.connectionId ?? notice.provider;
          if (live) setOthers(all.filter((c) => c.kept && c.id !== currentId));
          return;
        }
        const st = await host.ownKeyStatus();
        if (!live) return;
        const list: ConnectionView[] = [];
        for (const spec of catalog.providers) {
          if (spec.id !== notice.provider && st[spec.id]) {
            list.push({
              id: spec.id,
              provider: spec.id,
              label: spec.name,
              freeTier: false,
              addedAt: "",
              limit: { mode: "follow_key" },
              tryout: null,
              kept: true,
            });
          }
        }
        setOthers(list);
      } catch {
        if (live) setOthers([]);
      }
    };
    void load();
    return () => {
      live = false;
    };
  }, [notice, host, catalog]);

  if (!notice) return null;
  const name = providerName(notice.provider, catalog);
  const limitUrl = limitPageOf(notice.provider, catalog);

  if (notice.kind === "warn") {
    return (
      <div className="u11-warn-banner" role="status" data-testid="key-limit-warn-banner">
        <div>
          <span>{t("bai.lim.warnBanner", { provider: name })} </span>
          <span>{t("bai.lim.honest")}</span>
        </div>
        <button
          type="button"
          className="st-btn"
          onClick={() => clearKeyLimitNotice(chatKey)}
          data-testid="key-limit-warn-dismiss"
        >
          {t("bai.lim.wait")}
        </button>
      </div>
    );
  }

  const headline =
    notice.reason === "cap_reached"
      ? t("bai.lim.stopCap", { provider: name })
      : notice.reason === "rate_brake"
        ? t("bai.lim.stopBrake", { provider: name })
        : t("bai.lim.stopNoCredit", { provider: name });

  const bumpSatang =
    notice.estimatedRemainingSatang !== undefined &&
    Number.isSafeInteger(notice.estimatedRemainingSatang) &&
    notice.estimatedRemainingSatang > 0 &&
    notice.estimatedRemainingSatang <= MAX_CAP_SATANG
      ? notice.estimatedRemainingSatang
      : BUMP_TODAY_SATANG;

  const raiseToday = async () => {
    if (!host.ownKeyBumpToday) return;
    setBusy(true);
    setStatus(null);
    try {
      await host.ownKeyBumpToday(notice.provider, bumpSatang, BUMP_TODAY_MESSAGES);
      clearKeyLimitNotice(chatKey);
      keysChanged();
    } catch {
      setStatus(t("bai.lim.bumpFailed"));
    } finally {
      setBusy(false);
    }
  };

  const pickConnection = (conn: ConnectionView) => {
    // Switching to another company happens ONLY when the person explicitly chooses it here (S9).
    setAiChoice({
      runtime: "own",
      provider: conn.provider,
      ...(conn.id !== conn.provider ? { connectionId: conn.id } : {}),
    });
    clearKeyLimitNotice(chatKey);
  };

  return (
    <div
      className="card u11-guard-card"
      role="alert"
      data-testid="key-limit-stop-card"
      data-reason={notice.reason}
    >
      <div className="card-title">{headline}</div>
      <dl className="u11-guard-facts">
        <div className="u11-guard-fact">
          <dt>{t("bai.lim.factCount")}</dt>
          <dd>{t("bai.lim.honest")}</dd>
        </div>
        {notice.reason === "cap_reached" && (
          <div className="u11-guard-fact" data-testid="key-limit-reset-note">
            <dt>{t("bai.lim.factStopped")}</dt>
            <dd>{t("bai.lim.resetNote")}</dd>
          </div>
        )}
      </dl>
      <div className="u11-guard-acts">
        {notice.reason === "cap_reached" && host.ownKeyBumpToday && (
          <button
            type="button"
            className="st-btn"
            disabled={busy}
            onClick={() => void raiseToday()}
            data-testid="key-limit-raise-today"
          >
            {t("bai.lim.raiseToday", { amount: satangText(bumpSatang) })}
          </button>
        )}
        {others.map((conn) => (
          <button
            key={conn.id}
            type="button"
            className="st-btn"
            disabled={busy}
            onClick={() => pickConnection(conn)}
            data-testid={`key-limit-switch-${conn.id}`}
          >
            {t("bai.lim.useOther", { label: conn.label })}
          </button>
        ))}
        {limitUrl && (
          <button
            type="button"
            className="st-btn"
            onClick={() => void openExternal(limitUrl)}
            data-testid="key-limit-provider-page"
          >
            {t("bai.lim.setAtProvider", { provider: name })}
          </button>
        )}
        <button
          type="button"
          className="st-btn"
          disabled={busy}
          onClick={() => clearKeyLimitNotice(chatKey)}
          data-testid="key-limit-wait"
        >
          {t("bai.lim.wait")}
        </button>
      </div>
      {status && (
        <div className="u11-panel u11-panel-bad" role="status" data-testid="key-limit-stop-status">
          {status}
        </div>
      )}
    </div>
  );
}
