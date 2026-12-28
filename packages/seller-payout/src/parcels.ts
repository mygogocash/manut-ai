// Pure parcel-attention classification and deterministic carrier message drafting (item 406).
//
// Rules:
// - Reads order lines already parsed through the local reader (`seller_files.rs`), using optional parcel columns
//   when present: status, ship-by date, shipped date, delivered date, carrier, tracking number, and
//   return status. Never guesses missing columns; reports header-level missing columns without hiding
//   gaps across multiple files.
// - Four independent lists (an order can sit in more than one list):
//   1. To send within 24 hours (`to_send_24h`)
//   2. Sent, not delivered after N days (`sent_not_delivered`, default 5)
//   3. Delivered, not in the income file after N days (`delivered_not_in_income`, default 14)
//   4. Returns on their way back (`returns_in_transit`)
// - Every list reports how old the order file is (`fileAgeMs` / `oldestFileAgeMs`). Staleness is
//   enforced per record (> 24 hours stops calling that record late even when another fresh file is loaded).
// - Delivered-but-unpaid checks income-file presence per marketplace so a Shopee income file never
//   flags Lazada delivered orders as unpaid.
// - Carrier messages are drafted deterministically from facts only (no buyer details, no AI model,
//   no network calls, no Thai polite particles).

import { orderKey, type Marketplace, type OrderKey, type OrderLine, type PayoutFile } from "./types";

export const DAY_MS = 24 * 60 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;
export const DEFAULT_SENT_NOT_DELIVERED_DAYS = 5;
export const DEFAULT_DELIVERED_UNPAID_DAYS = 14;
export const SEND_WITHIN_MS = 24 * HOUR_MS;
export const PARCEL_FILE_STALE_MS = 24 * HOUR_MS;

export const PARCEL_COLUMNS = [
  "orderStatus",
  "shipByDate",
  "shippedDate",
  "deliveredDate",
  "carrier",
  "trackingNumber",
] as const;

export type ParcelColumn = (typeof PARCEL_COLUMNS)[number];
export type ParcelHeaderColumn = ParcelColumn | "returnStatus";

export type ParcelListId =
  | "to_send_24h"
  | "sent_not_delivered"
  | "delivered_not_in_income"
  | "returns_in_transit";

/** Order line carrying optional parcel tracking fields read through the local reader (never buyer personal details). */
export interface ParcelOrderLine extends OrderLine {
  readonly orderStatus?: string;
  readonly shipByAt?: number;
  readonly shippedAt?: number;
  readonly deliveredAt?: number;
  readonly carrier?: string;
  readonly trackingNumber?: string;
  readonly returnStatus?: string;
}

/** One imported marketplace order export file. */
export interface ParcelOrderFile {
  readonly fileId: string;
  readonly fileName: string;
  readonly importedAt: number;
  /** Statement/export or file modified timestamp in epoch ms when available. */
  readonly exportedAt?: number;
  readonly marketplace: Marketplace;
  readonly lines: readonly ParcelOrderLine[];
  /** Explicit parcel/return columns matched in the file headers; inferred from lines only when omitted. */
  readonly presentColumns?: readonly ParcelHeaderColumn[];
}

/** Income file input with optional marketplace metadata (needed when an income export has 0 orders). */
export interface ParcelIncomeFile extends PayoutFile {
  readonly marketplace?: Marketplace;
}

/** Deduplicated order-level parcel view built from the newest order file carrying each order. */
export interface ParcelOrderRecord {
  readonly key: OrderKey;
  readonly marketplace: Marketplace;
  readonly orderId: string;
  readonly fileId: string;
  readonly fileName: string;
  readonly fileTimestampMs: number;
  readonly orderStatus: string | null;
  readonly shipByAt: number | null;
  readonly shippedAt: number | null;
  readonly deliveredAt: number | null;
  readonly carrier: string | null;
  readonly trackingNumber: string | null;
  readonly returnStatus: string | null;
  readonly itemCount: number;
  readonly grossSatang: number;
  readonly productNames: readonly string[];
}

export interface ParcelAttentionItem {
  readonly record: ParcelOrderRecord;
  readonly listId: ParcelListId;
  /** Always false once the record's source file is older than 24 hours. */
  readonly isLate: boolean;
  /** True for `to_send_24h` when ship-by time has already passed (and record's file is fresh). */
  readonly overdue: boolean;
  /** Signed hours until ship-by time for `to_send_24h` (negative when overdue). */
  readonly hoursUntilShipBy: number | null;
  /** Whole elapsed days for `sent_not_delivered` or `delivered_not_in_income`. */
  readonly daysElapsed: number | null;
  /** Other attention lists that this exact order also sits in. */
  readonly alsoInLists: readonly ParcelListId[];
}

