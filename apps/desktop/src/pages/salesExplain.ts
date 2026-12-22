// Sales total explanation model, workspace-scoped cache, and source-return helpers (UX D03, #1160).
//
// CLAUDE.md MONEY RULE: every amount, subtotal, and chart value stays an integer satang throughout and is
// formatted exclusively via `@manut/format` (`formatMoney(satang, { always: true })`).
//
// Key invariants:
// - Single source of truth: text summary, accessible HTML table, and optional pure-CSS/SVG chart all project
//   from one `explainSalesTotal(...)` call so their totals and channel counts strictly agree.
// - Repeated receipt IDs are counted strictly once; missing or restricted sources explicitly qualify the total.
// - Distinct states for verified zero sales, incomplete data, and retrieval failure (failed retrieval yields
//   `totalSatang: null` and NEVER renders `฿0.00`).
// - Offline refresh after a successful read preserves the last verified snapshot with an offline warning rather
//   than replacing it with zero.
// - Workspace-scoped bounded caches clear immediately on deliberate sign-out (`onDraftGen`) and never leak
//   across workspaces (`onShopMoved`).
import { DEFAULT_TIME_ZONE, formatMoney } from "@manut/format";
import {
  CHANNELS,
  explainSalesTotal,
  SALES_EXPLAIN_BOUNDARY,
  type Channel,
  type ChannelSalesBreakdown,
  type DuplicateReceiptNote,
  type ExplainedReceipt,
  type SalesExplainBoundary,
  type SalesReceiptInput,
  type SalesReportingSource,
  type SalesTotalExplanation,
} from "../../../../packages/books/src/index";
import { draftGen, onDraftGen, onShopMoved } from "../app/draftScope";
import { maskSecrets } from "../lib/secrets";
import type { MadeItem } from "../runtime/made";
import { MADE_SHOP } from "../runtime/setting";

// Kept alongside salesExplain rather than imported from `runtime/mock/host.ts` so the lazy ArtifactsPage chunk never
// statically pulls `runtime/mock/host.ts` out of Practice mode's dedicated lazy `assets/mock-*.js` chunk.
const HELPED_PRACTICE_SHOP = "practice:ran-pa-noi";

const bkkMs = (y: number, m: number, d: number, h: number, mi: number) => Date.UTC(y, m - 1, d, h - 7, mi);

export const PRACTICE_SALES_DATE = "2026-12-21";
export const PRACTICE_SALES_TIME_ZONE = DEFAULT_TIME_ZONE;

export const PRACTICE_SALES_SOURCES: readonly SalesReportingSource[] = Object.freeze([
  { id: "src-line", name: "LINE OA", channel: "line", status: "included" },
  { id: "src-shopee", name: "Shopee", channel: "shopee", status: "included" },
  { id: "src-lazada", name: "Lazada", channel: "lazada", status: "included" },
  { id: "src-pos", name: "Counter POS", channel: "shop", status: "included" },
]);

