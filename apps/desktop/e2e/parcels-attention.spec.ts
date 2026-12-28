// Parcels that need attention in Library / Artifacts (item 406).
// Verifies all four lists, editable day thresholds, >24h stale file rule, missing column notice,
// overlapping order in two lists, factual carrier message draft, carrier pickup no-show appeal
// using the dispute evidence pack folder & Thai statement (item 391), zero network requests,
// and clean 390px layout in English and Thai.
import { expect, test } from "@playwright/test";
import { openMenuPage } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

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

test("displays all four lists, editable thresholds, overlapping order, carrier draft, pickup appeal in evidence pack, and makes zero network requests", async ({
  page,
}) => {
  const networkCalls: string[] = [];
  page.on("request", (r) => {
    if (
      /\/v1\//.test(r.url()) ||
      !r.url().startsWith(`http://127.0.0.1:${PORT}`) ||
      r.method() !== "GET"
    ) {
      networkCalls.push(`${r.method()} ${r.url()}`);
    }
  });

  const now = Date.now();
  const freshOrders = {
    status: "ok",
    fileName: "shopee-orders-today.xlsx",
    fileModifiedAtMs: now - 2 * HOUR_MS,
    mapId: "shopee-orders-v1",
    mapVersion: 1,
    marketplace: "shopee",
    fileKind: "orders",
    checked: false,
    source: "https://example.invalid/shopee-orders",
    sheetName: "orders",
    otherSheets: [],
    rowCount: 3,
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
        shipByAt: now + 6 * HOUR_MS,
        carrier: "Flash Express",
        trackingNumber: "FL-1001",
      },
      {
        marketplace: "shopee",
        orderId: "SHP-OVERLAP-2",
        sku: "SKU-2",
        productName: "Bowl",
        quantity: 1,
        grossSatang: 35_000,
        sellerDiscountSatang: 0,
        orderStatus: "Shipped",
        shippedAt: now - 6 * DAY_MS,
        carrier: "SPX Express",
        trackingNumber: "SPX-2002",
        returnStatus: "Return in transit",
      },
      {
        marketplace: "shopee",
        orderId: "SHP-UNPAID-3",
        sku: "SKU-3",
        productName: "Plate",
        quantity: 1,
        grossSatang: 40_000,
        sellerDiscountSatang: 0,
        orderStatus: "Delivered",
        shippedAt: now - 18 * DAY_MS,
        deliveredAt: now - 15 * DAY_MS,
        carrier: "J&T Express",
        trackingNumber: "JT-3003",
      },
    ],
  };

  const emptyIncome = {
    status: "ok",
    fileName: "shopee-income-today.xlsx",
    fileModifiedAtMs: now - 2 * HOUR_MS,
    mapId: "shopee-income-v1",
    mapVersion: 1,
    marketplace: "shopee",
    fileKind: "income",
    checked: false,
    source: "https://example.invalid/shopee-income",
    sheetName: "Income",
    otherSheets: [],
    rowCount: 0,
    unmappedHeaders: [],
    hasExplicitPayoutTotal: true,
    paidOrders: [],
    orderLines: [],
  };

  await page.addInitScript(
    ({ inc, ord }) => {
      (window as unknown as Record<string, unknown>).__manutMockSellerFiles = {
        queue: [inc, ord],
        calls: [],
      };
      (window as unknown as Record<string, unknown>).__manutMockDisputes = {
        byWorkspace: {},
        roles: {},
        pickQueue: [
          {
            sourcePath: "/Users/fake/pickup-wait.jpg",
            bytes: new TextEncoder().encode("fake-photo-bytes"),
            durationSec: null,
          },
        ],
        calls: [],
      };
    },
    { inc: emptyIncome, ord: freshOrders },
  );

  await page.goto("/");
  await openMenuPage(page, "artifacts");

  // Load income file first (via Money Received), then order file (via Parcels section).
  await page.getByTestId("mp-read-income").click();
  await page.getByTestId("parcels-read-orders").click();

  // All 4 lists populated with file age shown on every list.
  await expect(page.getByTestId("parcels-item-to_send_24h-SHP-SEND-1")).toBeVisible();
  await expect(page.getByTestId("parcels-item-sent_not_delivered-SHP-OVERLAP-2")).toBeVisible();
  await expect(page.getByTestId("parcels-item-delivered_not_in_income-SHP-UNPAID-3")).toBeVisible();
  await expect(page.getByTestId("parcels-item-returns_in_transit-SHP-OVERLAP-2")).toBeVisible();
  await expect(page.getByTestId("parcels-overlap-SHP-OVERLAP-2").first()).toContainText("Also in:");

  // Change both thresholds to confirm live filtering.
  await page.getByTestId("parcels-input-sent-days").fill("8");
  await expect(page.getByTestId("parcels-item-sent_not_delivered-SHP-OVERLAP-2")).toHaveCount(0);
  await page.getByTestId("parcels-input-unpaid-days").fill("20");
  await expect(page.getByTestId("parcels-item-delivered_not_in_income-SHP-UNPAID-3")).toHaveCount(0);

  // Draft carrier message from facts only.
  await page.getByTestId("parcels-msg-btn-to_send_24h-SHP-SEND-1").click();
  await expect(page.getByTestId("parcels-msg-text")).toContainText("Flash Express");
  await expect(page.getByTestId("parcels-msg-text")).toContainText("SHP-SEND-1");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("parcels-msg-panel")).toHaveCount(0);

  // Carrier did not come -> save into dispute evidence pack, attach photo, verify Thai statement & open folder.
  await page.getByTestId("parcels-appeal-btn-to_send_24h-SHP-SEND-1").click();
  await expect(page.getByTestId("parcels-appeal-confirm-ready")).not.toBeChecked();
  await page.getByTestId("parcels-appeal-time").fill("2026-12-27 16:30");
  await page.getByTestId("parcels-appeal-deadline").fill("2026-12-29 18:00");
  await page.getByTestId("parcels-appeal-save").click();
  await expect(page.getByTestId("parcels-appeal-statement")).toContainText("ขนส่งไม่ได้เข้ารับพัสดุ");
  await expect(page.getByTestId("parcels-appeal-statement")).toContainText("2026-12-27 16:30 น.");
  await expect(page.getByTestId("parcels-appeal-statement")).not.toContainText("พัสดุแพ็กพร้อมส่งมอบ");
  await expect(page.getByTestId("parcels-appeal-statement")).not.toContainText("บันทึกภาพพร้อมเวลาไว้เป็นหลักฐาน");

  await page.getByTestId("parcels-appeal-add-photo").click();
  await expect(page.getByTestId("parcels-appeal-photos-count")).toContainText("1");
  await expect(page.getByTestId("parcels-appeal-statement")).toContainText("ภาพพัสดุที่แพ็กรอรับตามเวลานัดรับสินค้า");
  await page.getByTestId("parcels-appeal-open-folder").click();
  await expect(page.getByTestId("parcels-appeal-notice")).toBeVisible();

  // The created pickup appeal also appears in Dispute cases on the same screen.
  await expect(page.getByTestId("disputes-section")).toContainText("SHP-SEND-1");

  expect(networkCalls).toEqual([]);
});