export interface ParcelListResult {
  readonly id: ParcelListId;
  readonly items: readonly ParcelAttentionItem[];
  readonly fileAgeMs: number | null;
  readonly oldestFileAgeMs: number | null;
  readonly isStale: boolean;
  readonly hasStaleFiles: boolean;
  readonly suppressedBecauseStale: boolean;
  readonly missingColumns: readonly ParcelColumn[];
  readonly needsIncomeFile: boolean;
  readonly missingIncomeMarketplaces: readonly Marketplace[];
}

export interface ParcelsAttentionInput {
  readonly orderFiles: readonly ParcelOrderFile[];
  readonly incomeFiles?: readonly ParcelIncomeFile[];
  /** Optional direct set of income order keys when caller already reconciled income files. */
  readonly incomeOrderKeys?: ReadonlySet<OrderKey>;
  readonly nowMs: number;
  readonly sentNotDeliveredDays?: number;
  readonly deliveredUnpaidDays?: number;
}

export interface ParcelsAttentionResult {
  readonly hasOrderFiles: boolean;
  readonly hasIncomeFiles: boolean;
  readonly newestOrderFileAtMs: number | null;
  readonly oldestOrderFileAtMs: number | null;
  readonly fileAgeMs: number | null;
  readonly oldestFileAgeMs: number | null;
  readonly isStale: boolean;
  readonly hasStaleFiles: boolean;
  readonly sentNotDeliveredDays: number;
  readonly deliveredUnpaidDays: number;
  readonly presentColumns: readonly ParcelColumn[];
  readonly missingColumns: readonly ParcelColumn[];
  readonly lists: {
    readonly toSend24h: ParcelListResult;
    readonly sentNotDelivered: ParcelListResult;
    readonly deliveredNotInIncome: ParcelListResult;
    readonly returnsInTransit: ParcelListResult;
  };
  readonly multiListOrderKeys: readonly OrderKey[];
  readonly allOrders: readonly ParcelOrderRecord[];
}

const CANCELLED_RE = /\bcancel(?:led|ed)?\b|\bvoid\b|ยกเลิก/i;
const NOT_DELIVERED_RE = /\b(?:not|un)[\s_-]*delivered\b|ยังไม่(?:ได้)?(?:ส่งมอบ|จัดส่งสำเร็จ)/i;
const DELIVERED_RE = /\bdelivered\b|\bcompleted?\b|จัดส่งสำเร็จ|ส่งมอบสำเร็จ|สำเร็จแล้ว|เสร็จสิ้น/i;
const COMPLETED_RE = /\bcompleted?\b|สำเร็จแล้ว|เสร็จสิ้น/i;
const UNSHIPPED_RE =
  /\bto[\s_-]*ship\b|\bawaiting[\s_-]*(?:shipment|collection|pickup)\b|\bpending\b|\bunpaid\b|\bready[\s_-]*to[\s_-]*ship\b|ที่ต้องจัดส่ง|รอจัดส่ง/i;
const SHIPPED_RE =
  /\bshipped\b|\bin[\s_-]*transit\b|\bon[\s_-]*the[\s_-]*way\b|\bto[\s_-]*receive\b|\bdispatched\b|กำลังจัดส่ง|จัดส่งแล้ว|อยู่ระหว่างจัดส่ง|ที่ต้องได้รับ/i;
const RETURN_DONE_RE =
  /\breturn(?:ed)?[\s_-]*(?:\/[\s_-]*refund)?[\s_-]*(?:completed?|received|delivered|closed|rejected|cancelled|canceled|paid|refunded)\b|\brefund[\s_-]*(?:completed?|approved|closed|rejected|cancelled|canceled|paid)\b|\bnone\b|ได้รับคืนแล้ว|คืนเงินสำเร็จ|คืนเงินแล้ว|ปิดเคส|ยกเลิกการคืน|ปฏิเสธ(?:การคืน|คืนเงิน)?/i;
const RETURN_ACTIVE_RE =
  /\breturn(?:ing)?[\s_-]*(?:in[\s_-]*transit|on[\s_-]*the[\s_-]*way|to[\s_-]*seller|back|shipped|sent)\b|\bshipped[\s_-]*back\b|\bfailed[\s_-]*delivery\b|\brts\b|กำลังส่งคืน|พัสดุตีกลับ|กำลังตีกลับ|ส่งคืนระหว่างทาง|ตีกลับ/i;