export const PRACTICE_SALES_RECEIPTS: readonly SalesReceiptInput[] = Object.freeze([
  {
    id: "RCP-20261221-001",
    channel: "line",
    amountSatang: 28_500,
    at: bkkMs(2026, 12, 21, 0, 5),
    sourceId: "src-line",
    sourceName: "LINE OA",
    summary: "Morning brew set (LINE order)",
    sourceExcerpt: "LINE OA order #RCP-20261221-001 · Confirmed 00:05 ICT · Paid ฿285.00",
  },
  {
    id: "RCP-20261221-002",
    channel: "shop",
    amountSatang: 14_550,
    at: bkkMs(2026, 12, 21, 8, 15),
    sourceId: "src-pos",
    sourceName: "Counter POS",
    summary: "Iced Thai tea and toast",
    sourceExcerpt: "POS register #1 · Slip RCP-20261221-002 · Settled 08:15 ICT · ฿145.50",
  },
  {
    id: "RCP-20261221-003",
    channel: "line",
    amountSatang: 42_000,
    at: bkkMs(2026, 12, 21, 9, 30),
    sourceId: "src-line",
    sourceName: "LINE OA",
    summary: "Office snack box (6 packs)",
    sourceExcerpt: "LINE OA order #RCP-20261221-003 · Confirmed 09:30 ICT · Paid ฿420.00",
  },
  {
    id: "RCP-20261221-004",
    channel: "shopee",
    amountSatang: 36_525,
    at: bkkMs(2026, 12, 21, 10, 12),
    sourceId: "src-shopee",
    sourceName: "Shopee",
    summary: "Roasted house beans 500g",
    sourceExcerpt: "Shopee settlement #RCP-20261221-004 · 10:12 ICT · Net receipt ฿365.25",
  },
  {
    id: "RCP-20261221-005",
    channel: "shop",
    amountSatang: 19_975,
    at: bkkMs(2026, 12, 21, 11, 5),
    sourceId: "src-pos",
    sourceName: "Counter POS",
    summary: "Counter lunch combo",
    sourceExcerpt: "POS register #1 · Slip RCP-20261221-005 · Settled 11:05 ICT · ฿199.75",
  },
  {
    id: "RCP-20261221-006",
    channel: "lazada",
    amountSatang: 54_000,
    at: bkkMs(2026, 12, 21, 12, 40),
    sourceId: "src-lazada",
    sourceName: "Lazada",
    summary: "Gift tin assortment (2 boxes)",
    sourceExcerpt: "Lazada order #RCP-20261221-006 · Settled 12:40 ICT · Paid ฿540.00",
  },
  {
    id: "RCP-20261221-007",
    channel: "line",
    amountSatang: 31_250,
    at: bkkMs(2026, 12, 21, 13, 20),
    sourceId: "src-line",
    sourceName: "LINE OA",
    summary: "Afternoon cake slice bundle",
    sourceExcerpt: "LINE OA order #RCP-20261221-007 · Confirmed 13:20 ICT · Paid ฿312.50",
  },
  {
    id: "RCP-20261221-008",
    channel: "shopee",
    amountSatang: 48_000,
    at: bkkMs(2026, 12, 21, 14, 45),
    sourceId: "src-shopee",
    sourceName: "Shopee",
    summary: "Drip coffee sampler (3 boxes)",
    sourceExcerpt: "Shopee settlement #RCP-20261221-008 · 14:45 ICT · Net receipt ฿480.00",
  },
  {
    id: "RCP-20261221-009",
    channel: "shop",
    amountSatang: 22_500,
    at: bkkMs(2026, 12, 21, 16, 10),
    sourceId: "src-pos",
    sourceName: "Counter POS",
    summary: "Takeaway pastries",
    sourceExcerpt: "POS register #2 · Slip RCP-20261221-009 · Settled 16:10 ICT · ฿225.00",
  },
  {
    id: "RCP-20261221-010",
    channel: "lazada",
    amountSatang: 39_700,
    at: bkkMs(2026, 12, 21, 18, 5),
    sourceId: "src-lazada",
    sourceName: "Lazada",
    summary: "Matcha tin and whisk pack",
    sourceExcerpt: "Lazada order #RCP-20261221-010 · Settled 18:05 ICT · Paid ฿397.00",
  },
  {
    id: "RCP-20261221-011",
    channel: "line",
    amountSatang: 45_500,
    at: bkkMs(2026, 12, 21, 20, 30),
    sourceId: "src-line",
    sourceName: "LINE OA",
    summary: "Evening dessert pre-order",
    sourceExcerpt: "LINE OA order #RCP-20261221-011 · Confirmed 20:30 ICT · Paid ฿455.00",
  },
  {
    id: "RCP-20261221-012",
    channel: "shopee",
    amountSatang: 31_500,
    at: bkkMs(2026, 12, 21, 23, 55),
    sourceId: "src-shopee",
    sourceName: "Shopee",
    summary: "Late-night bean refill",
    sourceExcerpt: "Shopee settlement #RCP-20261221-012 · 23:55 ICT · Net receipt ฿315.00",
  },
]);

