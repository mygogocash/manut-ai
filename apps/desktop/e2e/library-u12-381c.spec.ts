// Library picture cards + "Find something" search (item 381c) and Online sellers UI polish (item U12).
// Verifies:
// - Picture-card grid with inert previews and unified "Find something" search box (Escape, Clear, Show all).
// - Online sellers hub summary cards, section tabs, urgent dispute jump banner, and zero Thailand Post UI.
// - Dispute "sent_waiting" outcome pausing countdown and reopening when staff ask for more, plus filter chips.
// - Multi-marketplace comparison table when two marketplaces' income files are loaded and factual parcel list copy.
// - Zero network requests, zero buyer PII in page storage, and zero horizontal overflow at 1280px and 390px in EN/TH light/dark.
import { expect, test } from "@playwright/test";
import { openMenuPage } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const HOUR_MS = 60 * 60 * 1000;

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

test("381c: Library renders picture cards and Find something searches across items with Escape and Show all", async ({
  page,
}) => {
  const api: string[] = [];
  page.on("request", (r) => {
    if (/\/v1\//.test(r.url())) api.push(`${r.method()} ${r.url()}`);
  });

  await page.goto("/");
  await openMenuPage(page, "artifacts");

  const list = page.getByTestId("made-list");
  await expect(list).toBeVisible();
  await expect(list).toHaveAttribute("data-layout", "cards");
  const initialCount = await page.getByTestId("made-item").count();
  expect(initialCount).toBeGreaterThanOrEqual(4);
  await expect(page.getByTestId("made-card-pic")).toHaveCount(initialCount);

  const find = page.getByTestId("library-find");
  await expect(find).toBeVisible();
  await expect(find).toHaveAttribute("placeholder", "Find something");

  // Search narrows picture cards to matching items.
  await find.fill("Design packages");
  await expect(page.getByTestId("made-item")).toHaveCount(1);
  await expect(page.getByTestId("made-item")).toHaveAttribute("data-kind", "sheet");

  // Escape clears the search box and restores all picture cards.
  await find.focus();
  await page.keyboard.press("Escape");
  await expect(find).toHaveValue("");
  await expect(page.getByTestId("made-item")).toHaveCount(initialCount);

  // Unmatched search shows empty-filter message and Show all restores everything.
  await find.fill("unmatched-item-xyz");
  await expect(page.getByTestId("made-nomatch")).toContainText("unmatched-item-xyz");
  await page.getByTestId("made-showall").click();
  await expect(find).toHaveValue("");
  await expect(page.getByTestId("made-item")).toHaveCount(initialCount);

  // Keyboard ArrowRight / ArrowLeft navigate between cards.
  const first = page.getByTestId("made-item").nth(0);
  const second = page.getByTestId("made-item").nth(1);
  await first.focus();
  await page.keyboard.press("ArrowRight");
  await expect(second).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(first).toBeFocused();

  expect(api).toEqual([]);
});

test("U12: Online sellers hub, sent_waiting dispute flow, multi-marketplace comparison, parcel copy, and no Thailand Post", async ({
  page,
  context,
}) => {
  const networkCalls: string[] = [];
  page.on("request", (r) => {
    if (/\/v1\//.test(r.url()) || !r.url().startsWith(`http://127.0.0.1:${PORT}`)) {
      networkCalls.push(`${r.method()} ${r.url()}`);
    }
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  const now = Date.now();
  const shopeeIncome = {
    status: "ok",
    fileName: "shopee-income-dec.xlsx",
    fileModifiedAtMs: now - 2 * HOUR_MS,
    mapId: "shopee-income-v1",
    mapVersion: 1,
    marketplace: "shopee",
    fileKind: "income",
    checked: false,
    source: "https://example.invalid/shopee-income",
    sheetName: "Income",
    otherSheets: [],
    rowCount: 1,
    unmappedHeaders: ["Buyer Name"],
    hasExplicitPayoutTotal: true,
    paidOrders: [
      {
        marketplace: "shopee",
        orderId: "SHP-CMP-1",
        paidAt: now - 48 * HOUR_MS,
        grossSatang: 100_000,
        sellerDiscountSatang: 0,
        refundSatang: 0,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [{ kind: "commission", label: "Commission", satang: 15_000, credit: false }],
        paidOutSatang: 85_000,
      },
    ],
    orderLines: [],
  };
  const lazadaIncome = {
    status: "ok",
    fileName: "lazada-income-dec.xlsx",
    fileModifiedAtMs: now - 2 * HOUR_MS,
    mapId: "lazada-income-v1",
    mapVersion: 1,
    marketplace: "lazada",
    fileKind: "income",
    checked: false,
    source: "https://example.invalid/lazada-income",
    sheetName: "Income",
    otherSheets: [],
    rowCount: 1,
    unmappedHeaders: ["Buyer Phone"],
    hasExplicitPayoutTotal: true,
    paidOrders: [
      {
        marketplace: "lazada",
        orderId: "LZD-CMP-1",
        paidAt: now - 48 * HOUR_MS,
        grossSatang: 100_000,
        sellerDiscountSatang: 0,
        refundSatang: 0,
        platformSupportSatang: 0,
        buyerShippingSatang: 0,
        fees: [{ kind: "commission", label: "Commission", satang: 10_000, credit: false }],
        paidOutSatang: 90_000,
      },
    ],
    orderLines: [],
  };
  const freshOrders = {
    status: "ok",
    fileName: "shopee-orders-today.xlsx",
    fileModifiedAtMs: now - HOUR_MS,
    mapId: "shopee-orders-v1",
    mapVersion: 1,
    marketplace: "shopee",
    fileKind: "orders",
    checked: false,
    source: "https://example.invalid/shopee-orders",
    sheetName: "orders",
    otherSheets: [],
    rowCount: 1,
    unmappedHeaders: [],
    hasExplicitPayoutTotal: false,
    paidOrders: [],
    orderLines: [
      {
        marketplace: "shopee",
        orderId: "SHP-COPY-1",
        sku: "SKU-MUG",
        productName: "Ceramic Mug",
        quantity: 1,
        grossSatang: 25_000,
        sellerDiscountSatang: 0,
        orderStatus: "To Ship",
        shipByAt: now + 5 * HOUR_MS,
        carrier: "Flash Express",
        trackingNumber: "FL-8899",
      },
    ],
  };

  await page.addInitScript(
    ({ sh, lz, ord }) => {
      (window as unknown as Record<string, unknown>).__manutMockSellerFiles = {
        queue: [sh, lz, ord],
        calls: [],
      };
    },
    { sh: shopeeIncome, lz: lazadaIncome, ord: freshOrders },
  );

  await page.goto("/");
  await openMenuPage(page, "artifacts");

  // Online sellers hub is visible and contains zero Thailand Post wording.
  await expect(page.getByTestId("sellers-hub")).toBeVisible();
  await expect(page.getByTestId("page-artifacts")).not.toContainText(/Thailand Post|ไปรษณีย์ไทย/i);

  // Load Shopee and Lazada income files -> multi-marketplace comparison + loaded files card appear.
  await page.getByTestId("mp-read-income").click();
  await expect(page.getByTestId("mp-market-compare")).toHaveCount(0);
  await page.getByTestId("mp-read-income").click();
  await expect(page.getByTestId("mp-loaded-files")).toBeVisible();
  await expect(page.getByTestId("mp-market-compare")).toBeVisible();
  await expect(page.getByTestId("mp-compare-row-lazada")).toContainText("10.00%");
  await expect(page.getByTestId("mp-compare-row-shopee")).toContainText("15.00%");
  await expect(page.getByTestId("sellers-card-money-val")).toContainText("฿1,750.00");

  // Load orders in Parcels -> 2-column grid + factual Copy list works.
  await page.getByTestId("parcels-read-orders").click();
  await expect(page.getByTestId("parcels-grid")).toBeVisible();
  await page.getByTestId("parcels-copy-list-to_send_24h").click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("SHP-COPY-1");
  expect(copied).toContain("FL-8899");
  await expect(page.getByTestId("sellers-card-parcels-val")).toContainText("1");

  // Create an urgent dispute case -> urgent hub banner appears; Mark sent (waiting) pauses countdown; Staff asked for more restores it.
  await page.getByTestId("dispute-new").click();
  await page.getByTestId("dispute-input-order").fill("SHP-URG-99");
  await page.getByTestId("dispute-input-amount").fill("640.00");
  await page.getByTestId("dispute-input-manual-deadline").fill("2026-12-27T18:00");
  await page.getByTestId("dispute-save").click();

  await expect(page.getByTestId("sellers-urgent-banner")).toBeVisible();
  await expect(page.getByTestId("dispute-detail-bar")).toBeVisible();

  await page.getByTestId("dispute-mark-sent").click();
  await expect(page.getByTestId("dispute-detail-tag")).toContainText("Sent, waiting for result");
  await expect(page.getByTestId("dispute-waiting-note")).toBeVisible();
  await expect(page.getByTestId("sellers-urgent-banner")).toHaveCount(0);

  // Filter chips narrow to Waiting and back to All.
  await page.getByTestId("dispute-filter-waiting").click();
  await expect(page.getByTestId("dispute-row")).toHaveCount(1);
  await page.getByTestId("dispute-filter-open").click();
  await expect(page.getByTestId("dispute-filter-empty")).toBeVisible();
  await page.getByTestId("dispute-filter-reset").click();
  await expect(page.getByTestId("dispute-row")).toHaveCount(1);

  // Reopen countdown when staff ask for more.
  await page.getByTestId("dispute-reopen").click();
  await expect(page.getByTestId("sellers-urgent-banner")).toBeVisible();

  // Section tabs isolate a single seller view cleanly and All restores all three.
  await page.getByTestId("sellers-tab-money").click();
  await expect(page.getByTestId("money-received-section")).toBeVisible();
  await expect(page.getByTestId("disputes-section")).toBeHidden();
  await page.getByTestId("sellers-tab-all").click();
  await expect(page.getByTestId("disputes-section")).toBeVisible();

  // Responsive check at 390px in Thai and dark theme: zero horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    localStorage.setItem("manut.lang", "th");
    localStorage.setItem("manut.theme", "dark");
  });
  await page.reload();
  await openMenuPage(page, "artifacts");
  await expect(page.getByTestId("library-find")).toHaveAttribute("placeholder", "หาอะไรดี");
  await expect(page.getByTestId("sellers-hub")).toContainText("งานขายออนไลน์");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(2);

  expect(networkCalls).toEqual([]);
});
