// Menu price verification against original source rows (UX D02, #1159).
//
// CLAUDE.md MONEY RULE: every price and delta is stored as an integer satang (whole safe integer, zero floats)
// and formatted exclusively through `@manut/format` (`formatMoney` / `formatSignedMoney`).
//
// Key invariants:
// - Explicit `unchanged`, `changed`, or `unresolved` status on every row with original source values and reasons.
// - Missing, outdated, duplicate, ambiguous, or non-integer prices remain `unresolved` and can NEVER be marked
//   verified automatically or manually while unresolved.
// - Source version bump invalidates affected evidence and clears stale verification marks while keeping the prior
//   source version readable when authorized.
// - Permission loss (`authorized === false`) hides restricted source details and blocks verification fail-closed.
// - Review alone NEVER mutates live prices or publishes a menu (`MENU_REVIEW_BOUNDARY`).
import { formatMoney, formatSignedMoney } from "@manut/format";
import { maskSecrets } from "../lib/secrets";

export type MenuPriceStatus = "unchanged" | "changed" | "unresolved";

export type UnresolvedReason =
  | "missing_source"
  | "outdated_source"
  | "ambiguous_price"
  | "duplicate_item"
  | "invalid_satang";

export interface MenuReviewBoundary {
  readonly mutatesLivePrices: false;
  readonly publishesMenu: false;
}

export const MENU_REVIEW_BOUNDARY: MenuReviewBoundary = Object.freeze({
  mutatesLivePrices: false,
  publishesMenu: false,
});

export interface MenuSourceRow {
  readonly rowId: string;
  readonly sourceVersion: number;
  readonly lineNumber: number;
  readonly itemName: string;
  /** Integer satang, or null when missing/ambiguous in the source document. */
  readonly priceSatang: number | null;
  readonly rawLabel: string;
}

export interface MenuProposedRow {
  readonly id: string;
  readonly itemName: string;
  /** Integer satang for the previous price shown before this proposal, or null if absent. */
  readonly previousSatang: number | null;
  /** Integer satang for the proposed price, or null if missing/unparseable. */
  readonly proposedSatang: number | null;
  readonly sourceRowId: string | null;
  readonly sourceVersionChecked: number;
  readonly reason: string;
  readonly ambiguous?: boolean;
}

export interface MenuPriceCheckRow {
  readonly id: string;
  readonly orderIndex: number;
  readonly itemName: string;
  readonly previousSatang: number | null;
  readonly proposedSatang: number | null;
  readonly sourceSatang: number | null;
  readonly deltaSatang: number | null;
  readonly sourceRowId: string | null;
  readonly sourceLineNumber: number | null;
  readonly sourceLabel: string | null;
  readonly sourceVersion: number;
  readonly status: MenuPriceStatus;
  readonly unresolvedReason: UnresolvedReason | null;
  readonly evidenceInvalidated: boolean;
  readonly canMarkVerified: boolean;
  readonly verifiedByOwner: boolean;
  readonly reason: string;
}

export interface MenuPriceCheckSummary {
  readonly totalRows: number;
  readonly unchangedCount: number;
  readonly changedCount: number;
  readonly unresolvedCount: number;
  readonly verifiedCount: number;
  readonly previousTotalSatang: number;
  readonly proposedTotalSatang: number;
  readonly netDeltaSatang: number;
  readonly sourceVersion: number;
  readonly priorVersionReadable: boolean;
  readonly boundary: MenuReviewBoundary;
}

export type SourceInspectionResult =
  | {
      readonly allowed: true;
      readonly rowId: string;
      readonly sourceRow: MenuSourceRow;
      readonly priorRow: MenuSourceRow | null;
      readonly invalidated: boolean;
    }
  | {
      readonly allowed: false;
      readonly reason: "restricted" | "missing";
      readonly sourceRow: null;
      readonly priorRow: null;
      readonly invalidated: boolean;
    };

export interface MenuPriceReviewState {
  readonly shopId: string;
  readonly currentSourceVersion: number;
  readonly sourceRows: readonly MenuSourceRow[];
  readonly priorSourceVersion: number | null;
  readonly priorSourceRows: readonly MenuSourceRow[];
  readonly proposedRows: readonly MenuProposedRow[];
  readonly verifiedIds: ReadonlySet<string>;
}

export const MAX_MENU_CHECK_ROWS = 50;

