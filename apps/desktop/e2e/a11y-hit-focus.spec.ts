// Keyboard and touch accessibility regression suite for UX G07 (#1115):
// - Measures effective 44px hit areas (including ::after touch-target extensions) and zero pairwise overlap
//   across first-run chips/buttons, composer controls/chips, and the controls of Needs you's cards.
// - Verifies keyboard navigation, visible :focus-visible rings, and safe focus return on dismissal.
// - Exercises light and dark themes, enlarged text ("largest", 125%), 200% zoom viewport, forced-colors,
//   reduced-motion, and a Thai stacked-diacritic stress test with zero clipped labels.
import { expect, test, type Page } from "@playwright/test";
import { needsStill, openMenuPage } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const QUIET = { name: "manut.notify.quiet", value: "00:00-00:00" };

interface HitAudit {
  undersized: string[];
  overlaps: string[];
  clipped: string[];
}

/** Measure effective hit boxes (border box expanded by negative ::after insets when ::after is rendered) and flag
 *  controls under 44px in height (or width for icon-only buttons), pairwise overlaps, or clipped text labels. */
async function auditTargets(page: Page, selectors: string[], minWidth = 44): Promise<HitAudit> {
  return page.evaluate(
    ({ sels, minW }) => {
      const boxes: { id: string; left: number; top: number; right: number; bottom: number; el: HTMLElement }[] = [];
      const undersized: string[] = [];
      const clipped: string[] = [];

      const parsePx = (v: string) => {
        const n = Number.parseFloat(v);
        return Number.isFinite(n) ? n : 0;
      };

      const seen = new Set<HTMLElement>();
      for (const sel of sels) {
        for (const el of document.querySelectorAll<HTMLElement>(sel)) {
          if (seen.has(el)) continue;
          seen.add(el);
          const rect = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          if (rect.width === 0 || rect.height === 0 || cs.visibility === "hidden" || cs.display === "none") continue;

          const after = getComputedStyle(el, "::after");
          const hasAfter = after.content && after.content !== "none" && after.content !== "normal" && after.position === "absolute";
          const dTop = hasAfter ? Math.min(0, parsePx(after.top)) : 0;
          const dRight = hasAfter ? Math.min(0, parsePx(after.right)) : 0;
          const dBottom = hasAfter ? Math.min(0, parsePx(after.bottom)) : 0;
          const dLeft = hasAfter ? Math.min(0, parsePx(after.left)) : 0;

          const hitLeft = rect.left + dLeft;
          const hitTop = rect.top + dTop;
          const hitRight = rect.right - dRight;
          const hitBottom = rect.bottom - dBottom;
          const hitW = hitRight - hitLeft;
          const hitH = hitBottom - hitTop;
          const id = el.dataset.testid || el.getAttribute("aria-label") || el.textContent?.trim().slice(0, 24) || el.tagName;

          if (hitH < 43.5 || hitW < minW - 0.5) {
            undersized.push(`${id}: ${Math.round(hitW * 10) / 10}x${Math.round(hitH * 10) / 10}`);
          }
          if (cs.overflowY === "hidden" && el.scrollHeight > el.clientHeight + 2) {
            clipped.push(`${id}: scrollH=${el.scrollHeight} > clientH=${el.clientHeight}`);
          }
          boxes.push({ id, left: hitLeft, top: hitTop, right: hitRight, bottom: hitBottom, el });
        }
      }

      const overlaps: string[] = [];
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const a = boxes[i]!;
          const b = boxes[j]!;
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
          // Require >1px intersection in both axes to ignore subpixel border touching.
          const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (ix > 1 && iy > 1) {
            overlaps.push(`${a.id} <> ${b.id} (${Math.round(ix)}x${Math.round(iy)}px)`);
          }
        }
      }
      return { undersized, overlaps, clipped };
    },
    { sels: selectors, minW: minWidth },
  );
}

