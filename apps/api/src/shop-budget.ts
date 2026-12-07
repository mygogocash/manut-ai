/// `GET /v1/budget`: the shop's AI spend and budget this Bangkok month, for its owner and for a helper the owner lets see
/// sales, the AI budget and the plan (item 237i; docs/pilot-api.md, "The shop's AI budget"). It is the same month the
/// operator's `GET /v1/admin/model/usage` reads (model-gateway.ts), rounded the same way so nobody is shown more room than
/// the shop has, and only the four sums: never a call, a model, a hold or a crossing, which are the operator's.
///
/// The shop and the role come from the session alone (`callerOf`). The order is who is asking (401 or 503), then the role
/// (a helper the owner has not let see it: 403 `owner_only`, as on every route that is the owner's), then the method
/// (405), then the query (400), and only then the shop and its meter. "The plan" on the People board has nothing to read
/// yet, because the app keeps no plan a person chose: this is what the app has.

import { callerOf, callerSees, readShop, type PeopleEnv } from "./people";
import type { UsageState } from "./model-meter";
import { bangkokMonth, ceilSatang, floorSatang, gatewaySettings, MILLISATANG_PER_SATANG,
  type GatewaySettingsEnv } from "./model-price";
import { shownCap, type SelfServeCapEnv } from "./self-serve-cap";
import { tenantCall } from "./tenant-data";

export const BUDGET_PATH = "/v1/budget";

export type BudgetEnv = PeopleEnv & GatewaySettingsEnv & SelfServeCapEnv;

function json(data: unknown, status = 200): Response {
  // What a shop spends is the owner's business: no browser or proxy keeps a copy.
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

/// The route, or null for any other path.
export async function budgetRoute(request: Request, url: URL, env: BudgetEnv): Promise<Response | null> {
  if (url.pathname !== BUDGET_PATH) return null;
  const caller = await callerOf(request, env);
  if (caller instanceof Response) return caller;
  if (!callerSees(caller, "sales")) return json({ error: "owner_only" }, 403);
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  // The route reads nothing from its query, so any query is refused, a shop, a tenant or a role above all.
  if (url.search !== "") return json({ error: "invalid_request" }, 400);
  try {
    // A budget exists for a pilot shop: a person's own sign-in acts for their own tenant, which has none.
    const shop = await readShop(env, caller.shop);
    if (!shop) return json({ error: "not_found" }, 404);
    const settings = gatewaySettings(env);
    if (!settings.ok) return json({ error: "not_configured", setting: settings.setting }, 503);
    const month = bangkokMonth(Date.now());
    const response = await tenantCall(env, shop.tenant, `/model/usage?tenant=${encodeURIComponent(shop.tenant)}&month=${month}`);
    if (!response.ok) {
      await response.body?.cancel();
      return json({ error: "budget_unavailable" }, 503);
    }
    const state = (await response.json()) as UsageState;
    // The cap the meter's reserve holds the team to (self-serve-cap.ts), so the page never shows another number.
    const cap = shownCap(env, settings.settings.defaultCapSatang, state);
    const spent = state.totals.spentMillisatang;
    const held = state.holds.reduce((sum, hold) => sum + hold.worstMillisatang, 0);
    const left = cap.capSatang * MILLISATANG_PER_SATANG - spent - held;
    return json({ month, capSatang: cap.capSatang, spentSatang: ceilSatang(spent), heldSatang: ceilSatang(held),
      remainingSatang: left > 0 ? floorSatang(left) : 0,
      // A waiting team spending within the self-serve free cap (item 305c): the page says it is a free allowance.
      ...(cap.freeCap ? { freeCap: true } : {}) });
  } catch {
    return json({ error: "budget_unavailable" }, 503);
  }
}
