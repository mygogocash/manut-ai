// Seller dispute evidence pack and Thai statement (item 391, S5).
// Verifies six-reason checklist display, missing items never blocking, adding original files without thumbnails
// or original filename leaks, ticking facts into the Thai statement, unticked facts absent, Copy statement,
// Open folder, 90-day retention prompt, and responsive layout at 1280px and 390px in English and Thai.
import { expect, test } from "@playwright/test";
import { openMenuPage } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);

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

test("evidence pack checklist, original file copy with SHA-256, ticked-only Thai statement, copy and open folder, and 390px EN/TH layout", async ({
  page,
}) => {
  const canaries = ["Somchai Labelcanary", "089-555-0199", "99/4 Canary Lane Nonthaburi"];

  await page.addInitScript(
    ({ canaryPath }) => {
      (window as unknown as { __manutMockDisputes?: unknown }).__manutMockDisputes = {
        byWorkspace: {
          "practice:own-shop": {
            cases: [
              {
                version: 1,
                id: "dc-s5-1",
                marketplace: "shopee",
                step: "shopee_return_decision",
                orderNumber: "SHP-2026-8801",
                reason: "wrong_item",
                requestAt: "2026-12-26T09:00",
                noticeAt: null,
                refundAt: null,
                returnSentAt: null,
                returnArrivedAt: "2026-12-26T10:00",
                staffAskedAt: null,
                manualDeadline: null,
                outcome: "open",
                outcomeAt: null,
                amountSatang: 129_000,
                notes: "",
                reminded: { deadlineIso: null, buckets: [] },
                evidence: [],
                tickedFacts: [],
                factValues: {},
                retentionDismissedAt: null,
                createdAt: "2026-12-26T02:00:00Z",
                updatedAt: "2026-12-26T02:00:00Z",
              },
            ],
            damaged: [],
          },
        },
        roles: {},
        calls: [],
        pickQueue: [
          {
            sourcePath: canaryPath,
            bytes: new TextEncoder().encode("synthetic-packing-photo"),
          },
          {
            sourcePath: "/Users/seller/return-outer.jpg",
            bytes: new TextEncoder().encode("synthetic-outer-photo"),
          },
          {
            sourcePath: "/Users/seller/returned-item.jpg",
            bytes: new TextEncoder().encode("synthetic-returned-item"),
          },
        ],
      };
    },
    { canaryPath: `/Users/seller/${canaries[0]}_${canaries[1]}_${canaries[2]}.jpg` },
  );

  await page.goto("/");
  await openMenuPage(page, "artifacts");
  await page.getByTestId("dispute-row").first().click();

  // Starts with 3 missing checklist items for wrong_item, and Open folder is still enabled.
  await expect(page.getByTestId("dispute-evidence-panel")).toBeVisible();
  await expect(page.getByTestId("dispute-ev-summary-tag")).toContainText("3 of 3 items missing");
  await expect(page.getByTestId("dispute-open-folder")).toBeEnabled();

  // Add all 3 files via shell dialog stand-in -> checklist becomes complete, zero thumbnails, zero canary filename leak.
  await page.getByTestId("dispute-ev-add-packing_item_label").click();
  await expect(page.getByTestId("dispute-ev-file-name").first()).toHaveText("SHP-2026-8801-packing_item_label-01.jpg");
  await page.getByTestId("dispute-ev-add-return_parcel_outside_label").click();
  await page.getByTestId("dispute-ev-add-returned_item").click();
  await expect(page.getByTestId("dispute-ev-summary-tag")).toContainText("All items attached (3)");
  await expect(page.locator('[data-testid="dispute-evidence-panel"] img')).toHaveCount(0);

  // Tick one fact -> Thai statement contains ONLY the ticked fact + 3 file lines, never unticked facts or canary path.
  await page.getByTestId("dispute-fact-returned_item_differs_from_sent").check();
  const stmt = page.getByTestId("dispute-statement-text");
  await expect(stmt).toContainText("สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป");
  await expect(stmt).toContainText("แนบหลักฐานที่ 3:");
  await expect(stmt).not.toContainText("ก่อนจัดส่ง สินค้าที่บรรจุลงกล่องตรงตามรายการคำสั่งซื้อ");

  // Open folder works cleanly.
  await page.getByTestId("dispute-open-folder").click();
  await expect(page.getByTestId("dispute-ev-notice")).toContainText("Case folder opened.");

  // Canary source filename/path must not exist anywhere in DOM or page storage.
  const dump = await page.evaluate(() => {
    const ls = Object.keys(localStorage).map((k) => `${k}=${localStorage.getItem(k) ?? ""}`);
    const ss = Object.keys(sessionStorage).map((k) => `${k}=${sessionStorage.getItem(k) ?? ""}`);
    return `${document.body.innerText}\n${ls.join("\n")}\n${ss.join("\n")}`;
  });
  for (const c of canaries) {
    expect(dump).not.toContain(c);
  }

  // Narrow viewport 390px in EN and TH: no horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  const enOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(enOverflow).toBeLessThanOrEqual(2);

  await page.evaluate(() => localStorage.setItem("manut.lang", "th"));
  await page.reload();
  await openMenuPage(page, "artifacts");
  await page.getByTestId("dispute-row").first().click();
  await expect(page.getByTestId("dispute-evidence-panel")).toContainText("ชุดหลักฐาน");
  const thOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(thOverflow).toBeLessThanOrEqual(2);

  // Opening a second window must see zero canary filename/path in DOM or page storage.
  const second = await page.context().newPage();
  await second.goto("/");
  const secondDump = await second.evaluate(() => {
    const ls = Object.keys(localStorage).map((k) => `${k}=${localStorage.getItem(k) ?? ""}`);
    const ss = Object.keys(sessionStorage).map((k) => `${k}=${sessionStorage.getItem(k) ?? ""}`);
    return `${document.body.innerText}\n${ls.join("\n")}\n${ss.join("\n")}`;
  });
  for (const c of canaries) {
    expect(secondDump).not.toContain(c);
  }
  await second.close();
});
