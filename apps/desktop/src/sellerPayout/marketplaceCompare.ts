// Pure integer-satang helpers for U12 Online sellers summaries, multi-marketplace comparison,
// and factual parcel list export. Never uses floating-point money and never emits buyer PII.

import type {
  Marketplace,
  ParcelListResult,
  ReconcileResult,
} from "../../../../packages/seller-payout/src/index";
import { classifyUrgency, computeDeadline, HOUR_MS } from "../disputes/deadlines";
import type { DisputeCase } from "../disputes/types";

export interface MarketplaceCompareRow {
  readonly marketplace: Marketplace;
  readonly verifiedOrders: number;
  readonly grossSatang: number;
  readonly netAfterDiscountSatang: number;
  readonly totalFeesSatang: number;
  readonly paidOutSatang: number;
  /** Integer basis points (100 bps = 1.00%), or null when net sales are <= 0. */
  readonly feeRateBasisPoints: number | null;
}

/**
 * Compare only marketplaces that have verified orders in the loaded income files.
 * Returns an empty array when fewer than two marketplaces are loaded so unread marketplaces are never compared.
 * All money values stay in integer satang; fee rate is rounded to integer basis points.
 */
export function compareMarketplaces(reconciled: ReconcileResult): readonly MarketplaceCompareRow[] {
  const byMkt = new Map<
    Marketplace,
    {
      orders: number;
      gross: number;
      netAfterDiscount: number;
      fees: number;
      paidOut: number;
    }
  >();

  for (const v of reconciled.verifiedOrders) {
    const mkt = v.order.marketplace;
    const cur = byMkt.get(mkt) ?? { orders: 0, gross: 0, netAfterDiscount: 0, fees: 0, paidOut: 0 };
    cur.orders += 1;
    cur.gross += v.order.grossSatang;
    cur.netAfterDiscount += v.order.grossSatang - v.order.sellerDiscountSatang;
    cur.fees += v.netFeesSatang;
    cur.paidOut += v.order.paidOutSatang;
    byMkt.set(mkt, cur);
  }

  if (byMkt.size < 2) return [];

  const rows: MarketplaceCompareRow[] = [];
  for (const [marketplace, acc] of byMkt.entries()) {
    const feeRateBasisPoints =
      acc.netAfterDiscount > 0 ? Math.round((acc.fees * 10_000) / acc.netAfterDiscount) : null;
    rows.push({
      marketplace,
      verifiedOrders: acc.orders,
      grossSatang: acc.gross,
      netAfterDiscountSatang: acc.netAfterDiscount,
      totalFeesSatang: acc.fees,
      paidOutSatang: acc.paidOut,
      feeRateBasisPoints,
    });
  }

  rows.sort((a, b) => b.paidOutSatang - a.paidOutSatang || a.marketplace.localeCompare(b.marketplace));
  return rows;
}

/** Build a factual plain-text parcel list containing order IDs, marketplace, carrier, and tracking numbers only. */
export function formatParcelListCopy(heading: string, list: ParcelListResult): string {
  const lines = [heading];
  for (const item of list.items) {
    const r = item.record;
    const parts = [r.orderId, r.marketplace];
    if (r.carrier) parts.push(r.carrier);
    if (r.trackingNumber) parts.push(r.trackingNumber);
    lines.push(`- ${parts.join(" | ")}`);
  }
  return lines.join("\n");
}

export interface DisputesHubSummary {
  readonly openCount: number;
  readonly urgentCount: number;
  readonly waitingCount: number;
  /** Sum of non-null satang amounts across open cases (integer satang). */
  readonly stakeSatang: number;
  readonly urgentCase: {
    readonly id: string;
    readonly marketplace: DisputeCase["marketplace"];
    readonly orderNumber: string;
    readonly deadlineMs: number;
  } | null;
}

/** Summarize dispute cases for the U12 Online sellers overview card and urgent banner. */
export function summarizeDisputesForHub(cases: readonly DisputeCase[], nowMs: number): DisputesHubSummary {
  let openCount = 0;
  let urgentCount = 0;
  let waitingCount = 0;
  let stakeSatang = 0;
  let urgentCase: DisputesHubSummary["urgentCase"] = null;

  for (const c of cases) {
    if (c.outcome === "sent_waiting") {
      waitingCount += 1;
      continue;
    }
    if (c.outcome !== "open") continue;
    openCount += 1;
    if (typeof c.amountSatang === "number" && Number.isSafeInteger(c.amountSatang) && c.amountSatang > 0) {
      stakeSatang += c.amountSatang;
    }
    const eff = computeDeadline(c);
    const u = classifyUrgency(c.outcome, eff, nowMs);
    if (eff.kind === "known" && (u === "past_due" || u === "urgent" || u === "soon" || eff.deadlineMs - nowMs <= 24 * HOUR_MS)) {
      urgentCount += 1;
      if (!urgentCase || eff.deadlineMs < urgentCase.deadlineMs) {
        urgentCase = {
          id: c.id,
          marketplace: c.marketplace,
          orderNumber: c.orderNumber,
          deadlineMs: eff.deadlineMs,
        };
      }
    }
  }

  return { openCount, urgentCount, waitingCount, stakeSatang, urgentCase };
}