export interface PracticeSalesFeed {
  readonly fromDate: string;
  readonly toDate: string;
  readonly timeZone: string;
  readonly sources: readonly SalesReportingSource[];
  readonly receipts: readonly SalesReceiptInput[];
  readonly authorized: boolean;
}

/** Read-only Practice reporting feed scoped by workspace: the owner's sample shop has 12 synthetic receipts
 *  summing to 414,000 satang (฿4,140.00); the helped shop withholds restricted sources fail-closed; any newly
 *  created practice shop has checked sources with verified zero sales. */
export function practiceSalesFeed(shopId: string | null): PracticeSalesFeed {
  if (shopId === HELPED_PRACTICE_SHOP) {
    return {
      fromDate: PRACTICE_SALES_DATE,
      toDate: PRACTICE_SALES_DATE,
      timeZone: PRACTICE_SALES_TIME_ZONE,
      sources: PRACTICE_SALES_SOURCES.map((s) => ({ ...s, status: "restricted" as const })),
      receipts: [],
      authorized: false,
    };
  }
  if (shopId && shopId.startsWith(MADE_SHOP)) {
    return {
      fromDate: PRACTICE_SALES_DATE,
      toDate: PRACTICE_SALES_DATE,
      timeZone: PRACTICE_SALES_TIME_ZONE,
      sources: PRACTICE_SALES_SOURCES.map((s) => ({ ...s })),
      receipts: [],
      authorized: true,
    };
  }
  return {
    fromDate: PRACTICE_SALES_DATE,
    toDate: PRACTICE_SALES_DATE,
    timeZone: PRACTICE_SALES_TIME_ZONE,
    sources: PRACTICE_SALES_SOURCES.map((s) => ({ ...s })),
    receipts: PRACTICE_SALES_RECEIPTS.map((r) => ({ ...r })),
    authorized: true,
  };
}

export {
  CHANNELS,
  SALES_EXPLAIN_BOUNDARY,
  type Channel,
  type ChannelSalesBreakdown,
  type DuplicateReceiptNote,
  type ExplainedReceipt,
  type SalesExplainBoundary,
  type SalesReceiptInput,
  type SalesReportingSource,
  type SalesTotalExplanation,
};

export type SalesChannelFilter = "all" | Channel;

export interface SalesReportSnapshot {
  readonly shopId: string;
  readonly shopName: string;
  readonly itemId: string;
  readonly fromDate: string;
  readonly toDate: string;
  readonly timeZone: string;
  readonly sources: readonly SalesReportingSource[];
  readonly receipts: readonly SalesReceiptInput[];
  readonly lastSyncedAt: number | null;
  readonly offline: boolean;
  readonly refreshFailed: boolean;
  readonly retrievalFailed: boolean;
  readonly retrievalError: string | null;
  readonly authorized: boolean;
}

export interface SalesChartBar {
  readonly channel: Channel;
  readonly count: number;
  readonly totalSatang: number;
  readonly formattedTotal: string;
  readonly shareBps: number;
  /** Whole or tenth-of-a-percent string computed strictly via integer arithmetic (e.g. `"35.6"` or `"0"`). */
  readonly sharePercentText: string;
}

export interface SalesReportViewModel {
  readonly explanation: SalesTotalExplanation;
  readonly formattedTotal: string | null;
  readonly channelFilter: SalesChannelFilter;
  readonly filteredReceipts: readonly ExplainedReceipt[];
  readonly filteredTotalSatang: number | null;
  readonly formattedFilteredTotal: string | null;
  readonly chartBars: readonly SalesChartBar[];
  readonly chartTotalSatang: number | null;
  readonly formattedChartTotal: string | null;
  readonly boundary: SalesExplainBoundary;
}

