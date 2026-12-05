/// The pages a shop's row opens, as the console names them. `shop` is the shop's own page: its LINE account, payments, data and
/// owner link. There is no page of messages, because the console never shows a customer's name or the text of a message.
export type ShopPage = "shop" | "drafts" | "audit" | "memory" | "people" | "model" | "connections" | "routines";

/// The order the links to them are laid out in, on one shop's page.
export const OPEN_ORDER: readonly ShopPage[] = ["shop", "drafts", "audit", "memory", "people", "model", "connections", "routines"];
