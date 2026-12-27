// Pure parcel-attention classification and deterministic carrier message drafting (item 406).
//
// Rules:
// - Reads order lines already parsed through the local reader (`seller_files.rs`), using optional parcel columns
//   when present: status, ship-by date, shipped date, delivered date, carrier, tracking number, and
//   return status. Never guesses missing columns; reports which columns were absent.
// - Four independent lists (an order can sit in more than one list):
//   1. To send within 24 hours (`to_send_24h`)
//   2. Sent, not delivered after N days (`sent_not_delivered`, default 5)
//   3. Delivered, not in the income file after N days (`delivered_not_in_income`, default 14)
//   4. Returns on their way back (`returns_in_transit`)
// - Every list reports how old the order file is (`fileAgeMs`). After 24 hours (`fileAgeMs > 24h`),
//   it asks for a fresh file (`isStale: true`) and stops calling anything late (`isLate: false` and
//   the three deadline/lateness lists are suppressed).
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
  /** Optional explicit list of parcel columns present in the file headers; inferred from lines when omitted. */
  readonly presentColumns?: readonly ParcelColumn[];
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
  /** Always false once the file is older than 24 hours. */
  readonly isLate: boolean;
  /** True for `to_send_24h` when ship-by time has already passed (and file is fresh). */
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
  readonly isStale: boolean;
  readonly suppressedBecauseStale: boolean;
  readonly missingColumns: readonly ParcelColumn[];
  readonly needsIncomeFile: boolean;
}

