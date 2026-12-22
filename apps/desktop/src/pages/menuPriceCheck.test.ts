// Unit tests for five-row menu price verification against original source (UX D02, #1159).
// Verifies integer satang formatting via @manut/format, duplicate item, missing row, fractional baht,
// ambiguous price, source version invalidation with prior authorized readability, permission loss,
// nonvisual row order, and non-mutating review boundary.
import { describe, expect, it } from "vitest";
import {
  bumpMenuSourceVersion,
  createSyntheticMenuReviewState,
  evaluateMenuPriceChecks,
  formatBahtOrDash,
  formatDeltaOrDash,
  MENU_REVIEW_BOUNDARY,
  resolveSourceInspection,
  SYNTHETIC_FIVE_ROW_MENU,
  SYNTHETIC_SOURCE_V1,
  toggleRowVerified,
  type MenuProposedRow,
  type MenuSourceRow,
} from "./menuPriceCheck";

describe("menuPriceCheck integer satang evaluation and invariants (#1159)", () => {
  it("evaluates the synthetic five-row menu with exact integer satang totals and fractional baht formatting", () => {
    const state = createSyntheticMenuReviewState("shop-a");
    const { rows, summary } = evaluateMenuPriceChecks({
      sourceVersion: state.currentSourceVersion,
      sourceRows: state.sourceRows,
      proposedRows: state.proposedRows,
      verifiedIds: state.verifiedIds,
      authorized: true,
    });

    expect(rows).toHaveLength(5);
    expect(rows.map((r) => r.orderIndex)).toEqual([0, 1, 2, 3, 4]);
    expect(rows.map((r) => r.status)).toEqual(["unchanged", "changed", "changed", "unchanged", "unresolved"]);

    // Fractional baht formatted from integer satang via @manut/format.
    expect(formatBahtOrDash(rows[1]!.previousSatang)).toBe("฿55.50");
    expect(formatBahtOrDash(rows[1]!.proposedSatang)).toBe("฿60.50");
    expect(formatDeltaOrDash(rows[1]!.deltaSatang)).toBe("+฿5");
    expect(formatBahtOrDash(rows[2]!.previousSatang)).toBe("฿95");
    expect(formatBahtOrDash(rows[2]!.proposedSatang)).toBe("฿105.50");
    expect(formatDeltaOrDash(rows[2]!.deltaSatang)).toBe("+฿10.50");

    // Exact integer satang sums:
    // Previous (rows 1..4): 7500 + 5550 + 9500 + 8500 = 31050 (฿310.50)
    // Proposed (rows 1..5): 7500 + 6050 + 10550 + 8500 + 7000 = 39600 (฿396)
    // Comparable net delta (rows 1..4): 0 + 500 + 1050 + 0 = +1550 (+฿15.50)
    expect(summary.totalRows).toBe(5);
    expect(summary.unchangedCount).toBe(2);
    expect(summary.changedCount).toBe(2);
    expect(summary.unresolvedCount).toBe(1);
    expect(summary.previousTotalSatang).toBe(31050);
    expect(summary.proposedTotalSatang).toBe(39600);
    expect(summary.netDeltaSatang).toBe(1550);
    expect(formatBahtOrDash(summary.previousTotalSatang)).toBe("฿310.50");
    expect(formatBahtOrDash(summary.proposedTotalSatang)).toBe("฿396");
    expect(formatDeltaOrDash(summary.netDeltaSatang)).toBe("+฿15.50");
    expect(summary.boundary).toEqual(MENU_REVIEW_BOUNDARY);

    // Unresolved missing row cannot be marked verified.
    expect(rows[4]!.unresolvedReason).toBe("missing_source");
    expect(rows[4]!.canMarkVerified).toBe(false);
    const badVerify = toggleRowVerified(rows, new Set(), rows[4]!.id, true);
    expect(badVerify.ok).toBe(false);
    expect(badVerify.reason).toBe("unresolved");
    expect(badVerify.boundary).toEqual({ mutatesLivePrices: false, publishesMenu: false });

    // Changed row can be marked verified by owner without mutating live prices or publishing.
    const goodVerify = toggleRowVerified(rows, new Set(), rows[1]!.id, true);
    expect(goodVerify.ok).toBe(true);
    expect(goodVerify.verifiedIds.has(rows[1]!.id)).toBe(true);
    expect(goodVerify.boundary).toEqual({ mutatesLivePrices: false, publishesMenu: false });
  });

  it("flags duplicate items, ambiguous prices, and non-integer float prices as unresolved", () => {
    const proposed: MenuProposedRow[] = [
      ...SYNTHETIC_FIVE_ROW_MENU.slice(0, 2),
      {
        id: "dup-1",
        itemName: "Iced Thai Tea",
        previousSatang: 5550,
        proposedSatang: 6500,
        sourceRowId: "src-2",
        sourceVersionChecked: 1,
        reason: "Duplicate entry in draft",
      },
      {
        id: "ambig-1",
        itemName: "Chef Special",
        previousSatang: 12000,
        proposedSatang: 13000,
        sourceRowId: "src-4",
        sourceVersionChecked: 1,
        reason: "Range 120-140 in note",
        ambiguous: true,
      },
      {
        id: "float-1",
        itemName: "Bad Float Item",
        previousSatang: 5000,
        proposedSatang: 55.5, // Non-integer satang must be refused!
        sourceRowId: "src-1",
        sourceVersionChecked: 1,
        reason: "Corrupt float amount",
      },
    ];

    const { rows } = evaluateMenuPriceChecks({
      sourceVersion: 1,
      sourceRows: SYNTHETIC_SOURCE_V1,
      proposedRows: proposed,
      authorized: true,
    });

    // Both Iced Thai Tea rows flagged duplicate_item -> unresolved, never verifiable.
    expect(rows[1]!.status).toBe("unresolved");
    expect(rows[1]!.unresolvedReason).toBe("duplicate_item");
    expect(rows[1]!.canMarkVerified).toBe(false);
    expect(rows[2]!.status).toBe("unresolved");
    expect(rows[2]!.unresolvedReason).toBe("duplicate_item");

    // Ambiguous price stays unresolved.
    expect(rows[3]!.status).toBe("unresolved");
    expect(rows[3]!.unresolvedReason).toBe("ambiguous_price");
    expect(rows[3]!.canMarkVerified).toBe(false);

    // Non-integer satang rejected as invalid_satang.
    expect(rows[4]!.status).toBe("unresolved");
    expect(rows[4]!.unresolvedReason).toBe("invalid_satang");
    expect(rows[4]!.canMarkVerified).toBe(false);
  });

  it("invalidates affected evidence on source version bump while keeping prior version readable when authorized", () => {
    const initial = createSyntheticMenuReviewState("shop-a");
    const eval1 = evaluateMenuPriceChecks({
      sourceVersion: initial.currentSourceVersion,
      sourceRows: initial.sourceRows,
      proposedRows: initial.proposedRows,
      verifiedIds: new Set(["menu-2"]),
      authorized: true,
    });
    expect(eval1.rows[1]!.verifiedByOwner).toBe(true);

    const v2Source: MenuSourceRow[] = SYNTHETIC_SOURCE_V1.map((s) =>
      s.rowId === "src-2"
        ? { ...s, sourceVersion: 2, priceSatang: 5800, rawLabel: "Menu sheet v2 · Row 3 · Iced Thai Tea · ฿58" }
        : { ...s, sourceVersion: 2 },
    );

    const bumped = bumpMenuSourceVersion(
      { ...initial, verifiedIds: new Set(["menu-2"]) },
      { nextSourceVersion: 2, nextSourceRows: v2Source, authorized: true },
    );

    expect(bumped.currentSourceVersion).toBe(2);
    expect(bumped.priorSourceVersion).toBe(1);
    expect(bumped.verifiedIds.size).toBe(0);

    const eval2 = evaluateMenuPriceChecks({
      sourceVersion: bumped.currentSourceVersion,
      sourceRows: bumped.sourceRows,
      proposedRows: bumped.proposedRows,
      verifiedIds: bumped.verifiedIds,
      authorized: true,
      priorSourceVersion: bumped.priorSourceVersion,
    });

    expect(eval2.summary.priorVersionReadable).toBe(true);
    expect(eval2.rows[1]!.status).toBe("unresolved");
    expect(eval2.rows[1]!.unresolvedReason).toBe("outdated_source");
    expect(eval2.rows[1]!.evidenceInvalidated).toBe(true);
    expect(eval2.rows[1]!.verifiedByOwner).toBe(false);
    expect(eval2.rows[1]!.canMarkVerified).toBe(false);

    const inspected = resolveSourceInspection(eval2.rows[1]!, bumped, true);
    expect(inspected.allowed).toBe(true);
    if (inspected.allowed) {
      expect(inspected.invalidated).toBe(true);
      expect(inspected.sourceRow.priceSatang).toBe(5800);
      expect(inspected.priorRow?.priceSatang).toBe(5550);
    }
  });

  it("hides restricted source evidence and blocks verification on permission loss", () => {
    const state = createSyntheticMenuReviewState("shop-a");
    const { rows, summary } = evaluateMenuPriceChecks({
      sourceVersion: state.currentSourceVersion,
      sourceRows: state.sourceRows,
      proposedRows: state.proposedRows,
      verifiedIds: new Set(["menu-1"]),
      authorized: false,
      priorSourceVersion: 1,
    });

    expect(summary.priorVersionReadable).toBe(false);
    expect(rows.every((r) => r.sourceLabel === null && r.sourceSatang === null && !r.canMarkVerified && !r.verifiedByOwner)).toBe(true);

    const inspected = resolveSourceInspection(rows[1]!, state, false);
    expect(inspected).toEqual({
      allowed: false,
      reason: "restricted",
      sourceRow: null,
      priorRow: null,
      invalidated: false,
    });

    const verifyAttempt = toggleRowVerified(rows, new Set(), rows[1]!.id, false);
    expect(verifyAttempt.ok).toBe(false);
    expect(verifyAttempt.reason).toBe("unauthorized");
  });
});
