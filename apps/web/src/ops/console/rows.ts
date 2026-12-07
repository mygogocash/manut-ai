import type { GateShop, ModelUsage, PilotGate, RoutinesView, Shop } from "../../api";
import { spendLevel, type SpendLevel } from "../words";
import { healthOf, type Health } from "./health";

/// What reading one thing came to. `pending` is a read that has not answered and has no earlier answer to show; a read that
/// is being asked again keeps its last good `value` until the new answer arrives, so a table never flickers to blanks.
/// `at` is when the value was read, in epoch milliseconds, so a screen can say "as of 14:02" about what it shows.
export type Reading<T> =
  | { status: "pending" }
  | { status: "ok"; value: T; at: number }
  | { status: "failed"; error: unknown };

/// The two reads that each shop's row needs beyond the shop list and the one pilot gate: its model spend and its routines,
/// from which its state is told. Nothing in either holds a customer's message or name.
export type ShopReading = { usage: Reading<ModelUsage>; routines: Reading<RoutinesView> };

/// Where a shop stands on its way to paying, as the pilot gate says it. Plan names ("Free allowance", "Pilot") are not in the
/// API yet, so the Plan column is this standing and nothing the console would have to invent.
export type Plan =
  | { kind: "pending" }
  | { kind: "unreadable" }
  | { kind: "not_started" }
  | { kind: "trial"; day: number; days: number; paidSatang: number; priceSatang: number }
  | { kind: "ended"; day: number; paidSatang: number; priceSatang: number }
  | { kind: "paid"; at: string | null };

export type Spend =
  | { kind: "pending" }
  | { kind: "unreadable" }
  | { kind: "ok"; spentSatang: number; capSatang: number; level: SpendLevel };

/// The four facts of a shop that the table and its cards both show.
export type Row = { tenant: string; name: string; selfServe: boolean; plan: Plan; spend: Spend; state: Health };

export type SortColumn = "shop" | "plan" | "month" | "state";
export type SortState = { column: SortColumn; direction: "ascending" | "descending" };

