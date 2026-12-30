// Online sellers overview hub inside Library (item U12): urgent dispute alert banner,
// three tinted summary cards (Money received, Dispute cases, Parcels to watch), and section
// tabs so owners can scan all three seller tools at a glance or focus on one at a time.
// Enforces owner-only visibility, makes zero network requests, and excludes Thailand Post until S7.

import { Banner, Button } from "@manut/ui-kit";
import { formatMoney, formatSignedMoney } from "../../../../packages/seller-payout/src/index";
import { formatBangkokDateTime, MARKETPLACE_NAME } from "../disputes/deadlines";
import type { DisputeCase } from "../disputes/types";
import { t, type Key } from "../i18n";
import { Avatar } from "../ui";
import { Icon } from "../ui/icons";
import { summarizeDisputesForHub } from "./marketplaceCompare";
import type { MoneyHubSummary } from "./MoneyReceivedSection";
import type { ParcelsHubSummary } from "./ParcelsAttentionSection";
import "./sellersU12.css";

export type SellersTab = "all" | "money" | "disputes" | "parcels";

export interface SellersOverviewProps {
  /** Only workspace owners see seller summary figures; helpers and signed-out views render nothing here. */
  readonly owner: boolean;
  readonly activeTab: SellersTab;
  readonly nowMs: number;
  readonly money: MoneyHubSummary | null;
  readonly parcels: ParcelsHubSummary | null;
  readonly disputes: readonly DisputeCase[] | null;
  readonly onSelectTab: (tab: SellersTab) => void;
  readonly onOpenUrgentCase: (caseId: string) => void;
}

const TABS: readonly SellersTab[] = ["all", "money", "disputes", "parcels"];

export function SellersOverview({
  owner,
  activeTab,
  nowMs,
  money,
  parcels,
  disputes,
  onSelectTab,
  onOpenUrgentCase,
}: SellersOverviewProps) {
  if (!owner) return null;

  const disputeSummary = disputes ? summarizeDisputesForHub(disputes, nowMs) : null;
  const urgent = disputeSummary?.urgentCase ?? null;

  return (
    <section
      className="sellers-hub"
      aria-labelledby="sellers-hub-h"
      data-testid="sellers-hub"
    >
      <div className="sellers-hub-head">
        <div>
          <h2 id="sellers-hub-h" className="sellers-hub-title">
            {t("libui.sellers.heading")}
          </h2>
          <p className="sellers-hub-sub">{t("libui.sellers.subtitle")}</p>
        </div>
        <div
          className="sellers-tabs"
          role="tablist"
          aria-label={t("libui.sellers.tabsLabel")}
          data-testid="sellers-tabs"
        >
          {TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              className={`sellers-tab${activeTab === tab ? " on" : ""}`}
              onClick={() => onSelectTab(tab)}
              data-testid={`sellers-tab-${tab}`}
            >
              {t(`libui.sellers.tab.${tab}` as Key)}
            </button>
          ))}
        </div>
      </div>

      {urgent && (
        <Banner
          tone="warn"
          testId="sellers-urgent-banner"
          action={
            <Button
              kind="primary"
              onClick={() => onOpenUrgentCase(urgent.id)}
              testId="sellers-urgent-open"
            >
              {t("libui.sellers.openCase")}
            </Button>
          }
        >
          {t("libui.sellers.urgentBanner", {
            marketplace: MARKETPLACE_NAME[urgent.marketplace],
            order: urgent.orderNumber,
            deadline: formatBangkokDateTime(urgent.deadlineMs),
          })}
        </Banner>
      )}

      <div className="sellers-grid-3" data-testid="sellers-cards">
        <button
          type="button"
          className="sellers-card tone-money"
          onClick={() => onSelectTab("money")}
          data-testid="sellers-card-money"
        >
          <span className="sellers-card-top">
            <Avatar bot="ton" size={40} />
            <Icon name="chevron-right" size={18} />
          </span>
          <span className="sellers-card-label">{t("libui.sellers.card.money")}</span>
          <span className="sellers-card-val" data-testid="sellers-card-money-val">
            {money && money.hasFiles
              ? formatSignedMoney(money.paidOutSatang, { always: true })
              : t("libui.sellers.card.moneyEmpty")}
          </span>
          {money && money.hasFiles && (
            <>
              <span className="sellers-card-meta">
                {t("libui.sellers.card.moneyOrders", { orders: money.verifiedOrders })}
              </span>
              {money.feeRateBasisPoints !== null && (
                <span className="sellers-card-meta">
                  {t("libui.sellers.card.moneyFeeRate", {
                    rate: (money.feeRateBasisPoints / 100).toFixed(1),
                  })}
                </span>
              )}
            </>
          )}
        </button>

        <button
          type="button"
          className="sellers-card tone-disputes"
          onClick={() => onSelectTab("disputes")}
          data-testid="sellers-card-disputes"
        >
          <span className="sellers-card-top">
            <Avatar bot="nam" size={40} />
            <Icon name="chevron-right" size={18} />
          </span>
          <span className="sellers-card-label">{t("libui.sellers.card.disputes")}</span>
          <span className="sellers-card-val" data-testid="sellers-card-disputes-val">
            {t("libui.sellers.card.disputesCount", { count: disputeSummary?.openCount ?? 0 })}
          </span>
          {disputeSummary && disputeSummary.urgentCount > 0 && (
            <span className="sellers-card-meta">
              {t("libui.sellers.card.disputesUrgent", { urgent: disputeSummary.urgentCount })}
            </span>
          )}
          {disputeSummary && disputeSummary.waitingCount > 0 && (
            <span className="sellers-card-meta">
              {t("libui.sellers.card.disputesWaiting", { waiting: disputeSummary.waitingCount })}
            </span>
          )}
          {disputeSummary && disputeSummary.stakeSatang > 0 && (
            <span className="sellers-card-meta">
              {t("libui.sellers.card.disputesStake", {
                amount: formatMoney(disputeSummary.stakeSatang, { always: true }),
              })}
            </span>
          )}
        </button>

        <button
          type="button"
          className="sellers-card tone-parcels"
          onClick={() => onSelectTab("parcels")}
          data-testid="sellers-card-parcels"
        >
          <span className="sellers-card-top">
            <Icon name="cube" size={24} />
            <Icon name="chevron-right" size={18} />
          </span>
          <span className="sellers-card-label">{t("libui.sellers.card.parcels")}</span>
          <span className="sellers-card-val" data-testid="sellers-card-parcels-val">
            {parcels && parcels.hasOrderFiles
              ? t("libui.sellers.card.parcelsCount", { count: parcels.attentionCount })
              : t("libui.sellers.card.parcelsEmpty")}
          </span>
          {parcels && parcels.isStale && (
            <span className="sellers-card-meta">{t("libui.sellers.card.parcelsStale")}</span>
          )}
        </button>
      </div>
    </section>
  );
}
