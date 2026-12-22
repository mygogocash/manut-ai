// Component and model tests for SalesReportView & salesExplain (UX D03, #1160).
// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import { setLang } from "../i18n";
import { SalesReportView } from "./SalesReportView";
import {
  applySalesRefreshResult,
  buildSalesReportViewModel,
  clearSalesExplainCache,
  createSyntheticSalesSnapshot,
  isSalesSummaryItem,
  readSalesSnapshot,
  rememberSalesSnapshot,
  SALES_EXPLAIN_BOUNDARY,
  SYNTHETIC_TWELVE_RECEIPTS_FIXTURE,
  type SalesReportSnapshot,
} from "./salesExplain";

let host: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(node: React.ReactElement): HTMLDivElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(node);
  });
  return host;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setLang("en");
  clearSalesExplainCache();
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  host?.remove();
  host = null;
  vi.restoreAllMocks();
});

describe("SalesReportView & salesExplain (UX D03, #1160)", () => {
  it("displays 12 synthetic receipts summing to ฿4,140.00 with text summary, HTML table, and SVG chart in agreement and summary/table before chart", () => {
    const snapshot = createSyntheticSalesSnapshot("pilot:shop-a", "Northlight Studio", "daily-summary:0");
    const el = mount(<SalesReportView snapshot={snapshot} />);

    // Zero heading roles inside the panel so made-canvas preserves strictly one heading for e2e/made-menu.spec.ts.
    expect(el.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')).toHaveLength(0);

    // Exact ฿4,140.00 in summary, table footer, and chart total.
    expect(el.querySelector('[data-testid="sr-total"]')?.textContent).toBe("฿4,140.00");
    expect(el.querySelector('[data-testid="sr-summary-text"]')?.textContent).toContain("฿4,140.00");
    expect(el.querySelector('[data-testid="sr-summary-text"]')?.textContent).toContain("12");
    expect(el.querySelector('[data-testid="sr-table-total"]')?.textContent).toBe("฿4,140.00");
    expect(el.querySelector('[data-testid="sr-chart-total"]')?.textContent).toContain("฿4,140.00");

    // Fractional baht and Asia/Bangkok midnight boundary receipt are displayed cleanly.
    const rows = [...el.querySelectorAll<HTMLTableRowElement>('[data-testid="sr-row"]')];
    expect(rows).toHaveLength(12);
    expect(rows[0]?.textContent).toContain("RCP-20261221-001");
    expect(rows[0]?.textContent).toContain("2026-12-21 00:05");
    expect(rows[1]?.textContent).toContain("฿145.50");
    expect(rows[3]?.textContent).toContain("฿365.25");
    expect(rows[4]?.textContent).toContain("฿199.75");
    expect(rows[6]?.textContent).toContain("฿312.50");

    // Summary and HTML table appear strictly BEFORE the optional visualization in DOM order.
    const summaryEl = el.querySelector('[data-testid="sr-summary"]')!;
    const tableEl = el.querySelector('[data-testid="sr-table"]')!;
    const chartEl = el.querySelector('[data-testid="sr-chart-section"]')!;
    expect(summaryEl.compareDocumentPosition(tableEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tableEl.compareDocumentPosition(chartEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Read-only boundary invariant holds.
    const vm = buildSalesReportViewModel(snapshot);
    expect(vm.boundary).toEqual(SALES_EXPLAIN_BOUNDARY);
  });

  it("counts a repeated receipt ID strictly once and surfaces the duplicate banner without inflating totals", () => {
    const base = createSyntheticSalesSnapshot("pilot:shop-a", "Northlight Studio", "daily-summary:0");
    const dupSnapshot: SalesReportSnapshot = {
      ...base,
      receipts: [
        ...base.receipts,
        { ...base.receipts[2]!, at: base.receipts[2]!.at + 60_000 },
      ],
    };

    const el = mount(<SalesReportView snapshot={dupSnapshot} />);
    expect(el.querySelector('[data-testid="sr-total"]')?.textContent).toBe("฿4,140.00");
    expect(el.querySelector('[data-testid="sr-table-total"]')?.textContent).toBe("฿4,140.00");
    expect(el.querySelector('[data-testid="sr-chart-total"]')?.textContent).toContain("฿4,140.00");
    expect(el.querySelectorAll('[data-testid="sr-row"]')).toHaveLength(12);
    expect(el.querySelector('[data-testid="sr-duplicates-banner"]')?.textContent).toContain("RCP-20261221-003");
    expect(el.querySelector('[data-testid="sr-row-dup"]')?.textContent).toContain("2");
  });

  it("shows distinct messages for zero sales, incomplete/restricted sources, and retrieval failure (never ฿0.00 on failure)", () => {
    // 1. Verified zero sales: distinct zero banner + ฿0.00.
    const zeroSnap = createSyntheticSalesSnapshot("pilot:shop-a", "Northlight Studio", "daily-summary:0", {
      receipts: [],
    });
    const el = mount(<SalesReportView snapshot={zeroSnap} />);
    expect(el.querySelector('[data-testid="sales-report"]')?.getAttribute("data-status")).toBe("zero_sales");
    expect(el.querySelector('[data-testid="sr-zero-banner"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="sr-incomplete-banner"]')).toBeNull();
    expect(el.querySelector('[data-testid="sr-failed-banner"]')).toBeNull();
    expect(el.querySelector('[data-testid="sr-total"]')?.textContent).toBe("฿0.00");

    // 2. Incomplete data with missing & restricted sources: qualifies total and withholds restricted rows.
    const incompleteSnap = createSyntheticSalesSnapshot("pilot:shop-a", "Northlight Studio", "daily-summary:0", {
      sources: [
        { id: "src-line", name: "LINE OA", channel: "line", status: "included" },
        { id: "src-shopee", name: "Shopee", channel: "shopee", status: "restricted" },
        { id: "src-lazada", name: "Lazada", channel: "lazada", status: "missing" },
        { id: "src-pos", name: "Counter POS", channel: "shop", status: "included" },
      ],
    });
    act(() => {
      root!.render(<SalesReportView snapshot={incompleteSnap} />);
    });
    expect(el.querySelector('[data-testid="sales-report"]')?.getAttribute("data-status")).toBe("incomplete");
    expect(el.querySelector('[data-testid="sr-incomplete-banner"]')?.textContent).toContain("Shopee");
    expect(el.querySelector('[data-testid="sr-incomplete-banner"]')?.textContent).toContain("Lazada");
    expect(el.querySelector('[data-testid="sr-zero-banner"]')).toBeNull();
    // LINE (฿1,472.50) + Counter POS (฿570.25) = ฿2,042.75; Shopee & Lazada rows are absent.
    expect(el.querySelector('[data-testid="sr-total"]')?.textContent).toBe("฿2,042.75");
    expect(el.querySelectorAll('[data-testid="sr-row"]')).toHaveLength(7);

    // 3. Retrieval failure: distinct failed banner and ZERO ฿0.00 anywhere in the DOM.
    const failedSnap = applySalesRefreshResult(null, zeroSnap, {
      ok: false,
      offline: true,
      reason: "network_offline",
    });
    act(() => {
      root!.render(<SalesReportView snapshot={failedSnap} onRefresh={() => {}} />);
    });
    expect(el.querySelector('[data-testid="sales-report"]')?.getAttribute("data-status")).toBe("failed");
    expect(el.querySelector('[data-testid="sr-failed-banner"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="sr-total"]')).toBeNull();
    expect(el.querySelector('[data-testid="sr-table"]')).toBeNull();
    expect(el.textContent).not.toContain("฿0.00");
  });

  it("preserves last-known total during offline refresh failure instead of overwriting with zero", () => {
    const verified = createSyntheticSalesSnapshot("pilot:shop-a", "Northlight Studio", "daily-summary:0");
    const afterOffline = applySalesRefreshResult(verified, verified, {
      ok: false,
      offline: true,
      reason: "offline",
    });

    const el = mount(<SalesReportView snapshot={afterOffline} onRefresh={() => {}} />);
    expect(el.querySelector('[data-testid="sr-offline-tag"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="sr-refresh-failed-banner"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="sr-total"]')?.textContent).toBe("฿4,140.00");
    expect(el.querySelectorAll('[data-testid="sr-row"]')).toHaveLength(12);
  });

  it("opens a receipt source (masking secrets) and restores active filter, scroll position, and exact focus on return", () => {
    const SECRET = "ghp_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
    const base = createSyntheticSalesSnapshot("pilot:shop-a", "Northlight Studio", "daily-summary:0");
    const withSecret: SalesReportSnapshot = {
      ...base,
      receipts: base.receipts.map((r, i) =>
        i === 2 ? { ...r, sourceExcerpt: `Order note with token ${SECRET}` } : r,
      ),
    };

    const el = mount(<SalesReportView snapshot={withSecret} />);

    // Filter to LINE channel (4 receipts, ฿1,472.50).
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="sr-filter-line"]')?.click();
    });
    expect(el.querySelectorAll('[data-testid="sr-row"]')).toHaveLength(4);
    expect(el.querySelector('[data-testid="sr-table-total"]')?.textContent).toBe("฿1,472.50");

    // Simulate scrolling down the table container before inspecting receipt #2 in the filtered list (RCP-20261221-003).
    const wrap = el.querySelector<HTMLDivElement>('[data-testid="sr-table-wrap"]')!;
    wrap.scrollTop = 92;

    const inspectButtons = [...el.querySelectorAll<HTMLButtonElement>('[data-testid="sr-inspect-source"]')];
    const targetBtn = inspectButtons[1]!;
    act(() => {
      targetBtn.click();
    });

    const drawer = el.querySelector('[data-testid="sr-source-drawer"]');
    expect(drawer?.getAttribute("data-receipt-id")).toBe("RCP-20261221-003");
    // Raw secret never reaches the DOM.
    expect(drawer?.textContent).not.toContain(SECRET);
    expect(el.querySelector('[data-testid="sr-drawer-amount"]')?.textContent).toContain("฿420.00");

    // Change filter while drawer is open to verify return strictly restores the captured filter + scroll + focus.
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="sr-filter-shopee"]')?.click();
    });
    expect(el.querySelectorAll('[data-testid="sr-row"]')).toHaveLength(3);

    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="sr-return-receipt"]')?.click();
    });

    expect(el.querySelector('[data-testid="sr-source-drawer"]')).toBeNull();
    expect(el.querySelector('[data-testid="sr-filter-line"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(el.querySelectorAll('[data-testid="sr-row"]')).toHaveLength(4);
    expect(el.querySelector<HTMLDivElement>('[data-testid="sr-table-wrap"]')?.scrollTop).toBe(92);
    const restoredBtn = el.querySelectorAll<HTMLButtonElement>('[data-testid="sr-inspect-source"]')[1];
    expect(document.activeElement).toBe(restoredBtn);
  });

  it("keeps the complete table and total usable when the chart fails to render or reduced motion is active", () => {
    // Silence React's expected error boundary stderr log during simulated chart failure.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const mm = vi.fn().mockReturnValue({ matches: true });
    vi.stubGlobal("matchMedia", mm);

    const snapshot = createSyntheticSalesSnapshot("pilot:shop-a", "Northlight Studio", "daily-summary:0");
    const el = mount(<SalesReportView snapshot={snapshot} simulateChartError />);

    expect(el.querySelector('[data-testid="sales-report"]')?.getAttribute("data-reduced-motion")).toBe("1");
    expect(el.querySelector('[data-testid="sr-chart-fallback"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="sr-chart"]')).toBeNull();
    // Summary and complete 12-row table remain fully visible and usable.
    expect(el.querySelector('[data-testid="sr-total"]')?.textContent).toBe("฿4,140.00");
    expect(el.querySelector('[data-testid="sr-table-total"]')?.textContent).toBe("฿4,140.00");
    expect(el.querySelectorAll('[data-testid="sr-row"]')).toHaveLength(12);

    vi.unstubAllGlobals();
  });

  it("clears workspace-scoped cached snapshots on deliberate sign-out (onDraftGen) and scopes by shop", () => {
    const snapA = createSyntheticSalesSnapshot("pilot:shop-a", "Northlight Studio", "daily-summary:0");
    const snapB = createSyntheticSalesSnapshot("pilot:shop-b", "Noi Photography", "daily-summary:0", {
      authorized: false,
    });
    rememberSalesSnapshot(snapA);
    rememberSalesSnapshot(snapB);

    expect(readSalesSnapshot("pilot:shop-a", "daily-summary:0")?.shopName).toBe("Northlight Studio");
    expect(readSalesSnapshot("pilot:shop-b", "daily-summary:0")?.authorized).toBe(false);
    expect(readSalesSnapshot("pilot:shop-c", "daily-summary:0")).toBeNull();

    raiseDraftGen();
    announceDraftGen();
    expect(readSalesSnapshot("pilot:shop-a", "daily-summary:0")).toBeNull();
    expect(readSalesSnapshot("pilot:shop-b", "daily-summary:0")).toBeNull();

    // Fixture helper sanity and item matching guard.
    expect(SYNTHETIC_TWELVE_RECEIPTS_FIXTURE.receipts).toHaveLength(12);
    expect(isSalesSummaryItem({ id: "daily-summary:0", kind: "file", who: "ton", title: "Yesterday's invoice summary" })).toBe(true);
    expect(isSalesSummaryItem({ id: "price-list:0", kind: "sheet", who: "ton", title: "Design packages" })).toBe(false);
  });
});