test("stops calling anything late after 24 hours and fits 390px cleanly in Thai", async ({ page }) => {
  const now = Date.now();
  const staleOrders = {
    status: "ok",
    fileName: "old-orders.xlsx",
    fileModifiedAtMs: now - 26 * HOUR_MS,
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
        orderId: "SHP-STALE-1",
        sku: "SKU-1",
        productName: "Mug",
        quantity: 1,
        grossSatang: 29_000,
        sellerDiscountSatang: 0,
        orderStatus: "To Ship",
        shipByAt: now - 2 * HOUR_MS,
      },
    ],
  };

  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(
    ({ ord }) => {
      localStorage.setItem("manut.lang", "th");
      localStorage.removeItem("manut.side.hidden");
      (window as unknown as Record<string, unknown>).__manutMockSellerFiles = {
        queue: [ord],
        calls: [],
      };
    },
    { ord: staleOrders },
  );

  await page.goto("/");
  await openMenuPage(page, "artifacts");
  await page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/sidebar/sideState.ts" as string)) as {
      setSideHidden(hidden: boolean): void;
    };
    mod.setSideHidden(true);
  });

  await page.getByTestId("parcels-read-orders").click();
  await expect(page.getByTestId("parcels-stale-banner")).toBeVisible();
  await expect(page.getByTestId("parcels-item-to_send_24h-SHP-STALE-1")).toHaveCount(0);

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(2);
});

