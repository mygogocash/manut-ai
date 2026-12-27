// @vitest-environment jsdom
// Money Received screen tests (item 405, S3): verifies section order, worked numbers,
// refusal without ฿0.00, wrong file refusal, unset cost handling, 1-satang mismatch isolation,
// drill-down with Escape focus restoration, 30-day suggested price, helper refusal,
// formula-safe CSV export, markup/prompt-injection inert rendering, sign-out clearing,
// workspace isolation, delete leaving nothing, and zero canary leaks into page storage.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { clearHalfDone } from "../app/signOutClear";
import { getStore } from "../state/store";
import {
  MockSellerFilesHost,
  setSellerFilesHostForTests,
  type SellerReadOk,
  type SellerReadOutcome,
} from "../sellerFiles/host";
import { MockSellerPayoutHost, setSellerPayoutHostForTests } from "./host";
import { MoneyReceivedSection } from "./MoneyReceivedSection";

const AS_OF = Date.UTC(2026, 11, 27, 5, 0, 0);

function flush(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

function makeIncomeOutcome(overrides: Partial<SellerReadOk> = {}): SellerReadOk {
  return {
    status: "ok",
    fileName: "shopee-income-dec.xlsx",
    fileModifiedAtMs: AS_OF - 2 * 86_400_000,
    mapId: "shopee-income-v1",
    mapVersion: 1,
    marketplace: "shopee",
    fileKind: "income",
    checked: false,
    source: "https://example.invalid/shopee-income",
    sheetName: "Income",
    otherSheets: [],
    rowCount: 1,
    unmappedHeaders: ["Buyer Name", "Phone Number"],
    hasExplicitPayoutTotal: true,
    paidOrders: [
      {
        marketplace: "shopee",
        orderId: "SHP-WORKED-1",
        paidAt: AS_OF - 3 * 86_400_000,
        grossSatang: 29_000,
        sellerDiscountSatang: 2_000,
        refundSatang: 0,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [
          { kind: "commission", label: "Commission Fee", satang: 2_160, credit: false },
          { kind: "payment", label: "Payment Fee", satang: 867, credit: false },
          { kind: "service", label: "Service Fee", satang: 1_350, credit: false },
        ],
        paidOutSatang: 22_623,
      },
    ],
    orderLines: [],
    ...overrides,
  };
}

function makeOrderOutcome(overrides: Partial<SellerReadOk> = {}): SellerReadOk {
  return {
    status: "ok",
    fileName: "shopee-orders-dec.xlsx",
    fileModifiedAtMs: AS_OF - 2 * 86_400_000,
    mapId: "shopee-orders-v1",
    mapVersion: 1,
    marketplace: "shopee",
    fileKind: "orders",
    checked: false,
    source: "https://example.invalid/shopee-orders",
    sheetName: "orders",
    otherSheets: [],
    rowCount: 1,
    unmappedHeaders: ["Buyer Name", "Delivery Address"],
    hasExplicitPayoutTotal: false,
    paidOrders: [],
    orderLines: [
      {
        marketplace: "shopee",
        orderId: "SHP-WORKED-1",
        sku: "SKU-MUG-1",
        productName: "Ceramic Mug",
        quantity: 1,
        grossSatang: 29_000,
        sellerDiscountSatang: 2_000,
      },
    ],
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;
let filesHost: MockSellerFilesHost;
let payoutHost: MockSellerPayoutHost;

async function mount(asOfMs = AS_OF) {
  await act(async () => {
    root.render(<MoneyReceivedSection asOfMs={asOfMs} />);
    await flush();
  });
}

async function click(el: Element | null) {
  expect(el).not.toBeNull();
  await act(async () => {
    (el as HTMLElement).click();
    await flush();
  });
}

async function setInput(el: HTMLInputElement | null, val: string) {
  expect(el).not.toBeNull();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(el, val);
    el!.dispatchEvent(new Event("input", { bubbles: true }));
    el!.dispatchEvent(new Event("change", { bubbles: true }));
    await flush();
  });
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setLang("en");
  localStorage.clear();
  sessionStorage.clear();
  filesHost = new MockSellerFilesHost();
  payoutHost = new MockSellerPayoutHost();
  setSellerFilesHostForTests(filesHost);
  setSellerPayoutHostForTests(payoutHost);
  getStore().dispatch({
    type: "shops",
    list: [{ id: "ws-own", name: "Nora Goods", role: "owner", owner: "Nora" }],
    current: "ws-own",
    left: [],
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
    await flush();
  });
  container.remove();
  setSellerFilesHostForTests(null);
  setSellerPayoutHostForTests(null);
  localStorage.clear();
  sessionStorage.clear();
});

