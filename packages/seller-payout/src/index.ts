// Public entrypoint for `@manut/seller-payout`: pure integer-satang reconciliation of
// marketplace payouts, fee breakdowns, per-product profit, suggested price estimates,
// and formula-safe CSV export. No network calls or filesystem access.

export { formatMoney, formatSignedMoney, plainBaht } from "@manut/format";

export {
  FEE_KINDS,
  FIXED_FEE_KINDS,
  isFeeKind,
  isMarketplace,
  isNonNegativeSatang,
  isPriceBasedFeeKind,
  isSignedSatang,
  isValidPaidAt,
  MARKETPLACES,
  MAX_EPOCH_MS,
  orderKey,
  PRICE_BASED_FEE_KINDS,
  safeBasename,
  SATANG_PER_BAHT,
  SUGGESTED_PRICE_MIN_ORDERS,
  SUGGESTED_PRICE_WINDOW_DAYS,
  SUGGESTED_PRICE_WINDOW_MS,
  toSafeSatang,
  UNKNOWN_FEE_FALLBACK_LABEL,
  type FeeKind,
  type FeeLine,
  type Marketplace,
  type OrderFile,
  type OrderKey,
  type OrderLine,
  type PaidOrder,
  type PayoutFile,
  type ProductCost,
} from "./types";

export {
  checkPaidOrder,
  deduplicatePayoutFiles,
  paidOrdersEqual,
  type DeduplicationResult,
  type OrderCheckResult,
  type OrderOccurrence,
  type RepeatedOrder,
} from "./check";

export {
  allocateByLargestRemainder,
  allocateOrderLines,
  validateOrderLine,
  type AllocatedOrderLine,
} from "./allocate";

export {
  reconcilePayouts,
  type FeeBreakdownRow,
  type InvalidOrderLine,
  type MismatchedOrder,
  type OrderLineMismatch,
  type PayoutSummary,
  type ProductCostStatus,
  type ProductProfitRow,
  type ReconcileInput,
  type ReconcileResult,
  type VerifiedOrder,
} from "./reconcile";

export {
  estimatePriceFromHistory,
  suggestProductPrice,
  type EstimatePriceHistoryInput,
  type SuggestedPriceOk,
  type SuggestedPriceRefusalReason,
  type SuggestedPriceRefused,
  type SuggestedPriceResult,
  type SuggestProductPriceInput,
} from "./suggest";

export {
  csvTextCell,
  PAYOUT_ORDERS_CSV_HEADER,
  PAYOUT_PRODUCTS_CSV_HEADER,
  payoutOrdersCsv,
  payoutProductsCsv,
} from "./csv";

export {
  findSellerColumnMap,
  SELLER_COLUMN_MAPS,
  SELLER_FILE_KINDS,
  type ColumnSpec,
  type FeeColumnSpec,
  type SellerColumnMap,
  type SellerFileKind,
  type SellerFileRowModel,
} from "./maps";

export {
  DAY_MS,
  DEFAULT_DELIVERED_UNPAID_DAYS,
  DEFAULT_SENT_NOT_DELIVERED_DAYS,
  HOUR_MS,
  PARCEL_COLUMNS,
  PARCEL_FILE_STALE_MS,
  SEND_WITHIN_MS,
  buildCarrierMessage,
  buildParcelsAttention,
  type CarrierMessageOptions,
  type ParcelAttentionItem,
  type ParcelColumn,
  type ParcelHeaderColumn,
  type ParcelIncomeFile,
  type ParcelListId,
  type ParcelListResult,
  type ParcelOrderFile,
  type ParcelOrderLine,
  type ParcelOrderRecord,
  type ParcelsAttentionInput,
  type ParcelsAttentionResult,
} from "./parcels";
