// @vitest-environment jsdom
// Parcels that need attention component tests (item 406):
// Verifies all four lists, editable day thresholds (5 / 14), file age & >24h stale suppression,
// missing columns, an order in two lists, factual carrier message drafting, carrier pickup no-show
// appeal integrated with the dispute evidence pack (item 391), helper refusal, and sign-out clear.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { clearHalfDone } from "../app/signOutClear";
import { getStore } from "../state/store";
import { MockDisputesHost, resetDisputeSessionForTest, setDisputesHostForTest } from "../disputes/host";
import {
  MockSellerFilesHost,
  setSellerFilesHostForTests,
  type SellerReadOk,
} from "../sellerFiles/host";
import {
  MockSellerPayoutHost,
  SELLER_PAYOUT_RETENTION_MONTHS,
  SELLER_PAYOUT_STORE_VERSION,
  setSellerPayoutHostForTests,
  type StoredIncomeFile,
} from "./host";
import { DAY_MS, HOUR_MS } from "../../../../packages/seller-payout/src/index";
import { ParcelsAttentionSection } from "./ParcelsAttentionSection";

const NOW = Date.UTC(2026, 11, 27, 5, 0, 0);

function flush(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

function makeOrdersOutcome(overrides: Partial<SellerReadOk> = {}): SellerReadOk {
  return {
    status: "ok",
    fileName: "shopee-orders-dec.xlsx",
    fileModifiedAtMs: NOW - 2 * HOUR_MS,
    mapId: "shopee-orders-v1",
    mapVersion: 1,
    marketplace: "shopee",
    fileKind: "orders",
    checked: false,
    source: "https://example.invalid/shopee-orders",
    sheetName: "orders",
    otherSheets: [],
    rowCount: 4,
    unmappedHeaders: ["Buyer Name", "Phone Number"],
    hasExplicitPayoutTotal: false,
    paidOrders: [],
    orderLines: [
      {
        marketplace: "shopee",
        orderId: "SHP-SEND-1",
        sku: "SKU-1",
        productName: "Mug",
        quantity: 1,
        grossSatang: 29_000,
        sellerDiscountSatang: 0,
        orderStatus: "To Ship",
        shipByAt: NOW + 5 * HOUR_MS,
        carrier: "Flash Express",
        trackingNumber: "FL-100",
      },
      {
        marketplace: "shopee",
        orderId: "SHP-SENT-BOTH",
        sku: "SKU-2",
        productName: "Bowl",
        quantity: 1,
        grossSatang: 35_000,
        sellerDiscountSatang: 0,
        orderStatus: "Shipped",
        shippedAt: NOW - 6 * DAY_MS,
        carrier: "SPX Express",
        trackingNumber: "SPX-200",
        returnStatus: "Return in transit",
      },
      {
        marketplace: "shopee",
        orderId: "SHP-UNPAID-15D",
        sku: "SKU-3",
        productName: "Plate",
        quantity: 1,
        grossSatang: 40_000,
        sellerDiscountSatang: 0,
        orderStatus: "Delivered",
        shippedAt: NOW - 18 * DAY_MS,
        deliveredAt: NOW - 15 * DAY_MS,
        carrier: "J&T Express",
        trackingNumber: "JT-300",
      },
    ],
    ...overrides,
  };
}

const SEEDED_INCOME: StoredIncomeFile = {
  fileId: "inc-seed",
  fileName: "shopee-income-dec.xlsx",
  importedAt: NOW - 2 * HOUR_MS,
  mapId: "shopee-income-v1",
  marketplace: "shopee",
  checked: false,
  source: "https://example.invalid/shopee-income",
  unmappedHeaders: [],
  hasExplicitPayoutTotal: true,
  orders: [],
};

let container: HTMLDivElement;
let root: Root;
let filesHost: MockSellerFilesHost;
let payoutHost: MockSellerPayoutHost;
let disputesHost: MockDisputesHost;

async function mount(nowMs = NOW) {
  await act(async () => {
    root.render(<ParcelsAttentionSection nowMs={nowMs} />);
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
  resetDisputeSessionForTest();
  filesHost = new MockSellerFilesHost();
  payoutHost = new MockSellerPayoutHost();
  disputesHost = new MockDisputesHost({});
  setSellerFilesHostForTests(filesHost);
  setSellerPayoutHostForTests(payoutHost);
  setDisputesHostForTest(disputesHost);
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
  setDisputesHostForTest(null);
  vi.restoreAllMocks();
});

describe("ParcelsAttentionSection", () => {
  it("shows all four lists, file age on each list, editable thresholds, overlapping order badge, and carrier message draft", async () => {
    payoutHost.seedState("ws-own", {
      version: SELLER_PAYOUT_STORE_VERSION,
      retentionMonths: SELLER_PAYOUT_RETENTION_MONTHS,
      updatedAtMs: NOW - HOUR_MS,
      incomeFiles: [SEEDED_INCOME],
      orderFiles: [],
      costs: {},
    });
    filesHost.enqueue(makeOrdersOutcome());
    await mount();

    expect(container.querySelector('[data-testid="parcels-empty"]')).not.toBeNull();
    await click(container.querySelector('[data-testid="parcels-read-orders"]'));

    // All four lists show file age ("2h old") and their expected orders.
    for (const id of ["to_send_24h", "sent_not_delivered", "delivered_not_in_income", "returns_in_transit"]) {
      expect(container.querySelector(`[data-testid="parcels-age-${id}"]`)?.textContent).toContain("2h");
    }
    expect(container.querySelector('[data-testid="parcels-item-to_send_24h-SHP-SEND-1"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="parcels-item-sent_not_delivered-SHP-SENT-BOTH"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="parcels-item-delivered_not_in_income-SHP-UNPAID-15D"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="parcels-item-returns_in_transit-SHP-SENT-BOTH"]')).not.toBeNull();

    // Order in two lists shows overlap tag.
    expect(container.querySelector('[data-testid="parcels-overlap-SHP-SENT-BOTH"]')?.textContent).toContain(
      "Also in:",
    );

    // Changing both day thresholds updates lists live.
    await setInput(container.querySelector('[data-testid="parcels-input-sent-days"]'), "8");
    expect(container.querySelector('[data-testid="parcels-item-sent_not_delivered-SHP-SENT-BOTH"]')).toBeNull();

    await setInput(container.querySelector('[data-testid="parcels-input-unpaid-days"]'), "20");
    expect(container.querySelector('[data-testid="parcels-item-delivered_not_in_income-SHP-UNPAID-15D"]')).toBeNull();

    // Draft carrier message from facts only and copy.
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await click(container.querySelector('[data-testid="parcels-msg-btn-to_send_24h-SHP-SEND-1"]'));
    const msgText = container.querySelector('[data-testid="parcels-msg-text"]')?.textContent ?? "";
    expect(msgText).toContain("Flash Express");
    expect(msgText).toContain("SHP-SEND-1");
    expect(msgText).toContain("FL-100");
    await click(container.querySelector('[data-testid="parcels-msg-copy"]'));
    expect(writeText).toHaveBeenCalledWith(msgText);
  });

  it("stops calling anything late when the order file is older than 24 hours and reports missing columns", async () => {
    filesHost.enqueue(
      makeOrdersOutcome({
        fileModifiedAtMs: NOW - 26 * HOUR_MS,
      }),
    );
    await mount();
    await click(container.querySelector('[data-testid="parcels-read-orders"]'));

    expect(container.querySelector('[data-testid="parcels-stale-banner"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="parcels-item-to_send_24h-SHP-SEND-1"]')).toBeNull();
    expect(container.querySelector('[data-testid="parcels-item-sent_not_delivered-SHP-SENT-BOTH"]')).toBeNull();
    expect(container.querySelector('[data-testid="parcels-item-delivered_not_in_income-SHP-UNPAID-15D"]')).toBeNull();

    // Fresh file with missing shipByDate & trackingNumber shows missing column banner cleanly.
    await act(async () => {
      root.unmount();
      await flush();
    });
    payoutHost.reset();
    root = createRoot(container);
    filesHost.enqueue(
      makeOrdersOutcome({
        fileModifiedAtMs: NOW - HOUR_MS,
        orderLines: [
          {
            marketplace: "lazada",
            orderId: "LZD-BARE-1",
            sku: "SKU-X",
            productName: "Kettle",
            quantity: 1,
            grossSatang: 30_000,
            sellerDiscountSatang: 0,
            orderStatus: "Pending",
          },
        ],
      }),
    );
    await mount();
    await click(container.querySelector('[data-testid="parcels-read-orders"]'));
    expect(container.querySelector('[data-testid="parcels-missing-cols"]')?.textContent).toContain("Ship-by date");
    expect(container.querySelector('[data-testid="parcels-missing-cols"]')?.textContent).toContain("Tracking number");
  });

  it("creates a carrier pickup no-show appeal in the dispute evidence pack with photo, Thai statement, and folder", async () => {
    filesHost.enqueue(makeOrdersOutcome());
    await mount();
    await click(container.querySelector('[data-testid="parcels-read-orders"]'));

    await click(container.querySelector('[data-testid="parcels-appeal-btn-to_send_24h-SHP-SEND-1"]'));
    await setInput(container.querySelector('[data-testid="parcels-appeal-time"]'), "2026-12-27 16:30");
    await setInput(container.querySelector('[data-testid="parcels-appeal-deadline"]'), "2026-12-29 18:00");
    await click(container.querySelector('[data-testid="parcels-appeal-save"]'));

    // Saved directly into DisputesHost with carrier_no_pickup and typed seller centre deadline.
    const listed = await disputesHost.list("ws-own", "owner");
    expect(listed.cases).toHaveLength(1);
    expect(listed.cases[0]?.reason).toBe("carrier_no_pickup");
    expect(listed.cases[0]?.orderNumber).toBe("SHP-SEND-1");
    expect(listed.cases[0]?.manualDeadline).toBe("2026-12-29T18:00");

    // Attach pickup photo via dispute evidence pack OS picker mock.
    disputesHost.control.pickQueue = [
      {
        sourcePath: "/Users/fake/pickup-wait.jpg",
        bytes: new TextEncoder().encode("fake-photo-bytes"),
        durationSec: null,
      },
    ];
    await click(container.querySelector('[data-testid="parcels-appeal-add-photo"]'));
    await vi.waitFor(async () => {
      await act(async () => {
        await flush();
      });
      expect(container.querySelector('[data-testid="parcels-appeal-photos-count"]')?.textContent).toContain("1");
    });

    // Thai statement comes from item 391 builder with zero polite particles and mentions the attached photo.
    const stmt = container.querySelector('[data-testid="parcels-appeal-statement"]')?.textContent ?? "";
    expect(stmt).toContain("พัสดุแพ็กพร้อมส่งมอบ");
    expect(stmt).toContain("ขนส่งไม่ได้เข้ารับพัสดุ");
    expect(stmt).toContain("แนบหลักฐานที่ 1");
    expect(stmt).not.toMatch(/ค่ะ|คะ|ครับ/);

    // Open folder invokes DisputesHost.openCaseFolder.
    await click(container.querySelector('[data-testid="parcels-appeal-open-folder"]'));
    expect(disputesHost.control.calls.some((c) => c.op === "openCaseFolder")).toBe(true);
  });

  it("refuses helper sessions and clears rendered state on sign-out without writing page storage", async () => {
    filesHost.enqueue(makeOrdersOutcome());
    await mount();
    await click(container.querySelector('[data-testid="parcels-read-orders"]'));
    expect(container.querySelector('[data-testid="parcels-item-to_send_24h-SHP-SEND-1"]')).not.toBeNull();

    await act(async () => {
      clearHalfDone();
      await flush();
    });
    expect(container.querySelector('[data-testid="parcels-item-to_send_24h-SHP-SEND-1"]')).toBeNull();
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain("SHP-SEND-1");

    getStore().dispatch({
      type: "shops",
      list: [{ id: "ws-help", name: "Helped Team", role: "helper", owner: "Ploy" }],
      current: "ws-help",
      left: [],
    });
    await mount();
    expect(container.querySelector('[data-testid="parcels-owner-only"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="parcels-read-orders"]')).toBeNull();
  });
});
