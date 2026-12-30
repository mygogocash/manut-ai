// @vitest-environment jsdom
// Tests for U12 Online sellers helpers, SellersOverview owner-only boundary,
// multi-marketplace comparison, factual parcel list export, and dispute "sent_waiting" outcome.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reconcilePayouts, type ParcelListResult } from "../../../../packages/seller-payout/src/index";
import { classifyUrgency, computeDeadline, deadlineProgress, HOUR_MS, sortDisputeCases } from "../disputes/deadlines";
import { needsRetentionPrompt } from "../disputes/evidence";
import { MockDisputesHost } from "../disputes/host";
import { planCaseReminder } from "../disputes/reminders";
import type { DisputeCase } from "../disputes/types";
import { setLang } from "../i18n";
import {
  compareMarketplaces,
  formatParcelListCopy,
  summarizeDisputesForHub,
} from "./marketplaceCompare";
import { SellersOverview } from "./SellersOverview";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.UTC(2026, 11, 29, 5, 0, 0);

function makeDispute(id: string, over: Partial<DisputeCase> = {}): DisputeCase {
  return {
    version: 1,
    id,
    marketplace: "shopee",
    step: "shopee_return_decision",
    orderNumber: `ORD-${id}`,
    reason: "wrong_item",
    requestAt: null,
    noticeAt: null,
    refundAt: null,
    returnSentAt: null,
    returnArrivedAt: "2026-12-28T10:00",
    staffAskedAt: null,
    manualDeadline: null,
    outcome: "open",
    outcomeAt: null,
    amountSatang: 32_000,
    notes: "",
    reminded: { deadlineIso: null, buckets: [] },
    evidence: [],
    tickedFacts: [],
    factValues: {},
    retentionDismissedAt: null,
    createdAt: "2026-12-28T03:00:00Z",
    updatedAt: "2026-12-28T03:00:00Z",
    ...over,
  };
}

describe("compareMarketplaces (item U12)", () => {
  it("returns empty when fewer than two marketplaces have loaded income files (never compares unread marketplaces)", () => {
    const single = reconcilePayouts({
      files: [
        {
          fileId: "f1",
          fileName: "shopee.xlsx",
          importedAt: NOW,
          hasExplicitPayoutTotal: true,
          orders: [
            {
              marketplace: "shopee",
              orderId: "SHP-1",
              paidAt: NOW - 86_400_000,
              grossSatang: 20_000,
              sellerDiscountSatang: 0,
              refundSatang: 0,
              platformSupportSatang: 0,
              buyerShippingSatang: 0,
              fees: [{ kind: "commission", label: "Commission", satang: 2_000, credit: false }],
              paidOutSatang: 18_000,
            },
          ],
        },
      ],
    });
    expect(compareMarketplaces(single)).toEqual([]);
  });

  it("compares loaded marketplaces in integer satang and basis points, excluding mismatched orders", () => {
    const multi = reconcilePayouts({
      files: [
        {
          fileId: "f1",
          fileName: "shopee.xlsx",
          importedAt: NOW,
          hasExplicitPayoutTotal: true,
          orders: [
            {
              marketplace: "shopee",
              orderId: "SHP-1",
              paidAt: NOW - 86_400_000,
              grossSatang: 100_000,
              sellerDiscountSatang: 0,
              refundSatang: 0,
              platformSupportSatang: 0,
              buyerShippingSatang: 0,
              fees: [{ kind: "commission", label: "Commission", satang: 15_000, credit: false }],
              paidOutSatang: 85_000,
            },
            {
              // Mismatched order (off by 1 satang) must stay excluded from comparison.
              marketplace: "shopee",
              orderId: "SHP-BAD",
              paidAt: NOW - 86_400_000,
              grossSatang: 50_000,
              sellerDiscountSatang: 0,
              refundSatang: 0,
              platformSupportSatang: 0,
              buyerShippingSatang: 0,
              fees: [{ kind: "commission", label: "Commission", satang: 5_000, credit: false }],
              paidOutSatang: 45_001,
            },
          ],
        },
        {
          fileId: "f2",
          fileName: "lazada.xlsx",
          importedAt: NOW,
          hasExplicitPayoutTotal: true,
          orders: [
            {
              marketplace: "lazada",
              orderId: "LZD-1",
              paidAt: NOW - 86_400_000,
              grossSatang: 100_000,
              sellerDiscountSatang: 0,
              refundSatang: 0,
              platformSupportSatang: 0,
              buyerShippingSatang: 0,
              fees: [{ kind: "commission", label: "Commission", satang: 10_000, credit: false }],
              paidOutSatang: 90_000,
            },
          ],
        },
      ],
    });
    const rows = compareMarketplaces(multi);
    expect(rows).toHaveLength(2);
    // Sorted by largest net payout first: Lazada (90,000) before Shopee (85,000); TikTok omitted (unread).
    expect(rows[0]).toMatchObject({
      marketplace: "lazada",
      verifiedOrders: 1,
      paidOutSatang: 90_000,
      totalFeesSatang: 10_000,
      feeRateBasisPoints: 1000,
    });
    expect(rows[1]).toMatchObject({
      marketplace: "shopee",
      verifiedOrders: 1,
      paidOutSatang: 85_000,
      totalFeesSatang: 15_000,
      feeRateBasisPoints: 1500,
    });
  });
});

