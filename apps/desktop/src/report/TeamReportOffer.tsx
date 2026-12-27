// Non-blocking inline offer in Chat after a job fails, the person corrects an answer, or Manut cannot do a request
// (item 402). Respects "Ask me each time" / "Never", <= 3 offers/session, and 24-hour per-problem cooldown.
import { useEffect, useRef } from "react";
import { t } from "../i18n";
import type { ChatItem } from "../state/types";
import {
  APP_VERSION,
  detectChatReportOffer,
  dismissWaitingReportOffer,
  offerTeamReport,
  openTeamReportCard,
  setTeamReportPreference,
  useTeamReports,
} from "./teamReportStore";
import "./teamReport.css";

export function TeamReportOffer({
  chatKey,
  items,
  running,
  model,
}: {
  chatKey: string;
  items: readonly ChatItem[] | undefined;
  running: boolean;
  model: string | null;
}) {
  const snap = useTeamReports();
  const seenItemId = useRef<string | null>(null);

  useEffect(() => {
    if (running) return;
    if (snap.unsupportedVersion || snap.local.preference === "never") return;
    const detected = detectChatReportOffer(items, { appVersion: APP_VERSION, model });
    if (!detected) return;
    if (seenItemId.current === `${chatKey}:${detected.itemId}`) return;
    seenItemId.current = `${chatKey}:${detected.itemId}`;
    offerTeamReport({
      trigger: detected.trigger,
      problemKey: detected.problemKey,
      chatKey,
      draft: detected.draft,
    });
  }, [chatKey, items, running, model, snap.unsupportedVersion, snap.local.preference]);

  const offer = snap.waitingOffer;
  if (!offer || offer.chatKey !== chatKey || snap.local.preference === "never" || snap.unsupportedVersion) {
    return null;
  }

  return (
    <div className="trp-offer" role="region" aria-label={t("trp.offer.title")} data-testid="team-report-offer">
      <div className="trp-offer-text">
        <strong>{t("trp.offer.title")}</strong>
        <span>{t("trp.offer.body")}</span>
      </div>
      <div className="trp-offer-acts">
        <button
          type="button"
          className="st-btn dark"
          onClick={() => openTeamReportCard(offer.draft)}
          data-testid="team-report-offer-open"
        >
          {t("trp.offer.open")}
        </button>
        <button
          type="button"
          className="st-btn"
          onClick={dismissWaitingReportOffer}
          data-testid="team-report-offer-dismiss"
        >
          {t("trp.offer.dismiss")}
        </button>
        <button
          type="button"
          className="st-btn"
          onClick={() => setTeamReportPreference("never")}
          data-testid="team-report-offer-never"
        >
          {t("trp.offer.never")}
        </button>
      </div>
    </div>
  );
}
