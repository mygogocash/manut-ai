// Own-key usage warning and stop card above the chat composer (item 395).
// Offers a higher cap for today, choosing another saved connection (never automatic), or waiting, plus the provider's
// limit page (S10). Kept in its own folder with a one-line hook in Chat.tsx.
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
  providerName,
  setAiChoice,
  type ConnectionView,
  type OwnKeyHost,
} from "../../runtime/ownKey";
import { satangText } from "../../pages/job";
import { clearKeyLimitNotice, useKeyLimitNotice } from "./keyLimitState";

/** Extra cap granted for today only when the person chooses "Raise cap for today" (50 baht / 5,000 satang). */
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
      <div className="st-note" role="status" data-testid="key-limit-warn-banner" style={{ margin: "6px 12px" }}>
        <span>{t("bai.lim.warnBanner", { provider: name })} </span>
        <span>{t("bai.lim.honest")} </span>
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

  const raiseToday = async () => {
    if (!host.ownKeyBumpToday) return;
    setBusy(true);
    setStatus(null);
    try {
      await host.ownKeyBumpToday(notice.provider, BUMP_TODAY_SATANG, BUMP_TODAY_MESSAGES);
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
      className="st-note"
      role="alert"
      data-testid="key-limit-stop-card"
      data-reason={notice.reason}
      style={{ margin: "6px 12px", padding: "10px 12px", border: "1px solid var(--border, #ccc)", borderRadius: 8 }}
    >
      <div style={{ fontWeight: 600 }}>{headline}</div>
      <div style={{ marginTop: 4 }}>{t("bai.lim.honest")}</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
        {notice.reason === "cap_reached" && host.ownKeyBumpToday && (
          <button
            type="button"
            className="st-btn"
            disabled={busy}
            onClick={() => void raiseToday()}
            data-testid="key-limit-raise-today"
          >
            {t("bai.lim.raiseToday", { amount: satangText(BUMP_TODAY_SATANG) })}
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
        <div role="status" data-testid="key-limit-stop-status" style={{ marginTop: 6 }}>
          {status}
        </div>
      )}
    </div>
  );
}
