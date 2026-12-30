// Online sellers overview hub inside Library (item U12): urgent dispute alert banner,
// three tinted summary cards (Money received, Dispute cases, Parcels to watch), and section
// tabs so owners can scan all three seller tools at a glance or focus on one at a time.
// Enforces owner-only visibility, makes zero network requests, and excludes Thailand Post until S7.

import { Banner, Button } from "@manut/ui-kit";
import { useRef, type KeyboardEvent } from "react";
import { formatMoney, formatSignedMoney } from "../../../../packages/seller-payout/src/index";
import { formatBangkokDateTime, MARKETPLACE_NAME } from "../disputes/deadlines";
import type { DisputeCase } from "../disputes/types";
import { t, type Key } from "../i18n";
import { Avatar } from "../ui";
import { Icon } from "../ui/icons";
import { formatBasisPointsPercent, summarizeDisputesForHub } from "./marketplaceCompare";
import type { MoneyHubSummary } from "./MoneyReceivedSection";
import type { ParcelsHubSummary } from "./ParcelsAttentionSection";
import "./sellersU12.css";

export type SellersTab = "all" | "money" | "disputes" | "parcels";

export interface DisputesHubSnapshot {
  readonly workspace: string;
  readonly status: "loading" | "error" | "ready";
  readonly cases: readonly DisputeCase[];
}

export interface SellersOverviewProps {
  /** Only workspace owners see seller summary figures; helpers and signed-out views render nothing here. */
  readonly owner: boolean;
  readonly activeTab: SellersTab;
  readonly nowMs: number;
  readonly money: MoneyHubSummary | null;
  readonly parcels: ParcelsHubSummary | null;
  readonly disputes: DisputesHubSnapshot | null;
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
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  if (!owner) return null;

  const disputeSummary =
    disputes && disputes.status === "ready" ? summarizeDisputesForHub(disputes.cases, nowMs) : null;
  const urgent = disputeSummary?.urgentCase ?? null;

  const onTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextIndex = (index + 1) % TABS.length;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextIndex = (index - 1 + TABS.length) % TABS.length;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = TABS.length - 1;
    }
    if (nextIndex < 0) return;
    e.preventDefault();
    onSelectTab(TABS[nextIndex]);
    tabRefs.current[nextIndex]?.focus();
  };

  const moneyValueText =
    !money || money.status === "loading"
      ? t("libui.sellers.card.loading")
      : money.status === "error"
        ? t("libui.sellers.card.unavailable")
        : money.status === "empty"
          ? t("libui.sellers.card.moneyEmpty")
          : money.status === "no_verified"
            ? t("libui.sellers.card.moneyNoVerified")
            : formatSignedMoney(money.paidOutSatang, { always: true });

  const disputesValueText =
    !disputes || disputes.status === "loading"
      ? t("libui.sellers.card.loading")
      : disputes.status === "error"
        ? t("libui.sellers.card.unavailable")
        : t("libui.sellers.card.disputesCount", { count: disputeSummary?.openCount ?? 0 });

  const parcelsValueText =
    !parcels || parcels.status === "loading"
      ? t("libui.sellers.card.loading")
      : parcels.status === "error"
        ? t("libui.sellers.card.unavailable")
        : parcels.status === "empty"
          ? t("libui.sellers.card.parcelsEmpty")
          : t("libui.sellers.card.parcelsCount", { count: parcels.attentionCount });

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
          {TABS.map((tab, idx) => (
            <button
              key={tab}
              id={`sellers-tab-${tab}`}
              ref={(el) => {
                tabRefs.current[idx] = el;
              }}
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              aria-controls="sellers-tabpanel"
              tabIndex={activeTab === tab ? 0 : -1}
              className={`sellers-tab${activeTab === tab ? " on" : ""}`}
              onClick={() => onSelectTab(tab)}
              onKeyDown={(e) => onTabKeyDown(e, idx)}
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
          {t(urgent.overdue ? "libui.sellers.urgentOverdueBanner" : "libui.sellers.urgentBanner", {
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
            {moneyValueText}
          </span>
          {money && money.status === "ready" && (
            <>
              <span className="sellers-card-meta">
                {t("libui.sellers.card.moneyOrders", { orders: money.verifiedOrders })}
              </span>
              {money.feeRateBasisPoints !== null && (
                <span className="sellers-card-meta">
                  {t("libui.sellers.card.moneyFeeRate", {
                    rate: formatBasisPointsPercent(money.feeRateBasisPoints, 2),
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
            {disputesValueText}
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
            {parcelsValueText}
          </span>
          {parcels && parcels.status === "ready" && parcels.isStale && (
            <span className="sellers-card-meta">{t("libui.sellers.card.parcelsStale")}</span>
          )}
        </button>
      </div>
    </section>
  );
}