/** Strictly validates non-negative integer satang (zero floats allowed). */
export function isValidSatang(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Format non-negative integer satang via `@manut/format`, or return `"-"` when unavailable. */
export function formatBahtOrDash(satang: number | null): string {
  if (!isValidSatang(satang)) return "-";
  return formatMoney(satang);
}

/** Format signed integer satang delta via `@manut/format`, prefixing `+` for positive increases. */
export function formatDeltaOrDash(deltaSatang: number | null): string {
  if (typeof deltaSatang !== "number" || !Number.isSafeInteger(deltaSatang)) return "-";
  if (deltaSatang > 0) return `+${formatMoney(deltaSatang)}`;
  return formatSignedMoney(deltaSatang);
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

function cleanLabel(text: string): string {
  return maskSecrets(text).replace(/\s+/g, " ").trim().slice(0, 180);
}

/** Synthetic 5-row menu fixture with integer satang (incl. fractional baht ฿55.50, ฿60.50, ฿105.50) and all 3 statuses. */
export const SYNTHETIC_SOURCE_V1: readonly MenuSourceRow[] = Object.freeze([
  {
    rowId: "src-1",
    sourceVersion: 1,
    lineNumber: 2,
    itemName: "Pad Krapao Moo",
    priceSatang: 7500,
    rawLabel: "Menu sheet v1 · Row 2 · Pad Krapao Moo · ฿75",
  },
  {
    rowId: "src-2",
    sourceVersion: 1,
    lineNumber: 3,
    itemName: "Iced Thai Tea",
    priceSatang: 5550,
    rawLabel: "Menu sheet v1 · Row 3 · Iced Thai Tea · ฿55.50",
  },
  {
    rowId: "src-3",
    sourceVersion: 1,
    lineNumber: 4,
    itemName: "Mango Sticky Rice",
    priceSatang: 9500,
    rawLabel: "Menu sheet v1 · Row 4 · Mango Sticky Rice · ฿95",
  },
  {
    rowId: "src-4",
    sourceVersion: 1,
    lineNumber: 5,
    itemName: "Green Curry Chicken",
    priceSatang: 8500,
    rawLabel: "Menu sheet v1 · Row 5 · Green Curry Chicken · ฿85",
  },
]);

export const SYNTHETIC_FIVE_ROW_MENU: readonly MenuProposedRow[] = Object.freeze([
  {
    id: "menu-1",
    itemName: "Pad Krapao Moo",
    previousSatang: 7500,
    proposedSatang: 7500,
    sourceRowId: "src-1",
    sourceVersionChecked: 1,
    reason: "Matches original menu sheet row 2.",
  },
  {
    id: "menu-2",
    itemName: "Iced Thai Tea",
    previousSatang: 5550,
    proposedSatang: 6050,
    sourceRowId: "src-2",
    sourceVersionChecked: 1,
    reason: "Updated for new milk and tea cost (+฿5).",
  },
  {
    id: "menu-3",
    itemName: "Mango Sticky Rice",
    previousSatang: 9500,
    proposedSatang: 10550,
    sourceRowId: "src-3",
    sourceVersionChecked: 1,
    reason: "Seasonal mango price adjustment (+฿10.50).",
  },
  {
    id: "menu-4",
    itemName: "Green Curry Chicken",
    previousSatang: 8500,
    proposedSatang: 8500,
    sourceRowId: "src-4",
    sourceVersionChecked: 1,
    reason: "Matches original menu sheet row 5.",
  },
  {
    id: "menu-5",
    itemName: "Seasonal Fruit Smoothie",
    previousSatang: null,
    proposedSatang: 7000,
    sourceRowId: null,
    sourceVersionChecked: 1,
    reason: "No matching row in source sheet; needs manual owner check.",
  },
]);

export function createSyntheticMenuReviewState(shopId: string): MenuPriceReviewState {
  return {
    shopId,
    currentSourceVersion: 1,
    sourceRows: SYNTHETIC_SOURCE_V1,
    priorSourceVersion: null,
    priorSourceRows: [],
    proposedRows: SYNTHETIC_FIVE_ROW_MENU,
    verifiedIds: new Set<string>(),
  };
}

/** Evaluate proposed menu rows against original source rows in deterministic DOM/SR order. */
export function evaluateMenuPriceChecks(opts: {
  sourceVersion: number;
  sourceRows: readonly MenuSourceRow[];
  proposedRows: readonly MenuProposedRow[];
  verifiedIds?: ReadonlySet<string>;
  authorized: boolean;
  priorSourceVersion?: number | null;
}): { readonly rows: MenuPriceCheckRow[]; readonly summary: MenuPriceCheckSummary } {
  const { sourceVersion, sourceRows, proposedRows, verifiedIds = new Set<string>(), authorized, priorSourceVersion = null } = opts;
  const boundedProposed = proposedRows.slice(0, MAX_MENU_CHECK_ROWS);
  const sourceById = new Map<string, MenuSourceRow>();
  const sourceNameCounts = new Map<string, number>();
  for (const s of sourceRows) {
    sourceById.set(s.rowId, s);
    const key = normalizeName(s.itemName);
    sourceNameCounts.set(key, (sourceNameCounts.get(key) ?? 0) + 1);
  }
  const proposedNameCounts = new Map<string, number>();
  for (const p of boundedProposed) {
    const key = normalizeName(p.itemName);
    proposedNameCounts.set(key, (proposedNameCounts.get(key) ?? 0) + 1);
  }

  let unchangedCount = 0;
  let changedCount = 0;
  let unresolvedCount = 0;
  let verifiedCount = 0;
  let previousTotalSatang = 0;
  let proposedTotalSatang = 0;
  let netDeltaSatang = 0;

  const rows: MenuPriceCheckRow[] = boundedProposed.map((prop, orderIndex) => {
    const key = normalizeName(prop.itemName);
    const isDuplicate = (proposedNameCounts.get(key) ?? 0) > 1 || (sourceNameCounts.get(key) ?? 0) > 1;
    const matched = prop.sourceRowId ? (sourceById.get(prop.sourceRowId) ?? null) : null;

    const validProposed = isValidSatang(prop.proposedSatang);
    const validPrevious = isValidSatang(prop.previousSatang);
    const validSource = matched !== null && isValidSatang(matched.priceSatang);

    const hasInvalidRawPrice =
      (prop.proposedSatang !== null && !validProposed) ||
      (prop.previousSatang !== null && !validPrevious) ||
      (matched !== null && matched.priceSatang !== null && !validSource);

    const outdated =
      prop.sourceVersionChecked < sourceVersion ||
      (matched !== null && matched.sourceVersion !== prop.sourceVersionChecked);

    let status: MenuPriceStatus;
    let unresolvedReason: UnresolvedReason | null = null;
    let evidenceInvalidated = false;

    if (isDuplicate) {
      status = "unresolved";
      unresolvedReason = "duplicate_item";
    } else if (hasInvalidRawPrice) {
      status = "unresolved";
      unresolvedReason = "invalid_satang";
    } else if (prop.ambiguous === true) {
      status = "unresolved";
      unresolvedReason = "ambiguous_price";
    } else if (!matched) {
      status = "unresolved";
      unresolvedReason = "missing_source";
    } else if (outdated) {
      status = "unresolved";
      unresolvedReason = "outdated_source";
      evidenceInvalidated = true;
    } else if (!validSource || !validProposed) {
      status = "unresolved";
      unresolvedReason = "ambiguous_price";
    } else if (prop.proposedSatang === matched.priceSatang) {
      status = "unchanged";
    } else {
      status = "changed";
    }

    const sourceSatang = validSource ? matched.priceSatang : null;
    const previousSatang = validPrevious ? prop.previousSatang : sourceSatang;
    const proposedSatang = validProposed ? prop.proposedSatang : null;
    const deltaSatang =
      status !== "unresolved" && sourceSatang !== null && proposedSatang !== null
        ? proposedSatang - sourceSatang
        : null;

    if (previousSatang !== null) previousTotalSatang += previousSatang;
    if (proposedSatang !== null) proposedTotalSatang += proposedSatang;
    if (deltaSatang !== null) netDeltaSatang += deltaSatang;

    if (status === "unchanged") unchangedCount += 1;
    else if (status === "changed") changedCount += 1;
    else unresolvedCount += 1;

    // Unresolved rows and unauthorized sessions can NEVER be marked verified.
    const canMarkVerified = authorized && status !== "unresolved";
    const verifiedByOwner = canMarkVerified && verifiedIds.has(prop.id);
    if (verifiedByOwner) verifiedCount += 1;

    return {
      id: prop.id,
      orderIndex,
      itemName: cleanLabel(prop.itemName),
      previousSatang,
      proposedSatang,
      sourceSatang: authorized ? sourceSatang : null,
      deltaSatang,
      sourceRowId: matched?.rowId ?? prop.sourceRowId,
      sourceLineNumber: authorized && matched ? matched.lineNumber : null,
      sourceLabel: authorized && matched ? cleanLabel(matched.rawLabel) : null,
      sourceVersion: matched?.sourceVersion ?? prop.sourceVersionChecked,
      status,
      unresolvedReason,
      evidenceInvalidated,
      canMarkVerified,
      verifiedByOwner,
      reason: cleanLabel(prop.reason),
    };
  });

  return {
    rows,
    summary: {
      totalRows: rows.length,
      unchangedCount,
      changedCount,
      unresolvedCount,
      verifiedCount,
      previousTotalSatang,
      proposedTotalSatang,
      netDeltaSatang,
      sourceVersion,
      priorVersionReadable: authorized && priorSourceVersion !== null,
      boundary: MENU_REVIEW_BOUNDARY,
    },
  };
}

/** Toggle owner verification on one row; strictly refuses unresolved rows and unauthorized sessions. */
export function toggleRowVerified(
  rows: readonly MenuPriceCheckRow[],
  verifiedIds: ReadonlySet<string>,
  rowId: string,
  authorized: boolean,
): {
  readonly ok: boolean;
  readonly verifiedIds: Set<string>;
  readonly reason?: "unresolved" | "unauthorized" | "not_found";
  readonly boundary: MenuReviewBoundary;
} {
  const next = new Set(verifiedIds);
  if (!authorized) {
    return { ok: false, verifiedIds: next, reason: "unauthorized", boundary: MENU_REVIEW_BOUNDARY };
  }
  const target = rows.find((r) => r.id === rowId);
  if (!target) {
    return { ok: false, verifiedIds: next, reason: "not_found", boundary: MENU_REVIEW_BOUNDARY };
  }
  if (target.status === "unresolved" || !target.canMarkVerified) {
    next.delete(rowId);
    return { ok: false, verifiedIds: next, reason: "unresolved", boundary: MENU_REVIEW_BOUNDARY };
  }
  if (next.has(rowId)) next.delete(rowId);
  else next.add(rowId);
  return { ok: true, verifiedIds: next, boundary: MENU_REVIEW_BOUNDARY };
}

/** Bump the source version: invalidates affected evidence and keeps the prior version readable where authorized. */
export function bumpMenuSourceVersion(
  state: MenuPriceReviewState,
  input: {
    readonly nextSourceVersion: number;
    readonly nextSourceRows: readonly MenuSourceRow[];
    readonly authorized: boolean;
  },
): MenuPriceReviewState {
  const nextVer = Math.max(state.currentSourceVersion + 1, Math.trunc(input.nextSourceVersion));
  return {
    ...state,
    priorSourceVersion: input.authorized ? state.currentSourceVersion : null,
    priorSourceRows: input.authorized ? state.sourceRows : [],
    currentSourceVersion: nextVer,
    sourceRows: input.nextSourceRows,
    // Clear stale verification marks because source evidence changed.
    verifiedIds: new Set<string>(),
  };
}

/** Resolve source inspection for a row: hides restricted source data on permission loss and preserves prior authorized version. */
export function resolveSourceInspection(
  row: MenuPriceCheckRow,
  state: MenuPriceReviewState,
  authorized: boolean,
): SourceInspectionResult {
  if (!authorized) {
    return { allowed: false, reason: "restricted", sourceRow: null, priorRow: null, invalidated: row.evidenceInvalidated };
  }
  const sourceRow = row.sourceRowId ? (state.sourceRows.find((s) => s.rowId === row.sourceRowId) ?? null) : null;
  if (!sourceRow) {
    return { allowed: false, reason: "missing", sourceRow: null, priorRow: null, invalidated: row.evidenceInvalidated };
  }
  const priorRow = row.sourceRowId ? (state.priorSourceRows.find((s) => s.rowId === row.sourceRowId) ?? null) : null;
  return {
    allowed: true,
    rowId: row.id,
    sourceRow,
    priorRow,
    invalidated: row.evidenceInvalidated,
  };
}