export interface SalesReturnTarget {
  readonly shopId: string;
  readonly itemId: string;
  readonly channelFilter: SalesChannelFilter;
  readonly scrollTop: number;
  readonly receiptId: string;
  readonly chartVisible: boolean;
}

export type ReceiptSourceInspection =
  | {
      readonly allowed: true;
      readonly receipt: ExplainedReceipt;
      readonly source: SalesReportingSource;
      readonly maskedExcerpt: string;
      readonly utcIso: string;
      readonly duplicateCount: number;
    }
  | {
      readonly allowed: false;
      readonly reason: "restricted" | "missing";
      readonly receiptId: string;
    };

export type SalesRefreshResult =
  | {
      readonly ok: true;
      readonly sources: readonly SalesReportingSource[];
      readonly receipts: readonly SalesReceiptInput[];
      readonly at: number;
      readonly authorized?: boolean;
    }
  | {
      readonly ok: false;
      readonly offline: boolean;
      readonly reason: string;
    };

export const MAX_SALES_CACHE_SHOPS = 24;
export const MAX_SALES_ITEMS_PER_SHOP = 30;
export const MAX_SALES_RETURN_TARGETS = 40;

/** Format integer satang with two decimals via `@manut/format` (`414_000` -> `฿4,140.00`), or `null` when absent/invalid. */
export function formatSatangAlways(satang: number | null | undefined): string | null {
  if (typeof satang !== "number" || !Number.isSafeInteger(satang) || satang < 0) return null;
  return formatMoney(satang, { always: true });
}

/** Integer basis points (0..10000) to human percent text (`3557` -> `"35.6"`, `0` -> `"0"`) using integer math only. */
export function formatSharePercent(shareBps: number): string {
  if (!Number.isSafeInteger(shareBps) || shareBps <= 0) return "0";
  const clamped = Math.min(10_000, shareBps);
  const tenths = Math.floor((clamped + 5) / 10);
  const whole = Math.floor(tenths / 10);
  const frac = tenths % 10;
  return frac === 0 ? String(whole) : `${whole}.${frac}`;
}

/** Whether a MadeItem is a sales/invoice summary that supports receipt-level total explanation. */
export function isSalesSummaryItem(item: Pick<MadeItem, "id" | "kind" | "who" | "title">): boolean {
  if (item.who !== "ton") return false;
  if (item.kind === "file") return true;
  return /\b(sales|invoice|invoices|books|receipt|receipts)\b/i.test(item.title);
}

/** Build a synthetic 12-receipt sales snapshot (414,000 satang = ฿4,140.00) or workspace-scoped Practice snapshot. */
export function createSyntheticSalesSnapshot(
  shopId: string,
  shopName: string,
  itemId: string,
  overrides: Partial<SalesReportSnapshot> = {},
): SalesReportSnapshot {
  const feed = practiceSalesFeed(shopId);
  return {
    shopId,
    shopName,
    itemId,
    fromDate: feed.fromDate,
    toDate: feed.toDate,
    timeZone: feed.timeZone,
    sources: feed.sources,
    receipts: feed.receipts,
    lastSyncedAt: Date.UTC(2026, 11, 22, 1, 0, 0),
    offline: false,
    refreshFailed: false,
    retrievalFailed: false,
    retrievalError: null,
    authorized: feed.authorized,
    ...overrides,
  };
}

/** Convenience fixture exporting the exact 12 synthetic receipts (414,000 satang) for unit tests. */
export const SYNTHETIC_TWELVE_RECEIPTS_FIXTURE = Object.freeze({
  date: PRACTICE_SALES_DATE,
  timeZone: PRACTICE_SALES_TIME_ZONE,
  sources: PRACTICE_SALES_SOURCES,
  receipts: PRACTICE_SALES_RECEIPTS,
});

/** Project one verified snapshot and active channel filter into a unified view model where text summary, HTML table,
 *  and optional chart strictly agree on the same deduplicated integer satang arithmetic. */
