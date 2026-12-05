import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { findProblems, percent, setTextScale, TEXT_SCALES } from "./layout";

// More and the drawer of the owner's web app in the mobile shell (item 339), with its switch on (`?shell=1`, which only the dev
// server these specs run reads). On every phone project, in light and dark, More's grid and the drawer are measured at the normal
// text size and the larger ones for text cut off, overlapping or scrolling sideways, which is what a 360 or 375 point screen
// shows first. /app/'s words are English only, so the Thai the brief asks for is laid into the same boxes (`thai`): its tall
// vowels and tone marks are what clip, and a layout that keeps them whole keeps a Thai table whole when the owner's writer
// adds one. `MANUT_MORE_SHOTS=<folder>` saves a picture of each place, for a person to look at.

const EMAIL = "noi@khaosoi.example";
const CODE = "123456";
const shots = process.env.MANUT_MORE_SHOTS;

const THAI = {
  tiles: ["คำขอที่รอให้คุณตัดสินใจ", "พื้นที่ทำงานของคุณทั้งหมด", "เครื่อง Mac ที่เชื่อมต่อไว้"],
  hint: "แตะค้างที่รายการเพื่อปักหมุดไว้บนแถบแท็บด้านล่างของหน้าจอ",
};

async function scaleText(page: Page, factor: number): Promise<void> {
  await page.evaluate((f) => document.documentElement.style.setProperty("--ui-scale", String(f)), factor);
  await setTextScale(page, factor);
}

/// The shell laid out at its full height, as one long page, for the measuring only (as e2e/shell.spec.ts does).
async function unroll(page: Page): Promise<void> {
  await page.addStyleTag({
    content: ".pf.pf-shell, .pf-shell .pf-main, .pf-shell .ps-body, .pf-shell .pf-scroll { height: auto !important; max-height: none !important; overflow: visible !important; }",
  });
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/app/?shell=1");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByRole("button", { name: "Send code", exact: true }).tap();
  await page.getByLabel("6-digit code").fill(CODE);
  await page.getByRole("heading", { name: /^Good (morning|afternoon|evening), Fon$/ }).waitFor();
}

async function toMore(page: Page): Promise<void> {
  await page.getByTestId("shell-tab-more").tap();
  await page.getByTestId("more-grid").waitFor();
}

/// Lays Thai into the tiles and the hint, as a probe of how the boxes hold tall marks.
async function thai(page: Page): Promise<void> {
  await page.evaluate((words) => {
    document.querySelectorAll(".mh-title").forEach((el, i) => {
      el.textContent = words.tiles[i % words.tiles.length] ?? "";
    });
    const hint = document.querySelector(".mh-hint");
    if (hint) hint.textContent = words.hint;
  }, THAI);
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`More and the drawer, ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    for (const lang of ["English", "Thai"] as const) {
      test(`More's grid in ${lang} holds at every text size`, async ({ page }, info) => {
        await signIn(page);
        await toMore(page);
        if (lang === "Thai") await thai(page);
        const screen = page.viewportSize()?.width ?? 0;
        expect(screen).toBeGreaterThan(0);
        const file = (scale: number) => `${shots}/${`more-${info.project.name}-${scheme}-${lang}-${percent(scale)}`.replace(/[^\w%-]+/g, "_")}.png`;
        if (shots) await page.screenshot({ path: file(1) });
        await unroll(page);
        for (const scale of TEXT_SCALES) {
          await scaleText(page, scale);
          expect.soft(await findProblems(page, screen), `at ${percent(scale)} text on a ${screen}px screen`).toEqual([]);
          // a tile is whole: its title's box is as tall as its text, so no line and no mark above or below one is cut
          const cut = await page.locator(".mh-title").evaluateAll((els) => els.some((el) => el.scrollHeight - el.clientHeight > 1 || el.scrollWidth - el.clientWidth > 1));
          expect.soft(cut, `a tile's title is cut at ${percent(scale)}`).toBe(false);
          // and no tile is wider than the screen
          const wide = await page.locator(".mh-tile").evaluateAll((els, w) => els.some((el) => el.getBoundingClientRect().right > w + 0.5 || el.getBoundingClientRect().left < -0.5), screen);
          expect.soft(wide, `a tile runs off a ${screen}px screen at ${percent(scale)}`).toBe(false);
          if (shots && scale === 1.5) await page.screenshot({ path: file(scale), fullPage: true });
        }
      });
    }

    test("a tile pins from its own menu, a third asks which to replace, and the dialog holds at the large text size", async ({ page }, info) => {
      await signIn(page);
      await toMore(page);
      const bar = page.getByRole("navigation", { name: "Sections" });
      await expect(bar.getByRole("button")).toHaveCount(3);
      for (const id of ["needs", "shops"]) {
        await page.getByTestId(`more-options-${id}`).tap();
        await page.getByTestId(`more-pin-${id}`).tap();
      }
      await expect(bar.getByRole("button")).toHaveCount(5);
      await page.getByTestId("more-options-machines").tap();
      await page.getByTestId("more-pin-machines").tap();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await scaleText(page, 1);
      await scaleText(page, 1.5);
      const screen = page.viewportSize()?.width ?? 0;
      const box = await dialog.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(-0.5);
      expect(box!.x + box!.width).toBeLessThanOrEqual(screen + 0.5);
      const cut = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth > 1);
      expect(cut).toBe(false);
      if (shots) await page.screenshot({ path: `${shots}/more-replace-${info.project.name}-${scheme}`.replace(/[^\w%/.-]+/g, "_") + ".png" });
      await page.getByTestId("more-replace-needs").tap();
      await expect(bar.getByTestId("shell-tab-pin:machines")).toBeVisible();
      await expect(bar.getByTestId("shell-tab-pin:needs")).toHaveCount(0);
      // a pinned tab is its own root: opening it has no Back
      await bar.getByTestId("shell-tab-pin:machines").tap();
      await expect(page.getByTestId("shell-back")).toHaveCount(0);
    });

    test("the drawer holds at every text size, with Home, Manut, Needs you and More", async ({ page }, info) => {
      await signIn(page);
      const wide = (page.viewportSize()?.width ?? 0) >= 600;
      if (!wide) await page.getByTestId("phone-menu").tap();
      const drawer = page.getByTestId("shell-drawer");
      await expect(drawer).toBeVisible();
      await expect(drawer.getByTestId("shell-row-more")).toBeVisible();
      const screen = page.viewportSize()?.width ?? 0;
      if (shots) await page.screenshot({ path: `${shots}/drawer-${info.project.name}-${scheme}`.replace(/[^\w%/.-]+/g, "_") + ".png" });
      for (const scale of TEXT_SCALES) {
        await scaleText(page, scale);
        const box = await drawer.boundingBox();
        expect(box).not.toBeNull();
        expect.soft(box!.x + box!.width, `the drawer is wider than the screen at ${percent(scale)}`).toBeLessThanOrEqual(screen + 0.5);
        const sideways = await drawer.evaluate((el) => el.scrollWidth - el.clientWidth > 1);
        expect.soft(sideways, `the drawer scrolls sideways at ${percent(scale)}`).toBe(false);
      }
    });
  });
}

test("Practice and a default session write nothing to storage until a person pins", async ({ page }) => {
  await signIn(page);
  await toMore(page);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});
