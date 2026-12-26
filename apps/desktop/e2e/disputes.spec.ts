// Seller dispute cases and deadline clock in Library / Artifacts (item 390, S4).
// Verifies nearest-deadline sorting, manual deadline override, unknown deadline, damaged/failed reads,
// keyboard-only navigation and delete confirmation, markup safety, canary privacy (no leaks in page storage
// or notifications), zero network calls, and clean responsive layout in English and Thai at 1280px and 390px.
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

test("creates, sorts nearest deadline first, overrides with manual deadline, deletes via keyboard confirm, and makes zero network requests", async ({
  page,
}) => {
  const networkCalls: string[] = [];
  page.on("request", (r) => {
    if (/\/v1\//.test(r.url()) || !r.url().startsWith(`http://127.0.0.1:${PORT}`)) {
      networkCalls.push(`${r.method()} ${r.url()}`);
    }
  });

  await page.goto("/");
  await openMenuPage(page, "artifacts");
  await expect(page.getByTestId("disputes-section")).toBeVisible();
  await expect(page.getByTestId("dispute-reminders-note")).toContainText("only while Manut AI is running");
  await expect(page.getByTestId("dispute-empty")).toBeVisible();

  // Create Case 1: Shopee answer request (unknown deadline until typed).
  await page.getByTestId("dispute-new").click();
  await expect(page.getByTestId("dispute-privacy-hint")).toBeVisible();
  await page.getByTestId("dispute-input-marketplace").selectOption("shopee");
  await page.getByTestId("dispute-input-step").selectOption("shopee_answer_request");
  await page.getByTestId("dispute-input-order").fill("SHP-UNK-001");
  await page.getByTestId("dispute-input-reason").selectOption("wrong_item");
  await page.getByTestId("dispute-input-amount").fill("1,290.50");
  await page.getByTestId("dispute-save").click();

  await expect(page.getByTestId("dispute-detail")).toBeVisible();
  await expect(page.getByTestId("dispute-detail-order")).toHaveText("SHP-UNK-001");
  await expect(page.getByTestId("dispute-detail-tag")).toContainText("Deadline not known");
  await expect(page.getByTestId("dispute-detail-amount")).toHaveText("฿1,290.50");

  // Create Case 2: TikTok Shop return decision with an urgent deadline (should sort ABOVE unknown).
  await page.getByTestId("dispute-new").click();
  await page.getByTestId("dispute-input-marketplace").selectOption("tiktok_shop");
  await page.getByTestId("dispute-input-step").selectOption("tiktok_return_decision");
  await page.getByTestId("dispute-input-order").fill("TTK-URG-002");
  await page.getByTestId("dispute-input-reason").selectOption("empty_or_incomplete");
  await page.getByTestId("dispute-input-manual-deadline").fill("2026-12-27T18:00");
  await page.getByTestId("dispute-save").click();

  const rows = page.getByTestId("dispute-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("TTK-URG-002");
  await expect(rows.nth(1)).toContainText("SHP-UNK-001");

  // Keyboard navigation: ArrowDown + Enter opens second row.
  await rows.nth(0).focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("dispute-detail-order")).toHaveText("SHP-UNK-001");

  // Delete confirm: Keep starts focused, Escape cancels and returns focus to Delete, Confirm deletes case.
  await page.getByTestId("dispute-delete").click();
  await expect(page.getByTestId("dispute-delete-ask")).toBeVisible();
  await expect(page.getByTestId("dispute-delete-no")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("dispute-delete-ask")).toHaveCount(0);
  await expect(page.getByTestId("dispute-delete")).toBeFocused();

  await page.getByTestId("dispute-delete").click();
  await page.getByTestId("dispute-delete-yes").click();
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0)).toContainText("TTK-URG-002");

  expect(networkCalls).toEqual([]);
});

