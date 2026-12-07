// The side menu's budget pill on the connected runtime (item 247b; docs/pilot-api.md, "The shop's AI budget"): the month's AI
// spend and cap of the shop the switcher shows, read with `GET /v1/budget` and that shop's own session.
//
// Rules this module keeps:
// - The budget is of the shop the switcher shows, read with that shop's session (shops.ts), never the sign-in's: a person's own
//   tenant has no budget, so a person in no shops is refused here (`no_shop`) with nothing sent.
// - Only a shop the person owns is read. The API also answers a helper the owner lets see sales, but this build is not told a
//   helper's grants, and a helper's session reaches only the routes a helper needs (e2e/helper-shop.spec.ts), so a shop the
//   person helps at is refused here (`owner_only`) with nothing sent. The API's own `owner_only` is passed on all the same.
// - What the API answers is read field by field: the month is "YYYY-MM", and spent and cap are whole, non-negative satang (money
//   is never a float). Anything else reads as unreadable, and the pill shows nothing rather than a guess.
// - While only a kept read of the shop is shown (the API cannot be reached), nothing is sent: an old month's figure is not this
//   month's.
import { t } from "../../i18n";
import { isObj } from "../../lib/guards";
import type { BudgetOps, ShopBudget } from "../budget";
import { OpError } from "../mock/host";
import type { OwnerLink } from "./connections";
import type { ShopAnswer } from "./shops";

export const BUDGET_PATH = "/v1/budget";

const satang = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** The budget of an answer of the route (`{ month, capSatang, spentSatang, heldSatang, remainingSatang }`, apps/api/src/
 *  shop-budget.ts), as the pill needs it, or null for anything that is not one. The held and remaining figures are the API's
 *  own reading of room for a call; the pill says only what was spent against the cap. */
export function decodeBudget(json: unknown): Omit<ShopBudget, "shop"> | null {
  if (!isObj(json) || typeof json.month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(json.month)) return null;
  if (!satang(json.spentSatang) || !satang(json.capSatang)) return null;
  return { month: json.month, spentSatang: json.spentSatang, capSatang: json.capSatang };
}

type Handlers = { [K in keyof BudgetOps]: (p: BudgetOps[K]["params"]) => Promise<BudgetOps[K]["result"]> };

/** The budget op over `link`. */
export function budgetHandlers(link: OwnerLink): Handlers {
  /** The JSON of an answer that did what it said, or the refusal to throw. Every refusal keeps its code, which is all the pill
   *  reads: it draws nothing for any of them. */
  const ok = (answer: ShopAnswer, shop: string): unknown => {
    if (answer.kind === "ok") return answer.json;
    if (answer.kind === "left") throw link.departed(shop, answer.departure);
    if (answer.kind === "refused") throw new OpError(answer.code, t("rt.unavailable"));
    if (answer.kind === "signed_out") throw new OpError("signed_out", t("rt.signedOut"));
    if (answer.kind === "offline") throw new OpError("offline", t("rt.offline"));
    // A 5xx: the API answers 503 `budget_unavailable` when the meter could not be read, and `not_configured` before the
    // gateway's settings are set.
    throw new OpError("unavailable", t("rt.unavailable"));
  };

  return {
    "budget.read": async () => {
      link.live();
      const viewed = await link.viewed();
      if (!viewed) throw new OpError("no_shop", t("rt.unavailable"));
      if (viewed.role !== "owner") throw new OpError("owner_only", t("rt.unavailable"));
      const read = decodeBudget(ok(await link.read(viewed.shop, BUDGET_PATH), viewed.shop));
      if (!read) throw new OpError("unavailable", t("rt.unavailable"));
      return { shop: viewed.shop, ...read };
    },
  };
}
