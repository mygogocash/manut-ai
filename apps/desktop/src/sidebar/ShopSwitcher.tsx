// The rules of the shop switcher (docs/several-shops.md, "How the desktop shows them"; item 371,
// docs/design/redesign/flows/account.md): how the list names each workspace, how equal workspace names
// are told apart, and how the keys move through a sidebar menu. The switcher itself is the workspace's
// name at the top of the sidebar (WorkspaceMenu.tsx, item 323): the workspaces the person owns first,
// each with their role there ("Owner", "Helper") and a tick on the one shown. When two or more workspaces
// share the same display name, each colliding row appends its owner (and an ordinal when role and owner
// also match) so no two rows in the switcher look identical.
import { t } from "../i18n";
import type { ShopRow } from "../lib/protocol";

/** A workspace as the list names it: by its own name, or for one left unnamed, "Your workspace". */
export const shopLabel = (s: Pick<ShopRow, "name">) => s.name || t("shops.yourShop");

/** Normalized display-name key used to detect workspaces that share a visible name. */
const nameKey = (label: string): string => label.trim().toLocaleLowerCase();

/** The list's rows: each workspace, with its role in words (disambiguated when names collide), and whether it is shown. */
export function shopItems(list: readonly ShopRow[], current: string | null): { id: string; name: string; role: string; current: boolean }[] {
  const labels = list.map((s) => shopLabel(s));
  const nameCounts = new Map<string, number>();
  for (const label of labels) {
    const k = nameKey(label);
    nameCounts.set(k, (nameCounts.get(k) ?? 0) + 1);
  }

  // Within each duplicate-name group, count how many rows share the same (role, owner) pair so we only
  // add an ordinal (#1, #2, ...) when role + owner alone cannot tell two equally named workspaces apart.
  const pairCounts = new Map<string, number>();
  const pairIndex = new Map<string, number>();
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    const nk = nameKey(labels[i]);
    if ((nameCounts.get(nk) ?? 0) <= 1) continue;
    const owner = s.owner.trim();
    const pk = `${nk}\0${s.role}\0${owner.toLocaleLowerCase()}`;
    pairCounts.set(pk, (pairCounts.get(pk) ?? 0) + 1);
  }

  return list.map((s, i) => {
    const name = labels[i];
    const baseRole = t(s.role === "owner" ? "shops.owner" : "shops.helper");
    const nk = nameKey(name);
    let role = baseRole;
    if ((nameCounts.get(nk) ?? 0) > 1) {
      const owner = s.owner.trim();
      const pk = `${nk}\0${s.role}\0${owner.toLocaleLowerCase()}`;
      const samePair = (pairCounts.get(pk) ?? 0) > 1;
      if (samePair) {
        const n = (pairIndex.get(pk) ?? 0) + 1;
        pairIndex.set(pk, n);
        role = owner
          ? t("shops.roleByNth", { role: baseRole, owner, n })
          : t("shops.roleNth", { role: baseRole, n });
      } else if (owner) {
        role = t("shops.roleBy", { role: baseRole, owner });
      }
    }
    return { id: s.id, name, role, current: s.id === current };
  });
}

/** What tells the workspace shown from another of the same name, in the list's own words ("Owner · Fon #1"); null while no other has its name.
 *  The top of the side menu says it, since that is the one place that names the workspace on every page. */
export function twinRole(items: ReturnType<typeof shopItems>): string | null {
  const shown = items.find((i) => i.current);
  return shown && items.some((i) => i !== shown && nameKey(i.name) === nameKey(shown.name)) ? shown.role : null;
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