describe("formatParcelListCopy (item U12)", () => {
  it("outputs factual order IDs, marketplace, carrier, and tracking numbers only", () => {
    const list: ParcelListResult = {
      id: "to_send_24h",
      items: [
        {
          listId: "to_send_24h",
          record: {
            key: "shopee:SHP-101",
            marketplace: "shopee",
            orderId: "SHP-101",
            fileId: "ord-1",
            fileName: "orders.xlsx",
            fileTimestampMs: NOW,
            orderStatus: "To Ship",
            returnStatus: null,
            shipByAt: NOW + 4 * HOUR_MS,
            shippedAt: null,
            deliveredAt: null,
            carrier: "Flash Express",
            trackingNumber: "FL-9001",
            itemCount: 1,
            grossSatang: 25_000,
            productNames: ["Ceramic Mug"],
          },
          alsoInLists: [],
          hoursUntilShipBy: 4,
          overdue: false,
          daysElapsed: null,
          isLate: false,
        },
      ],
      fileAgeMs: 60_000,
      oldestFileAgeMs: 60_000,
      isStale: false,
      hasStaleFiles: false,
      suppressedBecauseStale: false,
      missingColumns: [],
      needsIncomeFile: false,
      missingIncomeMarketplaces: [],
    };
    const text = formatParcelListCopy("To send within 24 hours", list);
    expect(text).toBe("To send within 24 hours\n- SHP-101 | shopee | Flash Express | FL-9001");
  });
});