export function buildSalesReportViewModel(
  snapshot: SalesReportSnapshot,
  channelFilter: SalesChannelFilter = "all",
): SalesReportViewModel {
  // Permission loss fails closed: downgrade included sources to restricted and withhold all raw receipts.
  const effectiveSources: SalesReportingSource[] = snapshot.authorized
    ? [...snapshot.sources]
    : snapshot.sources.map((src) =>
        src.status === "included" ? { ...src, status: "restricted" as const } : { ...src },
      );
  const effectiveReceipts: readonly SalesReceiptInput[] = snapshot.authorized ? snapshot.receipts : [];

  const explanation = explainSalesTotal(effectiveReceipts, {
    shopId: snapshot.shopId,
    shopName: snapshot.shopName,
    fromDate: snapshot.fromDate,
    toDate: snapshot.toDate,
    timeZone: snapshot.timeZone || DEFAULT_TIME_ZONE,
    sources: effectiveSources,
    retrievalFailed: snapshot.retrievalFailed,
    retrievalError: snapshot.retrievalError ?? undefined,
  });

  const formattedTotal = formatSatangAlways(explanation.totalSatang);
  const filteredReceipts =
    channelFilter === "all"
      ? explanation.receipts
      : explanation.receipts.filter((r) => r.channel === channelFilter);

  const filteredTotalSatang =
    explanation.status === "failed"
      ? null
      : filteredReceipts.reduce((sum, r) => sum + r.amountSatang, 0);
  const formattedFilteredTotal = formatSatangAlways(filteredTotalSatang);

  const chartBars: SalesChartBar[] = explanation.byChannel.map((entry) => ({
    channel: entry.channel,
    count: entry.count,
    totalSatang: entry.totalSatang,
    formattedTotal: formatSatangAlways(entry.totalSatang) ?? formatMoney(0, { always: true }),
    shareBps: entry.shareBps,
    sharePercentText: formatSharePercent(entry.shareBps),
  }));

  const chartTotalSatang =
    explanation.status === "failed"
      ? null
      : chartBars.reduce((sum, bar) => sum + bar.totalSatang, 0);
  const formattedChartTotal = formatSatangAlways(chartTotalSatang);

  return {
    explanation,
    formattedTotal,
    channelFilter,
    filteredReceipts,
    filteredTotalSatang,
    formattedFilteredTotal,
    chartBars,
    chartTotalSatang,
    formattedChartTotal,
    boundary: SALES_EXPLAIN_BOUNDARY,
  };
}

/** Resolve source inspection for a single receipt: masks secrets and fails closed when unauthorized or restricted. */
export function resolveReceiptSource(
  receipt: ExplainedReceipt,
  snapshot: SalesReportSnapshot,
): ReceiptSourceInspection {
  if (!snapshot.authorized) {
    return { allowed: false, reason: "restricted", receiptId: receipt.id };
  }
  const source = snapshot.sources.find((s) => s.id === receipt.sourceId);
  if (!source) {
    return { allowed: false, reason: "missing", receiptId: receipt.id };
  }
  if (source.status === "restricted") {
    return { allowed: false, reason: "restricted", receiptId: receipt.id };
  }
  if (source.status !== "included") {
    return { allowed: false, reason: "missing", receiptId: receipt.id };
  }
  const raw = receipt.sourceExcerpt || receipt.summary || `${source.name} · ${receipt.id}`;
  return {
    allowed: true,
    receipt,
    source,
    maskedExcerpt: maskSecrets(raw).replace(/\s+/g, " ").trim().slice(0, 240),
    utcIso: new Date(receipt.at).toISOString(),
    duplicateCount: receipt.occurrences,
  };
}

/** Apply an online or offline refresh result: preserves the last-known verified total when an offline refresh fails,
 *  and keeps initial retrieval failures strictly in the `retrievalFailed` state (never ฿0.00). */
