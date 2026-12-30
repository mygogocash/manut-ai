// Pure domain types and named constants for marketplace payout reconciliation.
// Every monetary amount is an integer number of satang (100 satang = 1 THB) so no
// floating-point rounding error can enter a payout check, fee split, or price estimate.

export const MARKETPLACES = ["shopee", "lazada", "tiktok"] as const;
export type Marketplace = (typeof MARKETPLACES)[number];

export const FEE_KINDS = [
  "commission",
  "payment",
  "service",
  "shipping",
  "return_shipping",
  "affiliate",
  "ads",
  "tax",
  "adjustment",
  "other",
] as const;
export type FeeKind = (typeof FEE_KINDS)[number];

/**
 * Fee kinds that scale as a proportion of selling price after seller discount.
 * Used to compute the trailing 30-day fee rate in the suggested-price estimate.
 */
export const PRICE_BASED_FEE_KINDS: readonly FeeKind[] = [
  "commission",
  "payment",
  "service",
  "affiliate",
  "tax",
] as const;

/**
 * Fee kinds treated as flat or non-proportional costs per order/unit rather than a
 * selling-price percentage, so unknown or parcel-based fees never shrink (1 - rate).
 */
export const FIXED_FEE_KINDS: readonly FeeKind[] = [
  "shipping",
  "return_shipping",
  "ads",
  "adjustment",
  "other",
] as const;

/** Number of satang in one Thai baht, used when rounding suggested prices up to whole baht. */
export const SATANG_PER_BAHT = 100;

/** Minimum verified orders in the trailing 30-day window before estimating a suggested price. */
export const SUGGESTED_PRICE_MIN_ORDERS = 10;

/** Trailing calendar-day window length used for the suggested-price fee rate estimate. */
export const SUGGESTED_PRICE_WINDOW_DAYS = 30;

/** Trailing 30-day window length in milliseconds. */
export const SUGGESTED_PRICE_WINDOW_MS = SUGGESTED_PRICE_WINDOW_DAYS * 24 * 60 * 60 * 1000;

/** Maximum valid epoch millisecond timestamp supported by ECMAScript Date. */
export const MAX_EPOCH_MS = 8.64e15;

/** Fallback label used when an unknown fee row arrives from a file with a blank name. */
export const UNKNOWN_FEE_FALLBACK_LABEL = "(no name in file)";

/** One fee line inside a marketplace payout row. */
export interface FeeLine {
  kind: FeeKind;
  /** The fee's name as the file writes it. */
  label: string;
  /** Positive (non-negative) size in satang. */
  satang: number;
  /** A credit (fee rebate or refund that increases seller payout) is `true`. */
  credit: boolean;
}

/**
 * Every amount is a positive size in satang; the field says which way it goes.
 *
 * Contract for file parsers: `paidOutSatang` must be copied directly from the
 * marketplace file's own payout figure. Callers must never compute `paidOutSatang`
 * from the other fields and must never synthesize a balancing `adjustment` or `other`
 * fee to force an order to pass verification.
 */
export interface PaidOrder {
  marketplace: Marketplace;
  orderId: string;
  paidAt: number | null;
  grossSatang: number;
  sellerDiscountSatang: number;
  refundSatang: number;
  platformSupportSatang: number;
  buyerShippingSatang: number;
  /** `label` is the fee's name as the file writes it. A credit is `credit: true`. */
  fees: FeeLine[];
  /** The file's own figure. Can be negative. Must never be computed from the other fields. */
  paidOutSatang: number;
  /**
   * Optional parser marker: `false` when the source file had no explicit per-order payout column
   * and `paidOutSatang` was inferred from ledger rows (e.g. a Lazada fee-ledger export).
   */
  hasExplicitPayoutTotal?: boolean;
}

/** A batch of payout rows imported from a single marketplace income file. */
export interface PayoutFile {
  /** Caller-assigned opaque identifier for the file (never a full filesystem path). */
  fileId: string;
  /** Display name (basename only, never a full filesystem path) shown to the person. */
  fileName: string;
  /** Milliseconds since epoch when the file was imported. */
  importedAt: number;
  /** Optional statement or export date in epoch milliseconds; takes precedence over `importedAt` when picking the newer file. */
  statementAt?: number;
  /** Optional file-level fallback when per-order `hasExplicitPayoutTotal` is omitted. */
  hasExplicitPayoutTotal?: boolean;
  orders: readonly PaidOrder[];
}

/** One product line read from a marketplace order file. */
export interface OrderLine {
  marketplace: Marketplace;
  orderId: string;
  /** Stable product identifier (seller SKU, or product key when SKU is absent). */
  sku: string;
  /** Product name as written in the file; always rendered as plain text. */
  productName: string;
  /** Positive integer quantity (>= 1). */
  quantity: number;
  /** Total line selling price before seller discount, in non-negative integer satang. */
  grossSatang: number;
  /** Line-level seller discount, in non-negative integer satang (must not exceed `grossSatang`). */
  sellerDiscountSatang: number;
}

/** A batch of product lines imported from a single marketplace order file. */
export interface OrderFile {
  /** Caller-assigned opaque identifier for the file (never a full filesystem path). */
  fileId: string;
  /** Display name (basename only, never a full filesystem path). */
  fileName: string;
  /** Milliseconds since epoch when the file was imported. */
  importedAt: number;
  /** Optional export timestamp in epoch milliseconds; takes precedence over `importedAt` when picking the newer file. */
  exportedAt?: number;
  lines: readonly OrderLine[];
}

/** Per-unit product and packing costs entered by the owner. Null means not set, never zero. */
export interface ProductCost {
  productCostSatang: number | null;
  packingCostSatang: number | null;
}

/** Stable composite key identifying one order within one marketplace (`marketplace:orderId`). */
export type OrderKey = string;

/** Build the canonical key `(marketplace, orderId)` used to match orders across files. */
export function orderKey(marketplace: Marketplace, orderId: string): OrderKey {
  return `${marketplace}:${orderId.trim()}`;
}

/** Strip any Unix or Windows directory segments so only a safe basename is kept. */
export function safeBasename(name: string): string {
  const parts = name.split(/[/\\]/);
  return parts[parts.length - 1] ?? "";
}

/** Returns whether a fee kind is treated as proportional to selling price. */
export function isPriceBasedFeeKind(kind: FeeKind): boolean {
  return PRICE_BASED_FEE_KINDS.includes(kind);
}

/** Safely convert a BigInt satang total back to a JS safe integer, throwing on overflow. */
export function toSafeSatang(value: bigint, what: string): number {
  if (value < BigInt(Number.MIN_SAFE_INTEGER) || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError(`${what} exceeds safe integer satang range`);
  }
  return Number(value);
}

/** Check whether a value is a non-negative safe integer satang amount. */
export function isNonNegativeSatang(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Check whether a value is a signed safe integer satang amount (can be negative, zero, or positive). */
export function isSignedSatang(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

/** Check whether a value is a valid epoch millisecond timestamp or null. */
export function isValidPaidAt(value: unknown): value is number | null {
  if (value === null) return true;
  return typeof value === "number" && Number.isSafeInteger(value) && Math.abs(value) <= MAX_EPOCH_MS;
}

/** Check whether a value is one of the supported marketplaces. */
export function isMarketplace(value: unknown): value is Marketplace {
  return typeof value === "string" && (MARKETPLACES as readonly string[]).includes(value);
}

/** Check whether a value is one of the defined fee kinds. */
export function isFeeKind(value: unknown): value is FeeKind {
  return typeof value === "string" && (FEE_KINDS as readonly string[]).includes(value);
}
