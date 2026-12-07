/// The free cap a self-serve team's AI spends within before an operator counts it in (item 305b; the owner, 6 Dec 2026:
/// "when they open, a self-serve team may use AI within a small free cap"; docs/decisions/305-self-serve-signup.md has the
/// design). Without it a team its owner made waits (shop-waits.ts): the meter refuses every call `not_counted_in` and
/// nothing is spent on the owner's key. This module decides what a waiting team's cap is once the owner sets
/// `SELF_SERVE_FREE_CAP_SATANG`. Item 305c wires it: the meter's reserve (model-meter.ts), `GET /v1/budget`
/// (shop-budget.ts), the daily summary (daily-summary.ts), the job flow (job-flow.ts), the hosted allowance
/// (buddy-hosted.ts) and the operator's usage page (model-gateway.ts) all ask `teamCap` alone, so the number a person is
/// shown is the number the meter holds them to. No environment sets the var, so it is off everywhere.
///
/// Money is integer satang, as everywhere (model-price.ts). The free cap is a monthly cap like the paid one, held through
/// the same reserve: the worst case of each call is held against it before the call, and spend plus open holds plus the
/// new worst case may reach it and never pass it.

import { DEFAULT_CAP_SATANG, effectiveCap, wholeSetting } from "./model-price";

/// Off: a waiting team spends nothing, exactly as today. The owner's decision turns it on with a number.
export const SELF_SERVE_FREE_CAP_OFF = 0;

/// The most the free cap may be set to: a paying pilot shop's default month (`DEFAULT_CAP_SATANG`, ฿200). A free team
/// never gets more room than a paying one, and a mistyped var ("200000") stops the gateway instead of giving it ฿2,000.
export const MAX_SELF_SERVE_FREE_CAP_SATANG = DEFAULT_CAP_SATANG;

/// The Worker var as Wrangler binds it: a string in quotes or a bare number.
export type SelfServeCapEnv = { SELF_SERVE_FREE_CAP_SATANG?: string | number };

/// The free cap in satang a month: unset is off (0), a whole number from 0 to the maximum is that number, and anything
/// else names the setting rather than guessing a number that spends money. Every caller reads it through `freeCapOrOff`,
/// which takes a setting it cannot read as off (item 305c).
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

/// The free cap as every caller uses it: the number when the var reads, and off when it is unset or cannot be read (item
/// 305c; the lead's brief: an unset or bad value behaves exactly as today). A bad value never spends money, since off is
/// what a waiting team has today, and never stops a counted-in team's calls, which the free cap does not touch. This
/// replaces 305b's plan to stop the gateway `not_configured` on a bad value (docs/decisions/305c-free-cap.md).
export function freeCapOrOff(env: SelfServeCapEnv): number {
  const read = selfServeFreeCap(env);
  return read.ok ? read.capSatang : SELF_SERVE_FREE_CAP_OFF;
}

/// Whether a number the meter was handed can be a free cap: a whole number from off to the maximum. The meter checks it
/// again because it takes the number from the Worker's request body, not from the var.
export function isFreeCap(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= SELF_SERVE_FREE_CAP_OFF &&
    value <= MAX_SELF_SERVE_FREE_CAP_SATANG;
}

/// A team's cap this month, the one function the meter and every reader ask. `freeCap` is true when the team waits and
/// the free cap is what lets it spend, so a page can say so and a refusal at the cap can name it.
export type TeamCap = { capSatang: number; source: "free" | "override" | "default"; freeCap: boolean };

/// The cap for a team, or null when it waits and the free cap is off: the meter then refuses `not_counted_in` before
/// anything is held, exactly as before item 305c. A counted-in team (or one an operator made) has the cap it always had.
export function teamCap(input: {
  teamWaits: boolean;
  capOverride: { capSatang: number } | null | undefined;
  defaultCapSatang: number;
  freeCapSatang: number;
}): TeamCap | null {
  const counted = effectiveCap(input.capOverride, input.defaultCapSatang);
  if (!input.teamWaits) return { ...counted, freeCap: false };
  const waiting = waitingTeamCap(input.freeCapSatang, counted);
  return waiting ? { ...waiting, freeCap: true } : null;
}

/// The cap a reader shows: `teamCap`'s, or, for a waiting team with the free cap off, the counted-in cap that every reader
/// showed before item 305c, unchanged (the brief: off behaves exactly as today). The meter refuses such a team's every
/// call `not_counted_in` whatever this says, and the chat says that refusal in words.
export function shownCap(
  env: SelfServeCapEnv,
  defaultCapSatang: number,
  state: { capOverride: { capSatang: number } | null | undefined; teamWaits?: true },
): TeamCap {
  const input = { teamWaits: state.teamWaits === true, capOverride: state.capOverride, defaultCapSatang,
    freeCapSatang: freeCapOrOff(env) };
  return teamCap(input) ?? { ...effectiveCap(state.capOverride, defaultCapSatang), freeCap: false };
}