test.describe("first-run controls hit areas, focus order, themes and Thai stress", () => {
  test.use({
    storageState: {
      cookies: [],
      origins: [{ origin: ORIGIN, localStorage: [{ name: "manut.lang", value: "en" }, QUIET] }],
    },
  });

  test("Welcome and About chips/buttons reach 44px with zero overlap across light, dark, largest text, 200% zoom, forced-colors, reduced-motion and Thai labels", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    });
    await page.goto("/");
    await expect(page.getByTestId("first-run")).toHaveAttribute("data-screen", "welcome");

    // Welcome language chips and Continue button: >=44px hit areas and zero overlap.
    const welcomeAudit = await auditTargets(page, ['[data-testid="frun-continue"]', '[data-testid^="frun-lang-"]']);
    expect(welcomeAudit).toEqual({ undersized: [], overlaps: [], clipped: [] });

    // Move to Name -> About step.
    await page.getByTestId("frun-continue").click();
    await page.getByTestId("frun-name").fill("Northlight Studio");
    await page.getByTestId("frun-name").press("Enter");
    await expect(page.getByTestId("first-run")).toHaveAttribute("data-screen", "about");

    const aboutSelectors = ['[data-testid^="frun-does-"]', '[data-testid^="frun-place-"]', '[data-testid="frun-back"]', '[data-testid="frun-skip"]', '[data-testid="frun-next"]'];

    // Verify light + dark themes and enlarged text scale ("largest", 125%).
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((th) => {
        document.documentElement.dataset.theme = th;
        document.documentElement.dataset.text = "largest";
      }, theme);
      const audit = await auditTargets(page, aboutSelectors);
      expect(audit, `theme=${theme} largest`).toEqual({ undersized: [], overlaps: [], clipped: [] });
    }

    // Keyboard focus traversal & visible :focus-visible ring on About chips.
    await page.evaluate(() => {
      document.documentElement.dataset.theme = "light";
      document.documentElement.dataset.text = "largest";
    });
    const firstChip = page.locator('[data-testid^="frun-does-"]').first();
    await firstChip.focus();
    await page.keyboard.press("Space");
    await expect(firstChip).toHaveAttribute("aria-checked", "true");
    // Move via Tab to the next chip so :focus-visible is active via keyboard navigation.
    await page.keyboard.press("Tab");
    const secondChip = page.locator('[data-testid^="frun-does-"]').nth(1);
    await expect(secondChip).toBeFocused();
    const ring = await secondChip.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { style: cs.outlineStyle, width: cs.outlineWidth };
    });
    expect(ring.style).not.toBe("none");
    expect(Number.parseFloat(ring.width)).toBeGreaterThanOrEqual(2);

    if (process.env.A11Y_SCREENSHOT_PATH) {
      await page.screenshot({ path: process.env.A11Y_SCREENSHOT_PATH });
    }

    // High contrast (forced-colors) + reduced motion + 200% zoom viewport + Thai stacked tone-mark stress test.
    await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
    await page.setViewportSize({ width: 640, height: 480 });
    await page.evaluate(() => {
      const chips = document.querySelectorAll<HTMLElement>('[data-testid^="frun-does-"]');
      const thaiSamples = [
        "ตอบแชทลูกค้าทางไลน์และส่งใบเสนอราคาประจำวัน",
        "จัดตารางนัดหมายและแจ้งเตือนผู้ดูแลระบบ",
        "สรุปยอดขายและบัญชีร้านค้าอัตโนมัติ",
        "ตรวจสอบคลังสินค้าและแจ้งเติมสต็อก",
      ];
      chips.forEach((chip, i) => {
        if (thaiSamples[i]) chip.textContent = thaiSamples[i]!;
      });
    });
    const thaiZoomAudit = await auditTargets(page, aboutSelectors);
    expect(thaiZoomAudit).toEqual({ undersized: [], overlaps: [], clipped: [] });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});

