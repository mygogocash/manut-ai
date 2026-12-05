/// The pages a shop's row opens, as the console names them. `shop` is the shop's own messages page.
export type ShopPage = "shop" | "drafts" | "audit" | "memory" | "people" | "model" | "connections" | "routines";

/// The order the links to them are laid out in, on one shop's page.
export const OPEN_ORDER: readonly ShopPage[] = ["shop", "drafts", "audit", "memory", "people", "model", "connections", "routines"];