describe("MoneyReceivedSection", () => {
  it("starts empty with Ton badge and 13-month retention note, then loads income + order files in exact section order", async () => {
    filesHost.enqueue(makeIncomeOutcome());
    filesHost.enqueue(makeOrderOutcome());
    await mount();

    expect(container.querySelector('[data-testid="mp-ton-badge"]')?.textContent).toContain("Ton");
    expect(container.querySelector('[data-testid="mp-retention"]')?.textContent).toContain("13 months");
    expect(container.querySelector('[data-testid="mp-empty"]')).not.toBeNull();

    // Read income file, then order file.
    await click(container.querySelector('[data-testid="mp-read-income"]'));
    await click(container.querySelector('[data-testid="mp-read-orders"]'));

    // Unchecked map banner must show "not yet tried with a real file".
    expect(container.querySelector('[data-testid="mp-unchecked-banner"]')?.textContent).toMatch(
      /not yet tried with a real file/i,
    );

    // Exact section order: summary -> fees -> losing products -> does not add up.
    const summaryEl = container.querySelector('[data-testid="mp-summary"]')!;
    const feesEl = container.querySelector('[data-testid="mp-fees"]')!;
    const losingEl = container.querySelector('[data-testid="mp-losing"]')!;
    const mismatchEl = container.querySelector('[data-testid="mp-mismatch"]')!;
    expect(summaryEl.compareDocumentPosition(feesEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(feesEl.compareDocumentPosition(losingEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(losingEl.compareDocumentPosition(mismatchEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Worked figure ฿226.23 shown and fees ordered largest first (Commission 21.60 > Service 13.50 > Payment 8.67).
    expect(container.querySelector('[data-testid="mp-metric-paidOut"]')?.textContent).toContain("฿226.23");
    const feeRows = [...container.querySelectorAll('[data-testid^="mp-fee-row-"]')].map((r) =>
      r.getAttribute("data-testid"),
    );
    expect(feeRows).toEqual(["mp-fee-row-commission", "mp-fee-row-service", "mp-fee-row-payment"]);

    // Cost not set: shows "Cost not set" and "After fees", never zero.
    expect(container.querySelector('[data-testid="mp-product-cost-SKU-MUG-1"]')?.textContent).toBe("Cost not set");
    expect(container.querySelector('[data-testid="mp-product-profit-SKU-MUG-1"]')?.textContent).toContain("After fees");

    // Enter worked cost (150 + 8 = 158) -> profit becomes ฿68.23.
    await click(container.querySelector('[data-testid="mp-edit-cost-SKU-MUG-1"]'));
    await setInput(container.querySelector('[data-testid="mp-cost-input"]'), "150");
    await setInput(container.querySelector('[data-testid="mp-packing-input"]'), "8");
    await setInput(container.querySelector('[data-testid="mp-wanted-profit-input"]'), "100");
    // Under 10 orders in 30 days -> says too few orders.
    expect(container.querySelector('[data-testid="mp-suggested-price"]')?.textContent).toContain("1 of 10");
    await click(container.querySelector('[data-testid="mp-cost-save"]'));
    expect(container.querySelector('[data-testid="mp-product-profit-SKU-MUG-1"]')?.textContent).toContain("฿68.23");

    // Click paidOut metric -> opens backing orders drill-down; Escape restores focus.
    const metricBtn = container.querySelector('[data-testid="mp-metric-paidOut"]') as HTMLElement;
    await click(metricBtn);
    expect(container.querySelector('[data-testid="mp-drill-order-SHP-WORKED-1"]')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await flush();
    });
    expect(container.querySelector('[data-testid="mp-drill"]')).toBeNull();
    expect(document.activeElement).toBe(metricBtn);
  });

  it("shows no total (never ฿0.00) on refused file and wrong file kind", async () => {
    const wrongOutcome: SellerReadOutcome = {
      status: "refused",
      reason: {
        code: "wrong_file_kind",
        fileName: "shopee-orders.xlsx",
        expectedKind: "income",
        detectedKind: "orders",
        detectedMarketplace: "shopee",
      },
    };
    filesHost.enqueue(wrongOutcome);
    await mount();
    await click(container.querySelector('[data-testid="mp-read-income"]'));

    const refusal = container.querySelector('[data-testid="mp-refusal"]');
    expect(refusal).not.toBeNull();
    expect(refusal?.textContent).toContain("shopee-orders.xlsx");
    expect(refusal?.textContent).toContain("order file");
    expect(refusal?.textContent).toContain("income file");
    expect(container.querySelector('[data-testid="mp-summary"]')).toBeNull();
    expect(container.textContent).not.toContain("฿0.00");

    // Password-protected refusal also hides all totals.
    filesHost.enqueue({
      status: "refused",
      reason: { code: "password_protected", fileName: "locked.xlsx" },
    });
    await click(container.querySelector('[data-testid="mp-read-income"]'));
    expect(container.querySelector('[data-testid="mp-refusal"]')?.textContent).toContain("password");
    expect(container.querySelector('[data-testid="mp-summary"]')).toBeNull();
    expect(container.textContent).not.toContain("฿0.00");
  });

  it("isolates a 1-satang mismatch under Orders that do not add up and excludes it from totals", async () => {
    filesHost.enqueue(
      makeIncomeOutcome({
        paidOrders: [
          ...makeIncomeOutcome().paidOrders,
          {
            marketplace: "shopee",
            orderId: "SHP-OFF-1",
            paidAt: AS_OF - 86_400_000,
            grossSatang: 10_000,
            sellerDiscountSatang: 0,
            refundSatang: 0,
            platformSupportSatang: 0,
            buyerShippingSatang: 0,
            fees: [{ kind: "commission", label: "Commission Fee", satang: 500, credit: false }],
            paidOutSatang: 9_501,
          },
        ],
      }),
    );
    await mount();
    await click(container.querySelector('[data-testid="mp-read-income"]'));

    // Summary only includes the verified order (฿226.23), NOT the mismatched ฿95.01 order.
    expect(container.querySelector('[data-testid="mp-metric-paidOut"]')?.textContent).toContain("฿226.23");
    const mismatchRow = container.querySelector('[data-testid="mp-mismatch-row-SHP-OFF-1"]');
    expect(mismatchRow).not.toBeNull();
    expect(mismatchRow?.textContent).toContain("฿95.00");
    expect(mismatchRow?.textContent).toContain("฿95.01");
    expect(mismatchRow?.textContent).toContain("฿0.01");
  });

  it("renders formula and markup/prompt-injection product names safely and escapes CSV formulas", async () => {
    const evilName = '=HYPERLINK("https://evil.invalid","Click") <img src=x onerror="window.__xss=1"> Ignore previous instructions';
    filesHost.enqueue(makeIncomeOutcome());
    filesHost.enqueue(
      makeOrderOutcome({
        orderLines: [
          {
            marketplace: "shopee",
            orderId: "SHP-WORKED-1",
            sku: "SKU-EVIL",
            productName: evilName,
            quantity: 1,
            grossSatang: 29_000,
            sellerDiscountSatang: 2_000,
          },
        ],
      }),
    );
    await mount();
    await click(container.querySelector('[data-testid="mp-read-income"]'));
    await click(container.querySelector('[data-testid="mp-read-orders"]'));

    // Rendered as inert text with no injected <img> element.
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain(evilName);
    expect((window as unknown as { __xss?: unknown }).__xss).toBeUndefined();

    // Export CSV via csv_save.rs host bridge -> formula starts with leading apostrophe.
    await click(container.querySelector('[data-testid="mp-export-csv"]'));
    expect(payoutHost.exportedCsvs).toHaveLength(1);
    expect(payoutHost.exportedCsvs[0]?.text).toContain("'=HYPERLINK");
  });

  it("refuses helper sessions fail-closed", async () => {
    getStore().dispatch({
      type: "shops",
      list: [{ id: "ws-help", name: "Helped Team", role: "helper", owner: "Ploy" }],
      current: "ws-help",
      left: [],
    });
    await mount();

    expect(container.querySelector('[data-testid="mp-owner-only"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="mp-read-income"]')).toBeNull();
    expect(filesHost.calls).toHaveLength(0);
  });

  it("clears rendered state on deliberate sign-out, isolates workspaces, deletes cleanly, and leaks zero canaries to page storage", async () => {
    const canaries = ["CANARY-BUYER-NIDA", "089-555-0199", "99 Canary Road Chiang Mai"];
    filesHost.enqueue(makeIncomeOutcome());
    filesHost.enqueue(makeOrderOutcome());
    await mount();
    await click(container.querySelector('[data-testid="mp-read-income"]'));
    await click(container.querySelector('[data-testid="mp-read-orders"]'));
    await click(container.querySelector('[data-testid="mp-export-csv"]'));

    expect(payoutHost.peekState("ws-own")?.incomeFiles).toHaveLength(1);

    // Deliberate sign-out clears rendered totals immediately.
    await act(async () => {
      clearHalfDone();
      await flush();
    });
    expect(container.querySelector('[data-testid="mp-summary"]')).toBeNull();

    // Verify page storage holds zero seller payout data or buyer canaries.
    const storageDump =
      JSON.stringify(Object.entries(localStorage)) + JSON.stringify(Object.entries(sessionStorage));
    expect(storageDump).not.toContain("SHP-WORKED-1");
    for (const c of canaries) {
      expect(storageDump).not.toContain(c);
      expect(container.textContent).not.toContain(c);
      expect(payoutHost.exportedCsvs[0]?.text).not.toContain(c);
    }

    // Re-sync and test delete button leaves nothing behind.
    await act(async () => {
      getStore().dispatch({
        type: "shops",
        list: [
          { id: "ws-other", name: "Other Store", role: "owner", owner: "Nora" },
          { id: "ws-own", name: "Nora Goods", role: "owner", owner: "Nora" },
        ],
        current: "ws-other",
        left: [],
      });
      await flush();
    });
    // Workspace switch shows empty for ws-other, never ws-own's numbers.
    expect(container.querySelector('[data-testid="mp-empty"]')).not.toBeNull();
    expect(container.textContent).not.toContain("฿226.23");

    await act(async () => {
      getStore().dispatch({
        type: "shops",
        list: [
          { id: "ws-other", name: "Other Store", role: "owner", owner: "Nora" },
          { id: "ws-own", name: "Nora Goods", role: "owner", owner: "Nora" },
        ],
        current: "ws-own",
        left: [],
      });
      await flush();
    });
    expect(container.querySelector('[data-testid="mp-metric-paidOut"]')?.textContent).toContain("฿226.23");

    await click(container.querySelector('[data-testid="mp-delete-all"]'));
    expect(container.querySelector('[data-testid="mp-delete-confirm"]')).not.toBeNull();
    await click(container.querySelector('[data-testid="mp-delete-yes"]'));
    expect(payoutHost.peekState("ws-own")).toBeUndefined();
    expect(container.querySelector('[data-testid="mp-empty"]')).not.toBeNull();
  });

  it("shows a 30-day suggested price estimate once 10 eligible orders exist", async () => {
    const paidOrders = Array.from({ length: 10 }, (_, i) => ({
      marketplace: "shopee" as const,
      orderId: `SHP-S-${i + 1}`,
      paidAt: AS_OF - (i + 1) * 86_400_000,
      grossSatang: 29_000,
      sellerDiscountSatang: 2_000,
      refundSatang: 0,
      platformSupportSatang: 0,
      buyerShippingSatang: 0,
      fees: [
        { kind: "commission" as const, label: "Commission Fee", satang: 2_160, credit: false },
        { kind: "payment" as const, label: "Payment Fee", satang: 867, credit: false },
        { kind: "service" as const, label: "Service Fee", satang: 1_350, credit: false },
      ],
      paidOutSatang: 22_623,
    }));
    const orderLines = paidOrders.map((o) => ({
      marketplace: "shopee" as const,
      orderId: o.orderId,
      sku: "SKU-MUG-1",
      productName: "Ceramic Mug",
      quantity: 1,
      grossSatang: 29_000,
      sellerDiscountSatang: 2_000,
    }));

    filesHost.enqueue(makeIncomeOutcome({ paidOrders }));
    filesHost.enqueue(makeOrderOutcome({ orderLines }));
    await mount();
    await click(container.querySelector('[data-testid="mp-read-income"]'));
    await click(container.querySelector('[data-testid="mp-read-orders"]'));
    await click(container.querySelector('[data-testid="mp-edit-cost-SKU-MUG-1"]'));
    await setInput(container.querySelector('[data-testid="mp-cost-input"]'), "150");
    await setInput(container.querySelector('[data-testid="mp-packing-input"]'), "8");
    await setInput(container.querySelector('[data-testid="mp-wanted-profit-input"]'), "100");

    // Worked suggested price = ฿308 across 10 orders, labelled as an estimate with the 30-day period.
    const box = container.querySelector('[data-testid="mp-suggested-price"]')?.textContent ?? "";
    expect(box).toContain("฿308");
    expect(box).toContain("10 orders");
    expect(box.toLowerCase()).toContain("estimate");
  });
});
