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

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);

function toSafeSatang(v: bigint): number {
  if (v > MAX_SAFE_BIGINT) return Number.MAX_SAFE_INTEGER;
  if (v < MIN_SAFE_BIGINT) return Number.MIN_SAFE_INTEGER;
  return Number(v);
}

/**
 * Compute integer basis points (`100 bps = 1.00%`) using exact BigInt arithmetic with symmetric
 * half-away-from-zero rounding. Returns `null` when `netAfterDiscountSatang <= 0` or inputs are non-finite.
 */
export function computeFeeRateBasisPoints(
  feesSatang: number | bigint,
  netAfterDiscountSatang: number | bigint,
): number | null {
  if (typeof feesSatang === "number" && !Number.isFinite(feesSatang)) return null;
  if (typeof netAfterDiscountSatang === "number" && !Number.isFinite(netAfterDiscountSatang)) return null;
  const num = typeof feesSatang === "bigint" ? feesSatang : BigInt(Math.trunc(feesSatang));
  const den =
    typeof netAfterDiscountSatang === "bigint"
      ? netAfterDiscountSatang
      : BigInt(Math.trunc(netAfterDiscountSatang));
  if (den <= 0n) return null;
  const sign = num < 0n ? -1n : 1n;
  const absScaled = (num < 0n ? -num : num) * 10_000n;
  const rounded = sign * ((absScaled * 2n + den) / (den * 2n));
  if (rounded > MAX_SAFE_BIGINT || rounded < MIN_SAFE_BIGINT) return null;
  return Number(rounded);
}

/**
 * Format integer basis points as a percentage string without floating-point division or `.toFixed()`
 * rounding quirks (e.g. `115 bps` at 1 decimal -> `"1.2"`, `1235 bps` at 2 decimals -> `"12.35"`).
 */
export function formatBasisPointsPercent(bps: number, decimals: 1 | 2 = 2): string {
  if (!Number.isFinite(bps)) return "-";
  const intBps = BigInt(Math.trunc(bps));
  const neg = intBps < 0n;
  const abs = neg ? -intBps : intBps;
  if (decimals === 2) {
    const whole = abs / 100n;
    const frac = (abs % 100n).toString().padStart(2, "0");
    return `${neg ? "-" : ""}${whole}.${frac}`;
  }
  const tenths = (abs + 5n) / 10n;
  const whole = tenths / 10n;
  const frac = (tenths % 10n).toString();
  return `${neg && tenths > 0n ? "-" : ""}${whole}.${frac}`;
}

/**
 * Compare only marketplaces that have verified orders in the loaded income files.
 * Returns an empty array when fewer than two marketplaces are loaded so unread marketplaces are never compared.
 * All money values are accumulated in BigInt integer satang; fee rate uses exact BigInt basis points.
 */
export function compareMarketplaces(reconciled: ReconcileResult): readonly MarketplaceCompareRow[] {
  const byMkt = new Map<
    Marketplace,
    {
      orders: number;
      gross: bigint;
      netAfterDiscount: bigint;
      fees: bigint;
      paidOut: bigint;
    }
  >();

  for (const v of reconciled.verifiedOrders) {
    const mkt = v.order.marketplace;
    const cur = byMkt.get(mkt) ?? { orders: 0, gross: 0n, netAfterDiscount: 0n, fees: 0n, paidOut: 0n };
    const gross = BigInt(Math.trunc(v.order.grossSatang));
    const discount = BigInt(Math.trunc(v.order.sellerDiscountSatang));
    cur.orders += 1;
    cur.gross += gross;
    cur.netAfterDiscount += gross - discount;
    cur.fees += BigInt(Math.trunc(v.netFeesSatang));
    cur.paidOut += BigInt(Math.trunc(v.order.paidOutSatang));
    byMkt.set(mkt, cur);
  }

  if (byMkt.size < 2) return [];

  const rows: MarketplaceCompareRow[] = [];
  for (const [marketplace, acc] of byMkt.entries()) {
    rows.push({
      marketplace,
      verifiedOrders: acc.orders,
      grossSatang: toSafeSatang(acc.gross),
      netAfterDiscountSatang: toSafeSatang(acc.netAfterDiscount),
      totalFeesSatang: toSafeSatang(acc.fees),
      paidOutSatang: toSafeSatang(acc.paidOut),
      feeRateBasisPoints: computeFeeRateBasisPoints(acc.fees, acc.netAfterDiscount),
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
    readonly overdue: boolean;
  } | null;
}

/** Summarize dispute cases for the Online sellers overview card and urgent banner. */
export function summarizeDisputesForHub(cases: readonly DisputeCase[], nowMs: number): DisputesHubSummary {
  let openCount = 0;
  let urgentCount = 0;
  let waitingCount = 0;
  let stakeBig = 0n;
  let urgentCase: DisputesHubSummary["urgentCase"] = null;

  for (const c of cases) {
    if (c.outcome === "sent_waiting") {
      waitingCount += 1;
      continue;
    }
    if (c.outcome !== "open") continue;
    openCount += 1;
    if (typeof c.amountSatang === "number" && Number.isSafeInteger(c.amountSatang) && c.amountSatang > 0) {
      stakeBig += BigInt(c.amountSatang);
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
          overdue: eff.deadlineMs <= nowMs,
        };
      }
    }
  }

  return { openCount, urgentCount, waitingCount, stakeSatang: toSafeSatang(stakeBig), urgentCase };
}
