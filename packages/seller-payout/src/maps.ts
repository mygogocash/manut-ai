// Shared marketplace column maps read by both TypeScript and the desktop Rust shell
// (`apps/desktop/src-tauri/src/seller_files.rs`, via `include_str!`).
// None of these maps has been verified on real seller exports yet (`checked: false`), so
// the reader carries that flag forward for the UI to display clearly.

import lazadaIncomeV1 from "./maps/lazada-income-v1.json";
import lazadaOrdersV1 from "./maps/lazada-orders-v1.json";
import shopeeIncomeV1 from "./maps/shopee-income-v1.json";
import shopeeOrdersV1 from "./maps/shopee-orders-v1.json";
import tiktokIncomeV1 from "./maps/tiktok-income-v1.json";
import tiktokOrdersV1 from "./maps/tiktok-orders-v1.json";
import type { FeeKind, Marketplace } from "./types";

export const SELLER_FILE_KINDS = ["income", "orders"] as const;
export type SellerFileKind = (typeof SELLER_FILE_KINDS)[number];

export type SellerFileRowModel = "one_row_per_order" | "one_row_per_fee" | "order_lines";

export interface ColumnSpec {
  readonly field: string;
  readonly required: boolean;
  readonly headers: readonly string[];
}

export interface FeeColumnSpec {
  readonly kind: FeeKind;
  readonly required: boolean;
  readonly headers: readonly string[];
}

export interface SellerColumnMap {
  readonly id: string;
  readonly marketplace: Marketplace;
  readonly fileKind: SellerFileKind;
  readonly version: number;
  readonly checked: boolean;
  readonly source: string;
  readonly rowModel: SellerFileRowModel;
  readonly sheetNames: readonly string[];
  readonly columns: readonly ColumnSpec[];
  readonly feeColumns: readonly FeeColumnSpec[];
  readonly feeRowKindMap?: Readonly<Record<string, string>>;
}

export const SELLER_COLUMN_MAPS: readonly SellerColumnMap[] = [
  shopeeIncomeV1 as SellerColumnMap,
  shopeeOrdersV1 as SellerColumnMap,
  lazadaIncomeV1 as SellerColumnMap,
  lazadaOrdersV1 as SellerColumnMap,
  tiktokIncomeV1 as SellerColumnMap,
  tiktokOrdersV1 as SellerColumnMap,
];

/** Look up a column map by its stable identifier (e.g. `shopee-income-v1`). */
export function findSellerColumnMap(id: string): SellerColumnMap | undefined {
  return SELLER_COLUMN_MAPS.find((map) => map.id === id);
}