export function applySalesRefreshResult(
  previous: SalesReportSnapshot | null,
  base: Pick<SalesReportSnapshot, "shopId" | "shopName" | "itemId" | "fromDate" | "toDate" | "timeZone" | "sources" | "authorized">,
  result: SalesRefreshResult,
): SalesReportSnapshot {
  if (result.ok) {
    return {
      shopId: base.shopId,
      shopName: base.shopName,
      itemId: base.itemId,
      fromDate: base.fromDate,
      toDate: base.toDate,
      timeZone: base.timeZone,
      sources: result.sources,
      receipts: result.receipts,
      lastSyncedAt: result.at,
      offline: false,
      refreshFailed: false,
      retrievalFailed: false,
      retrievalError: null,
      authorized: result.authorized ?? base.authorized,
    };
  }
  if (previous && !previous.retrievalFailed && previous.shopId === base.shopId && previous.itemId === base.itemId) {
    return {
      ...previous,
      offline: result.offline,
      refreshFailed: true,
      retrievalError: result.reason,
    };
  }
  return {
    shopId: base.shopId,
    shopName: base.shopName,
    itemId: base.itemId,
    fromDate: base.fromDate,
    toDate: base.toDate,
    timeZone: base.timeZone,
    sources: base.sources,
    receipts: [],
    lastSyncedAt: null,
    offline: result.offline,
    refreshFailed: false,
    retrievalFailed: true,
    retrievalError: result.reason,
    authorized: base.authorized,
  };
}

// ---- Bounded workspace-scoped cache with sign-out cleanup ------------------------------------------------------

const snapshotCache = new Map<string, Map<string, SalesReportSnapshot>>();
const returnTargets = new Map<string, SalesReturnTarget>();
let trackedGen = draftGen();

function setBounded<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function syncGen(): void {
  const gen = draftGen();
  if (gen !== trackedGen) {
    snapshotCache.clear();
    returnTargets.clear();
    trackedGen = gen;
  }
}

/** Clear all cached sales snapshots and return targets (deliberate sign-out and tests). */
export function clearSalesExplainCache(): void {
  snapshotCache.clear();
  returnTargets.clear();
  trackedGen = draftGen();
}

onDraftGen(clearSalesExplainCache);
onShopMoved(() => {
  // Return targets belong to the open viewing context; drop them when switching workspaces so focus/scroll never cross shops.
  returnTargets.clear();
});

export function rememberSalesSnapshot(
  snapshot: SalesReportSnapshot,
  startedGen: number = draftGen(),
): void {
  syncGen();
  if (startedGen !== draftGen() || !snapshot.shopId || !snapshot.itemId) return;
  const perShop = snapshotCache.get(snapshot.shopId) ?? new Map<string, SalesReportSnapshot>();
  setBounded(perShop, snapshot.itemId, snapshot, MAX_SALES_ITEMS_PER_SHOP);
  setBounded(snapshotCache, snapshot.shopId, perShop, MAX_SALES_CACHE_SHOPS);
}

export function readSalesSnapshot(shopId: string, itemId: string): SalesReportSnapshot | null {
  syncGen();
  if (!shopId || !itemId) return null;
  return snapshotCache.get(shopId)?.get(itemId) ?? null;
}

const returnKey = (shopId: string, itemId: string) => `${shopId}\u0000${itemId}`;

export function saveSalesReturnTarget(target: SalesReturnTarget): void {
  syncGen();
  if (!target.shopId || !target.itemId) return;
  setBounded(returnTargets, returnKey(target.shopId, target.itemId), target, MAX_SALES_RETURN_TARGETS);
}

export function readSalesReturnTarget(shopId: string, itemId: string): SalesReturnTarget | null {
  syncGen();
  if (!shopId || !itemId) return null;
  return returnTargets.get(returnKey(shopId, itemId)) ?? null;
}

export function clearSalesReturnTarget(shopId: string, itemId: string): void {
  syncGen();
  returnTargets.delete(returnKey(shopId, itemId));
}