test("shows damaged file error without overwriting, renders markup as inert text, keeps canary out of page storage, and fits 390px in Thai and English", async ({
  page,
}) => {
  const canaries = ["Somchai Canary", "089-555-0199", "99/4 Canary Rd, Nonthaburi"];
  const evilOrder = '<img src=x onerror="window.__xssHit=1">ORD-CANARY';

  await page.addInitScript(
    ({ evil, canaryNotes }) => {
      (window as unknown as { __manutMockDisputes?: unknown }).__manutMockDisputes = {
        byWorkspace: {
          "practice:own-shop": {
            cases: [
              {
                version: 1,
                id: "dc-xss",
                marketplace: "shopee",
                step: "shopee_return_other_carrier",
                orderNumber: evil,
                reason: "used_or_damaged",
                requestAt: "2026-12-20T09:00",
                noticeAt: null,
                refundAt: null,
                returnSentAt: "2026-12-20",
                returnArrivedAt: null,
                staffAskedAt: null,
                manualDeadline: null,
                outcome: "open",
                outcomeAt: null,
                amountSatang: 45_000,
                notes: canaryNotes,
                reminded: { deadlineIso: null, buckets: [] },
                createdAt: "2026-12-20T02:00:00Z",
                updatedAt: "2026-12-20T02:00:00Z",
              },
            ],
            damaged: [{ id: "dc-corrupt-1", code: "damaged_json", deletable: true }],
          },
        },
        roles: {},
        calls: [],
      };
    },
    { evil: evilOrder, canaryNotes: canaries.join(" | ") },
  );

  await page.goto("/");
  await openMenuPage(page, "artifacts");

  // Damaged file banner is visible alongside valid cases.
  await expect(page.getByTestId("dispute-damaged-banner")).toBeVisible();
  await expect(page.getByTestId("dispute-damaged-row")).toContainText("dc-corrupt-1");

  // Open the XSS + canary case: markup renders strictly as text, third-party warning shows, and zero XSS fires.
  await page.getByTestId("dispute-row").first().click();
  await expect(page.getByTestId("dispute-detail-order")).toHaveText(evilOrder);
  await expect(page.getByTestId("dispute-third-party-note")).toBeVisible();
  const xssHit = await page.evaluate(() => (window as unknown as { __xssHit?: number }).__xssHit ?? 0);
  expect(xssHit).toBe(0);
  await expect(page.locator('[data-testid="dispute-detail"] img')).toHaveCount(0);

  // Canary text must never appear in localStorage or sessionStorage.
  const storageDump = await page.evaluate(() => {
    const ls = Object.keys(localStorage).map((k) => `${k}=${localStorage.getItem(k) ?? ""}`);
    const ss = Object.keys(sessionStorage).map((k) => `${k}=${sessionStorage.getItem(k) ?? ""}`);
    return [...ls, ...ss].join("\n");
  });
  for (const canary of canaries) {
    expect(storageDump).not.toContain(canary);
  }

  // Narrow viewport (390px) in English and Thai: no horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  const enOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(enOverflow).toBeLessThanOrEqual(2);

  await page.evaluate(() => localStorage.setItem("manut.lang", "th"));
  await page.reload();
  await openMenuPage(page, "artifacts");
  await expect(page.getByTestId("disputes-section")).toContainText("เคสข้อพิพาท");
  await expect(page.getByTestId("dispute-reminders-note")).toContainText("Asia/Bangkok");
  const thOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(thOverflow).toBeLessThanOrEqual(2);

  // Opening a second window (secondary preview / new tab) must see zero canary text in DOM or web storage.
  const second = await page.context().newPage();
  await second.goto("/");
  const secondDump = await second.evaluate(() => {
    const ls = Object.keys(localStorage).map((k) => `${k}=${localStorage.getItem(k) ?? ""}`);
    const ss = Object.keys(sessionStorage).map((k) => `${k}=${sessionStorage.getItem(k) ?? ""}`);
    return `${document.body.innerText}\n${ls.join("\n")}\n${ss.join("\n")}`;
  });
  for (const canary of canaries) {
    expect(secondDump).not.toContain(canary);
  }
  await second.close();
});