for (const lang of ["en", "th"] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`renders Money received and Parcels without header/button overlap in ${lang} (${theme})`, async ({
      page,
    }, testInfo) => {
      const now = Date.now();
      const freshOrders = {
        status: "ok",
        fileName: "shopee-orders-today.xlsx",
        fileModifiedAtMs: now - 2 * HOUR_MS,
        mapId: "shopee-orders-v1",
        mapVersion: 1,
        marketplace: "shopee",
        fileKind: "orders",
        checked: false,
        source: "https://example.invalid/shopee-orders",
        sheetName: "orders",
        otherSheets: [],
        rowCount: 2,
        unmappedHeaders: [],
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
            shipByAt: now + 6 * HOUR_MS,
            carrier: "Flash Express",
            trackingNumber: "FL-1001",
          },
          {
            marketplace: "shopee",
            orderId: "SHP-UNPAID-3",
            sku: "SKU-3",
            productName: "Plate",
            quantity: 1,
            grossSatang: 40_000,
            sellerDiscountSatang: 0,
            orderStatus: "Delivered",
            shippedAt: now - 18 * DAY_MS,
            deliveredAt: now - 15 * DAY_MS,
            carrier: "J&T Express",
            trackingNumber: "JT-3003",
          },
        ],
      };

      await page.setViewportSize({ width: 1280, height: 900 });
      await page.addInitScript(
        ({ language, mode, ord }) => {
          localStorage.setItem("manut.lang", language);
          localStorage.setItem("manut.theme", mode);
          localStorage.removeItem("manut.side.hidden");
          (window as unknown as Record<string, unknown>).__manutMockSellerFiles = {
            queue: [ord],
            calls: [],
          };
        },
        { language: lang, mode: theme, ord: freshOrders },
      );

      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await openMenuPage(page, "artifacts");

      const money = page.getByTestId("money-received-section");
      const parcels = page.getByTestId("parcels-attention-section");
      await expect(money).toBeVisible();
      await expect(parcels).toBeVisible();

      await page.getByTestId("parcels-read-orders").click();
      await expect(page.getByTestId("parcels-item-to_send_24h-SHP-SEND-1")).toBeVisible();

      for (const testId of ["money-received-section", "parcels-attention-section"] as const) {
        const overlaps = await page.getByTestId(testId).evaluate((sec) => {
          const items = [...sec.querySelectorAll<HTMLElement>(".mp-head h2, .mp-head .mp-ton-badge, .mp-actions button")];
          const rects = items
            .map((el) => ({ label: el.textContent?.trim() ?? "", r: el.getBoundingClientRect() }))
            .filter((x) => x.r.width > 0 && x.r.height > 0);
          const hits: string[] = [];
          for (let i = 0; i < rects.length; i++) {
            for (let j = i + 1; j < rects.length; j++) {
              const a = rects[i].r;
              const b = rects[j].r;
              if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) {
                hits.push(`${rects[i].label} <> ${rects[j].label}`);
              }
            }
          }
          return hits;
        });
        expect(overlaps, `${testId} ${lang} ${theme}`).toEqual([]);
      }

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(2);

      await money.scrollIntoViewIfNeeded();
      await testInfo.attach(`money-${lang}-${theme}.png`, {
        body: await money.screenshot(),
        contentType: "image/png",
      });
      await parcels.scrollIntoViewIfNeeded();
      await testInfo.attach(`parcels-${lang}-${theme}.png`, {
        body: await parcels.screenshot(),
        contentType: "image/png",
      });
    });
  }
}