/// A figure the API sends as whole, non-negative satang. Anything else is not drawn as money: it is called unreadable, so a
/// page never shows a wrong amount or crashes on one.
function wholeSatang(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function planOf(entry: GateShop | undefined, rules: PilotGate["rules"]): Plan {
  // A shop the gate does not list (one whose record is going) cannot be told, which is not the same as having no plan.
  if (!entry) return { kind: "unreadable" };
  if (entry.paid) return { kind: "paid", at: entry.paidAt ?? null };
  if (entry.day === null) return { kind: "not_started" };
  const standing = { day: entry.day, paidSatang: entry.paidSatang, priceSatang: rules.priceSatang };
  return entry.trialEnded ? { kind: "ended", ...standing } : { kind: "trial", days: rules.trialDays, ...standing };
}

/// What a screen's own read (`useLoad`) came to, as a reading. A read that failed is `failed` even when an earlier read left
/// data: the figures of an earlier read are never drawn as if they were the newest.
export function readingOf<T>(loaded: { data: T | null; error: unknown; loadedAt: number | null }): Reading<T> {
  if (loaded.error) return { status: "failed", error: loaded.error };
  if (loaded.data !== null) return { status: "ok", value: loaded.data, at: loaded.loadedAt ?? 0 };
  return { status: "pending" };
}

export function spendOf(reading: Reading<ModelUsage>): Spend {
  if (reading.status === "pending") return { kind: "pending" };
  if (reading.status === "failed") return { kind: "unreadable" };
  const usage = reading.value;
  if (!wholeSatang(usage.spentSatang) || !wholeSatang(usage.capSatang)) return { kind: "unreadable" };
  return { kind: "ok", spentSatang: usage.spentSatang, capSatang: usage.capSatang, level: spendLevel(usage) };
}

/// A shop's state is told only from a routines read that answered: while it is pending, or after it failed, the state is
/// `checking`, and never `ok`.
export function stateOf(reading: Reading<RoutinesView>): Health {
  return healthOf(reading.status === "ok" ? reading.value : null);
}

const PENDING: ShopReading = { usage: { status: "pending" }, routines: { status: "pending" } };

/// One row for each shop, in the order the API gave them, from the reads so far. A part not read yet is `pending` and one that
/// could not be read is `unreadable`, so each cell can say which it is.
export function buildRows(
  shops: readonly Shop[],
  gate: Reading<PilotGate>,
  readings: ReadonlyMap<string, ShopReading>,
): Row[] {
  const measured = gate.status === "ok" ? new Map(gate.value.shops.map((entry) => [entry.tenant, entry])) : null;
  const planFor = (tenant: string): Plan => {
    if (gate.status === "pending") return { kind: "pending" };
    if (gate.status === "failed" || !measured) return { kind: "unreadable" };
    return planOf(measured.get(tenant), gate.value.rules);
  };
  return shops.map((shop): Row => {
    const read = readings.get(shop.tenant) ?? PENDING;
    return {
      tenant: shop.tenant,
      name: shop.name,
      selfServe: shop.selfServe === true,
      plan: planFor(shop.tenant),
      spend: spendOf(read.usage),
      state: stateOf(read.routines),
    };
  });
}

/// A row as a page that cannot read draws it, while the browser is offline: a fact that was never read (the plan or the spend, say, of a
/// page of a long table that was not on screen when the connection went) is not a bar that says it is on its way, since nothing is, but
/// "Could not be read". A fact that was read, or that failed, is as it was. The state keeps its own words: "Checking…" says that the
/// shop's health is not known and is never OK, and is true offline as it is after a read that failed.
export function heldRow(row: Row): Row {
  return {
    ...row,
    plan: row.plan.kind === "pending" ? { kind: "unreadable" } : row.plan,
    spend: row.spend.kind === "pending" ? { kind: "unreadable" } : row.spend,
  };
}

/// What a search compares: the text as the person sees it, without case, width or composition differences, so "WILLOW" finds
/// "Willow Tutoring" and a Thai name typed with a different mark order still matches itself. `toLowerCase`, not `toLocaleLowerCase`: with no
/// locale the second follows the browser's own, and a browser set to Turkish would make the "I" of "WILLOW" a dotless "ı" and find
/// nothing, so the same search would answer differently on two staff's machines.
function foldedText(text: string): string {
  return text.normalize("NFKC").toLowerCase();
}

/// The rows whose shop name holds what was typed. Nothing typed, or only spaces, keeps every row. Only the shop's name is
/// searched: an owner's name is not on the page to search, and no customer's name or message is on it at all.
export function filterRows(rows: readonly Row[], query: string): Row[] {
  const wanted = foldedText(query.trim());
  return wanted === "" ? [...rows] : rows.filter((row) => foldedText(row.name).includes(wanted));
}

const collator = new Intl.Collator(["th", "en"], { numeric: true, sensitivity: "base" });

/// How far along a shop is, as a number to order by: not started, then each day of the trial, then trial ended, then paid. A
/// shop whose plan could not be told has none.
function planOrder(plan: Plan): number | null {
  switch (plan.kind) {
    case "not_started":
      return 0;
    case "trial":
      return plan.day;
    case "ended":
      return 10_000 + plan.day;
    case "paid":
      return 20_000;
    default:
      return null;
  }
}

/// Ascending puts what needs a person first: failed runs (the most failed first), then a paused team, then a shop not yet
/// read, then OK.
function stateOrder(state: Health): number {
  switch (state.kind) {
    case "failed":
      return -state.count;
    case "paused":
      return 1;
    case "checking":
      return 2;
    case "ok":
      return 3;
  }
}

function orderOf(row: Row, column: SortColumn): number | string | null {
  switch (column) {
    case "shop":
      return row.name;
    case "plan":
      return planOrder(row.plan);
    case "month":
      return row.spend.kind === "ok" ? row.spend.spentSatang : null;
    case "state":
      return stateOrder(row.state);
  }
}

/// The rows ordered by one column, or as they came when there is no sort. A row with nothing to order by (a spend not read) is
/// last in either direction: the order never claims to know what it does not. The sort is stable, so equal rows keep the
/// order the API gave them.
export function sortRows(rows: readonly Row[], sort: SortState | null): Row[] {
  if (!sort) return [...rows];
  const sign = sort.direction === "ascending" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = orderOf(a, sort.column);
    const right = orderOf(b, sort.column);
    if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1;
    const order = typeof left === "string" && typeof right === "string" ? collator.compare(left, right) : Number(left) - Number(right);
    return sign * order;
  });
}

/// The next sort when a column's header is pressed: the first press orders by that column, the next reverses it, and the one
/// after puts the rows back as they came.
export function nextSort(current: SortState | null, column: SortColumn): SortState | null {
  if (!current || current.column !== column) return { column, direction: "ascending" };
  return current.direction === "ascending" ? { column, direction: "descending" } : null;
}

/// A table of more shops than this is shown a page at a time, and one page is this many rows (the spec's "over 500, by 50").
export const PAGING_OVER = 500;
export const PAGE_SIZE = 50;

export type PageOf<T> = { items: T[]; page: number; pageCount: number; from: number; to: number; total: number };

/// One page of `items`, counted from 1. A page past the end is the last, and none before the first. `from` and `to` are the
/// first and last item's place in the whole, counted from 1, and both 0 when there is nothing.
export function pageOf<T>(items: readonly T[], page: number, size: number = PAGE_SIZE): PageOf<T> {
  const total = items.length;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const at = Math.min(Math.max(1, Math.trunc(page) || 1), pageCount);
  const start = (at - 1) * size;
  const shown = items.slice(start, start + size);
  return { items: shown, page: at, pageCount, from: shown.length === 0 ? 0 : start + 1, to: start + shown.length, total };
}