describe("dispute sent_waiting outcome (item U12)", () => {
  it("pauses countdown, reminders, and 90-day retention while sorting between open and closed cases", async () => {
    const urgent = makeDispute("u1", { manualDeadline: "2026-12-29T15:00", amountSatang: 32_000 });
    const waiting = makeDispute("w1", {
      outcome: "sent_waiting",
      manualDeadline: "2026-12-29T13:00",
      outcomeAt: "2026-01-01T00:00:00Z",
      amountSatang: 99_000,
      evidence: [
        {
          id: "ev-1",
          slot: "returned_item",
          storedName: "ord-w1-returned_item-1.jpg",
          sizeBytes: 1024,
          sha256: "a".repeat(64),
          durationSec: null,
          addedAt: "2026-01-01T00:00:00Z",
        },
      ],
    });
    const closed = makeDispute("c1", { outcome: "won", outcomeAt: "2026-12-28T00:00:00Z" });

    // Countdown gives way to waiting.
    expect(classifyUrgency(waiting.outcome, computeDeadline(waiting), NOW)).toBe("waiting");
    expect(deadlineProgress(waiting.outcome, computeDeadline(waiting), NOW)).toBeNull();
    expect(deadlineProgress(urgent.outcome, computeDeadline(urgent), NOW)).not.toBeNull();

    // Waiting case never triggers 90-day post-close retention prompt or countdown reminders.
    expect(needsRetentionPrompt(waiting, NOW)).toBe(false);
    expect(planCaseReminder(waiting, NOW)).toBeNull();

    // Sort order: open first, then sent_waiting, then closed.
    expect(sortDisputeCases([closed, waiting, urgent]).map((c) => c.id)).toEqual(["u1", "w1", "c1"]);

    // Hub summary counts waiting separately and excludes waiting stake from open stake.
    const summary = summarizeDisputesForHub([urgent, waiting, closed], NOW);
    expect(summary.openCount).toBe(1);
    expect(summary.waitingCount).toBe(1);
    expect(summary.urgentCount).toBe(1);
    expect(summary.stakeSatang).toBe(32_000);
    expect(summary.urgentCase?.id).toBe("u1");

    // MockDisputesHost keeps outcomeAt null for sent_waiting and allows reopening to open.
    const host = new MockDisputesHost();
    await host.syncRoles([{ workspace: "ws-1", role: "owner" }], true, 1);
    const saved = await host.save("ws-1", "owner", {
      marketplace: "shopee",
      step: "shopee_return_decision",
      orderNumber: "SHP-WAIT-9",
      reason: "wrong_item",
      requestAt: null,
      noticeAt: null,
      refundAt: null,
      returnSentAt: null,
      returnArrivedAt: "2026-12-28T10:00",
      staffAskedAt: null,
      manualDeadline: "2026-12-29T15:00",
      outcome: "sent_waiting",
      amountSatang: 15_000,
      notes: "",
    });
    expect(saved.outcome).toBe("sent_waiting");
    expect(saved.outcomeAt).toBeNull();

    const reopened = await host.save("ws-1", "owner", {
      ...saved,
      outcome: "open",
    });
    expect(reopened.outcome).toBe("open");
    expect(classifyUrgency(reopened.outcome, computeDeadline(reopened), NOW)).toBe("urgent");
  });
});

describe("SellersOverview owner-only boundary and Thailand Post exclusion (item U12)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    setLang("en");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("renders nothing for non-owners (helper fail-closed) and omits Thailand Post for owners", async () => {
    const onTab = vi.fn();
    const onUrgent = vi.fn();
    const urgent = makeDispute("u1", { manualDeadline: "2026-12-29T15:00", amountSatang: 64_000 });

    await act(async () =>
      root.render(
        <SellersOverview
          owner={false}
          activeTab="all"
          nowMs={NOW}
          money={{ hasFiles: true, verifiedOrders: 10, paidOutSatang: 500_000, feeRateBasisPoints: 1500 }}
          parcels={{ hasOrderFiles: true, attentionCount: 4, isStale: false, fileAgeMs: 60_000 }}
          disputes={[urgent]}
          onSelectTab={onTab}
          onOpenUrgentCase={onUrgent}
        />,
      ),
    );
    expect(host.querySelector('[data-testid="sellers-hub"]')).toBeNull();
    expect(host.textContent).toBe("");

    await act(async () =>
      root.render(
        <SellersOverview
          owner={true}
          activeTab="all"
          nowMs={NOW}
          money={{ hasFiles: true, verifiedOrders: 10, paidOutSatang: 500_000, feeRateBasisPoints: 1500 }}
          parcels={{ hasOrderFiles: true, attentionCount: 4, isStale: false, fileAgeMs: 60_000 }}
          disputes={[urgent]}
          onSelectTab={onTab}
          onOpenUrgentCase={onUrgent}
        />,
      ),
    );
    expect(host.querySelector('[data-testid="sellers-hub"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="sellers-card-money-val"]')?.textContent).toContain("฿5,000.00");
    expect(host.querySelector('[data-testid="sellers-card-disputes-val"]')?.textContent).toContain("1");
    expect(host.querySelector('[data-testid="sellers-card-parcels-val"]')?.textContent).toContain("4");
    expect(host.querySelector('[data-testid="sellers-urgent-banner"]')).not.toBeNull();
    expect(host.textContent).not.toMatch(/thailand\s*post|ไปรษณีย์ไทย/i);

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="sellers-urgent-open"]')!.click();
    });
    expect(onUrgent).toHaveBeenCalledWith("u1");
  });
});
