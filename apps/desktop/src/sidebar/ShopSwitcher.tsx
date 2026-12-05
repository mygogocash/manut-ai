// The rules of the shop switcher (docs/several-shops.md, "How the desktop shows them"): how the list names each shop, and how
// the keys move through a sidebar menu. The switcher itself is the workspace's name at the top of the sidebar now
// (WorkspaceMenu.tsx, item 323), in place of the small button that sat at the end of the account row; its list keeps these
// rules: the shops the person owns first, each with their role there ("Owner", "Helper") and a tick on the one shown. Asks
// are not part of a switch: Needs you lists every shop's.
import { t } from "../i18n";
import type { ShopRow } from "../lib/protocol";

/** A shop as the list names it: by its own name, or for the person's own shop that the setup left unnamed, "Your shop". */
export const shopLabel = (s: Pick<ShopRow, "name">) => s.name || t("shops.yourShop");

/** The list's rows: each shop, with its role in words, and whether it is the one shown. */
export function shopItems(list: readonly ShopRow[], current: string | null): { id: string; name: string; role: string; current: boolean }[] {
  return list.map((s) => ({ id: s.id, name: shopLabel(s), role: t(s.role === "owner" ? "shops.owner" : "shops.helper"), current: s.id === current }));
}

/** Where a key moves the focus in a list of `n` items from `at`, or null for a key the list does not take: Up and Down go
 *  round at the ends, Home and End jump (SidePop.tsx's menus). */
export function moveIn(key: string, at: number, n: number): number | null {
  if (key === "ArrowDown") return (at + 1) % n;
  if (key === "ArrowUp") return (at - 1 + n) % n;
  if (key === "Home") return 0;
  if (key === "End") return n - 1;
  return null;
}