test.describe("composer and NeedsPage hit targets, keyboard focus return and single announcements", () => {
  test.use({
    storageState: {
      cookies: [],
      origins: [
        {
          origin: ORIGIN,
          localStorage: [
            { name: "manut.onboarded", value: "1" },
            { name: "manut.lang", value: "en" },
            QUIET,
          ],
        },
      ],
    },
  });

  test("Composer actions and chips meet 44x44px hit areas with zero overlap and clean keyboard focus return", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    });
    await page.goto("/");
    await page.getByTestId("menu-manut").click();
    await expect(page.getByTestId("composer")).toBeVisible();

    // Composer row icon buttons: + and Send are 44x44px hit targets and never overlap.
    const rowAudit = await auditTargets(page, ['[data-testid="attach"]', '[data-testid="send"]'], 44);
    expect(rowAudit).toEqual({ undersized: [], overlaps: [], clipped: [] });

    // Open + menu via keyboard Enter -> first row receives focus with visible focus ring -> Escape returns focus to +.
    const attach = page.getByTestId("attach");
    await attach.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByTestId("attach-menu");
    await expect(menu).toBeVisible();
    const firstRow = menu.locator('[role="menuitem"]').first();
    await expect(firstRow).toBeFocused();
    const rowRing = await firstRow.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { style: cs.outlineStyle, width: cs.outlineWidth };
    });
    expect(rowRing.style).not.toBe("none");
    expect(Number.parseFloat(rowRing.width)).toBeGreaterThanOrEqual(2);

    const menuAudit = await auditTargets(page, ['[data-testid="attach-menu"] [role="menuitem"]'], 44);
    expect(menuAudit).toEqual({ undersized: [], overlaps: [], clipped: [] });

    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(attach).toBeFocused();

    // Attach two files -> remove buttons are 44x44px with zero overlap -> Enter moves focus to sibling then back to composer.
    await page.getByTestId("attach-file-input").setInputFiles([
      { name: "ใบเสนอราคาลูกค้า.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
      { name: "สรุปยอดประจำเดือน.txt", mimeType: "text/plain", buffer: Buffer.from("world") },
    ]);
    await expect(page.getByTestId("attach-remove")).toHaveCount(2);
    const chipAudit = await auditTargets(page, ['[data-testid="attach-remove"]'], 44);
    expect(chipAudit).toEqual({ undersized: [], overlaps: [], clipped: [] });

    await page.getByTestId("attach-remove").first().focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("attach-remove")).toHaveCount(1);
    await expect(page.getByTestId("attach-remove").first()).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(page.getByTestId("attach-remove")).toHaveCount(0);
    await expect(page.getByTestId("composer")).toBeFocused();
  });

  test("Needs you's cards keep 44px controls across light/dark, largest text and 200% zoom, with a single status announcement", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    });
    await page.goto("/");
    await openMenuPage(page, "needs");
    await expect(page.getByTestId("page-needs")).toBeVisible();

    // Check single non-empty status region when page settles.
    await expect(page.getByTestId("needs-loading")).toHaveCount(0);
    const said = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('[data-testid="page-needs"] [role="status"]')].map((el) => el.textContent?.trim() ?? "").filter(Boolean),
      );
    await expect.poll(said).toEqual(["Nothing needs you"]);

    // Nam asks to send a reply, so the page has a card with every control one of the team's has: the act, Change, Not now, the way to its
    // chat and the menu.
    await page.getByTestId("menu-team").click();
    await page.getByTestId("team-nam").click();
    await page.getByTestId("member-message").click();
    await page.getByTestId("composer").fill("/approve");
    await page.getByTestId("composer").press("Enter");
    await expect(page.getByTestId("menu-needs-count")).toHaveText("1", { timeout: 10_000 });
    await page.getByTestId("menu-needs").click();
    await needsStill(page);
    await expect.poll(said).toEqual(["1 waiting"]);
    const controls = ['[data-testid="page-needs"] .card-acts .card-btn', '[data-testid="page-needs"] [data-testid="card-more"]'];
    const drawn = page.getByTestId("needs-row").locator(".card-acts .card-btn, [data-testid='card-more']");
    await expect(drawn).toHaveCount(5);
    const audit = async (where: string) => expect(await auditTargets(page, controls, 44), where).toEqual({ undersized: [], overlaps: [], clipped: [] });
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((th) => {
        document.documentElement.dataset.theme = th;
        document.documentElement.dataset.text = "largest";
      }, theme);
      await audit(`needs theme=${theme}`);
    }
    await page.setViewportSize({ width: 640, height: 480 });
    await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
    await page.keyboard.press("j");
    await expect(page.getByTestId("needs-row").getByTestId("card-approval")).toBeFocused();
    await audit("needs at 200% zoom");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