const RETURN_STATUS_WORD_RE = /\breturn\b|คืนสินค้า|ตีกลับ/i;

function cleanText(raw: string | undefined | null): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function sanitizeSingleLine(raw: string | null | undefined, maxLen = 120): string {
  if (!raw) return "";
  return raw
    .replace(/[\r\n\t\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function clampDays(raw: number | undefined, fallback: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
  const n = Math.floor(raw);
  if (n < 1) return 1;
  if (n > 365) return 365;
  return n;
}

function fileTimestamp(file: ParcelOrderFile): number {
  if (typeof file.exportedAt === "number" && Number.isFinite(file.exportedAt)) {
    return file.exportedAt;
  }
  return file.importedAt;
}

function isCancelledStatus(status: string | null): boolean {
  if (!status) return false;
  return CANCELLED_RE.test(status);
}

function isDeliveredStatus(status: string | null): boolean {
  if (!status) return false;
  if (NOT_DELIVERED_RE.test(status)) return false;
  return DELIVERED_RE.test(status);
}

function isShippedStatus(status: string | null): boolean {
  if (!status) return false;
  return SHIPPED_RE.test(status);
}

function isExplicitlyNotDelivered(status: string | null): boolean {
  if (!status) return false;
  if (NOT_DELIVERED_RE.test(status)) return true;
  if (isDeliveredStatus(status)) return false;
  return UNSHIPPED_RE.test(status) || SHIPPED_RE.test(status);
}

function isPairReturnOnWayBack(rs: string | null, os: string | null): boolean {
  // Check terminal/closed return markers across BOTH fields first so a completed/rejected return
  // or a TikTok `Cancelation/Return Type = "Return/Refund"` on a closed order is never flagged in-transit.
  if (rs && (RETURN_DONE_RE.test(rs) || rs === "-")) return false;
  if (os && RETURN_DONE_RE.test(os)) return false;

  if (rs && RETURN_ACTIVE_RE.test(rs)) return true;
  if (os && RETURN_ACTIVE_RE.test(os)) return true;
  if (rs && RETURN_STATUS_WORD_RE.test(rs)) {
    // Bare "Return" / "Return/Refund" category without transit wording is not in-transit on completed/cancelled orders.
    if (os && (COMPLETED_RE.test(os) || isCancelledStatus(os))) return false;
    return true;
  }
  return false;
}

function isReturnOnWayBack(record: ParcelOrderRecord): boolean {
  return isPairReturnOnWayBack(record.returnStatus, record.orderStatus);
}

function filePresentHeaderSet(file: ParcelOrderFile): Set<ParcelHeaderColumn> {
  const found = new Set<ParcelHeaderColumn>();
  if (Array.isArray(file.presentColumns) && file.presentColumns.length > 0) {
    for (const c of file.presentColumns) found.add(c);
    return found;
  }
  for (const line of file.lines) {
    if (cleanText(line.orderStatus) !== null) found.add("orderStatus");
    if (typeof line.shipByAt === "number" && Number.isFinite(line.shipByAt)) found.add("shipByDate");
    if (typeof line.shippedAt === "number" && Number.isFinite(line.shippedAt)) found.add("shippedDate");
    if (typeof line.deliveredAt === "number" && Number.isFinite(line.deliveredAt)) found.add("deliveredDate");
    if (cleanText(line.carrier) !== null) found.add("carrier");
    if (cleanText(line.trackingNumber) !== null) found.add("trackingNumber");
    if (cleanText(line.returnStatus) !== null) found.add("returnStatus");
  }
  return found;
}

function summarizePresentColumns(orderFiles: readonly ParcelOrderFile[]): {
  presentSet: Set<ParcelColumn>;
  allFilesCanCheckReturns: boolean;
} {
  if (orderFiles.length === 0) {
    return { presentSet: new Set(), allFilesCanCheckReturns: true };
  }
  const perFile = orderFiles.map(filePresentHeaderSet);
  // Intersection across files: a column missing from ANY loaded order file stays flagged missing.
  const presentSet = new Set<ParcelColumn>();
  for (const col of PARCEL_COLUMNS) {
    if (perFile.every((s) => s.has(col))) {
      presentSet.add(col);
    }
  }
  const allFilesCanCheckReturns = perFile.every((s) => s.has("returnStatus") || s.has("orderStatus"));
  return { presentSet, allFilesCanCheckReturns };
}

function parseMarketplaceFromKey(key: OrderKey): Marketplace | null {
  const sep = key.indexOf(":");
  if (sep <= 0) return null;
  const prefix = key.slice(0, sep);
  if (prefix === "shopee" || prefix === "lazada" || prefix === "tiktok") return prefix;
  return null;
}

function isLineDelivered(line: ParcelOrderLine): boolean {
  const os = cleanText(line.orderStatus);
  if (isExplicitlyNotDelivered(os)) return false;
  return (typeof line.deliveredAt === "number" && Number.isFinite(line.deliveredAt)) || isDeliveredStatus(os);
}

function aggregateOrders(orderFiles: readonly ParcelOrderFile[]): ParcelOrderRecord[] {
  // Sort files oldest -> newest so newer files replace older snapshots of the same order.
  const indexed = orderFiles.map((file, idx) => ({ file, idx, ts: fileTimestamp(file) }));
  indexed.sort((a, b) => a.ts - b.ts || a.file.importedAt - b.file.importedAt || a.idx - b.idx);

  const byKey = new Map<OrderKey, ParcelOrderRecord>();

  for (const { file, ts } of indexed) {
    const fileGroups = new Map<OrderKey, ParcelOrderLine[]>();
    for (const line of file.lines) {
      const oid = cleanText(line.orderId);
      if (!oid) continue;
      const key = orderKey(line.marketplace, oid);
      let arr = fileGroups.get(key);
      if (!arr) {
        arr = [];
        fileGroups.set(key, arr);
      }
      arr.push(line);
    }

    for (const [key, lines] of fileGroups) {
      const first = lines[0]!;
      const nonCancelled = lines.filter((l) => !isCancelledStatus(cleanText(l.orderStatus)));
      const activeLines = nonCancelled.length > 0 ? nonCancelled : lines;
      const allActiveDelivered = nonCancelled.length > 0 && nonCancelled.every(isLineDelivered);

      let orderStatus: string | null = null;
      if (nonCancelled.length === 0) {
        for (const l of lines) {
          const s = cleanText(l.orderStatus);
          if (s) {
            orderStatus = s;
            break;
          }
        }
      } else {
        // Prefer an active (non-delivered) status when a multi-line order is only partially delivered.
        for (const l of nonCancelled) {
          const s = cleanText(l.orderStatus);
          if (s && !isLineDelivered(l)) {
            orderStatus = s;
            break;
          }
        }
        if (orderStatus === null) {
          for (const l of nonCancelled) {
            const s = cleanText(l.orderStatus);
            if (s) {
              orderStatus = s;
              break;
            }
          }
        }
      }

      let shipByAt: number | null = null;
      let shippedAt: number | null = null;
      let deliveredAt: number | null = null;
      let carrier: string | null = null;
      let trackingNumber: string | null = null;
      let returnStatus: string | null = null;
      let itemCount = 0;
      let grossSatang = 0;
      const names = new Set<string>();

      for (const l of activeLines) {
        if (typeof l.shipByAt === "number" && Number.isFinite(l.shipByAt)) {
          shipByAt = shipByAt === null ? l.shipByAt : Math.min(shipByAt, l.shipByAt);
        }
        if (typeof l.shippedAt === "number" && Number.isFinite(l.shippedAt)) {
          shippedAt = shippedAt === null ? l.shippedAt : Math.min(shippedAt, l.shippedAt);
        }
        if (allActiveDelivered && typeof l.deliveredAt === "number" && Number.isFinite(l.deliveredAt)) {
          deliveredAt = deliveredAt === null ? l.deliveredAt : Math.max(deliveredAt, l.deliveredAt);
        }
        if (carrier === null) carrier = cleanText(l.carrier);
        if (trackingNumber === null) trackingNumber = cleanText(l.trackingNumber);
      }

      // Inspect every line for an active return so an earlier "None" line never hides a returned SKU.
      for (const l of lines) {
        const rs = cleanText(l.returnStatus);
        const os = cleanText(l.orderStatus);
        if (isPairReturnOnWayBack(rs, os)) {
          returnStatus = rs ?? os;
          break;
        }
      }
      if (returnStatus === null) {
        for (const l of lines) {
          const rs = cleanText(l.returnStatus);
          if (rs) {
            returnStatus = rs;
            break;
          }
        }
      }

      for (const l of lines) {
        if (Number.isSafeInteger(l.quantity) && l.quantity > 0) itemCount += l.quantity;
        if (Number.isSafeInteger(l.grossSatang) && l.grossSatang > 0) grossSatang += l.grossSatang;
        const pn = cleanText(l.productName);
        if (pn) names.add(pn);
      }

      byKey.set(key, {
        key,
        marketplace: first.marketplace,
        orderId: first.orderId.trim(),
        fileId: file.fileId,
        fileName: file.fileName,
        fileTimestampMs: ts,
        orderStatus,
        shipByAt,
        shippedAt,
        deliveredAt,
        carrier,
        trackingNumber,
        returnStatus,
        itemCount: itemCount > 0 ? itemCount : lines.length,
        grossSatang,
        productNames: [...names],
      });
    }
  }

  return [...byKey.values()];
}

/** Classify orders from local order files (and optional income files) into the four parcel-attention lists. */
export function buildParcelsAttention(input: ParcelsAttentionInput): ParcelsAttentionResult {
  const sentNotDeliveredDays = clampDays(input.sentNotDeliveredDays, DEFAULT_SENT_NOT_DELIVERED_DAYS);
  const deliveredUnpaidDays = clampDays(input.deliveredUnpaidDays, DEFAULT_DELIVERED_UNPAID_DAYS);

  const incomeKeys = new Set<OrderKey>(input.incomeOrderKeys ?? []);
  const incomeMarketplaces = new Set<Marketplace>();
  if (input.incomeOrderKeys) {
    for (const k of input.incomeOrderKeys) {
      const m = parseMarketplaceFromKey(k);
      if (m) incomeMarketplaces.add(m);
    }
  }
  if (input.incomeFiles) {
    for (const f of input.incomeFiles) {
      if (f.marketplace) incomeMarketplaces.add(f.marketplace);
      for (const o of f.orders) {
        incomeMarketplaces.add(o.marketplace);
        const oid = cleanText(o.orderId);
        if (oid) incomeKeys.add(orderKey(o.marketplace, oid));
      }
    }
  }
  const hasIncomeFiles = Boolean(
    (input.incomeFiles && input.incomeFiles.length > 0) ||
      (input.incomeOrderKeys && input.incomeOrderKeys.size > 0),
  );

  const hasOrderFiles = input.orderFiles.length > 0;
  const orderMarketplaces = new Set<Marketplace>();
  let newestOrderFileAtMs: number | null = null;
  let oldestOrderFileAtMs: number | null = null;
  for (const f of input.orderFiles) {
    orderMarketplaces.add(f.marketplace);
    const ts = fileTimestamp(f);
    if (newestOrderFileAtMs === null || ts > newestOrderFileAtMs) {
      newestOrderFileAtMs = ts;
    }
    if (oldestOrderFileAtMs === null || ts < oldestOrderFileAtMs) {
      oldestOrderFileAtMs = ts;
    }
  }
  const fileAgeMs = newestOrderFileAtMs !== null ? Math.max(0, input.nowMs - newestOrderFileAtMs) : null;
  const oldestFileAgeMs = oldestOrderFileAtMs !== null ? Math.max(0, input.nowMs - oldestOrderFileAtMs) : null;
  const isStale = fileAgeMs !== null && fileAgeMs > PARCEL_FILE_STALE_MS;
  const hasStaleFiles = oldestFileAgeMs !== null && oldestFileAgeMs > PARCEL_FILE_STALE_MS;

  const missingIncomeMarketplaces = [...orderMarketplaces]
    .filter((m) => !incomeMarketplaces.has(m))
    .sort();

  const { presentSet, allFilesCanCheckReturns } = summarizePresentColumns(input.orderFiles);
  const presentColumns = PARCEL_COLUMNS.filter((c) => presentSet.has(c));
  const missingColumns = hasOrderFiles ? PARCEL_COLUMNS.filter((c) => !presentSet.has(c)) : [];

  const allOrders = aggregateOrders(input.orderFiles);

  type RawEntry = Omit<ParcelAttentionItem, "alsoInLists">;
  const rawToSend: RawEntry[] = [];
  const rawSentLate: RawEntry[] = [];
  const rawDeliveredUnpaid: RawEntry[] = [];
  const rawReturns: RawEntry[] = [];

  for (const record of allOrders) {
    const recordStale = Math.max(0, input.nowMs - record.fileTimestampMs) > PARCEL_FILE_STALE_MS;
    const cancelled = isCancelledStatus(record.orderStatus);
    const explicitlyNotDelivered = isExplicitlyNotDelivered(record.orderStatus);
    const delivered = !explicitlyNotDelivered && (record.deliveredAt !== null || isDeliveredStatus(record.orderStatus));
    const shipped = record.shippedAt !== null || isShippedStatus(record.orderStatus);

    // 1. To send within 24 hours (suppressed for records from stale > 24h files)
    if (
      !recordStale &&
      !cancelled &&
      !delivered &&
      !shipped &&
      record.shipByAt !== null &&
      record.shipByAt <= input.nowMs + SEND_WITHIN_MS
    ) {
      const diffMs = record.shipByAt - input.nowMs;
      const overdue = diffMs < 0;
      rawToSend.push({
        record,
        listId: "to_send_24h",
        isLate: overdue,
        overdue,
        hoursUntilShipBy: Math.floor(diffMs / HOUR_MS),
        daysElapsed: null,
      });
    }

    // 2. Sent, not delivered after N days (suppressed for records from stale > 24h files)
    if (
      !recordStale &&
      !cancelled &&
      !delivered &&
      record.shippedAt !== null &&
      input.nowMs - record.shippedAt >= sentNotDeliveredDays * DAY_MS
    ) {
      const daysElapsed = Math.floor((input.nowMs - record.shippedAt) / DAY_MS);
      rawSentLate.push({
        record,
        listId: "sent_not_delivered",
        isLate: true,
        overdue: false,
        hoursUntilShipBy: null,
        daysElapsed,
      });
    }

    // 3. Delivered, not in the income file after N days (checked per marketplace; suppressed when record's file is stale)
    if (
      !recordStale &&
      incomeMarketplaces.has(record.marketplace) &&
      !cancelled &&
      delivered &&
      record.deliveredAt !== null &&
      input.nowMs - record.deliveredAt >= deliveredUnpaidDays * DAY_MS &&
      !incomeKeys.has(record.key)
    ) {
      const daysElapsed = Math.floor((input.nowMs - record.deliveredAt) / DAY_MS);
      rawDeliveredUnpaid.push({
        record,
        listId: "delivered_not_in_income",
        isLate: true,
        overdue: false,
        hoursUntilShipBy: null,
        daysElapsed,
      });
    }

    // 4. Returns on their way back (independent of lists 1-3; never marked late)
    if (isReturnOnWayBack(record)) {
      rawReturns.push({
        record,
        listId: "returns_in_transit",
        isLate: false,
        overdue: false,
        hoursUntilShipBy: null,
        daysElapsed: null,
      });
    }
  }

  rawToSend.sort(
    (a, b) =>
      (a.record.shipByAt ?? Infinity) - (b.record.shipByAt ?? Infinity) ||
      a.record.orderId.localeCompare(b.record.orderId),
  );
  rawSentLate.sort(
    (a, b) =>
      (a.record.shippedAt ?? Infinity) - (b.record.shippedAt ?? Infinity) ||
      a.record.orderId.localeCompare(b.record.orderId),
  );
  rawDeliveredUnpaid.sort(
    (a, b) =>
      (a.record.deliveredAt ?? Infinity) - (b.record.deliveredAt ?? Infinity) ||
      a.record.orderId.localeCompare(b.record.orderId),
  );
  rawReturns.sort((a, b) => a.record.orderId.localeCompare(b.record.orderId));

  // Track orders sitting in more than one list.
  const membership = new Map<OrderKey, ParcelListId[]>();
  const register = (items: readonly RawEntry[]) => {
    for (const item of items) {
      let list = membership.get(item.record.key);
      if (!list) {
        list = [];
        membership.set(item.record.key, list);
      }
      if (!list.includes(item.listId)) list.push(item.listId);
    }
  };
  register(rawToSend);
  register(rawSentLate);
  register(rawDeliveredUnpaid);
  register(rawReturns);

  const attachOverlap = (items: readonly RawEntry[]): ParcelAttentionItem[] =>
    items.map((item) => ({
      ...item,
      alsoInLists: (membership.get(item.record.key) ?? []).filter((id) => id !== item.listId),
    }));

  const multiListOrderKeys: OrderKey[] = [];
  for (const [k, listIds] of membership) {
    if (listIds.length >= 2) multiListOrderKeys.push(k);
  }
  multiListOrderKeys.sort();

  const missingFor = (required: readonly ParcelColumn[]): ParcelColumn[] =>
    hasOrderFiles ? required.filter((c) => !presentSet.has(c)) : [];

  return {
    hasOrderFiles,
    hasIncomeFiles,
    newestOrderFileAtMs,
    oldestOrderFileAtMs,
    fileAgeMs,
    oldestFileAgeMs,
    isStale,
    hasStaleFiles,
    sentNotDeliveredDays,
    deliveredUnpaidDays,
    presentColumns,
    missingColumns,
    lists: {
      toSend24h: {
        id: "to_send_24h",
        items: attachOverlap(rawToSend),
        fileAgeMs,
        oldestFileAgeMs,
        isStale,
        hasStaleFiles,
        suppressedBecauseStale: isStale,
        missingColumns: missingFor(["shipByDate"]),
        needsIncomeFile: false,
        missingIncomeMarketplaces: [],
      },
      sentNotDelivered: {
        id: "sent_not_delivered",
        items: attachOverlap(rawSentLate),
        fileAgeMs,
        oldestFileAgeMs,
        isStale,
        hasStaleFiles,
        suppressedBecauseStale: isStale,
        missingColumns: missingFor(["shippedDate"]),
        needsIncomeFile: false,
        missingIncomeMarketplaces: [],
      },
      deliveredNotInIncome: {
        id: "delivered_not_in_income",
        items: attachOverlap(rawDeliveredUnpaid),
        fileAgeMs,
        oldestFileAgeMs,
        isStale,
        hasStaleFiles,
        suppressedBecauseStale: isStale,
        missingColumns: missingFor(["deliveredDate"]),
        needsIncomeFile: hasOrderFiles && missingIncomeMarketplaces.length > 0,
        missingIncomeMarketplaces,
      },
      returnsInTransit: {
        id: "returns_in_transit",
        items: attachOverlap(rawReturns),
        fileAgeMs,
        oldestFileAgeMs,
        isStale,
        hasStaleFiles,
        suppressedBecauseStale: false,
        missingColumns: hasOrderFiles && !allFilesCanCheckReturns ? ["orderStatus"] : [],
        needsIncomeFile: false,
        missingIncomeMarketplaces: [],
      },
    },
    multiListOrderKeys,
    allOrders,
  };
}

export interface CarrierMessageOptions {
  readonly lang: "en" | "th";
  readonly kind: "follow_up" | "pickup_no_show";
  /** Typed pickup date/time when `kind === "pickup_no_show"` (e.g. "2026-12-27 16:30"). */
  readonly pickupTime?: string;
  readonly nowMs?: number;
  /** When true (file older than 24h), omit elapsed-days late phrasing. */
  readonly isStale?: boolean;
}

function formatDayBangkok(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}

const MARKETPLACE_TEXT: Readonly<Record<Marketplace, string>> = {
  shopee: "Shopee",
  lazada: "Lazada",
  tiktok: "TikTok",
};

/**
 * Draft a plain, factual message to the carrier from parcel fields only (no buyer details, no AI model).
 * Thai output deliberately avoids polite particles and sticks strictly to recorded facts.
 */
export function buildCarrierMessage(
  parcel: Pick<
    ParcelOrderRecord,
    "marketplace" | "orderId" | "carrier" | "trackingNumber" | "shippedAt" | "shipByAt" | "returnStatus"
  > & { readonly deliveredAt?: number | null },
  opts: CarrierMessageOptions,
): string {
  const mkt = MARKETPLACE_TEXT[parcel.marketplace];
  const orderId = sanitizeSingleLine(parcel.orderId, 120) || "-";
  const carrier = sanitizeSingleLine(parcel.carrier, 80);
  const tracking = sanitizeSingleLine(parcel.trackingNumber, 80);
  const pickupTime = sanitizeSingleLine(opts.pickupTime, 60);
  const deliveredAt =
    typeof parcel.deliveredAt === "number" && Number.isFinite(parcel.deliveredAt) ? parcel.deliveredAt : null;

  if (opts.lang === "th") {
    const lines: string[] = [];
    if (opts.kind === "pickup_no_show") {
      lines.push(carrier ? `แจ้งติดตามการเข้ารับพัสดุ (${carrier})` : "แจ้งติดตามการเข้ารับพัสดุ");
      lines.push(`แพลตฟอร์ม: ${mkt}`);
      lines.push(`หมายเลขคำสั่งซื้อ: ${orderId}`);
      if (tracking) lines.push(`หมายเลขพัสดุ: ${tracking}`);
      if (pickupTime) {
        lines.push(`ขนส่งไม่ได้เข้ารับพัสดุตามเวลานัดหมาย (${pickupTime}) พัสดุแพ็กพร้อมส่งมอบแล้ว`);
      } else {
        lines.push("ขนส่งไม่ได้เข้ารับพัสดุตามเวลานัดหมาย พัสดุแพ็กพร้อมส่งมอบแล้ว");
      }
      lines.push("ขอให้ตรวจสอบและนัดเข้ารับพัสดุโดยเร็ว พร้อมยืนยันเวลาที่ชัดเจน");
      return lines.join("\n");
    }

    lines.push(carrier ? `ขอตรวจสอบสถานะพัสดุ (${carrier})` : "ขอตรวจสอบสถานะพัสดุ");
    lines.push(`แพลตฟอร์ม: ${mkt}`);
    lines.push(`หมายเลขคำสั่งซื้อ: ${orderId}`);
    if (tracking) lines.push(`หมายเลขพัสดุ: ${tracking}`);
    if (deliveredAt !== null) {
      lines.push(`วันที่ส่งมอบตามระบบ: ${formatDayBangkok(deliveredAt)}`);
    } else if (parcel.shippedAt !== null) {
      const shippedDay = formatDayBangkok(parcel.shippedAt);
      const elapsed =
        !opts.isStale && typeof opts.nowMs === "number"
          ? Math.max(0, Math.floor((opts.nowMs - parcel.shippedAt) / DAY_MS))
          : null;
      lines.push(
        elapsed !== null
          ? `วันที่จัดส่ง: ${shippedDay} (ผ่านมา ${elapsed} วันแล้ว ยังไม่พบสถานะนำส่งสำเร็จ)`
          : `วันที่จัดส่ง: ${shippedDay}`,
      );
    } else if (parcel.shipByAt !== null) {
      lines.push(`กำหนดจัดส่งภายใน: ${formatDayBangkok(parcel.shipByAt)}`);
    }
    if (parcel.returnStatus) {
      lines.push(`สถานะการคืนสินค้า: ${sanitizeSingleLine(parcel.returnStatus, 80)}`);
    }
    lines.push(
      deliveredAt !== null
        ? "ขอให้ตรวจสอบหลักฐานการนำส่ง (POD) หรือสถานะการสแกนล่าสุด"
        : "ขอให้ตรวจสอบสถานะล่าสุดและแจ้งกำหนดนำส่งที่ชัดเจน",
    );
    return lines.join("\n");
  }

  // English (never uses the word "shop").
  const lines: string[] = [];
  if (opts.kind === "pickup_no_show") {
    lines.push(carrier ? `Pickup follow-up (${carrier})` : "Pickup follow-up");
    lines.push(`Marketplace: ${mkt}`);
    lines.push(`Order ID: ${orderId}`);
    if (tracking) lines.push(`Tracking number: ${tracking}`);
    if (pickupTime) {
      lines.push(`Carrier did not arrive for scheduled pickup at ${pickupTime}. The parcel was packed and ready for handover.`);
    } else {
      lines.push("Carrier did not arrive for scheduled pickup. The parcel was packed and ready for handover.");
    }
    lines.push("Please check and confirm a new pickup time.");
    return lines.join("\n");
  }

  lines.push(carrier ? `Parcel status inquiry (${carrier})` : "Parcel status inquiry");
  lines.push(`Marketplace: ${mkt}`);
  lines.push(`Order ID: ${orderId}`);
  if (tracking) lines.push(`Tracking number: ${tracking}`);
  if (deliveredAt !== null) {
    lines.push(`Delivered date in order file: ${formatDayBangkok(deliveredAt)}.`);
  } else if (parcel.shippedAt !== null) {
    const shippedDay = formatDayBangkok(parcel.shippedAt);
    const elapsed =
      !opts.isStale && typeof opts.nowMs === "number"
        ? Math.max(0, Math.floor((opts.nowMs - parcel.shippedAt) / DAY_MS))
        : null;
    lines.push(
      elapsed !== null
        ? `Shipped date: ${shippedDay} (${elapsed} day(s) elapsed without delivery confirmation).`
        : `Shipped date: ${shippedDay}.`,
    );
  } else if (parcel.shipByAt !== null) {
    lines.push(`Ship-by date: ${formatDayBangkok(parcel.shipByAt)}.`);
  }
  if (parcel.returnStatus) {
    lines.push(`Return status: ${sanitizeSingleLine(parcel.returnStatus, 80)}.`);
  }
  lines.push(
    deliveredAt !== null
      ? "Please check proof of delivery (POD) or the latest scan status."
      : "Please check the latest scan and confirm the delivery schedule.",
  );
  return lines.join("\n");
}
