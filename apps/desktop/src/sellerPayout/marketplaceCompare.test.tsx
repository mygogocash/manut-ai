// @vitest-environment jsdom
// Tests for U12 Online sellers helpers, SellersOverview owner-only boundary,
// multi-marketplace comparison, factual parcel list export, and dispute "sent_waiting" outcome.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reconcilePayouts, type ParcelListResult } from "../../../../packages/seller-payout/src/index";
import { classifyUrgency, computeDeadline, deadlineProgress, HOUR_MS, sortDisputeCases } from "../disputes/deadlines";
import { DisputesSection } from "../disputes/DisputesSection";
import { needsRetentionPrompt } from "../disputes/evidence";
import {
  MockDisputesHost,
  nextDisputeRoleSyncSeq,
  resetDisputeRoleSyncCache,
  resetDisputeSessionForTest,
  resolveDisputeScope,
} from "../disputes/host";
import { planCaseReminder } from "../disputes/reminders";
import type { DisputeCase } from "../disputes/types";
import { setLang } from "../i18n";
import { MockSellerFilesHost, setSellerFilesHostForTests } from "../sellerFiles/host";
import {
  MockSellerPayoutHost,
  resolveSellerScope,
  setSellerPayoutHostForTests,
} from "./host";
import {
  compareMarketplaces,
  computeFeeRateBasisPoints,
  formatBasisPointsPercent,
  formatParcelListCopy,
  summarizeDisputesForHub,
} from "./marketplaceCompare";
import { MoneyReceivedSection, type MoneyHubSummary } from "./MoneyReceivedSection";
import { SellersOverview, type DisputesHubSnapshot } from "./SellersOverview";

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

  it("computes BigInt basis points without safe-integer overflow and formats percentages without float rounding drift", () => {
    // Above Number.MAX_SAFE_INTEGER / 10_000 (~9B THB) where `fees * 10_000` overflows IEEE-754 number.
    expect(computeFeeRateBasisPoints(150_000_000_000n, 1_000_000_000_000n)).toBe(1500);
    // Symmetric half-away-from-zero for negative net fees (-1.5 bps -> -2, not -1).
    expect(computeFeeRateBasisPoints(-3, 20_000)).toBe(-2);
    expect(computeFeeRateBasisPoints(3, 20_000)).toBe(2);
    expect(computeFeeRateBasisPoints(500, 0)).toBeNull();
    expect(computeFeeRateBasisPoints(500, -100)).toBeNull();
    // IEEE-754 `(115 / 100).toFixed(1)` yields "1.1" and `(355 / 100).toFixed(1)` yields "3.5"; integer formatter rounds half-up.
    expect(formatBasisPointsPercent(115, 1)).toBe("1.2");
    expect(formatBasisPointsPercent(355, 1)).toBe("3.6");
    expect(formatBasisPointsPercent(1235, 2)).toBe("12.35");
    expect(formatBasisPointsPercent(-125, 2)).toBe("-1.25");
    // Tiny negative bps rounding to zero must never emit "-0.0".
    expect(formatBasisPointsPercent(-1, 1)).toBe("0.0");
    expect(formatBasisPointsPercent(-4, 1)).toBe("0.0");
    expect(formatBasisPointsPercent(-5, 1)).toBe("-0.1");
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

    // Countdown gives way to waiting; non-finite timestamps return null rather than NaN%.
    expect(classifyUrgency(waiting.outcome, computeDeadline(waiting), NOW)).toBe("waiting");
    expect(deadlineProgress(waiting.outcome, computeDeadline(waiting), NOW)).toBeNull();
    expect(deadlineProgress(urgent.outcome, computeDeadline(urgent), NOW)).not.toBeNull();
    expect(deadlineProgress("open", computeDeadline(urgent), Number.NaN)).toBeNull();
    expect(
      deadlineProgress(
        "open",
        {
          kind: "known",
          deadlineMs: Number.NaN,
          deadlineIso: "invalid",
          source: "manual",
          rule: computeDeadline(urgent).rule,
        },
        NOW,
      ),
    ).toBeNull();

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
    const host = new MockDisputesHost({});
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
          money={{ workspace: "ws-1", status: "ready", verifiedOrders: 10, paidOutSatang: 500_000, feeRateBasisPoints: 1500 }}
          parcels={{ workspace: "ws-1", status: "ready", attentionCount: 4, isStale: false, fileAgeMs: 60_000 }}
          disputes={{ workspace: "ws-1", status: "ready", cases: [urgent] }}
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
          money={{ workspace: "ws-1", status: "ready", verifiedOrders: 10, paidOutSatang: 500_000, feeRateBasisPoints: 1500 }}
          parcels={{ workspace: "ws-1", status: "ready", attentionCount: 4, isStale: false, fileAgeMs: 60_000 }}
          disputes={{ workspace: "ws-1", status: "ready", cases: [urgent] }}
          onSelectTab={onTab}
          onOpenUrgentCase={onUrgent}
        />,
      ),
    );
    expect(host.querySelector('[data-testid="sellers-hub"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="sellers-card-money-val"]')?.textContent).toContain("฿5,000.00");
    expect(host.querySelector('[data-testid="sellers-card-money"]')?.textContent).toContain("15.00%");
    expect(host.querySelector('[data-testid="sellers-card-disputes-val"]')?.textContent).toContain("1");
    expect(host.querySelector('[data-testid="sellers-card-parcels-val"]')?.textContent).toContain("4");
    expect(host.querySelector('[data-testid="sellers-urgent-banner"]')).not.toBeNull();
    expect(host.textContent).not.toMatch(/thailand\s*post|ไปรษณีย์ไทย/i);

    // WAI-ARIA tablist roving tabIndex, aria-controls, and ArrowRight/End/Home keyboard nav.
    const tabAll = host.querySelector<HTMLButtonElement>('[data-testid="sellers-tab-all"]')!;
    const tabMoney = host.querySelector<HTMLButtonElement>('[data-testid="sellers-tab-money"]')!;
    const tabParcels = host.querySelector<HTMLButtonElement>('[data-testid="sellers-tab-parcels"]')!;
    expect(tabAll.tabIndex).toBe(0);
    expect(tabMoney.tabIndex).toBe(-1);
    expect(tabAll.getAttribute("aria-controls")).toBe("sellers-tabpanel");
    tabAll.focus();
    await act(async () => {
      tabAll.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(onTab).toHaveBeenCalledWith("money");
    expect(document.activeElement).toBe(tabMoney);
    await act(async () => {
      tabMoney.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    expect(onTab).toHaveBeenCalledWith("parcels");
    expect(document.activeElement).toBe(tabParcels);

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="sellers-urgent-open"]')!.click();
    });
    expect(onUrgent).toHaveBeenCalledWith("u1");
  });

  it("shows honest loading/error/unverified states without ever showing ฿0.00 or 0 open prematurely", async () => {
    const noop = () => {};
    // Loading state (null snapshots) never claims "No files yet" or "0 open".
    await act(async () =>
      root.render(
        <SellersOverview
          owner={true}
          activeTab="all"
          nowMs={NOW}
          money={null}
          parcels={null}
          disputes={null}
          onSelectTab={noop}
          onOpenUrgentCase={noop}
        />,
      ),
    );
    expect(host.querySelector('[data-testid="sellers-card-money-val"]')?.textContent).toBe("Loading…");
    expect(host.querySelector('[data-testid="sellers-card-disputes-val"]')?.textContent).toBe("Loading…");
    expect(host.querySelector('[data-testid="sellers-card-parcels-val"]')?.textContent).toBe("Loading…");

    // Files present with 0 verified orders never show ฿0.00; error states show honest unavailable copy.
    await act(async () =>
      root.render(
        <SellersOverview
          owner={true}
          activeTab="all"
          nowMs={NOW}
          money={{ workspace: "ws-1", status: "no_verified", verifiedOrders: 0, paidOutSatang: 0, feeRateBasisPoints: null }}
          parcels={{ workspace: "ws-1", status: "error", attentionCount: 0, isStale: false, fileAgeMs: null }}
          disputes={{ workspace: "ws-1", status: "error", cases: [] }}
          onSelectTab={noop}
          onOpenUrgentCase={noop}
        />,
      ),
    );
    const moneyText = host.querySelector('[data-testid="sellers-card-money-val"]')?.textContent ?? "";
    expect(moneyText).toBe("No verified orders yet");
    expect(moneyText).not.toContain("฿0.00");
    expect(host.querySelector('[data-testid="sellers-card-disputes-val"]')?.textContent).toBe("Check details below");
    expect(host.querySelector('[data-testid="sellers-card-parcels-val"]')?.textContent).toBe("Check details below");
  });

  it("keeps resolveSellerScope and resolveDisputeScope fail-closed when connected workspace is null or unlisted", () => {
    const ownedList = [{ id: "ws-owned", name: "Studio", role: "owner" as const, owner: "Owner" }];
    expect(resolveSellerScope({ list: ownedList, current: null, loaded: true }, true).owner).toBe(false);
    expect(resolveSellerScope({ list: ownedList, current: "ws-unlisted", loaded: true }, true).owner).toBe(false);
    expect(resolveDisputeScope({ list: ownedList, current: null, loaded: true }, true).owner).toBe(false);
    expect(resolveDisputeScope({ list: ownedList, current: "ws-unlisted", loaded: true }, true).owner).toBe(false);
    expect(resolveSellerScope({ list: ownedList, current: "ws-owned", loaded: true }, true).owner).toBe(true);
    expect(resolveDisputeScope({ list: ownedList, current: "ws-owned", loaded: true }, true).owner).toBe(true);
  });

  it("handles openCaseRequest strictly once per seq, locks handleQuickOutcome against double-clicks, and exposes progressbar ARIA", async () => {
    resetDisputeRoleSyncCache();
    resetDisputeSessionForTest();
    const mockHost = new MockDisputesHost({});
    await mockHost.syncRoles([{ workspace: "local", role: "owner" }], true, nextDisputeRoleSyncSeq());
    const c1 = await mockHost.save("local", "owner", {
      marketplace: "shopee",
      step: "shopee_return_decision",
      orderNumber: "SHP-URG-1",
      reason: "wrong_item",
      requestAt: null,
      noticeAt: null,
      refundAt: null,
      returnSentAt: null,
      returnArrivedAt: "2026-12-28T10:00",
      staffAskedAt: null,
      manualDeadline: "2026-12-29T15:00",
      outcome: "open",
      amountSatang: 50_000,
      notes: "",
    });
    const c2 = await mockHost.save("local", "owner", {
      marketplace: "lazada",
      step: "lazada_answer_request",
      orderNumber: "LZD-OTHER-2",
      reason: "missing_item",
      requestAt: "2026-12-28T10:00",
      noticeAt: null,
      refundAt: null,
      returnSentAt: null,
      returnArrivedAt: null,
      staffAskedAt: null,
      manualDeadline: "2026-12-30T15:00",
      outcome: "open",
      amountSatang: 20_000,
      notes: "",
    });

    const flush = async () => {
      for (let i = 0; i < 8; i++) await Promise.resolve();
    };
    const saveSpy = vi.spyOn(mockHost, "save");

    await act(async () => {
      root.render(<DisputesSection host={mockHost} openCaseRequest={{ id: c1.id, seq: 1 }} />);
    });
    await act(async () => {
      await flush();
    });

    // seq 1 opens c1 and renders an accessible progressbar (not aria-hidden).
    expect(host.querySelector('[data-testid="dispute-detail-order"]')?.textContent).toBe("SHP-URG-1");
    const bar = host.querySelector('[data-testid="dispute-detail-bar"]')!;
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.getAttribute("aria-hidden")).toBeNull();
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(bar.getAttribute("aria-label")).toBeTruthy();
    expect(bar.getAttribute("aria-valuetext")).toBeTruthy();

    // User switches selection to c2 and rapidly double-clicks Mark sent (waiting).
    const row2 = host.querySelector<HTMLElement>(`[data-testid="dispute-row"][data-case-id="${c2.id}"]`)!;
    await act(async () => {
      row2.click();
    });
    expect(host.querySelector('[data-testid="dispute-detail-order"]')?.textContent).toBe("LZD-OTHER-2");

    saveSpy.mockClear();
    const markSentBtn = host.querySelector<HTMLButtonElement>('[data-testid="dispute-mark-sent"]')!;
    await act(async () => {
      // Two synchronous clicks before React commits disabled state must fire only ONE save.
      markSentBtn.click();
      markSentBtn.click();
      await flush();
    });
    expect(saveSpy).toHaveBeenCalledTimes(1);

    // After loadState updates from Mark sent, stale openCaseRequest { id: c1.id, seq: 1 } MUST NOT hijack selection back to c1!
    expect(host.querySelector('[data-testid="dispute-detail-order"]')?.textContent).toBe("LZD-OTHER-2");
    expect(host.querySelector('[data-testid="dispute-reopen"]')).not.toBeNull();

    // A genuinely new seq (seq: 2) DOES jump to c1.
    await act(async () => {
      root.render(<DisputesSection host={mockHost} openCaseRequest={{ id: c1.id, seq: 2 }} />);
    });
    expect(host.querySelector('[data-testid="dispute-detail-order"]')?.textContent).toBe("SHP-URG-1");
  });

  it("emits status 'empty' on fresh and post-delete-all MoneyReceivedSection workspaces (never false 'error')", async () => {
    const payoutHost = new MockSellerPayoutHost();
    const filesHost = new MockSellerFilesHost();
    setSellerPayoutHostForTests(payoutHost);
    setSellerFilesHostForTests(filesHost);
    try {
      const summaries: (MoneyHubSummary | null)[] = [];
      const waitTick = async () => {
        await new Promise((r) => setTimeout(r, 0));
      };

      await act(async () => {
        root.render(<MoneyReceivedSection asOfMs={NOW} onSummaryChange={(s) => summaries.push(s)} />);
      });
      await act(waitTick);

      // Fresh empty workspace must settle at status "empty", NOT "error".
      expect(summaries.at(-1)).toMatchObject({ workspace: "local", status: "empty", verifiedOrders: 0 });

      // Load one verified income file -> status becomes "ready".
      filesHost.enqueue({
        status: "ok",
        fileName: "shopee-dec.xlsx",
        fileModifiedAtMs: NOW - HOUR_MS,
        mapId: "shopee-income-v1",
        mapVersion: 1,
        marketplace: "shopee",
        fileKind: "income",
        checked: false,
        source: "https://example.invalid/shopee-income",
        sheetName: "Income",
        otherSheets: [],
        rowCount: 1,
        unmappedHeaders: [],
        hasExplicitPayoutTotal: true,
        paidOrders: [
          {
            marketplace: "shopee",
            orderId: "SHP-DEL-1",
            paidAt: NOW - 24 * HOUR_MS,
            grossSatang: 50_000,
            sellerDiscountSatang: 0,
            refundSatang: 0,
            platformSupportSatang: 0,
            buyerShippingSatang: 0,
            fees: [{ kind: "commission", label: "Commission", satang: 5_000, credit: false }],
            paidOutSatang: 45_000,
          },
        ],
        orderLines: [],
      });

      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="mp-read-income"]')!.click();
        await waitTick();
      });
      expect(summaries.at(-1)).toMatchObject({ workspace: "local", status: "ready", verifiedOrders: 1, paidOutSatang: 45_000 });

      // Delete all -> must return cleanly to status "empty" (not "loading" or "error").
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="mp-delete-all"]')!.click();
      });
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="mp-delete-yes"]')!.click();
        await waitTick();
      });
      expect(summaries.at(-1)).toMatchObject({ workspace: "local", status: "empty", verifiedOrders: 0 });
    } finally {
      setSellerPayoutHostForTests(null);
      setSellerFilesHostForTests(null);
    }
  });

  it("emits status 'error' from DisputesSection when damaged case files exist with zero readable open cases", async () => {
    resetDisputeRoleSyncCache();
    resetDisputeSessionForTest();
    const mockHost = new MockDisputesHost({});
    await mockHost.syncRoles([{ workspace: "local", role: "owner" }], true, nextDisputeRoleSyncSeq());
    mockHost.control.byWorkspace.local = {
      cases: [],
      damaged: [{ id: "dc-bad-1", code: "damaged_json", deletable: true }],
    };

    const snapshots: (DisputesHubSnapshot | null)[] = [];
    await act(async () => {
      root.render(<DisputesSection host={mockHost} onCasesSnapshot={(s) => snapshots.push(s)} />);
    });
    await act(async () => {
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });

    expect(snapshots.at(-1)).toMatchObject({ workspace: "local", status: "error", cases: [] });
  });
});
