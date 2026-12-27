// RFC 4180 CSV export for reconciled seller payouts and products, with the same formula
// injection guard as `@manut/books`'s `booksCsv` so spreadsheet apps never evaluate a
// product name, order ID, or fee label as a formula.

import { plainBaht } from "@manut/format";
import { safeBasename } from "./types";
import type { MismatchedOrder, ProductProfitRow, VerifiedOrder } from "./reconcile";

/**
 * Leading characters that spreadsheets can evaluate as a formula (including optional
 * leading whitespace such as spaces, NBSP, or ideographic space before ASCII or full-width
 * `=`, `+`, `-`, `@`, plus raw tab/CR as in `booksCsv`).
 */
const FORMULA_START = /^[\s\u00a0\u3000]*[=+\-@＝＋－＠]|^[\t\r]/;

/** Guard one text cell against spreadsheet formula injection and apply RFC 4180 quoting. */
export function csvTextCell(value: string): string {
  const guarded = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(guarded) ? `"${guarded.replaceAll('"', '""')}"` : guarded;
}

/**
 * Format an integer satang amount for CSV using `@manut/format`'s `plainBaht`.
 * Guaranteed to match `/^-?\d+\.\d{2}$/` and never carry formula syntax.
 */
function csvMoneyCell(satang: number | null): string {
  if (satang === null) return "";
  return plainBaht(satang);
}

export const PAYOUT_ORDERS_CSV_HEADER = [
  "marketplace",
  "order_id",
  "status",
  "gross_thb",
  "seller_discount_thb",
  "refund_thb",
  "platform_support_thb",
  "buyer_shipping_thb",
  "net_fees_thb",
  "expected_paid_out_thb",
  "paid_out_thb",
  "difference_thb",
  "source_file",
] as const;

/** Export verified and mismatched orders to RFC 4180 CSV with CRLF line breaks. */
export function payoutOrdersCsv(
  verified: readonly VerifiedOrder[],
  doesNotAddUp: readonly MismatchedOrder[] = [],
): string {
  const lines: string[] = [PAYOUT_ORDERS_CSV_HEADER.join(",")];

  for (const item of verified) {
    const o = item.order;
    lines.push(
      [
        csvTextCell(o.marketplace),
        csvTextCell(o.orderId),
        csvTextCell("verified"),
        csvMoneyCell(o.grossSatang),
        csvMoneyCell(o.sellerDiscountSatang),
        csvMoneyCell(o.refundSatang),
        csvMoneyCell(o.platformSupportSatang),
        csvMoneyCell(o.buyerShippingSatang),
        csvMoneyCell(item.netFeesSatang),
        csvMoneyCell(o.paidOutSatang),
        csvMoneyCell(o.paidOutSatang),
        csvMoneyCell(0),
        csvTextCell(safeBasename(item.fileName)),
      ].join(","),
    );
  }

  for (const item of doesNotAddUp) {
    const o = item.order;
    const safeOrNull = (n: unknown): number | null =>
      typeof n === "number" && Number.isSafeInteger(n) ? n : null;
    lines.push(
      [
        csvTextCell(typeof o?.marketplace === "string" ? o.marketplace : ""),
        csvTextCell(typeof o?.orderId === "string" ? o.orderId : ""),
        csvTextCell(item.reason),
        csvMoneyCell(safeOrNull(o?.grossSatang)),
        csvMoneyCell(safeOrNull(o?.sellerDiscountSatang)),
        csvMoneyCell(safeOrNull(o?.refundSatang)),
        csvMoneyCell(safeOrNull(o?.platformSupportSatang)),
        csvMoneyCell(safeOrNull(o?.buyerShippingSatang)),
        csvMoneyCell(item.netFeesSatang),
        csvMoneyCell(item.expectedPaidOutSatang),
        csvMoneyCell(item.paidOutSatang),
        csvMoneyCell(item.differenceSatang),
        csvTextCell(safeBasename(item.fileName)),
      ].join(","),
    );
  }

  return lines.join("\r\n");
}

export const PAYOUT_PRODUCTS_CSV_HEADER = [
  "sku",
  "product_name",
  "orders",
  "units",
  "price_after_discount_thb",
  "fees_thb",
  "after_fees_thb",
  "cost_status",
  "total_cost_thb",
  "profit_thb",
] as const;

/** Export per-product results to RFC 4180 CSV; unset costs export empty profit, never zero. */
export function payoutProductsCsv(products: readonly ProductProfitRow[]): string {
  const lines: string[] = [PAYOUT_PRODUCTS_CSV_HEADER.join(",")];

  for (const row of products) {
    lines.push(
      [
        csvTextCell(row.sku),
        csvTextCell(row.productName),
        String(row.orderCount),
        String(row.unitCount),
        csvMoneyCell(row.priceAfterDiscountSatang),
        csvMoneyCell(row.allocatedFeesSatang),
        csvMoneyCell(row.afterFeesSatang),
        csvTextCell(row.costStatus),
        csvMoneyCell(row.totalCostSatang),
        csvMoneyCell(row.profitSatang),
      ].join(","),
    );
  }

  return lines.join("\r\n");
}