export interface ParcelsAttentionInput {
  readonly orderFiles: readonly ParcelOrderFile[];
  readonly incomeFiles?: readonly PayoutFile[];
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
  readonly fileAgeMs: number | null;
  readonly isStale: boolean;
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
const SHIPPED_RE =
  /\bshipped\b|\bin[\s_-]*transit\b|\bon[\s_-]*the[\s_-]*way\b|\bto[\s_-]*receive\b|\bdispatched\b|กำลังจัดส่ง|จัดส่งแล้ว|อยู่ระหว่างจัดส่ง|ที่ต้องได้รับ/i;
const RETURN_DONE_RE =
  /\breturn(?:ed)?[\s_-]*(?:completed?|received|delivered|closed|rejected|cancelled|canceled)\b|\brefund[\s_-]*(?:completed?|approved|closed)\b|\bnone\b|ได้รับคืนแล้ว|คืนเงินสำเร็จ|ปิดเคส|ยกเลิกการคืน/i;
const RETURN_ACTIVE_RE =
  /\breturn(?:ing)?[\s_-]*(?:in[\s_-]*transit|on[\s_-]*the[\s_-]*way|to[\s_-]*seller|back|shipped|sent)\b|\brts\b|กำลังส่งคืน|พัสดุตีกลับ|กำลังตีกลับ|ส่งคืนระหว่างทาง|ตีกลับ/i;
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

function isReturnOnWayBack(record: ParcelOrderRecord): boolean {
  const rs = record.returnStatus;
  const os = record.orderStatus;
  if (rs) {
    if (RETURN_DONE_RE.test(rs) || rs === "-") return false;
    if (RETURN_ACTIVE_RE.test(rs) || RETURN_STATUS_WORD_RE.test(rs)) return true;
  }
  if (os) {
    if (RETURN_DONE_RE.test(os)) return false;
    if (RETURN_ACTIVE_RE.test(os)) return true;
  }
  return false;
}

function inferPresentColumns(orderFiles: readonly ParcelOrderFile[]): Set<ParcelColumn> {
  const found = new Set<ParcelColumn>();
  for (const file of orderFiles) {
    if (file.presentColumns) {
      for (const c of file.presentColumns) found.add(c);
    }
    for (const line of file.lines) {
      if (cleanText(line.orderStatus) !== null) found.add("orderStatus");
      if (typeof line.shipByAt === "number" && Number.isFinite(line.shipByAt)) found.add("shipByDate");
      if (typeof line.shippedAt === "number" && Number.isFinite(line.shippedAt)) found.add("shippedDate");
      if (typeof line.deliveredAt === "number" && Number.isFinite(line.deliveredAt)) found.add("deliveredDate");
      if (cleanText(line.carrier) !== null) found.add("carrier");
      if (cleanText(line.trackingNumber) !== null) found.add("trackingNumber");
    }
  }
  return found;
}

function hasAnyReturnColumn(orderFiles: readonly ParcelOrderFile[]): boolean {
  for (const file of orderFiles) {
    for (const line of file.lines) {
      if (cleanText(line.returnStatus) !== null) return true;
    }
  }
  return false;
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
      let orderStatus: string | null = null;
      let shipByAt: number | null = null;
      let shippedAt: number | null = null;
      let deliveredAt: number | null = null;
      let carrier: string | null = null;
      let trackingNumber: string | null = null;
      let returnStatus: string | null = null;
      let itemCount = 0;
      let grossSatang = 0;
      const names = new Set<string>();

      for (const l of lines) {
        if (orderStatus === null) orderStatus = cleanText(l.orderStatus);
        if (typeof l.shipByAt === "number" && Number.isFinite(l.shipByAt)) {
          shipByAt = shipByAt === null ? l.shipByAt : Math.min(shipByAt, l.shipByAt);
        }
        if (typeof l.shippedAt === "number" && Number.isFinite(l.shippedAt)) {
          shippedAt = shippedAt === null ? l.shippedAt : Math.min(shippedAt, l.shippedAt);
        }
        if (typeof l.deliveredAt === "number" && Number.isFinite(l.deliveredAt)) {
          deliveredAt = deliveredAt === null ? l.deliveredAt : Math.max(deliveredAt, l.deliveredAt);
        }
        if (carrier === null) carrier = cleanText(l.carrier);
        if (trackingNumber === null) trackingNumber = cleanText(l.trackingNumber);
        if (returnStatus === null) returnStatus = cleanText(l.returnStatus);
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
  const hasIncomeFiles = Boolean(
    (input.incomeFiles && input.incomeFiles.length > 0) ||
      (input.incomeOrderKeys && input.incomeOrderKeys.size > 0),
  );
  if (input.incomeFiles) {
    for (const f of input.incomeFiles) {
      for (const o of f.orders) {
        const oid = cleanText(o.orderId);
        if (oid) incomeKeys.add(orderKey(o.marketplace, oid));
      }
    }
  }

  const hasOrderFiles = input.orderFiles.length > 0;
  let newestOrderFileAtMs: number | null = null;
  for (const f of input.orderFiles) {
    const ts = fileTimestamp(f);
    if (newestOrderFileAtMs === null || ts > newestOrderFileAtMs) {
      newestOrderFileAtMs = ts;
    }
  }
  const fileAgeMs = newestOrderFileAtMs !== null ? Math.max(0, input.nowMs - newestOrderFileAtMs) : null;
  const isStale = fileAgeMs !== null && fileAgeMs > PARCEL_FILE_STALE_MS;

  const presentSet = inferPresentColumns(input.orderFiles);
  const presentColumns = PARCEL_COLUMNS.filter((c) => presentSet.has(c));
  const missingColumns = hasOrderFiles ? PARCEL_COLUMNS.filter((c) => !presentSet.has(c)) : [];
  const hasReturnCol = hasAnyReturnColumn(input.orderFiles);

  const allOrders = aggregateOrders(input.orderFiles);

  type RawEntry = Omit<ParcelAttentionItem, "alsoInLists">;
  const rawToSend: RawEntry[] = [];
  const rawSentLate: RawEntry[] = [];
  const rawDeliveredUnpaid: RawEntry[] = [];
  const rawReturns: RawEntry[] = [];

  for (const record of allOrders) {
    const cancelled = isCancelledStatus(record.orderStatus);
    const delivered = record.deliveredAt !== null || isDeliveredStatus(record.orderStatus);
    const shipped = record.shippedAt !== null || isShippedStatus(record.orderStatus);

    // 1. To send within 24 hours (suppressed when order file is stale > 24h)
    if (
      !isStale &&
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

    // 2. Sent, not delivered after N days (suppressed when order file is stale > 24h)
    if (
      !isStale &&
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

    // 3. Delivered, not in the income file after N days (suppressed when stale > 24h or no income file read)
    if (
      !isStale &&
      hasIncomeFiles &&
      !cancelled &&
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

    // 4. Returns on their way back (independent of lists 1-3; never marked late when file is stale)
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
    fileAgeMs,
    isStale,
    sentNotDeliveredDays,
    deliveredUnpaidDays,
    presentColumns,
    missingColumns,
    lists: {
      toSend24h: {
        id: "to_send_24h",
        items: attachOverlap(rawToSend),
        fileAgeMs,
        isStale,
        suppressedBecauseStale: isStale,
        missingColumns: missingFor(["shipByDate"]),
        needsIncomeFile: false,
      },
      sentNotDelivered: {
        id: "sent_not_delivered",
        items: attachOverlap(rawSentLate),
        fileAgeMs,
        isStale,
        suppressedBecauseStale: isStale,
        missingColumns: missingFor(["shippedDate"]),
        needsIncomeFile: false,
      },
      deliveredNotInIncome: {
        id: "delivered_not_in_income",
        items: attachOverlap(rawDeliveredUnpaid),
        fileAgeMs,
        isStale,
        suppressedBecauseStale: isStale,
        missingColumns: missingFor(["deliveredDate"]),
        needsIncomeFile: hasOrderFiles && !hasIncomeFiles,
      },
      returnsInTransit: {
        id: "returns_in_transit",
        items: attachOverlap(rawReturns),
        fileAgeMs,
        isStale,
        suppressedBecauseStale: false,
        missingColumns: hasOrderFiles && !hasReturnCol && !presentSet.has("orderStatus") ? ["orderStatus"] : [],
        needsIncomeFile: false,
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
  >,
  opts: CarrierMessageOptions,
): string {
  const mkt = MARKETPLACE_TEXT[parcel.marketplace];
  const orderId = sanitizeSingleLine(parcel.orderId, 120) || "-";
  const carrier = sanitizeSingleLine(parcel.carrier, 80);
  const tracking = sanitizeSingleLine(parcel.trackingNumber, 80);
  const pickupTime = sanitizeSingleLine(opts.pickupTime, 60);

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
    if (parcel.shippedAt !== null) {
      const shippedDay = formatDayBangkok(parcel.shippedAt);
      const elapsed =
        typeof opts.nowMs === "number"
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
    lines.push("ขอให้ตรวจสอบสถานะล่าสุดและแจ้งกำหนดนำส่งที่ชัดเจน");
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
  if (parcel.shippedAt !== null) {
    const shippedDay = formatDayBangkok(parcel.shippedAt);
    const elapsed =
      typeof opts.nowMs === "number"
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
  lines.push("Please check the latest scan and confirm the delivery schedule.");
  return lines.join("\n");
}
