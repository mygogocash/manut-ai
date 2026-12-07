/// The free cap a self-serve team's AI spends within before an operator counts it in (item 305b; the owner, 6 Dec 2026:
/// "when they open, a self-serve team may use AI within a small free cap"; docs/decisions/305-self-serve-signup.md has the
/// design). Today a team its owner made waits (shop-waits.ts): the meter refuses every call `not_counted_in` and nothing
/// is spent on the owner's key. This module decides what a waiting team's cap would be once the owner sets
/// `SELF_SERVE_FREE_CAP_SATANG`, and nothing calls it yet: no environment sets the var, and the meter, the budget route,
/// the daily summary and the job flow read it only in the row that turns it on, together, so the number a person is shown
/// is the number the meter holds them to.
///
/// Money is integer satang, as everywhere (model-price.ts). The free cap is a monthly cap like the paid one, held through
/// the same reserve: the worst case of each call is held against it before the call, and spend plus open holds plus the
/// new worst case may reach it and never pass it.

import { DEFAULT_CAP_SATANG, wholeSetting } from "./model-price";

/// Off: a waiting team spends nothing, exactly as today. The owner's decision turns it on with a number.
export const SELF_SERVE_FREE_CAP_OFF = 0;

/// The most the free cap may be set to: a paying pilot shop's default month (`DEFAULT_CAP_SATANG`, ฿200). A free team
/// never gets more room than a paying one, and a mistyped var ("200000") stops the gateway instead of giving it ฿2,000.
export const MAX_SELF_SERVE_FREE_CAP_SATANG = DEFAULT_CAP_SATANG;

/// The Worker var as Wrangler binds it: a string in quotes or a bare number.
export type SelfServeCapEnv = { SELF_SERVE_FREE_CAP_SATANG?: string | number };

/// The free cap in satang a month: unset is off (0), a whole number from 0 to the maximum is that number, and anything
/// else names the setting, so a caller answers 503 `not_configured` as for the gateway's other settings rather than
/// guessing a number that spends money.
export function selfServeFreeCap(env: SelfServeCapEnv): { ok: true; capSatang: number } | { ok: false; setting: string } {
  const capSatang = wholeSetting(env.SELF_SERVE_FREE_CAP_SATANG, SELF_SERVE_FREE_CAP_OFF, 0, MAX_SELF_SERVE_FREE_CAP_SATANG);
  return capSatang === null ? { ok: false, setting: "SELF_SERVE_FREE_CAP_SATANG" } : { ok: true, capSatang };
}

/// A waiting team's cap this month, from the free cap and the cap it would have if counted in (`effectiveCap`): null while
/// the free cap is off, so the team keeps waiting (`not_counted_in`); otherwise the smaller of the two, so an operator's
/// lower override (zero among them, which stops every call) still wins, and the free cap never raises anyone's room.
export function waitingTeamCap(
  freeCapSatang: number,
  counted: { capSatang: number; source: "override" | "default" },
): { capSatang: number; source: "free" | "override" | "default" } | null {
  if (!Number.isSafeInteger(freeCapSatang) || freeCapSatang <= SELF_SERVE_FREE_CAP_OFF) return null;
  return freeCapSatang < counted.capSatang ? { capSatang: freeCapSatang, source: "free" } : counted;
}
